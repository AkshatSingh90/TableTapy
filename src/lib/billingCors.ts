import { NextRequest, NextResponse } from "next/server";

const ALLOWED_ORIGINS = new Set([
  "https://tabletapy.online",
  "https://www.tabletapy.online",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://tauri.localhost",
  "https://tauri.localhost",
  "tauri://localhost",
]);

export function resolveBillingCorsOrigin(req?: NextRequest | null): string {
  const origin = req?.headers.get("origin") || "";
  if (!origin) return "*";
  if (
    ALLOWED_ORIGINS.has(origin) ||
    origin.endsWith(".tabletapy.online") ||
    origin.endsWith(".tauri.localhost")
  ) {
    return origin;
  }
  return "*";
}

export function withBillingCors<T>(res: NextResponse<T>, req?: NextRequest | null): NextResponse<T> {
  res.headers.set("Access-Control-Allow-Origin", resolveBillingCorsOrigin(req));
  res.headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.headers.set("Vary", "Origin");
  return res;
}

export function billingOptionsResponse(req: NextRequest): NextResponse {
  return withBillingCors(new NextResponse(null, { status: 204 }), req);
}
