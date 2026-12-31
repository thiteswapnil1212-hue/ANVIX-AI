"use client";

import { useEffect, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Scale } from "lucide-react";
import { OPENROUTER_FREE_MODELS } from "@/lib/openrouter";
import {
  CompareError,
  getStoredOpenRouterKey,
  requestCompare,
  saveStoredOpenRouterKey,
  type CompareResult,
} from "@/lib/compare-client";
import { useAuth } from "@/components/auth/AuthProvider";
import { Button } from "@/components/ui/button";
import { TextInput } from "@/components/ui/text-input";

/**
 * Side-by-side second answer, opt-in per message.
 *
 * Demo lane, BYOK only: the user pastes their own free OpenRouter
 * key (openrouter.ai/keys — free, no card), kept in this browser
 * only. No key → the panel honestly says a key is needed; ANVIX
 * never burns the shared 50 requests/day. Free providers may train
 * on prompts, and only ~half of free models answer on a given day —
 * both are stated on the panel, not hidden.
 */
export default function ComparePanel({ prompt }: { prompt: string }) {
  const { user } = useAuth();
  const [key, setKey] = useState(getStoredOpenRouterKey);
  // Audit C3: the stored key is per-user bound — re-read on user
  // change so an SPA account switch never shows (or sends) the
  // previous account's key.
  const compareUserId = user?.id ?? null;
  useEffect(() => {
    void (async () => {
      setKey(getStoredOpenRouterKey());
    })();
  }, [compareUserId]);
  const [model, setModel] = useState(OPENROUTER_FREE_MODELS[0]?.id ?? "");
  const [result, setResult] = useState<CompareResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsKey, setNeedsKey] = useState(false);
  const [loading, setLoading] = useState(false);

  const modelLabel =
    OPENROUTER_FREE_MODELS.find((entry) => entry.id === model)?.label ??
    model;

  async function handleCompare() {
    const trimmedKey = key.trim();
    if (!trimmedKey) {
      setNeedsKey(true);
      setError(
        "Add your free OpenRouter key first — compare has no shared key to fall back on."
      );
      return;
    }

    setLoading(true);
    setError(null);
    setNeedsKey(false);
    saveStoredOpenRouterKey(trimmedKey);

    try {
      const answer = await requestCompare(prompt, model, trimmedKey);
      setResult(answer);
    } catch (caught) {
      if (caught instanceof CompareError) {
        setError(caught.message);
        setNeedsKey(caught.needsKey);
      } else {
        setError("Compare failed. Please try again.");
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mt-3 rounded-xl border border-line bg-fill-soft px-3 py-3">
      <p className="flex items-center gap-2 text-xs font-semibold text-zinc-300">
        <Scale className="h-4 w-4 text-gold" aria-hidden="true" />
        Compare with a second model
        <span className="rounded-full border border-line bg-fill px-2 py-0.5 text-xs font-medium text-zinc-400">
          Demo lane · your key
        </span>
      </p>

      {result ? (
        <div className="mt-3">
          <p className="text-xs font-medium uppercase tracking-[0.12em] text-zinc-400">
            Second answer — {modelLabel}
          </p>
          <div className="mt-1.5 whitespace-pre-wrap break-words text-sm leading-6 text-zinc-300">
            <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml>
              {result.content}
            </ReactMarkdown>
          </div>
          {result.note ? (
            <p className="mt-2 text-xs leading-5 text-zinc-400">
              {result.note}
            </p>
          ) : null}
          <Button variant="link"
            type="button"
            onClick={() => {
              setResult(null);
              setError(null);
            }}
            className="h-auto px-0 mt-2"
          >
            Compare again with another model
          </Button>
        </div>
      ) : (
        <div className="mt-3 space-y-2">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-zinc-400">
              Your OpenRouter key
              {needsKey ? " — required" : ""}
            </span>
            <TextInput
              type="password"
              value={key}
              onChange={(event) => {
                setKey(event.target.value);
                setNeedsKey(false);
              }}
              placeholder="sk-or-v1-… (free key from openrouter.ai/keys)"
              autoComplete="off"
              className="bg-fill px-2.5 py-2"
            />
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-zinc-400">
              Second model (free only)
            </span>
            <select
              value={model}
              onChange={(event) => setModel(event.target.value)}
              className="
                w-full rounded-lg border border-line bg-surface-3
                px-2.5 py-2 text-sm text-zinc-100 outline-none
                focus-visible:ring-2 focus-visible:ring-gold/70
              "
            >
              {OPENROUTER_FREE_MODELS.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.label} — {entry.blurb}
                </option>
              ))}
            </select>
          </label>

          <p className="text-xs leading-5 text-zinc-400">
            Your key is saved in this browser so you do not have to
            paste it each time, and it is removed when you sign out.
            Anyone who can use this browser profile could read it, so
            use &ldquo;Forget key&rdquo; on a shared computer. Free
            OpenRouter models:
            50 requests/day per key, the lineup rotates, and only about
            half answer on a given day — free providers may also train
            on prompts.
          </p>

          {error ? (
            <p role="alert" className="text-xs leading-5 text-red-400">
              {error}
            </p>
          ) : null}

          <div className="flex gap-2">
            <Button size="sm"
              type="button"
              onClick={() => void handleCompare()}
              disabled={loading}
             
            >
              {loading ? "Asking second model…" : "Get second answer"}
            </Button>
            <Button variant="outline" size="sm"
              type="button"
              // P5 #9: storage was cleared but the controlled input
              // still held the key — the next compare re-saved it.
              onClick={() => {
                saveStoredOpenRouterKey("");
                setKey("");
              }}
              disabled={loading || !key.trim()}
             
            >
              Forget key
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
