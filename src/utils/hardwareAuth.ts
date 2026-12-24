import { NextRequest } from "next/server";
import { createClient } from "@/utils/supabase/server";
import { readTerminalSessionFromRequest } from "@/utils/terminalSession";

function isLoopbackRequest(req: NextRequest | Request): boolean {
  const host = (req.headers.get("host") || "").toLowerCase();
  const fwd = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim().toLowerCase();
  const realIp = (req.headers.get("x-real-ip") || "").trim().toLowerCase();

  const isLocalHostHeader =
    host.startsWith("localhost:") ||
    host === "localhost" ||
    host.startsWith("127.0.0.1:") ||
    host === "127.0.0.1" ||
    host.startsWith("[::1]:");

  // If behind a proxy with external IP forwarded, do not trust host header alone
  if (fwd && fwd !== "127.0.0.1" && fwd !== "::1" && fwd !== "::ffff:127.0.0.1") {
    return false;
  }
  if (realIp && realIp !== "127.0.0.1" && realIp !== "::1" && realIp !== "::ffff:127.0.0.1") {
    return false;
  }
  return isLocalHostHeader;
}

/**
 * Protects `/api/hardware/*` endpoints so anonymous LAN/internet scanners cannot
 * probe private subnets or spam printers, while keeping local POS & Tauri zero-friction.
 */
export async function authorizeHardwareRequest(req: NextRequest | Request): Promise<boolean> {
  if (isLoopbackRequest(req)) {
    return true;
  }

  try {
    if ("cookies" in req) {
      const terminal = readTerminalSessionFromRequest(req as NextRequest);
      if (terminal?.restaurantId) return true;
    }

    const supabase = await createClient();
    const authHeader = req.headers.get("authorization") || "";
    const bearer = authHeader.toLowerCase().startsWith("bearer ")
      ? authHeader.slice(7).trim()
      : "";
    const {
      data: { user },
    } = bearer ? await supabase.auth.getUser(bearer) : await supabase.auth.getUser();
    if (user) return true;
  } catch {}

  return false;
}
