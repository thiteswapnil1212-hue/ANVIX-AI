"use client";

import { useEffect, useState } from "react";
import { ChevronRight, Download, Settings } from "lucide-react";
import { fetchUsage, type UsageStatus } from "@/lib/byok/client";
import { accountInitials } from "@/lib/account-initials";

/**
 * Sidebar footer — extracted render-only from ChatSidebar (P1 split)
 * plus the NEW usage chip (D5: yes). The chip shows today's chat
 * quota while chatting, fetched from /api/usage. Honest states only:
 * own key → "Own key" (shared limits don't bind); meter down →
 * a greyed "Usage unavailable" chip (P5 #7), never a 0 that
 * pretends no usage happened, and never vanishing. Refreshes when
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
  onOpenSettings: () => void;
  onOpenAccount: () => void;
  /** Download all listed chats as a .zip (Wave 1 feature 2). */
  onExportAllChats?: () => void;
  /** True while the export is being assembled. */
  exportingAllChats?: boolean;
}

/** P5 #7: greyed chip for a down meter — same layout, muted, no number. */
function UsageUnavailable({ collapsed }: { collapsed: boolean }) {
  if (collapsed) {
    return (
      <div title="Usage unavailable" className="mb-2 px-1">
        <div className="h-1 w-full overflow-hidden rounded-full bg-[#2A2A2E]" />
      </div>
    );
  }

  return (
    <div
      title="Usage unavailable"
      className="mb-2 rounded-xl border border-white/[0.06] bg-white/[0.02] px-2.5 py-2"
    >
      <p className="text-[11px] font-medium text-zinc-500">
        Usage unavailable
      </p>
    </div>
  );
}

