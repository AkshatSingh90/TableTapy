"use client";

import React, { use, useEffect, useMemo, useState } from "react";
import { createClient } from "@/utils/supabase/client";
import { formatInr } from "@/utils/adminConfig";
import { classifyTender, extractB2BInfo, isTakeawayOrder, parseOrderLineItems } from "@/utils/ownerIntelligence";
import { computeTablePayableSummary } from "@/utils/paymentHelpers";
import { DEFAULT_RESTAURANT_CONFIG, parseConfigFromRestaurant, RestaurantConfig } from "@/utils/tax";
import {
  Building2,
  Check,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Printer,
  Star,
  Users,
} from "lucide-react";

function extractGoogleReviewUrl(restRow: any): string {
  if (!restRow?.bg_image) return "";
  try {
    const parsed = typeof restRow.bg_image === "string" ? JSON.parse(restRow.bg_image) : restRow.bg_image;
    return typeof parsed?.googleReviewUrl === "string" ? parsed.googleReviewUrl.trim() : "";
  } catch {
    return "";
  }
}

export default function PublicSmartBillPage({ params }: { params: Promise<{ billId: string }> }) {
  const { billId } = use(params);
  const supabase = createClient();

  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [order, setOrder] = useState<any>(null);
  const [restaurant, setRestaurant] = useState<any>(null);
  const [restConfig, setRestConfig] = useState<RestaurantConfig>(DEFAULT_RESTAURANT_CONFIG);
  const [googleReviewUrl, setGoogleReviewUrl] = useState("");

  // Interactive guest helpers
  const [splitCount, setSplitCount] = useState(1);
  const [b2bOpen, setB2bOpen] = useState(false);
  const [gstin, setGstin] = useState("");
  const [company, setCompany] = useState("");
  const [savingB2B, setSavingB2B] = useState(false);
  const [b2bError, setB2bError] = useState("");
  const [b2bSuccess, setB2bSuccess] = useState(false);

  // Smart Review Router
  const [rating, setRating] = useState<number>(0);
  const [feedbackText, setFeedbackText] = useState("");
  const [feedbackSent, setFeedbackSent] = useState(false);
  const [sendingFeedback, setSendingFeedback] = useState(false);

  useEffect(() => {
    const loadBill = async () => {
      setLoading(true);
      try {
        // Support UUID order id cleanly
        const { data: ordData, error: ordErr } = await supabase
          .from("orders")
          .select("*")
          .eq("id", billId)
          .maybeSingle();

        if (ordErr || !ordData) {
          setNotFound(true);
          setLoading(false);
          return;
        }

        setOrder(ordData);
        const existingB2B = extractB2BInfo(ordData);
        setGstin(existingB2B.gstin);
        setCompany(existingB2B.company);

        if (ordData.restaurant_id) {
          const { data: restRow } = await supabase
            .from("restaurants")
            .select("id, name, address, phone, bg_image")
            .eq("id", ordData.restaurant_id)
            .maybeSingle();

          if (restRow) {
            setRestaurant(restRow);
            setRestConfig(parseConfigFromRestaurant(restRow));
            setGoogleReviewUrl(extractGoogleReviewUrl(restRow));
          }
        }
      } catch {
        setNotFound(true);
      } finally {
        setLoading(false);
      }
    };

    if (billId) loadBill();
  }, [billId]);

  const computed = useMemo(() => {
    if (!order) return null;
    const lines = parseOrderLineItems(order);
    const summary = computeTablePayableSummary([order], restConfig.taxSettings, undefined, {
      isDineIn: !isTakeawayOrder(order),
    });
    const subtotal = summary.subtotal;
    const taxCalc = summary.billCalc;
    const b2b = extractB2BInfo(order);
    return { lines, subtotal, discountAmount: summary.discountAmount, taxCalc, grandTotal: summary.grandTotal, b2b };
  }, [order, restConfig]);

  const handleSaveB2B = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!order) return;
    const normalized = gstin.trim().toUpperCase();
    if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(normalized)) {
      setB2bError("Please enter a valid 15-character GSTIN (e.g. 29ABCDE1234F1Z5).");
      return;
    }

    setSavingB2B(true);
    setB2bError("");
    setB2bSuccess(false);

    try {
      // Try RPC first if SQL migration is deployed
      const { error: rpcErr } = await supabase.rpc("attach_b2b_gstin_to_bill", {
        p_order_id: order.id,
        p_gstin: normalized,
        p_company: company.trim() || null,
      });

      const rawNote = String(order.note || "").replace(/\s*B2B_GSTIN:[A-Z0-9]{15}(?:\|COMPANY:[^|\n]+)?/gi, "").trim();
      const nextNote = `${rawNote ? `${rawNote} ` : ""}B2B_GSTIN:${normalized}${company.trim() ? `|COMPANY:${company.trim()}` : ""}`;

      if (rpcErr) {
        const { error: updErr } = await supabase
          .from("orders")
          .update({ note: nextNote })
          .eq("id", order.id);
        if (updErr) throw updErr;
      }

      setOrder({
        ...order,
        customer_gstin: normalized,
        customer_company: company.trim() || null,
        note: nextNote,
      });
      setB2bSuccess(true);
      setB2bOpen(false);
    } catch (err: any) {
      setB2bError(err?.message || "Could not update GSTIN on this invoice.");
    } finally {
      setSavingB2B(false);
    }
  };

  const handleSubmitPrivateFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!order?.restaurant_id || !feedbackText.trim()) return;
    setSendingFeedback(true);
    try {
      await supabase.from("order_audit_logs").insert({
        restaurant_id: order.restaurant_id,
        order_id: order.id,
        table_no: order.table_no || null,
        event_type: "GUEST_FEEDBACK",
        amount: rating,
        actor_name: order.customer_name || "Guest",
        actor_role: "GUEST",
        reason: feedbackText.trim(),
        metadata: { rating, phone: order.customer_phone || null },
      });
      setFeedbackSent(true);
    } catch {
      setFeedbackSent(true);
    } finally {
      setSendingFeedback(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#FBFBFC] flex items-center justify-center text-zinc-400">
        <Loader2 className="animate-spin" size={28} />
      </div>
    );
  }

  if (notFound || !order || !computed) {
    return (
      <div className="min-h-screen bg-[#FBFBFC] flex flex-col items-center justify-center p-6 text-center">
        <h1 className="text-xl font-bold text-zinc-950">Digital Receipt Not Found</h1>
        <p className="text-sm text-zinc-500 mt-2 max-w-sm">
          This bill link may be invalid or the order has not synced yet.
        </p>
      </div>
    );
  }

  const grandTotal = computed.lines.length > 0 ? computed.grandTotal : Number(order.total || computed.taxCalc.grandTotal || 0);
  const perPerson = splitCount > 1 ? grandTotal / splitCount : grandTotal;

  return (
    <div className="min-h-screen bg-[#FBFBFC] text-zinc-900 py-6 sm:py-10 px-4">
      <div className="max-w-lg mx-auto space-y-4">
        {/* Top Action Strip (hidden on print) */}
        <div className="flex items-center justify-between gap-2 print:hidden">
          <span className="text-xs font-semibold text-zinc-400">TableTapy Digital Receipt</span>
          <button
            type="button"
            onClick={() => window.print()}
            className="px-3.5 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-800 inline-flex items-center gap-1.5 cursor-pointer shadow-2xs"
          >
            <Printer size={13} />
            <span>Save PDF / Print</span>
          </button>
        </div>

        {/* Main Invoice Card */}
        <div className="bg-white border border-zinc-200/80 rounded-3xl shadow-xs overflow-hidden">
          {/* Store Header */}
          <div className="p-6 border-b border-zinc-100 bg-[#FCFBFA] text-center space-y-1.5">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 text-emerald-700 text-[11px] font-bold mb-1">
              <CheckCircle2 size={12} />
              <span>
                {order.payment_status === "PAID"
                  ? `PAID VIA ${classifyTender(order.payment_method)}`
                  : "BILL SUMMARY"}
              </span>
            </div>
            <h1 className="text-xl font-extrabold text-zinc-950 tracking-tight">
              {restaurant?.name || "Restaurant Tax Invoice"}
            </h1>
            {(restaurant?.address || restConfig.taxSettings.receiptAddress) && (
              <p className="text-xs text-zinc-500">
                {restaurant?.address || restConfig.taxSettings.receiptAddress}
              </p>
            )}
            <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px] font-mono text-zinc-500 pt-1">
              {restConfig.taxSettings.gstin && <span>GSTIN: {restConfig.taxSettings.gstin}</span>}
              {restConfig.taxSettings.fssai && <span>FSSAI: {restConfig.taxSettings.fssai}</span>}
            </div>
          </div>

          {/* Invoice Meta */}
          <div className="px-6 py-3.5 border-b border-zinc-100 flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500">
            <div>
              <span className="font-bold text-zinc-900">#{String(order.id).slice(0, 8).toUpperCase()}</span>
              <span> · {order.table_no || "Counter"}</span>
            </div>
            <span>{new Date(order.created_at).toLocaleString()}</span>
          </div>

          {/* B2B Customer GSTIN Banner if attached */}
          {computed.b2b.gstin && (
            <div className="mx-6 mt-4 p-3 rounded-2xl bg-zinc-50 border border-zinc-200/80 flex items-center gap-2.5 text-xs">
              <Building2 size={15} className="text-zinc-700 shrink-0" />
              <div>
                <p className="font-bold text-zinc-950">{computed.b2b.company || "B2B Tax Invoice"}</p>
                <p className="font-mono text-zinc-600">Buyer GSTIN: {computed.b2b.gstin}</p>
              </div>
            </div>
          )}

          {/* Items */}
          <div className="p-6 space-y-2.5">
            {computed.lines.map((line, i) => (
              <div key={i} className="flex items-start justify-between gap-3 text-[13.5px]">
                <div className="text-zinc-800">
                  <span className="font-bold text-zinc-400 mr-2 tabular-nums">{line.qty}×</span>
                  <span className="font-medium">{line.name}</span>
                </div>
                <span className="font-semibold text-zinc-950 tabular-nums shrink-0">{formatInr(line.revenue)}</span>
              </div>
            ))}
          </div>

          {/* Tax Breakdown */}
          <div className="px-6 py-4 bg-zinc-50/70 border-t border-zinc-100 space-y-1.5 text-xs text-zinc-600">
            <div className="flex justify-between">
              <span>Items Subtotal</span>
              <span className="tabular-nums font-medium text-zinc-900">{formatInr(computed.subtotal)}</span>
            </div>
            {computed.taxCalc.totalGst > 0 && (
              <>
                <div className="flex justify-between">
                  <span>CGST ({computed.taxCalc.effectiveCgstRate}%)</span>
                  <span className="tabular-nums">₹{computed.taxCalc.cgstAmount.toFixed(2)}</span>
                </div>
                <div className="flex justify-between">
                  <span>SGST ({computed.taxCalc.effectiveSgstRate}%)</span>
                  <span className="tabular-nums">₹{computed.taxCalc.sgstAmount.toFixed(2)}</span>
                </div>
              </>
            )}
            {computed.taxCalc.serviceChargeAmount > 0 && (
              <div className="flex justify-between">
                <span>Service Charge</span>
                <span className="tabular-nums">{formatInr(computed.taxCalc.serviceChargeAmount)}</span>
              </div>
            )}
            <div className="pt-2.5 mt-2 border-t border-zinc-200/80 flex items-center justify-between text-base font-extrabold text-zinc-950">
              <span>Grand Total</span>
              <span className="tabular-nums">{formatInr(grandTotal)}</span>
            </div>
          </div>

          {/* Interactive Group Split Calculator */}
          <div className="px-6 py-3.5 border-t border-zinc-100 flex items-center justify-between gap-3 print:hidden">
            <div className="flex items-center gap-2 text-xs text-zinc-600">
              <Users size={14} className="text-[#E46254]" />
              <span>Split Bill</span>
            </div>
            <div className="flex items-center gap-2">
              <div className="inline-flex items-center border border-zinc-200 rounded-xl overflow-hidden bg-white">
                <button
                  type="button"
                  onClick={() => setSplitCount((c) => Math.max(1, c - 1))}
                  className="px-2.5 py-1 text-xs font-bold text-zinc-600 hover:bg-zinc-50 cursor-pointer"
                >
                  −
                </button>
                <span className="px-2.5 text-xs font-bold text-zinc-900 tabular-nums">{splitCount}</span>
                <button
                  type="button"
                  onClick={() => setSplitCount((c) => Math.min(20, c + 1))}
                  className="px-2.5 py-1 text-xs font-bold text-zinc-600 hover:bg-zinc-50 cursor-pointer"
                >
                  +
                </button>
              </div>
              {splitCount > 1 && (
                <span className="text-xs font-bold text-[#C85346] tabular-nums">
                  {formatInr(perPerson)} / each
                </span>
              )}
            </div>
          </div>

          {/* Self-Serve B2B GSTIN Claim */}
          <div className="px-6 py-4 border-t border-zinc-100 space-y-3 print:hidden">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-zinc-500">Claiming corporate GST input credit?</span>
              <button
                type="button"
                onClick={() => setB2bOpen((v) => !v)}
                className="text-xs font-semibold text-[#C85346] hover:underline cursor-pointer"
              >
                {b2bOpen ? "Close" : computed.b2b.gstin ? "Update GSTIN" : "Add Company GSTIN"}
              </button>
            </div>

            {b2bOpen && (
              <form onSubmit={handleSaveB2B} className="space-y-2.5 pt-1">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    required
                    value={gstin}
                    onChange={(e) => setGstin(e.target.value.toUpperCase())}
                    placeholder="15-char GSTIN"
                    maxLength={15}
                    className="px-3 py-2 rounded-xl border border-zinc-200 text-xs font-mono outline-none focus:border-[#E46254]"
                  />
                  <input
                    value={company}
                    onChange={(e) => setCompany(e.target.value)}
                    placeholder="Company Name (Optional)"
                    className="px-3 py-2 rounded-xl border border-zinc-200 text-xs outline-none focus:border-[#E46254]"
                  />
                </div>
                {b2bError && <p className="text-[11px] font-semibold text-rose-600">{b2bError}</p>}
                <button
                  type="submit"
                  disabled={savingB2B}
                  className="w-full py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {savingB2B ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                  <span>Generate B2B Tax Invoice</span>
                </button>
              </form>
            )}
            {b2bSuccess && (
              <p className="text-xs font-semibold text-emerald-700">
                B2B GSTIN attached! Tap &ldquo;Save PDF / Print&rdquo; above for your tax invoice.
              </p>
            )}
          </div>
        </div>

        {/* Smart Review Router */}
        <div className="bg-white border border-zinc-200/80 rounded-3xl p-5 text-center space-y-3 shadow-2xs print:hidden">
          <p className="text-xs font-bold uppercase tracking-wider text-zinc-400">Rate Your Experience</p>
          <div className="flex items-center justify-center gap-2">
            {[1, 2, 3, 4, 5].map((star) => (
              <button
                key={star}
                type="button"
                onClick={() => {
                  setRating(star);
                  setFeedbackSent(false);
                }}
                className="p-1.5 cursor-pointer transition-transform hover:scale-110"
              >
                <Star
                  size={26}
                  className={
                    star <= rating ? "fill-[#E46254] text-[#E46254]" : "text-zinc-300"
                  }
                />
              </button>
            ))}
          </div>

          {rating >= 4 && (
            <div className="pt-1 space-y-2">
              <p className="text-xs text-zinc-600">
                Glad you loved dining with us! Your review helps a lot.
              </p>
              {googleReviewUrl ? (
                <a
                  href={googleReviewUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#E46254] hover:bg-[#d55446] text-white text-xs font-semibold"
                >
                  <span>Share 5★ Review on Google</span>
                  <ExternalLink size={13} />
                </a>
              ) : (
                <p className="text-xs font-semibold text-emerald-700">Thank you for your 5-star love!</p>
              )}
            </div>
          )}

          {rating > 0 && rating <= 3 && !feedbackSent && (
            <form onSubmit={handleSubmitPrivateFeedback} className="space-y-2.5 pt-1 text-left">
              <p className="text-xs font-semibold text-zinc-700 text-center">
                We&apos;re sorry it wasn&apos;t perfect. Tell the owner directly:
              </p>
              <textarea
                required
                rows={2}
                value={feedbackText}
                onChange={(e) => setFeedbackText(e.target.value)}
                placeholder="What could we improve today?"
                className="w-full px-3 py-2 rounded-xl border border-zinc-200 text-xs outline-none focus:border-[#E46254]"
              />
              <button
                type="submit"
                disabled={sendingFeedback}
                className="w-full py-2.5 rounded-xl bg-zinc-900 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {sendingFeedback ? "Sending..." : "Send Private Note to Owner"}
              </button>
            </form>
          )}

          {feedbackSent && (
            <p className="text-xs font-semibold text-emerald-700">
              Thank you — your note has been shared privately with the owner.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
