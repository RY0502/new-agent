'use client';

import { useCopilotChatInternal } from "@copilotkit/react-core";
import { BarChart3, Code2, Globe2, ListChecks, Sparkles, type LucideIcon } from "lucide-react";

interface Suggestion {
  icon: LucideIcon;
  title: string;
  description: string;
  prompt: string;
}

const SUGGESTIONS: Suggestion[] = [
  {
    icon: Globe2,
    title: "What's happening today",
    description: "Live web search for the latest headlines",
    prompt: "What are today's top technology news headlines?",
  },
  {
    icon: BarChart3,
    title: "Visualize data",
    description: "Compare the five largest economies as a chart",
    prompt: "Show a bar chart comparing the GDP of the five largest economies.",
  },
  {
    icon: ListChecks,
    title: "Step-by-step guide",
    description: "Plan a 3-day trip to Tokyo",
    prompt: "Give me a step-by-step 3-day itinerary for Tokyo.",
  },
  {
    icon: Code2,
    title: "Write code",
    description: "A debounce helper in TypeScript, explained",
    prompt: "Write a debounce function in TypeScript and explain how it works.",
  },
];

/**
 * Returns a unique id; crypto.randomUUID needs a secure context and Safari 15.4+.
 */
function newId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Empty-state hero with one-tap starter prompts.
 */
export default function WelcomeScreen() {
  const { sendMessage, isLoading } = useCopilotChatInternal();

  const send = (prompt: string) => {
    void sendMessage({ id: newId(), role: "user", content: prompt });
  };

  return (
    <section className="dai-welcome" aria-label="Get started">
      <div className="dai-welcome-orb">
        <Sparkles className="h-7 w-7" />
      </div>
      <h2>
        How can I <span>help you</span> today?
      </h2>
      <p>Ask anything: live web answers, charts, tables, code and step-by-step guides. Type or tap the mic to speak.</p>
      <div className="dai-suggestions">
        {SUGGESTIONS.map(({ icon: Icon, title, description, prompt }) => (
          <button key={title} type="button" className="dai-suggestion" disabled={isLoading} onClick={() => send(prompt)}>
            <span className="dai-suggestion-icon">
              <Icon className="h-[18px] w-[18px]" />
            </span>
            <span>
              <span className="dai-suggestion-title">{title}</span>
              <span className="dai-suggestion-desc">{description}</span>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}
