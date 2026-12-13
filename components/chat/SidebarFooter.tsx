"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ChevronRight,
  Download,
  LogOut,
  Settings,
  User,
} from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { fetchUsage, type UsageStatus } from "@/lib/byok/client";
import { accountInitials } from "@/lib/account-initials";
import { Button } from "@/components/ui/button";

/**
 * Sidebar footer — extracted render-only from ChatSidebar (P1 split)
 * plus the usage chip (D5: yes). The chip shows today's chat usage
 * against the daily guide while chatting, fetched from /api/usage.
 * Honest states only: the daily numbers are a usage guide, NOT an
 * enforced cap — no chat route rejects a request for passing 100/day,
 * so the chip never says "limit reached"; the binding limit is the
 * 30 requests / 60 seconds rate limit. Own key → "Own key" (shared
 * limits don't bind); loading → a neutral skeleton, never an error
 * flash; meter down → a muted label with a Retry button (S1 redesign
 * — the old permanent "Usage unavailable" pill is gone), never a 0
 * that pretends no usage happened, and never vanishing. Refreshes when
 * usageRefreshKey changes (ChatSidebar passes
 * `activeThread:nonce`, so the chip is fresh after every send).
 */

interface SidebarFooterProps {
  collapsed: boolean;
  userName: string;
  plan: string;
  /**
   * P6 #11: the second line under the account name is sync status,
   * not a plan — there is no plan/billing system in the app, so
   * `plan` is empty and this label carries the truth instead
   * ("Synced", "Sync failed", "Saved on this device"). `plan` is
   * kept as the override: if a plan system ever lands and passes a
   * real plan name, it wins the line and the sync label drops away.
   */
  syncLabel?: string;
  syncTone?: "ok" | "warn" | "idle";
  usageRefreshKey: string;
  /**
   * Q2-3: bumps on every send completion (ChatLayout, P2-28).
   * The server records a send into a per-instance in-memory
   * staging bucket and flushes to usage_events at most once a
   * minute — and /api/usage reads the staging of ITS OWN
   * instance, so the refetch right after a send usually still
   * shows the old count (lags ~1 message). The chip therefore
   * displays max(server, baseline + sends since baseline): the
   * server value once the flush lands, the send count before
   * that. A send that fails before reaching /api/chat was never
   * recorded server-side, so this over-counts it by one until
   * reload — bounded, and the honest direction against the
   * systematic -1 lag it replaces.
   */
  usageRefreshNonce?: number;
  onOpenSettings: () => void;
  onOpenAccount: () => void;
  /** Download all listed chats as a .zip (Wave 1 feature 2). */
  onExportAllChats?: () => void;
  /** True while the export is being assembled. */
  exportingAllChats?: boolean;
}

/** S1: neutral skeleton while the first fetch is in flight — the
    chip must never flash an error before the numbers arrive. */
function UsageLoading({ collapsed }: { collapsed: boolean }) {
  if (collapsed) {
    return (
      <div aria-label="Loading usage" className="mb-2 px-1">
        <div className="h-1 w-full animate-pulse overflow-hidden rounded-full bg-[#2A2A2E]" />
      </div>
    );
  }

  return (
    <div
      aria-label="Loading usage"
      className="mb-2 rounded-xl border border-line-soft bg-fill-soft px-2.5 py-2"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="h-3 w-16 animate-pulse rounded bg-[#2A2A2E]" />
        <div className="h-3 w-10 animate-pulse rounded bg-[#2A2A2E]" />
      </div>
      <div className="mt-1.5 h-1 w-full animate-pulse overflow-hidden rounded-full bg-[#2A2A2E]" />
    </div>
  );
}

/**
 * S1: the meter is down — a muted label plus an inline Retry that
 * refetches, never a permanent dead pill. In the collapsed rail
 * there is no room for a label, so the bar itself is the retry
 * button.
 */
