"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import AppShell from "@/components/layout/AppShell";
import AuthGate from "@/components/auth/AuthGate";
import InstallPrompt from "@/components/pwa/InstallPrompt";
import PushSettings from "@/components/notifications/PushSettings";
import TelegramSettings from "@/components/notifications/TelegramSettings";
import EmailSettings from "@/components/notifications/EmailSettings";
import { useAuth } from "@/components/auth/AuthProvider";
import { fetchProfile, upsertProfile } from "@/lib/supabase/cloud";
import type { CloudProfile } from "@/lib/supabase/cloud";
import GitHubPanel from "@/components/github/GitHubPanel";
import IntegrationsSection from "@/components/settings/IntegrationsSection";
import ApiKeysPanel from "@/components/settings/ApiKeysPanel";
import DeleteAccountSection from "@/components/settings/DeleteAccountSection";
import {
  AccountAvatar,
  EmptyStateArt,
  GoogleCalendarMark,
  GoogleMark,
} from "@/components/settings/SettingsArt";
import PastResearchRuns from "@/components/settings/PastResearchRuns";
import RagDocumentsSection from "@/components/settings/RagDocumentsSection";
import ScheduledTasksSection from "@/components/settings/ScheduledTasksSection";
import {
  fetchByokStatus,
  fetchUsage,
  revokeByokKey,
  saveByokKey,
  setUseOwnKey,
  shouldUseOwnKey,
  type ByokStatus,
  type UsageStatus,
} from "@/lib/byok/client";
import {
  deleteMemory,
  fetchCustomInstructions,
  fetchMemories,
  saveCustomInstructions,
  updateMemory,
} from "@/lib/supabase/assistants-memory";
import type { MemoryRecord } from "@/lib/memory";
import {
  User,
  KeyRound,
  Keyboard,
  ChevronRight,
  SlidersHorizontal,
  Bot,
  Brain,
  Calendar,
  FileSearch,
  Activity,
  Bell,
  CalendarClock,
  Code2,
  FileText,
  Wrench,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import PanelCard from "@/components/common/PanelCard";
import { TextInput } from "@/components/ui/text-input";
import {
  API_KEY_DAILY_CAP,
  API_KEY_RATE_LIMIT_PER_MIN,
  MEMORY_EXTRACTION_EVERY_N_USER_TURNS,
  RAG_MAX_DOCUMENTS_PER_USER,
  RAG_MAX_FILE_MB,
} from "@/lib/ui-limits";

// Item 14: tiles must exactly match the sections on this page
// (plus the two routes, Assistants and Calendar). Usage was
// missing and Privacy & Security pointed at no section — both
// fixed here; `target` is the section id to scroll to, or a
// route to open.
const settingsSections = [
  {
    title: "Profile",
    description: "Manage your identity and workspace preferences.",
    icon: User,
    status: "Quick settings",
    target: "account-settings",
  },
  {
    title: "Usage",
    description: "Your usage today, against the shared daily guide.",
    icon: Activity,
    status: "Quick settings",
    target: "usage-settings",
  },
  {
    title: "API Keys",
    description: "Use your own free Gemini key (optional) — the shared key stays the default.",
    icon: KeyRound,
    status: "Optional",
    target: "byok-settings",
  },
  {
    title: "Public API keys",
    description: "Keys for the public API (/api/v1/chat) — create, list, revoke.",
    icon: KeyRound,
    status: "Optional",
    target: "public-api-settings",
  },
  {
    title: "Deep research",
    description: "Your past deep research runs — reopen a finished report.",
    icon: FileSearch,
    status: "Quick settings",
    target: "research-settings",
  },
  {
    title: "Scheduled tasks",
    description: "Prompts that run themselves on a schedule.",
    icon: CalendarClock,
    status: "Quick settings",
    target: "scheduled-tasks",
  },
  {
    title: "Your documents",
    description: "Upload documents and chat with them.",
    icon: FileText,
    status: "Quick settings",
    target: "rag-documents",
  },
  {
    title: "Custom instructions",
    description:
      "Tell ANVIX how to answer you in every chat — tone, language, defaults.",
    icon: SlidersHorizontal,
    status: "Quick settings",
    target: "custom-instructions",
  },
  {
    title: "Memory",
    description:
      "Facts ANVIX remembers about you from chats. View, edit or delete any of them.",
    icon: Brain,
    status: "Quick settings",
    target: "memory-settings",
  },
  {
    title: "Notifications",
    description:
      "Install ANVIX and choose how it reaches you. Some options are coming soon.",
    icon: Bell,
    status: "Quick settings",
    target: "notifications-settings",
  },
  {
    title: "GitHub",
    description: "Connect GitHub to work with your repositories.",
    icon: Code2,
    status: "Optional",
    target: "github-settings",
  },
  {
    title: "Integrations",
    description:
      "Connected tools ANVIX can use in Deep-mode chat — GitHub, read-only.",
    icon: Wrench,
    status: "Optional",
    target: "integrations-settings",
  },
  {
    title: "Keyboard shortcuts",
    description: "Handy shortcuts for your workflow.",
    icon: Keyboard,
    status: "Quick settings",
    target: "keyboard-shortcuts",
  },
  {
    title: "Assistants",
    description:
      "Reusable assistants with their own instructions — the skills pattern.",
    icon: Bot,
    status: "Open",
    target: "/assistants",
  },
  {
    title: "Google Calendar",
    description:
      "See your day and add events from ANVIX — connect on the Calendar page.",
    icon: Calendar,
    status: "Open",
    target: "/calendar",
  },
];

const scopeLabels: Record<string, string> = {
  chat: "Chat",
  build: "App builds",
  agent: "Agent edits",
  generate: "Generate",
  mcp: "Connected tools",
};

/**
 * Stored provider value ("email", "google") → display label. Email
 * is the only sign-in method today, so a missing or unknown value
 * reads as Email rather than a blank.
 */
function formatProvider(provider: string | null | undefined): string {
  if (provider === "google") return "Google";
  return "Email";
}

/**
 * Member-since (ISO) → "12 Nov 2026", or null when unknown.
 * Item 7 root cause: this used to read the profiles row's
 * created_at — when that row was first written, which can be
 * days after signup (e.g. first profile save) — so it showed
 * "Dec 13" for a 1 Dec signup. The auth user's created_at is
 * the real signup date and is preferred at the call site;
 * never fall back to today.
 */
function formatMemberSince(
  createdAt: string | null | undefined
): string | null {
  if (!createdAt) return null;
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

const shortcuts = [
  { keys: ["Ctrl", "Enter"], label: "Send message" },
  { keys: ["Shift", "Enter"], label: "New line" },
  { keys: ["Esc"], label: "Close dialog" },
];

function SettingsPageContent() {
  const router = useRouter();
  const { configured, user, loading, signOut } = useAuth();
  const [displayName, setDisplayName] = useState("");
  const [profileStatus, setProfileStatus] = useState("");
  // Minimal global custom instructions (v1 base layer for memory v2).
  const [customInstructions, setCustomInstructions] = useState("");
  const [customStatus, setCustomStatus] = useState("");
  // Memory v2: user-visible, editable, deletable.
  const [memories, setMemories] = useState<MemoryRecord[] | null>(null);
  // Loading is its own state: memories === null means both "still
  // loading" and "failed to load", so the error text must only render
  // after the load settles — otherwise a slow fetch looks identical
  // to a failure.
  const [memoriesLoading, setMemoriesLoading] = useState(true);
  // A6 item 36: instructions have their own loading flag — the
  // textarea used to render empty with no loading state while its
  // fetch was in flight, so a slow load could overwrite text typed
  // meanwhile (and Save could store the empty value over the real
  // one). While loading the field is disabled, with an honest note.
  const [customInstructionsLoading, setCustomInstructionsLoading] =
    useState(true);
  const [memoriesStatus, setMemoriesStatus] = useState("");
  const [editingMemoryId, setEditingMemoryId] = useState<string | null>(null);
  const [editingMemoryText, setEditingMemoryText] = useState("");

  // BYOK + quota meter state.
  const [byokStatus, setByokStatus] = useState<ByokStatus | null>(null);
  const [byokLoaded, setByokLoaded] = useState(false);
  // A6 item 36: usage has its own loaded flag — it used to share
  // byokLoaded, so a hung /api/byok held "Loading your usage…"
  // (and vice versa) even though the other call had answered.
  const [usageLoaded, setUsageLoaded] = useState(false);
  const [byokKeyInput, setByokKeyInput] = useState("");
  const [byokMessage, setByokMessage] = useState("");
  const [byokSaving, setByokSaving] = useState(false);
  const [useOwnKey, setUseOwnKeyState] = useState(() => shouldUseOwnKey());
  const [usage, setUsage] = useState<UsageStatus | null>(null);
  // The stored profile row (email, display name, sign-in method,
  // member-since) — shown read-only in the Account section below.
  const [storedProfile, setStoredProfile] =
    useState<CloudProfile | null>(null);

  const refreshByokAndUsage = async () => {
    const [status, usageStatus] = await Promise.all([
      fetchByokStatus(),
      fetchUsage(),
    ]);
    setByokStatus(status);
    setByokLoaded(true);
    setUsage(usageStatus);
    setUsageLoaded(true);
  };

  useEffect(() => {
    // Signed-in-only page (AuthGate): the BYOK and usage fetches
    // both need a session, so they run once the user is known.
    //
    // A6 item 36: the two fetches settle INDEPENDENTLY — each
    // section renders as soon as its own fetch answers. They used
    // to share one Promise.all behind a single byokLoaded flag, so
    // a hung /api/byok held "Loading your usage…" (and vice versa)
    // for up to the 10 s abort even though the other call had
    // already answered. The finally in each loader is the P6
    // guarantee the page never sticks on "Loading…".
    let cancelled = false;
    void (async () => {
      try {
        const status = await fetchByokStatus();
        if (!cancelled) setByokStatus(status);
      } finally {
        if (!cancelled) setByokLoaded(true);
      }
    })();
    void (async () => {
      try {
        const usageStatus = await fetchUsage();
        if (!cancelled) setUsage(usageStatus);
      } finally {
        if (!cancelled) setUsageLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user]);

  const handleSaveKey = async () => {
    if (!byokKeyInput.trim()) {
      setByokMessage("Paste your Gemini API key first.");
      return;
    }
    setByokSaving(true);
    setByokMessage("Verifying your key with Google…");
    const error = await saveByokKey(byokKeyInput.trim());
    setByokSaving(false);
    if (error) {
      setByokMessage(error);
      return;
    }
    setByokKeyInput("");
    setByokMessage("Key verified and saved. It is stored encrypted on the server.");
    await refreshByokAndUsage();
  };

  const handleRevokeKey = async () => {
    setByokSaving(true);
    setByokMessage("");
    const error = await revokeByokKey();
    setByokSaving(false);
    if (error) {
      setByokMessage(error);
      return;
    }
    setUseOwnKey(false);
    setUseOwnKeyState(false);
    setByokMessage("Your key was removed. Chats now use the shared key.");
    await refreshByokAndUsage();
  };

  const handleToggleUseOwnKey = (checked: boolean) => {
    setUseOwnKey(checked);
    setUseOwnKeyState(checked);
  };

  useEffect(() => {
    if (!user) return;
    let cancelled = false;

    void (async () => {
      const profile = await fetchProfile(user.id);
      if (!cancelled && profile) {
        setStoredProfile(profile);
        if (profile.displayName) {
          setDisplayName(profile.displayName);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user]);

  // Custom instructions + memories load with the account.
  //
  // A6 item 36: the two loads settle INDEPENDENTLY — each section
  // renders as soon as its own fetch answers. They used to share
  // one Promise.all, so a hung PostgREST request on either table
  // held "Loading memories…" for up to its 10 s abort even though
  // the other read had already answered.
  useEffect(() => {
    if (!user) return;
    let cancelled = false;

    void (async () => {
      setCustomInstructionsLoading(true);
      try {
        const instructions = await fetchCustomInstructions(user.id);
        if (!cancelled && instructions !== null) {
          setCustomInstructions(instructions);
        }
      } finally {
        if (!cancelled) setCustomInstructionsLoading(false);
      }
    })();

    void (async () => {
      setMemoriesLoading(true);
      try {
        const rows = await fetchMemories(user.id);
        if (!cancelled) setMemories(rows);
      } finally {
        if (!cancelled) setMemoriesLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user]);

  const saveCustomInstructionsForm = async () => {
    if (!user) return;
    setCustomStatus("Saving…");
    const ok = await saveCustomInstructions(user.id, customInstructions);
    setCustomStatus(
      ok
        ? "Custom instructions saved. They apply to every new chat."
        : "Could not save. The setting may not be available on this deployment yet."
    );
  };

  const reloadMemories = async () => {
    if (!user) return;
    setMemoriesLoading(true);
    try {
      setMemories(await fetchMemories(user.id));
    } finally {
      setMemoriesLoading(false);
    }
  };

  const saveMemoryEdit = async (id: string) => {
    if (!user) return;
    const ok = await updateMemory(user.id, id, editingMemoryText);
    setMemoriesStatus(
      ok ? "Memory updated." : "Could not update that memory."
    );
    if (ok) {
      setEditingMemoryId(null);
      await reloadMemories();
    }
  };

  const removeMemory = async (id: string) => {
    if (!user) return;
    const ok = await deleteMemory(user.id, id);
    setMemoriesStatus(
      ok ? "Memory deleted." : "Could not delete that memory."
    );
    if (ok) await reloadMemories();
  };

  const saveProfile = async () => {
    if (!user) return;
    setProfileStatus("Saving…");
    const ok = await upsertProfile(user.id, {
      email: user.email ?? null,
      displayName: displayName.trim() || null,
    });
    setProfileStatus(ok ? "Profile saved." : "Could not save your profile. Please try again.");
  };

  const handleSignOut = async () => {
    // signOut returns false when Supabase did not confirm the sign-out
    // (e.g. network failure) — say so instead of silently staying put.
    setProfileStatus("");
    const ok = await signOut();
    if (!ok) {
      setProfileStatus(
        "Could not sign out. Check your connection and try again."
      );
    }
  };

  return (
    <AppShell
      title="Settings"
      description="Customize your ANVIX workspace and AI experience."
    >
      <div className="mx-auto w-full max-w-6xl space-y-8 px-4 pb-10 sm:px-6">
        {/* HERO */}
        <section className="relative isolate overflow-hidden rounded-card border border-line bg-surface">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-24 -top-28 -z-10 h-72 w-72 rounded-full bg-gold/10 blur-[100px]"
          />

          <div className="relative p-5 sm:p-8 lg:p-9">
            <div className="flex flex-col gap-6 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <div className="mb-4 flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-gold/20 bg-gold/10">
                    <SlidersHorizontal className="h-4 w-4 text-gold" />
                  </div>

                  <span className="eyebrow text-gold">
                    ANVIX / Control center
                  </span>
                </div>

                <h2 className="text-h1 text-white">
                  Make it yours.
                </h2>

                <p className="mt-3 max-w-xl text-body text-zinc-400">
                  Manage your account and see what is available in
                  your workspace.
                </p>
              </div>

              <div className="flex w-fit items-center gap-2 rounded-full border border-line-soft bg-fill-soft px-3 py-2">
                <span className="h-1.5 w-1.5 rounded-full bg-gold" />
                <span className="text-micro text-zinc-400">
                  Workspace preferences
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* SETTINGS CATEGORIES */}
        <section>
          <div className="mb-5">
            <p className="eyebrow text-gold">
              Configuration
            </p>

            <h2 className="mt-2 text-h2 text-white">
              Workspace settings
            </h2>

            <p className="mt-1 text-body text-zinc-400">
              Explore the settings available for your workspace.
            </p>
          </div>

          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {settingsSections.map((section) => {
              const Icon = section.icon;
              const available = section.status !== "Coming soon";

              return (
                <button
                  key={section.title}
                  type="button"
                  disabled={!available}
                  onClick={() => {
                    if (section.target.startsWith("/")) {
                      router.push(section.target);
                    } else {
                      document
                        .getElementById(section.target)
                        ?.scrollIntoView({ behavior: "smooth" });
                    }
                  }}
                  className="
                    group flex w-full items-start gap-4 rounded-card
                    border border-line bg-surface p-4
                    text-left transition-all duration-200
                    hover:border-gold/20 hover:bg-surface-2
                    focus-visible:outline-none focus-visible:ring-2
                    focus-visible:ring-gold/40
                    disabled:cursor-not-allowed disabled:opacity-50
                    sm:p-5
                  "
                >
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-gold/20 bg-gold/10 transition-colors group-hover:bg-gold/[0.1]">
                    {section.title === "Google Calendar" ? (
                      <GoogleCalendarMark className="h-5 w-5" />
                    ) : (
                      <Icon className="h-4 w-4 text-gold" />
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-3">
                      <h3 className="text-sm font-semibold text-zinc-100">
                        {section.title}
                      </h3>

                      {available ? (
                        <ChevronRight className="h-4 w-4 shrink-0 text-zinc-400 transition-transform group-hover:translate-x-0.5 group-hover:text-zinc-300" />
                      ) : (
                        <span className="shrink-0 rounded-full border border-line-soft px-2 py-1 text-micro text-zinc-400">
                          Coming soon
                        </span>
                      )}
                    </div>

                    <p className="mt-1.5 text-small text-zinc-400">
                      {section.description}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* ACCOUNT */}
        <section id="account-settings" className="mb-10 scroll-mt-24">
          <div className="mb-5">
            <p className="eyebrow text-gold">
              Profile
            </p>

            <h2 className="mt-2 text-h2 text-white">
              Your account
            </h2>
          </div>

          <PanelCard as="div" className="sm:p-5">
            {loading ? (
              <p className="text-body text-zinc-400">
                Checking your account…
              </p>
            ) : !configured ? (
              <p className="text-body text-zinc-400">
                Accounts are not connected on this deployment yet — the
                Supabase environment variables are missing. Sign-in is
                unavailable here.
              </p>
            ) : (
              <div className="space-y-4">
                <div className="flex items-start gap-4">
                  <AccountAvatar
                    displayName={displayName}
                    email={user?.email}
                  />
                  <div className="min-w-0 flex-1 space-y-4">
                <div>
                  <p className="eyebrow text-zinc-400">
                    Email
                  </p>
                  <p className="mt-1 text-sm text-zinc-200">{user?.email}</p>
                </div>

                <div>
                  <p className="eyebrow text-zinc-400">
                    Sign-in method
                  </p>
                  <p className="mt-1 text-sm text-zinc-200">
                    {formatProvider(storedProfile?.provider)}
                  </p>
                </div>

                {formatMemberSince(
                  user?.created_at ?? storedProfile?.createdAt
                ) && (
                  <div>
                    <p className="eyebrow text-zinc-400">
                      Member since
                    </p>
                    <p className="mt-1 text-small text-zinc-200">
                      {formatMemberSince(
                        user?.created_at ?? storedProfile?.createdAt
                      )}
                    </p>
                  </div>
                )}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="display-name"
                    className="eyebrow text-zinc-400"
                  >
                    Display name
                  </label>

                  <div className="mt-2 flex flex-wrap gap-3">
                    <TextInput
                      id="display-name"
                      value={displayName}
                      onChange={(event) => setDisplayName(event.target.value)}
                      placeholder="Your name"
                      className="flex-1"
                    />

                    <Button
                      type="button"
                      onClick={() => void saveProfile()}
                     
                    >
                      Save profile
                    </Button>

                    <Button variant="outline"
                      type="button"
                      onClick={() => void handleSignOut()}
                     
                    >
                      Sign out
                    </Button>
                  </div>

                  {profileStatus && (
                    <p className="mt-2 text-micro text-zinc-400">{profileStatus}</p>
                  )}
                </div>
              </div>
            )}

            {/* DELETE ACCOUNT (Wave 2) — danger zone, at the end of
                the Account section, visually separate. Irreversible
                by design; needs Swapnil's explicit word before it is
                ever pushed or deployed. */}
            <div className="mt-4">
              <DeleteAccountSection />
            </div>
          </PanelCard>
        </section>

        {/* USAGE TODAY */}
        <section id="usage-settings" className="scroll-mt-24">
          <div className="mb-5">
            <p className="eyebrow text-gold">
              Usage
            </p>

            <h2 className="mt-2 text-h2 text-white">
              Today&apos;s usage
            </h2>

            <p className="mt-1 text-body text-zinc-400">
              Your usage today, against the shared daily guide. The guide
              is not a hard limit — sending still works past it; requests
              are limited to {API_KEY_RATE_LIMIT_PER_MIN} per minute.
              {usage?.byokActive
                ? " You are running on your own key, so the shared guide doesn't bind you — these are still your counts for today."
                : " Bring your own key below to run on your own quota instead of the shared key."}
            </p>
          </div>

          <PanelCard as="div" className="sm:p-5">
            {!usageLoaded ? (
              <p className="text-body text-zinc-400">
                Loading your usage…
              </p>
            ) : !usage ? (
              <p className="text-body text-zinc-400">
                Usage is not available right now. Your chats still work —
                this meter is best-effort.
              </p>
            ) : (
              <div className="space-y-4">
                {usage.meters.map((meter) => (
                  <div key={meter.scope}>
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="text-micro font-medium text-zinc-200">
                        {scopeLabels[meter.scope] ?? meter.scope}
                      </span>
                      <span className="text-micro text-zinc-400">
                        {meter.used} of {meter.limit} (daily guide)
                        {meter.overLimit ? " — past the guide" : ""}
                      </span>
                    </div>
                    <div
                      className="mt-2 h-2 overflow-hidden rounded-full bg-fill"
                      role="progressbar"
                      aria-valuenow={meter.used}
                      aria-valuemin={0}
                      aria-valuemax={meter.limit}
                      aria-label={`${scopeLabels[meter.scope] ?? meter.scope} usage today`}
                    >
                      <div
                        className="h-full rounded-full bg-gold transition-all"
                        style={{ width: `${meter.percentUsed}%` }}
                      />
                    </div>
                  </div>
                ))}
                <p className="text-small text-zinc-400">
                  Counts from today&apos;s hourly totals (UTC day). The
                  daily numbers are a guide, not a hard cap — requests are
                  limited to 30 per minute.
                </p>
              </div>
            )}
          </PanelCard>
        </section>

        {/* YOUR API KEY (BYOK) */}
        <section id="byok-settings" className="scroll-mt-24">
          <div className="mb-5">
            <p className="eyebrow text-gold">
              API Keys
            </p>

            <h2 className="mt-2 text-h2 text-white">
              Your own Gemini key
            </h2>

            <p className="mt-1 text-body text-zinc-400">
              Optional. Get a free key from{" "}
              <span className="inline-flex items-center gap-1 align-middle">
                <GoogleMark className="h-4 w-4" />
                Google AI Studio
              </span>{" "}
              (no card needed) and your chats run on your own quota instead
              of the shared one. The shared key stays the default — nothing
              changes unless you turn this on.
            </p>
          </div>

          <PanelCard as="div" className="sm:p-5">
            {loading ? (
              <p className="text-body text-zinc-400">
                Checking your account…
              </p>
            ) : !byokLoaded ? (
              <p className="text-body text-zinc-400">
                Loading your key status…
              </p>
            ) : !byokStatus ? (
              <p className="text-body text-zinc-400">
                Key status is not available right now — the status
                check didn&apos;t answer. Your chats still use the
                shared key; try reloading the page.
              </p>
            ) : byokStatus && !byokStatus.encryptionConfigured ? (
              <p className="text-body text-zinc-400">
                Your own key can&apos;t be stored on this deployment yet —
                the server&apos;s key encryption is not configured. The
                shared key stays the default, and nothing you paste here
                would be stored. (Deployment owner: set{" "}
                <code className="text-zinc-300">BYOK_ENCRYPTION_KEY</code>{" "}
                and run{" "}
                <code className="text-zinc-300">
                  supabase/migrations/0017_usage_meter.sql
                </code>
                .)
              </p>
            ) : (
              <div className="space-y-4">
                {byokStatus?.keyStatus === "undecryptable" && (
                  <p className="rounded-lg border border-amber-900/60 bg-amber-950/40 px-3 py-2 text-small text-amber-300">
                    Your saved key can&apos;t be decrypted on this
                    deployment — the server&apos;s encryption key may
                    have changed — so your chats are using the shared
                    key instead. Paste your key again below to re-save
                    it (it is verified with Google before storing).
                  </p>
                )}
                {byokStatus?.hasKey ? (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-body text-zinc-300">
                      Key saved{" "}
                      <span className="text-zinc-400">
                        (…{byokStatus.keyLast4})
                      </span>
                      {byokStatus.verifiedAt
                        ? ` — verified ${new Date(byokStatus.verifiedAt).toLocaleDateString()}`
                        : ""}
                      . Only the last 4 characters are shown; the full key
                      is stored encrypted on the server and never leaves it.
                    </p>
                    <Button variant="outline"
                      type="button"
                      disabled={byokSaving}
                      onClick={() => void handleRevokeKey()}
                     
                    >
                      Remove key
                    </Button>
                  </div>
                ) : (
                  <p className="text-body text-zinc-400">
                    No key saved. Your key is verified with Google before
                    it is stored, and stored encrypted — never in plain
                    text.
                  </p>
                )}

                <div>
                  <label
                    htmlFor="byok-key"
                    className="eyebrow text-zinc-400"
                  >
                    {byokStatus?.hasKey
                      ? "Replace key (paste a new one to rotate)"
                      : "Gemini API key"}
                  </label>
                  <div className="mt-2 flex flex-wrap gap-3">
                    <TextInput
                      id="byok-key"
                      type="password"
                      autoComplete="off"
                      value={byokKeyInput}
                      onChange={(event) => setByokKeyInput(event.target.value)}
                      placeholder="AIza…"
                      className="flex-1"
                    />
                    <Button
                      type="button"
                      disabled={byokSaving}
                      onClick={() => void handleSaveKey()}
                     
                    >
                      {byokSaving ? "Verifying…" : "Save & verify"}
                    </Button>
                  </div>
                </div>

                {byokStatus?.hasKey && (
                  <label className="flex cursor-pointer items-start gap-3 text-sm text-zinc-300">
                    <input
                      type="checkbox"
                      checked={useOwnKey}
                      onChange={(event) =>
                        handleToggleUseOwnKey(event.target.checked)
                      }
                      className="mt-0.5 h-4 w-4 shrink-0 accent-gold"
                    />
                    <span>
                      Use my key for chats and agent edits
                      <span className="block text-micro text-zinc-400">
                        Off means the shared key, even with a key saved.
                      </span>
                    </span>
                  </label>
                )}

                {byokMessage && (
                  <p className="text-small text-zinc-400">{byokMessage}</p>
                )}
              </div>
            )}
          </PanelCard>
        </section>

        {/* PUBLIC API KEYS */}
        <section id="public-api-settings" className="scroll-mt-24">
          <div className="mb-5">
            <p className="eyebrow text-gold">
              Public API
            </p>

            <h2 className="mt-2 text-h2 text-white">
              Public API keys
            </h2>

            <p className="mt-1 text-body text-zinc-400">
              Keys for calling ANVIX from your own code (
              <code className="text-zinc-300">/api/v1/chat</code>). Each key
              is limited to {API_KEY_RATE_LIMIT_PER_MIN} requests per minute
              and {API_KEY_DAILY_CAP} per day on the shared quota.
            </p>
          </div>

          <PanelCard as="div" className="sm:p-5">
            <ApiKeysPanel />
          </PanelCard>
        </section>

        {/* PAST DEEP RESEARCH RUNS */}
        <section id="research-settings" className="scroll-mt-24">
          <div className="mb-5">
            <p className="eyebrow text-gold">
              Deep research
            </p>

            <h2 className="mt-2 text-h2 text-white">
              Past research runs
            </h2>

            <p className="mt-1 text-body text-zinc-400">
              Your recent deep research runs, newest first. Open one to
              read its finished report again.
            </p>
          </div>

          <PanelCard as="div" className="sm:p-5">
            <PastResearchRuns />
          </PanelCard>
        </section>

        {/* SCHEDULED TASKS (Wave 2) */}
        <section id="scheduled-tasks" className="scroll-mt-24">
          <div className="mb-5">
            <p className="eyebrow text-gold">
              Scheduled tasks
            </p>

            <h2 className="mt-2 text-h2 text-white">
              Run prompts on a schedule
            </h2>

            <p className="mt-1 text-body text-zinc-400">
              A prompt that runs itself — daily, weekly, or hourly — and
              delivers the answer as a chat, on Telegram, or as a push
              notification. Max 3 active tasks.
            </p>
          </div>

          <PanelCard as="div" className="sm:p-5">
            <ScheduledTasksSection />
          </PanelCard>
        </section>

        {/* DOCUMENTS FOR CHAT / RAG (Wave 2) */}
        <section id="rag-documents" className="scroll-mt-24">
          <div className="mb-5">
            <p className="eyebrow text-gold">
              Your documents
            </p>

            <h2 className="mt-2 text-h2 text-white">
              Chat with your documents
            </h2>

            <p className="mt-1 text-body text-zinc-400">
              Upload .txt or .md files and ANVIX answers from them. Max{" "}
              {RAG_MAX_DOCUMENTS_PER_USER} documents, {RAG_MAX_FILE_MB} MB
              each.
            </p>
          </div>

          <PanelCard as="div" className="sm:p-5">
            <RagDocumentsSection />
          </PanelCard>
        </section>

        {/* CUSTOM INSTRUCTIONS (v1 base layer) */}
        <section id="custom-instructions" className="mb-10 scroll-mt-24">
          <div className="mb-5">
            <p className="eyebrow text-gold">
              Personalization
            </p>

            <h2 className="mt-2 text-h2 text-white">
              Custom instructions
            </h2>

            <p className="mt-1 text-body text-zinc-400">
              Applied to every chat, underneath any assistant you pick.
              Keep it short — these words are sent with every message.
            </p>
          </div>

          <PanelCard as="div" className="sm:p-5">
            <div className="space-y-3">
              <label htmlFor="custom-instructions-input" className="sr-only">
                Custom instructions
              </label>
              <textarea
                id="custom-instructions-input"
                value={customInstructions}
                onChange={(event) =>
                  setCustomInstructions(event.target.value)
                }
                placeholder="e.g. Always reply in Hinglish. Prefer short answers with code examples."
                rows={4}
                maxLength={4000}
                disabled={customInstructionsLoading}
                className="w-full rounded-lg border border-line bg-chat-canvas px-3 py-2 text-body text-zinc-100 outline-none placeholder:text-zinc-400 focus:border-gold/40 disabled:cursor-not-allowed disabled:opacity-50"
              />
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  onClick={() => void saveCustomInstructionsForm()}
                  disabled={customInstructionsLoading}
                 
                >
                  Save instructions
                </Button>
                <span className="text-micro text-zinc-400">
                  {customInstructionsLoading
                    ? "Loading your instructions…"
                    : `${customInstructions.length}/4000 characters`}
                </span>
              </div>
              {customStatus && (
                <p className="text-micro text-zinc-400">{customStatus}</p>
              )}
            </div>
          </PanelCard>
        </section>

        {/* MEMORY v2 */}
        <section id="memory-settings" className="mb-10 scroll-mt-24">
          <div className="mb-5">
            <p className="eyebrow text-gold">
              Memory
            </p>

            <h2 className="mt-2 text-h2 text-white">
              What ANVIX remembers about you
            </h2>

            <p className="mt-1 text-body text-zinc-400">
              After every few turns, ANVIX quietly notes durable facts
              from your chats — preferences, goals, projects — and uses
              the relevant ones in later chats.
            </p>
          </div>

          <PanelCard as="div" className="sm:p-5">
            <p className="text-small text-zinc-400">
              Memories are stored per user, only you can see them, and
              every one can be edited or deleted here. Deleting is
              permanent. Facts are only ever extracted from your own
              chats.
            </p>

            {memoriesLoading ? (
              <p className="mt-4 text-body text-zinc-400">
                Loading memories…
              </p>
            ) : memories === null ? (
              <p className="mt-4 text-body text-zinc-400">
                Could not load memories. The memories table may not be
                applied on this deployment yet.
              </p>
            ) : memories.length === 0 ? (
              <>
                <EmptyStateArt kind="memories" />
                <p className="mt-2 text-body text-zinc-400">
                  No memories yet. Chat a little — after every{" "}
                  {MEMORY_EXTRACTION_EVERY_N_USER_TURNS}th message in a chat,
                  ANVIX may save a fact worth remembering.
                </p>
              </>
            ) : (
              <ul className="mt-2">
                {memories.map((memory) => (
                  <li
                    key={memory.id}
                    className="border-b border-line-soft px-1 py-3 last:border-b-0"
                  >
                    {editingMemoryId === memory.id ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <label
                          htmlFor="memory-edit-input"
                          className="text-micro text-zinc-400"
                        >
                          Edit memory
                        </label>
                        <TextInput
                          id="memory-edit-input"
                          value={editingMemoryText}
                          onChange={(event) =>
                            setEditingMemoryText(event.target.value)
                          }
                          maxLength={280}
                          className="h-9 flex-1"
                        />
                        <Button
                          type="button"
                          onClick={() => void saveMemoryEdit(memory.id)}
                         
                        >
                          Save
                        </Button>
                        <Button variant="outline"
                          type="button"
                          onClick={() => setEditingMemoryId(null)}
                         
                        >
                          Cancel
                        </Button>
                      </div>
                    ) : (
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-body text-zinc-200">
                            {memory.fact}
                          </p>
                          <p className="mt-0.5 text-micro text-zinc-400">
                            Saved{" "}
                            {new Date(memory.createdAt).toLocaleDateString()}
                          </p>
                        </div>
                        <div className="flex shrink-0 gap-2">
                          <Button variant="outline" size="sm"
                            type="button"
                            onClick={() => {
                              setEditingMemoryId(memory.id);
                              setEditingMemoryText(memory.fact);
                            }}
                           
                          >
                            Edit
                          </Button>
                          <Button variant="destructive" size="sm"
                            type="button"
                            onClick={() => void removeMemory(memory.id)}
                           
                          >
                            Delete
                          </Button>
                        </div>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {memoriesStatus && (
              <p className="mt-3 text-micro text-zinc-400">{memoriesStatus}</p>
            )}
          </PanelCard>
        </section>

        {/* NOTIFICATIONS + INSTALL */}
        <section id="notifications-settings" className="scroll-mt-24">
          <div className="mb-5">
            <p className="eyebrow text-gold">
              Notifications
            </p>

            <h2 className="mt-2 text-h2 text-white">
              Stay in the loop
            </h2>

            <p className="mt-1 text-body text-zinc-400">
              Install ANVIX on this device and choose how it reaches
              you. A card that says it is not set up yet is coming
              soon — there is nothing you need to do for it, and the
              rest of ANVIX works without it.
            </p>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <PanelCard as="div">
              <h3 className="text-h3 text-white">
                Install ANVIX
              </h3>
              <p className="mt-1 text-small text-zinc-400">
                Add ANVIX to your home screen for full-screen, app-like use.
              </p>
              <div className="mt-4">
                <InstallPrompt />
              </div>
            </PanelCard>

            <PushSettings />

            <TelegramSettings />

            <EmailSettings />
          </div>
        </section>

        {/* GITHUB */}
        <section id="github-settings" className="scroll-mt-24">
          <GitHubPanel />
        </section>

        {/* INTEGRATIONS (MCP Phase 1) */}
        <section id="integrations-settings" className="scroll-mt-24">
          <IntegrationsSection />
        </section>

        {/* KEYBOARD SHORTCUTS */}
        <div id="keyboard-shortcuts" className="scroll-mt-24">
        <PanelCard>
          <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-line bg-black/20">
                <Keyboard className="h-4 w-4 text-gold" />
              </div>

              <div>
                <h3 className="text-h3 text-white">
                  Keyboard shortcuts
                </h3>
                <p className="mt-1 text-micro text-zinc-400">
                  Handy shortcuts for your workflow.
                </p>
              </div>
            </div>

            <div className="grid gap-2 sm:min-w-[300px]">
              {shortcuts.map((shortcut) => (
                <div
                  key={shortcut.label}
                  className="flex items-center justify-between gap-3 border-b border-line-soft px-1 py-2 last:border-b-0"
                >
                  <span className="text-micro text-zinc-400">
                    {shortcut.label}
                  </span>

                  <div className="flex shrink-0 items-center gap-1">
                    {shortcut.keys.map((key) => (
                      <kbd
                        key={key}
                        className="rounded-lg border border-line bg-fill px-1.5 py-0.5 text-micro font-medium text-zinc-400"
                      >
                        {key}
                      </kbd>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </PanelCard>
        </div>
      </div>
    </AppShell>
  );
}

export default function SettingsPage() {
  return (
    <AuthGate>
      <SettingsPageContent />
    </AuthGate>
  );
}
