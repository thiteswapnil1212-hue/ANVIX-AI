"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { GoogleGenAI, Modality, type Session } from "@google/genai";
import { Mic, PhoneOff } from "lucide-react";
import { getAuthHeaders } from "@/lib/api/auth-headers";
import {
  LIVE_MODEL_FALLBACK,
  LIVE_SESSION_CAP_SECONDS,
  LIVE_SYSTEM_INSTRUCTION,
  type LiveModelId,
} from "@/lib/live/live-models";
import {
  LIVE_CONNECT_TIMEOUT_MS,
  LIVE_TOKEN_TIMEOUT_MS,
  withTimeout,
} from "@/lib/live/voice-timeout";

/**
 * Voice chat (beta) — Gemini Live, experimental.
 *
 * The browser never sees the app's Gemini key: it fetches a one-use
 * ephemeral token from POST /api/live/token, then connects directly to
 * the Live API with @google/genai (`live.connect`, v1alpha). Mic audio
 * is sent as 16kHz PCM; the model's 24kHz PCM replies are played back
 * through the Web Audio API.
 *
 * Honest limits, shown in the UI: audio sessions end after 15 minutes
 * (Google's cap) — a visible timer counts down and the session stops
 * itself at zero. If the primary model (`gemini-3.8-live`) cannot
 * connect, the button mints a second token for the fallback
 * (`gemini-3.1-flash-live-preview`) and tries once more; if that fails
 * too, it says so instead of pretending to listen.
 *
 * This has NOT been verified end-to-end against Google (no live Gemini
 * calls are made in this repo's verification): it is a beta shell around
 * the documented SDK flow, and the button reports connection failures
 * in plain words.
 */

const INPUT_SAMPLE_RATE = 16000;
const OUTPUT_SAMPLE_RATE = 24000;

type VoiceState =
  | "idle"
  | "starting"
  | "live"
  | "ended";

interface TokenResponse {
  token: string;
  model: LiveModelId;
  fallbackModel: LiveModelId;
  expiresAt: number;
  sessionCapSeconds: number;
}

function floatToPcm16(samples: Float32Array): Int16Array {
  const pcm = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const value = Math.max(-1, Math.min(1, samples[i] ?? 0));
    pcm[i] = value < 0 ? value * 0x8000 : value * 0x7fff;
  }
  return pcm;
}

function resampleTo16k(samples: Float32Array, inputRate: number): Int16Array {
  if (inputRate === INPUT_SAMPLE_RATE) return floatToPcm16(samples);
  const ratio = inputRate / INPUT_SAMPLE_RATE;
  const outLength = Math.floor(samples.length / ratio);
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const pos = i * ratio;
    const index = Math.floor(pos);
    const frac = pos - index;
    const a = samples[index] ?? 0;
    const b = samples[Math.min(index + 1, samples.length - 1)] ?? 0;
    out[i] = a + (b - a) * frac;
  }
  return floatToPcm16(out);
}

function pcm16ToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToPcm16(base64: string): Int16Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Int16Array(bytes.buffer);
}