function UsageFailed({
  collapsed,
  onRetry,
}: {
  collapsed: boolean;
  onRetry: () => void;
}) {
  if (collapsed) {
    return (
      <div className="mb-2 px-1">
        <button
          type="button"
          onClick={onRetry}
          title="Usage unavailable — retry"
          aria-label="Retry loading usage"
          className="block h-1 w-full overflow-hidden rounded-full bg-[#2A2A2E] transition hover:bg-[#3F3F46]"
        />
      </div>
    );
  }

  return (
    <div className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-line-soft bg-fill-soft px-2.5 py-2">
      <p className="text-small font-medium text-zinc-300">
        Usage unavailable
      </p>
      <Button variant="ghost"
        type="button"
        onClick={onRetry}
        className="shrink-0 text-micro text-gold hover:text-yellow-300"
      >
        Retry
      </Button>
    </div>
  );
}

function UsageChip({
  collapsed,
  usageRefreshKey,
  usageRefreshNonce = 0,
}: {
  collapsed: boolean;
  usageRefreshKey: string;
  usageRefreshNonce?: number;
}) {
  const [usage, setUsage] = useState<UsageStatus | null>(null);
  // The first fetch has not answered yet — still loading, not
  // unavailable. Without this the chip would flash "Usage
  // unavailable" on every mount before the numbers arrive.
  const [loaded, setLoaded] = useState(false);
  // S1: bumped by the Retry button — refetches without waiting
  // for the next send (usageRefreshKey is untouched, so the P5
  // nonce refresh still works exactly as before).
  const [retryCount, setRetryCount] = useState(0);
  // Q2-3: the server count + nonce at the first load (re-baselined
  // on a UTC-day rollover). Sends after it are counted
  // optimistically until the server catches up.
  // A2 item 29: re-baselined on EVERY fetch resolution, not only
  // the first — see the effect below. The nonce at resolve time
  // is read from a ref: the effect closure's nonce is the value
  // at fetch start, which is exactly the stale read that caused
  // the double-count.
  const [usageBaseline, setUsageBaseline] = useState<{
    nonce: number;
    used: number;
    date: string;
  } | null>(null);
  const nonceRef = useRef(usageRefreshNonce);
  useEffect(() => {
    nonceRef.current = usageRefreshNonce;
  });

  useEffect(() => {
    let cancelled = false;

    fetchUsage().then((status) => {
      if (!cancelled) {
        setUsage(status);
        setLoaded(true);
        if (status) {
          // Functional update: the previous baseline decides whether
          // to re-baseline, so the effect reads no state and needs no
          // extra dependency (avoids a stale-closure read).
          //
          // A2 item 29: re-baseline on EVERY resolution. The old
          // code kept the first baseline forever (same date → return
          // prev), so a send completing inside the first fetch
          // window was counted twice — once in baseline.used (the
          // server had already flushed it) and once in the nonce
          // delta — and max() kept the phantom +1 until day
          // rollover. The nonce is read at resolve time (the
          // ref, not the fetch-start closure), and the clamp keeps
          // sends the server has not flushed yet: the new baseline
          // never drops below what the old baseline already knew
          // (its used + the sends since it). A day rollover resets
          // fresh, so yesterday's nonce delta never rides over.
          setUsageBaseline((prev) => {
            const chatUsed =
              status.meters.find((meter) => meter.scope === "chat")
                ?.used ?? 0;
            const nonceAtResolve = nonceRef.current;
            if (!prev || prev.date !== status.date) {
              return {
                nonce: nonceAtResolve,
                used: chatUsed,
                date: status.date,
              };
            }
            return {
              nonce: nonceAtResolve,
              used: Math.max(
                chatUsed,
                prev.used +
                  Math.max(0, nonceAtResolve - prev.nonce)
              ),
              date: status.date,
            };
          });
        }
      }
    });

    return () => {
      cancelled = true;
    };
  }, [usageRefreshKey, usageRefreshNonce, retryCount]);

  const retry = useCallback(() => {
    setUsage(null);
    setLoaded(false);
    setRetryCount((count) => count + 1);
  }, []);

  if (!loaded) return <UsageLoading collapsed={collapsed} />;

  if (!usage) return <UsageFailed collapsed={collapsed} onRetry={retry} />;

  if (usage.byokActive) {
    return (
      <div
        title="Own key active — shared daily limits do not apply"
        className={`
          mb-2 flex items-center gap-2 rounded-xl
          border border-gold/20 bg-gold/10
          px-2.5 py-2 text-small font-medium text-gold-hover
          ${collapsed ? "justify-center px-0" : ""}
        `}
      >
        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-gold" />
        {!collapsed && "Own key · no shared limits"}
      </div>
    );
  }

  const chatMeter = usage.meters.find((meter) => meter.scope === "chat");
  if (!chatMeter) return <UsageFailed collapsed={collapsed} onRetry={retry} />;

  // Q2-3: optimistic display — the server count lags ~1 message
  // (per-instance staging, ≤1 min flush), so until it catches up
  // the chip counts the sends completed since the baseline. The
  // max() never lets the chip go backwards once the flush lands.
  const baseline = usageBaseline;
  const optimisticUsed =
    baseline && baseline.date === usage.date
      ? baseline.used + Math.max(0, usageRefreshNonce - baseline.nonce)
      : chatMeter.used;
  const displayUsed = Math.max(chatMeter.used, optimisticUsed);
  const displayPercent = Math.min(
    100,
    Math.round((displayUsed / chatMeter.limit) * 100)
  );
  const displayOverLimit = displayUsed >= chatMeter.limit;

  // P1-1: the daily numbers are a usage guide, not an enforced cap —
  // no chat route rejects a request for passing the guide, so the
  // label never presents the guide as a limit. The binding limit is
  // the 30 requests / 60 seconds rate limit.
  const label = `Chat today: ${displayUsed} of ${chatMeter.limit} (daily guide, not a limit)`;

  if (collapsed) {
    return (
      <div title={label} className="mb-2 px-1">
        <div className="h-1 w-full overflow-hidden rounded-full bg-[#2A2A2E]">
          <div
            className="h-full rounded-full bg-gold"
            style={{ width: `${displayPercent}%` }}
          />
        </div>
      </div>
    );
  }

  return (
    <div
      title={label}
      className="mb-2 rounded-xl border border-line-soft bg-fill-soft px-2.5 py-2"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-small font-medium text-zinc-300">
          Chat today
        </p>
        <p className="text-small font-medium tabular-nums text-zinc-100">
          {displayUsed}/{chatMeter.limit}
        </p>
      </div>
      <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-[#2A2A2E]">
        <div
          className="h-full rounded-full bg-gold"
          style={{ width: `${displayPercent}%` }}
        />
      </div>
      {/* P1-1: never "limit reached" — passing the daily guide does
          not stop sending; the binding limit is 30 requests/min. */}
      <p className="mt-1.5 text-micro text-zinc-400">
        {displayOverLimit
          ? `Past the ${chatMeter.limit}-chat daily guide — sending still works. Requests are limited to 30 per minute.`
          : "Daily guide, not a hard limit — requests are limited to 30 per minute."}
      </p>
    </div>
  );
}

export default function SidebarFooter({
  collapsed,
  userName,
  plan,
  syncLabel,
  syncTone = "idle",
  usageRefreshKey,
  usageRefreshNonce = 0,
  onOpenSettings,
  onOpenAccount,
  onExportAllChats,
  exportingAllChats = false,
}: SidebarFooterProps) {
  // S1: the account row shows the display name first, email second.
  // ChatLayout passes only the email as `userName`, so read the
  // profile from the same AuthProvider the Navbar uses (display_name
  // → full_name → name, same order). Falls back to the prop when
  // there is no display name, so the row never goes blank.
  const { user, signOut } = useAuth();
  const displayName = [
    user?.user_metadata?.display_name,
    user?.user_metadata?.full_name,
    user?.user_metadata?.name,
  ].find(
    (value): value is string =>
      typeof value === "string" && value.trim().length > 0
  );
  const email = user?.email ?? userName;
  const nameLine = displayName ?? email;
  // A second line for the email only when it differs from the name
  // line; otherwise the row is exactly what it was (plan/sync).
  const showEmailLine = displayName != null && displayName !== email;

  // S1: the chevron opens a real menu instead of navigating.
  // Sign out reuses the existing AuthProvider flow (Navbar's
  // handleSignOut shape: report failure, never pretend; on success
  // land on /auth with a full reload so no signed-in state lingers).
  const [menuOpen, setMenuOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutFailed, setSignOutFailed] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const accountButtonRef = useRef<HTMLButtonElement>(null);

  const handleSignOut = useCallback(async () => {
    if (signingOut) return;
    setSignOutFailed(false);
    setSigningOut(true);
    const ok = await signOut();
    setSigningOut(false);
    if (!ok) {
      setSignOutFailed(true);
      return;
    }
    setMenuOpen(false);
    window.location.assign("/auth");
  }, [signOut, signingOut]);

  useEffect(() => {
    if (!menuOpen) return;

    function handlePointerDown(event: MouseEvent) {
      if (
        menuRef.current &&
        !menuRef.current.contains(event.target as Node)
      ) {
        setMenuOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setMenuOpen(false);
        accountButtonRef.current?.focus();
      }
    }

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [menuOpen]);

  return (
    <div className="shrink-0 border-t border-gold/10 bg-surface-3 px-3 py-3">
      <UsageChip
        collapsed={collapsed}
        usageRefreshKey={usageRefreshKey}
        usageRefreshNonce={usageRefreshNonce}
      />

      {/* Wave 1 feature 2: export all chats listed in the sidebar as
          one .zip (one .md per chat + anvix-chats.json). The archive
          covers the listed chats only — the list pages at 20, so a
          full-account export does not exist yet. */}
      {onExportAllChats ? (
        <Button variant="ghost"
          type="button"
          title={
            collapsed
              ? "Export all chats"
              : "Download all chats listed here as a .zip"
          }
          aria-label="Export all chats"
          onClick={onExportAllChats}
          disabled={exportingAllChats}
          className={`
group/export mb-2 h-auto w-full justify-start gap-3 whitespace-normal rounded-xl px-2.5 py-2.5 text-small text-zinc-300 hover:bg-fill hover:text-zinc-200 ${collapsed ? "justify-center" : ""}
          `}
        >
          <Download className="h-4 w-4 shrink-0 text-zinc-400 transition group-hover/export:text-zinc-400" />
          {!collapsed &&
            (exportingAllChats ? "Exporting…" : "Export all chats")}
        </Button>
      ) : null}

      <Button variant="ghost"
        type="button"
        title={collapsed ? "Settings" : undefined}
        aria-label="Settings"
        onClick={onOpenSettings}
        className={`
group/settings h-auto w-full justify-start gap-3 whitespace-normal rounded-xl px-2.5 py-2.5 text-small text-zinc-300 hover:bg-fill hover:text-zinc-200 ${collapsed ? "justify-center" : ""}
        `}
      >
        <Settings className="h-4 w-4 shrink-0 text-zinc-400 transition group-hover/settings:text-zinc-400" />
        {!collapsed && "Settings"}
      </Button>

      <div ref={menuRef} className="relative mt-1 flex flex-col-reverse">
        <Button variant="ghost"
          type="button"
          ref={accountButtonRef}
          title={collapsed ? userName : undefined}
          aria-label="Account"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((open) => !open)}
          className={`
group/account h-auto w-full justify-start gap-2.5 whitespace-normal rounded-xl px-2.5 py-2.5 text-left hover:bg-fill ${collapsed ? "justify-center" : ""}
          `}
        >
          {/* P8 (pictorial): initials monogram in place of the generic
              person glyph. Prefers the display name when one exists;
              falls back to the email's local part (ChatLayout passes
              user?.email as userName). */}
          <div
            aria-hidden="true"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-gold/40 bg-gold/20 text-micro font-semibold text-gold-hover"
          >
            {accountInitials(nameLine)}
          </div>

          {!collapsed && (
            <>
              <div className="min-w-0 flex-1">
                <p className="truncate text-small font-medium text-zinc-100">
                  {nameLine}
                </p>
                {showEmailLine && (
                  <p className="mt-0.5 truncate text-micro text-zinc-400">
                    {email}
                  </p>
                )}
                {/* P6 #11: a real plan name when one exists; otherwise
                    the sync status with its dot — never a fake plan. */}
                {plan ? (
                  <p className="mt-0.5 truncate text-micro text-zinc-400">
                    {plan}
                  </p>
                ) : syncLabel ? (
                  <p className="mt-0.5 flex items-center gap-1.5 truncate text-micro text-zinc-400">
                    <span
                      aria-hidden="true"
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                        syncTone === "ok"
                          ? "bg-emerald-400"
                          : syncTone === "warn"
                            ? "bg-amber-400"
                            : "bg-zinc-500"
                      }`}
                    />
                    {syncLabel}
                  </p>
                ) : null}
              </div>
              <ChevronRight
                className={`h-4 w-4 shrink-0 text-zinc-400 transition group-hover/account:translate-x-0.5 group-hover/account:text-zinc-400 ${
                  menuOpen ? "rotate-90" : ""
                }`}
              />
            </>
          )}
        </Button>

        {menuOpen && (
          <div
            role="menu"
            aria-label="Account menu"
            // In-flow in both variants: the sidebar clips
            // (overflow-hidden), so an overlay beside the 68px
            // collapsed rail would be cut off — collapsed items
            // go icon-only below instead.
            className="mb-2 w-full rounded-xl border border-line bg-[#202023] p-1.5 shadow-card shadow-black/40"
          >
            <button
              type="button"
              role="menuitem"
              aria-label="Account"
              title={collapsed ? "Account" : undefined}
              onClick={() => {
                setMenuOpen(false);
                onOpenAccount();
              }}
              className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-small text-zinc-200 transition hover:bg-fill hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-gold/70 ${collapsed ? "justify-center" : ""}`}
            >
              <User className="h-4 w-4 shrink-0 text-zinc-400" />
              {!collapsed && "Account"}
            </button>
            <button
              type="button"
              role="menuitem"
              aria-label="Settings"
              title={collapsed ? "Settings" : undefined}
              onClick={() => {
                setMenuOpen(false);
                onOpenSettings();
              }}
              className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-small text-zinc-200 transition hover:bg-fill hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-gold/70 ${collapsed ? "justify-center" : ""}`}
            >
              <Settings className="h-4 w-4 shrink-0 text-zinc-400" />
              {!collapsed && "Settings"}
            </button>
            <div className="my-1 h-px bg-fill" />
            <button
              type="button"
              role="menuitem"
              aria-label={signingOut ? "Signing out…" : "Sign out"}
              title={collapsed ? "Sign out" : undefined}
              onClick={() => void handleSignOut()}
              disabled={signingOut}
              className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-small text-zinc-200 transition hover:bg-fill hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-gold/70 disabled:opacity-50 ${collapsed ? "justify-center" : ""}`}
            >
              <LogOut className="h-4 w-4 shrink-0 text-zinc-400" />
              {!collapsed && (signingOut ? "Signing out…" : "Sign out")}
            </button>
            {signOutFailed && (
              <p role="alert" className="px-2.5 pb-1 pt-1 text-micro text-red-300">
                Couldn&apos;t sign out — try again.
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
