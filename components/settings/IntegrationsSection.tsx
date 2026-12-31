"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Loader2, Wrench, X } from "lucide-react";
import { getAuthHeaders } from "@/lib/api/auth-headers";
import PanelCard from "@/components/common/PanelCard";
import { GitHubMark } from "@/components/settings/SettingsArt";
import { Button } from "@/components/ui/button";
import { TextInput } from "@/components/ui/text-input";

/**
 * Integrations (MCP Phase 1): connected tools ANVIX can use inside
 * Deep-mode chat. One card per curated server — GitHub first,
 * read-only. Status is always honest: "Connected" is only claimed
 * after a live discovery check (`tools/list`) against GitHub's tool
 * server; a rejected token shows "Reconnect needed", and a pending
 * database migration shows "not set up yet" instead of fake success.
 *
 * Two ways to connect GitHub: the existing GitHub sign-in above
 * (its token is reused server-side), or a pasted fine-grained
 * personal access token (stored encrypted, never shown again).
 * Tools run in Deep mode only.
 */

interface McpStatus {
  tableAvailable: boolean;
  github: {
    enabled: boolean;
    hasPat: boolean;
    patUnreadable: boolean;
    patLast4: string | null;
    oauthConnected: boolean;
    connected: boolean;
    source: "pat" | "oauth-cookie" | null;
    curatedTools: number;
  };
  recentCalls: {
    serverId: string;
    toolName: string;
    outcome: string;
    durationMs: number;
    createdAt: string;
  }[];
  auditAvailable: boolean;
}

type CheckState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "ok"; toolsAvailable: number; curatedTools: number }
  | { kind: "reconnect"; message: string };

async function readError(
  response: Response,
  fallback: string
): Promise<string> {
  try {
    const body = (await response.json()) as { error?: unknown };
    return typeof body.error === "string" ? body.error : fallback;
  } catch {
    return fallback;
  }
}

/** Pure fetch (no setState): the effect and the handlers share it. */
async function fetchStatus(): Promise<
  { status: McpStatus } | { error: string }
> {
  try {
    const response = await fetch("/api/mcp/connections", {
      headers: await getAuthHeaders(),
    });
    if (!response.ok) {
      return {
        error: await readError(response, "Could not load integrations."),
      };
    }
    return { status: (await response.json()) as McpStatus };
  } catch {
    return { error: "Could not load integrations." };
  }
}

