'use client';

import { useCallback, useEffect, useRef, useState } from "react";
import { useChatContext, type InputProps } from "@copilotkit/react-ui";
import { useCopilotChatInternal } from "@copilotkit/react-core";
import { Loader2, Mic, MicOff } from "lucide-react";
import { appendDictation } from "@/lib/dictation";
import { useCartesiaDictation, type DictationTurn } from "@/hooks/useCartesiaDictation";

const MAX_TEXTAREA_PX = 200;

/**
 * Grows the textarea with its content up to MAX_TEXTAREA_PX, then scrolls inside it.
 */
function useAutoResize(ref: React.RefObject<HTMLTextAreaElement | null>, value: string) {
  useEffect(() => {
    const textarea = ref.current;
    if (!textarea) return;
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, MAX_TEXTAREA_PX)}px`;
  }, [ref, value]);
}

/**
 * Desktop niceties: autofocus on load (fine pointers only, so phone keyboards don't pop up)
 * and "/" to jump to the composer from anywhere on the page.
 */
function useComposerShortcuts(ref: React.RefObject<HTMLTextAreaElement | null>) {
  useEffect(() => {
    if (window.matchMedia("(pointer: fine)").matches) ref.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target?.closest("input, textarea, [contenteditable='true']");
      if (event.key === "/" && !typing && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        ref.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ref]);
}

/**
 * Animated equalizer + label shown while the mic is live.
 */
function ListeningBadge({ status }: { status: string }) {
  return (
    <span className="dai-listening" aria-live="polite">
      <span className="dai-wave" aria-hidden>
        <span />
        <span />
        <span />
        <span />
      </span>
      {status === "connecting" ? "Connecting…" : status === "stopping" ? "Finishing…" : "Listening"}
    </span>
  );
}

/**
 * Chat composer with Cartesia voice dictation. Speech streams live into the box, spoken
 * commands ("new line", "comma", ...) are applied and a long pause starts a new line; the
 * user reviews the text and sends it. Enter sends, Shift+Enter inserts a line break.
 */
export default function VoiceInput({ inProgress, onSend, chatReady = false, onStop, onUpload, hideStopButton = false }: InputProps) {
  const context = useChatContext();
  const { interrupt } = useCopilotChatInternal();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [text, setText] = useState("");
  const [isComposing, setIsComposing] = useState(false);

  const onTurn = useCallback(
    ({ transcript, afterLongPause }: DictationTurn) => setText((current) => appendDictation(current, transcript, afterLongPause)),
    [],
  );
  const dictation = useCartesiaDictation({ onTurn });
  const dictating = dictation.status !== "idle";
  const busyMic = dictation.status === "connecting" || dictation.status === "stopping";
  const micLabel = dictation.status === "connecting" ? "Cancel voice input" : dictating ? "Stop voice input" : "Start voice input";
  const displayText = dictation.interim ? appendDictation(text, dictation.interim, dictation.interimAfterPause) : text;
  useAutoResize(textareaRef, displayText);
  useComposerShortcuts(textareaRef);

  const canSend = chatReady && !inProgress && displayText.trim().length > 0 && !interrupt;
  const canStop = inProgress && !hideStopButton;

  /**
   * Sends the visible text (including in-progress dictation) and ends the voice session.
   */
  const send = () => {
    if (!canSend) return;
    if (dictating) dictation.cancel();
    onSend(displayText.trim());
    setText("");
    textareaRef.current?.focus();
  };

  /**
   * Starts, stops, or (while connecting, e.g. a pending mic prompt) cancels dictation.
   * Must stay synchronous up to start() for Safari's gesture rules.
   */
  const toggleDictation = () => {
    if (dictation.status === "idle") void dictation.start();
    else if (dictation.status === "listening") dictation.stop();
    else if (dictation.status === "connecting") dictation.cancel();
  };

  /**
   * Clicking anywhere in the composer (except controls) focuses the textarea.
   */
  const focusTextarea = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (!target.closest("button") && target.tagName !== "TEXTAREA") textareaRef.current?.focus();
  };

  return (
    <div className="dai-composer-wrap">
      <div className={`dai-composer${dictating ? " listening" : ""}`} onClick={focusTextarea}>
        <textarea
          ref={textareaRef}
          rows={1}
          value={displayText}
          readOnly={dictation.interim.length > 0}
          placeholder={dictating ? "Speak now… say “new line” or pause to break lines" : context.labels.placeholder}
          aria-label="Message"
          enterKeyHint="send"
          onChange={(event) => setText(event.target.value)}
          onCompositionStart={() => setIsComposing(true)}
          onCompositionEnd={() => setIsComposing(false)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !isComposing && !event.nativeEvent.isComposing) {
              event.preventDefault();
              send();
            }
          }}
        />
        <div className="dai-composer-bar">
          {onUpload && (
            <button type="button" className="dai-icon-btn" onClick={onUpload} aria-label="Attach image" title="Attach image">
              {context.icons.uploadIcon}
            </button>
          )}
          {dictating ? <ListeningBadge status={dictation.status} /> : <span className="flex-1" />}
          {dictation.supported && (
            <button
              type="button"
              onClick={toggleDictation}
              disabled={dictation.status === "stopping"}
              className={`dai-icon-btn${dictating ? " mic-on" : ""}`}
              aria-label={micLabel}
              aria-pressed={dictating}
              title={micLabel}
            >
              {busyMic ? <Loader2 className="animate-spin" /> : dictating ? <MicOff /> : <Mic />}
            </button>
          )}
          <button
            type="button"
            className="dai-send"
            disabled={!canSend && !canStop}
            onClick={canStop ? onStop : send}
            data-copilotkit-in-progress={inProgress}
            aria-label={canStop ? "Stop generating" : "Send message"}
            title={canStop ? "Stop generating" : "Send (Enter)"}
          >
            {canStop ? context.icons.stopIcon : context.icons.sendIcon}
          </button>
        </div>
      </div>
      {dictation.error ? (
        <p role="alert" className="dai-composer-error">
          {dictation.error}
        </p>
      ) : (
        <p className="dai-composer-note">
          Definitive.AI can make mistakes. Verify important information. · Crafted by <strong>RYaxn</strong>
        </p>
      )}
    </div>
  );
}
