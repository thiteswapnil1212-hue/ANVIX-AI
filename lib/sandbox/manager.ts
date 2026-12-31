import { randomUUID } from "node:crypto";

import type { GeneratedProject } from "../project/project-schema.ts";
import { LocalDockerSandboxProvider } from "./providers/local-docker.ts";
import { validateSandboxProject } from "./validation.ts";
import type {
  SandboxProject,
  SandboxProvider,
  SandboxResult,
  SandboxStatus,
} from "./types.ts";

export class SandboxManager {
  private readonly provider: SandboxProvider;

  private readonly sandboxes = new Map<string, SandboxProject>();

  constructor(provider?: SandboxProvider) {
    this.provider = provider ?? new LocalDockerSandboxProvider();
  }

  private normalizeStatus(status: SandboxStatus): SandboxStatus {
    return status === "created" || status === "running" || status === "stopped" || status === "failed" || status === "unavailable"
      ? status
      : "failed";
  }

  private buildSandbox(
    project: GeneratedProject,
    ownerId?: string | null
  ): SandboxProject {
    return {
      id: randomUUID(),
      ownerId: ownerId ?? null,
      project,
      status: "created",
      createdAt: new Date().toISOString(),
    };
  }

  async create(
    project: GeneratedProject,
    ownerId?: string | null
  ): Promise<SandboxResult & { sandbox?: SandboxProject }> {
    const validation = validateSandboxProject(project);

    if (!validation.ok) {
      return {
        success: false,
        status: "failed",
        logs: [],
        error: validation.errors.map((issue) => `${issue.field}: ${issue.message}`).join("; "),
      };
    }

    const sandbox = this.buildSandbox(validation.project, ownerId);
    this.sandboxes.set(sandbox.id, sandbox);

    const result = await this.provider.create(validation.project);

    const nextStatus = this.normalizeStatus(result.status);
    const stored = this.sandboxes.get(sandbox.id);

    if (stored) {
      stored.status = nextStatus;
    }

    return {
      ...result,
      sandboxId: sandbox.id,
      status: nextStatus,
      sandbox,
    };
  }

  /**
   * Owner gate (audit Lane B): a sandbox bound to an owner at
   * create time answers only to that owner — a missing or foreign
   * ownerId reads as "not found", never as a permission hint.
   * Unbound sandboxes (created without an ownerId, the pre-binding
   * route shape) keep working until the route passes the id.
   */
  private ownedSandbox(
    id: string,
    ownerId?: string | null
  ): SandboxProject | undefined {
    const sandbox = this.sandboxes.get(id);
    if (!sandbox) return undefined;
    if (sandbox.ownerId && sandbox.ownerId !== ownerId) return undefined;
    return sandbox;
  }

  async getStatus(
    id: string,
    ownerId?: string | null
  ): Promise<SandboxResult & { sandbox?: SandboxProject }> {
    const sandbox = this.ownedSandbox(id, ownerId);

    if (!sandbox) {
      return {
        success: false,
        status: "failed",
        logs: [],
        error: "Sandbox not found.",
      };
    }

    const result = await this.provider.getStatus(id);
    const nextStatus = this.normalizeStatus(result.status);
    sandbox.status = nextStatus;

    return {
      ...result,
      sandboxId: id,
      status: nextStatus,
      sandbox,
    };
  }

  async stop(
    id: string,
    ownerId?: string | null
  ): Promise<SandboxResult & { sandbox?: SandboxProject }> {
    const sandbox = this.ownedSandbox(id, ownerId);

    if (!sandbox) {
      return {
        success: false,
        status: "failed",
        logs: [],
        error: "Sandbox not found.",
      };
    }

    const result = await this.provider.stop(id);
    const nextStatus = this.normalizeStatus(result.status);
    sandbox.status = nextStatus;

    return {
      ...result,
      sandboxId: id,
      status: nextStatus,
      sandbox,
    };
  }

  async destroy(
    id: string,
    ownerId?: string | null
  ): Promise<SandboxResult & { sandbox?: SandboxProject }> {
    const sandbox = this.ownedSandbox(id, ownerId);

    if (!sandbox) {
      return {
        success: false,
        status: "failed",
        logs: [],
        error: "Sandbox not found.",
      };
    }

    const result = await this.provider.destroy(id);
    const nextStatus = this.normalizeStatus(result.status);
    sandbox.status = nextStatus;
    this.sandboxes.delete(id);

    return {
      ...result,
      sandboxId: id,
      status: nextStatus,
      sandbox,
    };
  }
}
