// Pictorial art for Settings — avatar monogram, empty-state
// illustrations, and brand marks.
//
// No logo files ship in public/ and binary assets cannot be pushed,
// so the brand marks are hand-drawn, simplified inline SVGs — NOT
// pixel-perfect trademark paths. Each mark pairs with the existing
// brand-name text, so the goal is visual distinction, not brand
// fidelity. The GitHub mark is the exception: it uses the widely
// published simple-icons octocat path (a single fill path), because
// no simple geometric sketch of it reads as GitHub.
//
// Profile pictures: there is no avatar upload path anywhere —
// CloudProfile carries only email / displayName / provider /
// createdAt, and no storage bucket or avatar field exists — so the
// account avatar is a monogram display only. A real photo upload
// needs a storage decision first (see the P7 report).

import {
  BellRing,
  Brain,
  FileSearch,
  FileText,
  KeyRound,
} from "lucide-react";

/** Display name (or email) → 1–2 monogram letters. Never throws. */
export function monogramFor(name: string | null | undefined): string {
  const source = (name ?? "").trim();
  if (!source) return "?";
  // Email fallback: the part before "@".
  const words = source.split("@")[0].split(/[\s._-]+/).filter(Boolean);
  if (words.length === 0) return source.charAt(0).toUpperCase();
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0].charAt(0) + words[1].charAt(0)).toUpperCase();
}

/**
 * Gold monogram circle for "Your account". Derived from the display
 * name, falling back to the email initial — no photo upload exists
 * to wire it to.
 */
export function AccountAvatar({
  displayName,
  email,
  className = "h-14 w-14 text-lg",
}: {
  displayName: string;
  email: string | null | undefined;
  className?: string;
}) {
  const letters = monogramFor(displayName || email);
  return (
    <div
      aria-hidden="true"
      className={`flex shrink-0 items-center justify-center rounded-full border border-[#D4AF37]/40 bg-gradient-to-br from-[#D4AF37]/25 to-[#D4AF37]/[0.06] font-semibold text-[#E9C96B] ${className}`}
    >
      {letters}
    </div>
  );
}

const EMPTY_ART: Record<
  "api-keys" | "research" | "tasks" | "documents" | "memories",
  { icon: typeof KeyRound }
> = {
  "api-keys": { icon: KeyRound },
  research: { icon: FileSearch },
  tasks: { icon: BellRing },
  documents: { icon: FileText },
  memories: { icon: Brain },
};

/**
 * Small illustration for an empty section: a gold-tinted tile with
 * the section's icon, centred above the existing empty text. The
 * text itself is untouched — this only adds the picture.
 */
export function EmptyStateArt({
  kind,
}: {
  kind: "api-keys" | "research" | "tasks" | "documents" | "memories";
}) {
  const { icon: Icon } = EMPTY_ART[kind];
  return (
    <div aria-hidden="true" className="flex justify-center pb-1 pt-2">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-[#D4AF37]/20 bg-[#D4AF37]/[0.07]">
        <Icon className="h-6 w-6 text-[#D4AF37]" />
      </div>
    </div>
  );
}

/** Simplified four-colour "G" (four arcs + blue bar), as in P2's ProviderMark. */
export function GoogleMark({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M12 3.5 A8.5 8.5 0 0 1 20.5 12"
        fill="none"
        stroke="#4285F4"
        strokeWidth="3.2"
      />
      <path
        d="M3.5 12 A8.5 8.5 0 0 1 12 3.5"
        fill="none"
        stroke="#EA4335"
        strokeWidth="3.2"
      />
      <path
        d="M3.5 12 A8.5 8.5 0 0 0 12 20.5"
        fill="none"
        stroke="#FBBC05"
        strokeWidth="3.2"
      />
      <path
        d="M12 20.5 A8.5 8.5 0 0 0 20.5 12"
        fill="none"
        stroke="#34A853"
        strokeWidth="3.2"
      />
      <path
        d="M12 12 H19.5"
        fill="none"
        stroke="#4285F4"
        strokeWidth="3.2"
      />
    </svg>
  );
}

/**
 * Simplified Telegram mark: white paper plane on the Telegram-blue
 * disc. Hand-drawn plane (not the trademark path) — the blue disc +
 * plane + "Telegram" label next to it is what makes it read.
 */
export function TelegramMark({ className = "h-10 w-10" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="12" cy="12" r="12" fill="#229ED9" />
      <path
        d="M20.6 4.2 L3.9 10.6 L9.2 12.6 L11.4 18.9 L14.6 14.9 L18.9 18.4 Z"
        fill="#FFFFFF"
      />
      <path
        d="M20.6 4.2 L9.2 12.6 L18.9 18.4 L20.6 4.2 Z"
        fill="#D6EAF8"
        opacity="0.7"
      />
    </svg>
  );
}

/**
 * GitHub octocat mark — the widely published simple-icons path,
 * drawn in currentColor so it reads white on the dark card and
 * black on the gold button.
 */
export function GitHubMark({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      aria-hidden="true"
      focusable="false"
      fill="currentColor"
    >
      <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
    </svg>
  );
}

/**
 * Simplified Google Calendar mark: a calendar page whose header
 * band carries the four Google colours, with "31" in Google blue
 * below. Hand-drawn — the coloured band + date is what makes it
 * read as Google Calendar next to its label.
 */
export function GoogleCalendarMark({
  className = "h-5 w-5",
}: {
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <rect
        x="3"
        y="4.5"
        width="18"
        height="16.5"
        rx="2.5"
        fill="#FFFFFF"
      />
      <path
        d="M3 8.5 A2.5 2.5 0 0 1 5.5 6 H7.5 V11 H3 Z"
        fill="#EA4335"
      />
      <path d="M7.5 6 H12 V11 H7.5 Z" fill="#FBBC05" />
      <path d="M12 6 H16.5 V11 H12 Z" fill="#34A853" />
      <path
        d="M16.5 6 H18.5 A2.5 2.5 0 0 1 21 8.5 V11 H16.5 Z"
        fill="#4285F4"
      />
      <text
        x="12"
        y="18.5"
        textAnchor="middle"
        fontSize="7.5"
        fontWeight="700"
        fill="#4285F4"
        fontFamily="inherit"
      >
        31
      </text>
    </svg>
  );
}
