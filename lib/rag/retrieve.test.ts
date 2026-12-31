import test from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";

import { retrieveRagContext } from "./retrieve.ts";

// Contract tests for RAG retrieval (audit A4 item 19): the old
// `match_rag_chunks` had no space filter and clamped match_count
// to 20 inside the function, so in-scope chunks below the global
// top 20 were dropped by the code-side filter and retrieval
// returned null. Migration 0025 filters by space inside the
// function and raises the clamp to 100; retrieve.ts passes the
// space through and falls back to the old 2-argument call until
// the migration is applied live.
//
// No live database here: a hand-built fake client scripts the
// spaces / count / rpc / documents calls, and a stub embedding
// (the vector value never matters — the fake RPC ignores it).
// The live proof (a Zorblax doc in a test Space answering from
// the doc) is the user's own step after the SQL-editor apply.

const SPACE_A = "space-a";
const SPACE_B = "space-b";
const DOC_A = "doc-a";
const DOC_B = "doc-b";

type Row = Record<string, unknown>;

interface FakeDb {
  spaces: string[];
  documents: Row[];
  /** Rows the space-filtered RPC returns (post-0025). */
  rpcScopedRows: Row[] | { error: { message: string } };
  /** Rows the old 2-argument RPC returns (pre-0025 fallback). */
  rpcUnscopedRows: Row[] | { error: { message: string } };
  rpcCalls: Array<Record<string, unknown>>;
}

class FakeBuilder {
  private table: string;
  private db: FakeDb;
  private filters: Array<(row: Row) => boolean> = [];
  private countMode = false;
  private maybeSingleMode = false;

  constructor(table: string, db: FakeDb) {
    this.table = table;
    this.db = db;
  }

  select(
    _cols: string,
    opts?: { count?: string; head?: boolean }
  ): this {
    this.countMode = opts?.count === "exact" && opts?.head === true;
    return this;
  }

  eq(col: string, value: unknown): this {
    this.filters.push((row) => row[col] === value);
    return this;
  }

  is(col: string, value: unknown): this {
    this.filters.push((row) => row[col] === value);
    return this;
  }

  in(col: string, values: unknown[]): this {
    this.filters.push((row) =>
      (values as unknown[]).includes(row[col])
    );
    return this;
  }

  maybeSingle(): this {
    this.maybeSingleMode = true;
    return this;
  }

  private rows(): Row[] {
    if (this.table === "spaces") {
      return this.db.spaces.map((id) => ({ id, user_id: "user-1" }));
    }
    return this.db.documents;
  }

  private execute(): {
    data: unknown;
    error: null;
    count?: number;
  } {
    const filtered = this.rows().filter((row) =>
      this.filters.every((filter) => filter(row))
    );
    if (this.countMode) {
      return { data: null, error: null, count: filtered.length };
    }
    if (this.maybeSingleMode) {
      return { data: filtered[0] ?? null, error: null };
    }
    return { data: filtered, error: null };
  }

  then(
    onFulfilled: (value: {
      data: unknown;
      error: null;
      count?: number;
    }) => void,
    onRejected?: (reason: unknown) => void
  ): Promise<void> {
    return Promise.resolve(this.execute()).then(onFulfilled, onRejected);
  }
}

function createFakeClient(db: FakeDb): SupabaseClient {
  const client = {
    from(table: string): FakeBuilder {
      return new FakeBuilder(table, db);
    },
    rpc(
      fn: string,
      args: Record<string, unknown>
    ): Promise<{ data: unknown; error: { message: string } | null }> {
      assert.equal(fn, "match_rag_chunks");
      db.rpcCalls.push({ ...args });
      const scoped = "filter_space_id" in args;
      const scripted = scoped ? db.rpcScopedRows : db.rpcUnscopedRows;
      if (Array.isArray(scripted)) {
        return Promise.resolve({ data: scripted, error: null });
      }
      return Promise.resolve({ data: null, error: scripted.error });
    },
  };
  return client as unknown as SupabaseClient;
}

const stubEmbedding = async (): Promise<number[]> =>
  new Array(768).fill(0.1);

function chunk(
  id: string,
  documentId: string,
  content: string,
  similarity: number
): Row {
  return { id, document_id: documentId, content, similarity };
}

function document(
  id: string,
  spaceId: string | null,
  status = "ready"
): Row {
  return { id, title: `Doc ${id}`, space_id: spaceId, status, user_id: "user-1" };
}

test("scoped retrieval passes the space filter and returns in-scope chunks", async () => {
  const db: FakeDb = {
    spaces: [SPACE_A, SPACE_B],
    documents: [document(DOC_A, SPACE_A), document(DOC_B, SPACE_B)],
    rpcScopedRows: [
      chunk("c1", DOC_A, "ZOR-4417 is the sync code.", 0.9),
      chunk("c2", DOC_A, "More on the protocol.", 0.8),
    ],
    rpcUnscopedRows: [],
    rpcCalls: [],
  };
  const result = await retrieveRagContext(createFakeClient(db), {
    spaceId: SPACE_A,
    query: "what is the sync code?",
    apiKey: "test-key",
    userId: "user-1",
    embedQueryFn: stubEmbedding,
  });
  assert.ok(result);
  assert.equal(db.rpcCalls.length, 1);
  assert.equal(db.rpcCalls[0].filter_space_id, SPACE_A);
  assert.equal(db.rpcCalls[0].match_count, 100);
  assert.deepEqual(
    result.chunks.map((entry) => entry.documentId),
    [DOC_A, DOC_A]
  );
  assert.deepEqual(result.sources, [
    { title: "Doc doc-a", uri: "rag:doc-a" },
  ]);
  assert.match(result.contextText, /ZOR-4417 is the sync code/);
});