export default function IntegrationsSection() {
  const [status, setStatus] = useState<McpStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [check, setCheck] = useState<CheckState>({ kind: "idle" });
  const [pat, setPat] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNote, setActionNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    const result = await fetchStatus();
    if ("error" in result) {
      setLoadError(result.error);
    } else {
      setStatus(result.status);
      setLoadError(null);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    // GitHubPanel pattern: fetch in an async callback, setState
    // after the await (never synchronously in the effect body).
    void (async () => {
      const result = await fetchStatus();
      if (cancelled) return;
      if ("error" in result) {
        setLoadError(result.error);
      } else {
        setStatus(result.status);
        setLoadError(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const post = useCallback(
    async (body: Record<string, unknown>) => {
      const response = await fetch("/api/mcp/connections", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(await getAuthHeaders()),
        },
        body: JSON.stringify(body),
      });
      const data = (await response.json().catch(() => ({}))) as Record<
        string,
        unknown
      >;
      return { response, data };
    },
    []
  );

  const runCheck = useCallback(async () => {
    setCheck({ kind: "checking" });
    setActionError(null);
    try {
      const { data } = await post({ action: "check" });
      if (data.connected === true) {
        setCheck({
          kind: "ok",
          toolsAvailable: Number(data.toolsAvailable ?? 0),
          curatedTools: Number(data.curatedTools ?? 0),
        });
      } else {
        setCheck({
          kind: "reconnect",
          message:
            typeof data.error === "string"
              ? data.error
              : "GitHub did not accept the current token.",
        });
      }
    } catch {
      setCheck({
        kind: "reconnect",
        message: "Could not reach GitHub's tool server. Try again.",
      });
    }
  }, [post]);

  const savePat = useCallback(async () => {
    if (!pat.trim()) return;
    setBusy("save-pat");
    setActionError(null);
    setActionNote(null);
    try {
      const { response, data } = await post({
        action: "save-pat",
        pat: pat.trim(),
      });
      if (!response.ok) {
        setActionError(
          typeof data.error === "string"
            ? data.error
            : "The token was not saved."
        );
        return;
      }
      setPat("");
      setCheck({
        kind: "ok",
        toolsAvailable: Number(data.toolsAvailable ?? 0),
        curatedTools: Number(data.curatedTools ?? 0),
      });
      setActionNote("Token saved (encrypted). It will not be shown again.");
      await load();
    } catch {
      setActionError("The token was not saved. Try again.");
    } finally {
      setBusy(null);
    }
  }, [pat, post, load]);

  const setEnabled = useCallback(
    async (enabled: boolean) => {
      setBusy("toggle");
      setActionError(null);
      try {
        const { response, data } = await post({
          action: "set-enabled",
          enabled,
        });
        if (!response.ok) {
          setActionError(
            typeof data.error === "string"
              ? data.error
              : "The toggle was not saved."
          );
          return;
        }
        await load();
      } catch {
        setActionError("The toggle was not saved. Try again.");
      } finally {
        setBusy(null);
      }
    },
    [post, load]
  );

  const disconnect = useCallback(async () => {
    setBusy("disconnect");
    setActionError(null);
    setActionNote(null);
    try {
      const { response, data } = await post({ action: "disconnect" });
      if (!response.ok) {
        setActionError(
          typeof data.error === "string"
            ? data.error
            : "Disconnect did not complete."
        );
        return;
      }
      setCheck({ kind: "idle" });
      setActionNote(
        "Stored token removed. Your GitHub sign-in above is separate and unchanged."
      );
      await load();
    } catch {
      setActionError("Disconnect did not complete. Try again.");
    } finally {
      setBusy(null);
    }
  }, [post, load]);

  const github = status?.github;

  return (
    <div>
      <div className="mb-5">
        <p className="eyebrow text-gold">Integrations</p>
        <h2 className="mt-2 text-h2 text-white">Connected tools</h2>
        <p className="mt-1 text-body text-zinc-400">
          Connect a tool so ANVIX can look things up for you in Deep-mode
          chat. ANVIX only sees what you connect, and tools run in Deep
          mode only.
        </p>
      </div>

      <PanelCard as="div" className="sm:p-5">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-line bg-black/20">
            <GitHubMark className="h-5 w-5 text-gold" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="text-h3 text-white">GitHub</h3>
            <p className="mt-1 text-small text-zinc-400">
              Read your GitHub repositories, files, issues and pull
              requests inside Deep-mode chat. Read-only — ANVIX cannot
              change anything on GitHub.
            </p>

            {!status && !loadError ? (
              <p className="mt-3 flex items-center gap-2 text-small text-zinc-400">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Checking the connection…
              </p>
            ) : loadError ? (
              <p className="mt-3 text-small text-zinc-400">
                {loadError} Your chats still work — tools are optional.
              </p>
            ) : github ? (
              <>
                <p className="mt-3 text-small text-zinc-200" role="status">
                  {check.kind === "ok" ? (
                    <>
                      <Check
                        className="mr-1 inline h-4 w-4 text-gold"
                        aria-hidden="true"
                      />
                      Connected · {check.toolsAvailable} tools available
                      on GitHub&apos;s server, ANVIX uses a read-only set
                      of {check.curatedTools}.
                    </>
                  ) : check.kind === "reconnect" ? (
                    <>
                      <X
                        className="mr-1 inline h-4 w-4 text-zinc-400"
                        aria-hidden="true"
                      />
                      Reconnect needed — {check.message}
                    </>
                  ) : github.patUnreadable ? (
                    <>
                      Your saved GitHub token can no longer be read on
                      this deployment. Paste it again below to
                      reconnect — tools stay off until you do.
                    </>
                  ) : github.hasPat && !github.enabled ? (
                    <>
                      Token saved (…{github.patLast4}), but GitHub
                      tools are turned off. Turn them on to use them
                      in Deep-mode chat.
                    </>
                  ) : github.hasPat ? (
                    <>
                      Token saved (…{github.patLast4}). Run a check to
                      confirm GitHub still accepts it.
                    </>
                  ) : github.oauthConnected && !github.enabled ? (
                    <>
                      Your GitHub sign-in is connected, but GitHub
                      tools are turned off. Turn them on to use them
                      in Deep-mode chat.
                    </>
                  ) : github.oauthConnected ? (
                    <>
                      Using your GitHub sign-in from above. Run a check
                      to confirm GitHub accepts it for tools — if not,
                      paste a token below.
                    </>
                  ) : (
                    <>
                      Not connected yet. Connect GitHub above, or paste
                      a personal access token below.
                    </>
                  )}
                </p>

                {!status.tableAvailable ? (
                  <p className="mt-2 text-small text-zinc-400">
                    Saving a token is not available yet — nothing you
                    need to do. The GitHub sign-in path above can still
                    work.
                  </p>
                ) : null}

                <div className="mt-4 flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void runCheck()}
                    disabled={check.kind === "checking" || !github.connected}
                    title={
                      github.connected
                        ? undefined
                        : "Turn GitHub tools on first"
                    }
                  >
                    {check.kind === "checking" ? (
                      <Loader2 className="animate-spin" aria-hidden="true" />
                    ) : (
                      <Wrench aria-hidden="true" />
                    )}
                    Check connection
                  </Button>
                  {github.hasPat || github.oauthConnected ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void setEnabled(!github.enabled)}
                      disabled={busy !== null}
                    >
                      {github.enabled
                        ? "Turn tools off"
                        : "Turn tools on"}
                    </Button>
                  ) : null}
                  {github.hasPat || github.patUnreadable ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => void disconnect()}
                      disabled={busy !== null}
                    >
                      Remove saved token
                    </Button>
                  ) : null}
                </div>

                <div className="mt-5 border-t border-line-soft pt-4">
                  <label
                    htmlFor="mcp-github-pat"
                    className="text-small font-medium text-zinc-200"
                  >
                    Or paste a GitHub personal access token
                  </label>
                  <p className="mt-1 text-small text-zinc-400">
                    Create a fine-grained token at{" "}
                    <a
                      href="https://github.com/settings/personal-access-tokens/new"
                      target="_blank"
                      rel="noreferrer"
                      className="text-gold underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70"
                    >
                      github.com/settings/personal-access-tokens
                    </a>{" "}
                    with read-only repository permissions: Contents,
                    Issues, Pull requests and Metadata — all set to
                    Read-only. ANVIX checks the token with GitHub
                    before saving it, stores it encrypted, and never
                    shows it again.
                  </p>
                  <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                    <TextInput
                      id="mcp-github-pat"
                      type="password"
                      autoComplete="off"
                      placeholder="github_pat_…"
                      value={pat}
                      onChange={(event) => setPat(event.target.value)}
                      className="flex-1"
                    />
                    <Button
                      type="button"
                      size="sm"
                      className="h-10"
                      onClick={() => void savePat()}
                      disabled={busy !== null || !pat.trim()}
                    >
                      {busy === "save-pat" ? (
                        <Loader2 className="animate-spin" aria-hidden="true" />
                      ) : null}
                      Save token
                    </Button>
                  </div>
                </div>

                {actionError ? (
                  <p className="mt-3 text-small text-zinc-300" role="alert">
                    {actionError}
                  </p>
                ) : null}
                {actionNote ? (
                  <p className="mt-3 text-small text-zinc-400" role="status">
                    {actionNote}
                  </p>
                ) : null}

                <div className="mt-5 border-t border-line-soft pt-4">
                  <h4 className="text-small font-medium text-zinc-200">
                    Recent tool activity
                  </h4>
                  {!status.auditAvailable ? (
                    <p className="mt-1 text-small text-zinc-400">
                      Activity history is not available yet.
                    </p>
                  ) : status.recentCalls.length === 0 ? (
                    <p className="mt-1 text-small text-zinc-400">
                      No tool calls yet. When ANVIX uses GitHub tools in
                      a Deep-mode answer, the call shows up here — tool
                      name and outcome only, never what was read.
                    </p>
                  ) : (
                    <ul className="mt-2 divide-y divide-line-soft">
                      {status.recentCalls.map((call, index) => (
                        <li
                          key={`${call.createdAt}-${index}`}
                          className="flex items-baseline justify-between gap-3 py-2 text-small"
                        >
                          <span className="min-w-0 text-zinc-200">
                            {call.serverId} · {call.toolName}
                          </span>
                          <span className="shrink-0 text-micro text-zinc-400">
                            {call.outcome === "success"
                              ? "Done"
                              : "Failed"}{" "}
                            ·{" "}
                            {new Date(call.createdAt).toLocaleString()}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </>
            ) : null}
          </div>
        </div>
      </PanelCard>
    </div>
  );
}
