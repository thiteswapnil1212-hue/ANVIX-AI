import test from "node:test";
import assert from "node:assert/strict";

import { createShare } from "./owner.ts";

/**
 * Unit tests for the createShare ownership check (B-P2-2, 2026-12-07):
 * the `shares` RLS policy checks owner_id only, so before this fix a
 * caller who guessed another user's conversation/project UUID could
 * create a public share link to the victim's resource. createShare
 * must now verify the resource belongs to the caller before
 * inserting, through the same browser client — its owner-only read
 * policies return no row for a foreign id, exactly like a missing
 * one, so both cases refuse the share.
 *
 * Both directions are covered here against a fake client (same
 * thenable-builder shape as lib/share/store.test.ts): the legitimate
 * owner operation still succeeds, and the cross-user plant is
 * rejected with no share row written. The DB half of the gap is
 * migration 0034 (messages / rag_documents / projects policies),
 * pinned in supabase/migrations/0034_*; the live proof — planting
 * via the app is rejected, legitimate sharing still works — is the
 * user's own step after the SQL-editor apply.
 */

type Row = Record<string, unknown>;

function fakeClient(tables: Record<string, Row[]>) {
  const reads: string[] = [];
  return {
    reads,
    tables,
    from(table: string) {
      const rows = tables[table] ?? [];
      const filters: Array<(row: Row) => boolean> = [];

      const builder: Record<string, unknown> = {
        select() {
          return builder;
        },
        eq(column: string, value: unknown) {
          filters.push((row) => row[column] === value);
          return builder;
        },
        async maybeSingle() {
          reads.push(table);
          const matched = rows.filter((row) => filters.every((f) => f(row)));
          return { data: matched[0] ?? null, error: null };
        },
        insert(values: Row) {
          // Like the real client, insert returns a builder (not a
          // promise): the caller chains .select(...).single() on it.
          const inserted = { ...values, id: `id-${rows.length + 1}` };
          rows.push(inserted);
          return {
            select() {
              return {
                async single() {
                  return { data: inserted, error: null };
                },
              };
            },
          };
        },
      };
      return builder;
    },
  };
}

const OWNER = "owner-1";
const OWN_CONV = "conv-own";
const OWN_PROJECT = "proj-own";
const VICTIM_CONV = "conv-victim";

function tablesWithOwnRows(): Record<string, Row[]> {
  return {
    conversations: [
      { id: OWN_CONV, user_id: OWNER },
      { id: VICTIM_CONV, user_id: "owner-2" },
    ],
    projects: [{ id: OWN_PROJECT, user_id: OWNER }],
    shares: [],
  };
}

test("createShare creates a share for the caller's own conversation", async () => {
  const client = fakeClient(tablesWithOwnRows());
  const share = await createShare(client as never, {
    ownerId: OWNER,
    resourceType: "chat",
    resourceId: OWN_CONV,
    permission: "view",
    expiry: "7d",
  });

  assert.ok(share, "an own-resource share must be created");
  assert.equal(share.resource_id, OWN_CONV);
  assert.equal(share.resource_type, "chat");
  assert.equal(share.owner_id, OWNER);
  assert.equal(client.tables.shares.length, 1);
  // The ownership read ran against conversations, not projects.
  assert.ok(client.reads.includes("conversations"));
});

test("createShare creates a share for the caller's own project", async () => {
  const client = fakeClient(tablesWithOwnRows());
  const share = await createShare(client as never, {
    ownerId: OWNER,
    resourceType: "project",
    resourceId: OWN_PROJECT,
    permission: "view",
    expiry: "never",
  });

  assert.ok(share, "an own-project share must be created");
  assert.equal(share.resource_id, OWN_PROJECT);
  assert.equal(share.resource_type, "project");
  assert.equal(client.tables.shares.length, 1);
  assert.ok(client.reads.includes("projects"));
});

test("createShare refuses a share for another user's conversation", async () => {
  const client = fakeClient(tablesWithOwnRows());
  const share = await createShare(client as never, {
    ownerId: OWNER,
    resourceType: "chat",
    resourceId: VICTIM_CONV,
    permission: "view",
    expiry: "7d",
  });

  assert.equal(share, null, "a cross-user share must be refused");
  assert.equal(
    client.tables.shares.length,
    0,
    "no share row may be written for a resource the caller does not own"
  );
});

test("createShare refuses a share for another user's project", async () => {
  const tables = tablesWithOwnRows();
  tables.projects.push({ id: "proj-victim", user_id: "owner-2" });
  const client = fakeClient(tables);
  const share = await createShare(client as never, {
    ownerId: OWNER,
    resourceType: "project",
    resourceId: "proj-victim",
    permission: "comment",
    expiry: "30d",
  });

  assert.equal(share, null, "a cross-user project share must be refused");
  assert.equal(client.tables.shares.length, 0);
});

test("createShare refuses a share for a resource that does not exist", async () => {
  const client = fakeClient(tablesWithOwnRows());
  const share = await createShare(client as never, {
    ownerId: OWNER,
    resourceType: "chat",
    resourceId: "conv-missing",
    permission: "view",
    expiry: "7d",
  });

  assert.equal(share, null, "a share for a missing resource must be refused");
  assert.equal(client.tables.shares.length, 0);
});
