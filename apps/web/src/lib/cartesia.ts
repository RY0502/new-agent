/**
 * Cartesia speech-to-text constants shared by the token route (server) and the dictation hook (client).
 */

export const CARTESIA_VERSION = "2026-08-14";
export const CARTESIA_STT_MODEL = "ink-2";
export const CARTESIA_TOKEN_ROUTE = "/api/cartesia/token";

/**
 * Builds the realtime STT WebSocket URL (auto turn detection, raw 16-bit PCM).
 * Browsers cannot set WebSocket headers, so the short-lived token goes in the query.
 */
export function buildSttUrl(accessToken: string, sampleRate: number): string {
  const params = new URLSearchParams({
    model: CARTESIA_STT_MODEL,
    encoding: "pcm_s16le",
    sample_rate: String(sampleRate),
    cartesia_version: CARTESIA_VERSION,
    access_token: accessToken,
  });
  return `wss://api.cartesia.ai/stt/turns/websocket?${params.toString()}`;
}
