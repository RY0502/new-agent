'use client';

import { useCallback, useEffect, useRef, useState } from "react";
import { buildSttUrl, CARTESIA_TOKEN_ROUTE } from "@/lib/cartesia";

export type DictationStatus = "idle" | "connecting" | "listening" | "stopping";

export interface DictationTurn {
  transcript: string;
  afterLongPause: boolean;
}

interface DictationOptions {
  onTurn: (turn: DictationTurn) => void;
  longPauseMs?: number;
}

/** Every resource one dictation session owns, released together. */
interface Session {
  context: AudioContext;
  stream?: MediaStream;
  node?: AudioWorkletNode;
  ws?: WebSocket;
  pending: ArrayBuffer[];
  closed: boolean;
}

// Silence between two turns (turn.end -> next turn.start) that starts a new line.
const DEFAULT_LONG_PAUSE_MS = Number(process.env.NEXT_PUBLIC_DICTATION_LONG_PAUSE_MS || 1500);
const TARGET_SAMPLE_RATE = 16000;
const CHUNK_MS = 100;
const MAX_PENDING_CHUNKS = 50;
const CLOSE_TIMEOUT_MS = 5000;
const WORKLET_URL = "/worklets/pcm16-capture.js";

type AudioContextCtor = typeof AudioContext;

/**
 * Returns the AudioContext constructor (prefixed on older WebKit).
 */
function getAudioContextCtor(): AudioContextCtor | undefined {
  if (typeof window === "undefined") return undefined;
  return window.AudioContext || (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext;
}

/**
 * True when the browser has everything dictation needs (secure context, mic, worklets).
 */
function isDictationSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    window.isSecureContext &&
    !!navigator.mediaDevices?.getUserMedia &&
    !!getAudioContextCtor() &&
    typeof AudioWorkletNode !== "undefined" &&
    typeof WebSocket !== "undefined"
  );
}

/**
 * Requests a short-lived Cartesia access token from our server route.
 */
async function fetchAccessToken(): Promise<string> {
  const res = await fetch(CARTESIA_TOKEN_ROUTE, { method: "POST" });
  if (res.status === 503) throw new Error("Voice input is not configured (CARTESIA_API_KEY missing).");
  if (!res.ok) throw new Error("Could not start voice input. Please try again.");
  return ((await res.json()) as { token: string }).token;
}

/**
 * Opens the microphone (mono, with the browser's voice processing enabled).
 */
function openMicrophone(): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
}

/**
 * Maps thrown values (incl. getUserMedia DOMExceptions) to a user-facing message.
 */
function toErrorMessage(error: unknown): string {
  const name = (error as { name?: string })?.name;
  if (name === "NotAllowedError" || name === "SecurityError") return "Microphone access was blocked. Allow it in your browser settings.";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "No microphone was found.";
  if (name === "NotReadableError") return "The microphone is in use by another app.";
  return error instanceof Error ? error.message : "Voice input failed.";
}

/**
 * Wires mic -> PCM16 resampling worklet -> onChunk. Output rate is min(16 kHz, device rate).
 */
async function connectAudio(session: Session, onChunk: (chunk: ArrayBuffer) => void): Promise<number> {
  const { context, stream } = session;
  const outputRate = Math.min(TARGET_SAMPLE_RATE, context.sampleRate);
  await context.audioWorklet.addModule(WORKLET_URL);
  const node = new AudioWorkletNode(context, "pcm16-capture", {
    processorOptions: { targetRate: outputRate, chunkMs: CHUNK_MS },
  });
  node.port.onmessage = (event: MessageEvent<ArrayBuffer>) => onChunk(event.data);
  // Connecting to the destination keeps the graph pulling audio (the worklet outputs silence).
  context.createMediaStreamSource(stream as MediaStream).connect(node).connect(context.destination);
  session.node = node;
  return outputRate;
}

/**
 * Stops the mic and audio graph and closes the socket. Safe to call repeatedly.
 */
function releaseSession(session: Session): void {
  session.closed = true;
  if (session.node) {
    session.node.port.onmessage = null;
    session.node.disconnect();
  }
  session.stream?.getTracks().forEach((track) => track.stop());
  if (session.context.state !== "closed") void session.context.close();
  const ws = session.ws;
  if (ws && ws.readyState !== WebSocket.CLOSED) {
    ws.onmessage = null;
    ws.close();
  }
}

/**
 * Live dictation with Cartesia realtime STT (auto turn detection), working in Chrome,
 * Firefox and Safari (macOS + iOS).
 * - `interim` is the in-progress transcript of the current turn (live preview).
 * - `onTurn` fires once per completed turn; `afterLongPause` is set when the silence before
 *   it exceeded `longPauseMs`.
 * - `stop()` flushes buffered audio (the final turn still arrives); `cancel()` discards it.
 * `start()` must be called directly from a click/tap handler: Safari only lets an
 * AudioContext run when it is created/resumed inside a user gesture.
 */
