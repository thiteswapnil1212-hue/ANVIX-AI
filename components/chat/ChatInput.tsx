"use client";

import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  KeyboardEvent as ReactKeyboardEvent,
  FormEvent,
  ChangeEvent,
} from "react";

import {
  ArrowUp,
  Globe,
  ImagePlus,
  Paperclip,
  Search,
  Square,
  LoaderCircle,
  BookOpen,
  LayoutTemplate,
} from "lucide-react";

import {
  DEFAULT_CHAT_MODE_ID,
  defaultThinkingForMode,
  type ChatMode,
  type ChatModeId,
  type ThinkingChoice,
} from "@/lib/chat-modes";
import {
  MAX_ATTACHMENTS,
  type ChatAttachmentInput,
} from "@/lib/chat-attachments";
import { hasResearchRunToday, RESEARCH_DAILY_LIMIT } from "@/lib/research";
import { prepareAttachmentFiles } from "@/lib/chat-attachments-client";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/auth/AuthProvider";
import { getAuthHeaders } from "@/lib/api/auth-headers";
import {
  findStarterAssistant,
  readStoredAssistantSelection,
  storeAssistantSelection,
  type AssistantRecord,
  type StoredAssistantSelection,
} from "@/lib/assistants";
import { fetchAssistants } from "@/lib/supabase/assistants-memory";
import { searchPromptTemplates, promptPlaceholders } from "@/lib/prompt-templates";
import type { UserTemplate } from "@/lib/supabase/user-templates";
import DictationButton from "./DictationButton";
import { appendDictation } from "@/lib/chat/dictation";

import ModelGuide from "./ModelGuide";
import AssistantPicker from "./AssistantPicker";
import AttachChips from "./AttachChips";
import ImagePanel from "./ImagePanel";
import ModeControl from "./ModeControl";
import TemplatePicker, {
  type TemplateCategoryFilter,
} from "./TemplatePicker";
import ThinkingControl from "./ThinkingControl";
import { Button } from "@/components/ui/button";

export type ChatSendOptions = {
  mode: ChatModeId;
  thinking: ThinkingChoice;
  web: boolean;
  /** Start a scoped deep-research run instead of a normal chat reply. */
  research: boolean;
  attachments: ChatAttachmentInput[];
  /** Saved assistant id, or null for a starter / inline assistant. */
  assistantId: string | null;
  /** Inline assistant (starters) — a saved assistant loaded
   *  by id on the server always wins over this. */
  assistant: {
    name: string;
    instructions: string;
    mode: ChatModeId | null;
  } | null;
  /**
   * Id of the Space this chat is in (Wave 2 RAG scope). A hint only —
   * the server verifies ownership before retrieving any documents.
   * Null (or absent) means the unscoped "My documents" set.
   */
  spaceId?: string | null;
};

type ChatInputProps = {
  onSend: (
    message: string,
    options: ChatSendOptions
  ) => boolean | Promise<boolean>;
  isGenerating: boolean;
  onStop: () => void;
  /**
   * A prompt seeded from outside the composer (e.g. a template picked
   * on the empty state). Changing `nonce` applies the text once.
   */
  seedPrompt?: { text: string; nonce: number } | null;
  /** Generate an image for a prompt (Pollinations, 10/day). */
  onGenerateImage?: (prompt: string) => Promise<boolean>;
  /**
   * Id of the Space the active chat is in (Wave 2). Passed through
   * into the send options so the server can scope RAG retrieval.
   * ChatLayout supplies it; null means no Space.
   */
  spaceId?: string | null;
  /**
   * The user's own saved templates (Wave 2). ChatLayout owns the
   * list (loads once per sign-in, refreshes after a save); the
   * picker shows them in a "My templates" section.
   */
  userTemplates?: UserTemplate[];
  /** Delete one of the user's own templates (the × per mine row). */
  onDeleteUserTemplate?: (id: string) => void;
  /**
   * P1-10: bumps whenever ChatLayout learns the research day is
   * spent (pre-check refusal, or a run just started). The toggle
   * switches itself off with the "used today" note — it can never
   * sit ON while the cap is spent. It stays tappable (never
   * `disabled`) so a later tap re-checks: a disabled toggle would
   * stay dead if the tab lives past midnight UTC.
   */
  researchSpentNonce?: number;
};

const MODE_STORAGE_KEY = "anvix-chat-mode";
const THINKING_STORAGE_KEY = "anvix-chat-thinking";
const WEB_STORAGE_KEY = "anvix-chat-web";
const RESEARCH_STORAGE_KEY = "anvix-chat-research";

