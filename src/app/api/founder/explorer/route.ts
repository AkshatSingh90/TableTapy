import { NextRequest, NextResponse } from "next/server";
import { requireFounderContext, safeAdminSelect, logFounderAudit } from "@/lib/founderServer";
import {
  buildRestaurantXrayAnalytics,
  computeRestaurantTelemetry,
  extractFeatureFlags,
} from "@/lib/founderAnalytics";
import { ALLOWED_EXPLORER_TABLES, rowsToCsv } from "@/lib/founderAnalytics";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const ctx = await requireFounderContext();
  if ("errorResponse" in ctx) return ctx.errorResponse;
  const { admin } = ctx;

  try {
    const search = req.nextUrl.searchParams;
    const tableKey = String(search.get("table") || "restaurants").trim();
    const restaurantId = String(search.get("restaurantId") || "").trim();
    const q = String(search.get("q") || "").trim().toLowerCase();
    const format = String(search.get("format") || "json").toLowerCase();
    const limit = Math.max(1, Math.min(200, Number(search.get("limit") || 50) || 50));
    const offset = Math.max(0, Number(search.get("offset") || 0) || 0);

    const meta = ALLOWED_EXPLORER_TABLES[tableKey];
    if (!meta) {
      return NextResponse.json({ ok: false, error: `Unsupported table: ${tableKey}` }, { status: 400 });
    }

    let query = admin
      .from(meta.table)
      .select("*", { count: "exact" })
      .order(meta.orderBy, { ascending: false });

    if (restaurantId && meta.restaurantIdColumn) {
      query = query.eq(meta.restaurantIdColumn, restaurantId);
    }

    // Fetch bounded batch; if searching text across flexible columns, filter reliably
    const fetchLimit = q ? Math.min(500, limit + offset + 250) : limit;
    query = q ? query.range(0, fetchLimit - 1) : query.range(offset, offset + limit - 1);

    const { data, error, count } = await query;
    if (error) {
      const safe = await safeAdminSelect(Promise.resolve({ data: null, error }));
      if (safe.missingTable) {
        return NextResponse.json({
          ok: true,
          table: meta,
          rows: [],
          totalCount: 0,
          missingTable: true,
        });
      }
      return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    }

    let rows: any[] = Array.isArray(data) ? data : [];
    if (q) {
      rows = rows.filter((row) =>
        meta.searchColumns.some((col) =>
          String(row?.[col] ?? "")
            .toLowerCase()
            .includes(q)
        ) || String(row?.[meta.primaryKey] ?? "").toLowerCase().includes(q)
      );
    }

    if (format === "csv") {
      const csv = rowsToCsv(rows);
      return new NextResponse(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="tabletapy-${meta.table}.csv"`,
        },
      });
    }

    return NextResponse.json({
      ok: true,
      table: meta,
      rows: q ? rows.slice(offset, offset + limit) : rows,
      totalCount: q ? rows.length : count ?? rows.length,
      missingTable: false,
      availableTables: Object.values(ALLOWED_EXPLORER_TABLES),
    });
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: err?.message || "Explorer query failed." },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  const ctx = await requireFounderContext();
  if ("errorResponse" in ctx) return ctx.errorResponse;
  const { founder, admin } = ctx;

  try {
    const body = await req.json().catch(() => ({}));
    const tableKey = String(body?.table || "").trim();
    const id = String(body?.id || "").trim();
    const rawUpdates = body?.updates;

    const meta = ALLOWED_EXPLORER_TABLES[tableKey];
    if (!meta) {
      return NextResponse.json({ ok: false, error: "Unsupported table." }, { status: 400 });
    }
    if (!meta.writable) {
      return NextResponse.json({ ok: false, error: `${meta.label} is read-only.` }, { status: 403 });
    }
    if (!id || !rawUpdates || typeof rawUpdates !== "object" || Array.isArray(rawUpdates)) {
      return NextResponse.json({ ok: false, error: "Row id and updates object are required." }, { status: 400 });
    }

    const sanitizedUpdates: Record<string, any> = {};
    for (const [key, val] of Object.entries(rawUpdates)) {
      if (!meta.blockedEditColumns.includes(key)) {
        sanitizedUpdates[key] = val;
      }
    }

    if (Object.keys(sanitizedUpdates).length === 0) {
      return NextResponse.json({ ok: false, error: "No editable fields provided." }, { status: 400 });
    }

    const { data: updated, error } = await admin
      .from(meta.table)
      .update(sanitizedUpdates)
      .eq(meta.primaryKey, id)
      .select("*")
      .single();

    if (error) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
    }

    await logFounderAudit(admin, founder.email || "founder", {
      restaurantId: updated?.restaurant_id || (meta.table === "restaurants" ? updated?.id : null),
      action: "EXPLORER_UPDATE_ROW",
      targetTable: meta.table,
      targetId: id,
      summary: `Edited ${meta.label} row (${id})`,
      details: { updatedKeys: Object.keys(sanitizedUpdates) },
    });

    return NextResponse.json({ ok: true, row: updated });
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: err?.message || "Failed updating row." },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  const ctx = await requireFounderContext();
  if ("errorResponse" in ctx) return ctx.errorResponse;
  const { founder, admin } = ctx;

  try {
    const tableKey = String(req.nextUrl.searchParams.get("table") || "").trim();
    const id = String(req.nextUrl.searchParams.get("id") || "").trim();

    const meta = ALLOWED_EXPLORER_TABLES[tableKey];
    if (!meta) {
      return NextResponse.json({ ok: false, error: "Unsupported table." }, { status: 400 });
    }
    if (!meta.deletable) {
      return NextResponse.json({ ok: false, error: `${meta.label} rows cannot be deleted.` }, { status: 403 });
    }
    if (!id) {
      return NextResponse.json({ ok: false, error: "Row id is required." }, { status: 400 });
    }

    const { error } = await admin.from(meta.table).delete().eq(meta.primaryKey, id);
    if (error) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
    }

    await logFounderAudit(admin, founder.email || "founder", {
      action: "EXPLORER_DELETE_ROW",
      targetTable: meta.table,
      targetId: id,
      summary: `Deleted ${meta.label} row (${id})`,
    });

    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: err?.message || "Failed deleting row." },
      { status: 500 }
    );
  }
}
