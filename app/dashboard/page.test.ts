import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// F-P1-2 (2026-12-07, dashboard "No projects yet" contradiction):
// the plan's stated root cause was wrong — the empty panel was
// already gated on total projects, not open ones (and no stats
// block exists anywhere in the dashboard code). The real defect
// was a first-paint flash: cloudProjects starts [] and project
// starts null, so first paint always rendered "No projects yet"
// until the async fetch settled; and a failed fetch (null) left
// that panel up permanently as a silent failure. The fix tracks
// the fetch state: a skeleton while loading, an honest failure
// note on error, and the empty panel only once loading has settled
// with genuinely nothing to show. No jsdom in this suite, so these
// tests pin the mechanism the live check verifies, so a later edit
// cannot silently break it.
const dashboardPage = readFileSync(
  new URL("./page.tsx", import.meta.url),
  "utf8"
);

// Branch slices of the Recent projects conditional, in render order:
// loading -> failure -> list -> empty.
const loadingBranch = dashboardPage.slice(
  dashboardPage.indexOf("{cloudProjectsLoading ? ("),
  dashboardPage.indexOf("cloudProjectsFailed && !project ? (")
);
const failureBranch = dashboardPage.slice(
  dashboardPage.indexOf("cloudProjectsFailed && !project ? ("),
  dashboardPage.indexOf(") : project || visibleCloudProjects.length > 0 ? (")
);
const listBranch = dashboardPage.slice(
  dashboardPage.indexOf(") : project || visibleCloudProjects.length > 0 ? ("),
  dashboardPage.indexOf("No projects yet")
);

// (a) — the fetch is tracked: loading starts true and settles only
// once fetchProjects resolves (or fails).
test("F-P1-2 (a): the cloud fetch is tracked — loading starts true and settles", () => {
  assert.ok(
    dashboardPage.includes(
      "const [cloudProjectsLoading, setCloudProjectsLoading] = useState(true)"
    ),
    "the loading flag must start true so first paint never shows the empty panel"
  );
  assert.ok(
    dashboardPage.includes("setCloudProjectsLoading(false)"),
    "the loading flag must settle once the fetch resolves"
  );
  assert.ok(
    dashboardPage.includes(
      "const [cloudProjectsFailed, setCloudProjectsFailed] = useState(false)"
    ),
    "a failure flag must exist alongside the loading flag"
  );
  const fetchEffect = dashboardPage.slice(
    dashboardPage.indexOf("const projects = await fetchProjects(user.id);"),
    dashboardPage.indexOf("}, [user, cloudProjectsReload]);")
  );
  assert.ok(fetchEffect.length > 0, "the fetch effect must exist");
  assert.ok(
    fetchEffect.includes("setCloudProjectsFailed(true)"),
    "a null fetch result must set the failure flag, not be silently swallowed"
  );
  assert.ok(
    fetchEffect.includes("setCloudProjectsLoading(false)"),
    "the fetch effect must settle the loading flag on both paths"
  );
});

test("F-P1-2 (a): while loading, the section shows a skeleton, not 'No projects yet'", () => {
  assert.ok(loadingBranch.length > 0, "the loading branch must exist");
  assert.ok(
    loadingBranch.includes("<Skeleton"),
    "the loading branch must render skeleton rows (shared kit, H-10)"
  );
  assert.ok(
    loadingBranch.includes('aria-label="Loading your projects"'),
    "the skeleton must be labelled as a loading state"
  );
  assert.ok(
    !loadingBranch.includes("No projects yet"),
    "the loading branch must not contain the empty panel"
  );
  assert.ok(
    dashboardPage.indexOf("{cloudProjectsLoading ? (") <
      dashboardPage.indexOf("No projects yet"),
    "the loading check must come before the empty panel in the conditional"
  );
});

// (b) — loaded with projects, the list renders; the empty panel is
// the final else, after the list branch.
test("F-P1-2 (b): loaded with projects, the list renders and the empty panel does not", () => {
  assert.ok(
    dashboardPage.includes(
      "project || visibleCloudProjects.length > 0 ? ("
    ),
    "the list branch must still be gated on local project or visible cloud projects"
  );
  assert.ok(listBranch.length > 0, "the list branch must exist");
  assert.ok(
    listBranch.includes("ProjectCard"),
    "the list branch must render the local project card"
  );
  assert.ok(
    listBranch.includes("visibleCloudProjects.map"),
    "the list branch must render the cloud project rows"
  );
  assert.ok(
    !listBranch.includes("No projects yet"),
    "the list branch must not contain the empty panel"
  );
  assert.ok(
    dashboardPage.indexOf(") : project || visibleCloudProjects.length > 0 ? (") <
      dashboardPage.indexOf("No projects yet"),
    "the list branch must come before the empty panel in the conditional"
  );
});

// (c) — loaded empty, the empty panel is the final else only.
test("F-P1-2 (c): loaded empty, the empty panel is the final else of the chain", () => {
  assert.ok(
    dashboardPage.includes("No projects yet"),
    "the empty panel must still exist for a genuinely empty account"
  );
  assert.equal(
    dashboardPage.indexOf("No projects yet"),
    dashboardPage.lastIndexOf("No projects yet"),
    "there must be exactly one 'No projects yet' string"
  );
  const emptyPanel = dashboardPage.slice(
    dashboardPage.indexOf("No projects yet")
  );
  assert.ok(
    emptyPanel.includes("Create your first app from a prompt"),
    "the empty panel must still link to creating a first app from a prompt (item 15 label)"
  );
  // The empty panel is reached only after loading settled, the
  // fetch did not fail, and the list branch did not match.
  assert.ok(
    dashboardPage.indexOf("{cloudProjectsLoading ? (") <
      dashboardPage.indexOf("cloudProjectsFailed && !project ? (") &&
      dashboardPage.indexOf("cloudProjectsFailed && !project ? (") <
        dashboardPage.indexOf(
          ") : project || visibleCloudProjects.length > 0 ? ("
        ) &&
      dashboardPage.indexOf(") : project || visibleCloudProjects.length > 0 ? (") <
        dashboardPage.indexOf("No projects yet"),
    "the conditional must be ordered loading -> failure -> list -> empty"
  );
});

// (d) — load failure shows an honest note with a retry, never
// "No projects yet".
test("F-P1-2 (d): load failure shows a failure note, not 'No projects yet'", () => {
  assert.ok(failureBranch.length > 0, "the failure branch must exist");
  assert.ok(
    failureBranch.includes("Couldn't load your saved projects"),
    "the failure branch must carry the honest failure note"
  );
  assert.ok(
    !failureBranch.includes("No projects yet"),
    "the failure branch must not contain the empty panel"
  );
  assert.ok(
    failureBranch.includes("Try again"),
    "the failure branch must offer a retry"
  );
  assert.ok(
    failureBranch.includes("onClick={retryCloudProjects}"),
    "the retry button must re-run the cloud fetch"
  );
  assert.ok(
    dashboardPage.includes("setCloudProjectsReload((count) => count + 1)"),
    "retry must re-run the fetch effect"
  );
});

// The dedupe filter is untouched: a cloud project opened from the
// dashboard is stored locally under the same id, so the cloud copy
// must stay hidden.
test("F-P1-2: the visibleCloudProjects dedupe filter is unchanged", () => {
  assert.ok(
    dashboardPage.includes("cloudProject.id !== project?.id"),
    "the dedupe filter must still hide the cloud copy of the local project"
  );
});
