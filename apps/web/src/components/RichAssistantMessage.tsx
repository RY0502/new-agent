'use client';

import { useMemo } from "react";
import { AssistantMessage, type AssistantMessageProps } from "@copilotkit/react-ui";
import { protectA2uiBlocks } from "@/a2ui/preprocess";

/**
 * CopilotKit's assistant message, with A2UI tag contents protected from markdown
 * block splitting before rendering (see protectA2uiBlocks).
 */
export default function RichAssistantMessage(props: AssistantMessageProps) {
  const { message } = props;
  const content = typeof message?.content === "string" ? message.content : "";
  const safeMessage = useMemo(
    () => (message && content ? { ...message, content: protectA2uiBlocks(content) } : message),
    [message, content],
  );
  return <AssistantMessage {...props} message={safeMessage} />;
}