export function useCartesiaDictation({ onTurn, longPauseMs = DEFAULT_LONG_PAUSE_MS }: DictationOptions) {
  const [supported, setSupported] = useState(false);
  const [status, setStatus] = useState<DictationStatus>("idle");
  const [interim, setInterim] = useState("");
  const [interimAfterPause, setInterimAfterPause] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sessionRef = useRef<Session | null>(null);
  const onTurnRef = useRef(onTurn);
  const turnRef = useRef({ lastEndAt: 0, afterPause: false });

  useEffect(() => {
    onTurnRef.current = onTurn;
  }, [onTurn]);

  useEffect(() => setSupported(isDictationSupported()), []);

  /** Ends the given session and resets UI state if it is still the active one. */
  const finish = useCallback((session: Session) => {
    releaseSession(session);
    if (sessionRef.current !== session) return;
    sessionRef.current = null;
    setInterim("");
    setInterimAfterPause(false);
    setStatus("idle");
  }, []);

  const handleMessage = useCallback(
    (raw: string) => {
      let msg: { type?: string; transcript?: string; message?: string };
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }
      const turn = turnRef.current;
      if (msg.type === "turn.start") {
        turn.afterPause = turn.lastEndAt > 0 && Date.now() - turn.lastEndAt > longPauseMs;
        setInterimAfterPause(turn.afterPause);
      } else if (msg.type === "turn.update" || msg.type === "turn.eager_end") {
        setInterim(msg.transcript ?? "");
      } else if (msg.type === "turn.end") {
        onTurnRef.current({ transcript: msg.transcript ?? "", afterLongPause: turn.afterPause });
        turnRef.current = { lastEndAt: Date.now(), afterPause: false };
        setInterim("");
        setInterimAfterPause(false);
      } else if (msg.type === "error") {
        setError(msg.message || "Voice input error.");
      }
    },
    [longPauseMs],
  );

  /** Opens the STT socket and flushes audio captured while it was connecting. */
  const openSocket = useCallback(
    (session: Session, token: string, sampleRate: number) => {
      const ws = new WebSocket(buildSttUrl(token, sampleRate));
      ws.binaryType = "arraybuffer";
      ws.onopen = () => {
        session.pending.splice(0).forEach((chunk) => ws.send(chunk));
        if (sessionRef.current === session) setStatus("listening");
      };
      ws.onmessage = (event) => typeof event.data === "string" && handleMessage(event.data);
      ws.onerror = () => setError("Voice connection failed.");
      ws.onclose = () => finish(session);
      session.ws = ws;
    },
    [finish, handleMessage],
  );

  const start = useCallback(async () => {
    const Ctor = getAudioContextCtor();
    if (sessionRef.current || !Ctor) return;
    // Synchronous part of the click: create + resume the context while the gesture is active.
    const session: Session = { context: new Ctor(), pending: [], closed: false };
    const resumed = session.context.resume();
    sessionRef.current = session;
    setError(null);
    setStatus("connecting");
    turnRef.current = { lastEndAt: 0, afterPause: false };

    try {
      const [token, stream] = await Promise.all([fetchAccessToken(), openMicrophone()]);
      session.stream = stream;
      await resumed;
      if (session.closed) return releaseSession(session);
      const sampleRate = await connectAudio(session, (chunk) => {
        const ws = session.ws;
        if (ws?.readyState === WebSocket.OPEN) ws.send(chunk);
        else if (session.pending.length < MAX_PENDING_CHUNKS) session.pending.push(chunk);
      });
      if (session.closed) return releaseSession(session);
      openSocket(session, token, sampleRate);
    } catch (err) {
      setError(toErrorMessage(err));
      finish(session);
    }
  }, [finish, openSocket]);

  const stop = useCallback(() => {
    const session = sessionRef.current;
    if (!session) return;
    const ws = session.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return finish(session);
    // Stop capturing now, but let the server flush buffered audio into a final turn.
    session.stream?.getTracks().forEach((track) => track.stop());
    session.node?.disconnect();
    setStatus("stopping");
    ws.send(JSON.stringify({ type: "close" }));
    setTimeout(() => finish(session), CLOSE_TIMEOUT_MS);
  }, [finish]);

  const cancel = useCallback(() => {
    const session = sessionRef.current;
    if (!session) return;
    if (session.ws) session.ws.onmessage = null;
    finish(session);
  }, [finish]);

  // Release the mic if the component unmounts or the page is hidden mid-session.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden" && sessionRef.current) finish(sessionRef.current);
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      if (sessionRef.current) releaseSession(sessionRef.current);
    };
  }, [finish]);

  return { supported, status, interim, interimAfterPause, error, start, stop, cancel };
}