function UsageChip({
  collapsed,
  usageRefreshKey,
}: {
  collapsed: boolean;
  usageRefreshKey: string;
}) {
  const [usage, setUsage] = useState<UsageStatus | null>(null);
  // The first fetch has not answered yet — still loading, not
  // unavailable. Without this the chip would flash "Usage
  // unavailable" on every mount before the numbers arrive.
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;

    fetchUsage().then((status) => {
      if (!cancelled) {
        setUsage(status);
        setLoaded(true);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [usageRefreshKey]);

  if (loaded && !usage) return <UsageUnavailable collapsed={collapsed} />;

  if (!usage) return null;

  if (usage.byokActive) {
    return (
      <div
        title="Own key active — shared daily limits do not apply"
        className={`
          mb-2 flex items-center gap-2 rounded-xl
          border border-[#D4AF37]/25 bg-[#D4AF37]/[0.06]
          px-2.5 py-2 text-[11px] font-medium text-[#E9C96B]
          ${collapsed ? "justify-center px-0" : ""}
        `}
      >
        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#D4AF37]" />
        {!collapsed && "Own key · no shared limits"}
      </div>
    );
  }

  const chatMeter = usage.meters.find((meter) => meter.scope === "chat");
  if (!chatMeter) return <UsageUnavailable collapsed={collapsed} />;

  const label = `Chat today: ${chatMeter.used}/${chatMeter.limit}`;

  if (collapsed) {
    return (
      <div title={label} className="mb-2 px-1">
        <div className="h-1 w-full overflow-hidden rounded-full bg-[#2A2A2E]">
          <div
            className="h-full rounded-full bg-[#D4AF37]"
            style={{ width: `${chatMeter.percentUsed}%` }}
          />
        </div>
      </div>
    );
  }

  return (
    <div
      title={label}
      className="mb-2 rounded-xl border border-white/[0.06] bg-white/[0.02] px-2.5 py-2"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] font-medium text-zinc-400">
          Chat today
        </p>
        <p className="text-[11px] font-medium tabular-nums text-zinc-300">
          {chatMeter.used}/{chatMeter.limit}
        </p>
      </div>
      <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-[#2A2A2E]">
        <div
          className="h-full rounded-full bg-[#D4AF37]"
          style={{ width: `${chatMeter.percentUsed}%` }}
        />
      </div>
      {chatMeter.overLimit && (
        <p className="mt-1.5 text-[10px] text-amber-400">
          Daily chat limit reached — add your own key in Settings.
        </p>
      )}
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
  onOpenSettings,
  onOpenAccount,
  onExportAllChats,
  exportingAllChats = false,
}: SidebarFooterProps) {
  return (
    <div className="shrink-0 border-t border-[#2A2A2E] bg-[#18181B] px-3 py-3">
      <UsageChip collapsed={collapsed} usageRefreshKey={usageRefreshKey} />

      {/* Wave 1 feature 2: export all chats listed in the sidebar as
          one .zip (one .md per chat + anvix-chats.json). The archive
          covers the listed chats only — the list pages at 20, so a
          full-account export does not exist yet. */}
      {onExportAllChats ? (
        <button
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
            group/export mb-2 flex w-full items-center gap-3
            rounded-xl px-2.5 py-2.5 text-xs
            text-zinc-500 transition
            hover:bg-[#222225] hover:text-zinc-200
            disabled:opacity-40
            focus-visible:outline-none
            focus-visible:ring-1
            focus-visible:ring-[#D4AF37]/60
            ${collapsed ? "justify-center" : ""}
          `}
        >
          <Download className="h-4 w-4 shrink-0 text-zinc-500 transition group-hover/export:text-zinc-400" />
          {!collapsed &&
            (exportingAllChats ? "Exporting…" : "Export all chats")}
        </button>
      ) : null}

      <button
        type="button"
        title={collapsed ? "Settings" : undefined}
        aria-label="Settings"
        onClick={onOpenSettings}
        className={`
          group/settings flex w-full items-center gap-3
          rounded-xl px-2.5 py-2.5 text-xs
          text-zinc-500 transition
          hover:bg-[#222225] hover:text-zinc-200
          focus-visible:outline-none
          focus-visible:ring-1
          focus-visible:ring-[#D4AF37]/60
          ${collapsed ? "justify-center" : ""}
        `}
      >
        <Settings className="h-4 w-4 shrink-0 text-zinc-500 transition group-hover/settings:text-zinc-400" />
        {!collapsed && "Settings"}
      </button>

      <button
        type="button"
        title={collapsed ? userName : undefined}
        aria-label="Account"
        onClick={onOpenAccount}
        className={`
          group/account mt-1 flex w-full
          items-center gap-2.5 rounded-xl
          px-2.5 py-2.5 text-left transition
          hover:bg-[#222225]
          focus-visible:outline-none
          focus-visible:ring-1
          focus-visible:ring-[#D4AF37]/60
          ${collapsed ? "justify-center" : ""}
        `}
      >
        {/* P8 (pictorial): initials monogram in place of the generic
            person glyph. userName is the account email here
            (ChatLayout passes user?.email), so this monograms from
            the email's local part. */}
        <div
          aria-hidden="true"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[#D4AF37]/40 bg-[#D4AF37]/15 text-[11px] font-semibold text-[#E2C259]"
        >
          {accountInitials(userName)}
        </div>

        {!collapsed && (
          <>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-medium text-zinc-300">
                {userName}
              </p>
              {/* P6 #11: a real plan name when one exists; otherwise
                  the sync status with its dot — never a fake plan. */}
              {plan ? (
                <p className="mt-0.5 truncate text-[10px] text-zinc-500">
                  {plan}
                </p>
              ) : syncLabel ? (
                <p className="mt-0.5 flex items-center gap-1.5 truncate text-[10px] text-zinc-500">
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
            <ChevronRight className="h-3.5 w-3.5 text-zinc-500 transition group-hover/account:translate-x-0.5 group-hover/account:text-zinc-400" />
          </>
        )}
      </button>
    </div>
  );
}
