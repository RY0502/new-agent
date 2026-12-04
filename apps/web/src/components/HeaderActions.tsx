'use client';

import { useEffect, useState } from "react";
import { useCopilotChatInternal, useCopilotContext } from "@copilotkit/react-core";
import { Moon, SquarePen, Sun } from "lucide-react";
import { applyTheme, currentTheme, THEME_COLORS, type Theme } from "@/lib/theme";

/**
 * Light/dark switch. Reads the theme applied by the pre-paint script after mount, so the
 * server-rendered markup and the first client render always match.
 */
export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>("dark");
  useEffect(() => {
    const applied = currentTheme();
    setTheme(applied);
    // The pre-paint script can run before Next renders the theme-color meta tag.
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLORS[applied]);
  }, []);

  const toggle = () => {
    const next: Theme = theme === "dark" ? "light" : "dark";
    applyTheme(next);
    setTheme(next);
  };

  const label = theme === "dark" ? "Switch to light theme" : "Switch to dark theme";
  return (
    <button type="button" className="icon-pill" onClick={toggle} aria-label={label} title={label}>
      {theme === "dark" ? <Sun className="h-[18px] w-[18px]" /> : <Moon className="h-[18px] w-[18px]" />}
    </button>
  );
}

/**
 * Returns a unique id; crypto.randomUUID needs a secure context and Safari 15.4+.
 */
function newThreadId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Starts a fresh conversation; only shown once there is something to clear.
 * Also switches to a new thread: the LangGraph server keeps history per thread, and reusing
 * the old thread after clearing the messages makes the next run fail ("Message not found").
 */
export function NewChatButton() {
  const { messages, reset, stopGeneration, isLoading } = useCopilotChatInternal();
  const { setThreadId } = useCopilotContext();
  if (!messages.length) return null;

  const startOver = () => {
    if (isLoading) stopGeneration();
    reset();
    setThreadId(newThreadId());
  };

  return (
    <button type="button" className="icon-pill icon-pill-label" onClick={startOver} aria-label="New chat" title="New chat">
      <SquarePen className="h-[17px] w-[17px]" />
      <span>New chat</span>
    </button>
  );
}
