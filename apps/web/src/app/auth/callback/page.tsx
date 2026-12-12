'use client';

import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { Account } from "appwrite";
import { ThinkingIndicator } from "@/components/ChatIcons";

/**
 * Centered card used by every callback state.
 */
function CallbackCard({ children }: { children: React.ReactNode }) {
  return (
    <>
      <div className="app-bg" aria-hidden />
      <div className="app-shell items-center justify-center p-6">
        <div className="glass-card auth-card">{children}</div>
      </div>
    </>
  );
}

function SigningIn() {
  return (
    <CallbackCard>
      <h2 className="!mt-0">Signing you in…</h2>
      <ThinkingIndicator />
    </CallbackCard>
  );
}

/**
 * Exchanges the OAuth token (userId + secret) for an Appwrite session, then returns home.
 */
function CallbackInner() {
  const params = useSearchParams();
  const [failed, setFailed] = useState(false);
  const ranRef = useRef(false);

  useEffect(() => {
    if (ranRef.current) return;
    ranRef.current = true;

    const userId = params.get("userId") || "";
    const secret = params.get("secret") || "";
    if (!userId || !secret) {
      setFailed(true);
      return;
    }

    let cancelled = false;
    import("@/lib/appwrite")
      .then(async ({ getAppwriteAccount }) => {
        const account: Account = getAppwriteAccount();
        try {
          await account.createSession({ userId, secret });
        } catch {
          // If the token was already redeemed (e.g. reload), succeed when a session exists.
          await account.get();
        }
        window.location.replace("/");
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });

    return () => {
      cancelled = true;
    };
  }, [params]);

  if (!failed) return <SigningIn />;
  return (
    <CallbackCard>
      <h2 className="!mt-0">Sign-in failed</h2>
      <p>The sign-in link was missing or has expired. Please try again.</p>
      <button type="button" className="btn-primary w-full" onClick={() => window.location.replace("/")}>
        Back to Yadav.GPT
      </button>
    </CallbackCard>
  );
}

export default function AuthCallback() {
  return (
    <Suspense fallback={<SigningIn />}>
      <CallbackInner />
    </Suspense>
  );
}
