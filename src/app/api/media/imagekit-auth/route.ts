import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { createClient } from "@/utils/supabase/server";
import { readTerminalSessionFromRequest } from "@/utils/terminalSession";

export async function GET(req: NextRequest) {
  const privateKey = process.env.IMAGEKIT_PRIVATE_KEY;
  const publicKey = process.env.NEXT_PUBLIC_IMAGEKIT_PUBLIC_KEY;
  const urlEndpoint = process.env.NEXT_PUBLIC_IMAGEKIT_URL_ENDPOINT;

  if (!privateKey || !publicKey || !urlEndpoint) {
    const missing = [
      !privateKey ? "IMAGEKIT_PRIVATE_KEY" : null,
      !publicKey ? "NEXT_PUBLIC_IMAGEKIT_PUBLIC_KEY" : null,
      !urlEndpoint ? "NEXT_PUBLIC_IMAGEKIT_URL_ENDPOINT" : null,
    ].filter(Boolean);
    return NextResponse.json(
      {
        error: `ImageKit env var(s) missing on server: ${missing.join(", ")}. Add them to your deployment Environment Variables and redeploy.`,
      },
      { status: 500 }
    );
  }

  // Require either an authenticated Supabase user OR a verified Counter POS Terminal session
  const terminalSession = readTerminalSessionFromRequest(req);
  if (!terminalSession) {
    try {
      const supabase = await createClient();
      const authHeader = req.headers.get("authorization") || "";
      const bearerToken = authHeader.toLowerCase().startsWith("bearer ")
        ? authHeader.slice(7).trim()
        : "";
      const {
        data: { user },
      } = bearerToken ? await supabase.auth.getUser(bearerToken) : await supabase.auth.getUser();
      if (!user) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      }
    } catch {
      return NextResponse.json({ error: "Authentication check failed" }, { status: 401 });
    }
  }

  const token = crypto.randomUUID();
  const expire = Math.floor(Date.now() / 1000) + 15 * 60; // 15 minute window
  const signature = crypto
    .createHmac("sha1", privateKey)
    .update(token + String(expire))
    .digest("hex");

  return NextResponse.json({
    token,
    expire,
    signature,
    publicKey,
    urlEndpoint,
  });
}
