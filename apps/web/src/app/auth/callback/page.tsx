'use client';

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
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
  const router = useRouter();
  const params = useSearchParams();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const userId = params.get("userId") || "";
    const secret = params.get("secret") || "";
    if (!userId || !secret) {
      setFailed(true);
      return;
    }
    import("@/lib/appwrite")
      .then(({ getAppwriteAccount }) => {
        const account: Account = getAppwriteAccount();
        return account.createSession({ userId, secret });
      })
      .then(() => router.replace("/"))
      .catch(() => setFailed(true));
  }, [params, router]);

  if (!failed) return <SigningIn />;
  return (
    <CallbackCard>
      <h2 className="!mt-0">Sign-in failed</h2>
      <p>The sign-in link was missing or has expired. Please try again.</p>
      <button type="button" className="btn-primary w-full" onClick={() => router.replace("/")}>
        Back to Definitive.AI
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
