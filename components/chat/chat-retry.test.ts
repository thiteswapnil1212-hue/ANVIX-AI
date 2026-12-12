import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// P0b retry fallback (2026-12-01): a stream that ends with no
// assistant text must never leave a stuck Thinking box — the user
// gets "The answer didn't arrive — tap to retry" and Retry resends
// the same prompt through the existing send path.
//
// No jsdom in this suite, so the browser probe is the real proof;
// these tests pin the mechanism the probe verifies, so a later edit
// cannot silently break it.
const chatLayout = readFileSync(
  new URL("./ChatLayout.tsx", import.meta.url),
  "utf8"
);
const messageList = readFileSync(
  new URL("./MessageList.tsx", import.meta.url),
  "utf8"
);
const bubble = readFileSync(
  new URL("./ChatMessageBubble.tsx", import.meta.url),
  "utf8"
);
const chatState = readFileSync(
  new URL("../../lib/chat/chat-state.ts", import.meta.url),
  "utf8"
);

test("chat retry: empty completion commits the retry message, not a dead error string", () => {
  assert.ok(
    chatLayout.includes(
      'const EMPTY_COMPLETION_RETRY_TEXT =\n  "The answer didn\'t arrive — tap to retry"'
    ),
    "ChatLayout must define the retry text verbatim"
  );
  assert.ok(
    chatLayout.includes(
      'commitStreaming(EMPTY_COMPLETION_RETRY_TEXT, "error")'
    ),
    "the no-text catch branch must commit the retry text with status 'error'"
  );
  assert.ok(
    !chatLayout.includes("commitStreaming(\n        partial.trim()"),
    "the old ternary that committed the raw error string must be gone"
  );
});

test("chat retry: stream end without a done event is the same retry case", () => {
  assert.ok(
    chatLayout.includes("let doneEventReceived = false;"),
    "handleSend must track whether a done event arrived"
  );
  assert.ok(
    chatLayout.includes("doneEventReceived = true;"),
    "applyEvent must record the done event"
  );
  assert.ok(
    chatLayout.includes("doneEventReceived,"),
    "the catch must log whether the stream closed cleanly, so a vanished stream is diagnosable"
  );
  assert.ok(
    chatLayout.includes('throw new Error("AI returned an empty response.");'),
    "the empty-response throw still routes through the catch into the retry branch"
  );
});

test("chat retry: commitStreaming carries the status onto the message", () => {
  assert.ok(
    chatLayout.includes('status?: Message["status"]'),
    "commitStreaming must accept an optional status"
  );
  assert.ok(
    chatLayout.includes("...(status ? { status } : {}),"),
    "commitStreaming must set the status on the committed message"
  );
  assert.ok(
    chatState.includes('status?: "sending" | "sent" | "error";'),
    "ChatMessage must carry the delivery status"
  );
});

test("chat retry: partial text still commits with the interrupted note", () => {
  assert.ok(
    chatLayout.includes(
      "[Response interrupted. Please try again.]"
    ),
    "a stream that delivered partial text must keep the interrupted note, not the retry text"
  );
});

test("chat retry: Retry resends the same prompt through the existing send path", () => {
  assert.ok(
    chatLayout.includes("const handleRetryMessage = useCallback("),
    "ChatLayout must define the retry handler"
  );
  assert.ok(
    chatLayout.includes("const promptMessage = list[index - 1];"),
    "retry must take the user message directly before the failed assistant message"
  );
  assert.ok(
    chatLayout.includes('promptMessage.role !== "user"'),
    "retry must refuse when the preceding message is not the user prompt"
  );
  assert.ok(
    chatLayout.includes(
      "void handleSend(promptMessage.content, options, { isResend: true });"
    ),
    "retry must call the existing send path with the same prompt — no second send path"
  );
  assert.ok(
    chatLayout.includes("isResend: true"),
    "RL P1: a retry re-sends an existing turn, so it is flagged as a resend and never counts as follow-through evidence"
  );
  assert.ok(
    chatLayout.includes(
      "sendOptionsByAssistantIdRef.current.get(assistantMessageId)"
    ),
    "retry must reuse the failed turn's own send options"
  );
  assert.ok(
    chatLayout.includes(
      "sendOptionsByAssistantIdRef.current.set(\n      assistantMessageId,\n      options\n    )"
    ),
    "handleSend must store each turn's options keyed by its assistant message id"
  );
  assert.ok(
    chatLayout.includes(
      "sendOptionsByAssistantIdRef.current.delete(assistantMessageId);"
    ),
    "answered turns must drop their retry entry"
  );
});

test("chat retry: onRetry threads from ChatLayout through MessageList to the bubble", () => {
  assert.ok(
    chatLayout.includes("onRetryMessage={handleRetryMessage}"),
    "ChatLayout must pass the retry handler to MessageList"
  );
  assert.ok(
    messageList.includes("onRetryMessage?: (messageId: string) => void;"),
    "MessageList must accept the retry handler"
  );
  assert.ok(
    messageList.includes("onRetryMessage={onRetryMessage}"),
    "MessageList must pass the handler to MessageRow"
  );
  assert.ok(
    messageList.includes("status={message.status}"),
    "MessageRow must pass the message status to the bubble"
  );
  assert.ok(
    messageList.includes("() => onRetryMessage(message.id)"),
    "MessageRow must bind retry to its own message id"
  );
});

test("chat retry: bubble renders Retry only for failed assistant messages", () => {
  assert.ok(
    bubble.includes('status === "error" && onRetry'),
    "the Retry button must render only for status 'error' with a handler"
  );
  assert.ok(
    bubble.includes('aria-label="Retry sending this prompt"'),
    "the Retry button must be labelled for assistive tech"
  );
  assert.ok(
    bubble.includes("min-h-11") || bubble.includes('size="lg"'),
    "the Retry button must keep the 44px hit area (min-h-11, or Button size=\"lg\" which is h-11)"
  );
  assert.ok(
    bubble.includes("isAssistant && status"),
    "Retry must never render on a user message"
  );
});
