import { enforceRateLimit, rateLimit } from "@/lib/rate-limit";
import { resolveCallerApiKey } from "@/lib/byok/key-resolution";
import { isOverDailyAllowance, recordUsage } from "@/lib/usage/meter";
import {
  checkDailyAllowance,
  enforceDailyAllowance,
} from "../_lib/daily-allowance";
import { flushChatUsageWriteThrough } from "@/lib/usage/server-flush";
import { NextResponse } from "next/server";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { classifyGeminiFailure } from "@/lib/gemini/fallback";
import {
  parseChatMode,
  parseThinkingChoice,
  resolveChatMode,
  resolveLegacyChatModel,
  defaultThinkingForMode,
  thinkingLevelForModel,
  type ChatModeId,
  type ThinkingChoice,
} from "@/lib/chat-modes";
import { splitChunkParts } from "@/lib/gemini/chat-stream";
import {
  extractGroundingSources,
  groundingTools,
  isGroundingCoolingDown,
  mergeGroundingSources,
  recordGroundingQuotaFailure,
  shouldDegradeGrounding,
  type GroundingSource,
} from "@/lib/gemini/grounding";
import {
  attachmentsToInlineDataParts,
  validateAttachments,
  type ChatAttachmentInput,
} from "@/lib/chat-attachments";
import { encodeChatEvent } from "@/lib/chat-events";
import { retrieveRagContext } from "@/lib/rag/retrieve.ts";
import { requireAuthedServerContext } from "@/lib/supabase/server-auth";
import {
  buildSystemPrompt,
  MAX_ASSISTANT_INSTRUCTIONS_CHARS,
  parseAssistantMode,
} from "@/lib/assistants";
import {
  selectRelevantMemories,
  type MemoryRecord,
} from "@/lib/memory";
import { deepReasoningInstructionForMode } from "@/lib/chat/deep-reasoning";
import {
  buildGeminiContents,
  parseChatHistory,
} from "@/lib/chat/conversation-history";
import {
  buildComputeLoopStep,
  buildDeterministicTrapStep,
  buildLoopContext,
  buildTrapLoopStep,
  composeDeterministicTrapAnswer,
  validateDeterministicResult,
  type DeterministicTrapStep,
  type LoopStep,
} from "@/lib/chat/agentic-loop";
import { runAgenticLoop } from "@/lib/chat/agentic-loop-runner";
import { extractFinalNumberText } from "@/lib/chat/reasoning-eval";
import {
  buildVerifyPrompt,
  classifyReasoningQuestion,
  firstDisagreeingVerifyIndex,
  isDeepQuotaHealthy,
  isDeepQuotaLatched,
  isGroqDisabledForEval,
  isQuotaUnhealthyForced,
  isR6BufferedDeepDisabled,
  majorityVoteFinalNumber,
  numbersAgree,
  recordDeep429,
  REASONING_CHECK_NARRATION,
  shouldProbeDeepQuota,
  verifyModelPair,
} from "@/lib/chat/reasoning-quality";
import {
  CHAT_MODEL_ID,
  thinkingConfig,
} from "@/lib/gemini/model-config";
import {
  codeExecutionTool,
  extractCodeExecution,
} from "@/lib/gemini/code-execution";
import {
  GROQ_DEEP_MODEL_CHAIN,
  GROQ_FIRST_TOKEN_DEADLINE_MS,
  groqReasoningEffortForThinking,
  isGroqConfigured,
  shouldTryGroqDeep,
  type GroqDeepModelId,
} from "@/lib/groq/config";
import { streamGroqChatCompletion } from "@/lib/groq/client";
import { getGitHubTokenFromRequest } from "@/lib/github/server";
import {
  buildMcpCataloguePrompt,
  getMcpServer,
  looksLikeGitHubQuestion,
} from "@/lib/mcp/registry";
import {
  recordMcpToolCall,
  resolveMcpAccess,
  type ResolvedMcpAccess,
} from "@/lib/mcp/connections";
import { callRemoteMcpTool } from "@/lib/mcp/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Prompt cap (Dec 9 P1, audit High 16): history/attachments were
 *  capped, the prompt itself was not — a signed-in quota burn on
 *  the shared key. Aligned with agent/build routes (20,000). */
export const MAX_CHAT_PROMPT_CHARS = 20_000;

/**
 * Artifact format instruction (report §20). Short and conditional:
 * the model only emits an artifact block when the user asked for
 * something interactive (widget, chart, calculator, mini-app, game,
 * visual demo). Plain code the user asked to see as code stays a
 * normal fenced block — artifact blocks are extracted out of the
 * reply text by the client, so emitting one unbidden would hide
 * code the user wanted to read.
 */
export const ARTIFACT_SYSTEM_INSTRUCTION =
  "When the user asks for something interactive (a widget, chart, " +
  "calculator, mini-app, game, or visual demo), you MAY return it as " +
  "one fenced block marked ```artifact:html with an optional " +
  'title="..." attribute, containing a single complete self-contained ' +
  "HTML document with inline CSS/JS only and no external URLs. Keep " +
  "the surrounding reply short. Do not use artifact blocks for plain " +
  "code, and never emit more than 3 artifact blocks in one reply.";

// First-token deadline: if the primary has not emitted anything
// within 5 s, the fallback starts in parallel and the first to emit
// wins. Only a SLOW primary ever races — a 429 fails fast and takes
// the serial fallback path instead, so two concurrent calls never
// share one exhausted quota. (R3: 8 s → 5 s. The measured 10–15 s
// Fast first token already exceeds the old deadline, so the delay
// is pre-stream work or the fallback leg itself — cutting the
// deadline alone cannot fix it; see the R3 code-read note.)
const FIRST_TOKEN_DEADLINE_MS = 5_000;
// Model-health short-circuit window: a model that 429'd within the
// last 60 s is skipped in favour of the fallback-first order.
const MODEL_429_COOLDOWN_MS = 60_000;

const FALLBACK_WORTHY_STATUSES = new Set([429, 500, 502, 503, 504]);

// Per-instance last-429 timestamps (same limitation as the rate
// limiter's maps: warm instances benefit, cold starts pay one check).
const last429AtByModel = new Map<string, number>();

// R7 quota latch: per-model 429 history (capped, see
// recordDeep429) + the count of requests served while latched.
// The latch arms on 2× 429s in 10 min and holds until the next
// 08:00 UTC reset; every Nth latched request probes the primary
// (the attempt itself tests recovery — a success clears the
// history in handleResult, a 429 re-arms it).
const deepQuota429HistoryByModel = new Map<string, number[]>();
let deepQuotaRequestsWhileLatched = 0;

function isAbortError(error: unknown) {
  return (
    error instanceof Error &&
    (error.name === "AbortError" || error.name === "CanceledError")
  );
}

type ChatRequestBody = {
  prompt?: unknown;
  /** Legacy raw model id (pre-Wave 2 clients). */
  model?: unknown;
  mode?: unknown;
  thinking?: unknown;
  /** Web grounding on/off. Defaults to true when absent. */
  web?: unknown;
  /** Opt in to the NDJSON event protocol; default streams plain text. */
  events?: unknown;
  /** BYOK: use the caller's own stored Gemini key instead of shared. */
  useOwnKey?: unknown;
  attachments?: unknown;
  /** Id of a saved assistant (owned by the caller, or public). */
  assistantId?: unknown;
  /**
   * Id of the Space this chat is in (Wave 2). A hint only: the route
   * verifies the Space is the caller's before retrieving any
   * documents from it, and ignores a foreign id entirely.
   */
  spaceId?: unknown;
  /**
   * Inline assistant (starters, or a not-yet-saved draft).
   * A saved assistant loaded by `assistantId` always wins over this.
   */
  assistant?: unknown;
  /**
   * Prior turns of this conversation ({ role, content }[]), sent by
   * the client so the model sees more than the latest prompt.
   * Validated and capped by parseChatHistory — a missing or
   * malformed history just means no context this turn.
   */
  history?: unknown;
};

