'use client';

import { useEffect, useState } from "react";
import { CopilotChat } from "@copilotkit/react-ui";
import { Sparkles } from "lucide-react";
import AppHeader from "@/components/AppHeader";
import ChatMessages from "@/components/ChatMessages";
import RichAssistantMessage from "@/components/RichAssistantMessage";
import VoiceInput from "@/components/VoiceInput";
import { ChatErrorMessage, chatIcons } from "@/components/ChatIcons";
import { a2uiTagRenderers } from "@/a2ui/tag-renderers";
import { useAuthStatus, type AuthStatus } from "@/hooks/useAuthStatus";
import { useViewportHeight } from "@/hooks/useViewportHeight";

const SKINS = new Set(["indigo", "emerald", "retro"]);

/**
 * Reads the optional ?client=<skin> theme override once on mount.
 */
function useClientSkin(): string {
  const [skin, setSkin] = useState("indigo");
  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get("client");
    if (requested && SKINS.has(requested)) setSkin(requested);
  }, []);
  return skin;
}

/**
 * Overlay shown over the chat until the user signs in.
 */
function AuthGate({ login }: Pick<AuthStatus, "login">) {
  return (
    <div className="auth-gate">
      <div className="glass-card auth-card">
        <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl text-white" style={{ background: "var(--brand-grad)" }}>
          <Sparkles className="h-7 w-7" />
        </div>
        <h2>Welcome to Definitive.AI</h2>
        <p>Sign in to start a conversation with live search, rich visual answers and voice input.</p>
        <button type="button" className="btn-primary w-full" onClick={login}>
          Continue with Google
        </button>
      </div>
    </div>
  );
}

export default function Home() {
  const auth = useAuthStatus();
  const skin = useClientSkin();
  const [streaming, setStreaming] = useState(false);
  useViewportHeight();

  return (
    <div className={`client-${skin}`}>
      <div className="app-bg" aria-hidden />
      <div className="app-shell">
        <AppHeader auth={auth} />
        <main className="chat-stage">
          {/* data-auth lets CSS hold the welcome screen back until the sign-in state is known,
              so the page settles in one step instead of showing the welcome, then the gate. */}
          <div className="chat-panel" data-auth={auth.loading ? "loading" : auth.loggedIn ? "in" : "out"}>
            <div className={`stream-line${streaming ? " active" : ""}`} aria-hidden />
            <CopilotChat
              className="dai-chat"
              Messages={ChatMessages}
              AssistantMessage={RichAssistantMessage}
              Input={VoiceInput}
              ErrorMessage={ChatErrorMessage}
              markdownTagRenderers={a2uiTagRenderers}
              onInProgress={setStreaming}
              labels={{ title: "Definitive.AI", initial: "", placeholder: "Ask anything…" }}
              icons={chatIcons}
              imageUploadsEnabled
            />
            {!auth.loading && !auth.loggedIn && <AuthGate login={auth.login} />}
          </div>
        </main>
      </div>
    </div>
  );
}
