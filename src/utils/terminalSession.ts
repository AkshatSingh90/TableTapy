import crypto from "crypto";
import { NextRequest } from "next/server";

export const TERMINAL_COOKIE_NAME = "tt_pos_terminal";
const TERMINAL_SESSION_TTL_SEC = 30 * 24 * 60 * 60; // 30 days

export interface TerminalSessionPayload {
  restaurantId: string;
  uid: string;
  exp: number;
}

const g = globalThis as unknown as { __ttEphemeralSecret?: string };

function getSigningSecret(): string {
  const configured =
    process.env.TERMINAL_SESSION_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.IMAGEKIT_PRIVATE_KEY;
  if (configured) return configured;

  // Never fall back to NEXT_PUBLIC_* keys; use a per-process random server secret if env isn't set
  if (!g.__ttEphemeralSecret) {
    g.__ttEphemeralSecret = crypto.randomBytes(32).toString("hex");
  }
  return g.__ttEphemeralSecret;
}

export function signTerminalSession(restaurantId: string, uid: string): string {
  const payload: TerminalSessionPayload = {
    restaurantId,
    uid,
    exp: Math.floor(Date.now() / 1000) + TERMINAL_SESSION_TTL_SEC,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf-8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", getSigningSecret())
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifyTerminalSessionToken(token?: string | null): TerminalSessionPayload | null {
  if (!token || !token.includes(".")) return null;
  const [encoded, sig] = token.split(".");
  if (!encoded || !sig) return null;

  try {
    const expectedSig = crypto
      .createHmac("sha256", getSigningSecret())
      .update(encoded)
      .digest("base64url");
    const sigBuf = Buffer.from(sig, "utf-8");
    const expBuf = Buffer.from(expectedSig, "utf-8");
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }

    const decoded = JSON.parse(Buffer.from(encoded, "base64url").toString("utf-8")) as TerminalSessionPayload;
    if (!decoded?.restaurantId || !decoded?.uid || !decoded?.exp) return null;
    if (decoded.exp < Math.floor(Date.now() / 1000)) return null;
    return decoded;
  } catch {
    return null;
  }
}

export function readTerminalSessionFromRequest(req: NextRequest): TerminalSessionPayload | null {
  const token = req.cookies.get(TERMINAL_COOKIE_NAME)?.value;
  return verifyTerminalSessionToken(token);
}
