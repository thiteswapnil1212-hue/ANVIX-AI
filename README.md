# ANVIX AI

**Turn ideas into working software.** Describe what you want in plain language, and ANVIX plans the architecture and generates the code — powered by Google's Gemini, with Fast / Smart / Deep chat modes (3.5 Flash-Lite, 3.8 Flash, GPT-OSS 120B reasoning via Groq when configured, else 3.8 Flash + Deep reasoning).

**Live demo:** https://anvix-ai.vercel.app/

---

## What it is

ANVIX AI is an applied-AI platform for building software with large language models. It gives you **one chat interface**, staged generation workflows, workspaces to organize projects, and a dashboard to track activity.

The core idea is **prompt engineering as the product**: natural-language intent goes in, structured model-directed prompts turn it into architecture plans and working code.

## Features

### 💬 Chat — Fast / Smart / Deep modes

Chat offers named modes instead of raw model ids (`lib/chat-modes.ts`): **Fast** (Gemini 3.5 Flash-Lite, fallback 3.8 Flash), **Smart** (3.8 Flash, fallback 3.5 Flash-Lite), and **Deep** (GPT-OSS 120B reasoning via Groq when `GROQ_API_KEY` is configured, then GPT-OSS 20B, then Qwen 3.8 27B — else 3.8 Flash with high thinking and a structured plan–solve–check reasoning prompt, fallback 3.5 Flash-Lite) — all on free tiers, each mode falling back to its second model if the first fails before answering. The chain is `GROQ_DEEP_MODEL_CHAIN` in `lib/groq/config.ts` (note: its header comment still describes the older order and is stale — the constant is the authority). The thinking toggle maps onto Groq's `reasoning_effort` (Off→low, Fast→medium, Deep→high; all three chain models support it per Groq's own reasoning docs) — Groq leg only (Deep + key + no attachments); the Gemini leg maps the same toggle to `thinking_level` (Off→minimal/low, Fast→low, Deep→high, `lib/chat-modes.ts`). The Groq chain replaced the DeepSeek R1-distill on 2026-11-28 — Groq had shut it down on 2025-10-02 (per Groq's own deprecations page) and a live HTTP 400 `model_decommissioned` on 2026-11-28 proved it — model ids are checked against Groq's own deprecations page, never community lists. On the Gemini Deep path, Deep is agentic (`lib/chat/agentic-loop.ts`): it plans the question, runs up to 5 tool steps (live web search, Python code execution) on Flash-Lite, verifies the results, then streams the final answer with the verified brief as context — the plan/steps show live in the Thinking block, and any loop failure falls back to the plain Deep answer, never an error. The loop is skipped with attachments and does not run on the Groq leg (Groq stays one-shot). Web grounding is on by default (Google Search + URL Context, with a sources list under grounded answers; free tier: 5,000 searches/month) — note Groq has no grounding tools, so a Web-ON Deep request is answered by Groq ungrounded, and only falls back to a grounded Gemini answer if Groq fails. You can also attach up to 3 images (downscaled to ~768px in the browser) or PDFs (up to 3 MB) per message. The model registry (`lib/chat-models.ts`) keeps other providers visible but locked until their API keys and route wiring exist:

**Scaffolded in the UI** (visible but locked until their API keys are added — `lib/chat-models.ts`, every card `locked: true`):
- OpenAI: GPT-4.1, GPT-4o, o3
- Anthropic Claude: Opus, Sonnet, Haiku
- DeepSeek: Chat, Reasoner
- xAI: Grok, Grok Fast

Retired models are not offered: Gemini 2.5 Flash shut down 1 Dec 2026 (Google auto-routes it to 3.5 Flash-Lite), and Gemini 2.5 Flash-Lite and Gemini 2.0 Flash return 404 ("no longer available"). The build/agent chains fall back from 3.5 Flash-Lite to Gemini 3.8 Flash — both on the Gemini free tier.

Chat supports Markdown + GFM rendering and streaming responses (`/api/chat`, plain text by default or opt-in NDJSON events with `events: true`). Thinking text and sources are stored per message in Supabase (`messages.thinking`, `messages.sources`, migration 0002) and read back on reload — only the toggle choice (Off/Fast/Deep) lives in browser storage (`components/chat/ChatInput.tsx`).

### ✏️ Message actions — pin, regenerate, edit, export

- **Pin** — pin a message and it stays pinned across regenerates and reloads (the `pinned` flag is stored with the message in Supabase).
- **Regenerate** — ask for a fresh answer to the same prompt; the previous answer is kept as an alternate variant you can switch back to.
- **Edit** — edit your message and resend it; the turn is re-answered from the edited text.
- **Export** — download a chat as Markdown (`.md`) or plain text (`.txt`) from the browser, or export all chats as a ZIP (`lib/chat/chat-export.ts`).

### 🔍 Small live behaviours

- **Conversation pin vs message pin** — pinning a whole conversation (`ChatLayout.tsx`) is separate from pinning one message inside it.
- **Fork** — fork a conversation from any point (migration 0012: a fork is a new conversation row with the messages copied up to the fork point).
- **Generated images persist** — a generated image is stored with its message (`generated_image`, migration 0019), not just in the browser.
- **Find in chat, load earlier, rename, save as template** — find-in-chat (`lib/chat/find-in-chat.ts`), load-earlier-messages, conversation rename, and save-message-as-template all exist in the chat UI.
- **Grounding degrades, then cools down** — a grounding-degraded notice shows when grounding is unavailable, and a grounding 429 starts a 5-minute cooldown before the next grounded attempt (`lib/gemini/grounding.ts`).
- **Model-health cooldown** — a recently-429'd primary is skipped in favour of the fallback-first order (`app/api/chat/route.ts`).
- **Deep quota latch** — 2× 429s in 10 min latches Deep off the primary until the next 08:00 UTC reset, probing the primary every 10th request (`lib/chat/reasoning-quality.ts`).
- **Only 2 starters** — the starter catalogue is exactly 2 assistants (`lib/assistants.ts`); the rest of the picker is your saved + generated assistants.

### 🗂️ Organise — folders, tags, search

- **Folders** — put a chat in a folder and filter the sidebar by it (`FolderChips` in `components/chat/`; `normalizeFolderName` in `lib/chat-organization.ts`).
- **Tags** — lowercase tags stored with each conversation in Supabase (the `folder` and `tags` columns, migration 0012).
- **Search** — find a conversation from the sidebar search box (press `/` to focus it).

### ⚡ Delivery — paced reveal, deterministic answers, Compare, voice

- **Paced reveal** — streamed answers render at 60 chars per 100 ms tick (600 chars/s), so a burst arrives steadily instead of dumping at once (`lib/chat/paced-reveal.ts`).
- **Deterministic answers** — only for classifier-matched compute/trap shapes (`lib/chat/reasoning-quality.ts`): the exact answer is bound only for deterministic trap shapes (months, siblings, bat-ball), months from a hardcoded table enumerated by a Python step; other questions still go through the model. The Gemini Deep path runs only when the agentic loop runs, and a quota-guard-unhealthy Deep falls back to a Groq vote + verify (`app/api/chat/route.ts`).
- **Compare** — a side-by-side second answer to the same prompt, opt-in per message (`ComparePanel`); it answers through a free OpenRouter model and needs your own OpenRouter key, kept in your browser.
- **Voice dictation** — dictate instead of typing, via the mic button (`components/chat/DictationButton.tsx`, `lib/chat/dictation.ts`).

### ⏱️ Limits — caps that bite

- **Message variants are session-only** — regenerating keeps the previous answer as an alternate you can switch back to, but only until reload: variants are never written to Supabase, and regenerate is capped at 5 per conversation per session (`MAX_REGENERATES_PER_CONVERSATION`, `lib/chat/message-variants.ts`).
- **Compare is capped** — 5 compares/day per user, on top of OpenRouter's own 50/day per key. Default model `nvidia/nemotron-3.5-super-vl:free`, from a six-model free list; the route notes "Free providers may train on prompts" (`lib/openrouter.ts`, `app/api/compare/route.ts`).
- **Image + voice caps** — image generation 10/day (`IMAGE_DAILY_CAP`), TTS 5/day (`TTS_DAILY_CAP`) (`lib/daily-cap.ts`; `app/api/image/route.ts`, `app/api/tts/route.ts`).

### 🛠️ Generation workflows

- **Generate** (`/generate`) — describe an app and watch its files arrive one by one over SSE (`/api/build/stream`), with the classic one-shot endpoint (`/api/build`) as a manual option from the error state — never a silent fallback. Every project passes deterministic validation (broken JSON, duplicate paths, missing imports); a one-pass auto-fix repairs what it can, and repairable JSON comma mistakes are fixed deterministically before the project ships.
- **Workspace agent** (`/api/agent`, `/api/agent/stream`) — ask for edits in plain language; the agent's plan is validated, applied to the project in the workspace, and can be undone/redone. Edits that fail validation are retried, and quota/availability failures surface as honest 503s instead of misleading errors.
- **Sandbox** (`/api/sandbox`) — sandboxed execution route. It honestly reports "not available in this environment" on hosted deployments (it needs local Docker) and is not reachable from the UI.

### 📁 Workspaces & dashboard

- **Workspaces** — edit generated code, ask the agent for changes (with undo/redo), and export the whole project as a ZIP file.
- **Dashboard** — your cloud projects, synced per account.

### 🔔 Notifications — Telegram, web push, email

Telegram + web push + Resend email (`docs/notifications.md`); routes `app/api/notifications/{email,telegram}`, `app/api/push/{config,send,subscribe,unsubscribe}`, `app/api/telegram/webhook`; `lib/notify/`; tables `telegram_links`, `telegram_link_codes`, `push_subscriptions`.

### 🕐 Scheduled tasks

`scheduled_tasks` table (migration 0010, cron expression, timezone default Asia/Kolkata, channels in_app/telegram/push); `app/api/tasks/`; `components/settings/ScheduledTasksSection.tsx`.

### 🔗 Share links

Tables `shares`, `share_comments`, `share_reports`; `app/share/[token]/`, `app/api/share/[token]/`; `SUPABASE_SERVICE_ROLE_KEY` is required or sharing 503s. (The old `share_links` system was dropped by migration `0029_drop_dead_share_links_system.sql` — it is not a live table.)

### 🧠 Memories

`memories` table (migration 0001); `app/api/memory/extract`, `lib/memory.ts`; memories feed the chat system prompt (`buildSystemPrompt`).

### 🗂️ Spaces

`spaces` table with instructions (migration 0003); `components/chat/SpacesSection.tsx`; `app/api/spaces/`; space instructions ride in the chat system prompt.

### 📝 Prompt templates

`user_prompt_templates` table; `components/chat/TemplatePicker.tsx`; `components/ai/PromptEditor.tsx`.

### 🔑 Bring your own key (BYOK)

`user_api_keys` table; `app/api/byok/route.ts`; `lib/byok/` (Gemini provider); `components/settings/ApiKeysPanel.tsx`; keys AES-256-GCM-encrypted.

### 🌐 Public API (v1)

`app/api/v1/chat`, `app/api/v1/keys`; `api_keys` table; keys prefixed `anvix_live_` (`lib/api-keys.ts`); `docs/public-api.md`. Note: in-app BYOK has landed (above), but `/api/v1/chat` still draws on the app's shared Gemini key under strict per-key/global caps — the BYOK tie-in for the public API is not wired yet, so the caps stay.

### 🎙️ Voice chat (Gemini Live)

Distinct from dictation: `components/voice/VoiceChatButton.tsx`; `app/api/live/token/`; `lib/live/` (primary `gemini-3.8-live`); ephemeral token, the app key never reaches the browser.

### 🔌 MCP — server and client

**Server:** `app/api/mcp/route.ts` (tools `anvix_chat`, `anvix_calendar_today`, `anvix_calendar_create`); `lib/mcp/server.ts`. Other MCP clients can call ANVIX with a Supabase session token or an ANVIX API key.

**Client (connected tools, Phase 1 — GitHub read-only):** Settings → Integrations connects GitHub's hosted MCP server in read-only mode (`https://api.githubcopilot.com/mcp/readonly`, the only allow-listed server — no custom URLs, no local/stdio servers, no write tools). In Deep mode, GitHub-looking questions run the agentic loop with a curated subset of 10 read tools (repo/file read, code search, issues, pull requests, commits — `lib/mcp/registry.ts`, `lib/mcp/client.ts`); step rows in the answer show each tool call that actually ran, and any tool failure falls back to the plain Deep answer with a one-line note. Auth: a pasted fine-grained PAT (stored AES-256-GCM-encrypted in `mcp_connections`, migration 0038; the connections API returns only `hasPat`/`patLast4`, never the token) wins, otherwise the existing GitHub OAuth cookie token is reused server-side. Tool output enters the brief framed as untrusted data; the audit log (`mcp_tool_calls`) stores tool name + outcome + duration only — never arguments or results. Routes: `app/api/mcp/connections/`, `app/api/mcp/client/tools`. Full notes: `docs/integrations.md`.

### 🔬 Research runs

`research_runs` table (migration 0013); `app/api/research/`; `components/settings/PastResearchRuns.tsx`; `components/chat/ResearchPanel.tsx`.

### 📅 Google Calendar

`google_connections` table (migration 0001, encrypted tokens); `app/api/integrations/google/`, `app/api/calendar/{ask,events}`; `app/calendar/page.tsx`; `docs/google-calendar-setup.md`.

### 🐙 GitHub integration

`app/api/github/{auth,callback,disconnect,export,import,repos,status}`; `components/github/GitHubPanel.tsx`; `lib/github/`.

### 👤 Account, settings & usage

Account deletion (`lib/account-deletion.ts`, `DeleteAccountSection.tsx`); display name + custom instructions (up to 4000 chars, `profiles.custom_instructions`, `app/settings/page.tsx`); `components/chat/ModelGuide.tsx`; follow-ups (`app/api/followups/route.ts`, `FollowUpChips.tsx`); usage dashboard (`app/api/usage/route.ts`, `app/dashboard/page.tsx`, `usage_events`/`usage_ledger`).

### 🔐 Full app shell

Supabase authentication (email + password, with password reset) with per-user cloud sync for chats and generated projects — plus per-user settings and a pricing page. Sign-in is required: there is no guest mode, and there is no "Continue with Google" button — the Google provider is deliberately OFF in Supabase.

### 🎯 Personalisation — inferred from your own chats

ANVIX learns from what you actually do — never from a fixed list. Labels and topics are inferred from your own chats only (`lib/personalisation.ts`, `lib/personalisation-signals.ts`); there is no profession list or preset profile anywhere.

- **Dynamic home chips** — the home slate mixes your recent topics and "Continue" items with the standard templates, re-ranked fresh every session.
- **Relevant assistants first** — the AssistantPicker ranks starters by label relevance, but your selected starter is never hidden and no-match falls back to the full list (`lib/assistant-relevance.ts`); there are only 2 starters (`lib/assistants.ts`). Your saved assistants are always shown.
- **"For you" assistants** — a once-a-day inference run proposes up to 2–3 assistants built from your own chats and labels, shown in a "For you" section above the catalogue. Dismiss one (delete it on `/assistants` — there is no dismiss × in the picker) and that exact name is never proposed again.
- **Transparency + Clear** — the Personalise panel shows what was inferred and why; Clear wipes the local signal store (including the bandit ledger, chip dismissals and rotation memory), the cached labels, the profile's `inferred_interests`/`personalisation_counts`, and the cloud `ranking_arm_stats` — but NOT `dismissed_generated_assistants` rows and NOT the seed-attribution key `anvix-personalisation-seed-v1`, and it stamps `interests_updated_at` to now, so inference is blocked for 24 h after a Clear.

#### How it is stored — one key per user, fail closed

- The local signal store lives under `anvix-personalisation-counts-v1:<userId>` — one key per user (`lib/personalisation-signals.ts`). The store is bound to the signed-in user on every render; unbound reads return an empty store and unbound writes do nothing, so one account's taps and topics can never leak into another account's ranking on a shared browser. Old payloads under the bare key are never read.
- Sign-out clears both the inferred-labels cache and the signal store, then unbinds — and re-arms the once-per-session inference trigger for the next user. This is the shared sign-out path, so it holds for every sign-out button in the app.

#### Generated assistants — how a "For you" assistant is born

- At most once a day, the inference run (`/api/personalisation/infer`, `lib/personalisation-inference.ts`) reads your own chats and labels and proposes up to 2–3 assistants from them. Proposals are stored in the `assistants` table with an `origin` marker (migration 0024), which is what lets the picker show them in the "For you" section.
- Dismissing one — deleting the generated assistant on `/assistants` (`app/assistants/page.tsx`) — writes its normalised name (trimmed, lowercased, whitespace collapsed) to `dismissed_generated_assistants`, and the proposer excludes dismissed names. The match is exact on the normalised name only, so a reworded name (the same idea spelled differently) can still be re-proposed.

```mermaid
flowchart LR
    CHATS["Your chats<br/>conversations + messages"] --> SIG["Signals — lib/personalisation-signals.ts<br/>topics, taps, counts per user"]
    CHATS --> INF["Inference — /api/personalisation/infer<br/>at most once a day (24 h cooldown)<br/>reads your messages from Supabase directly"]
    INF --> LAB["Labels — profiles.inferred_interests<br/>your words only, no fixed list"]
    SIG --> CHIPS
    SIG --> FILT
    LAB --> CHIPS["Dynamic home chips<br/>recent topics + Continue items"]
    LAB --> FILT["Assistant filtering — lib/assistant-relevance.ts<br/>relevant iff matchScore ≥ 0.5"]
    INF --> GEN["Generated assistants — up to 2–3<br/>stored in assistants with origin marker"]
    GEN --> FORYOU["For you section<br/>above the catalogue"]
    FILT --> PICK["AssistantPicker<br/>relevant first · Show all toggle"]
    LAB --> PANEL["PersonalisePanel<br/>shows what was inferred + why"]
    PANEL --> CLEAR["Clear — wipes labels, signals,<br/>profile copy + cloud arm stats<br/>but NOT dismissed names / seed key<br/>inference blocked 24 h"]
    DIS["Delete a For you assistant on /assistants<br/>→ dismissed_generated_assistants (normalised name)<br/>→ exact name never proposed again"] -.-> GEN
```

Cold start (no chats yet) means no labels — the home slate is the standard templates and the picker shows the full catalogue, with nothing hidden.

### 📈 Learned ranking (RL) — home chips learn from your taps

The home-chip order is learned with a Thompson-sampling bandit (`lib/ranking-bandit.ts`, `lib/ranking-bandit-sync.ts`) — each chip is an arm with a Beta(α, β) belief, sampled when the slate is ranked. This is **not LLM fine-tuning**: no model weights change; only the ranking of the existing templates is learned.

- **P1 (log-only) and P2 (ranking switch) are both live.** P1 recorded taps and follow-throughs without changing the order; P2 blends the learned term into the home slate.
- **Your data only, past a gate** — the bandit switches on only for your own data past ≥100 chip impressions AND ≥10 taps; below that, pure rule ranking applies. A stable 50/50 cohort split by user-id hash decides who gets the bandit order.
- **Kill-switch** — `BANDIT_ENABLED` in `lib/ranking-bandit.ts` turns the learned ranking off for everyone, reverting to pure rules. Learned stats decay over 14 days and sync to the cloud, restoring on sign-in.

```mermaid
flowchart LR
    SLATE["Home slate — up to 8 chips<br/>6 static + up to 2 dynamic<br/>dynamic chips are not bandit arms<br/>lib/personalisation.ts freshRank"] --> SHOW["Chip shown<br/>recordArmShown → impression +1"]
    SHOW --> USER{"What you do"}
    USER -->|tap| TAP["Tap — success +1.0"]
    USER -->|2nd message in 24 h| FT["Follow-through — success +1.0 extra"]
    USER -->|dismiss| DIS["Dismiss — failure +1.0"]
    USER -->|ignore| IGN["Ignore — failure +0.1"]
    TAP --> ARM["Arm stats — Beta(α, β)<br/>lib/personalisation-signals.ts"]
    FT --> ARM
    DIS --> ARM
    IGN --> ARM
    ARM --> DECAY["Decay — τ = 14 days<br/>applied at read time"]
    DECAY --> SYNC["Sync — lib/ranking-bandit-sync.ts<br/>ranking_arm_stats · restore on sign-in"]
    SYNC --> GATE{"Gate + cohort?<br/>≥100 impressions AND ≥10 taps<br/>+ bandit cohort (user-id hash)"}
    GATE -->|yes| BLEND["Blend — scoreItem − countScore + banditTerm<br/>cap 2.0 applies to banditTerm alone<br/>lib/ranking-bandit.ts"]
    GATE -->|no| RULES["Pure rule ranking"]
    BLEND --> SLATE
    RULES --> SLATE
    KILL["Kill-switch — BANDIT_ENABLED = false<br/>reverts everyone to pure rules"] -.-> BLEND
```

### 📚 Retrieval (RAG) — your documents, embedded with Gemini

- **Embeddings** — `gemini-embedding-001` via the `@google/genai` SDK (`lib/rag/embed.ts`), 768 dimensions, asserted on every call. The old `text-embedding-004` was shut down by Google on 2026-01-14 (every call 404'd), so RAG never worked before this fix.
- **Retrieval** — chat retrieval calls `match_rag_chunks` with the current space as a filter (`lib/rag/retrieve.ts`). Migration 0025 (`supabase/migrations/0025_rag_match_space_filter.sql`, applied live) filters by space *inside* the database function and raises the candidate clamp from 20 to 100 — in-scope chunks ranked below the old global top 20 used to be dropped before the code-side filter ever saw them. The code-side space filter stays as defence in depth.

## How it works

```mermaid
flowchart TB
    User([You — plain language]) --> UI["Next.js 16 App Router · React 19<br/>/chat · /generate · /workspace · /assistants · /settings"]
    UI --> CL["components/chat/ChatLayout<br/>ChatSidebar · ThreadRow · AssistantPicker · MessageActions"]
    UI --> PP["components/personalisation/PersonalisePanel<br/>transparency + Clear"]
    CL --> API["API routes — chat + build<br/>/api/chat · /api/build · /api/agent · /api/generate"]
    CL --> RAG["API routes — documents<br/>/api/rag/documents · /api/rag/documents/[id]"]
    CL --> PER["API routes — personalisation<br/>/api/personalisation/infer"]
    CL --> ACC["API routes — account<br/>/api/usage · /api/byok · /api/compare"]
    API --> MODES["lib/chat-modes.ts<br/>Fast · Smart · Deep"]
    MODES --> GEM["lib/gemini/fallback.ts<br/>3.5 Flash-Lite → 3.8 Flash"]
    MODES --> GROQ["lib/groq/config.ts<br/>GPT-OSS 120B → 20B → Qwen 3.8 27B"]
    GEM --> LOOP["lib/chat/agentic-loop.ts<br/>plan → act (≤5 steps) → verify"]
    LOOP --> PACE["lib/chat/paced-reveal.ts<br/>60 chars / 100 ms tick = 600 chars/s"]
    API --> GEN["lib/gemini + lib/project/<br/>validate · auto-fix · ZIP export"]
    RAG --> EMB["lib/rag/embed.ts<br/>gemini-embedding-001 · 768 dims"]
    EMB --> RET["lib/rag/retrieve.ts<br/>match_rag_chunks + space filter"]
    PER --> INF["lib/personalisation-inference.ts<br/>once-a-day labels + assistants"]
    PER --> BAND["lib/ranking-bandit.ts<br/>Thompson sampling · gate 100/10"]
    BAND --> SYNC["lib/ranking-bandit-sync.ts<br/>cloud sync · restore on sign-in"]
    CL --> CLOUD["lib/supabase/cloud.ts<br/>chat + project sync"]
    GEN --> WS["Workspace<br/>validate · auto-fix · undo/redo · ZIP"]
    WS --> CLOUD
    PP --> SIG["lib/personalisation-signals.ts<br/>per-user store · fail closed"]
    CLOUD --> DB[("Supabase Postgres + RLS<br/>profiles · conversations · messages<br/>assistants · ranking_arm_stats<br/>user_prompt_templates")]
    RET --> DB
    INF --> DB
    SYNC --> DB
    SIG --> DB
```

Sign-in is required — there is no guest mode, so every path above runs as a signed-in user against that user's own rows (RLS). The browser keeps much more than personalisation caches in localStorage: a full project copy (`anvix.generatedProject`), your OpenRouter key (`anvix-openrouter-key`), the BYOK flag (`anvix:useOwnKey`), assistant selection (`anvix-chat-assistant`), the mode/thinking/web/research toggles, the landing prompt (sessionStorage), the agent prompt, the generate prefill, legacy guest chats (read once for migration) and the sign-in nudge dismissal (`anvix-signin-nudge-dismissed`) — alongside the per-user personalisation caches; chats and projects live in Supabase.

Retry behaviour in `lib/gemini/fallback.ts` is narrower than "retry then fall back": the only retry loop is the BUILD path (`generateProjectTextWithFallback`), which retries the SAME model only on a timeout and otherwise moves to the next model after one attempt; the single-shot `generateProjectText` makes one attempt. Chat races the primary against the fallback (`app/api/chat/route.ts`) instead of retrying in a loop.

### How a chat message flows

```mermaid
flowchart LR
    You([You type a message]) --> MODE["Mode — lib/chat-modes.ts<br/>Fast · Smart · Deep"]
    MODE --> CHAT["POST /api/chat<br/>plain text, or NDJSON events<br/>with events: true"]
    CHAT --> GEM["Gemini leg — lib/gemini/fallback.ts<br/>3.5 Flash-Lite → 3.8 Flash"]
    CHAT --> GROQ["Groq leg (Deep) — lib/groq/config.ts<br/>GPT-OSS 120B → 20B → Qwen 3.8 27B"]
    GEM --> LOOP["Deep only, Gemini only<br/>lib/chat/agentic-loop.ts<br/>PLAN → ACT (≤5 steps) → VERIFY → ANSWER"]
    LOOP --> TOOL["Tools — search (web) + compute (Python)<br/>15 s per step, then verified brief"]
    GROQ --> STREAM["Streamed answer"]
    TOOL --> STREAM
    GEM --> STREAM
    STREAM --> PACE["lib/chat/paced-reveal.ts<br/>60 chars / 100 ms = 600 chars/s"]
    PACE --> SYNC["lib/supabase/cloud.ts<br/>messages sync to Supabase"]
    CHAT --> USE["Usage written through<br/>to usage_events immediately"]
```

The agentic loop runs only on the Gemini Deep path — never on the Groq leg (Groq stays one-shot) — and is skipped when the message has attachments. Any loop failure falls back to the plain Deep answer, never an error.

### Data model — Supabase (apply all migrations in `supabase/migrations/` in order)

```mermaid
flowchart TB
    AUTH[("auth.users<br/>Supabase Auth")]
    PROF["profiles<br/>id → auth.users · display_name<br/>inferred_interests · personalisation_counts"]
    CONV["conversations<br/>id · user_id → auth.users<br/>folder · tags"]
    MSG["messages<br/>id · conversation_id → conversations<br/>user_id → auth.users · pinned"]
    PROJ["projects<br/>id · user_id → auth.users"]
    SPACE["spaces<br/>id · user_id → auth.users"]
    DOC["rag_documents<br/>id · space_id → spaces"]
    CHUNK["rag_chunks<br/>id · document_id → rag_documents<br/>content · embedding vector(768)"]
    ASST["assistants<br/>id · owner_id → auth.users<br/>origin marker (0024)"]
    TPL["user_prompt_templates<br/>id · owner_id → auth.users<br/>source_message_id (0023)"]
    ARM["ranking_arm_stats<br/>PK (user_id, surface, arm_id)<br/>successes · failures · impressions · taps"]
    DIS["dismissed_generated_assistants<br/>PK (user_id, name)"]
    AUTH --> PROF
    AUTH --> CONV
    CONV --> MSG
    AUTH --> PROJ
    AUTH --> SPACE
    SPACE --> DOC
    DOC --> CHUNK
    AUTH --> ASST
    AUTH --> TPL
    AUTH --> ARM
    AUTH --> DIS
```

Every table has row-level security; writes are own-rows only, but reads have public/share exceptions (e.g. `assistants` has an `assistants: public read` policy, `is_public = true`, migration 0001; shared content is read through the share-token route, not direct table reads). Also in the same database (not drawn): `memories`, `shares` (+ `share_comments`, `share_reports`), `api_keys`, `google_connections`, `research_runs`, `push_subscriptions`, `telegram_links`, `telegram_link_codes`, `scheduled_tasks`, `assistant_files`, `custom_assistants`, `space_conversations`, `usage_ledger`, `user_api_keys`, `mcp_connections`, `mcp_tool_calls`. (The dead `share_links` table was dropped by migration 0029.)

## Tech stack

| Layer | Choice |
|---|---|
| Framework | Next.js 16 (App Router) · React 19 · TypeScript |
| Styling | Tailwind CSS v4 · shadcn/ui · Framer Motion · lucide-react |
| AI | Gemini via `@google/generative-ai` (chat, build, agent — 3.5 Flash-Lite primary, 3.8 Flash fallback) · Groq (Deep reasoning chain: GPT-OSS 120B → 20B → Qwen 3.8 27B) · `@google/genai` (RAG embeddings, `gemini-embedding-001`, + Gemini Live voice via `/api/live/token`). Known debt: `@google/generative-ai` is Google's legacy/deprecated SDK line and still carries most call sites beside the newer `@google/genai`; migrating it is deferred code work — do not add new call sites on the legacy SDK. |
| Data | Supabase (Auth + Postgres + RLS) for accounts and cloud sync · browser localStorage for per-user personalisation caches and display data |
| Tests | Node test runner (`npm test`) — recount any time with `npm test`; the runner's own summary line is the authority (1,395 passing, 0 failing at the 2026-12-31 audit; the number drifts as tests are added, so do not quote it without re-running) |

## Getting started

```bash
npm install
npm run dev      # http://localhost:3000
npm run build    # production build
npm test         # node test suite (runner summary = test count)
npm run lint     # eslint
npm run typecheck # tsc --noEmit
npm run smoke    # post-deploy smoke check (scripts/smoke-check.mjs)
```

Node ≥ 22.6 is required (`engines` in `package.json`; CI runs Node 24) — the test script uses `--experimental-strip-types`, which older Node does not have.

Testing honesty: most `lib/` tests are behaviour tests, but many `app/`/`components/`/migration tests pin source/SQL text instead of executing handlers or SQL (2026-12-31 audit classification: 93 behaviour / 15 mixed / 82 source-pin of 191 files). `tests/route-handlers.test.ts` behaviour-tests critical route handlers (auth gate, MCP connections, account deletion) by bundling the real handler with mocked dependencies; component/UI behaviour tests (jsdom/testing-library) do not exist yet. `npm run test:coverage` prints Node's built-in coverage report.

Create `.env.local` before running. Verified variables:

```bash
# Required — Google Gemini API key (chat + generation)
GEMINI_API_KEY=...

# Optional — Groq key for Deep-mode reasoning (free, no card).
# Without it, Deep uses Gemini 3.8 Flash + reasoning prompt.
GROQ_API_KEY=...

# Required for sign-in + cloud sync (there is no guest mode):
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=

# Optional — your-own-key encryption. 32 random bytes, base64, is the recommendation, not a requirement: any string ≥16 chars is accepted and SHA-256-derived (`lib/byok/crypto.ts`).
# Without it, BYOK keys cannot be stored.
BYOK_ENCRYPTION_KEY=...
```

Supabase is required (sign-in is required, there is no guest mode): add `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` to `.env.local`, apply **all** migrations in `supabase/migrations/` in filename order (0001 through the latest file present — 0038 at the 2026-12-31 audit, with newer migrations added by later lanes; see `supabase/README.md`) once in the Supabase SQL editor (profiles, conversations, messages, projects with row-level security), and add your deployment URL under Authentication → URL Configuration in the Supabase dashboard.

Deploying: automatic Git deployments are OFF (`vercel.json`: `git.deploymentEnabled: false`) — pushing to `main` does not deploy. Create a deployment manually (Vercel dashboard or API) once per finished lane, then check it is READY before calling it live, and run `npm run smoke` (post-deploy checks against the live URL; see `scripts/smoke-check.mjs`).

Local-dev kill-switches (documented in `.env.example`; never set these in production — they silently change Deep-mode behaviour): `ANVIX_DISABLE_GROQ=1` skips the Groq phase, `ANVIX_FORCE_QUOTA_UNHEALTHY=1` trips the Deep quota guard, `ANVIX_DISABLE_R6_BUFFERED_DEEP=1` disables the buffered-Deep path (`lib/chat/reasoning-quality.ts`).

License: MIT (see `LICENSE`). `package.json` also sets `"private": true`, which only blocks publishing to npm — it does not restrict reuse of the code under the MIT grant.

## Project structure

Key areas (not exhaustive — see the repo for the full tree):

```
app/
├── api/
│   ├── agent/        # agent interactions (+ /stream for SSE streaming, returns the edited project)
│   ├── build/        # build pipeline (with fallback + tests)
│   ├── chat/         # chat completions
│   ├── generate/     # generation flows
│   ├── rag/          # document ingest + retrieval
│   ├── personalisation/ # labels inference only (infer/); arm-stats sync is client-side lib/ranking-bandit-sync.ts, no route
│   ├── usage/        # usage counters
│   ├── byok/         # your-own-key management
│   ├── compare/      # second-answer comparison
│   ├── sandbox/      # sandboxed execution
│   └── account/ · assistants/ · calendar/ · followups/ · github/ · image/ · integrations/ · live/ · mcp/ · memory/ · models/ · notifications/ · push/ · research/ · share/ · spaces/ · tasks/ · telegram/ · tts/ · user-keys/ · v1/  # also present
├── assistants/     # assistant library pages
├── auth/           # authentication pages
├── calendar/       # calendar page (lists events, answers date questions)
├── chat/           # chat UI
├── dashboard/      # usage dashboard
├── generate/       # generation UI
├── pricing/        # pricing page
├── settings/       # per-user settings
├── workspace/      # workspaces
├── privacy/        # privacy page
├── terms/          # terms page
└── share/          # shared-link viewer
lib/
├── chat/           # modes, paced reveal, deterministic traps, agentic loop
├── gemini/         # Gemini client, streaming generation, auto-fix, grounding
├── groq/           # Deep chain config (GROQ_DEEP_MODEL_CHAIN)
├── rag/            # embeddings (gemini-embedding-001), retrieval
├── personalisation*.ts # labels, signals, inference, dynamic ranking
├── ranking-bandit*.ts  # Thompson-sampling bandit + cloud sync
├── generated-assistants.ts # "For you" proposals + dismissed store
├── supabase/       # Supabase client + cloud sync (client.ts, cloud.ts)
├── byok/           # own-key encryption + resolution
├── project/        # project domain logic (validation, JSON repair, ZIP export)
├── rate-limit.ts   # request rate limiting (in-memory, per instance)
├── api-keys.ts    # public API keys (anvix_live_ prefix)
├── crypto/        # user-keys crypto
├── daily-cap.ts   # daily caps (image, TTS, Compare)
├── github/        # GitHub OAuth + export/import
├── google/        # Google Calendar
├── live/          # Gemini Live voice
├── memory.ts      # memories
├── notify/        # notifications
├── openrouter.ts  # OpenRouter free-model Compare
└── utils.ts
components/
├── chat/           # ChatLayout, ChatSidebar, AssistantPicker, MessageActions, ComparePanel, FolderChips
├── personalisation/ # PersonalisePanel (transparency + Clear)
├── voice/          # voice chat button
├── settings/       # settings art (monogram avatar — no photo upload)
├── ai/            # PromptEditor
├── github/        # GitHubPanel
└── ui/ layout/ generate/ workspace/ assistants/ ...  # shared UI
supabase/
├── migrations/     # apply ALL files in filename order (0001 → latest)
└── README.md       # the migration chain
```

Also in the repo: `docs/` (google-calendar-setup.md, integrations.md, notifications.md, public-api.md) and PWA support (`app/sw.ts`, `app/serwist/`, `app/manifest.ts`).

## Roadmap

Done — live on `main`:

- [x] RAG that works — `gemini-embedding-001` (768 dims) replaced the shut-down `text-embedding-004`; per-space retrieval filter (migration 0025).
- [x] Personalisation — behaviour-inferred labels, dynamic chips, per-user assistant filtering, generated "For you" assistants.
- [x] Learned ranking — Thompson-sampling bandit over home chips (P1 log-only, P2 ranking switch), per-user data gate, kill-switch.
- [x] A second verified-live Gemini model in the chains (3.8 Flash and 3.5 Flash-Lite both answer live).
- [x] Side-by-side comparison — Compare gives a second answer per message (needs your own OpenRouter key).

Planned (no dates):

- [ ] Unlock OpenAI, DeepSeek, and xAI providers (UI already scaffolded — needs keys + route wiring). Note: Deep mode previously used a DeepSeek model — the R1-distill via Groq, wired in the groq-r1-deep lane (2026-11-27) — but Groq decommissioned it on 2025-10-02 and the chain is now GPT-OSS 120B → 20B → Qwen 3.8 27B; the roadmap item is about the remaining scaffolded providers, not Deep reasoning.
- [ ] Runnable in-browser preview for generated projects (today the preview is a placeholder)
- [ ] Inspectable/editable prompt pipeline per generation stage

Decision-gated (needs a call first, no dates):

- [ ] Server-side usage caps backend (usage caps are display-only today; rate limits live in memory, per server instance)
- [ ] /calendar full build (the page already lists events and answers date questions; the full build is undecided)
- [ ] Profile-photo upload (avatar is a monogram today; no upload path exists)
- [ ] Pricing page content (the page already lists three tiers — Launch / Accelerate / Enterprise, all Free; paid tiers undecided — no invented tiers)