test("fallback: the code-side filter still drops out-of-scope rows (A4 item 19)", async () => {
  // Pre-0025: the space-filtered call errors (unknown function
  // form), so the old 2-argument call runs and returns the global
  // top rows — 24 out-of-scope rows first, the in-scope chunk at
  // position 25, below the old top 20. The code filter must still
  // drop the out-of-scope rows and return the in-scope chunk.
  const outOfScope = Array.from({ length: 24 }, (_, i) =>
    chunk(`x${i}`, DOC_B, `Other space chunk ${i}.`, 0.9 - i * 0.01)
  );
  const db: FakeDb = {
    spaces: [SPACE_A, SPACE_B],
    documents: [document(DOC_A, SPACE_A), document(DOC_B, SPACE_B)],
    rpcScopedRows: { error: { message: "function not found" } },
    rpcUnscopedRows: [
      ...outOfScope,
      chunk("c1", DOC_A, "ZOR-4417 is the sync code.", 0.5),
    ],
    rpcCalls: [],
  };
  const result = await retrieveRagContext(createFakeClient(db), {
    spaceId: SPACE_A,
    query: "what is the sync code?",
    apiKey: "test-key",
    userId: "user-1",
    embedQueryFn: stubEmbedding,
  });
  assert.ok(result);
  assert.equal(db.rpcCalls.length, 2);
  assert.ok(!("filter_space_id" in db.rpcCalls[1]));
  assert.deepEqual(
    result.chunks.map((entry) => entry.documentId),
    [DOC_A]
  );
  assert.match(result.contextText, /ZOR-4417 is the sync code/);
});

test("out-of-scope rows are dropped even when the scoped call returns them", async () => {
  const db: FakeDb = {
    spaces: [SPACE_A, SPACE_B],
    documents: [document(DOC_A, SPACE_A), document(DOC_B, SPACE_B)],
    rpcScopedRows: [chunk("c1", DOC_B, "Wrong space chunk.", 0.9)],
    rpcUnscopedRows: [],
    rpcCalls: [],
  };
  const result = await retrieveRagContext(createFakeClient(db), {
    spaceId: SPACE_A,
    query: "what is the sync code?",
    apiKey: "test-key",
    userId: "user-1",
    embedQueryFn: stubEmbedding,
  });
  assert.equal(result, null);
});

test("a foreign space returns null without an embedding call", async () => {
  const db: FakeDb = {
    spaces: [SPACE_A],
    documents: [document(DOC_A, SPACE_A)],
    rpcScopedRows: [chunk("c1", DOC_A, "ZOR-4417 is the sync code.", 0.9)],
    rpcUnscopedRows: [],
    rpcCalls: [],
  };
  let embedded = false;
  const result = await retrieveRagContext(createFakeClient(db), {
    spaceId: "space-other",
    query: "what is the sync code?",
    apiKey: "test-key",
    userId: "user-1",
    embedQueryFn: async () => {
      embedded = true;
      return stubEmbedding();
    },
  });
  assert.equal(result, null);
  assert.equal(embedded, false);
  assert.equal(db.rpcCalls.length, 0);
});

test("no ready documents in scope returns null without an embedding call", async () => {
  const db: FakeDb = {
    spaces: [SPACE_A],
    documents: [document(DOC_A, SPACE_A, "processing")],
    rpcScopedRows: [chunk("c1", DOC_A, "ZOR-4417 is the sync code.", 0.9)],
    rpcUnscopedRows: [],
    rpcCalls: [],
  };
  let embedded = false;
  const result = await retrieveRagContext(createFakeClient(db), {
    spaceId: SPACE_A,
    query: "what is the sync code?",
    apiKey: "test-key",
    userId: "user-1",
    embedQueryFn: async () => {
      embedded = true;
      return stubEmbedding();
    },
  });
  assert.equal(result, null);
  assert.equal(embedded, false);
  assert.equal(db.rpcCalls.length, 0);
});

test("global scope passes a null space filter and returns unscoped docs", async () => {
  const db: FakeDb = {
    spaces: [SPACE_A],
    documents: [document(DOC_A, null), document(DOC_B, SPACE_B)],
    rpcScopedRows: [chunk("c1", DOC_A, "Global doc chunk.", 0.9)],
    rpcUnscopedRows: [],
    rpcCalls: [],
  };
  const result = await retrieveRagContext(createFakeClient(db), {
    spaceId: null,
    query: "what is in the global docs?",
    apiKey: "test-key",
    userId: "user-1",
    embedQueryFn: stubEmbedding,
  });
  assert.ok(result);
  assert.equal(db.rpcCalls[0].filter_space_id, null);
  assert.deepEqual(
    result.chunks.map((entry) => entry.documentId),
    [DOC_A]
  );
});

test("no userId fails closed: no retrieval, no embedding call", async () => {
  const db: FakeDb = {
    spaces: [SPACE_A],
    documents: [document(DOC_A, SPACE_A)],
    rpcScopedRows: [chunk("c1", DOC_A, "ZOR-4417 is the sync code.", 0.9)],
    rpcUnscopedRows: [],
    rpcCalls: [],
  };
  let embedded = false;
  const result = await retrieveRagContext(createFakeClient(db), {
    spaceId: SPACE_A,
    query: "what is the sync code?",
    apiKey: "test-key",
    embedQueryFn: async () => {
      embedded = true;
      return stubEmbedding();
    },
  });
  assert.equal(result, null);
  assert.equal(embedded, false);
  assert.equal(db.rpcCalls.length, 0);
});
