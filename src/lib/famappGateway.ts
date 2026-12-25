import crypto from "node:crypto";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import {
  isAllowedFamSender,
  parseFamAppCreditEmail,
  ParsedFamAppCredit,
  stripEmailHtml,
} from "@/lib/famappParser";

const POLL_THROTTLE_MS = 4000;
const MANUAL_POLL_THROTTLE_MS = 1800;
const LATE_RECOVERY_WINDOW_MS = 30 * 60 * 1000;

interface GmailMessagePart {
  mimeType?: string;
  body?: { data?: string };
  parts?: GmailMessagePart[];
}

interface GmailMessageDetail {
  id: string;
  internalDate?: string;
  payload?: GmailMessagePart & {
    headers?: Array<{ name?: string; value?: string }>;
  };
}

function decodeBase64Url(data?: string): string {
  if (!data) return "";
  const normalized = data.replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(normalized, "base64").toString("utf8");
}

function collectBodyText(part?: GmailMessagePart): { plain: string; html: string } {
  if (!part) return { plain: "", html: "" };
  let plain = "";
  let html = "";

  const mime = (part.mimeType || "").toLowerCase();
  if (mime === "text/plain" && part.body?.data) {
    plain += " " + decodeBase64Url(part.body.data);
  } else if (mime === "text/html" && part.body?.data) {
    html += " " + decodeBase64Url(part.body.data);
  } else if (!part.parts && part.body?.data) {
    html += " " + decodeBase64Url(part.body.data);
  }

  if (Array.isArray(part.parts)) {
    for (const child of part.parts) {
      const nested = collectBodyText(child);
      if (nested.plain) plain += " " + nested.plain;
      if (nested.html) html += " " + nested.html;
    }
  }

  return { plain: plain.trim(), html: html.trim() };
}

async function getGmailAccessToken(): Promise<string> {
  const clientId = (process.env.GMAIL_CLIENT_ID || "").trim();
  const clientSecret = (process.env.GMAIL_CLIENT_SECRET || "").trim();
  const refreshToken = (process.env.GMAIL_REFRESH_TOKEN || "").trim();

  if (
    !clientId ||
    !clientSecret ||
    !refreshToken ||
    clientSecret.includes("PASTE_YOUR_") ||
    clientSecret === clientId
  ) {
    throw new Error(
      "Gmail OAuth credentials are incomplete. Ensure GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET (GOCSPX-...), and GMAIL_REFRESH_TOKEN are configured."
    );
  }

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }).toString(),
    cache: "no-store",
    signal: AbortSignal.timeout(6000),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.access_token) {
    throw new Error(data?.error_description || data?.error || "Failed to refresh Gmail access token.");
  }

  return String(data.access_token);
}

/** Expires overdue PENDING payment_orders in Supabase cleanly. */
export async function expireOverduePaymentOrders(admin = getSupabaseAdmin()): Promise<void> {
  const nowIso = new Date().toISOString();
  await admin
    .from("payment_orders")
    .update({ status: "EXPIRED" })
    .eq("status", "PENDING")
    .lt("expires_at", nowIso);
}

async function activateRestaurantSubscription(
  admin: ReturnType<typeof getSupabaseAdmin>,
  restaurantId: string,
  planLabel: string,
  durationDays: number
): Promise<void> {
  const safeDays = Math.max(1, durationDays || 30);
  const endsAtIso = new Date(Date.now() + safeDays * 86400000).toISOString();

  const { data: restRow } = await admin
    .from("restaurants")
    .select("id, bg_image")
    .eq("id", restaurantId)
    .maybeSingle();

  let parsedBg: Record<string, any> = {};
  if (restRow?.bg_image) {
    try {
      parsedBg =
        typeof restRow.bg_image === "string" ? JSON.parse(restRow.bg_image) : restRow.bg_image || {};
    } catch {
      parsedBg = {};
    }
  }

  const nextBg = {
    ...parsedBg,
    saasAccount: {
      ...(parsedBg.saasAccount || {}),
      status: "ACTIVE",
      plan: planLabel,
      trialEndsAt: endsAtIso,
      subscriptionEndsAt: endsAtIso,
      reason: "",
      activatedAt: new Date().toISOString(),
    },
  };

  await admin
    .from("restaurants")
    .update({
      account_status: "ACTIVE",
      subscription_plan: planLabel,
      trial_ends_at: endsAtIso,
      blocked_reason: null,
      bg_image: JSON.stringify(nextBg),
    })
    .eq("id", restaurantId);
}

