'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { MessagesProps } from "@copilotkit/react-ui";
import { useChatContext } from "@copilotkit/react-ui";
import { useCopilotChatInternal } from "@copilotkit/react-core";
import { ArrowDown } from "lucide-react";
import WelcomeScreen from "@/components/WelcomeScreen";

// Distance from the bottom (px) within which the list keeps following new content.
const STICK_THRESHOLD = 96;
const STATUS_ONLY = /^\s*<(a2-)?status>[\s\S]*<\/(a2-)?status>\s*$/i;

type ChatMessage = MessagesProps["messages"][number];

/**
 * Reads a message's text content (string or content parts).
 */
function textOf(message: ChatMessage): string {
  const content = (message as { content?: unknown }).content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((p: { text?: string }) => p?.text ?? "").join("");
  return "";
}

/**
 * Live status messages ("Classifying…", "Routing…") are useful while the agent works, but
 * the final answer repeats them in its own collapsible status block. Hide a status-only
 * assistant message once another assistant message follows it.
 */
function isSupersededStatus(messages: ChatMessage[], index: number): boolean {
  const message = messages[index];
  const next = messages[index + 1];
  return message.role === "assistant" && next?.role === "assistant" && STATUS_ONLY.test(textOf(message));
}

/**
 * True once the conversation has something to show. CopilotKit briefly inserts an empty
 * placeholder message while the agent connects; counting it would unmount and remount the
 * welcome screen (a visible flicker on page load).
 */
function hasVisibleMessages(messages: ChatMessage[]): boolean {
  return messages.some((m) => m.role === "user" || (m.role === "assistant" && textOf(m).trim().length > 0));
}

/**
 * Keeps the list pinned to the newest content while the user is at the bottom. A
 * ResizeObserver catches growth that DOM mutations miss (Lit shadow DOM, images, charts).
 */
function useStickToBottom(userMessageCount: number) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const stickRef = useRef(true);
  const [showJump, setShowJump] = useState(false);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = "auto") => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior });
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    const content = contentRef.current;
    if (!el || !content) return;
    // Scroll events arrive a frame late, after streamed content may have grown again, so
    // "far from the bottom" alone is not proof the user scrolled away. Only an upward move
    // releases the pin; reaching the bottom again re-pins it.
    let lastTop = el.scrollTop;
    const onScroll = () => {
      const top = el.scrollTop;
      const distance = el.scrollHeight - top - el.clientHeight;
      if (top < lastTop - 2) stickRef.current = distance < STICK_THRESHOLD;
      else if (distance < STICK_THRESHOLD) stickRef.current = true;
      lastTop = top;
      setShowJump(!stickRef.current && distance > STICK_THRESHOLD * 2);
    };
    const observer = new ResizeObserver(() => {
      if (stickRef.current) scrollToBottom();
    });
    observer.observe(content);
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      observer.disconnect();
      el.removeEventListener("scroll", onScroll);
    };
  }, [scrollToBottom]);

  // Sending a message always brings the conversation back into view.
  useLayoutEffect(() => {
    stickRef.current = true;
    scrollToBottom();
  }, [userMessageCount, scrollToBottom]);

  const jumpToLatest = useCallback(() => {
    stickRef.current = true;
    scrollToBottom("smooth");
  }, [scrollToBottom]);

  return { scrollRef, contentRef, showJump, jumpToLatest };
}

/**
 * Message list for CopilotChat: welcome screen when empty, robust auto-scroll,
 * a "jump to latest" pill, and collapsed intermediate status messages.
 */
export default function ChatMessages({
  messages,
  inProgress,
  children,
  RenderMessage,
  AssistantMessage,
  UserMessage,
  ImageRenderer,
  ErrorMessage,
  chatError,
  onRegenerate,
  onCopy,
  onThumbsUp,
  onThumbsDown,
  messageFeedback,
  markdownTagRenderers,
}: MessagesProps) {
  const { icons } = useChatContext();
  const { interrupt } = useCopilotChatInternal();
  const userMessageCount = messages.filter((m) => m.role === "user").length;
  const { scrollRef, contentRef, showJump, jumpToLatest } = useStickToBottom(userMessageCount);
  const lastRole = messages[messages.length - 1]?.role;

  return (
    <div className="dai-messages-wrap">
      <div className="dai-messages" ref={scrollRef} role="log" aria-live="polite" aria-relevant="additions">
        <div className="dai-messages-inner" ref={contentRef}>
          {!hasVisibleMessages(messages) ? (
            <WelcomeScreen />
          ) : (
            messages.map((message, index) =>
              isSupersededStatus(messages, index) ? null : (
                <RenderMessage
                  key={message.id ?? index}
                  message={message}
                  messages={messages}
                  inProgress={inProgress}
                  index={index}
                  isCurrentMessage={index === messages.length - 1}
                  AssistantMessage={AssistantMessage}
                  UserMessage={UserMessage}
                  ImageRenderer={ImageRenderer}
                  onRegenerate={onRegenerate}
                  onCopy={onCopy}
                  onThumbsUp={onThumbsUp}
                  onThumbsDown={onThumbsDown}
                  messageFeedback={messageFeedback}
                  markdownTagRenderers={markdownTagRenderers}
                />
              ),
            )
          )}
          {lastRole === "user" && inProgress && <div className="dai-thinking-row">{icons.activityIcon}</div>}
          {interrupt}
          {chatError && ErrorMessage && <ErrorMessage error={chatError} isCurrentMessage />}
          {children}
        </div>
      </div>
      {showJump && (
        <button type="button" className="dai-jump" onClick={jumpToLatest}>
          <ArrowDown className="h-4 w-4" />
          Latest
        </button>
      )}
    </div>
  );
}
