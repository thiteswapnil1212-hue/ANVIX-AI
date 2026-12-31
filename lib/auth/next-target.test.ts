import test from "node:test";
import assert from "node:assert/strict";

import { DEFAULT_AUTH_NEXT, resolveAuthNext } from "./next-target.ts";

test("resolveAuthNext passes a same-origin path through", () => {
  assert.equal(resolveAuthNext("/chat"), "/chat");
  assert.equal(resolveAuthNext("/settings"), "/settings");
  assert.equal(resolveAuthNext("/workspace/abc?tab=1"), "/workspace/abc?tab=1");
  assert.equal(resolveAuthNext("/generate"), "/generate");
});

test("resolveAuthNext falls back to /chat for missing or empty values", () => {
  assert.equal(resolveAuthNext(null), DEFAULT_AUTH_NEXT);
  assert.equal(resolveAuthNext(undefined), DEFAULT_AUTH_NEXT);
  assert.equal(resolveAuthNext(""), DEFAULT_AUTH_NEXT);
});

test("resolveAuthNext rejects absolute and protocol-relative URLs", () => {
  assert.equal(
    resolveAuthNext("https://evil.example.com/chat"),
    DEFAULT_AUTH_NEXT
  );
  assert.equal(resolveAuthNext("//evil.example.com/chat"), DEFAULT_AUTH_NEXT);
  assert.equal(resolveAuthNext("javascript:alert(1)"), DEFAULT_AUTH_NEXT);
});

test("resolveAuthNext rejects a round-trip back to /auth", () => {
  assert.equal(resolveAuthNext("/auth"), DEFAULT_AUTH_NEXT);
  assert.equal(resolveAuthNext("/auth?next=/chat"), DEFAULT_AUTH_NEXT);
  assert.equal(resolveAuthNext("/auth#top"), DEFAULT_AUTH_NEXT);
});

test("resolveAuthNext decodes a percent-encoded path", () => {
  assert.equal(
    resolveAuthNext(encodeURIComponent("/settings")),
    "/settings"
  );
  assert.equal(resolveAuthNext("%E0%A4%A"), DEFAULT_AUTH_NEXT);
});

test("resolveAuthNext rejects backslash protocol-relative forms", () => {
  assert.equal(resolveAuthNext("/\\evil.example.com"), DEFAULT_AUTH_NEXT);
  assert.equal(resolveAuthNext("\\\\evil.example.com"), DEFAULT_AUTH_NEXT);
  assert.equal(resolveAuthNext("/%5cevil.example.com"), DEFAULT_AUTH_NEXT);
  assert.equal(resolveAuthNext("/chat\\@evil.example.com"), DEFAULT_AUTH_NEXT);
});
