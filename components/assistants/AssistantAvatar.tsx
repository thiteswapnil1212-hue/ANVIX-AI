import {
  Bot,
  Brain,
  Braces,
  Briefcase,
  Compass,
  FileCheck,
  GraduationCap,
  Lightbulb,
  MessageSquare,
  PenLine,
  Sparkles,
  type LucideIcon,
} from "lucide-react";

/**
 * Pictorial (P6): one distinct line icon per assistant.
 *
 * Assistants carry no icon/avatar field (AssistantRecord and
 * StarterAssistant are name + instructions + tools only), so the
 * icon is derived from the name: the two starters get a fixed,
 * fitting icon, and any saved (user-created) assistant gets a
 * deterministic icon from its name hash, so the same assistant
 * always shows the same avatar. "No assistant" is the plain-chat
 * state, so it gets the neutral Bot mark in a zinc tile instead
 * of a gold one.
 */

const STARTER_ICONS: Record<string, LucideIcon> = {
  "DSA Interview Coach": Braces,
  "Resume Reviewer": FileCheck,
};

/** Fallback icons for saved assistants, picked by name hash. */
const SAVED_ICONS: LucideIcon[] = [
  Sparkles,
  Brain,
  Lightbulb,
  Compass,
  MessageSquare,
  PenLine,
  GraduationCap,
  Briefcase,
];

export function assistantIconForName(name: string): LucideIcon {
  const fixed = STARTER_ICONS[name];
  if (fixed) return fixed;
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return SAVED_ICONS[hash % SAVED_ICONS.length];
}

/** The icon for the picker's "No assistant" (plain chat) row. */
export const NO_ASSISTANT_ICON: LucideIcon = Bot;

/**
 * Render a lucide icon passed in as a prop. The icon value must
 * arrive via props (not be resolved in the rendering component's
 * body) so the static-components lint rule stays happy.
 */
export function AssistantIcon({
  icon: Icon,
  size,
}: {
  icon: LucideIcon;
  size: number;
}) {
  return <Icon style={{ width: size, height: size }} aria-hidden="true" />;
}

type AssistantAvatarProps = {
  /** Assistant name, or null for the "No assistant" plain-chat state. */
  name: string | null;
  /** Tile edge in px. Defaults to 32 (h-8 w-8). */
  size?: number;
};

export default function AssistantAvatar({
  name,
  size = 32,
}: AssistantAvatarProps) {
  const icon = name === null ? NO_ASSISTANT_ICON : assistantIconForName(name);
  const iconSize = Math.max(14, Math.round(size * 0.5));
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size }}
      className={
        name === null
          ? "flex shrink-0 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.04] text-zinc-400"
          : "flex shrink-0 items-center justify-center rounded-lg border border-[#D4AF37]/25 bg-[#D4AF37]/[0.12] text-[#D4AF37]"
      }
    >
      <AssistantIcon icon={icon} size={iconSize} />
    </span>
  );
}