async function matchOrderAndActivate(
  admin: ReturnType<typeof getSupabaseAdmin>,
  tx: {
    txId: string;
    parsed: ParsedFamAppCredit;
    receivedAtIso: string;
  }
): Promise<string | null> {
  const { parsed, txId, receivedAtIso } = tx;
  const lateCutoffIso = new Date(Date.now() - LATE_RECOVERY_WINDOW_MS).toISOString();
  let matchedOrder: any = null;
  let isLate = false;

  // Priority 1: Direct FAM_XXXXXXXX order note match (pending or recent expired)
  if (parsed.noteOrderId) {
    const { data: directOrder } = await admin
      .from("payment_orders")
      .select("*")
      .eq("order_id", parsed.noteOrderId)
      .in("status", ["PENDING", "EXPIRED"])
      .eq("amount_paise", parsed.amountPaise)
      .maybeSingle();

    if (directOrder) {
      if (directOrder.status === "PENDING") {
        matchedOrder = directOrder;
        isLate = false;
      } else if (directOrder.expires_at >= lateCutoffIso) {
        matchedOrder = directOrder;
        isLate = true;
      }
    }
  }

  // Priority 2: Oldest active PENDING order matching exact uniquePaise amount
  if (!matchedOrder) {
    const { data: pendingMatches } = await admin
      .from("payment_orders")
      .select("*")
      .eq("status", "PENDING")
      .eq("amount_paise", parsed.amountPaise)
      .order("created_at", { ascending: true })
      .limit(1);

    if (pendingMatches && pendingMatches.length > 0) {
      matchedOrder = pendingMatches[0];
      isLate = false;
    }
  }

  // Priority 3: Recently expired order within 30-min late-payment recovery window
  if (!matchedOrder) {
    const { data: lateMatches } = await admin
      .from("payment_orders")
      .select("*")
      .eq("status", "EXPIRED")
      .eq("amount_paise", parsed.amountPaise)
      .gte("expires_at", lateCutoffIso)
      .order("created_at", { ascending: false })
      .limit(1);

    if (lateMatches && lateMatches.length > 0) {
      matchedOrder = lateMatches[0];
      isLate = true;
    }
  }

  if (!matchedOrder) return null;

  // Atomically claim the order so concurrent polls never double-activate
  const { data: claimedRows } = await admin
    .from("payment_orders")
    .update({
      status: "PAID",
      late_payment: isLate,
      paid_at: receivedAtIso,
      transaction_id: txId,
    })
    .eq("order_id", matchedOrder.order_id)
    .in("status", ["PENDING", "EXPIRED"])
    .select("*");

  if (!claimedRows || claimedRows.length === 0) {
    return null;
  }

  await admin
    .from("payment_transactions")
    .update({ matched_order_id: matchedOrder.order_id })
    .eq("tx_id", txId);

  const { data: linkRow } = await admin
    .from("payment_links")
    .update({
      status: "PAID",
      paid_order_id: matchedOrder.order_id,
      paid_at: receivedAtIso,
    })
    .eq("id", matchedOrder.payment_link_id)
    .select("plan_label, duration_days")
    .maybeSingle();

  await activateRestaurantSubscription(
    admin,
    matchedOrder.restaurant_id,
    linkRow?.plan_label || "Pro Active",
    Number(linkRow?.duration_days) || 30
  );

  return matchedOrder.order_id;
}

export interface PollGmailResult {
  polled: boolean;
  throttled: boolean;
  checkedMessages: number;
  matchedCount: number;
  error?: string;
}

/**
 * Polls Gmail REST API (INBOX + SPAM via includeSpamTrash=true) on demand.
 * Throttled via `gateway_state` row `id = 1` so rapid status polling never floods Google.
 */
