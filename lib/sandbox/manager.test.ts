import test from "node:test";
import assert from "node:assert/strict";
import { SandboxManager } from "./manager.ts";
import type { SandboxProvider } from "./types.ts";

const project = {
  name: "demo",
  framework: "nextjs" as const,
  files: [{ path: "app/page.tsx", content: "export default 1;", language: "tsx" }],
};

function fakeProvider(): SandboxProvider {
  const ok = async () => ({ success: true, status: "running" as const, logs: [] });
  return { create: ok, start: ok, stop: ok, getStatus: ok, destroy: ok };
}

test("owner-bound sandbox answers only to its owner", async () => {
  const manager = new SandboxManager(fakeProvider());
  const created = await manager.create(project, "owner-1");
  assert.equal(created.success, true);
  const id = created.sandboxId as string;

  assert.equal((await manager.getStatus(id, "owner-1")).success, true);
  // Foreign and missing owners read as not found.
  assert.equal((await manager.getStatus(id, "owner-2")).success, false);
  assert.equal((await manager.getStatus(id)).success, false);
  assert.equal((await manager.stop(id, "owner-2")).success, false);
  assert.equal((await manager.destroy(id, "owner-2")).success, false);
  // Still there for the owner after the foreign attempts.
  assert.equal((await manager.destroy(id, "owner-1")).success, true);
});

test("unbound sandbox keeps the pre-binding behaviour", async () => {
  const manager = new SandboxManager(fakeProvider());
  const created = await manager.create(project);
  const id = created.sandboxId as string;
  assert.equal((await manager.getStatus(id)).success, true);
});