/** Best-effort helper: a failed context query yields null, never a 500. */
async function quietly<T>(
  promise: PromiseLike<T>
): Promise<T | null> {
  try {
    return await promise;
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  const requestStartedAt = Date.now();
  const limited = await enforceRateLimit(request, "chat", 30, 60_000);
  if (limited) return limited;

  // Fail-closed auth wall: no valid session, no chat. The verified
  // context is resolved ONCE here — key resolution below reuses its
  // verdict instead of paying a second getUser round-trip for the
  // same token.
  const authed = await requireAuthedServerContext(request);
  if (authed instanceof Response) return authed;

  let body: ChatRequestBody;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON body." },
      { status: 400 }
    );
  }

  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";

  // Conversation history: the current chat's prior turns, so the
  // model remembers what was just said instead of seeing one prompt
  // per request. Fail-open ([]) when absent or malformed.
  const history = parseChatHistory(body.history);

  if (!prompt) {
    return NextResponse.json(
      { error: "Prompt is required." },
      { status: 400 }
    );
  }
  if (prompt.length > MAX_CHAT_PROMPT_CHARS) {
    return NextResponse.json(
      {
        error: `Prompt must be at most ${MAX_CHAT_PROMPT_CHARS} characters.`,
      },
      { status: 400 }
    );
  }

  // Resolve mode + thinking. A legacy `model` id translates to its
  // equivalent mode + thinking; a `mode` field wins over `model`.
  let modeId: ChatModeId | undefined;
  let thinking: ThinkingChoice | undefined;

  if (typeof body.mode === "string") {
    modeId = parseChatMode(body.mode);
  }

  const parsedThinking = parseThinkingChoice(body.thinking);
  if (parsedThinking) thinking = parsedThinking;

  if (modeId === undefined && typeof body.model === "string") {
    const legacy = resolveLegacyChatModel(body.model);
    if (!legacy) {
      return NextResponse.json(
        { error: "This model is not available." },
        { status: 400 }
      );
    }
    modeId = legacy.modeId;
    thinking = thinking ?? legacy.thinking;
  }

  // Mode + thinking are finalised after the assistant loads below
  // (an assistant's preferred mode wins over the mode picker).

  const webEnabled = body.web !== false;
  const eventsEnabled = body.events === true;

  const validatedAttachments = validateAttachments(body.attachments);
  if (!validatedAttachments.ok) {
    return NextResponse.json(
      { error: validatedAttachments.error },
      { status: 400 }
    );
  }
  const attachments: ChatAttachmentInput[] = validatedAttachments.attachments;

  // BYOK: the caller's own key when they asked for it and one is stored,
  // else the shared server key. The client only ever sends the boolean
  // flag — the key itself never leaves this route.
  const resolvedKey = await resolveCallerApiKey(request, {
    useOwnKey: body.useOwnKey === true,
    sharedKey: process.env.GEMINI_API_KEY,
    verifiedUserId: authed.userId,
  });

  // --- Custom assistants + custom instructions + memory v2 ----------
  // Context for the system prompt: the user's global custom
  // instructions (v1 base layer), the selected assistant's
  // instructions (+ its preferred mode, which wins over the mode
  // picker), and memories relevant to this prompt (recency + keyword
  // match — no pgvector store exists in this base, see lib/memory.ts).
  // Every query tolerates the tables/column being absent (SQL not
  // applied yet): a failure just means that layer is empty for this
  // turn, never a failed chat.
  let assistantInstructions = "";
  let assistantName = "";
  let assistantMode = parseAssistantMode(null);
  let customInstructions = "";
  let memoryFacts: string[] = [];

  {
    const assistantId =
      typeof body.assistantId === "string" ? body.assistantId.trim() : "";

    const [assistantRow, profileRow, memoryRows] = await Promise.all([
      assistantId
        ? quietly(
            authed.client
              .from("assistants")
              .select("name, instructions, mode, owner_id, is_public")
              .eq("id", assistantId)
              .maybeSingle()
          )
        : Promise.resolve(null),
      quietly(
        authed.client
          .from("profiles")
          .select("custom_instructions")
          .eq("id", authed.userId)
          .maybeSingle()
      ),
      quietly(
        authed.client
          .from("memories")
          .select("id, fact, source_chat_id, confidence, created_at")
          .eq("user_id", authed.userId)
          .order("created_at", { ascending: false })
          .limit(100)
      ),
    ]);

    const assistantData = assistantRow?.data as {
      name?: unknown;
      instructions?: unknown;
      mode?: unknown;
      owner_id?: unknown;
      is_public?: unknown;
    } | null;
    // A saved assistant loads only for its owner or when public —
    // a private assistant id guessed by someone else stays hidden.
    if (
      assistantData &&
      (assistantData.owner_id === authed.userId ||
        assistantData.is_public === true)
    ) {
      assistantInstructions =
        typeof assistantData.instructions === "string"
          ? assistantData.instructions
          : "";
      assistantName =
        typeof assistantData.name === "string" ? assistantData.name : "";
      assistantMode = parseAssistantMode(assistantData.mode);
    }

    const profileData = profileRow?.data as {
      custom_instructions?: unknown;
    } | null;
    customInstructions =
      typeof profileData?.custom_instructions === "string"
        ? profileData.custom_instructions
        : "";

    const rows = ((memoryRows?.data ?? []) as unknown as {
      id: string;
      fact: string;
      source_chat_id: string | null;
      confidence: number;
      created_at: string;
    }[]).map((row) => ({
      id: row.id,
      fact: row.fact,
      sourceChatId: row.source_chat_id,
      confidence: Number(row.confidence ?? 0.5),
      createdAt: row.created_at,
    })) as MemoryRecord[];
    if (rows.length > 0) {
      memoryFacts = selectRelevantMemories(rows, prompt, 5).map(
        (memory) => memory.fact
      );
    }
  }

  // Starter path: inline assistant instructions sent by the
  // client (capped — an unbounded system prompt is a quota hole).
  // A DB-loaded assistant above always wins over this.
  if (!assistantInstructions) {
    const inline =
      typeof body.assistant === "object" && body.assistant !== null
        ? (body.assistant as Record<string, unknown>)
        : null;
    if (inline) {
      const text =
        typeof inline.instructions === "string" ? inline.instructions : "";
      assistantInstructions = text.slice(
        0,
        MAX_ASSISTANT_INSTRUCTIONS_CHARS
      );
      assistantName =
        typeof inline.name === "string" ? inline.name.slice(0, 80) : "";
      assistantMode = parseAssistantMode(inline.mode);
    }
  }

  // An assistant's preferred mode wins over the mode picker; otherwise
  // the picker's (or legacy model's) mode stands.
  const effectiveModeId = assistantMode ?? modeId ?? "smart";
  const effectiveThinking =
    thinking ?? defaultThinkingForMode(effectiveModeId);
  const effectiveResolved = resolveChatMode(
    effectiveModeId,
    effectiveThinking
  );
  const resolved = effectiveResolved;

  const systemPrompt = buildSystemPrompt({
    customInstructions,
    assistantInstructions,
    assistantName,
    memories: memoryFacts,
  });

  if (!resolvedKey.key) {
    return NextResponse.json(
      { error: "Gemini API key is not configured." },
      { status: 500 }
    );
  }

  // Daily free allowance (audit U1): shared-key callers are
  // enforced against today's chat allowance before the attempt is
  // recorded; own-key (BYOK) callers are exempt. Fail-open on a
  // usage-read error (see _lib/daily-allowance).
  if (resolvedKey.source !== "byok") {
    const overAllowance = await enforceDailyAllowance(
      authed.client,
      authed.userId,
      "chat"
    );
    if (overAllowance) return overAllowance;
  }

  // Quota meter: count this request (hourly-aggregated, never per-request
  // rows) and flush it to `usage_events` immediately (write-through).
  // The old throttled bulk flush left the count ~1 message behind:
  // staging is per-instance, so a usage read after the send — served
  // by a different instance whose staging is empty — saw only the
  // durable rows until the 1-minute flush. The write-through RPC
  // lands while the model streams, so the count is current on the
  // next read. Fire-and-forget: it never blocks the stream and a
  // failed write leaves the count staged for the bulk flush.
  // The caller is always a signed-in user past the gate above —
  // never an IP.
  const callerIdentity = `user:${authed.userId}`;
  recordUsage("chat", callerIdentity);
  flushChatUsageWriteThrough(request, callerIdentity, "chat");

  // MCP Phase 1 (GitHub read-only tools, Deep mode only): resolve
  // the connection once, before the stream. Catalogue is wired into
  // the agentic loop ONLY when the user has GitHub connected AND
  // enabled; token order is stored PAT first, else the existing
  // GitHub OAuth cookie token (read server-side, never logged).
  // Fast/Smart never see tools. A resolution failure (missing
  // migration, DB down) means no tools — never a chat error.
  let mcpAccess: ResolvedMcpAccess | null = null;
  // Daily connected-tool allowance (audit U1, mcp 50/day): read
  // once here, then counted locally per tool call below so a
  // single Deep answer cannot run past the cap mid-loop.
  let mcpDailyUsed = 0;
  let mcpDailyExhausted = false;
  if (effectiveModeId === "deep" && attachments.length === 0) {
    try {
      const resolvedAccess = await resolveMcpAccess(
        authed.client,
        authed.userId,
        "github",
        getGitHubTokenFromRequest(request, authed.userId)
      );
      if (resolvedAccess.enabled && resolvedAccess.token) {
        const mcpAllowance = await checkDailyAllowance(
          authed.client,
          authed.userId,
          "mcp"
        );
        mcpDailyUsed = mcpAllowance.used;
        if (mcpAllowance.over) {
          mcpDailyExhausted = true;
        } else {
          mcpAccess = resolvedAccess;
        }
      }
    } catch {
      mcpAccess = null;
    }
  }

  const client = new GoogleGenerativeAI(resolvedKey.key);
  const tools = groundingTools(webEnabled);

  // RAG (Wave 2): retrieve the user's document excerpts for this
  // prompt BEFORE the stream starts, so they ride in the system
  // instruction of every model attempt. Retrieval never fails the
  // chat — null means "no documents in scope" and the answer is
  // plain model knowledge. The Space id comes from the client as a
  // hint; retrieveRagContext verifies ownership server-side.
  const ragContext = await retrieveRagContext(authed.client, {
    // Owner filter (audit R1): retrieval fails closed without it.
    userId: authed.userId,
    spaceId:
      typeof body.spaceId === "string" ? body.spaceId : null,
    query: prompt,
    apiKey: resolvedKey.key,
  });
  const ragSources = ragContext?.sources ?? [];

  // Spaces (Wave 2): the active Space's shared instructions, if
  // any, ride in the system instruction after the user's own
  // instructions — the Space owner wrote them as standing context
  // for every chat in it. The id is a client hint; the read is
  // scoped to the caller's own rows, so a foreign id returns
  // nothing instead of leaking another user's instructions. A
  // failure here never fails the chat (instructions are optional).
  let spaceInstructions = "";
  if (typeof body.spaceId === "string" && body.spaceId) {
    try {
      const { data: space } = await authed.client
        .from("spaces")
        .select("instructions")
        .eq("user_id", authed.userId)
        .eq("id", body.spaceId)
        .maybeSingle();
      const instructions = (space as { instructions?: unknown } | null)
        ?.instructions;
      if (typeof instructions === "string" && instructions.trim()) {
        spaceInstructions = instructions.trim();
      }
    } catch {
      // Non-fatal: the chat continues without Space instructions.
    }
  }

  // De-dupe: a mode whose primary and fallback are the same model
  // has no fallback to race or fall back to.
  const chain =
    resolved.modelId === resolved.fallbackModelId
      ? [resolved.modelId]
      : [resolved.modelId, resolved.fallbackModelId];
  // Model-health short-circuit: a recently-429'd primary is skipped
  // in favour of the fallback-first order.
  const orderedChain =
    chain.length === 2 &&
    (last429AtByModel.get(chain[0]) ?? 0) >
      Date.now() - MODEL_429_COOLDOWN_MS
      ? [chain[1], chain[0]]
      : chain;

  let cancelled = false;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const encoder = new TextEncoder();
      let emittedAnything = false;
      // Answer text only (thinking excluded): the grounding-degrade
      // and fallback gates key off visible answer output. Thinking
      // can be retracted (thinking-clear) when its attempt fails,
      // so it must never block a retry — see emitThinkingClear.
      let emittedText = false;
      let lastError: unknown = null;
      // True once this stream degraded to an ungrounded answer (a
      // grounded attempt failed and retried without tools, or the
      // grounding-quota cooldown made an attempt start tool-less).
      // emitFinalError reads it so an all-models failure after a
      // degrade can say grounding/quota, not just the generic line.
      let groundingDegraded = false;
      // Grounding sources gathered by the agentic loop (Deep only);
      // merged into the final `sources` event so the "Grounded" badge
      // renders for loop research too. Empty unless the loop ran.
      let loopSources: GroundingSource[] = [];
      // Evidence actually in the prompt (audit H2): a loop brief,
      // loop search sources, or RAG context. The grounding-degraded
      // note ("answered from model knowledge") is evidence-based —
      // it must never fire when tool/RAG findings informed the
      // answer, whichever leg served it.
      let loopBriefPresent = false;
      const hasEvidence = (): boolean =>
        loopBriefPresent ||
        loopSources.length > 0 ||
        ragSources.length > 0 ||
        Boolean(ragContext?.contextText?.trim());
      const elapsedMs = (): number => Date.now() - requestStartedAt;

      // Immediate pre-answer status (R2): the first event on the
      // wire, enqueued before any phase work, so the client can show
      // "Thinking…" within ~1 s instead of silence while the trap
      // candidate / verify / loop legs run buffered. Events-only —
      // plain-text clients never see it. Does NOT set
      // emittedAnything: it is pre-answer status, not model output
      // (same rule as emitLoopThinking).
      const emitStatus = (text: string) => {
        if (!text || !eventsEnabled) return;
        try {
          controller.enqueue(
            encoder.encode(encodeChatEvent({ t: "status", text }))
          );
        } catch {
          // Client may have disconnected.
        }
      };
      emitStatus("Thinking…");

      const emitText = (text: string) => {
        if (!text) return;
        emittedAnything = true;
        emittedText = true;
        controller.enqueue(
          encoder.encode(
            eventsEnabled
              ? encodeChatEvent({ t: "text", text })
              : text
          )
        );
      };

      const emitThinking = (text: string) => {
        if (!text) return;
        emittedAnything = true;
        if (eventsEnabled) {
          controller.enqueue(
            encoder.encode(encodeChatEvent({ t: "thinking", text }))
          );
        }
        // Plain-text mode never receives thought parts: thinking is
        // only requested when the client will display it.
      };

      // Retract thinking shown so far: a model attempt emitted
      // reasoning, then failed before any answer text, so the next
      // attempt must start with a clean Thinking block instead of
      // showing reasoning for an answer that never came. `text` is
      // never retracted, so a partial answer still counts as output
      // for the fallback/degrade gates — `emittedAnything` resets
      // only when no answer text was ever emitted.
      const emitThinkingClear = () => {
        if (!eventsEnabled) return;
        try {
          controller.enqueue(
            encoder.encode(encodeChatEvent({ t: "thinking-clear" }))
          );
        } catch {
          // Client may have disconnected.
        }
        if (!emittedText) emittedAnything = false;
      };

      // Tell the client this answer is ungrounded: a grounded
      // attempt failed and retried without tools, or the
      // grounding-quota cooldown is active so the attempt starts
      // tool-less. Emitted at most once per stream — the client flag
      // is idempotent, but a second event would be noise in the
      // NDJSON log. The flag is set even for plain-text clients (no
      // event to send) so emitFinalError can still word the failure
      // honestly.
      const emitGroundingDegraded = () => {
        if (hasEvidence()) return;
        const first = !groundingDegraded;
        groundingDegraded = true;
        if (!first) return;
        // Plain-text clients get no event: put the disclosure in
        // the text stream itself, ahead of the answer — same
        // bracketed-note style as the plain-text error lines, so a
        // degraded answer is never silently ungrounded there
        // either. Events clients get the `grounding-degraded`
        // event below instead.
        if (!eventsEnabled) {
          try {
            controller.enqueue(
              encoder.encode(
                "[Note: web grounding was unavailable — this answer is from model knowledge, not live web results.]\n\n"
              )
            );
          } catch {
            // Client may have disconnected.
          }
          return;
        }
        try {
          controller.enqueue(
            encoder.encode(encodeChatEvent({ t: "grounding-degraded" }))
          );
        } catch {
          // Client may have disconnected.
        }
      };

      // Loop narration (plan / step / verify) for the Thinking block.
      // Unlike emitThinking this does NOT set emittedAnything: loop
      // narration is pre-answer planning, not model output, and the
      // plain chain's fallback/degrade logic keys off
      // emittedAnything — a loop that narrated and then fell back
      // must still get its normal fallback instead of an
      // "interrupted" error.
      const emitLoopThinking = (text: string) => {
        if (!text || !eventsEnabled) return;
        // Narration lines are whole lines, but the client appends
        // thinking chunks verbatim (model thinking is a token
        // stream) — without a separator the plan and step lines
        // glue together ("…with PythonStep 1/1: …", live
        // 2026-12-16). Terminate each narration line.
        const line = /\s$/.test(text) ? text : `${text}\n`;
        try {
          controller.enqueue(
            encoder.encode(encodeChatEvent({ t: "thinking", text: line }))
          );
        } catch {
          // Client may have disconnected.
        }
      };

      // Connected-tool (MCP) step rows. Like loop narration this
      // does NOT set emittedAnything: a tool that ran and then fell
      // back must not block the plain chain's normal fallback. The
      // rows are the disclosure that tools ran — emitted only for a
      // tool call that actually happened.
      const emitToolStep = (event: {
        id: string;
        label: string;
        state: "running" | "done" | "error";
      }) => {
        if (!eventsEnabled) return;
        try {
          controller.enqueue(
            encoder.encode(encodeChatEvent({ t: "tool-step", ...event }))
          );
        } catch {
          // Client may have disconnected.
        }
      };

      // Sources gathered before the answering leg (loop search +
      // RAG) must reach the UI on EVERY finish path (audit H2) —
      // Groq finishes used to drop them.
      const emitGatheredSources = () => {
        if (!eventsEnabled) return;
        const allSources = mergeGroundingSources(loopSources, ragSources);
        if (allSources.length === 0) return;
        try {
          controller.enqueue(
            encoder.encode(
              encodeChatEvent({ t: "sources", sources: allSources })
            )
          );
        } catch {
          // Client may have disconnected.
        }
      };

      // Disclosures (audit L6): an assistant's preferred mode
      // overriding the picker, and an explicit GitHub-tools request
      // that cannot run here, are said out loud in the Thinking
      // block instead of silently changing behaviour.
      if (assistantMode && modeId && assistantMode !== modeId) {
        emitLoopThinking(
          `This assistant prefers ${assistantMode[0].toUpperCase()}${assistantMode.slice(1)} mode, so this answer uses that instead of ${modeId[0].toUpperCase()}${modeId.slice(1)}.`
        );
      }
      const explicitGitHubToolsRequest =
        /\bgithub tools?\b/i.test(prompt) ||
        /\b(use|using|check|read)\b[^.?!]{0,40}\b(github|repo|repository|readme)\b/i.test(
          prompt
        );
      if (mcpDailyExhausted) {
        emitLoopThinking(
          "You've used today's free allowance of 50 connected-tool calls, so GitHub tools are off for the rest of today (resets at midnight UTC) — answering without them."
        );
      } else if (explicitGitHubToolsRequest && !mcpAccess) {
        emitLoopThinking(
          effectiveModeId !== "deep"
            ? "GitHub tools only run in Deep mode — answering without them."
            : attachments.length > 0
              ? "GitHub tools do not run with attachments — answering without them."
              : "GitHub tools are not connected or are turned off — answering without them."
        );
      }

      const emitInterrupted = () => {
        try {
          if (eventsEnabled) {
            controller.enqueue(
              encoder.encode(
                encodeChatEvent({
                  t: "error",
                  message:
                    "The response was interrupted. Please try again.",
                })
              )
            );
          } else {
            controller.enqueue(
              encoder.encode(
                "\n\n[An error occurred while generating the response.]"
              )
            );
          }
          controller.close();
        } catch {
          // Client may have disconnected.
        }
      };

        // System prompt: the artifact fence format first, then the
        // Deep-mode reasoning instruction (Deep only — Fast/Smart get
        // "" here, so their prompts are byte-identical to before),
        // then the user's custom instructions + selected assistant +
        // relevant memories (empty = no override, the model behaves
        // exactly as before). `let`, not `const`: a successful
        // agentic loop appends its verified brief below, before the
        // final answer call.
        let systemInstruction = [
          ARTIFACT_SYSTEM_INSTRUCTION,
          deepReasoningInstructionForMode(resolved.mode.id),
          systemPrompt,
          // Spaces (Wave 2): shared instructions for this Space.
          spaceInstructions
            ? `Instructions for this Space (follow them for every answer in this chat):\n${spaceInstructions}`
            : "",
          // RAG (Wave 2): the retrieved document excerpts, if any.
          ragContext?.contextText ?? "",
        ]
          .filter(Boolean)
          .join("\n\n");

      const emitFinalError = () => {
        console.error("Gemini chat failed on all models:", lastError);
        try {
          if (eventsEnabled) {
            controller.enqueue(
              encoder.encode(
                encodeChatEvent({
                  t: "error",
                  message: groundingDegraded
                    ? "Failed to generate response — web grounding was unavailable (quota or service error). Please try again."
                    : "Failed to generate response. Please try again.",
                })
              )
            );
          } else {
            controller.enqueue(
              encoder.encode(
                groundingDegraded
                  ? "[An error occurred while generating the response — web grounding was unavailable.]"
                  : "[An error occurred while generating the response.]"
              )
            );
          }
          controller.close();
        } catch {
          // Client may have disconnected.
        }
      };

      const closeQuietly = () => {
        try {
          controller.close();
        } catch {
          // Stream may already be closed.
        }
      };

      // First-emit race: resolves the first time any attempt emits.
      let resolveFirstEmit: () => void = () => {};
      const firstEmitPromise = new Promise<void>((resolve) => {
        resolveFirstEmit = resolve;
      });
      let winnerId: string | null = null;
      const claimWin = (modelId: string): boolean => {
        if (winnerId !== null) return winnerId === modelId;
        winnerId = modelId;
        resolveFirstEmit();
        return true;
      };

      type AttemptResult =
        | { kind: "done" }
        | { kind: "failed"; error: unknown }
        | { kind: "aborted" };

      // One model attempt: streams its chunks into the shared
      // controller ONLY while it is the race winner. The first chunk
      // claims the win; the loser returns "aborted" without emitting
      // anything, so the client never sees duplicated output.
      // A grounded attempt that fails before emitting retries the
      // SAME model once without grounding tools before reporting
      // failure — live (2026-11-22) a grounded call fails with 429
      // quota errors while the same model answers fine without
      // tools, deterministically. The retry only happens before any
      // output (a retry after partial output would duplicate the
      // answer).
      const runAttempt = async (
        modelId: string,
        signal: AbortSignal,
        useTools = true
      ): Promise<AttemptResult> => {
        const attemptTools = useTools && tools.length > 0;
        // The thinking level is re-resolved per attempt model: the
        // stored resolved level is the primary's, and a fallback to
        // the other model must never inherit a level it rejects
        // (Off is `minimal` on Lite only; `low` on 3.8-flash).
        const attemptThinking = thinkingLevelForModel(
          resolved.thinking,
          modelId
        );
        const model = client.getGenerativeModel({
          model: modelId,
          ...(systemInstruction ? { systemInstruction } : {}),
          generationConfig: {
            ...thinkingConfig(
              attemptThinking.level,
              attemptThinking.includeThoughts
            ),
          },
          ...(attemptTools ? { tools } : {}),
        });

        try {
          // History rides in `contents` (prior turns + this prompt):
          // the model sees the conversation, not one bare prompt.
          // With no history the call is byte-identical to before
          // (single prompt string, or the attachments contents).
          const currentUserParts =
            attachments.length > 0
              ? [
                  ...attachmentsToInlineDataParts(attachments),
                  { text: prompt },
                ]
              : [{ text: prompt }];
          const result =
            attachments.length > 0 || history.length > 0
              ? await model.generateContentStream(
                  {
                    contents: buildGeminiContents(
                      history,
                      currentUserParts,
                      (text) => ({ text })
                    ),
                  },
                  { signal } as never
                )
              : await model.generateContentStream(prompt, {
                  signal,
                } as never);

          if (signal.aborted || request.signal.aborted || cancelled) {
            return { kind: "aborted" };
          }

          let sources: GroundingSource[] = [];

          for await (const chunk of result.stream) {
            if (signal.aborted || request.signal.aborted || cancelled) {
              return { kind: "aborted" };
            }
            if (!claimWin(modelId)) {
              return { kind: "aborted" };
            }

            // NEVER chunk.text() here: it concatenates thought parts
            // into the visible answer. Split the raw parts instead.
            const { thinking, text } = splitChunkParts(chunk);
            emitThinking(thinking);
            emitText(text);

            if (webEnabled) {
              sources = mergeGroundingSources(
                sources,
                extractGroundingSources(chunk)
              );
            }
          }

          if (signal.aborted || request.signal.aborted || cancelled) {
            return { kind: "aborted" };
          }

          // Stream finished cleanly on this model — no fallback.
          if (eventsEnabled) {
            // Loop research sources first (they were gathered before
            // this attempt); the attempt's own sources merge after;
            // RAG document sources merge last. mergeGroundingSources
            // dedupes by uri, and RAG uris are `rag:<documentId>`.
            const allSources = mergeGroundingSources(
              mergeGroundingSources(loopSources, sources),
              ragSources
            );
            if (allSources.length > 0) {
              controller.enqueue(
                encoder.encode(
                  encodeChatEvent({ t: "sources", sources: allSources })
                )
              );
            }
            controller.enqueue(
              encoder.encode(encodeChatEvent({ t: "done" }))
            );
          }

          controller.close();
          return { kind: "done" };
        } catch (error) {
          if (
            signal.aborted ||
            request.signal.aborted ||
            cancelled ||
            isAbortError(error)
          ) {
            return { kind: "aborted" };
          }

          // Grounding degrade: the grounded attempt failed before
          // emitting — retry the same model without tools. Any
          // pre-emit failure qualifies (400 tool rejection, 429
          // quota, 5xx): the plain call succeeds where the
          // grounded one fails. Only before any output has been
          // emitted.
          if (
            attemptTools &&
            !emittedAnything &&
            shouldDegradeGrounding(error)
          ) {
            const status = classifyGeminiFailure(error).status;
            console.warn(
              "[ANVIX CHAT] Grounded attempt failed, retrying without tools",
              {
                model: modelId,
                status,
              }
            );
            // A grounded 429 means the grounding quota is exhausted:
            // arm the cooldown so the next few minutes of Web-ON
            // requests skip the doomed grounded attempt entirely and
            // go straight to plain. A plain attempt's 429 is a
            // model-quota failure, not a grounding one — it never
            // reaches this branch (attemptTools is false), so it is
            // handled by the model-health cooldown instead.
            if (status === 429) recordGroundingQuotaFailure();
            emitGroundingDegraded();
            return runAttempt(modelId, signal, false);
          }

          return { kind: "failed", error };
        }
      };

      const startAttempt = (modelId: string) => {
        const ac = new AbortController();
        // Client disconnect aborts the in-flight attempt (the SDK
        // accepts the signal; without this a disconnect would leave
        // the attempt hanging until the model responds).
        request.signal.addEventListener("abort", () => ac.abort(), {
          once: true,
        });
        if (request.signal.aborted || cancelled) ac.abort();
        // Grounding-quota cooldown: when a recent grounded attempt
        // 429'd, start without tools — the plain attempt is what
        // answers, so attaching tools would only pay for a failure.
        // The degrade path inside runAttempt still covers a first
        // 429 (it arms the cooldown); this gate covers the requests
        // after it. Sources can only arrive when tools were attached,
        // so the "Grounded" badge stays honest by construction.
        // tools.length is the Web-ON gate: with Web OFF there are no
        // tools to lose and nothing to disclose.
        if (isGroundingCoolingDown() && tools.length > 0) {
          emitGroundingDegraded();
        }
        return {
          controller: ac,
          promise: runAttempt(
            modelId,
            ac.signal,
            !isGroundingCoolingDown()
          ),
        };
      };

      // Handle one attempt's outcome. Returns true when the stream
      // is finished (done, aborted, or a terminal failure) and false
      // when the caller should try the next model in the chain.
      const handleResult = (
        modelId: string,
        result: AttemptResult
      ): boolean => {
        if (result.kind === "done") {
          // A successful primary attempt proves the quota
          // recovered — clear the latch history (and the probe
          // count) instead of waiting for the next daily reset.
          // A fallback-model success proves nothing about the
          // primary, so only the primary clears.
          if (modelId === resolved.modelId) {
            deepQuota429HistoryByModel.delete(modelId);
            deepQuotaRequestsWhileLatched = 0;
          }
          return true;
        }
        if (result.kind === "aborted") {
          closeQuietly();
          return true;
        }

        lastError = result.error;
        console.error("Gemini stream error:", result.error);

        const classification = classifyGeminiFailure(result.error);
        if (classification.status === 429) {
          last429AtByModel.set(modelId, Date.now());
          // Prune stale per-instance health entries (audit L7) so
          // the maps cannot grow unbounded on a warm instance.
          for (const [id, at] of last429AtByModel) {
            if (Date.now() - at > 24 * 60 * 60_000) {
              last429AtByModel.delete(id);
              deepQuota429HistoryByModel.delete(id);
            }
          }
          while (last429AtByModel.size > 100) {
            const oldest = last429AtByModel.keys().next().value;
            if (oldest === undefined) break;
            last429AtByModel.delete(oldest);
            deepQuota429HistoryByModel.delete(oldest);
          }
          deepQuota429HistoryByModel.set(
            modelId,
            recordDeep429(
              deepQuota429HistoryByModel.get(modelId) ?? [],
              Date.now()
            )
          );
        }

        // Output already started: surface the failure, don't retry
        // (a retry would duplicate the partial answer).
        if (emittedAnything) {
          emitInterrupted();
          return true;
        }

        // Only provider/transient failures are fallback-worthy. A
        // 400 / 401 / 404 / invalid-request fails immediately — no
        // second round-trip for a request that can never succeed.
        // Exceptions: a 400 with grounding on may be the tools being
        // rejected, not the request — the fallback attempt degrades
        // to no-tools itself, so it still gets a chance. And a
        // model-availability failure (404 / "model not found" /
        // "unsupported model") means THIS model cannot serve the
        // request, not that the request is bad — the next model in
        // the chain gets a chance. (2026-11-27: Deep died outright
        // on gemini-4-hydrogen because this class was not
        // fallback-worthy.)
        const fallbackWorthy =
          (classification.status !== undefined &&
            FALLBACK_WORTHY_STATUSES.has(classification.status)) ||
          classification.category === "timeout" ||
          classification.category === "model_unavailable" ||
          (webEnabled && classification.status === 400);
        if (!fallbackWorthy) {
          console.warn(
            "[ANVIX CHAT] Model failed with a non-retryable error, not falling back",
            {
              model: modelId,
              status: classification.status,
              category: classification.category,
            }
          );
          emitFinalError();
          return true;
        }

        console.warn(
          "[ANVIX CHAT] Model failed before emitting, trying fallback",
          { model: modelId }
        );
        return false;
      };

      // Groq pre-phase (Deep mode only, key configured, no
      // attachments — both chain models are text-only). The chain is
      // GPT-OSS 120B first, GPT-OSS 20B second, Qwen 3.8 27B third
      // (lib/groq/config.ts); ANY pre-emit
      // failure on one model (including a future 400
      // `model_decommissioned` — the R1-distill died exactly that
      // way on 2026-11-28) tries the next model, and only after the
      // whole chain fails does the Gemini chain below run — so the
      // user never sees a Groq error outright. Returns true when the
      // stream is finished (done, aborted, or a terminal failure
      // after output) and false when the caller should try the next
      // model in the chain.
      //
      // Web-ON: Groq runs WITHOUT grounding tools (it has none) — a
      // grounded Gemini answer only happens if the Groq chain fails
      // and the Gemini leg runs grounded. The thinking toggle maps
      // onto Groq's `reasoning_effort` (Off→low, Fast→medium,
      // Deep→high; supported by all three chain models per Groq's own
      // reasoning docs) and still controls the Gemini fallback path
      // and the Deep reasoning prompt.
      //
      // Provenance: Groq's think deltas stream LIVE into the
      // Thinking block (streaming-instant-paced lane, 2026-11-28).
      // They used to be buffered until the first answer text, so a
      // hard question meant seconds of silent "thinking" and then a
      // whole-answer dump. Live reasoning changes two contracts,
      // both handled here: (1) the first-token deadline counts
      // reasoning as output, so a working reasoning attempt is
      // never aborted at 3 s; (2) a thinking-only failure retracts
      // the shown reasoning (thinking-clear) before the next
      // attempt, and `emittedAnything` resets with it — the client
      // never keeps reasoning for an answer it did not get, and the
      // Gemini leg's grounding-degrade still works.
      const runGroqAttempt = async (
        modelId: (typeof GROQ_DEEP_MODEL_CHAIN)[number]
      ): Promise<boolean> => {
        const ac = new AbortController();
        request.signal.addEventListener("abort", () => ac.abort(), {
          once: true,
        });
        if (request.signal.aborted || cancelled) ac.abort();

        let groqEmitted = false;
        let groqDone = false;
        let groqError: unknown = null;
        // Any output at all (reasoning OR answer text): the
        // first-token deadline must not abort a reasoning attempt
        // that is visibly working. Whether this attempt showed
        // reasoning: on a thinking-only failure it is retracted
        // (thinking-clear) before the next attempt runs.
        let groqOutputted = false;
        let groqThinkingEmitted = false;

        const groqPromise = streamGroqChatCompletion({
          apiKey: process.env.GROQ_API_KEY as string,
          model: modelId,
          reasoningEffort: groqReasoningEffortForThinking(
            resolved.thinking
          ),
          systemInstruction,
          prompt,
          history,
          signal: ac.signal,
          onThinking: (text) => {
            // Live, not buffered: the user sees work start the
            // moment reasoning flows instead of staring at a silent
            // "thinking" wait until the first answer token.
            groqOutputted = true;
            groqThinkingEmitted = true;
            emitThinking(text);
          },
          onText: (text) => {
            // Web-ON: Groq runs WITHOUT grounding tools (it has
            // none), so the first answer chunk discloses the
            // degrade — exactly as the Gemini leg does when it
            // falls back tool-less. Idempotent: the event fires
            // once per stream, and only when the attempt actually
            // answers (a thinking-only failure that falls through
            // to grounded Gemini discloses nothing).
            if (webEnabled) emitGroundingDegraded();
            groqOutputted = true;
            groqEmitted = true;
            emitText(text);
          },
        }).then(
          () => {
            groqDone = true;
          },
          (error) => {
            groqError = error;
          }
        );

        // First-token deadline: Groq is fast (sub-second TTFT
        // normally); a hung Groq attempt must not stall the next
        // model or the Gemini fallback. The deadline only bites when
        // nothing has been emitted yet — reasoning counts as output,
        // so a streaming reasoning attempt runs to completion.
        const settled = await Promise.race([
          groqPromise.then(() => true),
          new Promise<boolean>((resolve) =>
            setTimeout(
              () => resolve(false),
              GROQ_FIRST_TOKEN_DEADLINE_MS
            )
          ),
        ]);
        if (!settled && !groqOutputted) {
          ac.abort();
          await groqPromise;
          if (groqThinkingEmitted) emitThinkingClear();
          console.warn(
            "[ANVIX CHAT] Groq Deep attempt timed out before first token, trying next model",
            { model: modelId }
          );
          return false;
        }

        await groqPromise;

        if (cancelled || request.signal.aborted) {
          closeQuietly();
          return true;
        }

        if (groqDone && groqEmitted) {
          emitGatheredSources();
          if (eventsEnabled) {
            controller.enqueue(
              encoder.encode(encodeChatEvent({ t: "done" }))
            );
          }
          controller.close();
          return true;
        }

        // Clean finish with no answer text: treat as a failure and
        // let the next model answer (the reasoning shown so far is
        // retracted — it produced no answer).
        if (groqDone) {
          if (groqThinkingEmitted) emitThinkingClear();
          console.warn(
            "[ANVIX CHAT] Groq Deep attempt finished with no answer text, trying next model",
            { model: modelId }
          );
          return false;
        }

        console.warn(
          "[ANVIX CHAT] Groq Deep attempt failed, trying next model",
          { model: modelId, error: groqError }
        );
        if (groqEmitted) {
          emitInterrupted();
          return true;
        }
        if (groqThinkingEmitted) emitThinkingClear();
        return false;
      };

      // --- Reasoning-quality layering (2026-11-29, options 1/4/5) --
      // One classifier first (see lib/chat/reasoning-quality.ts):
      // compute → loop-first when the quota guard is healthy, Groq
      // vote + verify when it is not; trap → Groq single attempt,
      // buffered, with an independent verify; none → the current
      // fast path untouched. See BUILD_LOG.md, reasoning-quality
      // section, for the full layering decision.

      // Quota guard (#4's mechanism, governs EVERY Gemini
      // fall-through): the Deep primary (resolved.modelId) is
      // healthy when it has not 429'd recently (last429AtByModel is
      // populated by handleResult). The env seam forces it unhealthy
      // on a LOCAL server only — never a request body field.
      // R7 latch: after 2× 429s in 10 min the guard stays
      // unhealthy until the next 08:00 UTC reset — EXCEPT every
      // Nth latched request, which probes the primary (the attempt
      // itself tests recovery: a success clears the history in
      // handleResult, a 429 re-arms the latch). Unlatched, the
      // 60 s short memory still applies.
      const quotaHealthy = (): boolean => {
        if (isQuotaUnhealthyForced()) return false;
        const history =
          deepQuota429HistoryByModel.get(resolved.modelId) ?? [];
        if (isDeepQuotaLatched(history, Date.now())) {
          return shouldProbeDeepQuota(deepQuotaRequestsWhileLatched);
        }
        return isDeepQuotaHealthy(
          last429AtByModel.get(resolved.modelId),
          Date.now()
        );
      };

      // One buffered Groq call: collects the full text instead of
      // streaming it (vote samples, verify calls, trap candidates).
      // Same 3 s first-token deadline as runGroqAttempt — reasoning
      // counts as output — and null on any failure or empty text.
      // `onThinkingLive` forwards reasoning live (trap candidates
      // only); without it the call is fully silent.
      const collectGroqText = async (
        modelId: GroqDeepModelId,
        userPrompt: string,
        onThinkingLive?: (text: string) => void
      ): Promise<{ text: string; thinking: string } | null> => {
        const ac = new AbortController();
        request.signal.addEventListener("abort", () => ac.abort(), {
          once: true,
        });
        if (request.signal.aborted || cancelled) ac.abort();

        let text = "";
        let thinking = "";
        let outputted = false;
        let done = false;
        let failed = false;

        const collected = streamGroqChatCompletion({
          apiKey: process.env.GROQ_API_KEY as string,
          model: modelId,
          reasoningEffort: groqReasoningEffortForThinking(
            resolved.thinking
          ),
          systemInstruction,
          prompt: userPrompt,
          history,
          signal: ac.signal,
          onThinking: (chunk) => {
            outputted = true;
            thinking += chunk;
            onThinkingLive?.(chunk);
          },
          onText: (chunk) => {
            outputted = true;
            text += chunk;
          },
        }).then(
          () => {
            done = true;
          },
          () => {
            failed = true;
          }
        );

        const settled = await Promise.race([
          collected.then(() => true),
          new Promise<boolean>((resolve) =>
            setTimeout(
              () => resolve(false),
              GROQ_FIRST_TOKEN_DEADLINE_MS
            )
          ),
        ]);
        if (!settled && !outputted) {
          ac.abort();
          await collected;
          return null;
        }
        await collected;

        if (cancelled || request.signal.aborted || failed) return null;
        if (done && text.trim()) return { text, thinking };
        return null;
      };

      // The verify call: tries the preferred model first, then the
      // rest of the chain — a verify that fails on one model still
      // gets its second opinion from the next.
      const collectGroqVerify = async (
        userPrompt: string,
        preferredModel: GroqDeepModelId
      ): Promise<{ text: string; thinking: string } | null> => {
        const order = [
          preferredModel,
          ...GROQ_DEEP_MODEL_CHAIN.filter(
            (modelId) => modelId !== preferredModel
          ),
        ];
        for (const modelId of order) {
          const result = await collectGroqText(modelId, userPrompt);
          if (result) return result;
        }
        return null;
      };

      // Emit a complete answer at once (a verified buffered answer)
      // and finish the stream, mirroring runGroqAttempt's done path.
      const finishWithText = (text: string) => {
        emitText(text);
        emitGatheredSources();
        if (eventsEnabled) {
          controller.enqueue(
            encoder.encode(encodeChatEvent({ t: "done" }))
          );
        }
        controller.close();
      };

      // Same, for an answer served by the Groq leg: Groq has no
      // grounding tools, so a Web-ON request answered here is
      // ungrounded — disclose it before the text, mirroring the
      // Gemini leg's grounding-degrade. The deterministic trap
      // answer is NOT Groq-served (the loop computed it), so it
      // keeps plain finishWithText.
      const finishWithGroqText = (text: string) => {
        if (webEnabled) emitGroundingDegraded();
        finishWithText(text);
      };

      // Independent verify (#1): re-derive from scratch, compare
      // final numbers. A verify that produces no usable number
      // (failed call, or a reply with no number) is NOT a
      // disagreement — it found no contradiction, so the candidate
      // stands. Only a number-to-number mismatch is a disagreement.
      // The caller narrates the check (REASONING_CHECK_NARRATION)
      // before calling this, so the Thinking block never goes silent
      // while the answer is buffered.
      const verifyCandidate = async (
        candidateText: string,
        kind: "compute" | "trap",
        preferredModel: GroqDeepModelId
      ): Promise<
        | { outcome: "agree" }
        | { outcome: "disagree"; verifyText: string }
      > => {
        const verify = await collectGroqVerify(
          buildVerifyPrompt(prompt, kind),
          preferredModel
        );
        if (!verify) {
          console.warn(
            "[ANVIX CHAT] Reasoning verify call failed, keeping candidate",
            { kind }
          );
          return { outcome: "agree" };
        }
        const candidateNumber = extractFinalNumberText(candidateText);
        const verifyNumber = extractFinalNumberText(verify.text);
        if (candidateNumber === null || verifyNumber === null) {
          console.warn(
            "[ANVIX CHAT] Reasoning verify produced no number, keeping candidate",
            { kind, candidateNumber, verifyNumber }
          );
          return { outcome: "agree" };
        }
        if (numbersAgree(candidateNumber, verifyNumber)) {
          return { outcome: "agree" };
        }
        console.info("[ANVIX CHAT] Reasoning verify disagreed", {
          kind,
          candidateNumber,
          verifyNumber,
        });
        return { outcome: "disagree", verifyText: verify.text };
      };

      // A verify disagreement re-checks the guard: healthy →
      // Gemini+loop ("gemini": the caller skips the Groq phase and
      // the loop + Gemini chain below answer); unhealthy → the
      // verify re-derivation is the answer. `clearThinking` retracts
      // thinking shown for a discarded buffered candidate (trap
      // path only — the vote path never forwards thinking live).
      const handleDisagreement = (
        verifyText: string,
        clearThinking: boolean
      ): "finished" | "gemini" => {
        if (quotaHealthy()) {
          if (clearThinking) emitThinkingClear();
          return "gemini";
        }
        finishWithGroqText(verifyText);
        return "finished";
      };

      // Trap candidate (#1): one Groq attempt, thinking forwarded
      // live, answer text HELD until verified. Tries the chain in
      // order; thinking shown for a failed model is retracted before
      // the next model runs.
      const collectBufferedAttempt = async (): Promise<{
        text: string;
        model: GroqDeepModelId;
      } | null> => {
        for (const modelId of GROQ_DEEP_MODEL_CHAIN) {
          let thinkingEmitted = false;
          const result = await collectGroqText(modelId, prompt, (chunk) => {
            thinkingEmitted = true;
            emitThinking(chunk);
          });
          if (result) return { text: result.text, model: modelId };
          if (thinkingEmitted) emitThinkingClear();
        }
        return null;
      };

      // Forced loop steps for the trap fallback (months-verify-v2):
      // set by the trap branch when a verify disagreement falls
      // through to Gemini, consumed by the loop's normal-position
      // run below. Undefined everywhere else (compute loop-first
      // and the compute-disagreement path run the loop unforced).
      let pendingTrapLoopSteps: LoopStep[] | undefined;

      // Deterministic trap step (months-deterministic): set by the
      // trap branch alongside pendingTrapLoopSteps when the shape
      // is covered — the loop then runs a program written in code,
      // and runLoopPhase binds the final answer to its printed
      // number (deterministicTrapAnswer below). Undefined when the
      // shape is not covered or the loop never ran with it.
      let pendingDeterministicTrap: DeterministicTrapStep | undefined;

      // Deterministic answer, set by runLoopPhase when the loop ran
      // a deterministic step and its code validated. The main flow
      // finishes with this instead of running the Gemini final
      // chain — the number is computed, so no model generation runs
      // for it (which also saves one 3.8-flash call on this path).
      let deterministicTrapAnswer: string | undefined;

      // Agentic loop phase, extracted so the loop-first path can run
      // it BEFORE Groq and the normal path after. Runs at most once
      // per request (`loopRan`). Returns true when the caller must
      // stop (cancelled mid-loop). The body is the pre-existing loop
      // block, unchanged: Deep mode, Gemini path only, skipped with
      // attachments (the loop's calls are text-only and cannot see
      // them, so the brief could mislead the final answer about an
      // image/PDF question). Any loop failure returns "fallback" and
      // the plain Deep chain below answers exactly as before — the
      // loop never costs the user their answer.
      //
      // Internal calls run on Flash-Lite + `low` thinking with
      // capped outputs (the loop is scaffolding; the Deep model
      // delivers the answer). Loop narration goes through
      // emitLoopThinking, which never sets emittedAnything, so a
      // loop that narrated and then fell back still gets the plain
      // chain's normal fallback instead of an "interrupted" error.
      let loopRan = false;
      const runLoopPhase = async (
        forcedSteps?: LoopStep[],
        deterministicStep?: DeterministicTrapStep
      ): Promise<boolean> => {
        if (loopRan) return false;
        loopRan = true;
        if (
          resolved.mode.id !== "deep" ||
          attachments.length > 0 ||
          cancelled ||
          request.signal.aborted
        ) {
          return false;
        }
        const loopResult = await runAgenticLoop({
          prompt,
          webAvailable: webEnabled && !isGroundingCoolingDown(),
          generate: async ({ prompt: loopPrompt, tools, signal }) => {
            const loopModel = client.getGenerativeModel({
              model: CHAT_MODEL_ID,
              generationConfig: {
                ...thinkingConfig("low", false),
                maxOutputTokens: 2048,
              },
              ...(tools === "grounding"
                ? { tools: groundingTools(true) }
                : {}),
              ...(tools === "code" ? { tools: codeExecutionTool() } : {}),
            });
            const result = await loopModel.generateContent(loopPrompt, {
              signal,
            } as never);
            const response = result.response;
            // Raw-part split, never response.text(): thought parts
            // must not leak into loop findings.
            const { text } = splitChunkParts(response);
            return {
              text,
              sources:
                tools === "grounding"
                  ? extractGroundingSources(response)
                  : [],
              ...(tools === "code"
                ? { code: extractCodeExecution(response) }
                : {}),
            };
          },
          signal: request.signal,
          onThinking: emitLoopThinking,
          forcedSteps,
          // MCP Phase 1: catalogue only when connected + enabled
          // (mcpAccess is null otherwise, and the planner then
          // cannot plan mcp steps at all).
          ...(mcpAccess
            ? {
                mcpCatalogue: buildMcpCataloguePrompt(["github"]),
                mcpServerIds: ["github" as const],
                onToolStep: emitToolStep,
                executeMcpTool: async (step, signal) => {
                  const server = getMcpServer("github");
                  if (!server || !step.mcp || !mcpAccess?.token) {
                    return {
                      success: false as const,
                      error: "GitHub tools are not connected.",
                    };
                  }
                  // Per-user tool-call rate limit: 30/min across
                  // servers (per-instance, like every limiter here).
                  const limited = rateLimit(
                    `mcp-tools:user:${authed.userId}`,
                    30,
                    60_000
                  );
                  if (!limited.ok) {
                    return {
                      success: false as const,
                      error: "Tool-call rate limit reached.",
                    };
                  }
                  // Daily mcp allowance, counted locally from the
                  // pre-stream read (audit U1).
                  if (isOverDailyAllowance("mcp", mcpDailyUsed)) {
                    return {
                      success: false as const,
                      error:
                        "Today's free allowance of 50 connected-tool calls is used up (resets at midnight UTC).",
                    };
                  }
                  mcpDailyUsed += 1;
                  recordUsage("mcp", callerIdentity);
                  const startedAt = Date.now();
                  const result = await callRemoteMcpTool(
                    server.url,
                    step.mcp.toolName,
                    step.mcp.args,
                    { token: mcpAccess.token, signal }
                  );
                  // Audit: tool name + outcome + duration ONLY —
                  // never args, never results. Best-effort.
                  void recordMcpToolCall(authed.client, authed.userId, {
                    serverId: "github",
                    toolName: step.mcp.toolName,
                    classification: "read",
                    outcome: result.success ? "success" : "error",
                    durationMs: Date.now() - startedAt,
                  }).catch(() => undefined);
                  return result;
                },
              }
            : {}),
        });

        if (loopResult.outcome === "done") {
          systemInstruction = [
            systemInstruction,
            buildLoopContext(loopResult.brief),
          ]
            .filter(Boolean)
            .join("\n\n");
          loopSources = loopResult.sources;
          loopBriefPresent = loopResult.brief.trim().length > 0;
          if (
            loopResult.partialFailures &&
            loopResult.partialFailures.length > 0
          ) {
            emitLoopThinking(
              loopResult.partialFailures.some((reason) =>
                reason.startsWith("mcp-")
              )
                ? "Some GitHub tool checks couldn't be completed — answering from what was found."
                : "Some checks couldn't be completed — answering from what was found."
            );
          }
          console.info("[ANVIX CHAT] Agentic loop completed", {
            steps: loopResult.stepsUsed,
            sources: loopResult.sources.length,
          });
          // Deterministic binding (months-deterministic): when the
          // loop ran a deterministic trap step, the printed number
          // binds the final answer — the model may not regenerate
          // it. Validation is strict (executed code must contain
          // the program verbatim, output a single integer); any
          // failure degrades to today's path below (brief as
          // context, Gemini chain answers) — never an error.
          if (deterministicStep) {
            const checked = validateDeterministicResult(
              deterministicStep,
              loopResult.results
            );
            if (checked.ok) {
              const answer = composeDeterministicTrapAnswer(
                deterministicStep,
                checked.number
              );
              if (answer !== null) {
                deterministicTrapAnswer = answer;
                console.info(
                  "[ANVIX CHAT] Deterministic trap answer bound",
                  { shape: deterministicStep.shape, number: checked.number }
                );
              }
            } else {
              console.warn(
                "[ANVIX CHAT] Deterministic trap result invalid, degrading to model answer",
                { issue: checked.issue }
              );
            }
          }
        } else if (loopResult.outcome === "fallback") {
          console.warn(
            "[ANVIX CHAT] Agentic loop fell back to plain Deep",
            { reason: loopResult.reason }
          );
          // MCP failure honesty (plan §4.3): the answer continues
          // without tools, and says so in one line — never a chat
          // error, never a silent pretend the tools worked.
          if (loopResult.reason.startsWith("mcp-")) {
            emitLoopThinking(
              "Couldn't reach GitHub tools for this answer — answering without them."
            );
          }
        }
        // "direct" → nothing to add; the plain chain answers as before.

        if (cancelled || request.signal.aborted) {
          closeQuietly();
          return true;
        }
        return false;
      };

      // The layered trigger flow. Returns "finished" when the stream
      // is done (verified answer emitted), "gemini" when the caller
      // must skip the Groq phase and let the loop + Gemini chain
      // answer, and "groq" for the standard Groq phase (non-trigger
      // questions, or every Groq leg failed and the normal fallback
      // chain should have its chance).
      const runReasoningQualityPhase = async (): Promise<
        "finished" | "gemini" | "groq"
      > => {
        const kind = classifyReasoningQuestion(prompt);
        if (kind === "none") {
          // R6 — verify the fast path: today the fastest,
          // least-checked answer wins. Buffer one Groq attempt
          // (thinking still streams live, answer text is held) and,
          // when the answer ends in a number and is short, run ONE
          // verify on a different chain model; on disagreement fall
          // through to the loop/Gemini path exactly as the trap
          // branch does. A failed buffered attempt returns "groq"
          // (the streaming fast path still gets its chance); a
          // non-numeric or long answer is emitted as-is — the
          // verify must never block an answer. Trade-off, recorded:
          // the Deep fast path becomes buffered, so answer text
          // arrives whole instead of streaming token-by-token
          // (thinking still streams live). Gated behind
          // ANVIX_DISABLE_R6_BUFFERED_DEEP=1 (see
          // lib/chat/reasoning-quality.ts): set it and this branch
          // falls through to the streaming fast path, so the eval
          // A/B can compare buffered vs streaming. The default
          // stays buffered until that A/B lands.
          if (isR6BufferedDeepDisabled()) return "groq";
          const buffered = await collectBufferedAttempt();
          if (buffered === null) return "groq";
          const answerNumber = extractFinalNumberText(buffered.text);
          if (answerNumber !== null && buffered.text.length < 2_000) {
            emitLoopThinking(REASONING_CHECK_NARRATION);
            const [verifyModel] = verifyModelPair(
              buffered.model,
              GROQ_DEEP_MODEL_CHAIN
            );
            const check = await verifyCandidate(
              buffered.text,
              "compute",
              verifyModel
            );
            if (check.outcome === "disagree") {
              return handleDisagreement(check.verifyText, true);
            }
          }
          finishWithGroqText(buffered.text);
          return "finished";
        }

        if (kind === "compute" && quotaHealthy()) {
          // Loop-first (#4): Gemini+loop runs BEFORE Groq; Python
          // is authoritative; Groq never runs for this question.
          // R11: pass a forced compute step so the loop skips its
          // plan call entirely (runAgenticLoop's forced-steps path)
          // — the plan prompt's triggers already force a compute
          // step for these questions, and the plan call can itself
          // return `direct` (the documented 2026-11-28 planner
          // failure mode). One fewer model call, same answer.
          if (await runLoopPhase([buildComputeLoopStep()]))
            return "finished";
          return "gemini";
        }

        if (kind === "compute") {
          // Guard tripped: Groq vote (#5) + verify (#1). Three
          // parallel primary samples; the majority final number is
          // the candidate. No majority → single-attempt + verify on
          // the first sample that produced text.
          emitLoopThinking(REASONING_CHECK_NARRATION);
          const samples = await Promise.all([
            collectGroqText(GROQ_DEEP_MODEL_CHAIN[0], prompt),
            collectGroqText(GROQ_DEEP_MODEL_CHAIN[0], prompt),
            collectGroqText(GROQ_DEEP_MODEL_CHAIN[0], prompt),
          ]);
          const sampleTexts = samples.map((sample) =>
            sample === null ? null : sample.text
          );
          const vote = majorityVoteFinalNumber(sampleTexts);
          let candidate: string | null = null;
          if (vote.value !== null) {
            candidate =
              sampleTexts.find(
                (text) =>
                  text !== null &&
                  extractFinalNumberText(text) === vote.value
              ) ?? null;
          } else {
            candidate =
              sampleTexts.find((text) => text !== null) ?? null;
          }
          if (candidate === null) return "groq";
          const check = await verifyCandidate(
            candidate,
            "compute",
            GROQ_DEEP_MODEL_CHAIN[0]
          );
          if (check.outcome === "agree") {
            finishWithGroqText(candidate);
            return "finished";
          }
          return handleDisagreement(check.verifyText, false);
        }

        // Trap: Groq single attempt, buffered (#1) — NO vote (the
        // modal answer IS the trap answer, so voting would entrench
        // it) and NO loop-first (the loop's value for traps is its
        // verify pass, which the Groq verify already does cheaper —
        // and the loop only settles a trap when it runs with a
        // forced step, see below). Narration FIRST (R5): the
        // buffered collect can take seconds with nothing on screen,
        // so the user sees "Double-checking…" while it runs — the
        // compute-unhealthy branch above already emits first, and
        // the trap branch now copies that order.
        emitLoopThinking(REASONING_CHECK_NARRATION);
        const buffered = await collectBufferedAttempt();
        if (buffered === null) return "groq";
        // Months-verify-v2: TWO independent verifiers, neither the
        // candidate's model while the chain allows it (see
        // verifyModelPair) — one different-model verify still fell
        // for the same trap most of the time (months-28-days passed
        // only 1 of 5 live). The calls run in parallel: one extra
        // Groq call, ~1–2 s on trap questions only. Strict rule
        // (firstDisagreeingVerifyIndex): EITHER verifier disagreeing
        // with the candidate falls through; both agreeing (or
        // abstaining — a verify with no usable number found no
        // contradiction) emits the candidate.
        const [firstVerifyModel, secondVerifyModel] = verifyModelPair(
          buffered.model,
          GROQ_DEEP_MODEL_CHAIN
        );
        const verifyPromptText = buildVerifyPrompt(prompt, "trap");
        const [firstVerify, secondVerify] = await Promise.all([
          collectGroqText(firstVerifyModel, verifyPromptText),
          collectGroqText(secondVerifyModel, verifyPromptText),
        ]);
        const verifyTexts = [firstVerify, secondVerify];
        const verifyNumbers = verifyTexts.map((verify) =>
          verify === null ? null : extractFinalNumberText(verify.text)
        );
        const candidateNumber = extractFinalNumberText(buffered.text);
        const disagreeIndex = firstDisagreeingVerifyIndex(
          candidateNumber,
          verifyNumbers
        );
        if (disagreeIndex === null) {
          finishWithGroqText(buffered.text);
          return "finished";
        }
        console.info("[ANVIX CHAT] Reasoning verify disagreed", {
          kind: "trap",
          candidateNumber,
          verifyNumbers,
        });
        const disagreeVerify = verifyTexts[disagreeIndex];
        if (disagreeVerify === null) {
          // Unreachable by construction (the index points at a
          // verifier that produced a number) — keep the candidate
          // rather than emitting an empty answer.
          finishWithGroqText(buffered.text);
          return "finished";
        }
        // The loop fallback gets a forced trap step so it settles
        // the trap deterministically instead of answering from
        // instinct — the plain loop returned 28 for
        // months-28-days because its plan prompt has no trap
        // trigger. Months-deterministic: prefer the deterministic
        // step (its program is written in code from the question's
        // own parsed condition, and the route binds the final
        // answer to its printed number); fall back to the
        // model-written forced step when the shape is not covered
        // (the remaining reading traps — Moses, rooster, survivors,
        // apples-take — buildDeterministicTrapStep returns null
        // for those, and the loop then plans as before. "All-but"
        // is the exception: it IS covered, so an all-but question
        // takes the deterministic step above.)
        const deterministicStep = buildDeterministicTrapStep(prompt);
        if (deterministicStep !== null) {
          pendingTrapLoopSteps = [deterministicStep.step];
          pendingDeterministicTrap = deterministicStep;
        } else {
          const trapLoopStep = buildTrapLoopStep(prompt);
          pendingTrapLoopSteps =
            trapLoopStep === null ? undefined : [trapLoopStep];
          pendingDeterministicTrap = undefined;
        }
        return handleDisagreement(disagreeVerify.text, true);
      };

      // Groq eligibility, once: Deep + key + text-only. The env seam
      // (ANVIX_DISABLE_GROQ=1, local dev only) forces the Gemini path
      // for the --force-gemini eval runs — no client-controlled
      // provider switch exists in production.
      const groqEligible =
        shouldTryGroqDeep({
          modeId: resolved.mode.id,
          hasGroqKey: isGroqConfigured(process.env.GROQ_API_KEY),
          hasAttachments: attachments.length > 0,
        }) && !isGroqDisabledForEval();

      // R7 probe accounting: while the Deep quota guard is
      // latched, count requests served; every Nth one probes the
      // primary (see quotaHealthy). Reset when unlatched so the
      // first probe after arming lands on the Nth latched
      // request, not on a stale count.
      if (
        isDeepQuotaLatched(
          deepQuota429HistoryByModel.get(resolved.modelId) ?? [],
          Date.now()
        )
      ) {
        deepQuotaRequestsWhileLatched += 1;
      } else {
        deepQuotaRequestsWhileLatched = 0;
      }

      // MCP Phase 1 loop-first gate: Deep answers normally come
      // from the Groq phase BEFORE the loop runs, so connected-tool
      // steps would almost never fire. When GitHub tools are
      // connected + enabled AND the question looks GitHub-related,
      // run the loop first; its brief rides in the system
      // instruction for whichever chain answers.
      //
      // Compute classification does NOT block this gate (live
      // 2026-12-16): digits inside a username ("thiteswapnil1212")
      // classified a README question as compute, the old
      // `=== "none"` gate skipped the tools, and the forced Python
      // step produced a hallucinated answer. A GitHub question with
      // tools connected must reach the planner with the catalogue
      // (which can still plan a compute step for real arithmetic
      // alongside the mcp step); the runner guard turns a plan
      // with no mcp step into the honest fallback note. Traps keep
      // their existing path untouched — a riddle mentioning GitHub
      // is still a riddle. After this loop runs, the quality
      // phase's compute branch finds `loopRan` set and returns
      // "gemini", so the brief answers instead of forced Python.
      if (
        mcpAccess &&
        resolved.mode.id === "deep" &&
        attachments.length === 0 &&
        (classifyReasoningQuestion(prompt) !== "trap" ||
          /\b(github|repo|repository|readme)\b/i.test(prompt)) &&
        looksLikeGitHubQuestion(prompt)
      ) {
        if (await runLoopPhase()) return;
      }

      let skipGroqPhase = false;
      // Global deadline (audit M4): after a long loop, optional
      // Groq vote/verify legs must not stack past maxDuration —
      // go straight to the final Gemini leg with time to answer.
      if (groqEligible && elapsedMs() > 90_000) {
        skipGroqPhase = true;
      } else if (groqEligible) {
        const phase = await runReasoningQualityPhase();
        if (phase === "finished") return;
        if (phase === "gemini") skipGroqPhase = true;
        // "groq" → the standard Groq phase below (fast path, or
        // every Groq leg failed and the normal fallback chain should
        // have its chance).
      }

      if (!skipGroqPhase && groqEligible && elapsedMs() <= 90_000) {
        for (const modelId of GROQ_DEEP_MODEL_CHAIN) {
          if (await runGroqAttempt(modelId)) return;
        }
      }

      // Agentic loop, in its normal position (after the Groq phase)
      // unless the quality phase already ran it loop-first above.
      // A trap disagreement hands it the forced step recorded by
      // the trap branch (months-verify-v2); everywhere else the
      // loop plans as before. When the loop ran a deterministic
      // trap step and its code validated, the computed answer is
      // already bound — finish with it instead of running the
      // Gemini final chain, so no model generation touches the
      // number.
      if (!loopRan) {
        if (
          await runLoopPhase(
            pendingTrapLoopSteps,
            pendingDeterministicTrap
          )
        )
          return;
      }
      if (deterministicTrapAnswer !== undefined) {
        finishWithText(deterministicTrapAnswer);
        return;
      }

      const first = startAttempt(orderedChain[0]);

      // Wait for the first attempt to emit, finish, or hit the 5 s
      // first-token deadline.
      const firstPhase = await Promise.race([
        firstEmitPromise.then(() => "emitted" as const),
        first.promise.then(() => "finished" as const),
        new Promise<"timeout">((resolve) =>
          setTimeout(() => resolve("timeout"), FIRST_TOKEN_DEADLINE_MS)
        ),
      ]);

      if (
        firstPhase === "timeout" &&
        orderedChain.length === 2 &&
        elapsedMs() <= 100_000
      ) {
        // Primary is slow (not failed — a failure would have ended
        // the race above): start the fallback in parallel and race
        // on the first chunk.
        const second = startAttempt(orderedChain[1]);

        // Wait until someone emits or both finish.
        await Promise.race([
          firstEmitPromise,
          Promise.allSettled([first.promise, second.promise]).then(
            () => undefined
          ),
        ]);

        // Abort the loser (whoever did not win the race).
        if (winnerId !== null) {
          const loser =
            winnerId === orderedChain[0] ? second : first;
          loser.controller.abort();
        }

        const [firstResult, secondResult] = await Promise.all([
          first.promise,
          second.promise,
        ]);

        // Nobody emitted: both failed before emitting and there is
        // nothing left to try.
        if (winnerId === null) {
          const failed =
            firstResult.kind === "failed"
              ? firstResult
              : secondResult.kind === "failed"
                ? secondResult
                : null;
          if (failed) lastError = failed.error;
          emitFinalError();
          return;
        }

        const winnerResult =
          winnerId === orderedChain[0] ? firstResult : secondResult;
        if (winnerResult.kind === "done") return;
        if (winnerResult.kind === "aborted") {
          closeQuietly();
          return;
        }
        // The winner failed after emitting (it emitted, so it is the
        // winner): surface it. No further fallback — the other model
        // already ran in parallel.
        lastError = winnerResult.error;
        console.error("Gemini stream error:", winnerResult.error);
        if (emittedAnything) {
          emitInterrupted();
        } else {
          emitFinalError();
        }
        return;
      }

      // First attempt emitted or finished before the deadline.
      const firstResult = await first.promise;
      if (handleResult(orderedChain[0], firstResult)) return;

      // Fallback-worthy failure before any emit: try the second
      // model serially (it has not run yet).
      if (orderedChain.length === 2 && elapsedMs() <= 105_000) {
        const second = startAttempt(orderedChain[1]);
        const secondResult = await second.promise;
        if (handleResult(orderedChain[1], secondResult)) return;
      }

      // Every model failed before emitting anything (or aborted).
      if (cancelled || request.signal.aborted) {
        closeQuietly();
        return;
      }
      emitFinalError();
    },

    async cancel() {
      cancelled = true;
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": eventsEnabled
        ? "application/x-ndjson; charset=utf-8"
        : "text/plain; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Content-Type-Options": "nosniff",
      // Which key served this request ("byok" | "shared") — debugging aid,
      // not a secret: it never reveals the key itself.
      "X-ANVIX-Key-Source": resolvedKey.source,
    },
  });
}
