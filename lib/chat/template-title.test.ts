import test from "node:test";
import assert from "node:assert/strict";

import { deriveTemplateTitle } from "./template-title.ts";

test("template title: a short prompt titles as itself", () => {
  assert.equal(deriveTemplateTitle("Explain closures"), "Explain closures");
});

test("template title: a long prompt cuts at the last word boundary in 40 chars", () => {
  assert.equal(
    deriveTemplateTitle(
      "Write a cold email to a hiring manager for a data analyst internship"
    ),
    "Write a cold email to a hiring manager"
  );
});

test("template title: a single long word cuts hard at 40 chars", () => {
  const word = "a".repeat(50);
  assert.equal(deriveTemplateTitle(word), "a".repeat(40));
});

test("template title: newlines and extra spaces collapse first", () => {
  assert.equal(
    deriveTemplateTitle("  Explain\n\n  recursion\n  simply  "),
    "Explain recursion simply"
  );
});