function formatSeconds(total: number): string {
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/**
 * Gemini Live voice chat (beta, 15-min cap, model fallback).
 *
 * `compact` renders a 44px mic icon for the composer's Row 2, so
 * voice is reachable mid-chat (P2 rebuild) — the full block stays
 * on the empty state. In compact mode the live countdown shows
 * inline next to the button and any error status shows as one
 * truncated line; the transcript stays hidden (the reply is
 * audible, and the full block still shows it on the empty state).
 */
export default function VoiceChatButton({
  compact = false,
}: {
  compact?: boolean;
}) {
  const [state, setState] = useState<VoiceState>("idle");
  const [status, setStatus] = useState("");
  const [transcript, setTranscript] = useState("");
  const [secondsLeft, setSecondsLeft] = useState(LIVE_SESSION_CAP_SECONDS);
  const [modelUsed, setModelUsed] = useState("");

  const sessionRef = useRef<Session | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const inputContextRef = useRef<AudioContext | null>(null);
  const outputContextRef = useRef<AudioContext | null>(null);
  const nextPlayTimeRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const mountedRef = useRef(true);
  // F1: each connect attempt gets an id. A connect that only
  // resolves AFTER its timeout (or after the flow gave up) must not
  // flip a dead session back to "live" — its callbacks are ignored
  // once a newer attempt started or the flow retired all attempts.
  const connectAttemptRef = useRef(0);

  const stopSession = useCallback(async () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    try {
      sessionRef.current?.close();
    } catch {
      // already closed
    }
    sessionRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    try {
      await inputContextRef.current?.close();
    } catch {
      // already closed
    }
    inputContextRef.current = null;
    if (mountedRef.current) {
      setState("ended");
      setSecondsLeft(LIVE_SESSION_CAP_SECONDS);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      void stopSession();
    };
  }, [stopSession]);

  /**
   * F1: retire every in-flight connect attempt — called when the
   * flow gives up, so a late-resolving connect can never resurrect
   * a dead session into "Listening — speak now" with no mic wired.
   */
  const invalidateConnectAttempts = useCallback(() => {
    connectAttemptRef.current += 1;
  }, []);

  const startTimer = useCallback(() => {
    setSecondsLeft(LIVE_SESSION_CAP_SECONDS);
    timerRef.current = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          void stopSession();
          setStatus("Session ended — the 15-minute voice limit was reached.");
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  }, [stopSession]);

  const playModelAudio = useCallback((base64: string) => {
    const output = outputContextRef.current;
    if (!output) return;
    try {
      const pcm = base64ToPcm16(base64);
      const buffer = output.createBuffer(1, pcm.length, OUTPUT_SAMPLE_RATE);
      const channel = buffer.getChannelData(0);
      for (let i = 0; i < pcm.length; i++) {
        channel[i] = (pcm[i] ?? 0) / 0x8000;
      }
      const source = output.createBufferSource();
      source.buffer = buffer;
      source.connect(output.destination);
      const now = output.currentTime;
      const startAt = Math.max(now, nextPlayTimeRef.current);
      source.start(startAt);
      nextPlayTimeRef.current = startAt + buffer.duration;
    } catch {
      // A bad audio chunk must not kill the session.
    }
  }, []);

  const connectWithModel = useCallback(
    async (token: string, model: LiveModelId): Promise<Session> => {
      const attempt = ++connectAttemptRef.current;
      const ai = new GoogleGenAI({
        apiKey: token,
        httpOptions: { apiVersion: "v1alpha" },
      });
      const session = await ai.live.connect({
        model,
        config: {
          responseModalities: [Modality.AUDIO],
          systemInstruction: LIVE_SYSTEM_INSTRUCTION,
        },
        callbacks: {
          onopen: () => {
            if (!mountedRef.current) return;
            if (attempt !== connectAttemptRef.current) return;
            setState("live");
            setStatus("Listening — speak now.");
            startTimer();
          },
          onmessage: (message) => {
            if (attempt !== connectAttemptRef.current) return;
            const serverContent = (
              message as {
                serverContent?: {
                  modelTurn?: {
                    parts?: {
                      inlineData?: { data?: string; mimeType?: string };
                      text?: string;
                    }[];
                  };
                  outputTranscription?: { text?: string };
                  interrupted?: boolean;
                };
              }
            ).serverContent;
            if (!serverContent) return;
            if (serverContent.interrupted) {
              nextPlayTimeRef.current = 0;
            }
            const text = serverContent.outputTranscription?.text;
            if (text) setTranscript((prev) => `${prev}${text}`);
            for (const part of serverContent.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                playModelAudio(part.inlineData.data);
              }
              if (part.text) {
                setTranscript((prev) => `${prev}${part.text ?? ""}`);
              }
            }
          },
          onerror: () => {
            if (!mountedRef.current) return;
            if (attempt !== connectAttemptRef.current) return;
            setStatus(
              "Voice connection error. Try again — if it keeps failing, the Live model may be unavailable for this key."
            );
            void stopSession();
          },
          onclose: () => {
            if (!mountedRef.current) return;
            if (attempt !== connectAttemptRef.current) return;
            setState((prev) => (prev === "live" ? "ended" : prev));
          },
        },
      });
      return session;
    },
    [playModelAudio, startTimer, stopSession]
  );

  /**
   * P5 #8: the mic check, standalone — called BEFORE any token is
   * minted or model is touched, so a denied mic is reported as a
   * mic problem instead of falling through the model fallback chain
   * and ending as "Live models may be unavailable".
   */
  const requestMicStream = useCallback(async (): Promise<MediaStream> => {
    return navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        sampleRate: INPUT_SAMPLE_RATE,
        echoCancellation: true,
        noiseSuppression: true,
      },
    });
  }, []);

  const startMic = useCallback(async (session: Session, stream: MediaStream) => {
    streamRef.current = stream;
    let inputContext: AudioContext | null = null;
    try {
      inputContext = new AudioContext({
        sampleRate: INPUT_SAMPLE_RATE,
      });
      inputContextRef.current = inputContext;
      const source = inputContext.createMediaStreamSource(stream);
      // ScriptProcessor is deprecated but needs no extra worklet file and
      // works in every modern browser; the chunks are small (4096 frames).
      const processor = inputContext.createScriptProcessor(4096, 1, 1);
      processor.onaudioprocess = (event) => {
        const input = event.inputBuffer.getChannelData(0);
        const pcm = resampleTo16k(input, event.inputBuffer.sampleRate);
        try {
          session.sendRealtimeInput({
            media: {
              data: pcm16ToBase64(pcm),
              mimeType: "audio/pcm;rate=16000",
            },
          });
        } catch {
          // The session may have closed between chunks; ignore.
        }
      };
      source.connect(processor);
      processor.connect(inputContext.destination);
      outputContextRef.current = new AudioContext();
      nextPlayTimeRef.current = 0;
    } catch (error) {
      // F1: audio setup failed mid-way (e.g. the output context
      // could not be created) — close the input context we opened
      // so it does not leak, then report the failure to the caller.
      if (inputContext) {
        try {
          await inputContext.close();
        } catch {
          // Already closed.
        }
        inputContextRef.current = null;
      }
      throw error;
    }
  }, []);

  const fetchToken = useCallback(
    async (model?: LiveModelId): Promise<TokenResponse | null> => {
      let response: Response;
      try {
        // F1: the token fetch used to have no timeout and no catch —
        // a stalled /api/live/token left the button on "Starting
        // voice chat…" forever AND leaked the held mic stream (the
        // throw escaped startSession past every releaseMic). 15s,
        // then a plain message and a clean idle state.
        const headers = await getAuthHeaders();
        response = await fetch("/api/live/token", {
          method: "POST",
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify(model ? { model } : {}),
          signal: AbortSignal.timeout(LIVE_TOKEN_TIMEOUT_MS),
        });
      } catch {
        setStatus("Voice chat is not available right now. Please try again.");
        return null;
      }
      if (response.status === 401) {
        setStatus("Sign in to use voice chat.");
        return null;
      }
      if (response.status === 429) {
        setStatus("Too many voice sessions — try again later.");
        return null;
      }
      if (!response.ok) {
        setStatus("Voice chat is not available right now. Please try again.");
        return null;
      }
      return (await response.json()) as TokenResponse;
    },
    []
  );

  const startSession = useCallback(async () => {
    if (state === "starting" || state === "live") return;
    setState("starting");
    setStatus("Starting voice chat…");
    setTranscript("");
    setModelUsed("");

    // P5 #8: mic FIRST — before any token is minted or model is
    // touched. A denied mic used to fall into the model fallback
    // chain (second token, second session) and end as "Live models
    // may be unavailable", which blamed the model for a mic problem.
    let stream: MediaStream;
    try {
      stream = await requestMicStream();
    } catch (error) {
      setState("idle");
      if (
        error instanceof DOMException &&
        error.name === "NotAllowedError"
      ) {
        setStatus(
          "Microphone access denied — allow the mic and try again."
        );
      } else if (
        error instanceof DOMException &&
        error.name === "NotFoundError"
      ) {
        setStatus(
          "No microphone found — connect a microphone and try again."
        );
      } else {
        setStatus(
          "Could not start the microphone — check it and try again."
        );
      }
      return;
    }
    streamRef.current = stream;

    // The mic is already held from here on: every early return
    // below must release it, or the mic stays live with no session.
    const releaseMic = () => {
      stream.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    };

    const first = await fetchToken();
    if (!first) {
      releaseMic();
      setState("idle");
      return;
    }

    // F1: connect is the only step that may burn a fallback token.
    // A connect that never settles is a failure, not a wait: 20s,
    // then the fallback gets one try. startMic runs AFTER the
    // connect is won — a local audio failure is not a model failure
    // and must not mint a second token chasing it.
    let session: Session | null = null;
    let connectedModel: LiveModelId = first.model;
    try {
      session = await withTimeout(
        connectWithModel(first.token, first.model),
        LIVE_CONNECT_TIMEOUT_MS,
        "Voice connect timed out."
      );
    } catch {
      // Primary model failed — one retry with the fallback model.
      setStatus(
        `Could not connect with ${first.model}. Trying the fallback voice model…`
      );
      const fallback = await fetchToken(LIVE_MODEL_FALLBACK);
      if (!fallback) {
        invalidateConnectAttempts();
        releaseMic();
        setState("idle");
        return;
      }
      try {
        session = await withTimeout(
          connectWithModel(fallback.token, fallback.model),
          LIVE_CONNECT_TIMEOUT_MS,
          "Voice connect timed out."
        );
        connectedModel = fallback.model;
      } catch {
        invalidateConnectAttempts();
        releaseMic();
        setState("idle");
        setStatus(
          "Voice chat could not connect. The Live models may be unavailable for this API key right now — text chat still works."
        );
        return;
      }
    }

    sessionRef.current = session;
    setModelUsed(connectedModel);
    try {
      await startMic(session, stream);
    } catch {
      // Local audio setup failed after a live session was won — a
      // mic/audio problem, not a model problem. No second token, no
      // fallback: close the session, stop the timer, release the
      // mic and say so.
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      try {
        session.close();
      } catch {
        // Already closed.
      }
      sessionRef.current = null;
      invalidateConnectAttempts();
      releaseMic();
      setState("idle");
      setStatus(
        "Could not start the microphone — check it and try again."
      );
    }
  }, [state, connectWithModel, fetchToken, invalidateConnectAttempts, requestMicStream, startMic]);

  if (compact) {
    const live = state === "live" || state === "starting";

    return (
      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          onClick={() => void (live ? stopSession() : startSession())}
          aria-label={
            live
              ? `End voice chat (${formatSeconds(secondsLeft)} left)`
              : "Start voice chat"
          }
          title={
            live
              ? `Listening — ${formatSeconds(secondsLeft)} left (15-min cap)`
              : "Voice chat (beta) — audio sessions end after 15 minutes"
          }
          className={`
            tap-target
            flex h-11 w-11 shrink-0 items-center justify-center
            rounded-full transition-colors
            focus-visible:outline-none
            focus-visible:ring-2
            focus-visible:ring-[#D4AF37]
            ${
              live
                ? "bg-red-500/15 text-red-300 hover:bg-red-500/25"
                : "text-zinc-400 hover:bg-zinc-800/70 hover:text-zinc-200"
            }
          `}
        >
          {live ? (
            <PhoneOff className="h-[18px] w-[18px]" aria-hidden="true" />
          ) : (
            <Mic className="h-[18px] w-[18px]" aria-hidden="true" />
          )}
        </button>

        {live && (
          <span className="text-[11px] tabular-nums text-red-300/90">
            {formatSeconds(secondsLeft)}
          </span>
        )}

        {!live && status && (
          <span
            title={status}
            className="max-w-[160px] truncate text-[11px] text-zinc-500"
          >
            {status}
          </span>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-2">
      {state === "live" || state === "starting" ? (
        <button
          type="button"
          onClick={() => void stopSession()}
          className="inline-flex h-10 items-center gap-2 rounded-full border border-red-400/30 bg-red-500/10 px-4 text-xs font-semibold text-red-200 transition hover:bg-red-500/20"
        >
          <PhoneOff className="h-4 w-4" />
          {state === "starting" ? "Connecting…" : "End voice chat"}
          {state === "live" && (
            <span className="text-red-300/80">
              {formatSeconds(secondsLeft)} left
            </span>
          )}
        </button>
      ) : (
        <button
          type="button"
          onClick={() => void startSession()}
          className="inline-flex h-10 items-center gap-2 rounded-full border border-[#D4AF37]/30 bg-[#D4AF37]/10 px-4 text-xs font-semibold text-[#E2C259] transition hover:bg-[#D4AF37]/20"
        >
          <Mic className="h-4 w-4" />
          Voice chat (beta)
        </button>
      )}

      <p className="max-w-md text-center text-[11px] leading-5 text-zinc-500">
        Beta: audio sessions end after 15 minutes
        {modelUsed ? ` · model: ${modelUsed}` : ""}. Your voice is sent
        to Google&apos;s Live API for this session only.
      </p>

      {status && (
        <p className="max-w-md text-center text-xs leading-5 text-zinc-400">
          {status}
        </p>
      )}

      {transcript && (
        <p className="max-w-md text-center text-xs leading-5 text-zinc-300">
          {transcript.slice(-500)}
        </p>
      )}
    </div>
  );
}
