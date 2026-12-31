
"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  BookOpen,
  Brain,
  CalendarDays,
  Code2,
  History,
  LayoutTemplate,
  Mail,
  Menu,
  PanelLeftOpen,
  Search,
  X,
  type LucideIcon,
} from "lucide-react";

import { useAuth } from "@/components/auth/AuthProvider";
import { getAuthHeaders } from "@/lib/api/auth-headers";
import { shouldUseOwnKey } from "@/lib/byok/client";
import {
  fetchConversationList,
  fetchConversationMessages,
  fetchMessagesByIds,
  fetchProfile,
  isCompleteMessagePage,
  replaceMessagesDetailed,
  runExclusiveCloudSync,
  sendConversationKeepalive,
  softDeleteCloudConversation,
  syncConversation,
  syncConversationMeta,
  updateProfilePersonalisation,
  upsertConversation,
  type CloudConversation as CloudConversationShape,
} from "@/lib/supabase/cloud";
import {
  clearDeleteTombstone,
  pendingDeleteIds,
  recordDeleteTombstone,
} from "@/lib/supabase/delete-tombstones";
import {
  clearGuestKeys,
  readGuestConversations,
  selectMissingConversations,
} from "@/lib/chat/guest-migration";
import {
  createSpace,
  deleteSpace,
  fetchSpaces,
  moveConversationToSpace,
  removeConversationFromSpace,
  updateSpace,
  type Space,
  type SpaceMembership,
} from "@/lib/chat/spaces-api";
import {
  deleteUserTemplate,
  fetchUserTemplates,
  saveUserTemplate,
  type UserTemplate,
} from "@/lib/supabase/user-templates";
import { cleanPreviewText } from "@/lib/chat/preview-text";
import { buildHistoryForRequest } from "@/lib/chat/conversation-history";
import {
  appendVariantAnswer,
  defaultResendOptions,
  isRegenerateAllowed,
  seedVariantsForRegenerate,
  switchVariant,
} from "@/lib/chat/message-variants";
import {
  createTimestamp,
  normalizeMessage,
  sortConversations,
  toMeta,
  type ChatConversation,
  type ChatMessage,
  type ChatMeta,
  type StreamingOverlay,
} from "@/lib/chat/chat-state";
import {
  allChatsExportFilename,
  buildAllChatsZip,
  downloadBlob,
} from "@/lib/chat/chat-export";

import ChatSidebar from "./ChatSidebar";
import type { SpaceDocument } from "./SpacesSection";
import SectionsMenu from "./SectionsMenu";
import { useFocusTrap } from "@/hooks/use-focus-trap";
import { NAV_LINKS } from "@/lib/nav-links";
import ChatExportButton from "./ChatExportButton";
import MessageList from "./MessageList";
import ChatInput, { type ChatSendOptions } from "./ChatInput";
import ShareButton from "@/components/share/ShareButton";
import ArtifactViewer from "./ArtifactViewer";
import ResearchPanel from "./ResearchPanel";
import AppShell from "@/components/layout/AppShell";
import { parseChatEvents, type ChatEvent } from "@/lib/chat-events";
import { advanceDisplayedContent } from "@/lib/chat/paced-reveal";
import {
  PROMPT_TEMPLATES,
  getPromptTemplate,
} from "@/lib/prompt-templates";
import {
  daySeedMs,
  freshRank,
  labelsForMessage,
} from "@/lib/personalisation";
import {
  buildDynamicChips,
  recentChatTopics,
  type DynamicChip,
} from "@/lib/personalisation-dynamic";
import { mergeInferredLabels } from "@/lib/personalisation-inference";
import {
  cacheInferredLabels,
  readCachedInferredLabels,
  readCachedInferredUpdatedAt,
  setPersonalisationUserId,
  shouldTriggerInference,
  syncPersonalisationCounts,
  triggerPersonalisationInference,
} from "@/lib/personalisation-profile";
import { restoreArmStats } from "@/lib/ranking-bandit-sync";
import {
  consumeChipSource,
  dismissedIdList,
  readSignalStore,
  recentTopicLabels,
  recordArmShown,
  recordBanditEvent,
  recordChipSource,
  recordDismissed,
  recordShownIds,
  recordTemplateTap,
  recordTopicHits,
  seedSignalCounts,
  setSignalStoreUserId,
  topTopicLabels,
} from "@/lib/personalisation-signals";
import {
  banditRankingOn,
  CHIP_SOURCE_FRESH_MS,
  followThroughChipId,
} from "@/lib/ranking-bandit";
import {
  forkConversation,
  normalizeFolderName,
  normalizeTags,
} from "@/lib/chat-organization";
import {
  GeneratedImageError,
  requestGeneratedImage,
} from "@/lib/image-client";
import {
  buildImageChatTitle,
  generateChatTitle,
} from "@/lib/chat/chat-title";
import { shouldExtractNow } from "@/lib/memory";
import {
  extractMemoriesOnClose,
  requestMemoryExtraction,
} from "@/lib/memory-extract-client";
import type { ChatArtifact } from "@/lib/artifacts";
import {
  canStartResearch,
  isResearchTerminal,
  type ResearchRun,
} from "@/lib/research";
import { Button } from "@/components/ui/button";

type Message = ChatMessage;

/**
 * Pictorial (P4): one line icon per starter-template chip on the
 * chat empty state. Copy and behaviour unchanged — icons only.
 */
const EMPTY_STATE_TEMPLATE_ICONS: Record<string, LucideIcon> = {
  "cold-email": Mail,
  "explain-code": Code2,
  "dsa-practice": Brain,
  "explain-topic": BookOpen,
  "study-plan": CalendarDays,
  "landing-page": LayoutTemplate,
};

/**
 * Pictorial (P4): gold-on-black orbit art behind the empty-state
 * logo. Concentric rings + a tilted orbit + a small triangle
 * echoing the ANVIX mark, in thin gold strokes. Decorative only.
 */
function EmptyStateArt() {
  return (
    <svg
      viewBox="0 0 200 200"
      aria-hidden="true"
      className="absolute inset-0 h-full w-full"
    >
      <circle
        cx="100"
        cy="100"
        r="96"
        fill="none"
        className="stroke-gold"
        strokeOpacity="0.18"
        strokeDasharray="2 6"
      />
      <circle
        cx="100"
        cy="100"
        r="78"
        fill="none"
        stroke="#FFFFFF"
        strokeOpacity="0.07"
      />
      <ellipse
        cx="100"
        cy="100"
        rx="96"
        ry="38"
        fill="none"
        className="stroke-gold"
        strokeOpacity="0.25"
        transform="rotate(-25 100 100)"
      />
      <path
        d="M100 22 L112 44 L88 44 Z"
        fill="none"
        className="stroke-gold"
        strokeOpacity="0.5"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <circle cx="172" cy="62" r="3" className="fill-gold" fillOpacity="0.6" />
      <circle cx="28" cy="138" r="2" className="fill-gold" fillOpacity="0.4" />
      <circle cx="140" cy="170" r="2" fill="#FFFFFF" fillOpacity="0.3" />
    </svg>
  );
}

// Resolve the send options for an edit/regenerate resend (Wave 1
// feature 1): (1) the turn's own options, when this session still
// holds them — answered turns delete theirs on success (see
// handleSend), so this usually only hits for failed turns; (2) the
// last options used in this conversation this session; (3) the
// smart/fast default, so a resend after reload still works instead
// of failing silently. The fallback may differ from the original
// turn's mode — that is the documented approximation, not a bug.
function resolveResendOptions(
  assistantMessageId: string | null,
  sendOptionsById: Map<string, ChatSendOptions>,
  lastOptionsByConversation: Map<string, ChatSendOptions>,
  conversationId: string
): ChatSendOptions {
  if (assistantMessageId) {
    const turnOptions = sendOptionsById.get(assistantMessageId);
    if (turnOptions) return turnOptions;
  }
  return (
    lastOptionsByConversation.get(conversationId) ?? defaultResendOptions()
  );
}

type ChatApiError = {
  error?: string;
};

type ActiveRequest = {
  controller: AbortController;
  reader: ReadableStreamDefaultReader<Uint8Array> | null;
  stopped: boolean;
};

/** In-flight streamed answer (hot path): lives in a ref, never in the store. */
type StreamingState = StreamingOverlay;

// P0b: the text committed when a stream ends with no assistant
// answer — the bubble renders Retry for it (status "error").
const EMPTY_COMPLETION_RETRY_TEXT =
  "The answer didn't arrive — tap to retry";

// P3: cheap content fingerprint (FNV-1a) for the active
// conversation's messages — see sidebarSignature below.
function hashMessages(messages: ChatMessage[]): string {
  let hash = 0x811c9dc5;
  for (const message of messages) {
    const text = `${message.id ?? ""}:${message.role}:${message.content};`;
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
  }
  return (hash >>> 0).toString(36);
}

// Retry backoff: 10 s doubling to a 5-minute cap.
function retryDelayMs(attempt: number): number {
  return Math.min(10_000 * 2 ** attempt, 300_000);
}

