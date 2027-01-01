import { NextResponse } from "next/server";
import { requireFounderAuth } from "@/lib/billingAuth";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";

export async function requireFounderContext() {
  const founder = await requireFounderAuth();
  if (!founder) {
    return {
      errorResponse: NextResponse.json(
        { ok: false, error: "Founder authentication required." },
        { status: 401 }
      ),
    };
  }
  const admin = getSupabaseAdmin();
  return { founder, admin };
}

export function isMissingRelationError(err: any): boolean {
  const msg = String(err?.message || err || "").toLowerCase();
  return (
    err?.code === "42P01" ||
    msg.includes("does not exist") ||
    msg.includes("could not find the table") ||
    msg.includes("schema cache")
  );
}

export async function safeAdminSelect<T = any>(
  queryPromise: PromiseLike<{ data: T[] | null; error: any }>
): Promise<{ rows: T[]; missingTable: boolean; error: string | null }> {
  try {
    const { data, error } = await queryPromise;
    if (error) {
      if (isMissingRelationError(error)) {
        return { rows: [], missingTable: true, error: null };
      }
      return { rows: [], missingTable: false, error: error.message || "Query error" };
    }
    return { rows: Array.isArray(data) ? data : [], missingTable: false, error: null };
  } catch (err: any) {
    if (isMissingRelationError(err)) {
      return { rows: [], missingTable: true, error: null };
    }
    return { rows: [], missingTable: false, error: err?.message || "Query failed" };
  }
}

export async function logFounderAudit(
  admin: ReturnType<typeof getSupabaseAdmin>,
  founderEmail: string,
  entry: {
    restaurantId?: string | null;
    action: string;
    targetTable?: string;
    targetId?: string;
    summary: string;
    details?: Record<string, any>;
  }
): Promise<void> {
  try {
    await admin.from("founder_audit_logs").insert({
      founder_email: founderEmail,
      restaurant_id: entry.restaurantId || null,
      action: entry.action,
      target_table: entry.targetTable || null,
      target_id: entry.targetId || null,
      summary: entry.summary,
      details_json: entry.details || {},
    });
  } catch {
    // Non-blocking audit logger if founder_audit_logs hasn't been migrated yet
  }
}
