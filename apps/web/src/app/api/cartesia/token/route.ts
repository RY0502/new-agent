import { NextResponse } from "next/server";
import { CARTESIA_VERSION } from "@/lib/cartesia";

const TOKEN_TTL_SECONDS = 120;
const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Mints a short-lived, STT-only Cartesia access token for the browser, so the
 * CARTESIA_API_KEY never leaves the server. The token is only needed for the
 * WebSocket handshake, so a short TTL is enough.
 */
export async function POST() {
  const apiKey = process.env.CARTESIA_API_KEY;
  if (!apiKey) {
    return NextResponse.json({ error: "cartesia_not_configured" }, { status: 503, headers: NO_STORE });
  }

  const res = await fetch("https://api.cartesia.ai/access-token", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Cartesia-Version": CARTESIA_VERSION,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ grants: { stt: true }, expires_in: TOKEN_TTL_SECONDS }),
    cache: "no-store",
  });

  if (!res.ok) {
    console.error("[cartesia] token request failed:", res.status);
    return NextResponse.json({ error: "cartesia_token_failed" }, { status: 502, headers: NO_STORE });
  }
  const { token } = (await res.json()) as { token: string };
  return NextResponse.json({ token }, { headers: NO_STORE });
}
