import { NextRequest, NextResponse } from "next/server";

const ALLOWED_DESKTOP_ORIGINS = new Set([
  "http://tauri.localhost",
  "https://tauri.localhost",
  "tauri://localhost",
  "http://localhost:3000",
  "https://www.tabletapy.online",
  "https://tabletapy.online",
]);

/** Applies CORS headers so packaged Tauri desktop POS windows can call cloud auth APIs. */
export function applyDesktopCorsHeaders(req: NextRequest, res: NextResponse): NextResponse {
  const origin = req.headers.get("origin") || "";
  if (ALLOWED_DESKTOP_ORIGINS.has(origin)) {
    res.headers.set("Access-Control-Allow-Origin", origin);
    res.headers.set("Vary", "Origin");
    res.headers.set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
    res.headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
    res.headers.set("Access-Control-Allow-Credentials", "true");
  }
  return res;
}

/** Returns a JSON response decorated with desktop POS CORS headers. */
export function jsonWithCors(
  req: NextRequest,
  body: unknown,
  init?: ResponseInit
): NextResponse {
  return applyDesktopCorsHeaders(req, NextResponse.json(body, init));
}

/** Handles CORS preflight requests from desktop POS shells. */
export function createCorsPreflightResponse(req: NextRequest): NextResponse {
  return applyDesktopCorsHeaders(req, new NextResponse(null, { status: 204 }));
}
