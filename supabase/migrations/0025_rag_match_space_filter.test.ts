import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Contract tests for migration 0025 (RAG space filter, audit
// item 19, 2026-12-05): `match_rag_chunks` had no space filter and
// clamped match_count to 20 inside the function, so in-scope chunks
// ranked below the global top 20 were dropped by the code-side
// filter and retrieval returned null. The function now takes an
// optional space filter and the clamp is 100.
//
// There is no live database in this environment, so these tests pin
// the SQL itself: the old 2-argument form is dropped first (a new
// parameter is a new overload — CREATE OR REPLACE alone would leave
// both), the new form filters by space through a join, and the
// ownership guards stay explicit. The live proof (a Zorblax doc in
// a test Space answering from the doc) is the user's own step after
// the SQL-editor apply — until then the code falls back to the old
// 2-argument call and RAG keeps the old behaviour.

const migration = readFileSync(
  new URL("./0025_rag_match_space_filter.sql", import.meta.url),
  "utf8"
);

test("rag migration drops the old 2-argument function first", () => {
  assert.match(
    migration,
    /drop function if exists public\.match_rag_chunks\(vector, int\)/i
  );
});

test("rag migration adds an optional space filter parameter", () => {
  assert.match(
    migration,
    /create or replace function public\.match_rag_chunks\(\s*query_embedding vector\(768\),\s*match_count int default 5,\s*filter_space_id uuid default null\s*\)/i
  );
});

test("rag migration filters by space through the documents join", () => {
  assert.match(
    migration,
    /join public\.rag_documents rd on rd\.id = rc\.document_id/i
  );
  assert.match(
    migration,
    /\(filter_space_id is null and rd\.space_id is null\)/i
  );
  assert.match(
    migration,
    /\(filter_space_id is not null and rd\.space_id = filter_space_id\)/i
  );
});

test("rag migration keeps the explicit ownership guards", () => {
  assert.match(migration, /rc\.user_id = auth\.uid\(\)/i);
  assert.match(migration, /rd\.user_id = auth\.uid\(\)/i);
});

test("rag migration raises the candidate clamp from 20 to 100", () => {
  assert.match(
    migration,
    /limit least\(greatest\(match_count, 1\), 100\)/i
  );
  assert.doesNotMatch(migration, /least\(greatest\(match_count, 1\), 20\)/i);
});
