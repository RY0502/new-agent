'use client';

import { LogIn, LogOut } from "lucide-react";
import type { AuthStatus } from "@/hooks/useAuthStatus";

/**
 * Header account control. Presentational: auth state comes from the page's single
 * useAuthStatus() so the sign-in gate and this control never disagree.
 */
export default function UserStatus({ user, loading, login, logout }: AuthStatus) {
  if (loading) {
    return <div className="h-9 w-24 rounded-full bg-white/5 animate-pulse" aria-hidden />;
  }

  if (!user) {
    return (
      <button type="button" className="btn-primary !h-9 !px-4 !text-sm" onClick={login}>
        <LogIn className="h-4 w-4" />
        Sign in
      </button>
    );
  }

  const label = user.name || user.email || "Account";
  const initials = label
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");

  return (
    <div className="flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] py-1 pl-1 pr-1 sm:pr-2">
      <span
        className="grid h-8 w-8 place-items-center rounded-full text-xs font-bold text-white"
        style={{ background: "var(--brand-grad)" }}
        aria-hidden
      >
        {initials || "U"}
      </span>
      <span className="hidden max-w-[160px] truncate text-sm font-medium text-[var(--text-strong)] md:block">{label}</span>
      <button type="button" className="btn-ghost !h-8 !border-transparent !px-2.5" onClick={logout} aria-label="Sign out" title="Sign out">
        <LogOut className="h-4 w-4" />
        <span className="hidden sm:inline">Sign out</span>
      </button>
    </div>
  );
}
