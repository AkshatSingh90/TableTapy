import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import { allocateUniquePaiseAmount, buildFamAppUpiLinks } from "@/lib/famappParser";
import { expireOverduePaymentOrders } from "@/lib/famappGateway";

export const runtime = "nodejs";

const SESSION_EXPIRY_MINUTES = 5;
const LATE_WINDOW_MINUTES = 35;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const token = String(body?.token || "").trim();
    const forceNew = Boolean(body?.forceNew);

    if (!token) {
      return NextResponse.json({ ok: false, error: "Missing payment token." }, { status: 400 });
    }

    const upiId = (process.env.FAMAPP_UPI_ID || "9380985390@fam").trim();
    const admin = getSupabaseAdmin();

    const { data: link, error: linkErr } = await admin
      .from("payment_links")
      .select("*, restaurants(id, name, slug, account_status, subscription_plan)")
      .eq("token", token)
      .maybeSingle();

    if (linkErr) {
      throw new Error(linkErr.message);
    }

    if (!link) {
      return NextResponse.json({ ok: false, error: "Invalid or unknown payment link." }, { status: 404 });
    }

    const restaurant = link.restaurants || null;

    if (link.status === "CANCELLED") {
      return NextResponse.json({
        ok: true,
        linkStatus: "CANCELLED",
        link,
        restaurant,
      });
    }

    if (link.status === "PAID") {
      const { data: paidOrder } = link.paid_order_id
        ? await admin.from("payment_orders").select("*").eq("order_id", link.paid_order_id).maybeSingle()
        : { data: null };

      let txRow = null;
      if (paidOrder?.transaction_id) {
        const { data: t } = await admin
          .from("payment_transactions")
          .select("tx_id, utr, fam_tx_id, sender, received_at")
          .eq("tx_id", paidOrder.transaction_id)
          .maybeSingle();
        txRow = t;
      }

      return NextResponse.json({
        ok: true,
        linkStatus: "PAID",
        link,
        restaurant,
        order: paidOrder,
        transaction: txRow,
      });
    }

    await expireOverduePaymentOrders(admin);
    const nowIso = new Date().toISOString();

    // Reuse an active unexpired PENDING session for this link unless user asked for a fresh one
    if (!forceNew) {
      const { data: existingPending } = await admin
        .from("payment_orders")
        .select("*")
        .eq("payment_link_id", link.id)
        .eq("status", "PENDING")
        .gt("expires_at", nowIso)
        .order("created_at", { ascending: false })
        .limit(1);

      if (existingPending && existingPending.length > 0) {
        const order = existingPending[0];
        const links = buildFamAppUpiLinks({
          upiId,
          merchantName: "Tabletapy",
          amount: Number(order.amount),
          orderId: order.order_id,
        });
        return NextResponse.json({
          ok: true,
          linkStatus: "OPEN",
          link,
          restaurant,
          order,
          upiLink: links.upiLink,
          gpayLink: links.gpayLink,
          upiId,
        });
      }
    }

    // Gather all occupied paise across PENDING + recent 35-min EXPIRED orders so concurrent/late payments never collide
    const recentCutoffIso = new Date(Date.now() - LATE_WINDOW_MINUTES * 60 * 1000).toISOString();
    const { data: occupiedRows } = await admin
      .from("payment_orders")
      .select("amount_paise, status, expires_at")
      .or(`status.eq.PENDING,and(status.eq.EXPIRED,expires_at.gte.${recentCutoffIso})`);

    const occupiedSet = new Set<number>(
      (occupiedRows || []).map((r: any) => Number(r.amount_paise)).filter((n) => Number.isFinite(n))
    );

    const { amount, amountPaise } = allocateUniquePaiseAmount(Number(link.amount), occupiedSet);
    const orderId = `FAM_${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
    const expiresAt = new Date(Date.now() + SESSION_EXPIRY_MINUTES * 60 * 1000).toISOString();
    const { upiLink, gpayLink } = buildFamAppUpiLinks({
      upiId,
      merchantName: "Tabletapy",
      amount,
      orderId,
    });

    const { data: createdOrder, error: orderErr } = await admin
      .from("payment_orders")
      .insert({
        order_id: orderId,
        payment_link_id: link.id,
        restaurant_id: link.restaurant_id,
        base_amount: Number(link.amount),
        amount,
        amount_paise: amountPaise,
        status: "PENDING",
        late_payment: false,
        upi_link: upiLink,
        expires_at: expiresAt,
      })
      .select("*")
      .single();

    if (orderErr) {
      throw orderErr;
    }

    return NextResponse.json({
      ok: true,
      linkStatus: "OPEN",
      link,
      restaurant,
      order: createdOrder,
      upiLink,
      gpayLink,
      upiId,
    });
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: err?.message || "Could not initialize payment session." },
      { status: 500 }
    );
  }
}