function readStoredMode(): ChatModeId {
  if (typeof window === "undefined") return DEFAULT_CHAT_MODE_ID;
  const stored = window.localStorage.getItem(MODE_STORAGE_KEY);
  return stored === "fast" || stored === "smart" || stored === "deep"
    ? stored
    : DEFAULT_CHAT_MODE_ID;
}

function readStoredThinking(modeId: ChatModeId): ThinkingChoice {
  if (typeof window === "undefined") {
    return defaultThinkingForMode(modeId);
  }
  const stored = window.localStorage.getItem(THINKING_STORAGE_KEY);
  return stored === "off" || stored === "fast" || stored === "deep"
    ? stored
    : defaultThinkingForMode(modeId);
}

function readStoredWeb(): boolean {
  if (typeof window === "undefined") return true;
  return window.localStorage.getItem(WEB_STORAGE_KEY) !== "off";
}

function readStoredResearch(): boolean {
  if (typeof window === "undefined") return false;
  return window.localStorage.getItem(RESEARCH_STORAGE_KEY) === "on";
}

function ChatInput({
  onSend,
  isGenerating,
  onStop,
  seedPrompt = null,
  onGenerateImage,
  spaceId = null,
  userTemplates = [],
  onDeleteUserTemplate,
  researchSpentNonce = 0,
}: ChatInputProps) {
  const router = useRouter();
  const { user } = useAuth();
  const [value, setValue] = useState("");
  const [guideOpen, setGuideOpen] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [templateQuery, setTemplateQuery] = useState("");
  const [templateCategory, setTemplateCategory] =
    useState<TemplateCategoryFilter>("all");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [selectedMode, setSelectedMode] =
    useState<ChatModeId>(readStoredMode);
  const [thinking, setThinking] = useState<ThinkingChoice>(() =>
    readStoredThinking(readStoredMode())
  );
  const [webEnabled, setWebEnabled] = useState<boolean>(readStoredWeb);
  // Custom assistant picked for this chat (skills pattern). Starters
  // work inline; saved assistants load from the account.
  const [assistantSelection, setAssistantSelection] =
    useState<StoredAssistantSelection | null>(readStoredAssistantSelection);
  const [savedAssistants, setSavedAssistants] = useState<AssistantRecord[]>(
    []
  );

  // Audit C3: the selection store is per-user bound. The
  // initializer above may run before AuthProvider binds (first
  // paint) or hold the previous account's pick after an SPA
  // account switch — re-read whenever the user changes.
  const selectionUserId = user?.id ?? null;
  useEffect(() => {
    void (async () => {
      setAssistantSelection(readStoredAssistantSelection());
    })();
  }, [selectionUserId]);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    void (async () => {
      const rows = await fetchAssistants(user.id);
      if (!cancelled) setSavedAssistants(rows ?? []);
    })();
    return () => {
      cancelled = true;
    };
  }, [user]);

  const assistantSelectValue = !assistantSelection
    ? "none"
    : assistantSelection.id
      ? `saved:${assistantSelection.id}`
      : `starter:${assistantSelection.name}`;

  function handleAssistantSelect(value: string) {
    if (value === "manage") {
      router.push("/assistants");
      return;
    }
    if (value === "none") {
      setAssistantSelection(null);
      storeAssistantSelection(null);
      return;
    }
    if (value.startsWith("saved:")) {
      const id = value.slice("saved:".length);
      const found = savedAssistants.find(
        (assistant) => assistant.id === id
      );
      if (!found) return;
      const selection: StoredAssistantSelection = {
        id: found.id,
        name: found.name,
        instructions: found.instructions,
        mode: found.mode,
      };
      setAssistantSelection(selection);
      storeAssistantSelection(selection);
      return;
    }
    if (value.startsWith("starter:")) {
      const starter = findStarterAssistant(value.slice("starter:".length));
      if (!starter) return;
      const selection: StoredAssistantSelection = {
        id: null,
        name: starter.name,
        instructions: starter.instructions,
        mode: starter.mode,
      };
      setAssistantSelection(selection);
      storeAssistantSelection(selection);
    }
  }
  const [researchEnabled, setResearchEnabled] =
    useState<boolean>(readStoredResearch);
  // P5 #9: today's research run is already spent — set by the
  // pre-check, shown under Row 1. The toggle stays tappable so a
  // later tap re-checks (a disabled toggle would stay dead if the
  // tab lives past midnight UTC).
  const [researchUsedToday, setResearchUsedToday] = useState(false);
  // Audit H1: pending state while the used-today check runs, so the
  // toggle reacts instantly and a double-click cannot cancel itself.
  const [researchPending, setResearchPending] = useState(false);
  const researchPendingRef = useRef(false);

  /**
   * P5 #9 — research pre-check: GET /api/research (it already
   * exists) and see whether a run started today. Fail open: any
   * fetch failure leaves the toggle usable and the server's 429
   * stays the backstop.
   */
  const checkResearchUsedToday = useCallback(async (): Promise<boolean> => {
    try {
      const response = await fetch("/api/research", {
        headers: await getAuthHeaders(),
      });
      if (!response.ok) return false;
      const data = (await response.json()) as {
        runs?: { createdAt: string }[];
      };
      const used = hasResearchRunToday(data.runs ?? []);
      setResearchUsedToday(used);
      return used;
    } catch {
      return false;
    }
  }, []);

  // A toggle left ON from yesterday may already be spent today —
  // check once on mount so it turns itself off instead of 429ing
  // after the user types a question.
  const researchMountCheckedRef = useRef(false);
  useEffect(() => {
    if (researchMountCheckedRef.current) return;
    researchMountCheckedRef.current = true;
    if (!readStoredResearch()) return;
    void (async () => {
      const used = await checkResearchUsedToday();
      if (used) setResearchEnabled(false);
    })();
  }, [checkResearchUsedToday]);

  // P1-10: ChatLayout learned the day is spent (its pre-check
  // refused, or a run just started) — switch the toggle off with
  // the "used today" note. Render-time state adjustment (the
  // React-documented pattern for "adjust state when a prop
  // changes", same as the seed prompt below): no effect, so no
  // set-state-in-effect, and the toggle flips the same render
  // the nonce arrives.
  const [appliedResearchSpentNonce, setAppliedResearchSpentNonce] =
    useState(0);
  if (
    researchSpentNonce !== 0 &&
    researchSpentNonce !== appliedResearchSpentNonce
  ) {
    setAppliedResearchSpentNonce(researchSpentNonce);
    setResearchUsedToday(true);
    setResearchEnabled(false);
  }
  const [attachments, setAttachments] = useState<ChatAttachmentInput[]>(
    []
  );
  const [attachError, setAttachError] = useState<string | null>(null);

  // Dictation (Wave 2): the live interim line under the composer
  // and the mic error line (same pattern/place as the attach and
  // template errors). Interim never lands in the textarea — only
  // FINAL results append to `value` — so typed text is never
  // overwritten by a half-recognised phrase.
  const [dictationInterim, setDictationInterim] = useState("");
  const [dictationError, setDictationError] = useState<string | null>(
    null
  );
  // UX item 2: the mic error ("Voice input is not supported in
  // this browser.") used to stay in the composer forever — even
  // after sending. It now auto-clears after a few seconds, and
  // the typing/send paths below clear it immediately.
  useEffect(() => {
    if (!dictationError) return;
    const timer = setTimeout(() => setDictationError(null), 6000);
    return () => clearTimeout(timer);
  }, [dictationError]);
  // P5 #8: a template sent with its {{…}} placeholders still in
  // place is blocked, with this error under the composer.
  const [templateError, setTemplateError] = useState<string | null>(null);
  const [isPreparingFiles, setIsPreparingFiles] = useState(false);
  const [imagePromptOpen, setImagePromptOpen] = useState(false);
  const [imagePrompt, setImagePrompt] = useState("");
  const [imageError, setImageError] = useState<string | null>(null);
  const [isGeneratingImage, setIsGeneratingImage] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const templateRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const submittingRef = useRef(false);
  const previousGeneratingRef = useRef(isGenerating);

  const hasMessage = value.trim().length > 0;

  const canSend =
    hasMessage && !isSubmitting && !isGenerating && !isPreparingFiles;

  const handleResearchToggle = useCallback(async () => {
    if (researchPendingRef.current) return;
    if (researchEnabled) {
      setResearchEnabled(false);
      return;
    }
    // Turning ON: optimistic — show ON + "Checking…" immediately,
    // then revert if today's run is already spent.
    researchPendingRef.current = true;
    setResearchPending(true);
    setResearchEnabled(true);
    try {
      const used = await checkResearchUsedToday();
      if (used) {
        setResearchEnabled(false);
        return;
      }
      setAttachments([]);
    } finally {
      researchPendingRef.current = false;
      setResearchPending(false);
    }
  }, [researchEnabled, checkResearchUsedToday]);

  // Apply a prompt seeded from outside the composer (template chip).
  // Render-time state adjustment (the React-documented pattern for
  // "adjust state when a prop changes"): no effect, so no
  // set-state-in-effect, and the composer keeps its mode/attachments.
  const [appliedSeedNonce, setAppliedSeedNonce] = useState(0);
  const seedNonce = seedPrompt?.nonce ?? 0;
  if (seedPrompt && seedNonce !== 0 && seedNonce !== appliedSeedNonce) {
    setAppliedSeedNonce(seedNonce);
    setValue(seedPrompt.text);
    setTemplateOpen(false);
  }

  const visibleTemplates = useMemo(() => {
    const searched = searchPromptTemplates(templateQuery);
    return templateCategory === "all"
      ? searched
      : searched.filter(
          (template) => template.category === templateCategory
        );
  }, [templateQuery, templateCategory]);

  // My templates (Wave 2): the user's own saved prompts, mapped to
  // the picker shape. Filtered by the same query (title + prompt),
  // but NOT by category — they render in their own section above
  // the static list. {{…}} placeholders are extracted so the send
  // block still enforces filling them.
  const visibleUserTemplates = useMemo(() => {
    const normalized = templateQuery.trim().toLowerCase();
    return userTemplates
      .filter((template) =>
        !normalized
          ? true
          : [template.title, template.prompt]
              .join(" ")
              .toLowerCase()
              .includes(normalized)
      )
      .map((template) => ({
        id: `user:${template.id}`,
        title: template.title,
        category: "study" as const,
        description: "Your saved prompt",
        prompt: template.prompt,
        placeholders: promptPlaceholders(template.prompt),
      }));
  }, [userTemplates, templateQuery]);

  // UX item 11: set when the composer is filled from a template
  // or a seeded chip prompt, so the auto-resize effect scrolls
  // the textarea to its last line — the {{placeholder}} line was
  // clipped at the bottom when the fill exceeded the max height.
  const revealEndRef = useRef(false);

  const applyTemplate = useCallback((prompt: string) => {
    revealEndRef.current = true;
    setValue(prompt);
    setTemplateOpen(false);
    textareaRef.current?.focus();
  }, []);
  // Remember the mode / thinking / web / research choices on this device.
  useEffect(() => {
    try {
      window.localStorage.setItem(MODE_STORAGE_KEY, selectedMode);
      window.localStorage.setItem(THINKING_STORAGE_KEY, thinking);
      window.localStorage.setItem(
        WEB_STORAGE_KEY,
        webEnabled ? "on" : "off"
      );
      window.localStorage.setItem(
        RESEARCH_STORAGE_KEY,
        researchEnabled ? "on" : "off"
      );
    } catch {
      // Private mode / full storage: choices just don't persist.
    }
  }, [selectedMode, thinking, webEnabled, researchEnabled]);

  // A seeded chip prompt is also a fill (item 11) — flag it for
  // the resize effect. Declared before it so the flag is set in
  // the same commit the seeded value lands.
  useEffect(() => {
    if (appliedSeedNonce !== 0) revealEndRef.current = true;
  }, [appliedSeedNonce]);

  // Auto-resize textarea.
  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;

    textarea.style.height = "auto";

    const nextHeight = Math.min(
      Math.max(textarea.scrollHeight, 36),
      120
    );

    textarea.style.height = `${nextHeight}px`;

    // Item 11: after a template/chip fill, scroll so the last
    // line (usually the {{placeholder}} line) is visible instead
    // of clipped below the max-height fold. One-shot: normal
    // typing never yanks the scroll position.
    if (revealEndRef.current) {
      revealEndRef.current = false;
      textarea.scrollTop = textarea.scrollHeight;
    }
  }, [value]);

  // Close the template picker when clicking outside.
  useEffect(() => {
    function handlePointerDown(event: PointerEvent) {
      const target = event.target;

      if (
        target instanceof Node &&
        templateRef.current &&
        !templateRef.current.contains(target)
      ) {
        setTemplateOpen(false);
      }
    }

    document.addEventListener(
      "pointerdown",
      handlePointerDown
    );

    return () => {
      document.removeEventListener(
        "pointerdown",
        handlePointerDown
      );
    };
  }, []);

  // Escape closes the guide first, then the template picker.
  useEffect(() => {
    function handleEscape(event: globalThis.KeyboardEvent) {
      if (event.key !== "Escape") return;

      if (guideOpen) {
        setGuideOpen(false);
        return;
      }

      if (templateOpen) {
        setTemplateOpen(false);
        return;
      }
    }

    document.addEventListener("keydown", handleEscape);

    return () => {
      document.removeEventListener(
        "keydown",
        handleEscape
      );
    };
  }, [guideOpen, templateOpen]);

  // Focus input when generation finishes.
  useEffect(() => {
    const wasGenerating = previousGeneratingRef.current;
    previousGeneratingRef.current = isGenerating;

    if (wasGenerating && !isGenerating) {
      textareaRef.current?.focus();
    }
  }, [isGenerating]);

  const handleStop = useCallback(() => {
    if (isGenerating) {
      onStop();
    }
  }, [isGenerating, onStop]);

  const handleSubmit = useCallback(async () => {
    const message = value.trim();

    if (
      !message ||
      submittingRef.current ||
      isSubmitting ||
      isGenerating ||
      isPreparingFiles
    ) {
      return;
    }

    // P5 #8: the empty-state hint says to fill in the {{…}} parts,
    // but nothing enforced it — an untouched template sent literal
    // {{recipient}} to the model. Block the send until every
    // placeholder is filled.
    if (/\{\{[^}]+\}\}/.test(message)) {
      setTemplateError("Fill in the highlighted parts first");
      return;
    }
    setTemplateError(null);

    // Prevent duplicate submissions.
    submittingRef.current = true;
    setIsSubmitting(true);

    // Clear optimistically: the composer is free for the next message
    // while this one streams. If the send is rejected or fails, the
    // text (and attachments) come back — but only when the user has
    // not typed something new in the meantime.
    const sentAttachments = attachments;
    setValue("");
    setAttachments([]);
    setAttachError(null);
    setDictationError(null);

    try {
      const accepted = await onSend(message, {
        mode: selectedMode,
        thinking,
        web: webEnabled,
        research: researchEnabled,
        attachments: sentAttachments,
        assistantId: assistantSelection?.id ?? null,
        spaceId: spaceId ?? null,
        assistant: assistantSelection
          ? {
              name: assistantSelection.name,
              instructions: assistantSelection.instructions,
              mode: assistantSelection.mode,
            }
          : null,
      });

      if (accepted) {
        setTemplateOpen(false);
        setGuideOpen(false);
      } else {
        setValue((current) => (current.trim() ? current : message));
        setAttachments((current) =>
          current.length > 0 ? current : sentAttachments
        );
      }
    } catch (error) {
      console.error(
        "ANVIX chat submission failed:",
        error
      );
      setValue((current) => (current.trim() ? current : message));
      setAttachments((current) =>
        current.length > 0 ? current : sentAttachments
      );
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  }, [
    value,
    isSubmitting,
    isGenerating,
    isPreparingFiles,
    onSend,
    selectedMode,
    thinking,
    webEnabled,
    researchEnabled,
    attachments,
    assistantSelection,
    spaceId,
  ]);

  function handleKeyDown(
    event: ReactKeyboardEvent<HTMLTextAreaElement>
  ) {
    if (
      event.key !== "Enter" ||
      event.shiftKey ||
      event.nativeEvent.isComposing
    ) {
      return;
    }

    event.preventDefault();

    if (isGenerating) {
      handleStop();
      return;
    }

    if (canSend) {
      void handleSubmit();
    }
  }

  function handleFormSubmit(
    event: FormEvent<HTMLFormElement>
  ) {
    event.preventDefault();

    if (isGenerating) {
      handleStop();
      return;
    }

    if (canSend) {
      void handleSubmit();
    }
  }

  function handleModeSelect(mode: ChatMode) {
    if (isSubmitting || isGenerating) {
      return;
    }

    // F-P2-4: mode and thinking are INDEPENDENT controls — picking a
    // mode never touches the thinking level. The old code reset
    // thinking to the new mode's default here, so picking Deep
    // silently set Thinking Deep, and Deep → Thinking Off → Fast
    // left Thinking at Off (Fast's default) with nothing in the
    // labels explaining either change. Thinking now changes only
    // via the Thinking control (handleThinkingSelect); its first
    // load still defaults from the mode (readStoredThinking), and
    // both choices persist independently in local storage.
    setSelectedMode(mode.id);
    textareaRef.current?.focus();
  }

  function handleThinkingSelect(choice: ThinkingChoice) {
    if (isSubmitting || isGenerating) {
      return;
    }

    setThinking(choice);
  }

  function handleOpenGuide() {
    setGuideOpen(true);
  }

  function handleCloseGuide() {
    setGuideOpen(false);
  }

  async function handleFilesSelected(
    event: ChangeEvent<HTMLInputElement>
  ) {
    const files = Array.from(event.target.files ?? []);
    // Reset so picking the same file again still fires onChange.
    event.target.value = "";

    if (files.length === 0 || isGenerating || isSubmitting) {
      return;
    }

    setIsPreparingFiles(true);
    setAttachError(null);

    try {
      const prepared = await prepareAttachmentFiles(
        files,
        attachments.length
      );

      if (prepared.attachments.length > 0) {
        setAttachments((prev) => [...prev, ...prepared.attachments]);
      }

      if (prepared.errors.length > 0) {
        setAttachError(prepared.errors[0]);
      }
    } finally {
      setIsPreparingFiles(false);
    }
  }

  function handleRemoveAttachment(name: string) {
    setAttachments((prev) =>
      prev.filter((attachment) => attachment.name !== name)
    );
    setAttachError(null);
  }

  async function handleGenerateImage() {
    const prompt = imagePrompt.trim();

    if (!prompt || !onGenerateImage || isGeneratingImage || isGenerating) {
      return;
    }

    setIsGeneratingImage(true);
    setImageError(null);

    try {
      const accepted = await onGenerateImage(prompt);
      if (accepted) {
        setImagePrompt("");
        setImagePromptOpen(false);
      }
    } catch (error) {
      console.error("ANVIX image generation failed:", error);
      setImageError(
        error instanceof Error
          ? error.message
          : "Image generation failed. Please try again."
      );
    } finally {
      setIsGeneratingImage(false);
    }
  }

  const controlsDisabled = isSubmitting || isGenerating;

  return (
    <>
      <div className="relative mx-auto w-full">
        <form
          onSubmit={handleFormSubmit}
          aria-label="Chat message form"
        >
          <div
            className="
              relative flex w-full flex-col
              rounded-card border border-line
              bg-surface-2 p-2
              shadow-card
              transition-[border-color,box-shadow]
              duration-200
              focus-within:border-line-strong
              focus-within:shadow-card
              sm:p-2
            "
          >
            {/* Attachment chips */}
            <AttachChips
              attachments={attachments}
              error={attachError}
              onRemove={handleRemoveAttachment}
            />

            {/* P5 #8: template-placeholder error — same pattern and
                place as the attach error above (inline red text
                under the composer). */}
            {templateError && (
              <p role="alert" className="mb-2 px-1 text-small text-red-300">
                {templateError}
              </p>
            )}

            {/* Dictation (Wave 2): live interim line while listening
                + mic error line. Same inline pattern as above. */}
            {dictationInterim && (
              <p className="mb-2 px-1 text-small italic text-zinc-400">
                Listening… {dictationInterim}
              </p>
            )}
            {dictationError && (
              <p role="alert" className="mb-2 px-1 text-small text-red-300">
                {dictationError}
              </p>
            )}

            {/* Image generation row (Pollinations, free community model) */}
            {imagePromptOpen && (
              <ImagePanel
                prompt={imagePrompt}
                onPromptChange={setImagePrompt}
                error={imageError}
                isGenerating={isGeneratingImage}
                disabled={isGenerating}
                onGenerate={() => void handleGenerateImage()}
                onClose={() => {
                  setImagePromptOpen(false);
                  setImageError(null);
                }}
              />
            )}

            {/* Row 1 — controls. Always visible: nothing hides while
                typing or while a reply streams (controls just disable
                while generating). Wraps to two lines on narrow screens
                instead of scrolling — an overflow container here would
                clip the assistant-picker menu that opens upward.
                Relative so the picker menu anchors to this row's left
                edge and stays inside the viewport (anchored to the
                picker button it would run off the left edge on a phone). */}
            <div className="relative mb-1.5 flex flex-wrap items-center gap-1.5 px-1">
              <ModeControl
                selectedMode={selectedMode}
                onModeSelect={handleModeSelect}
                disabled={controlsDisabled}
              />

              <ThinkingControl
                thinking={thinking}
                onThinkingSelect={handleThinkingSelect}
                disabled={controlsDisabled}
              />

              <AssistantPicker
                value={assistantSelectValue}
                savedAssistants={savedAssistants}
                signedIn={Boolean(user)}
                disabled={controlsDisabled}
                onSelect={handleAssistantSelect}
              />

              <Button variant="ghost" size="sm"
                type="button"
                role="switch"
                aria-checked={webEnabled}
                disabled={controlsDisabled}
                onClick={() => setWebEnabled((current) => !current)}
                title="Search the web — ground answers in live results."
                className={`shrink-0 gap-1.5 rounded-full border px-3 text-micro ${webEnabled
                      ? "border-gold bg-gold text-black hover:bg-gold-hover hover:text-black"
                      : "border-line-soft bg-fill-soft text-zinc-400 hover:bg-fill hover:text-zinc-200"
                  }`}
              >
                <Globe className="h-4 w-4" aria-hidden="true" />
                Web
              </Button>

              <Button variant="ghost" size="sm"
                type="button"
                role="switch"
                aria-checked={researchEnabled}
                aria-busy={researchPending || undefined}
                disabled={controlsDisabled || researchPending}
                onClick={() => void handleResearchToggle()}
                title={
                  researchUsedToday
                    ? "Research used today — returns tomorrow"
                    : `Deep research — cited report, ${RESEARCH_DAILY_LIMIT}/day. Turns attachments off.`
                }
                className={`shrink-0 gap-1.5 rounded-full border px-3 text-micro ${researchEnabled
                      ? "border-gold bg-gold text-black hover:bg-gold-hover hover:text-black"
                      : "border-line-soft bg-fill-soft text-zinc-400 hover:bg-fill hover:text-zinc-200"
                  }`}
              >
                {researchPending ? (
                  <LoaderCircle className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />
                ) : (
                  <Search className="h-4 w-4" aria-hidden="true" />
                )}
                {researchPending ? "Checking…" : "Research"}
              </Button>

              <Button variant="secondary" size="icon-sm"
                type="button"
                onClick={handleOpenGuide}
                title="Model guide — which model answers, and what is locked"
                aria-label="Open model guide"
                className="tap-target shrink-0 rounded-full"
              >
                <BookOpen className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>

            {/* P5 #9: today's research run is spent — visible before
                the user types a question, not after a 429. */}
            {researchUsedToday && (
              <p className="px-1 pb-1 text-micro text-zinc-400">
                Research used today — returns tomorrow
              </p>
            )}
            {webEnabled && researchEnabled && !researchUsedToday && (
              <p className="px-1 pb-1 text-micro text-zinc-400">
                Both on: Research runs a deep cited report for your next
                message; Web adds live results to normal replies.
              </p>
            )}
            {researchEnabled && !webEnabled && !researchUsedToday && (
              <p className="px-1 pb-1 text-micro text-zinc-400">
                Research on: your next message gets a deep cited report
                ({RESEARCH_DAILY_LIMIT}/day). Attachments are off while it is on.
              </p>
            )}

            {/* Row 2 — input */}
            <div className="flex w-full items-end gap-2 sm:gap-2.5">
              {/* Attachment button */}
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp,application/pdf"
                className="hidden"
                aria-hidden="true"
                tabIndex={-1}
                onChange={handleFilesSelected}
              />
              <Button variant="ghost" size="icon-lg"
                type="button"
                disabled={
                  isSubmitting ||
                  isGenerating ||
                  isPreparingFiles ||
                  researchEnabled ||
                  attachments.length >= MAX_ATTACHMENTS
                }
                onClick={() => fileInputRef.current?.click()}
                className="tap-target mb-0.5 shrink-0 text-zinc-400 hover:bg-fill-strong hover:text-zinc-200"
                aria-label="Attach image or PDF"
                title="Attach image or PDF (max 3, images downscaled to 768px, PDFs up to 3 MB)"
              >
                <Paperclip
                  className="h-5 w-5"
                  strokeWidth={1.8}
                  aria-hidden="true"
                />
              </Button>

              {/* Templates button */}
              <div ref={templateRef} className="relative mb-0.5 shrink-0">
                <Button variant="ghost" size="icon-lg"
                  type="button"
                  disabled={isSubmitting || isGenerating}
                  onClick={() =>
                    setTemplateOpen((open) => !open)
                  }
                  className="tap-target mb-0.5 shrink-0 text-zinc-400 hover:bg-fill-strong hover:text-zinc-200"
                  aria-label="Browse prompt templates"
                  aria-expanded={templateOpen}
                  title="Prompt templates — start from a ready prompt"
                >
                  <LayoutTemplate
                    className="h-5 w-5"
                    strokeWidth={1.8}
                    aria-hidden="true"
                  />
                </Button>

                {/* Template picker */}
                {templateOpen && (
                  <TemplatePicker
                    query={templateQuery}
                    onQueryChange={setTemplateQuery}
                    category={templateCategory}
                    onCategoryChange={setTemplateCategory}
                    visibleTemplates={visibleTemplates}
                    onApply={applyTemplate}
                    userTemplates={visibleUserTemplates}
                    onDeleteUserTemplate={
                      onDeleteUserTemplate
                        ? (pickerId) =>
                            onDeleteUserTemplate(
                              pickerId.replace(/^user:/, "")
                            )
                        : undefined
                    }
                  />
                )}
              </div>

              {/* Image generation button */}
              {onGenerateImage && (
                <Button variant="ghost" size="icon-lg"
                  type="button"
                  disabled={isSubmitting || isGenerating || isGeneratingImage}
                  onClick={() =>
                    setImagePromptOpen((open) => !open)
                  }
                  className="tap-target mb-0.5 shrink-0 text-zinc-400 hover:bg-fill-strong hover:text-zinc-200"
                  aria-label="Generate an image"
                  aria-expanded={imagePromptOpen}
                  title="Generate an image (free community model)"
                >
                  <ImagePlus
                    className="h-5 w-5"
                    strokeWidth={1.8}
                    aria-hidden="true"
                  />
                </Button>
              )}

              {/* Message textarea */}
              <textarea
                id="chat-message"
                name="message"
                ref={textareaRef}
                value={value}
                onChange={(event) => {
                  const nextValue = event.target.value;
                  setValue(nextValue);
                  // UX item 2: typing dismisses the mic error.
                  setDictationError(null);

                  if (nextValue.trim()) {
                    setTemplateOpen(false);
                  }
                }}
                onKeyDown={handleKeyDown}
                rows={1}
                disabled={isSubmitting}
                placeholder={
                  isGenerating
                    ? "Press Enter to stop..."
                    : researchEnabled
                      ? "Ask a research question…"
                      : "Message ANVIX AI..."
                }
                aria-label="Message ANVIX AI"
                className="
                  min-h-[36px] max-h-[120px] min-w-0 flex-1
                  resize-none overflow-y-auto bg-transparent
                  px-0.5 py-1.5 text-base leading-6
                  text-zinc-100 outline-none
                  placeholder:text-zinc-400
                  disabled:cursor-not-allowed disabled:opacity-50
                "
              />

              {/* Dictation (F1): THE composer mic — browser speech
                  recognition into the composer. No token, no model,
                  no session (unlike the Gemini Live voice button,
                  which lives on the empty state only: Live cannot
                  connect for this API key, and its compact error was
                  truncated unreadably). Where SpeechRecognition is
                  unsupported the button still renders and says so
                  on tap instead of vanishing. */}
              <div className="mb-0.5 shrink-0">
                <DictationButton
                  disabled={isSubmitting || isGenerating}
                  onFinalTranscript={(chunk) =>
                    setValue((prev) => appendDictation(prev, chunk))
                  }
                  onInterim={setDictationInterim}
                  onError={setDictationError}
                />
              </div>

              {/* Stop / Send */}
              <Button size="icon-lg"
                type={isGenerating ? "button" : "submit"}
                onClick={
                  isGenerating ? handleStop : undefined
                }
                disabled={
                  isGenerating ? false : !canSend
                }
                aria-label={
                  isGenerating
                    ? "Stop response"
                    : isSubmitting
                      ? "Sending message"
                      : "Send message"
                }
                title={
                  isGenerating
                    ? "Stop response"
                    : isSubmitting
                      ? "Sending..."
                      : "Send message"
                }
                className={`tap-target mb-0.5 shrink-0 rounded-full ${
                    isGenerating
                      ? "bg-zinc-200 text-black hover:bg-white active:scale-95"
                      : canSend
                        ? "bg-gold text-black hover:bg-gold-hover active:scale-95"
                        : "bg-fill-strong text-zinc-400 hover:bg-fill-strong"
                  }`}
              >
                {isGenerating ? (
                  <Square
                    className="h-4 w-4"
                    fill="currentColor"
                    strokeWidth={1.8}
                    aria-hidden="true"
                  />
                ) : isSubmitting ? (
                  <LoaderCircle
                    className="h-4 w-4 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <ArrowUp
                    className="h-4 w-4"
                    strokeWidth={1.8}
                    aria-hidden="true"
                  />
                )}
              </Button>
            </div>
          </div>
        </form>
      </div>

      {/* Model Guide popup */}
      {guideOpen && (
        <ModelGuide onClose={handleCloseGuide} />
      )}
    </>
  );
}

export default memo(ChatInput);
