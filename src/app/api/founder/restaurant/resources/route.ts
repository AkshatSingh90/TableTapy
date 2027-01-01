import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireFounderContext, logFounderAudit } from "@/lib/founderServer";
import { appendCatalogMetaTag } from "@/utils/menuCatalogMeta";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const ctx = await requireFounderContext();
  if ("errorResponse" in ctx) return ctx.errorResponse;
  const { founder, admin } = ctx;

  try {
    const body = await req.json().catch(() => ({}));
    const restaurantId = String(body?.restaurantId || "").trim();
    const resource = String(body?.resource || "").trim();

    if (!restaurantId || !resource) {
      return NextResponse.json({ ok: false, error: "restaurantId and resource are required." }, { status: 400 });
    }

    if (resource === "location") {
      const name = String(body?.name || "").trim();
      const type = String(body?.type || "TABLE").trim().toUpperCase();
      const secureCode =
        String(body?.secure_code || "").trim() || crypto.randomBytes(4).toString("hex");
      if (!name) {
        return NextResponse.json({ ok: false, error: "Table/Room name is required." }, { status: 400 });
      }
      const { data, error } = await admin
        .from("locations")
        .insert({ restaurant_id: restaurantId, name, type, secure_code: secureCode })
        .select("*")
        .single();
      if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
      await logFounderAudit(admin, founder.email || "founder", {
        restaurantId,
        action: "ADD_LOCATION",
        targetTable: "locations",
        targetId: data.id,
        summary: `Added ${type} "${name}"`,
      });
      return NextResponse.json({ ok: true, row: data });
    }

    if (resource === "menu_item") {
      const bulkItems = Array.isArray(body?.items) ? body.items : null;
      if (bulkItems && bulkItems.length > 0) {
        const payloads = bulkItems
          .map((item: any) => {
            const dishName = String(item?.name || "").trim();
            if (!dishName) return null;
            const desc = appendCatalogMetaTag(String(item?.description || ""), {
              takeawayPrice:
                item?.takeaway_price !== undefined && item?.takeaway_price !== ""
                  ? Number(item.takeaway_price)
                  : undefined,
              gstRate:
                item?.gst_rate !== undefined && item?.gst_rate !== "" ? Number(item.gst_rate) : undefined,
              hsnCode: item?.hsn_code ? String(item.hsn_code) : undefined,
            });
            return {
              restaurant_id: restaurantId,
              name: dishName,
              category: String(item?.category || "Mains").trim() || "Mains",
              base_price: Math.max(0, Number(item?.base_price ?? item?.price ?? 0) || 0),
              is_veg: item?.is_veg !== false,
              is_available: item?.is_available !== false,
              description: desc,
            };
          })
          .filter(Boolean);

        const { data, error } = await admin.from("menu_items_v2").insert(payloads).select("*");
        if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
        await logFounderAudit(admin, founder.email || "founder", {
          restaurantId,
          action: "BULK_ADD_MENU",
          targetTable: "menu_items_v2",
          summary: `Imported ${payloads.length} menu items`,
        });
        return NextResponse.json({ ok: true, rows: data || [] });
      }

      const name = String(body?.name || "").trim();
      const category = String(body?.category || "Mains").trim() || "Mains";
      const basePrice = Math.max(0, Number(body?.base_price ?? 0) || 0);
      if (!name) {
        return NextResponse.json({ ok: false, error: "Dish name is required." }, { status: 400 });
      }
      const desc = appendCatalogMetaTag(String(body?.description || ""), {
        takeawayPrice:
          body?.takeaway_price !== undefined && body?.takeaway_price !== ""
            ? Number(body.takeaway_price)
            : undefined,
        gstRate: body?.gst_rate !== undefined && body?.gst_rate !== "" ? Number(body.gst_rate) : undefined,
        hsnCode: body?.hsn_code ? String(body.hsn_code) : undefined,
      });

      const { data, error } = await admin
        .from("menu_items_v2")
        .insert({
          restaurant_id: restaurantId,
          name,
          category,
          base_price: basePrice,
          is_veg: body?.is_veg !== false,
          is_available: body?.is_available !== false,
          description: desc,
        })
        .select("*")
        .single();
      if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
      await logFounderAudit(admin, founder.email || "founder", {
        restaurantId,
        action: "ADD_MENU_ITEM",
        targetTable: "menu_items_v2",
        targetId: data.id,
        summary: `Added dish "${name}" (₹${basePrice})`,
      });
      return NextResponse.json({ ok: true, row: data });
    }

    if (resource === "staff") {
      const name = String(body?.name || "").trim();
      const role = String(body?.role || "CAPTAIN").trim().toUpperCase();
      const phone = String(body?.phone || "").trim();
      if (!name) {
        return NextResponse.json({ ok: false, error: "Staff name is required." }, { status: 400 });
      }
      const staffMeta = {
        name,
        role,
        phone,
        assigned_tables: Array.isArray(body?.assigned_tables) ? body.assigned_tables : ["ALL"],
        restaurant_id: restaurantId,
        created_at: new Date().toISOString(),
      };
      const { data, error } = await admin
        .from("inventory_items")
        .insert({
          restaurant_id: restaurantId,
          category: "STAFF_ROSTER",
          name: `STAFF:${JSON.stringify(staffMeta)}`,
          stock: 1,
          threshold: 0,
        })
        .select("*")
        .single();
      if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
      await logFounderAudit(admin, founder.email || "founder", {
        restaurantId,
        action: "ADD_STAFF",
        targetTable: "inventory_items",
        targetId: data.id,
        summary: `Added ${role} "${name}"`,
      });
      return NextResponse.json({ ok: true, row: data });
    }

    if (resource === "order_action") {
      const action = String(body?.action || "").trim();
      if (action === "purge_test_orders") {
        const confirmSlug = String(body?.confirmSlug || "").trim().toLowerCase();
        const { data: rest } = await admin
          .from("restaurants")
          .select("slug")
          .eq("id", restaurantId)
          .maybeSingle();
        if (!rest || confirmSlug !== String(rest.slug || "").toLowerCase()) {
          return NextResponse.json(
            { ok: false, error: "Confirm slug mismatch before purging orders." },
            { status: 400 }
          );
        }
        const { error } = await admin.from("orders").delete().eq("restaurant_id", restaurantId);
        if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
        await logFounderAudit(admin, founder.email || "founder", {
          restaurantId,
          action: "PURGE_ORDERS",
          targetTable: "orders",
          summary: `Purged all orders for ${rest.slug}`,
        });
        return NextResponse.json({ ok: true });
      }
    }

    return NextResponse.json({ ok: false, error: `Unknown resource: ${resource}` }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: err?.message || "Failed saving resource." },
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
    const resource = String(body?.resource || "").trim();
    const id = String(body?.id || "").trim();
    const updates = body?.updates && typeof body.updates === "object" ? body.updates : {};

    if (!resource || !id) {
      return NextResponse.json({ ok: false, error: "resource and id are required." }, { status: 400 });
    }

    const tableMap: Record<string, string> = {
      location: "locations",
      menu_item: "menu_items_v2",
      order: "orders",
    };

    const tableName = tableMap[resource];
    if (!tableName) {
      return NextResponse.json({ ok: false, error: `Unsupported resource: ${resource}` }, { status: 400 });
    }

    const { id: _id, restaurant_id: _rid, created_at: _ca, ...safeUpdates } = updates;
    const { data, error } = await admin
      .from(tableName)
      .update(safeUpdates)
      .eq("id", id)
      .select("*")
      .single();

    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });

    await logFounderAudit(admin, founder.email || "founder", {
      restaurantId: data?.restaurant_id || null,
      action: `UPDATE_${resource.toUpperCase()}`,
      targetTable: tableName,
      targetId: id,
      summary: `Updated ${resource} (${id})`,
    });

    return NextResponse.json({ ok: true, row: data });
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: err?.message || "Failed updating resource." },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  const ctx = await requireFounderContext();
  if ("errorResponse" in ctx) return ctx.errorResponse;
  const { founder, admin } = ctx;

  try {
    const resource = String(req.nextUrl.searchParams.get("resource") || "").trim();
    const id = String(req.nextUrl.searchParams.get("id") || "").trim();

    const tableMap: Record<string, string> = {
      location: "locations",
      menu_item: "menu_items_v2",
      staff: "inventory_items",
      order: "orders",
    };
    const tableName = tableMap[resource];
    if (!tableName || !id) {
      return NextResponse.json({ ok: false, error: "Valid resource and id are required." }, { status: 400 });
    }

    const { error } = await admin.from(tableName).delete().eq("id", id);
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });

    await logFounderAudit(admin, founder.email || "founder", {
      action: `DELETE_${resource.toUpperCase()}`,
      targetTable: tableName,
      targetId: id,
      summary: `Deleted ${resource} (${id})`,
    });

    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: err?.message || "Failed deleting resource." },
      { status: 500 }
    );
  }
}