export async function pollGmailOnce(options?: { manual?: boolean }): Promise<PollGmailResult> {
  const admin = getSupabaseAdmin();
  const throttleMs = options?.manual ? MANUAL_POLL_THROTTLE_MS : POLL_THROTTLE_MS;
  const cutoffIso = new Date(Date.now() - throttleMs).toISOString();
  const nowIso = new Date().toISOString();

  // Ensure singleton row exists
  await admin
    .from("gateway_state")
    .upsert({ id: 1 }, { onConflict: "id", ignoreDuplicates: true });

  // Atomic throttle claim
  const { data: claimedState } = await admin
    .from("gateway_state")
    .update({ last_polled_at: nowIso })
    .eq("id", 1)
    .or(`last_polled_at.is.null,last_polled_at.lt.${cutoffIso}`)
    .select("id");

  if (!claimedState || claimedState.length === 0) {
    return { polled: false, throttled: true, checkedMessages: 0, matchedCount: 0 };
  }

  let checkedMessages = 0;
  let matchedCount = 0;

  try {
    await expireOverduePaymentOrders(admin);

    const accessToken = await getGmailAccessToken();
    const listUrl =
      "https://gmail.googleapis.com/gmail/v1/users/me/messages?includeSpamTrash=true&q=" +
      encodeURIComponent("newer_than:2d") +
      "&maxResults=25";

    const listRes = await fetch(listUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    const listJson = await listRes.json().catch(() => ({}));
    if (!listRes.ok) {
      throw new Error(listJson?.error?.message || "Failed to list Gmail messages.");
    }

    const messages: Array<{ id: string }> = Array.isArray(listJson?.messages) ? listJson.messages : [];
    if (messages.length === 0) {
      await admin.from("gateway_state").update({ last_poll_error: null }).eq("id", 1);
      return { polled: true, throttled: false, checkedMessages: 0, matchedCount: 0 };
    }

    const msgIds = messages.map((m) => m.id);
    const { data: existingTx } = await admin
      .from("payment_transactions")
      .select("email_msg_id")
      .in("email_msg_id", msgIds);

    const seenSet = new Set((existingTx || []).map((r: any) => r.email_msg_id));
    const unseenIds = msgIds.filter((id) => !seenSet.has(id));

    for (const msgId of unseenIds) {
      checkedMessages++;
      const detailUrl = `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(msgId)}?format=full`;
      const detailRes = await fetch(detailUrl, {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: "no-store",
        signal: AbortSignal.timeout(4500),
      });
      if (!detailRes.ok) continue;

      const detail: GmailMessageDetail & { labelIds?: string[] } = await detailRes.json();
      if (Array.isArray(detail.labelIds) && detail.labelIds.includes("TRASH")) {
        continue;
      }
      const headers = detail.payload?.headers || [];
      const fromHeader = headers.find((h) => (h.name || "").toLowerCase() === "from")?.value || "";
      const subject = headers.find((h) => (h.name || "").toLowerCase() === "subject")?.value || "";

      // Security requirement: verify exact FamPay sender before parsing or matching
      if (!isAllowedFamSender(fromHeader, process.env.FAMPAY_ALLOWED_SENDERS)) {
        continue;
      }

      const { plain, html } = collectBodyText(detail.payload);
      const bodyText = plain || stripEmailHtml(html);
      const parsed = parseFamAppCreditEmail({ subject, body: bodyText });
      if (!parsed) {
        continue;
      }

      const txId = `TX_${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
      const receivedAtIso = detail.internalDate
        ? new Date(Number(detail.internalDate)).toISOString()
        : new Date().toISOString();

      // Enforce duplicate prevention via UNIQUE(email_msg_id)
      const { error: insertErr } = await admin.from("payment_transactions").insert({
        tx_id: txId,
        email_msg_id: msgId,
        amount: parsed.amount,
        amount_paise: parsed.amountPaise,
        sender: parsed.sender,
        utr: parsed.utr,
        fam_tx_id: parsed.famTxId,
        raw_snippet: parsed.rawSnippet,
        received_at: receivedAtIso,
      });

      if (insertErr) {
        // Unique constraint violation (23505) means another worker already processed this email
        continue;
      }

      const matchedOrderId = await matchOrderAndActivate(admin, {
        txId,
        parsed,
        receivedAtIso,
      });
      if (matchedOrderId) {
        matchedCount++;
      }
    }

    await admin.from("gateway_state").update({ last_poll_error: null }).eq("id", 1);
    return { polled: true, throttled: false, checkedMessages, matchedCount };
  } catch (err: any) {
    const errMsg = err?.message || "Gmail poll failed";
    await admin.from("gateway_state").update({ last_poll_error: errMsg }).eq("id", 1);
    return { polled: true, throttled: false, checkedMessages, matchedCount, error: errMsg };
  }
}
