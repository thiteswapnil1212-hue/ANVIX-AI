import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// A6 item 36: /settings sections stayed "Loading…" because one slow
// fetch gated unrelated sections — the usage meter waited on the
// BYOK status fetch (one byokLoaded flag behind a shared Promise.all),
// and the Memory list waited on the custom-instructions fetch (one
// Promise.all). Each section now loads independently and renders as
// soon as its own fetch answers.
//
// No jsdom in this suite, so — like lib/byok/byok-client.test.ts —
// these pin the mechanism in source; the live check verifies the
// behaviour (open Settings with one slow endpoint, the other
// sections still render instead of staying "Loading…").
const settings = readFileSync(
  new URL("./page.tsx", import.meta.url),
  "utf8"
);

function effectBlock(marker: string): string {
  const start = settings.indexOf(marker);
  assert.ok(start !== -1, `marker missing: ${marker}`);
  const end = settings.indexOf("}, [user]);", start);
  assert.ok(end !== -1, "effect end missing after marker");
  return settings.slice(start, end);
}

test("A6-36: usage renders on its own loaded flag, not the BYOK one", () => {
  assert.ok(
    settings.includes(
      "const [usageLoaded, setUsageLoaded] = useState(false)"
    ),
    "usage needs its own loaded flag"
  );
  const usageSection = settings.slice(
    settings.indexOf('id="usage-settings"'),
    settings.indexOf('id="byok-settings"')
  );
  assert.ok(
    usageSection.includes("Loading your usage…"),
    "the usage section must keep its loading text"
  );
  assert.ok(
    usageSection.includes("!usageLoaded ? ("),
    "the usage section must gate on usageLoaded"
  );
  assert.ok(
    !usageSection.includes("byokLoaded"),
    "the usage section must not wait on the BYOK status fetch"
  );
  // The BYOK section keeps its own flag — the split is per-section,
  // not a removal of the loading state.
  const byokSection = settings.slice(settings.indexOf('id="byok-settings"'));
  assert.ok(
    byokSection.includes("!byokLoaded ? ("),
    "the BYOK section must still gate on byokLoaded"
  );
});

test("A6-36: BYOK status and usage fetch independently on mount", () => {
  const block = effectBlock(
    "// A6 item 36: the two fetches settle INDEPENDENTLY"
  );
  const loaders = block.match(/void \(async \(\) => \{/g) ?? [];
  assert.equal(
    loaders.length,
    2,
    "the mount effect must fire two separate loaders, not one shared fetch"
  );
  assert.ok(
    !block.includes("Promise.all(["),
    "the mount loaders must not share a Promise.all — a hung /api/byok must not hold the usage meter"
  );
  assert.ok(
    block.includes("fetchByokStatus()") && block.includes("fetchUsage()"),
    "both fetches must still run on mount"
  );
  assert.ok(
    block.includes("setByokLoaded(true)") &&
      block.includes("setUsageLoaded(true)"),
    "each loader must settle its own section's flag (finally, so the page never sticks on Loading…)"
  );
});

test("A6-36: memories and custom instructions load independently", () => {
  const block = effectBlock(
    "// A6 item 36: the two loads settle INDEPENDENTLY"
  );
  const loaders = block.match(/void \(async \(\) => \{/g) ?? [];
  assert.equal(
    loaders.length,
    2,
    "the account effect must fire two separate loaders, not one shared fetch"
  );
  assert.ok(
    !block.includes("Promise.all(["),
    "the loaders must not share a Promise.all — a hung instructions read must not hold 'Loading memories…'"
  );
  assert.ok(
    block.includes("fetchCustomInstructions(user.id)") &&
      block.includes("fetchMemories(user.id)"),
    "both loads must still run"
  );
  assert.ok(
    block.includes("setMemoriesLoading(false)") &&
      block.includes("setCustomInstructionsLoading(false)"),
    "each loader must settle its own section's flag"
  );
});

test("A6-36: instructions field is disabled while loading, with an honest note", () => {
  // A slow instructions fetch used to leave the textarea empty and
  // editable, so typing could be overwritten when the fetch landed
  // — and Save could store the empty value over the real one.
  assert.ok(
    settings.includes("disabled={customInstructionsLoading}"),
    "the textarea and Save must be disabled until the stored instructions arrive"
  );
  assert.ok(
    settings.includes("Loading your instructions…"),
    "the field must say it is loading instead of showing an empty box"
  );
});
