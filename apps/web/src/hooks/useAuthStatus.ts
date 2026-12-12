'use client';

import { useEffect, useState, useCallback } from "react";
import type { Account } from "appwrite";
import { OAuthProvider } from "appwrite";

type User = {
  name?: string;
  email?: string;
  prefs?: Record<string, unknown>;
};

export interface AuthStatus {
  user: User | null;
  loading: boolean;
  loggedIn: boolean;
  login: () => void;
  logout: () => Promise<void>;
}

/**
 * Appwrite session state plus Google OAuth login/logout actions.
 */
export function useAuthStatus(): AuthStatus {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const endpoint = process.env.NEXT_PUBLIC_APPWRITE_ENDPOINT;
    const project = process.env.NEXT_PUBLIC_APPWRITE_PROJECT;
    if (!endpoint || !project) {
      setLoading(false);
      setUser(null);
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    import("@/lib/appwrite")
      .then(({ getAppwriteAccount }) => {
        const account: Account = getAppwriteAccount();
        const timeout = new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("Auth check timed out")), 5000);
        });
        return Promise.race([account.get(), timeout]);
      })
      .then((u) => {
        if (cancelled) return;
        const name = (u as { name?: string }).name;
        const email = (u as { email?: string }).email;
        const prefs = (u as { prefs?: Record<string, unknown> }).prefs;
        setUser({ name, email, prefs });
      })
      .catch(() => {
        if (!cancelled) setUser(null);
      })
      .finally(() => {
        if (timer) clearTimeout(timer);
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, []);

  const login = useCallback(() => {
    import("@/lib/appwrite").then(({ getAppwriteAccount }) => {
      const account: Account = getAppwriteAccount();
      const base = typeof window !== "undefined" ? window.location.origin : "";
      const success = `${base}/auth/callback`;
      const failure = `${base}/auth/callback`;
      account.createOAuth2Token({
        provider: OAuthProvider.Google,
        success,
        failure,
      });
    });
  }, []);

  const logout = useCallback(async () => {
    import("@/lib/appwrite").then(async ({ getAppwriteAccount }) => {
      const account: Account = getAppwriteAccount();
      try {
        await account.deleteSession("current");
        setUser(null);
      } catch {}
    });
  }, []);

  return { user, loading, loggedIn: !!user, login, logout };
}