export default function ChatLayout() {
  // Signed-in-only (AuthGate): the conversation list starts empty
  // and loads from the cloud on sign-in. There is no local guest
  // state anymore — the cloud is the only persistence.
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  // Split state (perf): the metadata list + only the loaded messages.
  // The cloud list loads metadata only; a conversation's messages
  // load on demand when selected.
  const [conversationList, setConversationList] = useState<ChatMeta[]>(
    []
  );

  const [messagesById, setMessagesById] = useState<
    Record<string, ChatMessage[]>
  >({});

  // A2 item 31: conversation metas paged in ONLY for chip topics
  // (see the widening effect) — never shown in the sidebar, which
  // stays paginated. Cleared on user change with the list below.
  const [chipTopicMetas, setChipTopicMetas] = useState<ChatMeta[]>([]);

  const [activeConversationId, setActiveConversationId] =
    useState<string | null>(null);

  const [isTyping, setIsTyping] = useState(false);
  // Audit H3: announce when a streamed reply finishes.
  const [replyAnnouncement, setReplyAnnouncement] = useState("");
  const wasTypingRef = useRef(false);
  useEffect(() => {
    if (wasTypingRef.current && !isTyping) {
      setReplyAnnouncement("Reply complete.");
      const timer = setTimeout(() => setReplyAnnouncement(""), 4000);
      wasTypingRef.current = isTyping;
      return () => clearTimeout(timer);
    }
    wasTypingRef.current = isTyping;
  }, [isTyping]);

  // P5 #7 / P2-28: bumps after every send completes — success, stop,
  // or failure — so the usage chip refetches. A stopped or failed
  // send can still move the count (the server records usage when the
  // request starts, and a partial stream was served), so gating the
  // bump on success left the chip stale. The chip's effect only
  // watches its key, and the active thread alone never changes
  // mid-thread. No polling: a send is the only moment the count
  // can move.
  const [usageRefreshNonce, setUsageRefreshNonce] = useState(0);

  // Regenerate counts per conversation (Wave 1 feature 1): the
  // 5-per-conversation session cap. State (not a ref) so the
  // Regenerate button disables live when the cap is hit. Resets on
  // reload — the shared-quota server caps are the durable guard.
  const [regenerateCounts, setRegenerateCounts] = useState<
    Record<string, number>
  >({});

  // Export-all in progress (Wave 1 feature 2): the footer button
  // disables while the archive is being assembled.
  const [exportingAllChats, setExportingAllChats] = useState(false);

  // P5 #6: a cloud delete that fails (even after its retry) is
  // shown, not swallowed — the banner below the message list
  // carries it, and the id stays in knownCloudIdsRef so the next
  // sync retries the delete.
  const [syncError, setSyncError] = useState<string | null>(null);
  // P1-19: the banner error above auto-clears after 10 s, so the
  // footer must NOT derive from it alone — it would flip back to
  // "Synced" while the change is still unsynced. This flag persists
  // until a flush fully succeeds, so the footer stays honest.
  const [syncFailed, setSyncFailed] = useState(false);
  // Reliability (2026-12-10) — C1: the LIST load can fail too, and
  // a failed load must not read as "Synced" with an empty sidebar.
  // `listLoadFailed` persists until the next successful list load
  // (the banner's syncError auto-clears after 10 s, so the footer
  // cannot derive from it alone — same reason as syncFailed above).
  const [listLoadFailed, setListLoadFailed] = useState(false);
  // Reliability (2026-12-10) — C1: retry tick for the list load.
  // The load effect's deps are [user] only, so a failed load never
  // retried until sign-out/in or the hourly token refresh. Bumping
  // this re-runs the effect.
  const [listLoadRetryTick, setListLoadRetryTick] = useState(0);
  // P1-20: true from the moment a change lands until its flush
  // completes — the footer shows "Syncing…" in that window, never
  // "Synced" for unflushed state.
  const [syncPending, setSyncPending] = useState(false);
  // Q2-2: true from a pin toggle until a cloud flush fully
  // completes — the pinned strip shows "Saving…" in that window.
  // The footer "Syncing…" is global; this flag is pin-specific.
  const [pinSaving, setPinSaving] = useState(false);
  // Q2-2: the toggle's own tick can see syncPending false (the
  // debounced effect sets it on re-render), so the clear effect
  // below only clears after a flush was observed pending.
  const pinFlushStartedRef = useRef(false);
  // Q1-2: true once the first conversation-list fetch has resolved
  // (success or exhausted retries). Until then ChatSidebar shows a
  // skeleton instead of the "No chats yet" empty state.
  const [conversationsLoaded, setConversationsLoaded] = useState(false);

  // In-chat find (Wave 2): the toolbar button toggles the bar;
  // MessageList owns the query and the active match.
  const [findOpen, setFindOpen] = useState(false);

  // Save prompt as template (Wave 2): the user's own templates
  // (loaded once per sign-in, refreshed after a save/delete) and
  // the message ids saved as templates (their buttons read
  // "Saved ✓") — Q2-6 seeds the set from the templates'
  // source_message_id on load, so the markers survive reload.
  // templateNotice is the honest failure line — most importantly
  // "not set up yet" until migration 0021 is applied live —
  // shown as a dismissible banner above the composer.
  const [userTemplates, setUserTemplates] = useState<UserTemplate[]>([]);
  const [savedTemplateMessageIds, setSavedTemplateMessageIds] =
    useState<Set<string>>(new Set());
  const [templateNotice, setTemplateNotice] = useState<string | null>(
    null
  );

  // Follow-up chips (Wave 2, persisted in I3): suggestions live ON
  // the assistant message object (`message.followUps`, migration
  // 0036) — writing them there is what marks the conversation
  // dirty, so the debounced flush persists them with the next sync.
  // Only the in-flight spinner stays session-only by design: a
  // reload re-creates this map empty, so it can never show a stuck
  // spinner, while stored chips render immediately from the row.
  const [followUpsLoadingByMessage, setFollowUpsLoadingByMessage] =
    useState<Record<string, boolean>>({});
  // In-flight request guard: the "Suggest" button unmounts once
  // requested, but a double-tap could still fire twice.
  const followUpsRequestingRef = useRef(new Set<string>());

  // Spaces (Wave 2): the user's Spaces, conversation memberships,
  // and the active sidebar filter. Memberships are a flat list so
  // the sidebar filter and the composer spaceId are both one memo.
  const [spaces, setSpaces] = useState<Space[]>([]);
  const [spaceMemberships, setSpaceMemberships] = useState<
    SpaceMembership[]
  >([]);
  const [activeSpaceId, setActiveSpaceId] = useState<string | null>(null);

  // I-24: the user's RAG documents, loaded once per sign-in
  // alongside Spaces (max 10 documents/user, so one list call
  // covers every Space). The active Space's slice is a client-side
  // filter — GET /api/rag/documents takes no spaceId, and the list
  // is small enough that a per-Space fetch would buy nothing.
  // Uploads happen in Settings, so a document added after sign-in
  // appears on the next sign-in.
  const [ragDocuments, setRagDocuments] = useState<SpaceDocument[]>([]);

  const activeSpaceDocuments = useMemo(
    () =>
      activeSpaceId
        ? ragDocuments.filter((doc) => doc.spaceId === activeSpaceId)
        : [],
    [ragDocuments, activeSpaceId]
  );

  // A new chat joins its Space only after its row exists in the
  // cloud (the link route checks the conversations row). Cloud sync
  // is debounced ~900 ms, so handleSend queues the join here and
  // the sync effect drains it after the upsert lands.
  const pendingSpaceJoinRef = useRef(new Map<string, string>());

  const conversationSpaceMap = useMemo(
    () =>
      new Map(
        spaceMemberships.map((membership) => [
          membership.conversationId,
          membership.spaceId,
        ])
      ),
    [spaceMemberships]
  );

  // The Space a send belongs to: the active filter when one is set
  // (a new chat is created inside it), otherwise the open chat's
  // own Space. ChatInput passes this as spaceId → the chat route
  // scopes RAG retrieval and instructions to it.
  const activeConversationSpaceId = useMemo(() => {
    if (activeSpaceId) return activeSpaceId;
    if (!activeConversationId) return null;
    return conversationSpaceMap.get(activeConversationId) ?? null;
  }, [activeSpaceId, activeConversationId, conversationSpaceMap]);

  const spaceFilteredThreadIds = useMemo(() => {
    if (!activeSpaceId) return null;
    return new Set(
      spaceMemberships
        .filter((membership) => membership.spaceId === activeSpaceId)
        .map((membership) => membership.conversationId)
    );
  }, [activeSpaceId, spaceMemberships]);

  useEffect(() => {
    if (!syncError) return;
    const timer = setTimeout(() => setSyncError(null), 10_000);
    return () => clearTimeout(timer);
  }, [syncError]);

  useEffect(() => {
    if (!templateNotice) return;
    const timer = setTimeout(() => setTemplateNotice(null), 10_000);
    return () => clearTimeout(timer);
  }, [templateNotice]);

  // A template picked on the empty state, seeded into the composer.
  const [composerSeed, setComposerSeed] = useState<{
    text: string;
    nonce: number;
  } | null>(null);

  // Landing example asks arrive as /chat?ask=… — seed the composer
  // with that exact question (audit Medium-15), then strip the
  // param so a reload does not re-seed it.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const ask = params.get("ask")?.trim();
    if (!ask) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- URL is an external system read once after mount; lazy init would break hydration
    setComposerSeed({ text: ask.slice(0, 500), nonce: Date.now() });
    params.delete("ask");
    const query = params.toString();
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${query ? `?${query}` : ""}`
    );
  }, []);

  // Personalisation (P1, fresh feed v5): the local signal store is
  // the ranking input — taps + chat topics, observed only, never
  // asked. `signalVersion` bumps after a tap so the empty-state
  // chips re-rank from the fresh store; `feedSeed` is fixed at
  // mount to the START OF THE CURRENT DAY (A4 item 13), so the
  // exploration picks are stable within a day and different the
  // next day. A `Date.now()` seed reshuffled the whole chip set on
  // every reload — the home chips looked different on each visit
  // for no reason.
  const [signalVersion, setSignalVersion] = useState(0);
  const [feedSeed] = useState(() => daySeedMs());

  // Personalisation (P3): the last inference run, as cached locally
  // (refreshed from the profile row when it loads). Drives the
  // background inference trigger.
  //
  // A1 item 45: this must start as null, NOT read from the cache
  // here — the useState initializer runs BEFORE the bind below, so
  // it would read the previous user's cached run time (or [] when
  // unbound). The bound cache is synced in an effect after the
  // bind lands; the profile load below overwrites it from the row.
  const [inferredUpdatedAt, setInferredUpdatedAt] = useState<
    string | null
  >(null);

  // Record the topics of one user message — the message's own words
  // (rules level: stopwords removed, spelling variants folded).
  // Storage-safe (never throws); the send/save path never waits.
  const recordMessageTopics = useCallback((text: string) => {
    recordTopicHits(labelsForMessage(text));
  }, []);

  const handleUseTemplate = useCallback((templateId: string) => {
    const template = getPromptTemplate(templateId);
    if (!template) return;
    // Personalisation (P1): observe the tap — the empty-state chips
    // re-rank from the fresh store (signalVersion bumps below).
    recordTemplateTap(templateId);
    // RL P1 (log-only): remember the chip that filled the composer
    // — if the next send starts a conversation, it is tagged with
    // this chip so a 2nd message counts as follow-through.
    pendingChipSourceRef.current = { chipId: templateId, at: Date.now() };
    setSignalVersion((version) => version + 1);
    setComposerSeed({
      text: template.prompt,
      nonce: Date.now(),
    });
  }, []);

  // Personalisation (P2): "not interested" on a home chip — the
  // dismissal is recorded and the chips re-rank from the fresh
  // store, so the chip sinks out of the next render. The × is a
  // separate button from the chip, so dismissing never fills the
  // composer.
  const handleDismissTemplate = useCallback((templateId: string) => {
    recordDismissed(templateId);
    setSignalVersion((version) => version + 1);
  }, []);

  // Personalisation (P1-4): Personalise → Clear wipes the store,
  // the cached inferred labels and the profile columns (via the
  // panel in ChatSidebar) — bump the ranking invalidation so the
  // on-screen chips re-rank from the wiped store immediately,
  // instead of keeping the old personalised order until the next
  // tap/send/reload. Stable identity: ChatSidebar is memoised.
  const handlePersonalisationCleared = useCallback(() => {
    setSignalVersion((version) => version + 1);
  }, []);

  // Artifact open in the side panel (null = panel closed).
  const [openArtifact, setOpenArtifact] =
    useState<ChatArtifact | null>(null);

  // Deep research run shown in the side panel. The panel slot is
  // shared with artifacts: `sidePanel` says which one is visible;
  // a research run keeps polling in the background while an artifact
  // is on top, and its finished report also lands in chat history.
  const [sidePanel, setSidePanel] = useState<
    "artifact" | "research" | null
  >(null);
  const [researchRun, setResearchRun] =
    useState<ResearchRun | null>(null);
  const [researchBusy, setResearchBusy] = useState(false);
  // P1-10: bumps whenever ChatLayout learns the research day is
  // spent (pre-check refusal, or a run just started) — ChatInput
  // watches it and switches its toggle off with the "used today"
  // note, so the toggle can never sit ON while the cap is spent.
  const [researchSpentNonce, setResearchSpentNonce] = useState(0);
  const researchConversationIdRef = useRef<string | null>(null);
  const researchAdvanceFailuresRef = useRef(0);

  // Step 5 pagination: sidebar "show more" (the cloud list loads
  // 20 conversations per page) and MessageList "load earlier
  // messages" (cloud messages load 100 per conversation).
  const [hasMoreConversations, setHasMoreConversations] = useState(false);
  const [loadingMoreConversations, setLoadingMoreConversations] =
    useState(false);
  const [hasEarlierMessages, setHasEarlierMessages] = useState(false);
  const [loadingEarlierMessages, setLoadingEarlierMessages] =
    useState(false);

  const router = useRouter();
  const { user, loading: authLoading } = useAuth();

  // Per-user personalisation: bind the inferred-labels cache and
  // the signal store to the signed-in user (null = guest/unbound,
  // fail closed) on EVERY render, before any child renders — the
  // parent renders before its children, so AssistantPicker,
  // TemplatePicker, and the home chips read the bound user's keys
  // from their first read. The setters are idempotent for the same
  // user and reset the in-memory mirror when the user changes, so
  // an SPA account switch cannot leak through memory either.
  setPersonalisationUserId(user?.id ?? null);
  setSignalStoreUserId(user?.id ?? null);

  // Personalisation (P3, A1 item 45): sync the inference run time
  // from the bound cache AFTER the bind above lands on this render
  // — the initializer above cannot read it (it runs before the
  // bind). Microtask setState: react-hooks/set-state-in-effect
  // forbids a synchronous setState in the effect body (see the
  // !user branch of the conversation-load effect for the same
  // pattern). The profile load below overwrites this from the row
  // when it lands.
  useEffect(() => {
    void (async () => {
      setInferredUpdatedAt(readCachedInferredUpdatedAt());
    })();
  }, [user]);

  // A1 item 45: unmount resets the module mirror — leaving /chat
  // unbinds the cache and the signal store, so a later mount (or
  // another user's session) can never read the previous user's
  // cached labels through memory. Mount-only effect: the cleanup
  // runs on unmount alone, never on user change (the bind above
  // re-binds on every render).
  useEffect(() => {
    return () => {
      setPersonalisationUserId(null);
      setSignalStoreUserId(null);
    };
  }, []);

  // P6 #11: there is no plan/billing system in the app — the
  // "Free plan" default and the old "Cloud sync on" line were both
  // guesses, never data. The footer shows sync status instead, and
  // `plan` is passed empty so nothing invented renders there.
  const footerSyncLabel = authLoading
    ? "Checking your account…"
    : !user
      ? "Saved on this device"
      : syncError || syncFailed || listLoadFailed
        ? "Sync failed"
        : syncPending
          ? "Syncing…"
          : "Synced";
  const footerSyncTone: "ok" | "warn" | "idle" =
    authLoading || !user
      ? "idle"
      : syncError || syncFailed || listLoadFailed
        ? "warn"
        : syncPending
          ? "idle"
          : "ok";

  // Cloud sync bookkeeping: which conversation snapshots are already in
  // Supabase, and which ids existed there (so deletions propagate).
  const cloudReadyRef = useRef(false);
  // Branch A: loaded-ness guards for the sync (2026-12-09). The sync
  // cannot tell "not loaded yet" from "the user deleted everything"
  // from the lists alone, so the two are tracked separately:
  // - loadedUserIdRef: the user id whose list was last loaded. A
  //   load-effect re-run for the SAME user (hourly token refresh
  //   delivers a new user object) must not wipe the in-memory
  //   list/messages; a different user still gets the full
  //   A1-item-46 reset.
  // - loadedMessageIdsRef: the conversation ids whose message set
  //   is COMPLETE (fetched, or built locally from an empty start).
  //   The flush only stale-deletes / clears for ids in this set;
  //   anything else syncs meta-only or upsert-only.
  const loadedUserIdRef = useRef<string | null>(null);
  const loadedMessageIdsRef = useRef(new Set<string>());
  // Branch A item 5: one delayed retry flush after a failed flush
  // (~10 s), so a failure heals without waiting for the next state
  // change — the D1 chip flush failed with no further change for
  // 50 s and nothing ever retried it.
  const cloudSyncRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );
  // Reliability (2026-12-10) — C1: the list-load retry timer. A
  // failed list load arms one ~10 s retry (bumping listLoadRetryTick);
  // it is cleared on the next successful load and on sign-out.
  const listLoadRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );
  // Audit 2026-12-31: retry backoff — 10 s doubling to a 5-minute
  // cap, reset on success, instead of a full retry every 10 s
  // forever.
  const cloudSyncRetryAttemptRef = useRef(0);
  // Latest exclusive-flush wrapper for the retry timer inside
  // flushCloudSyncOnce (a direct dep would cycle: wrapper ->
  // Once -> wrapper, recreating both every render).
  const flushCloudSyncRef = useRef<
    | ((
        list: ChatMeta[],
        messagesByConversation: Record<string, ChatMessage[]>,
        options?: { keepalive?: boolean }
      ) => Promise<void>)
    | null
  >(null);
  const listLoadRetryAttemptRef = useRef(0);

  const syncedSnapshotsRef = useRef(new Map<string, string>());
  const knownCloudIdsRef = useRef(new Set<string>());
  const conversationListRef = useRef<ChatMeta[]>([]);
  const messagesByIdRef = useRef<Record<string, ChatMessage[]>>({});
  // Send options per assistant message id (P0b retry): ChatInput
  // owns the mode / thinking / web / assistant controls, so
  // ChatLayout cannot reconstruct a turn's options from state —
  // the failed turn's own options are kept here so Retry resends
  // exactly that request. Entries for answered turns are deleted
  // on the success path; failed turns keep theirs so Retry stays
  // available.
  const sendOptionsByAssistantIdRef = useRef(
    new Map<string, ChatSendOptions>()
  );
  // Last send options per conversation (Wave 1 feature 1): edit and
  // regenerate resend a turn whose own options were deleted on
  // success, so the last options used in this conversation are the
  // fallback before the smart/fast default (see
  // resolveResendOptions). Updated on every handleSend.
  const lastSendOptionsRef = useRef(
    new Map<string, ChatSendOptions>()
  );
  // RL P1 (log-only): the chip that filled the composer, awaiting
  // the send that starts a conversation — set by
  // handleUseTemplate / handleUseDynamicChip, consumed (one-shot)
  // when handleSend creates the conversation. A ref, not state:
  // the send reads it synchronously in the same tick as the tap.
  const pendingChipSourceRef = useRef<{
    chipId: string;
    at: number;
  } | null>(null);
  const cloudSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Per-conversation "load earlier" availability (a full 100-message
  // page means older messages may exist).
  const earlierAvailableRef = useRef(new Map<string, boolean>());

  useEffect(() => {
    conversationListRef.current = conversationList;
  }, [conversationList]);
  useEffect(() => {
    messagesByIdRef.current = messagesById;
  }, [messagesById]);
  // Cloud rows need a concrete timestamp on every message; local
  // messages may omit it, so fall back to the conversation's.
  // Stable identity (P1-20): the extracted flushCloudSync closes
  // over it.
  const toCloudConversation = useCallback(
    (conversation: ChatConversation): CloudConversationShape => ({
      ...conversation,
      messages: conversation.messages.map((message) => ({
        ...message,
        createdAt: message.createdAt ?? conversation.updatedAt,
      })),
    }),
    []
  );


  // Load one conversation's messages on demand from the cloud.
  // Already-loaded conversations are a no-op.
  const ensureMessagesLoaded = useCallback(
    async (id: string) => {
      if (messagesByIdRef.current[id] !== undefined) return;

      if (!user) return;

      const fetched = await fetchConversationMessages(user.id, id);
      if (fetched === null) {
        // Branch A: a failed fetch leaves the entry UNLOADED — never
        // write [] here. [] means "loaded and empty" and the next
        // flush would treat it as an intended clear and delete the
        // cloud rows. The conversation syncs meta-only until a load
        // succeeds.
        return;
      }
      // Reliability (2026-12-10) — B1: a full 100-message page is
      // NOT a complete set. Mark the id loaded only on a short page;
      // older pages load on demand, and the flush must not
      // stale-delete rows it never saw. `handleLoadEarlierMessages`
      // marks the id complete when a short/empty page arrives.
      if (isCompleteMessagePage(fetched.length, 100)) {
        loadedMessageIdsRef.current.add(id);
      }
      setMessagesById((prev) => ({ ...prev, [id]: fetched }));
      earlierAvailableRef.current.set(
        id,
        !isCompleteMessagePage(fetched.length, 100)
      );
      setHasEarlierMessages(!isCompleteMessagePage(fetched.length, 100));
      // These messages just came from the cloud, so the next sync
      // pass must not re-upload them as if they were local changes.
      const meta = conversationListRef.current.find(
        (conversation) => conversation.id === id
      );
      if (meta) {
        syncedSnapshotsRef.current.set(
          id,
          JSON.stringify({ ...meta, messages: fetched })
        );
      }
    },
    [user]
  );

  // On sign-in: load the conversation LIST first (metadata only,
  // latest 20), then the active conversation's messages on demand.
  // One-time guest migration: if this browser still holds guest
  // chats from before the wall, every conversation whose id is NOT
  // already in the cloud is imported (merge by id), then the old
  // guest keys are deleted so a second sign-in never re-imports.
  //
  // P6: the cloud list renders FIRST and the guest import runs
  // after it — the old order awaited every guest sync before the
  // first setConversationList, so the sidebar sat empty while the
  // imports ran. A failed first fetch also retries (up to 3
  // attempts): the old code returned early on null without setting
  // cloudReady, and the effect's deps are [user] only, so nothing
  // ever retried and the sidebar stayed empty.
  //

  useEffect(() => {
    if (!user) {
      cloudReadyRef.current = false;
      loadedUserIdRef.current = null;
      loadedMessageIdsRef.current = new Set();
      if (cloudSyncRetryTimerRef.current) {
        clearTimeout(cloudSyncRetryTimerRef.current);
        cloudSyncRetryTimerRef.current = null;
      }
      // Reliability (2026-12-10) — C1: a pending list-load retry
      // belongs to the signed-out user; drop it with the rest.
      if (listLoadRetryTimerRef.current) {
        clearTimeout(listLoadRetryTimerRef.current);
        listLoadRetryTimerRef.current = null;
      }
      // Stack fix-up: reset in a microtask, not the effect body —
      // react-hooks/set-state-in-effect forbids synchronous setState
      // here; the other setStates in this effect live in the async
      // fetch callback below, which the rule allows.
      //
      // A1 item 46: sign-out drops the previous user's list +
      // messages too — otherwise the inference-gate count (which
      // sums messagesById) still counts the previous user's
      // messages for the next user until their list loads.
      void (async () => {
        setConversationsLoaded(false);
        setConversationList([]);
        setMessagesById({});
        setActiveConversationId(null);
        // A2 item 31: the chip-only metas belong to the signed-out
        // user — drop them and re-arm the widening, or the next
        // user inherits the previous user's chip topics.
        setChipTopicMetas([]);
        topicsWindowWidenedRef.current = false;
      })();
      return;
    }

    let cancelled = false;
    const userId = user.id;

    void (async () => {
      // Branch A item 1: the flush is gated on cloudReady — take it
      // down FIRST, before the reset below, or the debounced flush
      // (900 ms) can fire on the intermediate empty list and delete
      // every known cloud conversation. It goes back up only after
      // the list load succeeds, below.
      cloudReadyRef.current = false;
      // Branch A item 4: a re-run for the SAME user (hourly token
      // refresh delivers a new user object) must not wipe the
      // in-memory list/messages — an unflushed change in that window
      // would be lost. Only a different user gets the full reset
      // (A1 item 46: the previous user's data must never leak into
      // the next user's session, including the inference-gate count).
      const sameUser = loadedUserIdRef.current === userId;
      if (!sameUser) {
        // A1 item 46: a direct account switch (A → B without passing
        // through !user) must not leave A's messages counted toward
        // B's inference gate — drop the previous user's list +
        // messages before loading the new user's. (This effect only
        // re-runs on [user] change — toCloudConversation is stable —
        // so this is not a per-render wipe.)
        setConversationList([]);
        setMessagesById({});
        setActiveConversationId(null);
        loadedMessageIdsRef.current = new Set();
        // A2 item 31: same as the sign-out branch above — the
        // chip-only metas and the widening guard belong to the
        // previous user, never the next one.
        setChipTopicMetas([]);
        topicsWindowWidenedRef.current = false;
      }
      let list: Awaited<ReturnType<typeof fetchConversationList>> = null;
      for (let attempt = 0; attempt < 3 && !list; attempt++) {
        if (attempt > 0) {
          await new Promise((resolve) =>
            setTimeout(resolve, 1_500 * attempt)
          );
        }
        if (cancelled) return;
        list = await fetchConversationList(userId);
      }
      if (cancelled) return;
      // Q1-2: the fetch resolved (even as a failure after all
      // retries) — clear the sidebar skeleton instead of leaving
      // it up forever. A failed load falls back to the empty
      // state, as before; the in-flight window is what this fix
      // covers.
      if (!list) {
        setConversationsLoaded(true);
        // Reliability (2026-12-10) — C1: a failed list load must
        // not read as "Synced" with zero chats. Show the failure
        // (banner + footer via listLoadFailed, which survives the
        // banner's 10 s auto-dismiss) and retry in ~10 s — the
        // local data is kept (same-user re-runs skip the reset
        // above) and the cloud is never overwritten, because
        // cloudReady stays false and no flush can run.
        setSyncError(
          "Couldn't load your chats from the cloud — retrying…"
        );
        setListLoadFailed(true);
        if (listLoadRetryTimerRef.current === null) {
          const delay = retryDelayMs(listLoadRetryAttemptRef.current);
          listLoadRetryAttemptRef.current += 1;
          listLoadRetryTimerRef.current = setTimeout(() => {
            listLoadRetryTimerRef.current = null;
            setListLoadRetryTick((tick) => tick + 1);
          }, delay);
        }
        return;
      }
      // Reliability (2026-12-10) — C1: the load succeeded — clear
      // the failure flag and any pending retry.
      setListLoadFailed(false);
      listLoadRetryAttemptRef.current = 0;
      if (listLoadRetryTimerRef.current) {
        clearTimeout(listLoadRetryTimerRef.current);
        listLoadRetryTimerRef.current = null;
      }

      // Render the cloud list now — the guest import below must
      // not block the sidebar.
      // Durable delete tombstones (audit S5): a chat deleted in a
      // previous session whose cloud delete never confirmed must
      // not resurrect from this list. Filter it out here; it stays
      // in knownCloudIdsRef below so the flush replays the delete.
      // A tombstone whose row is already gone is cleared.
      const pendingDeletes = pendingDeleteIds(userId);
      for (const tombstoneId of pendingDeletes) {
        if (!list.some((meta) => meta.id === tombstoneId)) {
          clearDeleteTombstone(userId, tombstoneId);
        }
      }
      const cloudList = sortConversations(
        list.filter((meta) => !pendingDeletes.has(meta.id))
      );
      // Branch A item 4: preserve an unflushed local-only
      // conversation across a same-user re-run — the cloud list
      // alone would drop a chat created but not yet flushed. Only
      // conversations whose serialized state differs from their
      // snapshot are preserved (a synced conversation that vanished
      // from the cloud list stays gone; a different user's reset
      // above already emptied the list, so nothing is preserved
      // across an account switch).
      const preserved = conversationListRef.current.filter((meta) => {
        if (cloudList.some((cloud) => cloud.id === meta.id)) return false;
        const messages = messagesByIdRef.current[meta.id];
        const serialized = JSON.stringify({
          ...meta,
          messages: messages ?? [],
        });
        return syncedSnapshotsRef.current.get(meta.id) !== serialized;
      });
      const mergedList = sortConversations([...cloudList, ...preserved]);
      setConversationList(mergedList);
      setConversationsLoaded(true);
      // Branch A item 4: keep the open thread across a same-user
      // re-run; fall back to the first conversation when the open
      // one is gone from the merged list.
      const activeId =
        sameUser &&
        activeConversationId !== null &&
        mergedList.some((meta) => meta.id === activeConversationId)
          ? activeConversationId
          : (mergedList[0]?.id ?? null);
      setActiveConversationId(activeId);
      setHasMoreConversations(!isCompleteMessagePage(list.length, 20));

      // Branch A item 2: the active conversation's messages come
      // from the in-memory set when already loaded (a re-run must
      // not refetch over an unflushed change), and a failed fetch
      // leaves the entry UNLOADED (undefined) instead of writing
      // [] — [] means "loaded and empty" and the next flush would
      // delete the cloud rows.
      let activeMessages: ChatMessage[] | undefined;
      let fetchedFresh = false;
      if (activeId === null) {
        activeMessages = [];
      } else if (messagesByIdRef.current[activeId] !== undefined) {
        activeMessages = messagesByIdRef.current[activeId];
      } else {
        const fetched = await fetchConversationMessages(userId, activeId);
        if (cancelled) return;
        fetchedFresh = true;
        activeMessages = fetched ?? undefined;
      }
      if (cancelled) return;
      if (activeId !== null) {
        if (activeMessages !== undefined) {
          setMessagesById((prev) => ({
            ...prev,
            [activeId]: activeMessages,
          }));
          // Reliability (2026-12-10) — B1: same rule as
          // ensureMessagesLoaded — a full 100-message first page
          // is not a complete set, so the id stays unmarked and
          // the flush stays upsert-only until the older pages load.
          if (isCompleteMessagePage(activeMessages.length, 100)) {
            loadedMessageIdsRef.current.add(activeId);
          }
          earlierAvailableRef.current.set(
            activeId,
            !isCompleteMessagePage(activeMessages.length, 100)
          );
          setHasEarlierMessages(
            !isCompleteMessagePage(activeMessages.length, 100)
          );
        }
        // Failed fetch: no entry, no earlier flags — the
        // conversation stays unloaded and syncs meta-only.
      } else {
        setHasEarlierMessages(false);
      }
      // Branch A item 4: the snapshot is the CLOUD's view, not the
      // current memory. A freshly fetched active conversation gets
      // its fetched set; every other entry is kept as-is, so an
      // unflushed change to an already-loaded conversation stays
      // dirty and the flush still uploads it. A preserved
      // local-only conversation keeps NO snapshot, so the flush
      // uploads it. A cloud conversation with no snapshot yet gets
      // the meta-only ([]) entry, as before.
      const preservedIds = new Set(preserved.map((meta) => meta.id));
      const nextSnapshots = new Map(syncedSnapshotsRef.current);
      for (const meta of mergedList) {
        if (preservedIds.has(meta.id)) {
          nextSnapshots.delete(meta.id);
          continue;
        }
        if (
          meta.id === activeId &&
          fetchedFresh &&
          activeMessages !== undefined
        ) {
          nextSnapshots.set(
            meta.id,
            JSON.stringify({ ...meta, messages: activeMessages })
          );
        } else if (!nextSnapshots.has(meta.id)) {
          nextSnapshots.set(
            meta.id,
            JSON.stringify({ ...meta, messages: [] })
          );
        }
      }
      for (const id of [...nextSnapshots.keys()]) {
        if (!mergedList.some((meta) => meta.id === id)) {
          nextSnapshots.delete(id);
        }
      }
      syncedSnapshotsRef.current = nextSnapshots;
      knownCloudIdsRef.current = new Set(list.map((meta) => meta.id));
      loadedUserIdRef.current = userId;
      cloudReadyRef.current = true;

      // Background guest import. Only import when the cloud fetch
      // succeeded — if it failed, the keys stay for the next
      // sign-in instead of being deleted unimported.
      const local = readGuestConversations(window.localStorage);
      const cloudIds = new Set(list.map((meta) => meta.id));
      const missing = selectMissingConversations(local, cloudIds).filter(
        (conversation) => !pendingDeletes.has(conversation.id)
      );
      if (missing.length === 0) return;
      let importedOk = true;
      for (const conversation of missing) {
        // Reliability (2026-12-10) — B2: the fail-closed default
        // treats an omitted flag as "not loaded". Guest imports are
        // complete local copies, so pass the complete set explicitly.
        const ok = await runExclusiveCloudSync(() =>
          syncConversation(userId, toCloudConversation(conversation), {
            messagesLoaded: true,
          })
        );
        if (!ok) importedOk = false;
      }
      if (cancelled) return;
      if (importedOk) {
        clearGuestKeys(
          window.localStorage,
          local.map((conversation) => conversation.id)
        );
      }
      // Merge the imported chats into the rendered list (the
      // active thread stays put — never switch threads under the
      // user after the import lands).
      const importedMetas = missing.map((conversation) =>
        toMeta(conversation)
      );
      setConversationList((prev) => {
        const seen = new Set(prev.map((meta) => meta.id));
        return sortConversations([
          ...prev,
          ...importedMetas.filter((meta) => !seen.has(meta.id)),
        ]);
      });
      for (const meta of importedMetas) {
        syncedSnapshotsRef.current.set(
          meta.id,
          JSON.stringify({ ...meta, messages: [] })
        );
        knownCloudIdsRef.current.add(meta.id);
      }
    })();

    return () => {
      cancelled = true;
      // Reliability (2026-12-10) — C1: a pending list-load retry
      // must not fire after the effect re-runs (the new run loads
      // the list itself) or after unmount.
      if (listLoadRetryTimerRef.current) {
        clearTimeout(listLoadRetryTimerRef.current);
        listLoadRetryTimerRef.current = null;
      }
    };
    // Branch A: activeConversationId is read deliberately, not
    // depended on — depending on it would re-run the whole load
    // (list refetch + snapshot rebuild) on every thread switch.
    // Reliability (2026-12-10): listLoadRetryTick IS depended on —
    // it is the only way a failed list load retries without a
    // sign-out/in or token refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, toCloudConversation, listLoadRetryTick]);

  // Spaces load (Wave 2): once per sign-in, alongside the cloud
  // list. A failure is non-fatal — the sidebar simply shows no
  // Spaces — so it is swallowed here instead of bannered. Inline
  // async IIFE (the TelegramSettings pattern): calling a loader
  // from the effect trips react-hooks/set-state-in-effect.
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    (async () => {
      try {
        const loaded = await fetchSpaces();
        if (!cancelled) {
          setSpaces(loaded.spaces);
          setSpaceMemberships(loaded.memberships);
        }
      } catch {
        // Non-fatal: Spaces stay hidden until the next sign-in.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user]);

  // I-24: RAG documents load, once per sign-in, alongside the
  // Spaces load above. Same non-fatal shape: a failure leaves the
  // sidebar card's empty state, never a banner.
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    (async () => {
      try {
        const headers = await getAuthHeaders();
        const response = await fetch("/api/rag/documents", { headers });
        const data = (await response.json()) as {
          documents?: SpaceDocument[];
          error?: string;
        };
        if (!cancelled && response.ok) {
          setRagDocuments(data.documents ?? []);
        }
      } catch {
        // Non-fatal: the sidebar card shows its empty state.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user]);

  // User templates load (Wave 2): once per sign-in, alongside the
  // Spaces load. A not-set-up result (migration 0021 not applied
  // live yet) is normal — the list just stays empty and the picker
  // shows the 18 static templates.
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    (async () => {
      const result = await fetchUserTemplates(user.id);
      if (!cancelled && result.ok) {
        setUserTemplates(result.templates);
        // Q2-6 (0023): seed the per-message "Saved ✓" markers from
        // the durable rows, so they survive reload instead of
        // living in session-only state.
        setSavedTemplateMessageIds(
          new Set(
            result.templates
              .map((template) => template.sourceMessageId)
              .filter(
                (id): id is string =>
                  typeof id === "string" && id.length > 0
              )
          )
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user]);

  // Personalisation (P3): profile load, once per sign-in, alongside
  // the Spaces / user-templates loads. The model-inferred labels
  // refresh the ranking cache (the home chips re-rank when they
  // differ from the cached ones), and the durable counts seed an
  // empty local store (a fresh device picks its counts up). Before
  // the 0022 live apply the profile carries none of these keys and
  // this effect is a no-op — the general set shows, never an error.
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    const userId = user.id;
    void (async () => {
      const profile = await fetchProfile(userId);
      if (cancelled || !profile) return;
      if (profile.personalisationCounts) {
        // A1 item 9: the seed is gated on device seed attribution
        // (see seedSignalCounts) — a row this device never
        // attributed to this user does not seed an empty store.
        seedSignalCounts(profile.personalisationCounts, { userId });
      }
      // RL P2: restore the bandit ledger from the cloud rows on
      // sign-in (a fresh device picks its learned ranking up).
      // Fire-and-forget: a failed fetch or a refused seed just
      // rebuilds the ledger from this user's own behaviour.
      void restoreArmStats(userId);
      // A NULL/undefined interests list is "this user has no
      // labels" — it MUST overwrite the cache with [], never "keep
      // whatever is cached": a fresh account's NULL used to skip
      // this overwrite, so the previous user's labels survived for
      // the new user's whole session (the shared-browser leak).
      // The chips re-rank when the set actually changed.
      const before = readCachedInferredLabels();
      const interests = profile.inferredInterests ?? [];
      cacheInferredLabels(interests, profile.interestsUpdatedAt ?? null);
      setInferredUpdatedAt(profile.interestsUpdatedAt ?? null);
      if (JSON.stringify(before) !== JSON.stringify(interests)) {
        setSignalVersion((version) => version + 1);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user]);

  // How many user messages are loaded so far (across every loaded
  // conversation) — the background inference trigger needs 5+.
  const totalUserMessages = useMemo(() => {
    let count = 0;
    for (const messages of Object.values(messagesById)) {
      for (const message of messages) {
        if (message.role === "user") count += 1;
      }
    }
    return count;
  }, [messagesById]);

  // Personalisation (P3): background-only inference trigger. Fires
  // the infer route when the chat section loads AND the last run is
  // null or older than 24h AND the user has 5+ messages — and never
  // otherwise. Fire-and-forget (the module guards once per session);
  // when fresh labels land, the chips re-rank. No awaited UI, no
  // spinner, no error surface — a failed trigger just retries next
  // session.
  useEffect(() => {
    if (!user) return;
    if (!shouldTriggerInference(inferredUpdatedAt, totalUserMessages)) {
      return;
    }
    void triggerPersonalisationInference().then((result) => {
      if (!result) return;
      setInferredUpdatedAt(result.updatedAt);
      setSignalVersion((version) => version + 1);
    });
  }, [user, inferredUpdatedAt, totalUserMessages]);

  // Personalisation (P3): durable counts sync. On page-hide, the
  // local signal counts are written to the profile row — the sync
  // itself is change-guarded (at most one write per session with new
  // signals). No polling, no timer; a failed write or a missing
  // column just keeps the counts local-only.
  useEffect(() => {
    if (!user) return;
    const userId = user.id;
    // P2-5: keepalive, so the flush can land after the tab closes
    // — a plain async Supabase .update() may die with the page.
    const sync = () => {
      void syncPersonalisationCounts(userId, updateProfilePersonalisation, {
        keepalive: true,
      });
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") sync();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", sync);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", sync);
    };
  }, [user]);

  // Reliability (2026-12-10) — Task 2: verify-after-write for
  // follow_ups. I3 stores chips on the message object and the flush
  // carries them, but two live re-tests showed the chips missing
  // after reload with follow_ups = [] in the DB and no error the
  // user could see. After a conversation whose messages carry chips
  // syncs successfully, read the conversation back and check the
  // chips actually landed; if any are missing, retry the sync once
  // and log the outcome (message id, chips count, save result).
  // A failed READ is not a failed write — the write reported
  // success, so an unreadable read returns true instead of
  // blocking the sync. A confirmed-missing chip returns false, so
  // the caller leaves the snapshot unmarked and the delayed retry
  // re-fires the flush. This verifies the save; it does NOT diagnose
  // why a live write would drop the column (D2 capture still owed).
  const verifyFollowUpsPersisted = useCallback(
    async (
      userId: string,
      conversation: ChatConversation
    ): Promise<boolean> => {
      const chipped = conversation.messages.filter(
        (message) => message.followUps && message.followUps.length > 0
      );
      if (chipped.length === 0) return true;

      const check = async (): Promise<{
        ok: boolean;
        missing: string[];
      }> => {
        // Audit S1: look the chipped messages up BY ID. The old
        // latest-100 scan (and Lane C's backward paging over it)
        // could declare an older chipped message permanently
        // "missing"; a direct id lookup cannot.
        const stored = await fetchMessagesByIds(
          userId,
          conversation.id,
          chipped.map((message) => message.id)
        );
        if (stored === null) {
          // Read failed — the write reported success, so do not
          // fail the sync on an unreadable read.
          return { ok: true, missing: [] };
        }
        const found = new Map<string, boolean>(
          stored.map((row) => [row.id, Boolean(row.followUps?.length)])
        );
        const missing = chipped
          .filter((message) => !found.get(message.id))
          .map((message) => message.id);
        return { ok: missing.length === 0, missing };
      };

      const first = await check();
      if (first.ok) {
        for (const message of chipped) {
          console.info("[ANVIX SYNC] follow-ups verified", {
            conversationId: conversation.id,
            messageId: message.id,
            chips: message.followUps?.length ?? 0,
            saveResult: "synced",
          });
        }
        return true;
      }

      console.warn("[ANVIX SYNC] follow-ups missing after save, retrying once", {
        conversationId: conversation.id,
        messageIds: first.missing,
        chips: chipped.length,
        saveResult: "synced-but-unverified",
      });
      const retried = await syncConversation(
        userId,
        toCloudConversation(conversation)
      );
      if (!retried) {
        console.error("[ANVIX SYNC] follow-ups retry sync failed", {
          conversationId: conversation.id,
          messageIds: first.missing,
          chips: chipped.length,
          saveResult: "retry-sync-failed",
        });
        return false;
      }
      const second = await check();
      if (second.ok) {
        for (const message of chipped) {
          console.info("[ANVIX SYNC] follow-ups verified after retry", {
            conversationId: conversation.id,
            messageId: message.id,
            chips: message.followUps?.length ?? 0,
            saveResult: "synced-after-retry",
          });
        }
        return true;
      }
      console.error("[ANVIX SYNC] follow-ups still missing after retry", {
        conversationId: conversation.id,
        messageIds: second.missing,
        chips: chipped.length,
        saveResult: "synced-but-chips-missing",
      });
      return false;
    },
    [toCloudConversation]
  );

  // Cloud sync flush (P1-20): upsert changed conversations, delete
  // removed ones. One function for both callers — the debounced
  // timer below, and the pagehide/visibility flush — so a tab
  // closed mid-debounce still attempts the write instead of
  // silently dropping up to ~900 ms of the last change. The
  // personalisation counts sync uses the same fire-and-forget
  // pagehide pattern; a flush racing tab teardown is best-effort
  // by nature, and the footer never claims "Synced" while a flush
  // is still pending (see syncPending).
  const flushCloudSyncOnce = useCallback(
    async (
      list: ChatMeta[],
      messagesByConversation: Record<string, ChatMessage[]>,
      // A2 item 30: the tab-close flush passes { keepalive: true } —
      // the keepalive REST path is tried first for each changed
      // conversation, so the write can land after the tab closes.
      // Any keepalive failure falls through to the normal
      // supabase-js sync below (which keeps its legacy-column
      // retry). The debounced effect never passes this option.
      options?: { keepalive?: boolean }
    ) => {
      if (!user) return;
      // Reliability (2026-12-10) — A1: the flush itself must refuse
      // to run before the initial cloud load succeeds. Every caller
      // checks cloudReady today, but a check at the top is what
      // stops a future caller from flushing an empty list into the
      // delete loop below.
      if (!cloudReadyRef.current) return;
      const userId = user.id;
      try {
        const currentIds = new Set<string>();
        // P1-19: any upsert/delete failure in this flush keeps the
        // footer on "Sync failed" until a later flush fully
        // succeeds — the banner alone auto-clears after 10 s.
        let flushFailed = false;
        // Audit S2: a write that landed with columns dropped
        // (missing live column) will keep dropping them until the
        // migration lands — back off to the retry cap instead of
        // re-uploading every 10 s.
        let legacyOnlyBackoff = false;

        for (const meta of list) {
          currentIds.add(meta.id);
          const messages = messagesByConversation[meta.id];
          // Branch A: only a conversation in loadedMessageIdsRef
          // holds a COMPLETE message set. Anything else syncs
          // meta-only (undefined) or upsert-only (partial batch) —
          // the stale delete and the clear run only for a loaded
          // set, so an unloaded conversation can never be wiped.
          const messagesLoaded = loadedMessageIdsRef.current.has(meta.id);
          const full: ChatConversation = {
            ...meta,
            messages: messages ?? [],
          };
          const serialized = JSON.stringify(full);
          if (syncedSnapshotsRef.current.get(meta.id) !== serialized) {
            // Loaded conversations sync fully; metadata-only ones
            // (messages not loaded yet) sync just the row.
            const syncNormal = async (): Promise<{
              ok: boolean;
              legacyOnly: boolean;
            }> => {
              if (messages === undefined) {
                return {
                  ok: await syncConversationMeta(userId, meta),
                  legacyOnly: false,
                };
              }
              const cloud = toCloudConversation(full);
              if (!(await upsertConversation(userId, cloud))) {
                return { ok: false, legacyOnly: false };
              }
              const detailed = await replaceMessagesDetailed(
                userId,
                cloud,
                undefined,
                {
                  messagesLoaded,
                  clearMessages:
                    messages.length === 0 && messagesLoaded,
                }
              );
              return { ok: detailed.ok, legacyOnly: detailed.legacyOnly };
            };
            // A2 item 30: keepalive first on a tab-close flush.
            // A success marks the snapshot and skips the normal
            // sync (the space-join block below still runs); a
            // failure falls through to the normal sync, so the
            // keepalive path can never lose a write the old path
            // would have landed.
            let ok: boolean;
            let legacyOnly = false;
            if (options?.keepalive) {
              ok = await sendConversationKeepalive(
                userId,
                meta,
                messages !== undefined
                  ? toCloudConversation(full).messages
                  : undefined,
                {
                  messagesLoaded,
                  clearMessages:
                    messages !== undefined &&
                    messages.length === 0 &&
                    messagesLoaded,
                }
              );
              if (!ok) {
                const detailed = await syncNormal();
                ok = detailed.ok;
                legacyOnly = detailed.legacyOnly;
              }
            } else {
              const detailed = await syncNormal();
              ok = detailed.ok;
              legacyOnly = detailed.legacyOnly;
            }
            if (legacyOnly) {
              // Landed, but with columns dropped: the snapshot
              // stays unmarked (the dropped data is not synced),
              // the footer stays honest, and the retry backs off
              // to the cap (audit S2) instead of hammering.
              flushFailed = true;
              legacyOnlyBackoff = true;
              setSyncFailed(true);
              setSyncError(
                "Some chat details couldn't sync yet — retrying in a few minutes."
              );
              continue;
            }
            if (ok) {
              // Reliability (2026-12-10) — Task 2: the write landed,
              // but the chips may not have. Verify them before the
              // snapshot is marked synced; a failed verify leaves
              // the conversation dirty so the delayed retry re-fires
              // the flush instead of the loss being baked in.
              const chipsOk = await verifyFollowUpsPersisted(
                userId,
                full
              );
              if (!chipsOk) {
                flushFailed = true;
                setSyncFailed(true);
                setSyncError(
                  "Couldn't sync your chats to the cloud — retrying…"
                );
                continue;
              }
              syncedSnapshotsRef.current.set(meta.id, serialized);
              knownCloudIdsRef.current.add(meta.id);

              // Wave 2 Spaces: a chat created inside a Space filter
              // (or moved before its first sync) joins the Space now
              // that its conversations row exists. A failure leaves
              // the chat ungrouped — the user can move it from the
              // sidebar — and never fails the sync.
              const pendingSpaceId =
                pendingSpaceJoinRef.current.get(meta.id);
              if (pendingSpaceId) {
                pendingSpaceJoinRef.current.delete(meta.id);
                try {
                  await moveConversationToSpace(pendingSpaceId, meta.id);
                  setSpaceMemberships((prev) => [
                    ...prev.filter(
                      (membership) =>
                        membership.conversationId !== meta.id
                    ),
                    {
                      spaceId: pendingSpaceId,
                      conversationId: meta.id,
                    },
                  ]);
                } catch {
                  // Non-fatal: see above.
                }
              }
            } else {
              // P1-19: a failed upsert used to fail silently — the
              // snapshot just stayed unmarked and the footer kept
              // saying "Synced" while the change existed only in
              // memory. Surface it and keep the footer failed
              // until a later flush lands.
              flushFailed = true;
              setSyncFailed(true);
              setSyncError(
                "Couldn't sync your chats to the cloud — retrying…"
              );
            }
          }
        }

        for (const knownId of [...knownCloudIdsRef.current]) {
          if (!currentIds.has(knownId)) {
            // P5 #6: only forget the id when the cloud delete
            // actually landed — on failure it stays known, so the
            // next sync retries, and the user sees the failure.
            // Reliability (2026-12-10): the delete is a SOFT delete
            // (migration 0037) — the row is marked deleted_at and
            // its messages survive for restore / the 30-day purge.
            // Record delete intent durably BEFORE the attempt
            // (audit S5): a reload/crash before confirmation
            // replays it on next load instead of resurrecting.
            recordDeleteTombstone(userId, knownId);
            const deleted = await softDeleteCloudConversation(
              userId,
              knownId
            );
            if (deleted) {
              clearDeleteTombstone(userId, knownId);
              knownCloudIdsRef.current.delete(knownId);
              syncedSnapshotsRef.current.delete(knownId);
            } else {
              flushFailed = true;
              setSyncFailed(true);
              setSyncError(
                "Couldn't delete a chat from the cloud — it will be retried on the next sync."
              );
            }
          }
        }

        if (!flushFailed) {
          setSyncFailed(false);
          cloudSyncRetryAttemptRef.current = 0;
          // A flush landed, so no retry is pending.
          if (cloudSyncRetryTimerRef.current) {
            clearTimeout(cloudSyncRetryTimerRef.current);
            cloudSyncRetryTimerRef.current = null;
          }
        } else {
          // Branch A item 5: a failed flush heals only when the
          // next state change re-arms the debounced flush — the D1
          // chip flush failed with no further change for 50 s and
          // nothing ever retried it. Arm one delayed retry (~10 s);
          // it re-arms itself on another failure, and the debounced
          // effect clears it when a real change lands first.
          if (cloudSyncRetryTimerRef.current === null) {
            if (legacyOnlyBackoff) {
              // Jump straight to the 5-minute cap: the missing
              // column will not appear in 10 s (audit S2).
              cloudSyncRetryAttemptRef.current = Math.max(
                cloudSyncRetryAttemptRef.current,
                5
              );
            }
            const delay = retryDelayMs(cloudSyncRetryAttemptRef.current);
            cloudSyncRetryAttemptRef.current += 1;
            cloudSyncRetryTimerRef.current = setTimeout(() => {
              cloudSyncRetryTimerRef.current = null;
              if (!cloudReadyRef.current) return;
              void flushCloudSyncRef.current?.(
                conversationListRef.current,
                messagesByIdRef.current
              );
            }, delay);
          }
        }
      } finally {
        // Only clear "Syncing…" when no newer flush is scheduled:
        // a change that landed mid-flush re-arms the timer, and
        // the footer must keep showing the pending flush.
        if (cloudSyncTimerRef.current === null) {
          setSyncPending(false);
        }
      }
    },
    [user, toCloudConversation, verifyFollowUpsPersisted]
  );

  // Serialise flushes (audit S5): debounced, pagehide, pin and
  // retry flushes must not race upserts/stale-deletes. Every
  // caller goes through this wrapper; the retry timer inside
  // flushCloudSyncOnce re-enters here and queues behind itself.
  const flushCloudSync = useCallback(
    (
      list: ChatMeta[],
      messagesByConversation: Record<string, ChatMessage[]>,
      options?: { keepalive?: boolean }
    ) =>
      runExclusiveCloudSync(() =>
        flushCloudSyncOnce(list, messagesByConversation, options)
      ),
    [flushCloudSyncOnce]
  );
  useEffect(() => {
    flushCloudSyncRef.current = flushCloudSync;
  }, [flushCloudSync]);

  // Debounced cloud sync: the flush runs ~900 ms after the last
  // change, so a burst of edits (e.g. streaming) upserts once.
  // The footer shows "Syncing…" from the moment a change lands
  // until this flush completes — never "Synced" for unflushed
  // state (P1-20). The cloud is the only persistence now — there
  // is no local mirror anymore.
  useEffect(() => {
    if (!user || !cloudReadyRef.current) return;

    if (cloudSyncTimerRef.current) {
      clearTimeout(cloudSyncTimerRef.current);
    }
    // Branch A item 5: a real change re-arms the normal 900 ms
    // flush — a pending delayed retry is redundant now.
    if (cloudSyncRetryTimerRef.current) {
      clearTimeout(cloudSyncRetryTimerRef.current);
      cloudSyncRetryTimerRef.current = null;
    }

    const snapshotList = conversationList;
    const snapshotMessages = messagesById;

    setSyncPending(true);
    cloudSyncTimerRef.current = setTimeout(() => {
      cloudSyncTimerRef.current = null;
      // Reliability (2026-12-10) — A2: re-check at FIRE time, not
      // just at arm time. A timer armed while cloudReady was true
      // survives a load-effect re-run that drops the flag; firing
      // it with the pre-reset snapshot would re-upsert data for a
      // user whose list is mid-reload. The retry timer and the
      // pagehide flush already re-check; the debounced timer was
      // the odd one out.
      if (!cloudReadyRef.current) return;
      void flushCloudSync(snapshotList, snapshotMessages);
    }, 900);
  }, [conversationList, messagesById, user, flushCloudSync]);

  // P1-20: tab-close flush for chat sync (same pattern as the
  // personalisation counts sync). The debounce timer is cleared
  // and the pending state flushed immediately from the ref-held
  // lists — a tab closed within the ~900 ms window no longer
  // silently drops the last change. Fire-and-forget, like the
  // counts sync: the flush runs without awaiting.
  useEffect(() => {
    if (!user) return;
    const flush = () => {
      if (cloudSyncTimerRef.current) {
        clearTimeout(cloudSyncTimerRef.current);
        cloudSyncTimerRef.current = null;
      }
      // Branch A item 5: the tab-close flush runs now — a pending
      // delayed retry is redundant.
      if (cloudSyncRetryTimerRef.current) {
        clearTimeout(cloudSyncRetryTimerRef.current);
        cloudSyncRetryTimerRef.current = null;
      }
      if (!cloudReadyRef.current) return;
      // A2 item 30: keepalive first — the supabase-js calls inside
      // flushCloudSync are plain async fetches and can die with
      // the tab; the keepalive REST path can land after the page
      // goes away. Anything it cannot cover falls back to the
      // normal sync inside the same flush.
      void flushCloudSync(
        conversationListRef.current,
        messagesByIdRef.current,
        { keepalive: true }
      );
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") flush();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", flush);
    };
  }, [user, flushCloudSync]);

  // Q2-2: clear the pin-saving indicator once a flush that started
  // after a pin toggle fully completes (syncPending false again).
  useEffect(() => {
    if (!pinSaving) return;
    if (syncPending) {
      pinFlushStartedRef.current = true;
      return;
    }
    if (pinFlushStartedRef.current) {
      pinFlushStartedRef.current = false;
      setPinSaving(false);
    }
  }, [pinSaving, syncPending]);

  const activeRequestRef = useRef<ActiveRequest | null>(null);

  // Streaming hot path (perf): streamed text accumulates in a ref and
  // flushes to React state at most every 100 ms. The state is written
  // once per answer by commitStreaming(), never per token.
  const streamingRef = useRef<StreamingState | null>(null);
  const streamingFlushTimerRef = useRef<ReturnType<typeof setInterval> | null>(
    null
  );
  // A6 item 42: wall-clock time of the last paced-reveal flush, so
  // a throttled (hidden-tab) tick can catch up by elapsed time.
  const streamingFlushLastTickRef = useRef<number | null>(null);

  // A6 item 41: the paced-reveal interval is cleared in the send
  // path's finally, but if ChatLayout unmounts mid-stream that
  // finally never runs — clear the interval on unmount too.
  useEffect(() => {
    return () => {
      if (streamingFlushTimerRef.current) {
        clearInterval(streamingFlushTimerRef.current);
        streamingFlushTimerRef.current = null;
      }
      streamingFlushLastTickRef.current = null;
    };
  }, []);
  const [streamingSnapshot, setStreamingSnapshot] =
    useState<StreamingState | null>(null);

  const activeConversation = useMemo(() => {
    const meta =
      conversationList.find(
        (conversation) => conversation.id === activeConversationId
      ) ?? null;
    if (!meta) return null;
    return {
      ...meta,
      messages: messagesById[activeConversationId ?? ""] ?? [],
    };
  }, [conversationList, messagesById, activeConversationId]);

  // Displayed messages: during a stream, the in-flight assistant
  // message comes from the throttled snapshot, so only that row
  // re-renders; every other row keeps its object identity and stays
  // memo-skipped by MessageRow. The visible text is the PACED
  // `displayedContent` (it eases toward the arrived `content` at
  // the paced-reveal rate); thinking and sources are unpaced.
  const messages = useMemo(() => {
    const base = activeConversation?.messages ?? [];
    if (
      !streamingSnapshot ||
      streamingSnapshot.conversationId !== activeConversation?.id
    ) {
      return base;
    }
    return base.map((message) =>
      message.id === streamingSnapshot.messageId
        ? {
            ...message,
            content: streamingSnapshot.displayedContent,
            statusText: streamingSnapshot.statusText,
            thinking: streamingSnapshot.thinking,
            sources: streamingSnapshot.sources,
            groundingDegraded: streamingSnapshot.groundingDegraded,
            toolSteps: streamingSnapshot.toolSteps,
          }
        : message
    );
  }, [activeConversation, streamingSnapshot]);

  // Fresh feed (P1, v5): home chips are the top 6 of ALL 18
  // templates, re-ranked fresh on every signal change — 4 top-scored
  // + 2 exploration, with a 24h-topic boost and rotation (shown-
  // without-tap chips demoted). Cold start: all scores tie at 0, so
  // the GENERAL neutral set shows in default order, varied only by
  // the seeded exploration picks. Never a cached order: the memo
  // re-runs from the live store whenever a tap lands.
  //
  // Dismiss (P2): the dismissed ids go into freshRank so the
  // scorer's dismiss penalty applies — but the penalty alone cannot
  // keep a dismissed chip out of the mix, because freshRank's
  // exploration picks favour unseen items and a dismissed untapped
  // item is unseen. So the rank asks for one extra slot per
  // dismissal and the dismissed ids are filtered out of the
  // rendered set: a dismissed chip sinks out of the next render
  // and never resurfaces above the general set.
  //
  // Inference (P3): the model-inferred labels (profile row, cached
  // locally) lead the label list, then the local topic labels —
  // deduped, inferred first.
  //
  // RL P2 (ranking switch): the home slate blends the learned
  // bandit term when `banditRankingOn` says so — kill-switch on,
  // the user's own data past the gate (≥100 impressions AND ≥10
  // taps), and the bandit cohort of the P3 A/B split. Otherwise the
  // freshRank call below is exactly today's rule ranking (bandit
  // off). `user?.id` is a memo dep so an account switch re-ranks
  // from the new user's own ledger, never the previous user's.
  const rankedHomeTemplates = useMemo(() => {
    const store = readSignalStore();
    const dismissedIds = dismissedIdList(store);
    const dismissedSet = new Set(dismissedIds);
    const impressions = Object.values(store.armImpressions).reduce(
      (sum, entry) => sum + entry.count,
      0
    );
    const taps = Object.values(store.templateTaps).reduce(
      (sum, entry) => sum + entry.count,
      0
    );
    const banditOn = banditRankingOn(user?.id ?? "", impressions, taps);
    return freshRank({
      items: PROMPT_TEMPLATES.map((template) => ({
        ...template,
        text: `${template.title} ${template.description}`,
      })),
      labels: mergeInferredLabels(
        readCachedInferredLabels(),
        topTopicLabels(store)
      ),
      taps: store.templateTaps,
      hotLabels: recentTopicLabels(store),
      dismissedIds,
      lastShownIds: store.lastShownIds,
      lastShownAt: store.lastShownAt,
      limit: Math.min(
        PROMPT_TEMPLATES.length,
        6 + dismissedIds.length
      ),
      seed: feedSeed,
      banditStates: store.armStats,
      banditOn,
    })
      .filter((template) => !dismissedSet.has(template.id))
      .slice(0, 6);
    // `signalVersion` is an invalidation trigger only: the memo reads
    // the live store, and the version bump is what says "re-read it".
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    signalVersion,
    feedSeed,
    user?.id,
  ]);

  // Dynamic chips (P4): follow-ups on the user's OWN recent
  // topics — their recent conversation titles first, then the
  // model-inferred + local topic labels as the exploration pool —
  // rendered ALONGSIDE the static top 6, same fresh-feed rules
  // (fresh per render, rotation via lastShownIds, dismiss sinks).
  // Deterministic: no model call, no new fetch — the titles are
  // already loaded in conversationList and the labels are the
  // P1–P3 ranking inputs. Cold start (no titles, no labels):
  // zero dynamic chips — the static general set only, no filler.
  const dynamicChips = useMemo(() => {
    const store = readSignalStore();
    // F-P1-1: the inferred-label half is STORED labels — they
    // survive chat deletion until the next inference run or a
    // manual Clear, so on a 0-chat account they are stale QA junk
    // ("More on photosynthesis") that must never become chips or
    // the "Based on your recent chats" heading. Gate them on real
    // chat existence: the list fetch resolved AND at least one
    // loaded conversation (list + chip-only metas) exists. While
    // the list is still loading, conversationsLoaded is false, so
    // no stale labels flash either. Recent-chat topics need no
    // gate — they are chat-derived, so with 0 chats there are
    // none, and dynamicChips is [] (no chips, no heading).
    const hasChats =
      conversationsLoaded &&
      conversationList.length + chipTopicMetas.length > 0;
    return buildDynamicChips({
      hasChats,
      topics: [
        // P2-6: all loaded conversations, not just the newest few
        // of the first page — the widening effect below loads more
        // pages on the empty state, and topics past the first 20
        // feed the chips through this window.
        // A2 item 31: plus the chip-only metas paged in by the
        // widening effect — topics past conversation 60 can now
        // become chips without joining the sidebar list.
        ...recentChatTopics(
          [...conversationList, ...chipTopicMetas],
          conversationList.length + chipTopicMetas.length
        ),
        ...mergeInferredLabels(
          readCachedInferredLabels(),
          topTopicLabels(store)
        ).map((label) => ({
          phrase: label,
          source: "inferred-label" as const,
          lastAt: store.topicHits[label]?.lastAt ?? 0,
        })),
      ],
      staticTexts: rankedHomeTemplates.map(
        (template) => `${template.title} ${template.description}`
      ),
      dismissedIds: dismissedIdList(store),
      lastShownIds: store.lastShownIds,
    });
    // `signalVersion` is an invalidation trigger only: the memo reads
    // the live store, and the version bump is what says "re-read it".
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    signalVersion,
    feedSeed,
    rankedHomeTemplates,
    conversationList,
    chipTopicMetas,
    // F-P1-1: the hasChats gate above reads this — the memo must
    // recompute when the list load resolves (false → true).
    conversationsLoaded,
  ]);

  // Rotation memory: record the shown set once the empty state
  // renders, so the next render can demote chips that were shown
  // but not tapped. Gated on the empty state actually showing.
  // Dynamic ids ride along with the static ones, so rotation and
  // the ignored-chip demotion cover both sets.
  useEffect(() => {
    if (messages.length !== 0 || isTyping) return;
    // RL P1 (log-only): the same render is one impression per shown
    // home chip — and the previously shown set's untapped arms are
    // ignores. Runs BEFORE recordShownIds: the ignore derivation
    // reads the OLD shown set. Ranking does not read any of this
    // yet. Dynamic chips are not template arms and are skipped.
    recordArmShown(rankedHomeTemplates.map((template) => template.id));
    recordShownIds([
      ...rankedHomeTemplates.map((template) => template.id),
      ...dynamicChips.map((chip) => chip.id),
    ]);
  }, [rankedHomeTemplates, dynamicChips, messages.length, isTyping]);

  // Stop the current generation and cancel its reader.
  const handleStop = useCallback(() => {
    const request = activeRequestRef.current;

    if (!request || request.stopped) {
      return;
    }

    request.stopped = true;

    request.controller.abort();

    if (request.reader) {
      void request.reader.cancel().catch(() => {
        // The reader may already be closed.
      });
    }

    setIsTyping(false);
  }, []);

  // Create a new conversation. No entry is created until the first
  // message is sent: handleSend (and handleGenerateImage) create the
  // entry with a title and preview then. Creating an empty entry
  // here persisted blank "New chat" rows in history, and the
  // artifact panel from the previous conversation stayed open over
  // the empty one.
  const handleNewConversation = useCallback(() => {
    handleStop();

    setActiveConversationId(null);
    setHasEarlierMessages(false);
    setSidebarOpen(false);
    setOpenArtifact(null);
    setSidePanel(null);
    // Q2 polish (Q0 found no bug mechanism — New chat already
    // deselects unconditionally): focus the composer so the click
    // always gives visible feedback, even when already on the
    // empty state (null → null is visually a no-op otherwise).
    // The composer textarea carries the stable id="chat-message"
    // (ChatInput). Desktop only: on mobile the drawer is closing
    // and a focus would pop the keyboard over it.
    if (window.innerWidth >= 768) {
      document.getElementById("chat-message")?.focus();
    }
  }, [handleStop]);

  // F3 (mic polish): one explicit arrow opens the side section —
  // the mobile drawer AND the desktop collapsed rail both. The
  // Menu button keeps working; the arrow is the primary, obvious
  // affordance. The drawer state is mobile-only (its aside is
  // md:hidden) and the collapse state is desktop-only (its aside
  // is hidden below md), so setting both is safe on either size.
  const handleOpenSidebar = useCallback(() => {
    setSidebarOpen(true);
    setSidebarCollapsed(false);
  }, []);

  // Select a conversation. Messages load on demand (cloud page)
  // the first time it is opened. The side panel belongs
  // to the previous conversation, so it closes here — otherwise an
  // artifact from the old chat stays open over the new one.
  const handleSelectConversation = useCallback(
    (id: string) => {
      handleStop();
      setActiveConversationId(id);
      setSidebarOpen(false);
      setOpenArtifact(null);
      setSidePanel(null);
      setHasEarlierMessages(earlierAvailableRef.current.get(id) ?? false);
      void ensureMessagesLoaded(id);
    },
    [handleStop, ensureMessagesLoaded]
  );

  // Rename a conversation.
  const handleRenameConversation = useCallback(
    (id: string, title: string) => {
      const trimmed = title.trim();

      if (!trimmed) {
        return;
      }

      setConversationList((prev) =>
        sortConversations(
          prev.map((conversation) =>
            conversation.id === id
              ? {
                  ...conversation,
                  title: trimmed,
                  updatedAt: createTimestamp(),
                }
              : conversation
          )
        )
      );
    },
    []
  );

  // Delete a conversation. The cloud sync effect deletes the cloud
  // row (it is in knownCloudIdsRef); state is the only other copy.
  const handleDeleteConversation = useCallback(
    (id: string) => {
      if (activeConversationId === id) {
        handleStop();
      }
      // Durable delete intent first (audit S5): if the tab closes
      // inside the sync debounce, the next load filters this chat
      // out and replays the cloud delete.
      if (user) recordDeleteTombstone(user.id, id);

      // Wave 2 Spaces: drop the deleted chat's membership (and any
      // queued join) — the cloud row delete does not touch
      // space_conversations until the sync runs, and the sidebar
      // filter must not keep showing a dead id.
      pendingSpaceJoinRef.current.delete(id);
      setSpaceMemberships((prev) =>
        prev.filter((membership) => membership.conversationId !== id)
      );

      setMessagesById((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });

      setConversationList((prev) => {
        const remaining = prev.filter(
          (conversation) => conversation.id !== id
        );

        if (remaining.length === 0) {
          setActiveConversationId(null);
          setOpenArtifact(null);
          setSidePanel(null);
          return remaining;
        }

        if (activeConversationId === id) {
          setActiveConversationId(remaining[0].id);
          setOpenArtifact(null);
          setSidePanel(null);
          setHasEarlierMessages(
            earlierAvailableRef.current.get(remaining[0].id) ?? false
          );
          void ensureMessagesLoaded(remaining[0].id);
        }

        return remaining;
      });
    },
    [activeConversationId, handleStop, ensureMessagesLoaded, user]
  );

  // --- Spaces (Wave 2) -------------------------------------------------

  // Single source for membership changes: replace any entry for
  // the conversation, then add the new one (null = no Space).
  const applyMembership = useCallback(
    (conversationId: string, spaceId: string | null) => {
      setSpaceMemberships((prev) => {
        const kept = prev.filter(
          (membership) => membership.conversationId !== conversationId
        );
        return spaceId
          ? [...kept, { spaceId, conversationId }]
          : kept;
      });
    },
    []
  );

  const handleCreateSpace = useCallback(
    async (input: { name: string; instructions?: string }) => {
      const space = await createSpace(input);
      setSpaces((prev) => [space, ...prev]);
    },
    []
  );

  const handleRenameSpace = useCallback(async (id: string, name: string) => {
    const space = await updateSpace(id, { name });
    setSpaces((prev) =>
      prev.map((entry) => (entry.id === id ? space : entry))
    );
  }, []);

  const handleUpdateSpaceInstructions = useCallback(
    async (id: string, instructions: string) => {
      const space = await updateSpace(id, { instructions });
      setSpaces((prev) =>
        prev.map((entry) => (entry.id === id ? space : entry))
      );
    },
    []
  );

  const handleDeleteSpace = useCallback(
    async (id: string) => {
      await deleteSpace(id);
      setSpaces((prev) => prev.filter((entry) => entry.id !== id));
      setSpaceMemberships((prev) =>
        prev.filter((membership) => membership.spaceId !== id)
      );
      setActiveSpaceId((prev) => (prev === id ? null : prev));
    },
    []
  );

  // Move the open chat into a Space. If the chat has not synced to
  // the cloud yet (created <900 ms ago), the link route would 404
  // on the missing conversations row — queue the join instead; the
  // sync effect drains it after the upsert lands. Membership state
  // updates immediately either way, so the sidebar never lies.
  const handleMoveCurrentChatToSpace = useCallback(
    async (spaceId: string) => {
      if (!activeConversationId) return;
      const conversationId = activeConversationId;
      if (!knownCloudIdsRef.current.has(conversationId)) {
        pendingSpaceJoinRef.current.set(conversationId, spaceId);
        applyMembership(conversationId, spaceId);
        return;
      }
      await moveConversationToSpace(spaceId, conversationId);
      applyMembership(conversationId, spaceId);
    },
    [activeConversationId, applyMembership]
  );

  // Remove the open chat from its Space. The chat itself is never
  // deleted — it returns to "All chats". Same unsynced-chat rule
  // as the move: drop a queued join instead of calling the route.
  const handleRemoveCurrentChatFromSpace = useCallback(
    async (spaceId: string) => {
      if (!activeConversationId) return;
      const conversationId = activeConversationId;
      if (!knownCloudIdsRef.current.has(conversationId)) {
        pendingSpaceJoinRef.current.delete(conversationId);
        applyMembership(conversationId, null);
        return;
      }
      await removeConversationFromSpace(spaceId, conversationId);
      applyMembership(conversationId, null);
    },
    [activeConversationId, applyMembership]
  );

  // Pin or unpin a conversation.
  const handleTogglePin = useCallback((id: string) => {
    setConversationList((prev) =>
      sortConversations(
        prev.map((conversation) =>
          conversation.id === id
            ? {
                ...conversation,
                pinned: !conversation.pinned,
                updatedAt: createTimestamp(),
              }
            : conversation
        )
      )
    );
  }, []);

  // A6 item 35: bound for one "show more" page load — see the race
  // in handleLoadMoreConversations below. Matches the sidebar's
  // LOAD_MORE_STUCK_MS so the stuck note and the timeout agree.
  const LOAD_MORE_TIMEOUT_MS = 15_000;

  // Sidebar "show more": fetch the next 20-conversation page,
  // cursoring on the oldest loaded conversation's updated_at.
  // De-dupe by id: a conversation updated between pages can
  // straddle the boundary.
  const handleLoadMoreConversations = useCallback(async () => {
    if (!user || loadingMoreConversations) return;
    setLoadingMoreConversations(true);
    try {
      const oldest =
        conversationListRef.current[
          conversationListRef.current.length - 1
        ];
      // A6 item 35 (root fix): the page fetch has no timeout of its
      // own — a hung PostgREST query never settles, `finally` never
      // runs, and the button stays disabled forever. Race it against
      // a null sentinel so the load always resolves: on timeout the
      // page is treated as absent and the user can tap again. The
      // late fetch, if it ever lands, is discarded by the race.
      const page = await Promise.race([
        fetchConversationList(user.id, {
          before: oldest?.updatedAt,
          // Composite cursor (audit S6): timestamp ties at the
          // page boundary are not skipped.
          beforeId: oldest?.id,
        }),
        new Promise<null>((resolve) =>
          setTimeout(() => resolve(null), LOAD_MORE_TIMEOUT_MS)
        ),
      ]);
      if (!page) return;
      const existingIds = new Set(
        conversationListRef.current.map((meta) => meta.id)
      );
      const pendingDeletes = pendingDeleteIds(user.id);
      const fresh = page.filter(
        (meta) => !existingIds.has(meta.id) && !pendingDeletes.has(meta.id)
      );
      // Loaded-more chats are cloud-known (audit S5): without
      // this, deleting one never reached the flush delete loop
      // (it iterates knownCloudIdsRef) and the chat resurrected.
      // The meta snapshot stops the flush re-uploading them.
      for (const meta of fresh) {
        knownCloudIdsRef.current.add(meta.id);
        if (!syncedSnapshotsRef.current.has(meta.id)) {
          syncedSnapshotsRef.current.set(
            meta.id,
            JSON.stringify({ ...meta, messages: [] })
          );
        }
      }
      if (fresh.length > 0) {
        // A2 item 10: dedupe against the updater's prev as well
        // as the ref — the ref can lag state when two page loads
        // overlap (or a re-render lands between them), and the
        // ref-only filter then appends ids the list already holds,
        // so the sidebar shows the same chat twice.
        setConversationList((prev) => {
          const seen = new Set(prev.map((meta) => meta.id));
          const unseen = fresh.filter((meta) => !seen.has(meta.id));
          return unseen.length > 0
            ? sortConversations([...prev, ...unseen])
            : prev;
        });
      }
      setHasMoreConversations(!isCompleteMessagePage(page.length, 20));
    } finally {
      setLoadingMoreConversations(false);
    }
  }, [user, loadingMoreConversations]);

  // P2-6: widen the dynamic-chip window on the empty state, where
  // the chips actually render — the first page (20 conversations)
  // is all the chips could ever see. Load up to two more pages in
  // the background (60 conversations), once per session: the loaded
  // conversations stay in the sidebar list, and the chips memo
  // re-runs over the wider window.
  // A2 item 31: two pages are not enough — a topic past
  // conversation 60 could never become a chip. After the sidebar
  // widening above, page through the REST of the history into
  // chipTopicMetas, which feed the chips memo only and never join
  // the sidebar list (the list stays paginated). Stops on a short
  // page or a page with no new ids, so a misbehaving cursor cannot
  // loop forever.
  const topicsWindowWidenedRef = useRef(false);
  useEffect(() => {
    if (!user || topicsWindowWidenedRef.current) return;
    if (messages.length !== 0 || !hasMoreConversations) return;
    topicsWindowWidenedRef.current = true;
    void (async () => {
      await handleLoadMoreConversations();
      await handleLoadMoreConversations();
      const seen = new Set(
        conversationListRef.current.map((meta) => meta.id)
      );
      let before =
        conversationListRef.current[
          conversationListRef.current.length - 1
        ]?.updatedAt;
      let beforeId =
        conversationListRef.current[
          conversationListRef.current.length - 1
        ]?.id;
      const pendingDeletes = pendingDeleteIds(user.id);
      for (;;) {
        const page = await fetchConversationList(user.id, {
          before,
          beforeId,
        });
        if (!page || page.length === 0) break;
        const fresh = page.filter(
          (meta) => !seen.has(meta.id) && !pendingDeletes.has(meta.id)
        );
        if (fresh.length === 0) break;
        for (const meta of fresh) seen.add(meta.id);
        setChipTopicMetas((prev) => [...prev, ...fresh]);
        if (isCompleteMessagePage(page.length, 20)) break;
        before = page[page.length - 1].updatedAt;
        beforeId = page[page.length - 1].id;
      }
    })();
  }, [user, messages.length, hasMoreConversations, handleLoadMoreConversations]);

  // MessageList "load earlier messages": fetch the next 100-message
  // page older than the oldest loaded message and prepend it.
  const handleLoadEarlierMessages = useCallback(async () => {
    const id = activeConversationId;
    if (!id || !user || loadingEarlierMessages) return;
    const current = messagesByIdRef.current[id] ?? [];
    const oldest = current[0];
    if (!oldest?.createdAt) return;
    setLoadingEarlierMessages(true);
    try {
      const page = await fetchConversationMessages(user.id, id, {
        before: oldest.createdAt,
        // Composite cursor (audit S6): same-timestamp messages at
        // the boundary are not skipped.
        beforeId: oldest.id,
      });
      if (!page || page.length === 0) {
        earlierAvailableRef.current.set(id, false);
        setHasEarlierMessages(false);
        // Reliability (2026-12-10) — B1: no older page exists, so
        // the set is now complete — the flush may stale-delete.
        loadedMessageIdsRef.current.add(id);
        return;
      }
      const existingIds = new Set(current.map((message) => message.id));
      const fresh = page.filter((message) => !existingIds.has(message.id));
      setMessagesById((prev) => ({
        ...prev,
        [id]: [...fresh, ...(prev[id] ?? [])],
      }));
      earlierAvailableRef.current.set(
        id,
        !isCompleteMessagePage(page.length, 100)
      );
      setHasEarlierMessages(!isCompleteMessagePage(page.length, 100));
      // Reliability (2026-12-10) — B1: a short page means no older
      // messages remain — the set is complete now. Exactly-limit
      // is NOT complete (audit S6).
      if (isCompleteMessagePage(page.length, 100)) {
        loadedMessageIdsRef.current.add(id);
      }
    } finally {
      setLoadingEarlierMessages(false);
    }
  }, [user, loadingEarlierMessages, activeConversationId]);

  // Open the account area: settings (sign-out lives there, with
  // failure messaging). This used to sign a signed-in user out on
  // the spot, with no confirmation, from a button labelled with
  // their email.
  const handleOpenAccount = useCallback(() => {
    router.push("/settings");
  }, [router]);

  // Move a conversation into a folder (null = no folder).
  const handleSetFolder = useCallback(
    (id: string, folder: string | null) => {
      setConversationList((prev) =>
        prev.map((conversation) =>
          conversation.id === id
            ? {
                ...conversation,
                folder: normalizeFolderName(folder),
                updatedAt: createTimestamp(),
              }
            : conversation
        )
      );
    },
    []
  );

  // Append one message to a conversation (research flow helper).
  const appendMessageToConversation = useCallback(
    (conversationId: string, message: Message) => {
      setMessagesById((prev) => ({
        ...prev,
        [conversationId]: [...(prev[conversationId] ?? []), message],
      }));
      setConversationList((prev) =>
        sortConversations(
          prev.map((conversation) =>
            conversation.id === conversationId
              ? {
                  ...conversation,
                  updatedAt: createTimestamp(),
                }
              : conversation
          )
        )
      );
    },
    []
  );

  // Replace a conversation's tags (normalized, de-duplicated).
  const handleSetTags = useCallback((id: string, tags: string[]) => {
    setConversationList((prev) =>
      prev.map((conversation) =>
        conversation.id === id
          ? {
              ...conversation,
              tags: normalizeTags(tags),
              updatedAt: createTimestamp(),
            }
          : conversation
      )
    );
  }, []);

  // Branch/fork the active chat at one message: copy the messages up
  // to and including it into a new chat and switch to it.
  const handleForkMessage = useCallback(
    (messageId: string) => {
      if (!activeConversation) return;
      handleStop();
      const forked = forkConversation(
        activeConversation,
        messageId,
        crypto.randomUUID(),
        createTimestamp()
      );
      if (!forked) return;
      // forkedFrom / forkedAtMessageId ride along as fork
      // bookkeeping: part of the stored conversation shape (ChatMeta)
      // and persisted by the cloud sync (migration 0019 columns
      // forked_from / forked_at_message_id), so a branched thread
      // keeps its provenance across reload.
      const next: ChatConversation = forked;
      setConversationList((prev) =>
        sortConversations([toMeta(next), ...prev])
      );
      setMessagesById((prev) => ({ ...prev, [next.id]: next.messages }));
      setActiveConversationId(next.id);
    },
    [activeConversation, handleStop]
  );

  // Generate an image for a prompt and append it as an assistant
  // message (rendered like an attachment). Failures become an honest
  // assistant message, never a silent gap — the free lane is busy
  // or down often enough that the user must see why.
  const handleGenerateImage = useCallback(
    async (prompt: string): Promise<boolean> => {
      const trimmedPrompt = prompt.trim();
      if (!trimmedPrompt || activeRequestRef.current) return false;

      const timestamp = createTimestamp();
      let workingConversationId = activeConversationId;

      if (!workingConversationId) {
        workingConversationId = crypto.randomUUID();
        // Const capture: TS does not carry `let` narrowing into the
        // updater closure below.
        const newId = workingConversationId;
        const newMeta: ChatMeta = {
          id: workingConversationId,
          // Q3 Images: the title is built from the image prompt,
          // de-duplicated — a doubled prompt must never produce a
          // doubled title. (Non-image chats keep generateChatTitle.)
          title: buildImageChatTitle(trimmedPrompt),
          preview: trimmedPrompt,
          createdAt: timestamp,
          updatedAt: timestamp,
          pinned: false,
        };
        setConversationList((prev) =>
          sortConversations([newMeta, ...prev])
        );
        setMessagesById((prev) => ({
          ...prev,
          [newId]: [],
        }));
        setActiveConversationId(workingConversationId);
        // A fresh conversation replaces the previous one: its
        // artifact panel does not carry over.
        setOpenArtifact(null);
        setSidePanel(null);
      }

      const userMessage: Message = {
        id: crypto.randomUUID(),
        role: "user",
        content: trimmedPrompt,
        createdAt: timestamp,
      };
      const assistantMessageId = crypto.randomUUID();
      const assistantMessage: Message = {
        id: assistantMessageId,
        role: "assistant",
        content: "",
        createdAt: createTimestamp(),
      };

      setMessagesById((prev) => ({
        ...prev,
        [workingConversationId]: [
          ...(prev[workingConversationId] ?? []),
          userMessage,
          assistantMessage,
        ],
      }));
      setConversationList((prev) =>
        prev.map((conversation) =>
          conversation.id === workingConversationId
            ? {
                ...conversation,
                preview: trimmedPrompt,
                updatedAt: timestamp,
              }
            : conversation
        )
      );

      // Q3 Images: `preview` is the outcome, not the prompt — the
      // title already carries the prompt, and a preview equal to the
      // title made the sidebar row read the prompt twice ("a simple
      // image of a red bicycle a simple image of a red bicycle",
      // QA 2026-12-04). Text chats do the same (commitStreaming
      // previews the assistant reply); image chats had no equivalent
      // until now.
      const updateAssistantMessage = (
        patch: Partial<Message>,
        preview?: string
      ) => {
        setMessagesById((prev) => ({
          ...prev,
          [workingConversationId]: (
            prev[workingConversationId] ?? []
          ).map((message) =>
            message.id === assistantMessageId
              ? { ...message, ...patch }
              : message
          ),
        }));
        setConversationList((prev) =>
          prev.map((conversation) =>
            conversation.id === workingConversationId
              ? {
                  ...conversation,
                  ...(preview !== undefined ? { preview } : {}),
                  updatedAt: createTimestamp(),
                }
              : conversation
          )
        );
      };

      try {
        const image = await requestGeneratedImage(trimmedPrompt);
        updateAssistantMessage(
          { generatedImage: image },
          "Image generated"
        );
        return true;
      } catch (error) {
        const message =
          error instanceof GeneratedImageError
            ? error.message
            : "Image generation failed. Please try again.";
        updateAssistantMessage({ content: message }, message.slice(0, 120));
        return true;
      }
    },
    [activeConversationId]
  );

  // Memory v2 extraction, batched: at most once per 6 user turns in a
  // chat (never per message), fire-and-forget via the lib client
  // helper (dedupe per conversation:turnCount, non-200 is final, no
  // retry). A failed call is invisible — a missing memory is never
  // an error the user sees. lastExtractedTurnCountRef tracks the
  // last attempted turn count per conversation so extract-on-close
  // below only fires for unextracted turns.
  const lastExtractedTurnCountRef = useRef<Map<string, number>>(new Map());
  const maybeExtractMemories = useCallback(
    (
      conversationId: string,
      userTurnCount: number,
      transcript: { role: "user" | "assistant"; content: string }[]
    ) => {
      if (!user) return;
      if (
        !shouldExtractNow(
          userTurnCount,
          lastExtractedTurnCountRef.current.get(conversationId) ?? null
        )
      ) {
        return;
      }
      lastExtractedTurnCountRef.current.set(conversationId, userTurnCount);
      void requestMemoryExtraction({
        conversationId,
        userTurnCount,
        messages: transcript,
      });
    },
    [user]
  );

  // Extract-on-close (audit M1): chats under the 6-turn cadence never
  // extracted. On tab hide/close, extract the active chat once if it
  // has at least 2 unextracted user turns (the lib helper gates on
  // shouldExtractOnClose and sends with keepalive so it survives
  // unload; its dedupe makes a double hide/pagehide a no-op).
  useEffect(() => {
    if (!user || !activeConversationId) return;
    const conversationId = activeConversationId;
    const extractOnClose = () => {
      const messages = messagesByIdRef.current[conversationId] ?? [];
      const userTurnCount = messages.filter(
        (message) => message.role === "user"
      ).length;
      const lastExtractedTurnCount =
        lastExtractedTurnCountRef.current.get(conversationId) ?? null;
      void extractMemoriesOnClose({
        conversationId,
        userTurnCount,
        lastExtractedTurnCount,
        messages: messages.map((message) => ({
          role: message.role,
          content: message.content,
        })),
      }).then((result) => {
        // Attempted (not gated out): record it so a later hide does
        // not re-fire for the same turns.
        if (result) {
          lastExtractedTurnCountRef.current.set(
            conversationId,
            userTurnCount
          );
        }
      });
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") extractOnClose();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", extractOnClose);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", extractOnClose);
    };
  }, [user, activeConversationId]);
  // Advance one research step (one short server call). On `done` the
  // finished report is also appended to chat history, so it survives
  // the panel being closed. After 3 consecutive failed advances the
  // run is marked failed locally so polling stops instead of looping.
  const advanceResearch = useCallback(async (runId: string) => {
    setResearchBusy(true);
    try {
      const response = await fetch(`/api/research/${runId}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(await getAuthHeaders()),
        },
        body: JSON.stringify({ action: "advance" }),
      });

      if (!response.ok) throw new Error("Advance failed");

      const data = (await response.json()) as { run: ResearchRun };
      researchAdvanceFailuresRef.current = 0;
      const next = data.run;
      setResearchRun(next);

      if (next.status === "done" && next.reportMarkdown) {
        const conversationId = researchConversationIdRef.current;
        if (conversationId) {
          appendMessageToConversation(conversationId, {
            id: crypto.randomUUID(),
            role: "assistant",
            content: next.reportMarkdown,
            createdAt: createTimestamp(),
          });
        }
      }
    } catch (error) {
      console.error("Research advance failed:", error);
      researchAdvanceFailuresRef.current += 1;
      if (researchAdvanceFailuresRef.current >= 3) {
        setResearchRun((prev) =>
          prev && prev.id === runId
            ? {
                ...prev,
                status: "failed",
                error:
                  "Could not reach the research service. Retry from the panel.",
              }
            : prev
        );
      }
    } finally {
      setResearchBusy(false);
    }
  }, [appendMessageToConversation]);

  // Poll `advance` while the run is non-terminal (~2 s between steps).
  // Each advance is one short Gemini call; polling is what chunks the
  // run across requests instead of one long call.
  useEffect(() => {
    if (!researchRun || isResearchTerminal(researchRun.status)) return;
    const timer = setTimeout(() => {
      void advanceResearch(researchRun.id);
    }, 2000);
    return () => clearTimeout(timer);
  }, [researchRun, advanceResearch]);

  const cancelResearch = useCallback(async () => {
    if (!researchRun) return;
    setResearchBusy(true);
    try {
      const response = await fetch(`/api/research/${researchRun.id}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(await getAuthHeaders()),
        },
        body: JSON.stringify({ action: "cancel" }),
      });
      if (response.ok) {
        const data = (await response.json()) as { run: ResearchRun };
        setResearchRun(data.run);
      }
    } catch (error) {
      console.error("Research cancel failed:", error);
    } finally {
      setResearchBusy(false);
    }
  }, [researchRun]);

  const steerResearch = useCallback(
    async (direction: string) => {
      if (!researchRun) return;
      setResearchBusy(true);
      try {
        const response = await fetch(`/api/research/${researchRun.id}`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(await getAuthHeaders()),
          },
          body: JSON.stringify({ action: "steer", direction }),
        });
        if (response.ok) {
          const data = (await response.json()) as { run: ResearchRun };
          setResearchRun(data.run);
        }
      } catch (error) {
        console.error("Research steer failed:", error);
      } finally {
        setResearchBusy(false);
      }
    },
    [researchRun]
  );

  // Closing the panel while a run is active cancels it — otherwise
  // a hidden run would keep burning quota with nobody watching.
  const handleCloseResearchPanel = useCallback(async () => {
    if (researchRun && !isResearchTerminal(researchRun.status)) {
      await cancelResearch();
    }
    setResearchRun(null);
    setSidePanel(null);
  }, [researchRun, cancelResearch]);

  // Start a scoped deep-research run instead of a normal chat reply.
  // Deep research takes its own path: POST /api/research, show the
  // run in the side panel, append the user question to history now
  // and the report when it finishes. Memoized so handleSend (which
  // delegates to it) stays referentially stable: it only changes
  // when the active conversation or the running research changes,
  // never per streamed chunk.
  const handleStartResearch = useCallback(
    async (prompt: string): Promise<boolean> => {
      if (researchRun && !isResearchTerminal(researchRun.status)) {
        return false;
      }

      // P1-10: pre-check the 1/day cap BEFORE appending the
      // question. The toggle-level check in ChatInput cannot cover
      // a run started in another tab, or one started earlier in
      // this session (the toggle stays ON after a run starts) —
      // without this the question lands in history and then the
      // server 429s. Fail open: a failed list fetch leaves the
      // server's 429 as the backstop.
      try {
        const response = await fetch("/api/research", {
          headers: await getAuthHeaders(),
        });
        if (response.ok) {
          const data = (await response.json()) as {
            runs?: { createdAt: string }[];
          };
          const dayStart = `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`;
          const runsStartedToday = (data.runs ?? []).filter(
            (run) => run.createdAt >= dayStart
          ).length;
          if (!canStartResearch(runsStartedToday)) {
            // Spent: refuse BEFORE anything is appended — no
            // phantom user question, no phantom conversation. The
            // nonce switches the composer toggle off with the
            // "used today" note, and returning false restores the
            // typed text into the composer.
            setResearchSpentNonce((nonce) => nonce + 1);
            return false;
          }
        }
      } catch {
        // Fail open — see above.
      }

      let workingConversationId = activeConversationId;
    const timestamp = createTimestamp();

    if (!workingConversationId) {
      workingConversationId = crypto.randomUUID();
      // Const capture: TS does not carry `let` narrowing into the
      // updater closure below.
      const newId = workingConversationId;
      const newMeta: ChatMeta = {
        id: workingConversationId,
        title: generateChatTitle(prompt),
        preview: prompt,
        createdAt: timestamp,
        updatedAt: timestamp,
        pinned: false,
      };

      setConversationList((prev) =>
        sortConversations([newMeta, ...prev])
      );
      setMessagesById((prev) => ({
        ...prev,
        [newId]: [],
      }));
      setActiveConversationId(workingConversationId);
    }

    researchConversationIdRef.current = workingConversationId;

    appendMessageToConversation(workingConversationId, {
      id: crypto.randomUUID(),
      role: "user",
      content: prompt,
      createdAt: timestamp,
    });

    try {
      const response = await fetch("/api/research", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(await getAuthHeaders()),
        },
        body: JSON.stringify({ question: prompt }),
      });

      const data = (await response.json()) as {
        run?: ResearchRun;
        error?: string;
      };

      if (!response.ok || !data.run) {
        appendMessageToConversation(workingConversationId, {
          id: crypto.randomUUID(),
          role: "assistant",
          content:
            data.error ??
            "Could not start deep research. Please try again.",
          createdAt: createTimestamp(),
        });
        return true;
      }

      setResearchRun(data.run);
      // P1-10: the day is spent now — switch the composer toggle
      // off immediately instead of waiting for the next toggle tap
      // or mount check.
      setResearchSpentNonce((nonce) => nonce + 1);
      setOpenArtifact(null);
      setSidePanel("research");
      return true;
    } catch (error) {
      console.error("Research start failed:", error);
      appendMessageToConversation(workingConversationId, {
        id: crypto.randomUUID(),
        role: "assistant",
        content: "Could not start deep research. Please try again.",
        createdAt: createTimestamp(),
      });
      return true;
    }
  }, [researchRun, activeConversationId, appendMessageToConversation]);

  const handleOpenSettings = useCallback(() => {
    router.push("/settings");
  }, [router]);

  // Stabilize the sidebar threads array: sortConversations returns a
  // new array identity on every setConversations, which defeats
  // ChatSidebar's memo and re-runs its grouping useMemo per chunk.
  // The signature covers exactly the fields the sidebar renders
  // (Thread: id/title/preview/updatedAt/pinned, plus folder/tags for
  // the chips and the messages of every LOADED conversation for
  // search), so the mapped array is rebuilt only when something
  // visible changes.
  //
  // Messages need a fingerprint, not the text itself: the signature
  // must change whenever searchable message text changes (a thread
  // is selected, a message is sent, a stream lands), but embedding
  // the full text would duplicate whole threads in the key. FNV-1a
  // over id:role:content keeps the key small and still flips on any
  // content change. P2-10: the search covers every loaded
  // conversation's messages, not just the active one — the cloud
  // list loads metadata only and a conversation's messages load on
  // demand when selected, so an unopened chat still searches title
  // and preview only. The empty-state copy in ChatSidebar says so.
  const sidebarSignature = useMemo(() => {
    const loadedFingerprints = conversationList
      .map(
        (conversation) =>
          hashMessages(messagesById[conversation.id] ?? [])
      )
      .join(",");
    return (
      conversationList
        .map(
          (conversation) =>
            `${conversation.id}|${conversation.title}|${conversation.preview}|${conversation.pinned ? 1 : 0}|${JSON.stringify(conversation.folder ?? null)}|${JSON.stringify(conversation.tags ?? [])}|${conversation.updatedAt}`
        )
        .join(";") +
      `|msgs:${loadedFingerprints}`
    );
  }, [conversationList, messagesById]);
  const sidebarThreads = useMemo(
    () => {
      // A2 item 10: defence in depth — the list paths dedupe by id
      // (load-more, guest import), but a list race must never
      // render the same chat twice. First occurrence wins, so the
      // order stays the sorted list's order.
      const seen = new Set<string>();
      const deduped = conversationList.filter((conversation) => {
        if (seen.has(conversation.id)) return false;
        seen.add(conversation.id);
        return true;
      });
      return deduped.map((conversation) => {
        const loaded = messagesById[conversation.id];
        // A2 item 10: the stored preview can be stale — it is
        // written at send time and only rewritten when a sync
        // flush lands, so a tab closed mid-stream (or a failed
        // sync) leaves preview == the prompt while the reply is
        // already in memory. When the messages are loaded, the
        // last message is the truth: the same rule commitStreaming
        // uses for the stored preview (cleaned reply, 120 chars,
        // fall back to the stored preview when nothing readable
        // remains). This also makes same-titled rows
        // distinguishable instead of every "hi" reading "hi / hi".
        const lastMessage =
          loaded && loaded.length > 0
            ? loaded[loaded.length - 1]
            : null;
        const derivedPreview = lastMessage
          ? cleanPreviewText(lastMessage.content).slice(0, 120)
          : "";
        return {
          id: conversation.id,
          title: conversation.title,
          // Clean at display time too: previews stored before the
          // cleaning landed can still hold raw artifact markup.
          preview:
            derivedPreview || cleanPreviewText(conversation.preview),
          updatedAt: conversation.updatedAt,
          pinned: conversation.pinned,
          folder: conversation.folder,
          tags: conversation.tags,
          // P2-10: every LOADED conversation carries its messages, so
          // sidebar search covers all of their message bodies — not
          // just the active thread's. A conversation whose messages
          // have never loaded (never selected) still searches title
          // and preview only; the empty-state copy says so.
          ...(messagesById[conversation.id]
            ? { messages: messagesById[conversation.id] }
            : {}),
        };
      });
    },
    // The signature string is the dep: the mapped array only changes
    // when a rendered field changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sidebarSignature]
  );

  // Send a message and stream the response.
  const handleSend = useCallback(
    async (
      prompt: string,
      options: ChatSendOptions,
      // Wave 1 feature 1: regenerate seeds the new assistant message
      // with the prior answers so they survive as variants.
      // A2 item 2: a regenerated answer also inherits the old
      // answer's pin — the pin belongs to the assistant slot, not
      // to one answer text. Without this the Pinned strip loses
      // the message on Regenerate (the old message is truncated
      // away and the fresh one is born unpinned).
      // RL P1: resends (retry / edit / regenerate) re-send an
      // existing turn — they are NOT a new user message, so they
      // must never count as follow-through evidence.
      extra?: { seedVariants?: string[]; pinned?: boolean; isResend?: boolean }
    ): Promise<boolean> => {
    const trimmedPrompt = prompt.trim();

    if (!trimmedPrompt) {
      return false;
    }

    // Personalisation (P1): observe the topic — the message's own
    // words. Runs before the research branch (a research prompt is
    // still a chat topic) and never blocks the send.
    recordMessageTopics(trimmedPrompt);

    // Deep research takes a different path: no chat stream, a run in
    // the side panel instead.
    if (options.research) {
      return handleStartResearch(trimmedPrompt);
    }

    if (activeRequestRef.current) {
      return false;
    }

    const controller = new AbortController();

    const request: ActiveRequest = {
      controller,
      reader: null,
      stopped: false,
    };

    activeRequestRef.current = request;

    let workingConversationId = activeConversationId;
    const timestamp = createTimestamp();

    if (!workingConversationId) {
      workingConversationId = crypto.randomUUID();
      // Const capture: TS does not carry `let` narrowing into the
      // updater closure below.
      const newId = workingConversationId;

      const newMeta: ChatMeta = {
        id: workingConversationId,
        title: generateChatTitle(trimmedPrompt),
        preview: trimmedPrompt,
        createdAt: timestamp,
        updatedAt: timestamp,
        pinned: false,
        folder: null,
        tags: [],
      };

      setConversationList((prev) =>
        sortConversations([newMeta, ...prev])
      );
      setMessagesById((prev) => ({
        ...prev,
        [newId]: [],
      }));
      // Branch A: a locally-created conversation holds a complete
      // message set by construction (it starts empty here and the
      // send below appends to it).
      loadedMessageIdsRef.current.add(newId);

      setActiveConversationId(workingConversationId);
      // A fresh conversation replaces the previous one: its artifact
      // panel does not carry over.
      setOpenArtifact(null);
      setSidePanel(null);

      // RL P1 (log-only): tag the conversation with the chip that
      // filled the composer, so a 2nd user message counts as
      // follow-through evidence for that chip. One-shot and
      // fresh-only (10 min): a stale fill (the user wandered to
      // another chat first) must not tag the wrong conversation.
      // Dynamic chips are skipped by the record itself (topics,
      // not template arms).
      const pendingChip = pendingChipSourceRef.current;
      pendingChipSourceRef.current = null;
      if (
        pendingChip &&
        Date.now() - pendingChip.at <= CHIP_SOURCE_FRESH_MS
      ) {
        recordChipSource(newId, pendingChip.chipId, Date.now());
      }

      // Wave 2 Spaces: a chat started inside a Space filter joins
      // that Space once its cloud row exists — queued here, drained
      // by the sync effect after the upsert lands.
      if (activeSpaceId) {
        pendingSpaceJoinRef.current.set(
          workingConversationId,
          activeSpaceId
        );
      }
    }

    // Narrowed once here: the updaters below are closures, and TS
    // does not carry `let` narrowing into them.
    const targetConversationId = workingConversationId;

    // RL P1 (log-only): follow-through — the 2nd user message in a
    // chip-started chat is +1.0 success evidence that the tap was
    // useful, not a misclick. The ref list still holds the prior
    // turns here (the new message is appended below), so exactly
    // one prior user message means this send IS the 2nd. The
    // source is consumed ONLY on that send — consuming earlier
    // (e.g. on the 1st message) would destroy the tag before the
    // 2nd message arrives. Resends never count (see
    // `extra.isResend`). Log-only: the ledger gains the point,
    // the ranking does not move.
    if (!extra?.isResend) {
      const priorUserMessages = (
        messagesByIdRef.current[targetConversationId] ?? []
      ).filter((message) => message.role === "user").length;
      if (priorUserMessages === 1) {
        const sourceChipId = followThroughChipId(
          priorUserMessages,
          false,
          consumeChipSource(targetConversationId),
          Date.now()
        );
        if (sourceChipId) {
          recordBanditEvent(sourceChipId, "follow-through", Date.now());
        }
      }
    }

    // Wave 1 feature 1: remember these options as this
    // conversation's last-used, so an edit/regenerate resend has
    // something to fall back to when the turn's own entry is gone.
    lastSendOptionsRef.current.set(targetConversationId, options);

    // Branch A: never append to a message set that was never loaded
    // — the append would build a short batch and the flush's stale
    // delete would remove the real rows (the D1 photosynthesis
    // case). Load first; if the load still fails, the flush's
    // messagesLoaded guard keeps the unseen rows safe.
    if (messagesByIdRef.current[targetConversationId] === undefined) {
      await ensureMessagesLoaded(targetConversationId);
    }

    const userMessage: Message = {
      id: crypto.randomUUID(),
      role: "user",
      content: trimmedPrompt,
      createdAt: timestamp,
      ...(options.attachments.length > 0
        ? {
            attachments: options.attachments.map((attachment) => ({
              name: attachment.name,
              mimeType: attachment.mimeType,
            })),
          }
        : {}),
    };

    const assistantMessageId = crypto.randomUUID();

    // P0b: keep this turn's send options keyed by its assistant
    // message id, so Retry can resend exactly this request.
    sendOptionsByAssistantIdRef.current.set(
      assistantMessageId,
      options
    );

    const assistantMessage: Message = {
      id: assistantMessageId,
      role: "assistant",
      content: "",
      createdAt: createTimestamp(),
      comparePrompt: trimmedPrompt,
      // Wave 1 feature 1: a regenerated answer starts with the prior
      // answers as variants; the active index points at the last old
      // answer until commit appends the fresh one.
      // A2 item 2: the pin rides along too (see extra.pinned above)
      // — commitStreaming spreads the message, so the pin survives
      // the commit and the variant switches after it.
      ...(extra?.seedVariants
        ? {
            variants: extra.seedVariants,
            activeVariantIndex: extra.seedVariants.length - 1,
          }
        : {}),
      ...(extra?.pinned ? { pinned: true } : {}),
    };

    // History for the model: this conversation's prior turns, snapshotted
    // BEFORE the new messages are appended so the current turn is not
    // duplicated. Without this the model saw only the latest prompt and
    // remembered nothing — not even the previous turn (memory-fix lane).
    // Thinking, sources and attachments never ride along, only text.
    const historyForRequest = buildHistoryForRequest(
      messagesByIdRef.current[targetConversationId] ?? []
    );

    setMessagesById((prev) => ({
      ...prev,
      [targetConversationId]: [
        ...(prev[targetConversationId] ?? []),
        userMessage,
        assistantMessage,
      ],
    }));

    setConversationList((prev) =>
      sortConversations(
        prev.map((conversation) => {
          if (conversation.id !== targetConversationId) {
            return conversation;
          }

          const nextTitle =
            conversation.title === "New chat" ||
            (messagesByIdRef.current[targetConversationId]?.length ??
              0) === 0
              ? generateChatTitle(trimmedPrompt)
              : conversation.title;

          return {
            ...conversation,
            title: nextTitle,
            preview: trimmedPrompt,
            updatedAt: timestamp,
          };
        })
      )
    );

    setIsTyping(true);

    // Streamed text lives in a ref; React state flushes at most every
    // 100 ms and the store is written once by commitStreaming().
    streamingRef.current = {
      conversationId: targetConversationId,
      messageId: assistantMessageId,
      content: "",
      statusText: undefined,
      thinking: "",
      sources: [],
      groundingDegraded: false,
      toolSteps: [],
      displayedContent: "",
    };
    setStreamingSnapshot({ ...streamingRef.current });
    streamingFlushLastTickRef.current = Date.now();
    streamingFlushTimerRef.current = setInterval(() => {
      const current = streamingRef.current;
      if (current) {
        // Paced reveal: the visible text eases toward the arrived
        // text at a steady rate instead of dumping each flush whole
        // (a Groq Deep burst is thousands of chars per flush).
        // A6 item 42: timestamp-based — the reveal is based on the
        // wall-clock time since the last tick, so a hidden tab
        // (setInterval throttled to ~1/s) catches up instead of
        // stalling at one tick's worth per second.
        // Thinking is unpaced — it streams live by design.
        const now = Date.now();
        const lastTick = streamingFlushLastTickRef.current;
        streamingFlushLastTickRef.current = now;
        current.displayedContent = advanceDisplayedContent({
          arrived: current.content,
          displayed: current.displayedContent,
          elapsedMs: lastTick === null ? undefined : now - lastTick,
        });
        setStreamingSnapshot({ ...current });
      }
    }, 100);

    // Write the finished answer to the store exactly once, on every
    // exit path. A second call is a no-op (the ref is cleared first).
    // An optional status marks the committed message — P0b passes
    // "error" for a stream that ended with no answer text.
    const commitStreaming = (
      finalContent: string,
      status?: Message["status"]
    ) => {
      const current = streamingRef.current;
      streamingRef.current = null;
      setStreamingSnapshot(null);
      if (!current) return;
      setMessagesById((prev) => ({
        ...prev,
        [current.conversationId]: (prev[current.conversationId] ?? []).map(
          (message) =>
            message.id === current.messageId
              ? {
                  ...message,
                  content: finalContent,
                  thinking: current.thinking,
                  sources: current.sources,
                  ...(current.groundingDegraded
                    ? { groundingDegraded: true as const }
                    : {}),
                  // MCP step rows stay on the committed message
                  // (session-local, like thinking) so the disclosure
                  // survives the stream ending.
                  ...(current.toolSteps && current.toolSteps.length > 0
                    ? { toolSteps: current.toolSteps }
                    : {}),
                  ...(status ? { status } : {}),
                  // Wave 1 feature 1: a regenerated answer joins
                  // its seeded variants as the newest one. Empty
                  // commits (stop-path backstop with no text) do
                  // not append an empty variant.
                  ...(message.variants !== undefined &&
                  finalContent.trim()
                    ? appendVariantAnswer(message.variants, finalContent)
                    : {}),
                }
              : message
        ),
      }));
      setConversationList((prev) =>
        sortConversations(
          prev.map((conversation) =>
            conversation.id === current.conversationId
              ? {
                  ...conversation,
                  // Preview from the cleaned reply: the raw answer can
                  // be an artifact fence plus a whole HTML document,
                  // which would leak code into the sidebar. Fall back
                  // to the user prompt when nothing readable remains.
                  preview:
                    cleanPreviewText(finalContent).slice(0, 120) ||
                    trimmedPrompt,
                  updatedAt: createTimestamp(),
                }
              : conversation
          )
        )
      );
    };

    const decoder = new TextDecoder();

    // P0b: whether the stream closed with a `done` event. A stream
    // that ends with no assistant text and no `done` event vanished
    // mid-flight; the catch below treats it as the same retry case
    // as a clean empty completion.
    let doneEventReceived = false;

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(await getAuthHeaders()),
        },
        body: JSON.stringify({
          prompt: trimmedPrompt,
          history: historyForRequest,
          mode: options.mode,
          thinking: options.thinking,
          web: options.web,
          events: true,
          useOwnKey: shouldUseOwnKey(),
          attachments: options.attachments,
          assistantId: options.assistantId ?? null,
          assistant: options.assistant,
        }),
        signal: controller.signal,
      });

      if (request.stopped) {
        return true;
      }

      if (!response.ok) {
        let errorMessage = "Failed to generate response.";

        try {
          const data = (await response.json()) as ChatApiError;
          errorMessage = data.error || errorMessage;
        } catch {
          // Keep the fallback error message.
        }

        throw new Error(errorMessage);
      }

      if (!response.body) {
        throw new Error(
          "Streaming is not supported by this response."
        );
      }

      const reader = response.body.getReader();
      request.reader = reader;

      // The route sends NDJSON events when `events: true` (thinking /
      // text / sources / error / done) and plain text otherwise. The
      // Content-Type decides the parser — never guess per chunk, or a
      // half-delivered event line would leak into the answer as text.
      const isNdjson = (response.headers.get("content-type") ?? "")
        .includes("ndjson");

      let ndjsonRemainder = "";

      // Ref-only writes: no setConversations, no re-sort, no persist
      // per event. The 100 ms flush renders the latest snapshot.
      const applyEvent = (event: ChatEvent) => {
        const current = streamingRef.current;
        if (!current) return;
        switch (event.t) {
          case "status":
            // Transient pre-answer status ("Thinking…") — its own
            // line, never appended to the thinking block. The first
            // thinking/text chunk clears it (see below).
            current.statusText = event.text;
            break;
          case "thinking":
            current.statusText = undefined;
            current.thinking += event.text;
            break;
          case "thinking-clear":
            // A model attempt emitted reasoning, then failed before
            // any answer text: retract it so the next attempt's
            // Thinking block starts clean instead of showing
            // reasoning for an answer that never came.
            current.thinking = "";
            break;
          case "text":
            current.statusText = undefined;
            current.content += event.text;
            break;
          case "sources":
            current.sources = event.sources;
            break;
          case "tool-step": {
            // Connected-tool (MCP) step row: upsert by id so
            // running → done/error updates the same row.
            const steps = current.toolSteps ?? [];
            const existing = steps.findIndex((step) => step.id === event.id);
            const next = {
              id: event.id,
              label: event.label,
              state: event.state,
            };
            current.toolSteps =
              existing >= 0
                ? steps.map((step, i) => (i === existing ? next : step))
                : [...steps, next];
            break;
          }
          case "grounding-degraded":
            // A grounded attempt failed (or the grounding-quota
            // cooldown was active), so this answer is ungrounded
            // model knowledge. The bubble renders the disclosure
            // when this is set and no sources arrived.
            current.groundingDegraded = true;
            break;
          case "error":
            throw new Error(event.message);
          case "done":
            doneEventReceived = true;
            break;
        }
      };

      while (!request.stopped) {
        const { value, done } = await reader.read();

        if (request.stopped || done) {
          break;
        }

        if (value) {
          const chunkText = decoder.decode(value, { stream: true });

          if (isNdjson) {
            const parsed = parseChatEvents(ndjsonRemainder + chunkText);
            ndjsonRemainder = parsed.remainder;
            for (const event of parsed.events) {
              applyEvent(event);
            }
          } else if (streamingRef.current) {
            streamingRef.current.content += chunkText;
          }
        }
      }

      // Flush any remaining decoded text only if not stopped.
      if (!request.stopped) {
        const tail = decoder.decode();

        if (tail) {
          if (isNdjson) {
            const parsed = parseChatEvents(ndjsonRemainder + tail);
            for (const event of parsed.events) {
              applyEvent(event);
            }
          } else if (streamingRef.current) {
            streamingRef.current.content += tail;
          }
        }
      }

      if (request.stopped) {
        return true;
      }

      const finalText = streamingRef.current?.content ?? "";
      if (!finalText.trim()) {
        // P0b: routes to the catch below, which commits the
        // retryable message — whether or not a `done` event arrived.
        throw new Error("AI returned an empty response.");
      }

      commitStreaming(finalText);

      // Answered: this turn needs no retry entry anymore.
      sendOptionsByAssistantIdRef.current.delete(assistantMessageId);

      // Memory v2: this turn counts once the reply landed. The prior
      // user-turn count comes from the pre-send message list. Read it
      // from messagesByIdRef, not the `messages` closure: handleSend
      // is memoized (deps below), so the closure would go stale after
      // the first answer in a conversation — the ref is fresh at call
      // time. At this point the ref still holds the pre-send list
      // (commitStreaming's setState has not re-rendered yet), which is
      // exactly the list the extraction wants.
      const preSendMessages =
        messagesByIdRef.current[workingConversationId] ?? [];
      const priorUserTurns = preSendMessages.filter(
        (message) => message.role === "user"
      ).length;
      maybeExtractMemories(
        workingConversationId,
        priorUserTurns + 1,
        [
          ...preSendMessages.map((message) => ({
            role: message.role,
            content: message.content,
          })),
          { role: "user" as const, content: trimmedPrompt },
          { role: "assistant" as const, content: finalText },
        ]
      );

      return true;
    } catch (error) {
      if (
        request.stopped ||
        (error instanceof Error && error.name === "AbortError")
      ) {
        const partial = streamingRef.current?.content ?? "";
        commitStreaming(partial.trim() ? partial : "Response stopped.");

        return true;
      }

      console.error("Chat streaming error:", error, {
        doneEventReceived,
      });

      const partial = streamingRef.current?.content ?? "";
      if (!partial.trim()) {
        // P0b: no assistant text arrived — whether the stream ended
        // cleanly (done event), vanished without one, or failed
        // before any text. Commit the retry affordance instead of a
        // dead error string; the bubble renders Retry for status
        // "error".
        commitStreaming(EMPTY_COMPLETION_RETRY_TEXT, "error");

        return false;
      }

      commitStreaming(
        `${partial}\n\n[Response interrupted. Please try again.]`
      );

      return false;
    } finally {
      // P2-28: refresh the usage chip on EVERY send completion, not
      // only on success — the same refresh path as the success path.
      // A stopped send served a partial stream and a failed send may
      // still have been recorded server-side, so either can move the
      // count; gating on success left the chip stale after stop/fail.
      setUsageRefreshNonce((nonce) => nonce + 1);

      if (streamingFlushTimerRef.current) {
        clearInterval(streamingFlushTimerRef.current);
        streamingFlushTimerRef.current = null;
      }
      streamingFlushLastTickRef.current = null;

      // Backstop: commit whatever is still streaming (covers the stop
      // path and any exit that skipped the explicit commit). The guard
      // inside commitStreaming makes a second call a no-op.
      const pending = streamingRef.current;
      if (pending) {
        commitStreaming(pending.content);
      }

      if (request.reader) {
        try {
          request.reader.releaseLock();
        } catch {
          // The reader may already be released.
        }
      }

      if (activeRequestRef.current === request) {
        activeRequestRef.current = null;
        setIsTyping(false);
      }
    }
    // Deps are the stable values only: handleStartResearch and
    // maybeExtractMemories are memoized callbacks (they change on
    // research/user change, never per chunk). `messages` is
    // deliberately NOT a dep — the extraction above reads the fresh
    // list from messagesByIdRef instead, so this callback stays
    // referentially stable across streamed chunks and ChatInput
    // does not re-render per chunk. `activeSpaceId` changes only
    // when the user switches Space filter, so it is safe here.
  }, [
    activeConversationId,
    activeSpaceId,
    ensureMessagesLoaded,
    handleStartResearch,
    maybeExtractMemories,
    recordMessageTopics,
  ]);

  // Follow-up chips (Wave 2): fetch 3 suggested next prompts for
  // one assistant answer, on demand only. Cached by message id in
  // state — a re-render never re-calls, and a second tap for the
  // same message is a no-op (the button is gone once requested).
  // On any failure the message gets an empty list, which renders
  // as no chips — never an error for a nice-to-have.
  const handleRequestFollowUps = useCallback(
    async (assistantMessageId: string) => {
      if (!activeConversationId) return;
      if (followUpsRequestingRef.current.has(assistantMessageId)) {
        return;
      }
      const list =
        messagesByIdRef.current[activeConversationId] ?? [];
      const index = list.findIndex(
        (message) => message.id === assistantMessageId
      );
      if (index < 0) return;
      const answer = list[index];
      const questionMessage = list[index - 1];
      if (answer.role !== "assistant" || !answer.content.trim()) return;
      if (
        !questionMessage ||
        questionMessage.role !== "user" ||
        !questionMessage.content.trim()
      ) {
        return;
      }
      followUpsRequestingRef.current.add(assistantMessageId);
      setFollowUpsLoadingByMessage((prev) => ({
        ...prev,
        [assistantMessageId]: true,
      }));
      try {
        const headers = await getAuthHeaders();
        const response = await fetch("/api/followups", {
          method: "POST",
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify({
            // Audit M7: bind to the stored message; the server
            // prefers its own rows and uses this text only while
            // the reply's sync is still in flight.
            conversationId: activeConversationId,
            messageId: assistantMessageId,
            useOwnKey: shouldUseOwnKey(),
            question: questionMessage.content,
            answer: answer.content,
          }),
        });
        const data = (await response.json()) as {
          followUps?: string[];
        };
        const items =
          response.ok && Array.isArray(data.followUps)
            ? data.followUps
            : [];
        if (items.length === 0) {
          // Empty result (model returned nothing, or the call
          // failed): persist NOTHING. `followUps` stays undefined
          // so the button stays and the user can retry later —
          // storing `[]` would bake in "never ask again for this
          // answer". This also fixes the old in-session wart where
          // the button disappeared after an empty result.
          return;
        }
        // I3: write the chips ONTO the message object in
        // messagesById. This is the write that matters — the
        // snapshot changes, the debounced flush fires, and the
        // existing syncConversation → replaceMessages path carries
        // `follow_ups` with zero new sync code. (Storing them in a
        // side map would never mark the conversation dirty and the
        // flush would never fire.)
        setMessagesById((prev) => ({
          ...prev,
          [activeConversationId]: (prev[activeConversationId] ?? []).map(
            (message) =>
              message.id === assistantMessageId
                ? { ...message, followUps: items }
                : message
          ),
        }));
      } finally {
        setFollowUpsLoadingByMessage((prev) => ({
          ...prev,
          [assistantMessageId]: false,
        }));
        followUpsRequestingRef.current.delete(assistantMessageId);
      }
    },
    [activeConversationId]
  );

  // Follow-up chips (Wave 2): send a suggested prompt through the
  // existing send path, with the last options used in this
  // conversation (the same fallback edit/regenerate use).
  const handleFollowUp = useCallback(
    (text: string) => {
      if (!activeConversationId || !text.trim()) return;
      if (activeRequestRef.current) return;
      const options = resolveResendOptions(
        null,
        sendOptionsByAssistantIdRef.current,
        lastSendOptionsRef.current,
        activeConversationId
      );
      void handleSend(text, options);
    },
    [activeConversationId, handleSend]
  );

  // Personalisation (P4): a dynamic chip FILLS the composer like
  // a static chip — a tap is fill-and-edit, never an unedited
  // send. (It used to call handleSend here: the same-looking pill
  // fired an auto-generated prompt with default options, ignoring
  // the composer's mode/thinking/Web settings.) The tap is still
  // recorded with the SAME counting as a static chip tap: the chip
  // id is stable and namespaced (`dynamic:<slug>`), so there is no
  // second counting system. The topics are recorded when the user
  // actually sends the filled prompt (handleSend), so the follow-up
  // still feeds the next ranking.
  const handleUseDynamicChip = useCallback((chip: DynamicChip) => {
    recordTemplateTap(chip.id);
    // RL P1 (log-only): same source tagging as a static chip — the
    // record itself skips dynamic ids (topics, not template arms),
    // so a dynamic-started chat never enters the bandit ledger.
    pendingChipSourceRef.current = { chipId: chip.id, at: Date.now() };
    setSignalVersion((version) => version + 1);
    setComposerSeed({
      text: chip.prompt,
      nonce: Date.now(),
    });
  }, []);

  // Save prompt as template (Wave 2): save one user message as a
  // reusable template. Title is auto-derived (first 40 chars);
  // category defaults to 'study'. On failure the button stays
  // unsaved and the reason shows in the banner above the composer
  // — most importantly "not set up yet" until migration 0021 is
  // applied live.
  const handleSaveTemplateMessage = useCallback(
    async (messageId: string) => {
      if (!user || !activeConversationId) return;
      if (savedTemplateMessageIds.has(messageId)) return;
      const list =
        messagesByIdRef.current[activeConversationId] ?? [];
      const message = list.find((entry) => entry.id === messageId);
      if (
        !message ||
        message.role !== "user" ||
        !message.content.trim()
      ) {
        return;
      }
      // Q2-6 (0023): store the source message id with the row, so
      // the "Saved ✓" marker survives reload.
      const result = await saveUserTemplate(user.id, message.content, messageId);
      if (!result.ok) {
        setTemplateNotice(
          result.error === "not-set-up"
            ? "Saving templates is not available yet — nothing you need to do."
            : "Could not save the template. Try again."
        );
        return;
      }
      setUserTemplates((prev) => [result.template, ...prev]);
      setSavedTemplateMessageIds(
        (prev) => new Set(prev).add(messageId)
      );
      // Personalisation (P1): saving a prompt is a strong topic
      // signal — observe it like a send.
      recordMessageTopics(message.content);
    },
    [user, activeConversationId, savedTemplateMessageIds, recordMessageTopics]
  );

  const handleDeleteUserTemplate = useCallback(
    async (id: string) => {
      if (!user) return;
      const ok = await deleteUserTemplate(user.id, id);
      if (ok) {
        // Q2-6 (0023): clear the deleted template's marker, so its
        // message stops reading "Saved ✓" in-session.
        const deleted = userTemplates.find(
          (template) => template.id === id
        );
        if (deleted?.sourceMessageId) {
          const sourceMessageId = deleted.sourceMessageId;
          setSavedTemplateMessageIds((prev) => {
            const next = new Set(prev);
            next.delete(sourceMessageId);
            return next;
          });
        }
        setUserTemplates((prev) =>
          prev.filter((template) => template.id !== id)
        );
      } else {
        setTemplateNotice("Could not delete the template. Try again.");
      }
    },
    [user, userTemplates]
  );

  // Retry a failed answer (P0b): resend the user prompt that
  // produced it through the existing send path — no second send
  // path. The prompt is the user message directly before the
  // failed assistant message; the options are that turn's own,
  // kept in sendOptionsByAssistantIdRef. A retry appends a fresh
  // turn after the failed message; the failed message stays as a
  // visible record with its Retry button.
  const handleRetryMessage = useCallback(
    (assistantMessageId: string) => {
      if (!activeConversationId) return;
      const list =
        messagesByIdRef.current[activeConversationId] ?? [];
      const index = list.findIndex(
        (message) => message.id === assistantMessageId
      );
      if (index <= 0) return;
      const promptMessage = list[index - 1];
      if (
        promptMessage.role !== "user" ||
        !promptMessage.content.trim()
      ) {
        return;
      }
      const options =
        sendOptionsByAssistantIdRef.current.get(assistantMessageId);
      if (!options) return;
      // RL P1: a retry re-sends an existing turn — not a new user
      // message, so it must never count as follow-through.
      void handleSend(promptMessage.content, options, { isResend: true });
    },
    [activeConversationId, handleSend]
  );

  // Truncate a conversation to its first `keepCount` messages (Wave 1
  // feature 1: edit/regenerate drop everything from the edited turn
  // on). The ref is written synchronously FIRST: handleSend snapshots
  // history from messagesByIdRef, and the useEffect syncing the ref
  // from state has not run yet in the same tick — without this,
  // historyForRequest would see the untruncated list. State is set
  // to the same array so ref and state agree.
  const truncateMessages = useCallback(
    (conversationId: string, keepCount: number) => {
      // Branch A: never truncate what was never loaded — slicing
      // an unloaded (undefined) list would stamp [] and the next
      // flush would read it as "loaded and empty".
      if (messagesByIdRef.current[conversationId] === undefined) return;
      const kept = messagesByIdRef.current[conversationId].slice(
        0,
        keepCount
      );
      messagesByIdRef.current = {
        ...messagesByIdRef.current,
        [conversationId]: kept,
      };
      setMessagesById((prev) => ({ ...prev, [conversationId]: kept }));
    },
    []
  );

  // Switch the displayed variant of an assistant answer (Wave 1
  // feature 1). Pure swap of content/index — no server call; the
  // next send's history uses the displayed variant.
  const handleSwitchVariant = useCallback(
    (assistantMessageId: string, index: number) => {
      if (!activeConversationId) return;
      setMessagesById((prev) => ({
        ...prev,
        [activeConversationId]: (prev[activeConversationId] ?? []).map(
          (message) =>
            message.id === assistantMessageId
              ? switchVariant(message, index)
              : message
        ),
      }));
    },
    [activeConversationId]
  );

  // Edit a sent user message (Wave 1 feature 1): drop the message
  // and everything after it, then resend the edited text through the
  // existing send path. No-op while a stream is in flight — the
  // resend would be refused and the truncated messages lost. Edited
  // resends drop the original attachments (name-only metadata; the
  // file bytes are gone).
  const handleEditMessage = useCallback(
    (userMessageId: string, nextText: string) => {
      if (!activeConversationId) return;
      if (activeRequestRef.current) return;
      const list =
        messagesByIdRef.current[activeConversationId] ?? [];
      const index = list.findIndex(
        (message) => message.id === userMessageId
      );
      if (index < 0) return;
      const message = list[index];
      if (message.role !== "user" || !nextText.trim()) return;
      const followingAssistant = list[index + 1];
      const options = resolveResendOptions(
        followingAssistant?.role === "assistant"
          ? followingAssistant.id
          : null,
        sendOptionsByAssistantIdRef.current,
        lastSendOptionsRef.current,
        activeConversationId
      );
      for (const removed of list.slice(index)) {
        if (removed.role === "assistant") {
          sendOptionsByAssistantIdRef.current.delete(removed.id);
        }
      }
      truncateMessages(activeConversationId, index);
      // RL P1: an edit resends the edited turn — not a new user
      // message, so it must never count as follow-through.
      void handleSend(nextText, options, { isResend: true });
    },
    [activeConversationId, handleSend, truncateMessages]
  );

  // Regenerate an assistant answer (Wave 1 feature 1): drop the turn
  // (user message + answer) and resend the same prompt through the
  // existing send path, seeding the new answer with the prior ones
  // as variants. Capped at 5 per conversation per session. No-op
  // while a stream is in flight, same reason as edit.
  const handleRegenerateMessage = useCallback(
    (assistantMessageId: string) => {
      if (!activeConversationId) return;
      if (activeRequestRef.current) return;
      const list =
        messagesByIdRef.current[activeConversationId] ?? [];
      const index = list.findIndex(
        (message) => message.id === assistantMessageId
      );
      if (index <= 0) return;
      const assistantMessage = list[index];
      const promptMessage = list[index - 1];
      if (
        assistantMessage.role !== "assistant" ||
        promptMessage.role !== "user" ||
        !promptMessage.content.trim()
      ) {
        return;
      }
      const count = regenerateCounts[activeConversationId] ?? 0;
      if (!isRegenerateAllowed(count)) return;
      const options = resolveResendOptions(
        assistantMessageId,
        sendOptionsByAssistantIdRef.current,
        lastSendOptionsRef.current,
        activeConversationId
      );
      setRegenerateCounts((prev) => ({
        ...prev,
        [activeConversationId]: (prev[activeConversationId] ?? 0) + 1,
      }));
      const seedVariants = seedVariantsForRegenerate(assistantMessage);
      for (const removed of list.slice(index - 1)) {
        if (removed.role === "assistant") {
          sendOptionsByAssistantIdRef.current.delete(removed.id);
        }
      }
      truncateMessages(activeConversationId, index - 1);
      // A2 item 2: the pin belongs to the slot — carry it onto the
      // fresh answer, or the Pinned strip loses the message the
      // moment Regenerate truncates the old one away.
      // RL P1: a regenerate re-sends an existing turn — not a new
      // user message, so it must never count as follow-through.
      void handleSend(promptMessage.content, options, {
        seedVariants,
        ...(assistantMessage.pinned === true ? { pinned: true } : {}),
        isResend: true,
      });
    },
    [
      activeConversationId,
      handleSend,
      regenerateCounts,
      truncateMessages,
    ]
  );

  // Toggle the pin on one message (Wave 1 feature 3). Flipping a
  // flag needs no ref surgery and no handleStop — the existing sync
  // effect sees the changed conversation and persists it via
  // syncConversation → replaceMessages, which now carries `pinned`
  // (migration 0020). Distinct from handleTogglePin, which pins the
  // whole conversation in the sidebar.
  //
  // Q2-2: the pin ALSO flushes immediately instead of waiting out
  // the ~900 ms debounce — a reload ~1 s after pinning used to
  // kill the write before the timer fired (the pagehide flush is
  // fire-and-forget and can die with the tab). The debounced
  // flush still runs afterwards but is a no-op via the snapshot
  // check. The ref is written synchronously first (the
  // truncateMessages pattern): the flush below reads the ref-held
  // lists, and the state-sync effect has not run yet in this tick.
  const handleToggleMessagePin = useCallback(
    (messageId: string) => {
      if (!activeConversationId) return;
      const nextMessages = (
        messagesByIdRef.current[activeConversationId] ?? []
      ).map((message) =>
        message.id === messageId
          ? {
              ...message,
              pinned: message.pinned === true ? undefined : true,
            }
          : message
      );
      messagesByIdRef.current = {
        ...messagesByIdRef.current,
        [activeConversationId]: nextMessages,
      };
      setMessagesById((prev) => ({
        ...prev,
        [activeConversationId]: nextMessages,
      }));
      setPinSaving(true);
      setSyncPending(true);
      if (cloudReadyRef.current) {
        void flushCloudSync(
          conversationListRef.current,
          messagesByIdRef.current
        );
      }
    },
    [activeConversationId, flushCloudSync]
  );

  // Export all chats as one .zip (Wave 1 feature 2): one .md per
  // chat + anvix-chats.json, client-only. Loaded conversations use
  // their in-memory messages; unlisted/unloaded ones are fetched
  // (100-message page — a longer chat exports its latest 100).
  // Honest limit: this covers the conversations in the sidebar list
  // (latest 20 + any loaded-more), not the entire account history —
  // fetchConversationList pages at 20 and there is no fetch-all-ids
  // path. The zip builder itself never fails on an empty list.
  const handleExportAllChats = useCallback(async () => {
    if (!user || exportingAllChats) return;
    setExportingAllChats(true);
    try {
      const conversations: ChatConversation[] = [];
      for (const meta of conversationListRef.current) {
        const loaded = messagesByIdRef.current[meta.id];
        const messages =
          loaded !== undefined
            ? loaded
            : (
                (await fetchConversationMessages(user.id, meta.id)) ??
                []
              )
                .map((message) => normalizeMessage(message, meta.updatedAt))
                .filter(
                  (message): message is ChatMessage => message !== null
                );
        conversations.push({ ...meta, messages });
      }
      const archive = buildAllChatsZip(conversations);
      downloadBlob(
        allChatsExportFilename(),
        new Blob([archive as BlobPart], { type: "application/zip" })
      );
    } finally {
      setExportingAllChats(false);
    }
  }, [user, exportingAllChats]);

  // F3 (mic polish): the arrow that opens the side section. One
  // element, rendered in both headers below — the mobile header
  // (always visible on mobile) and the desktop header (only while
  // the rail is collapsed; when the sidebar is open its own
  // collapse control is the way back). 44px target, gold on
  // black, PanelLeftOpen icon: a panel with an arrow pointing into
  // it — an explicit arrow, not a second hamburger.
  const openSidebarButton = (
    <Button variant="ghost" size="icon-lg"
      type="button"
      onClick={handleOpenSidebar}
      className="border-gold/40 bg-gold/10 text-gold-hover hover:border-gold/70 hover:bg-gold/20 hover:text-gold-hover"
      aria-label="Open sidebar"
      title="Open sidebar"
    >
      <PanelLeftOpen className="h-5 w-5" aria-hidden="true" />
    </Button>
  );

  // H-29: the mobile artifact/research sheets are aria-modal —
  // trap Tab inside them (shared hook), Escape closes, focus
  // returns to the opener. Desktop side panels are non-modal and
  // deliberately not trapped.
  const artifactSheetRef = useRef<HTMLDivElement | null>(null);
  const researchSheetRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap({
    containerRef: artifactSheetRef,
    active: sidePanel === "artifact" && Boolean(openArtifact),
    onEscape: () => {
      setOpenArtifact(null);
      setSidePanel(null);
    },
  });
  useFocusTrap({
    containerRef: researchSheetRef,
    active: sidePanel === "research" && Boolean(researchRun),
    onEscape: () => void handleCloseResearchPanel(),
  });

  return (
    <AppShell>
      {/* Full viewport height at every size — the global Navbar is
          hidden on /chat (Option A, desktop included), so the chat
          shell takes the whole viewport and the message area gains
          the 68px the Navbar used to take. */}
      <div className="flex h-[100dvh] min-h-0 w-full overflow-hidden bg-transparent">
        {/* DESKTOP SIDEBAR */}
        <aside
          className={`
            hidden
            h-full
            min-h-0
            shrink-0
            overflow-hidden
            border-r
            border-[#3F3F46]
            bg-surface-3
            md:flex
            md:flex-col
            ${sidebarCollapsed ? "w-[68px]" : "w-56 lg:w-64"}
          `}
        >
          {/* UX lane item 1: NOT a scroll container any more.
              ChatSidebar owns its layout — scrollable middle,
              pinned footer (meter/export/settings/account) — so
              the footer can never clip or scroll away at short
              viewport heights. */}
          <div className="flex min-h-0 flex-1 flex-col">
            <ChatSidebar
              threads={sidebarThreads}
              hasMoreThreads={user !== null && hasMoreConversations}
              loadingMoreThreads={loadingMoreConversations}
              conversationsLoading={user !== null && !conversationsLoaded}
              onLoadMoreThreads={handleLoadMoreConversations}
              activeThread={activeConversationId ?? ""}
              usageRefreshNonce={usageRefreshNonce}
              onSelectThread={handleSelectConversation}
              onNewThread={handleNewConversation}
              onRenameThread={handleRenameConversation}
              onDeleteThread={handleDeleteConversation}
              onTogglePin={handleTogglePin}
              onCollapse={setSidebarCollapsed}
              onSetFolder={handleSetFolder}
              onSetTags={handleSetTags}
              spaces={spaces}
              activeSpaceId={activeSpaceId}
              spaceDocuments={activeSpaceDocuments}
              spaceFilteredThreadIds={spaceFilteredThreadIds}
              onSelectSpace={setActiveSpaceId}
              onCreateSpace={handleCreateSpace}
              onRenameSpace={handleRenameSpace}
              onUpdateSpaceInstructions={handleUpdateSpaceInstructions}
              onDeleteSpace={handleDeleteSpace}
              onMoveCurrentChatToSpace={handleMoveCurrentChatToSpace}
              onRemoveCurrentChatFromSpace={handleRemoveCurrentChatFromSpace}
              activeConversationSpaceId={activeConversationSpaceId}
              onOpenSettings={handleOpenSettings}
              onOpenAccount={handleOpenAccount}
              onExportAllChats={handleExportAllChats}
              exportingAllChats={exportingAllChats}
              userName={authLoading ? "Loading…" : user?.email ?? "Signed in"}
              syncLabel={footerSyncLabel}
              syncTone={footerSyncTone}
              onPersonalisationCleared={handlePersonalisationCleared}
              // F-P1-1: the loaded chat count for the Personalise
              // panel — undefined while the list is still loading
              // (unknown, not zero), so the panel only hides its
              // stale labels once 0 chats is a resolved fact.
              personalisationChatCount={
                conversationsLoaded
                  ? conversationList.length + chipTopicMetas.length
                  : undefined
              }
            />
          </div>
        </aside>

        {/* MOBILE SIDEBAR */}
        {sidebarOpen && (
          <div className="fixed inset-0 z-50 md:hidden">
            <div
              className="absolute inset-0 bg-black/25"
              onClick={() => setSidebarOpen(false)}
            />

            <aside
              className="
                relative
                z-10
                flex
                h-full
                w-72
                min-h-0
                flex-col
                overflow-hidden
                border-r
                border-[#3F3F46]
                bg-surface-3
              "
            >
              <div
                className="
                  flex
                  shrink-0
                  items-center
                  justify-between
                  border-b
                  border-[#3F3F46]
                  px-4
                  py-3
                "
              >
                {/* F6: the drawer logo is a link home, like the
                    global Navbar brand — one tap out of chat. */}
                <Link
                  href="/"
                  aria-label="ANVIX AI home"
                  className="flex items-center gap-3 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70"
                >
                  <Image
                    src="/logo.png"
                    alt="ANVIX AI Logo"
                    width={40}
                    height={40}
                    className="h-10 w-10 object-contain"
                  />

                  <div>
                    <p className="text-sm font-semibold text-white">
                      ANVIX AI
                    </p>

                    <p className="text-micro text-zinc-400">
                      Your AI assistant
                    </p>
                  </div>
                </Link>

                <div className="flex items-center gap-2">
                  {/* F6: the sections arrow also lives in the drawer
                      header — while the drawer covers the mobile
                      header, this is the only visible header. */}
                  <SectionsMenu />

                  <Button variant="outline" size="icon"
                    type="button"
                    onClick={() => setSidebarOpen(false)}
                   
                    aria-label="Close sidebar"
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              </div>

              {/* UX lane item 1: same as desktop — ChatSidebar
                  owns scroll + pinned footer inside the drawer. */}
              <div className="flex min-h-0 flex-1 flex-col">
                <ChatSidebar
                  threads={sidebarThreads}
                  hasMoreThreads={user !== null && hasMoreConversations}
                  loadingMoreThreads={loadingMoreConversations}
                  conversationsLoading={user !== null && !conversationsLoaded}
                  onLoadMoreThreads={handleLoadMoreConversations}
                  activeThread={activeConversationId ?? ""}
                  usageRefreshNonce={usageRefreshNonce}
                  onSelectThread={handleSelectConversation}
                  onNewThread={handleNewConversation}
                  onRenameThread={handleRenameConversation}
                  onDeleteThread={handleDeleteConversation}
                  onTogglePin={handleTogglePin}
                  hideCollapse
              onSetFolder={handleSetFolder}
              onSetTags={handleSetTags}
              spaces={spaces}
              activeSpaceId={activeSpaceId}
              spaceDocuments={activeSpaceDocuments}
              spaceFilteredThreadIds={spaceFilteredThreadIds}
              onSelectSpace={setActiveSpaceId}
              onCreateSpace={handleCreateSpace}
              onRenameSpace={handleRenameSpace}
              onUpdateSpaceInstructions={handleUpdateSpaceInstructions}
              onDeleteSpace={handleDeleteSpace}
              onMoveCurrentChatToSpace={handleMoveCurrentChatToSpace}
              onRemoveCurrentChatFromSpace={handleRemoveCurrentChatFromSpace}
              activeConversationSpaceId={activeConversationSpaceId}
                  onOpenSettings={handleOpenSettings}
                  onOpenAccount={handleOpenAccount}
                  onExportAllChats={handleExportAllChats}
                  exportingAllChats={exportingAllChats}
                  userName={authLoading ? "Loading…" : user?.email ?? "Signed in"}
                      syncLabel={footerSyncLabel}
                  syncTone={footerSyncTone}
                  onPersonalisationCleared={handlePersonalisationCleared}
                  // F-P1-1: same loaded chat count as the desktop
                  // sidebar above — the drawer instance's panel
                  // must hide stale labels on a 0-chat account too.
                  personalisationChatCount={
                    conversationsLoaded
                      ? conversationList.length + chipTopicMetas.length
                      : undefined
                  }
                />
              </div>
            </aside>
          </div>
        )}

        {/* MAIN CHAT */}
        <main
          id="main-content"
          className="
            relative
            flex
            min-h-0
            min-w-0
            flex-1
            flex-col
            overflow-hidden
            bg-transparent
          "
        >
          {/* Dark scrim: keeps the empty-state text readable over the
              background glow. */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-background/70"
          />

          <div className="relative z-10 flex min-h-0 flex-1 flex-col overflow-hidden">
            {/* MOBILE HEADER */}
            <header
              className="
                flex
                h-16
                shrink-0
                items-center
                justify-between
                border-b
                border-line-soft
                bg-transparent
                px-4
                md:hidden
              "
            >
              {/* F6: the header logo is a link home, like the global
                  Navbar brand — one tap out of chat. */}
              <Link
                href="/"
                aria-label="ANVIX AI home"
                className="flex items-center gap-3 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70"
              >
                <Image
                  src="/logo.png"
                  alt="ANVIX AI Logo"
                  width={40}
                  height={40}
                  className="h-10 w-10 object-contain"
                />

                <div>
                  <p className="text-sm font-semibold text-white">
                    ANVIX AI
                  </p>

                  <p className="text-micro text-zinc-400">
                    Your AI assistant
                  </p>
                </div>
              </Link>

              <div className="flex items-center gap-2">
                {openSidebarButton}

                {/* F6: the sections arrow — after the F3 sidebar
                    arrow, before the Menu button. */}
                <SectionsMenu />

                {/* P2-3: distinct from the F3 arrow's "Open
                    sidebar" — this hamburger opens the mobile
                    drawer only (the arrow also expands the
                    desktop collapsed rail). */}
                <Button variant="ghost" size="icon-lg"
                  type="button"
                  onClick={() => setSidebarOpen(true)}
                  className="border-line bg-transparent text-zinc-400 hover:border-line-strong hover:text-white"
                  aria-label="Open menu"
                >
                  <Menu className="h-5 w-5" />
                </Button>
              </div>
            </header>

            {/* DESKTOP HEADER — only while the sidebar rail is
                collapsed. The global Navbar is hidden on /chat, so
                this slim bar is the arrow's home on desktop: it
                expands the 68px rail back to the full sidebar.
                When the sidebar is open there is no bar (and no
                layout cost) — the sidebar's own collapse control
                is the way back. */}
            {sidebarCollapsed && (
              <header
                className="
                  hidden
                  h-11
                  shrink-0
                  items-center
                  gap-2
                  border-b
                  border-line-soft
                  bg-transparent
                  px-4
                  md:flex
                "
              >
                {openSidebarButton}

                {/* UX lane item 13: collapsing the sidebar used to
                    remove the header nav entirely. The same six
                    NAV_LINKS render inline here (lg+) with Chat as
                    the active item, exactly as in the open-sidebar
                    bar below — nav is identical in both states. */}
                <nav
                  aria-label="Main navigation"
                  className="hidden items-center gap-1 lg:flex"
                >
                  {NAV_LINKS.map((link) => (
                    <Link
                      key={link.href}
                      href={link.href}
                      aria-current={
                        link.href === "/chat" ? "page" : undefined
                      }
                      className={
                        link.href === "/chat"
                          ? "rounded-lg bg-gold/10 px-2.5 py-1.5 text-xs font-semibold text-gold-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70 xl:px-3 xl:text-sm"
                          : "rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-400 transition-colors hover:bg-fill hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70 xl:px-3 xl:text-sm"
                      }
                    >
                      {link.label}
                    </Link>
                  ))}
                </nav>

                {/* F6: the sections arrow sits beside the F3 arrow
                    while the rail is collapsed. align="left": the
                    buttons sit at the far left here, so a
                    right-aligned menu would run off-screen.
                    UX lane item 13: below lg only — at lg+ the
                    inline nav above covers it, so the duplicate
                    "Go to sections" menu no longer shows. */}
                <span className="lg:hidden">
                  <SectionsMenu align="left" />
                </span>
              </header>
            )}

            {/* F6: DESKTOP BAR — SIDEBAR OPEN. F3's slim bar above
                only renders while the rail is collapsed, so without
                this bar the sections arrow would vanish the moment
                the sidebar opens on desktop. This bar is the
                arrow's home in that state: the ANVIX logo (a link
                home) on the left, the sections arrow on the right.
                It is 64px tall with a 40px mark — the same height
                and mark size as the sidebar header beside it, so
                the two brand marks share one baseline and read as
                a single header band instead of two floating logos.
                The F3 arrow is deliberately absent here:
                the sidebar is already open. */}
            {!sidebarCollapsed && (
              <header
                className="
                  hidden
                  h-16
                  shrink-0
                  items-center
                  justify-between
                  border-b
                  border-line-soft
                  bg-transparent
                  px-4
                  md:flex
                "
              >
                <Link
                  href="/"
                  aria-label="ANVIX AI home"
                  className="flex items-center gap-2.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70"
                >
                  <Image
                    src="/logo.png"
                    alt="ANVIX AI Logo"
                    width={40}
                    height={40}
                    className="h-10 w-10 object-contain"
                  />
                  <span className="text-sm font-semibold text-white">
                    ANVIX <span className="text-gold">AI</span>
                  </span>
                </Link>

                {/* H-12 + UX lane item 13: the main sections
                    inline on wide screens, from the same NAV_LINKS
                    source as the Navbar — all six links including
                    Chat (active), matching every other page's nav.
                    The SectionsMenu covers narrower widths only. */}
                <nav
                  aria-label="Main navigation"
                  className="hidden items-center gap-1 lg:flex"
                >
                  {NAV_LINKS.map((link) => (
                    <Link
                      key={link.href}
                      href={link.href}
                      aria-current={
                        link.href === "/chat" ? "page" : undefined
                      }
                      className={
                        link.href === "/chat"
                          ? "rounded-lg bg-gold/10 px-2.5 py-1.5 text-xs font-semibold text-gold-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70 xl:px-3 xl:text-sm"
                          : "rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-400 transition-colors hover:bg-fill hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70 xl:px-3 xl:text-sm"
                      }
                    >
                      {link.label}
                    </Link>
                  ))}
                </nav>

                <span className="lg:hidden">
                  <SectionsMenu />
                </span>
              </header>
            )}

            {/* MESSAGES + INPUT with the artifact side panel */}
            <div className="flex min-h-0 flex-1 overflow-hidden">
              <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
            {/* TOOLBAR — conversation title + share. An
                overlay at the top of the message area, not in-flow,
                so it costs no vertical space; the message list's
                top padding clears it. The background is a gradient
                — solid where the title and Share sit, fading to
                transparent at the bottom — so scrolling text
                visibly slides under it (ChatGPT-style) instead of
                vanishing behind a solid bar. At rest the first row
                sits below the bar, so no message text ever sits
                under it while still. P5 #9: renders on mobile too
                (was `hidden md:flex`) — Share was desktop-only. */}
            <p aria-live="polite" role="status" className="sr-only">
              {replyAnnouncement}
            </p>
            {messages.length > 0 && (
              <h1 className="sr-only">
                {activeConversation?.title ?? "Chat"}
              </h1>
            )}
            {messages.length > 0 && activeConversationId && (
              <div className="absolute inset-x-0 top-0 z-20 flex min-h-11 items-center justify-between bg-[linear-gradient(to_bottom,#0B0B0C_0%,#0B0B0C_55%,transparent_100%)] px-4">
                <p className="min-w-0 truncate text-small font-medium text-zinc-300">
                  {activeConversation?.title ?? "Chat"}
                </p>
                <div className="flex shrink-0 items-center gap-1">
                  <Button variant="ghost" size="sm"
                    type="button"
                    onClick={() => setFindOpen((open) => !open)}
                    aria-label="Find in this chat"
                    aria-pressed={findOpen}
                    title="Find in this chat (Ctrl+F)"
                    className={`rounded-lg ${
                        findOpen
                          ? "bg-gold/20 text-gold-hover hover:bg-gold/20 hover:text-gold-hover"
                          : "text-zinc-400 hover:bg-fill hover:text-white"
                      }`}
                  >
                    <Search className="h-4 w-4" aria-hidden="true" />
                    <span className="hidden sm:inline">Find</span>
                  </Button>
                  <ChatExportButton conversation={activeConversation} />
                  <ShareButton
                    resourceType="chat"
                    resourceId={activeConversationId}
                    resourceLabel="chat"
                  />
                </div>
              </div>
            )}
            {/* MESSAGES */}
            <div className="min-h-0 flex-1 overflow-hidden bg-transparent">
              {messages.length === 0 && !isTyping ? (
                // S2 (chat-section cohesion): the empty state is
                // anchored to the BOTTOM of the message area, in the
                // same max-w-5xl column as the composer — not
                // dead-center of the viewport. The eye travels
                // chips → hint → voice → composer with no void
                // between them. overflow-y-auto keeps the top from
                // clipping on short screens instead of centering.
                <div
                  className="
                    mx-auto
                    flex
                    h-full
                    w-full
                    max-w-5xl
                    flex-col
                    items-center
                    justify-end
                    overflow-y-auto
                    px-4
                    pb-4
                    pt-8
                    text-center
                    sm:px-6
                    sm:pb-5
                    lg:px-8
                  "
                >
                  <div className="relative flex h-44 w-44 items-center justify-center">
                    {/* S2: soft gold radial glow behind the logo mark
                        so it does not float in flat black. Subtle,
                        on-brand — the logo stays the only focal mark. */}
                    <div
                      aria-hidden="true"
                      className="absolute inset-[-64px] rounded-full bg-[radial-gradient(circle,rgba(212,175,55,0.2)_0%,rgba(212,175,55,0.1)_45%,transparent_70%)]"
                    />
                    <EmptyStateArt />
                    <div
                      className="
                        relative
                        z-10
                        flex
                        h-16
                        w-16
                        items-center
                        justify-center
                        rounded-card
                        border
                        border-line
                        bg-transparent
                      "
                    >
                      <Image
                        src="/logo.png"
                        alt="ANVIX AI"
                        width={64}
                        height={64}
                        className="h-full w-full rounded-card object-contain"
                        priority
                      />
                    </div>
                  </div>

                  <div className="mt-8">
                    <p className="eyebrow text-gold">ANVIX AI</p>

                    <h1 className="mt-5 text-h1 text-white">
                      What would you like help with?
                    </h1>

                    <p className="mx-auto mt-3 max-w-2xl text-body text-zinc-400">
                      Ask a question, plan your day, write something, or learn a new topic.
                    </p>

                    {/* Starter templates — one tap fills the composer.
                        Fresh feed (P1, v5): the top 6 of all 18, ranked
                        fresh per session — not a fixed six. */}
                    <div className="mx-auto mt-8 flex max-w-2xl flex-wrap items-center justify-center gap-2">
                      {rankedHomeTemplates.map((template) => {
                        const Icon =
                          EMPTY_STATE_TEMPLATE_ICONS[template.id] ??
                          LayoutTemplate;
                        return (
                          // Dismiss (P2): the × sits on the chip's
                          // corner as its own button — tapping it
                          // records "not interested" and never
                          // triggers the chip underneath. Discreet:
                          // it appears on hover/focus, and is
                          // always visible on touch-size screens
                          // (no hover there).
                          <span
                            key={template.id}
                            className="group relative inline-flex"
                          >
                            <Button variant="secondary" size="sm"
                              type="button"
                              onClick={() =>
                                handleUseTemplate(template.id)
                              }
                              className="rounded-full"
                            >
                              <Icon
                                className="h-4 w-4 text-gold/70"
                                aria-hidden="true"
                              />
                              {template.title}
                            </Button>
                            <Button variant="ghost" size="icon-xs"
                              type="button"
                              onClick={() =>
                                handleDismissTemplate(template.id)
                              }
                              aria-label={`Not interested in ${template.title}`}
                              title="Not interested"
                              className="
absolute -right-3 -top-3 flex h-11 w-11 items-center justify-center rounded-full bg-transparent text-zinc-400 opacity-70 hover:text-gold-hover [&>svg]:h-5 [&>svg]:w-5 [&>svg]:rounded-full [&>svg]:border [&>svg]:border-line [&>svg]:bg-surface-3 [&>svg]:p-0.5
                              focus-visible:opacity-100
                              focus-visible:outline-none
                              focus-visible:ring-2
                              focus-visible:ring-gold/70
                              group-hover:opacity-100
                              group-focus-within:opacity-100
                            "
                            >
                              <X
                                className="h-4 w-4"
                                aria-hidden="true"
                              />
                            </Button>
                          </span>
                        );
                      })}
                    </div>
                    {/* UX lane item 17: the ranked chips rotate
                        between views — say so, subtly, instead of
                        leaving the change unexplained. Ties to the
                        Personalise panel in the sidebar. */}
                    <p className="mt-3 text-micro text-zinc-400">
                      Suggestions adapt to your chats — dismiss any
                      you don&rsquo;t want with &times;.
                    </p>
                    {/* Dynamic chips (P4): follow-ups on the user's
                        OWN recent topics, alongside the static top
                        6. Same pill, same × (the P2 dismiss handler
                        takes any id) — visually distinct only by
                        the caption line above them, gold + black,
                        no new colour. Cold start: this block does
                        not render at all — no filler chips. */}
                    {dynamicChips.length > 0 && (
                      <div className="mx-auto mt-4 max-w-2xl">
                        <p className="text-micro tracking-wide text-zinc-400">
                          Based on your recent chats
                        </p>
                        <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
                          {dynamicChips.map((chip) => (
                            <span
                              key={chip.id}
                              className="group relative inline-flex"
                            >
                              <Button variant="secondary" size="sm"
                                type="button"
                                onClick={() =>
                                  handleUseDynamicChip(chip)
                                }
                                className="rounded-full"
                              >
                                <History
                                  className="h-4 w-4 text-gold/70"
                                  aria-hidden="true"
                                />
                                {chip.label}
                              </Button>
                              <Button variant="ghost" size="icon-xs"
                                type="button"
                                onClick={() =>
                                  handleDismissTemplate(chip.id)
                                }
                                aria-label={`Not interested in ${chip.label}`}
                                title="Not interested"
                                className="
absolute -right-3 -top-3 flex h-11 w-11 items-center justify-center rounded-full bg-transparent text-zinc-400 opacity-70 hover:text-gold-hover [&>svg]:h-5 [&>svg]:w-5 [&>svg]:rounded-full [&>svg]:border [&>svg]:border-line [&>svg]:bg-surface-3 [&>svg]:p-0.5
                              focus-visible:opacity-100
                              focus-visible:outline-none
                              focus-visible:ring-2
                              focus-visible:ring-gold/70
                              group-hover:opacity-100
                              group-focus-within:opacity-100
                            "
                              >
                                <X
                                  className="h-4 w-4"
                                  aria-hidden="true"
                                />
                              </Button>
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                    {/* S2: the hint stays the last line of the empty
                        state — with the state anchored just above
                        the composer (and the voice block moved into
                        the input cluster below), it now sits directly
                        above the composer instead of floating
                        mid-void. Copy unchanged. */}
                    <p className="mt-3 text-micro text-zinc-400">
                      Or tap the template icon in the composer to browse
                      all templates — fill in the{" "}
                      <span className="font-mono">{"{{…}}"}</span>{" "}
                      parts before sending.
                    </p>
                  </div>
                </div>
              ) : (
                <MessageList
                  messages={messages}
                  isTyping={isTyping}
                  onForkMessage={handleForkMessage}
                  onRetryMessage={handleRetryMessage}
                  onEditMessage={handleEditMessage}
                  onRegenerateMessage={handleRegenerateMessage}
                  onSwitchVariant={handleSwitchVariant}
                  onTogglePinMessage={handleToggleMessagePin}
                  pinsSaving={pinSaving}
                  regenerateDisabled={
                    activeConversationId !== null &&
                    !isRegenerateAllowed(
                      regenerateCounts[activeConversationId] ?? 0
                    )
                  }
                  onOpenArtifact={(artifact) => {
                    setOpenArtifact(artifact);
                    setSidePanel("artifact");
                  }}
                  hasEarlierMessages={hasEarlierMessages}
                  loadingEarlierMessages={loadingEarlierMessages}
                  onLoadEarlierMessages={handleLoadEarlierMessages}
                  findOpen={findOpen}
                  onFindOpenChange={setFindOpen}
                  followUpsLoadingByMessage={followUpsLoadingByMessage}
                  onRequestFollowUps={handleRequestFollowUps}
                  onFollowUp={handleFollowUp}
                  onSaveTemplateMessage={handleSaveTemplateMessage}
                  savedTemplateMessageIds={savedTemplateMessageIds}
                />
              )}
            </div>

            {/* INPUT */}
            <div
              className="
                relative
                z-50
                shrink-0
                border-t
                border-line-soft
                bg-transparent
                px-3
                pt-2
                sm:px-6
                sm:pb-3
                sm:pt-2
              "
            >
              <div className="mx-auto w-full max-w-5xl">
                {syncError && (
                  <div
                    role="alert"
                    className="
                      mb-2 flex items-center justify-between gap-2
                      rounded-xl border border-red-500/30
                      bg-red-500/10 px-3 py-2
                    "
                  >
                    <p className="text-small text-red-300">
                      {syncError}
                    </p>
                    <Button variant="ghost" size="xs"
                      type="button"
                      onClick={() => setSyncError(null)}
                      aria-label="Dismiss sync error"
                      className="shrink-0 text-xs text-red-300 hover:bg-red-500/15"
                    >
                      Dismiss
                    </Button>
                  </div>
                )}

                {templateNotice && (
                  <div
                    role="alert"
                    className="
                      mb-2 flex items-center justify-between gap-2
                      rounded-xl border border-gold/20
                      bg-gold/10 px-3 py-2
                    "
                  >
                    <p className="text-small text-gold-hover">
                      {templateNotice}
                    </p>
                    <Button variant="ghost" size="xs"
                      type="button"
                      onClick={() => setTemplateNotice(null)}
                      aria-label="Dismiss template notice"
                      className="shrink-0 text-xs text-gold-hover hover:bg-gold/20"
                    >
                      Dismiss
                    </Button>
                  </div>
                )}

                <ChatInput
                  onSend={handleSend}
                  isGenerating={isTyping}
                  onStop={handleStop}
                  seedPrompt={composerSeed}
                  onGenerateImage={handleGenerateImage}
                  spaceId={activeConversationSpaceId}
                  userTemplates={userTemplates}
                  onDeleteUserTemplate={handleDeleteUserTemplate}
                  researchSpentNonce={researchSpentNonce}
                />

                <p
                  className="
                    mt-1.5
                    text-center
                    text-micro
                    text-zinc-400/70
                  "
                >
                  ANVIX AI can make mistakes. Verify important information.
                </p>
              </div>
            </div>
              </div>

              {/* ARTIFACT SIDE PANEL (desktop) */}
              {sidePanel === "artifact" && openArtifact && (
                <aside
                  className="
                    hidden
                    w-[440px]
                    shrink-0
                    flex-col
                    overflow-hidden
                    border-l
                    border-line
                    bg-chat-canvas
                    md:flex
                  "
                  aria-label={`Artifact: ${openArtifact.title}`}
                >
                  <ArtifactViewer
                    artifact={openArtifact}
                    onClose={() => {
                      setOpenArtifact(null);
                      setSidePanel(null);
                    }}
                  />
                </aside>
              )}

              {/* RESEARCH SIDE PANEL (desktop) */}
              {sidePanel === "research" && researchRun && (
                <aside
                  className="
                    hidden
                    w-[440px]
                    shrink-0
                    flex-col
                    overflow-hidden
                    border-l
                    border-line
                    bg-chat-canvas
                    md:flex
                  "
                  aria-label="Deep research"
                >
                  <ResearchPanel
                    run={researchRun}
                    busy={researchBusy}
                    onAdvance={() => void advanceResearch(researchRun.id)}
                    onCancel={() => void cancelResearch()}
                    onSteer={(direction) => void steerResearch(direction)}
                    onClose={() => void handleCloseResearchPanel()}
                  />
                </aside>
              )}
            </div>

            {/* ARTIFACT PANEL (mobile bottom sheet, 85dvh — the chat
                stays visible behind it; backdrop tap closes it.
                The fullscreen overlay is the fallback if the sheet
                ever proves fiddly.) */}
            {sidePanel === "artifact" && openArtifact && (
              <div
                ref={artifactSheetRef}
                className="fixed inset-0 z-[60] md:hidden"
                role="dialog"
                aria-modal="true"
                aria-label={`Artifact: ${openArtifact.title}`}
              >
                <button
                  type="button"
                  aria-label="Close artifact panel"
                  onClick={() => {
                    setOpenArtifact(null);
                    setSidePanel(null);
                  }}
                  className="absolute inset-0 bg-black/60"
                />
                <div className="absolute inset-x-0 bottom-0 flex h-[85dvh] flex-col overflow-hidden rounded-t-card border-t border-line bg-chat-canvas">
                  {/* P6 #11: the drag-handle pill is gone — it was
                      decorative (no swipe handler) and promised a
                      gesture that did nothing. The sheet closes via
                      the backdrop or the X in the viewer header. */}
                  <div className="min-h-0 flex-1">
                    <ArtifactViewer
                      artifact={openArtifact}
                      onClose={() => {
                        setOpenArtifact(null);
                        setSidePanel(null);
                      }}
                    />
                  </div>
                </div>
              </div>
            )}

            {/* RESEARCH PANEL (mobile bottom sheet, 85dvh) */}
            {sidePanel === "research" && researchRun && (
              <div
                ref={researchSheetRef}
                className="fixed inset-0 z-[60] md:hidden"
                role="dialog"
                aria-modal="true"
                aria-label="Deep research"
              >
                <button
                  type="button"
                  aria-label="Close research panel"
                  onClick={() => void handleCloseResearchPanel()}
                  className="absolute inset-0 bg-black/60"
                />
                <div className="absolute inset-x-0 bottom-0 flex h-[85dvh] flex-col overflow-hidden rounded-t-card border-t border-line bg-chat-canvas">
                  {/* P6 #11: same fake drag handle as the artifact
                      sheet — removed; backdrop / X closes it. */}
                  <div className="min-h-0 flex-1">
                    <ResearchPanel
                      run={researchRun}
                      busy={researchBusy}
                      onAdvance={() => void advanceResearch(researchRun.id)}
                      onCancel={() => void cancelResearch()}
                      onSteer={(direction) => void steerResearch(direction)}
                      onClose={() => void handleCloseResearchPanel()}
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
        </main>
      </div>
    </AppShell>
  );
}