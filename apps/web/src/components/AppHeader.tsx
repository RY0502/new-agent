'use client';

import { Sparkles } from "lucide-react";
import UserStatus from "@/components/UserStatus";
import { NewChatButton, ThemeToggle } from "@/components/HeaderActions";
import type { AuthStatus } from "@/hooks/useAuthStatus";

/**
 * Top bar: brand on the left; new chat, theme switch and account control on the right.
 */
export default function AppHeader({ auth }: { auth: AuthStatus }) {
  return (
    <header className="app-header">
      <div className="brand">
        <div className="brand-mark">
          <Sparkles className="h-5 w-5" />
        </div>
        <div className="min-w-0">
          <div className="brand-name">
            Definitive<span>.AI</span>
          </div>
          <div className="brand-tag">Agentic assistant</div>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <NewChatButton />
        <ThemeToggle />
        <UserStatus {...auth} />
      </div>
    </header>
  );
}
