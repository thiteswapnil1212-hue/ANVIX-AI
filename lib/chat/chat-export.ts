/**
 * Chat export (Wave 1 feature 2) — pure builders + browser download.
 *
 * Client-only: no server route, no table, no quota. The builders work
 * from the existing `ChatConversation` type; content is reproduced
 * verbatim (no escaping — it is the user's own text) and only stored
 * fields are exported (no invented metadata: no token counts, no
 * model names — `ChatMessage` does not carry them). The ZIP reuses
 * the dependency-free `buildProjectZip` from lib/project/export-zip.
 *
 * See features-wave1-implementation-plan-2026-12-01.md §2.
 */

import { buildProjectZip } from "../project/export-zip.ts";
import type { ChatConversation, ChatMessage } from "./chat-state.ts";

export function formatExportTimestamp(iso: string | undefined): string {
  if (!iso) return "Unknown time";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Unknown time";
  return date.toLocaleString();
}

function exportDateStamp(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/** Filename-safe slug for a chat title (falls back to "chat"). */
export function slugifyChatTitle(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60)
    .replace(/-$/g, "");
  return slug || "chat";
}

export function chatExportFilename(
  title: string,
  ext: "md" | "txt",
  now: Date = new Date()
): string {
  return `anvix-chat-${slugifyChatTitle(title)}-${exportDateStamp(now)}.${ext}`;
}

export function allChatsExportFilename(now: Date = new Date()): string {
  return `anvix-chats-${exportDateStamp(now)}.zip`;
}

function messageHeading(message: ChatMessage): string {
  const who = message.role === "user" ? "You" : "ANVIX AI";
  const when = formatExportTimestamp(message.createdAt);
  const pinned = message.pinned ? " [Pinned]" : "";
  return `${who} — ${when}${pinned}`;
}

function variantBlocks(message: ChatMessage): string[] {
  if (!message.variants || message.variants.length <= 1) return [];
  const active = message.activeVariantIndex ?? message.variants.length - 1;
  const blocks: string[] = ["", "Alternate answers (this session):"];
  message.variants.forEach((variant, index) => {
    if (index === active) return;
    blocks.push("", `### Alternate answer ${index + 1}`, "", variant);
  });
  return blocks;
}

export function conversationToMarkdown(
  conversation: ChatConversation
): string {
  const lines: string[] = [
    `# ${conversation.title}`,
    "",
    `Exported from ANVIX on ${exportDateStamp()}.`,
    `Chat started: ${formatExportTimestamp(conversation.createdAt)}.`,
    "",
  ];

  if (conversation.messages.length === 0) {
    lines.push("(No messages yet.)", "");
    return lines.join("\n");
  }

  for (const message of conversation.messages) {
    lines.push(`## ${messageHeading(message)}`, "", message.content, "");
    lines.push(...variantBlocks(message));
  }

  return lines.join("\n");
}

export function conversationToText(
  conversation: ChatConversation
): string {
  const lines: string[] = [
    conversation.title,
    `Exported from ANVIX on ${exportDateStamp()}.`,
    `Chat started: ${formatExportTimestamp(conversation.createdAt)}.`,
    "",
  ];

  if (conversation.messages.length === 0) {
    lines.push("(No messages yet.)", "");
    return lines.join("\n");
  }

  for (const message of conversation.messages) {
    const who = message.role === "user" ? "You" : "ANVIX AI";
    const when = formatExportTimestamp(message.createdAt);
    const pinned = message.pinned ? " [Pinned]" : "";
    lines.push(`${who} [${when}]${pinned}:`, message.content, "");
    if (message.variants && message.variants.length > 1) {
      const active = message.activeVariantIndex ?? message.variants.length - 1;
      lines.push("Alternate answers (this session):");
      message.variants.forEach((variant, index) => {
        if (index === active) return;
        lines.push("", `Alternate answer ${index + 1}:`, variant, "");
      });
    }
  }

  return lines.join("\n");
}

export interface ExportedConversation {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  folder: string | null;
  tags: string[];
  messages: {
    id: string;
    role: "user" | "assistant";
    content: string;
    createdAt: string;
    pinned: boolean;
  }[];
}

export function conversationsToJson(
  conversations: ChatConversation[]
): string {
  const exported: ExportedConversation[] = conversations.map(
    (conversation) => ({
      id: conversation.id,
      title: conversation.title,
      createdAt: conversation.createdAt,
      updatedAt: conversation.updatedAt,
      folder: conversation.folder ?? null,
      tags: conversation.tags ?? [],
      messages: conversation.messages.map((message) => ({
        id: message.id,
        role: message.role,
        content: message.content,
        createdAt: message.createdAt ?? conversation.updatedAt,
        pinned: message.pinned === true,
      })),
    })
  );
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      app: "ANVIX",
      version: 1,
      conversations: exported,
    },
    null,
    2
  );
}

/**
 * Build the all-chats archive: one Markdown file per conversation
 * plus `anvix-chats.json`. An empty list still yields a valid zip
 * with only the JSON file — never an error.
 */
export function buildAllChatsZip(
  conversations: ChatConversation[]
): Uint8Array {
  const files = conversations.map((conversation) => ({
    path: `${slugifyChatTitle(conversation.title)}.md`,
    content: conversationToMarkdown(conversation),
  }));
  files.push({
    path: "anvix-chats.json",
    content: conversationsToJson(conversations),
  });
  return buildProjectZip(files);
}

/** Browser-only download of a text file (the ResearchPanel pattern). */
export function downloadTextFile(
  filename: string,
  content: string,
  mime: string
): void {
  if (typeof document === "undefined") return;
  downloadBlob(filename, new Blob([content], { type: mime }));
}

/** Browser-only download of a blob. */
export function downloadBlob(filename: string, blob: Blob): void {
  if (typeof document === "undefined") return;
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
