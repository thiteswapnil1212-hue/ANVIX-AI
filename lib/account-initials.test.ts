import test from "node:test";
import assert from "node:assert/strict";

import { accountInitials } from "./account-initials.ts";

test("display name monograms from its first two words", () => {
  assert.equal(accountInitials("Swapnil Thite"), "ST");
  assert.equal(accountInitials("Swapnil"), "S");
  assert.equal(accountInitials("  swapnil   thite  "), "ST");
});

test("email monograms from the local part, never the domain", () => {
  assert.equal(accountInitials("swapnil.thite@example.com"), "ST");
  assert.equal(accountInitials("thiteswapnil1212@gmail.com"), "T");
  assert.equal(accountInitials("swapnil_thite@example.com"), "ST");
});

test("empty input falls back to a placeholder, never a blank circle", () => {
  assert.equal(accountInitials(""), "?");
  assert.equal(accountInitials(null), "?");
  assert.equal(accountInitials(undefined), "?");
  assert.equal(accountInitials("@example.com"), "?");
});
