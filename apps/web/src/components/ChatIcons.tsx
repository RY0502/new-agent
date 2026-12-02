'use client';

import type { ErrorMessageProps } from "@copilotkit/react-ui";
import { AlertTriangle, ArrowUp, Copy, Paperclip, RotateCcw, Square, ThumbsDown, ThumbsUp } from "lucide-react";

/**
 * Animated "Thinking" pill shown while the agent works.
 */
export function ThinkingIndicator() {
  return (
    <span className="dai-thinking" role="status">
      <span className="dai-thinking-dots" aria-hidden>
        <span />
        <span />
        <span />
      </span>
      <span className="dai-thinking-label">Thinking</span>
    </span>
  );
}

/**
 * Inline chat error (network / runtime failures reported by CopilotKit).
 */
export function ChatErrorMessage({ error }: ErrorMessageProps) {
  return (
    <div className="copilotKitMessage copilotKitErrorMessage flex items-start gap-2" role="alert">
      <AlertTriangle className="mt-0.5 h-4 w-4 flex-none" />
      <span>{error.message || "Something went wrong. Please try again."}</span>
    </div>
  );
}

/** Icon set passed to CopilotChat. */
export const chatIcons = {
  sendIcon: <ArrowUp />,
  stopIcon: <Square className="fill-current" />,
  uploadIcon: <Paperclip />,
  copyIcon: <Copy />,
  regenerateIcon: <RotateCcw />,
  thumbsUpIcon: <ThumbsUp />,
  thumbsDownIcon: <ThumbsDown />,
  activityIcon: <ThinkingIndicator />,
  spinnerIcon: <ThinkingIndicator />,
};
