"use client";

import React, { useEffect, useState } from "react";
import {
  Building2,
  Check,
  Copy,
  ExternalLink,
  Loader2,
  MessageCircle,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import { formatInr } from "@/utils/adminConfig";
import { BillIntelligence, classifyTender, isTakeawayOrder, parseOrderLineItems } from "@/utils/ownerIntelligence";
import { computeTablePayableSummary } from "@/utils/paymentHelpers";
import { TaxSettings } from "@/utils/tax";

export function BillInspectorModal({
  bill,
  intel,
  restaurantName,
  taxSettings,
  supabase,
  onClose,
  onBillUpdated,
}: {
  bill: any;
  intel?: BillIntelligence;
  restaurantName: string;
  taxSettings: TaxSettings;
  supabase: any;
  onClose: () => void;
  onBillUpdated: (updatedOrder: any) => void;
}) {
  const [copiedLink, setCopiedLink] = useState(false);
  const [gstEditOpen, setGstEditOpen] = useState(false);
  const [gstin, setGstin] = useState(intel?.b2b.gstin || "");
  const [company, setCompany] = useState(intel?.b2b.company || "");
  const [savingGst, setSavingGst] = useState(false);
  const [gstError, setGstError] = useState("");
  const [gstSaved, setGstSaved] = useState(false);

  useEffect(() => {
    setGstin(intel?.b2b.gstin || "");
    setCompany(intel?.b2b.company || "");
    setGstEditOpen(false);
    setGstError("");
    setGstSaved(false);
  }, [bill?.id, intel?.b2b.gstin, intel?.b2b.company]);

  const lines = parseOrderLineItems(bill);
  const takeaway = isTakeawayOrder(bill);
  const summary = computeTablePayableSummary([bill], taxSettings, undefined, {
    isDineIn: !takeaway,
  });
  const subtotal = summary.subtotal;
  const taxCalc = summary.billCalc;

  const billUrl =
    typeof window !== "undefined" ? `${window.location.origin}/bill/${bill.id}` : `/bill/${bill.id}`;

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(billUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {}
  };

  const cleanPhone = String(bill.customer_phone || "").replace(/\D/g, "");
  const waPhone = cleanPhone.length === 10 ? `91${cleanPhone}` : cleanPhone;
  const waMessage = `Thank you for dining at ${restaurantName || "our restaurant"}! View your itemized bill (${formatInr(
    bill.total
  )}) & GST invoice here: ${billUrl}`;
  const waHref = waPhone
    ? `https://wa.me/${waPhone}?text=${encodeURIComponent(waMessage)}`
    : `https://wa.me/?text=${encodeURIComponent(waMessage)}`;

  const handleSaveB2B = async (e: React.FormEvent) => {
    e.preventDefault();
    const normalized = gstin.trim().toUpperCase();
    if (normalized && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(normalized)) {
      setGstError("Enter a valid 15-character GSTIN (e.g. 29ABCDE1234F1Z5).");
      return;
    }

    setSavingGst(true);
    setGstError("");
    setGstSaved(false);

    try {
      const rawNote = String(bill.note || "").replace(/\s*B2B_GSTIN:[A-Z0-9]{15}(?:\|COMPANY:[^|\n]+)?/gi, "").trim();
      const nextNote = normalized
        ? `${rawNote ? `${rawNote} ` : ""}B2B_GSTIN:${normalized}${company.trim() ? `|COMPANY:${company.trim()}` : ""}`
        : rawNote || null;

      const { data: updatedCol, error: colErr } = await supabase
        .from("orders")
        .update({
          customer_gstin: normalized || null,
          customer_company: company.trim() || null,
          note: nextNote,
        })
        .eq("id", bill.id)
        .select("*")
        .maybeSingle();

      if (colErr) {
        const { data: updatedNote, error: noteErr } = await supabase
          .from("orders")
          .update({ note: nextNote })
          .eq("id", bill.id)
          .select("*")
          .maybeSingle();
        if (noteErr) throw noteErr;
        onBillUpdated(updatedNote || { ...bill, note: nextNote });
      } else {
        onBillUpdated(
          updatedCol || {
            ...bill,
            customer_gstin: normalized || null,
            customer_company: company.trim() || null,
            note: nextNote,
          }
        );
      }

      setGstSaved(true);
      setGstEditOpen(false);
    } catch (err: any) {
      setGstError(err?.message || "Failed to update B2B GSTIN.");
    } finally {
      setSavingGst(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl bg-white rounded-3xl border border-zinc-200 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-zinc-100 flex items-center justify-between bg-[#FCFBFA]">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-base font-bold text-zinc-950">
                Invoice #{String(bill.id).slice(0, 8).toUpperCase()}
              </h3>
              {intel?.isFlagged ? (
                <span className="px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-rose-50 text-rose-700 border border-rose-200 inline-flex items-center gap-1">
                  <ShieldAlert size={11} />
                  Needs Review
                </span>
              ) : (
                <span className="px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-emerald-50 text-emerald-700 inline-flex items-center gap-1">
                  <ShieldCheck size={11} />
                  Clean Invoice
                </span>
              )}
            </div>
            <p className="text-[11.5px] text-zinc-500 mt-0.5">
              {new Date(bill.created_at).toLocaleString()}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full border border-zinc-200 bg-white flex items-center justify-center text-zinc-500 cursor-pointer shrink-0"
          >
            <X size={14} />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto">
          {/* Structured Metadata Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3.5 rounded-2xl bg-zinc-50/80 border border-zinc-200/70 text-xs">
            <div>
              <span className="text-[10px] font-bold uppercase text-zinc-400">Channel / Table</span>
              <p className="font-semibold text-zinc-900 mt-0.5 truncate">
                {takeaway ? "Takeaway" : "Dine-In"} · {bill.table_no || "Counter"}
              </p>
            </div>
            <div>
              <span className="text-[10px] font-bold uppercase text-zinc-400">Payment Mode</span>
              <p className="font-semibold text-zinc-900 mt-0.5">{classifyTender(bill.payment_method)}</p>
            </div>
            <div>
              <span className="text-[10px] font-bold uppercase text-zinc-400">Guest</span>
              <p className="font-semibold text-zinc-900 mt-0.5 truncate">{bill.customer_name || "Walk-in"}</p>
            </div>
            <div>
              <span className="text-[10px] font-bold uppercase text-zinc-400">Handled By</span>
              <p className="font-semibold text-zinc-900 mt-0.5 truncate">
                {intel?.settledBy || intel?.serverName || (intel?.source === "CAPTAIN" ? "Captain App" : intel?.source === "POS" ? "Counter POS" : "QR Order")}
              </p>
            </div>
          </div>

          {intel?.inlineVoids && intel.inlineVoids.length > 0 && (
            <div className="p-3 rounded-2xl bg-amber-50/70 border border-amber-200 space-y-1.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-amber-800">
                Dishes Removed Before Settlement ({intel.inlineVoids.length})
              </p>
              <div className="space-y-1">
                {intel.inlineVoids.map((iv, idx) => (
                  <div key={idx} className="flex items-center justify-between text-xs text-zinc-800">
                    <span>
                      <strong>{iv.dish}</strong> · by {iv.actor} ({iv.stage})
                    </span>
                    <span className="font-bold text-rose-700 tabular-nums">{formatInr(iv.amount)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {intel?.flags && intel.flags.length > 0 && (
            <div className="p-3 rounded-2xl bg-rose-50/70 border border-rose-200 space-y-1.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-rose-700">
                Audit Alerts on This Bill
              </p>
              <div className="flex flex-wrap gap-1.5">
                {intel.flags.map((f, i) => (
                  <span
                    key={i}
                    className="px-2.5 py-0.5 rounded-full bg-white border border-rose-200 text-rose-700 text-[11px] font-semibold"
                  >
                    {f.label}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Itemized Table */}
          <div className="border border-zinc-200/70 rounded-2xl overflow-hidden">
            <table className="w-full text-left text-[12.5px]">
              <thead className="bg-zinc-50/80 border-b border-zinc-200/70 text-[10.5px] uppercase tracking-wider text-zinc-400">
                <tr>
                  <th className="py-2 px-3 font-bold">Item</th>
                  <th className="py-2 px-2 font-bold text-right">Qty</th>
                  <th className="py-2 px-2 font-bold text-right">Rate</th>
                  <th className="py-2 px-3 font-bold text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {lines.map((l, idx) => (
                  <tr key={idx}>
                    <td className="py-2.5 px-3 font-medium text-zinc-900">{l.name}</td>
                    <td className="py-2.5 px-2 text-right tabular-nums text-zinc-600">{l.qty}</td>
                    <td className="py-2.5 px-2 text-right tabular-nums text-zinc-500">{formatInr(l.unitPrice)}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums font-semibold text-zinc-900">
                      {formatInr(l.revenue)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Tax & Margin Summary */}
          <div className="p-4 rounded-2xl bg-zinc-50/80 border border-zinc-200/70 space-y-1.5 text-xs text-zinc-600">
            <div className="flex justify-between">
              <span>Items Subtotal</span>
              <span className="tabular-nums font-semibold text-zinc-900">{formatInr(subtotal)}</span>
            </div>
            {intel && intel.discountAmount > 0 && (
              <div className="flex justify-between text-amber-800 font-semibold">
                <span>Discount Given</span>
                <span className="tabular-nums">-{formatInr(intel.discountAmount)}</span>
              </div>
            )}
            {taxCalc.totalGst > 0 && (
              <>
                <div className="flex justify-between">
                  <span>CGST ({taxCalc.effectiveCgstRate}%)</span>
                  <span className="tabular-nums text-zinc-800">₹{taxCalc.cgstAmount.toFixed(2)}</span>
                </div>
                <div className="flex justify-between">
                  <span>SGST ({taxCalc.effectiveSgstRate}%)</span>
                  <span className="tabular-nums text-zinc-800">₹{taxCalc.sgstAmount.toFixed(2)}</span>
                </div>
              </>
            )}
            {taxCalc.serviceChargeAmount > 0 && (
              <div className="flex justify-between">
                <span>Service Charge</span>
                <span className="tabular-nums text-zinc-800">{formatInr(taxCalc.serviceChargeAmount)}</span>
              </div>
            )}
            {intel?.grossMarginPct !== null && intel?.grossMarginPct !== undefined && (
              <div className="flex justify-between pt-1.5 border-t border-zinc-200/70 text-emerald-700 font-semibold">
                <span>Estimated Gross Profit (Dish Cost {formatInr(intel.estimatedCost || 0)})</span>
                <span>~{intel.grossMarginPct}% margin</span>
              </div>
            )}
          </div>

          {/* B2B GSTIN Section */}
          <div className="p-3.5 rounded-2xl bg-zinc-50 border border-zinc-200/80 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs">
                <Building2 size={14} className="text-zinc-500" />
                {intel?.b2b.gstin ? (
                  <span className="font-semibold text-zinc-900">
                    B2B GSTIN: <span className="font-mono">{intel.b2b.gstin}</span>
                    {intel.b2b.company ? ` (${intel.b2b.company})` : ""}
                  </span>
                ) : (
                  <span className="text-zinc-500">B2C Retail Invoice (No buyer GSTIN)</span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setGstEditOpen((v) => !v)}
                className="text-[11.5px] font-semibold text-[#C85346] hover:underline cursor-pointer"
              >
                {gstEditOpen ? "Cancel" : intel?.b2b.gstin ? "Edit GSTIN" : "Attach B2B GSTIN"}
              </button>
            </div>

            {gstEditOpen && (
              <form onSubmit={handleSaveB2B} className="space-y-2 pt-1">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    value={gstin}
                    onChange={(e) => setGstin(e.target.value.toUpperCase())}
                    placeholder="15-char GSTIN (optional)"
                    maxLength={15}
                    className="px-3 py-2 rounded-xl border border-zinc-200 bg-white text-xs font-mono outline-none focus:border-[#E46254]"
                  />
                  <input
                    value={company}
                    onChange={(e) => setCompany(e.target.value)}
                    placeholder="Company Name"
                    className="px-3 py-2 rounded-xl border border-zinc-200 bg-white text-xs outline-none focus:border-[#E46254]"
                  />
                </div>
                {gstError && <p className="text-[11px] font-semibold text-rose-600">{gstError}</p>}
                <button
                  type="submit"
                  disabled={savingGst}
                  className="px-3.5 py-1.5 rounded-xl bg-zinc-900 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {savingGst ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
                  <span>Save B2B Details</span>
                </button>
              </form>
            )}
            {gstSaved && <p className="text-[11px] font-semibold text-emerald-700">B2B GSTIN updated on invoice.</p>}
          </div>

          {/* Audit Events Timeline if any */}
          {intel?.auditEvents && intel.auditEvents.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                Bill Audit Log ({intel.auditEvents.length})
              </p>
              <div className="space-y-1.5">
                {intel.auditEvents.map((ev) => (
                  <div
                    key={ev.id}
                    className="px-3 py-2 rounded-xl bg-zinc-50 border border-zinc-200/70 flex items-center justify-between text-[11.5px]"
                  >
                    <span className="text-zinc-700 truncate pr-2">
                      <strong>{ev.eventType.replace(/_/g, " ")}</strong>
                      {ev.itemName ? ` · ${ev.itemName}` : ""} ({ev.actorName || "Staff"})
                    </span>
                    <span className="text-zinc-400 shrink-0">
                      {new Date(ev.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Smart Digital Receipt Actions */}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <a
              href={`/bill/${bill.id}`}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-800 text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <ExternalLink size={13} />
              <span>Open Digital Invoice</span>
            </a>
            <button
              type="button"
              onClick={handleCopyLink}
              className="px-3 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              {copiedLink ? <Check size={13} className="text-emerald-600" /> : <Copy size={13} />}
              <span>{copiedLink ? "Link Copied" : "Copy Link"}</span>
            </button>
            <a
              href={waHref}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-2 rounded-xl bg-[#E46254] hover:bg-[#d55446] text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <MessageCircle size={13} />
              <span>WhatsApp Invoice</span>
            </a>
          </div>
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-zinc-100 bg-zinc-50 flex items-center justify-between">
          <span className="text-xs font-bold uppercase text-zinc-500">Settled Grand Total</span>
          <span className="text-lg font-black text-zinc-950 tabular-nums">{formatInr(bill.total)}</span>
        </div>
      </div>
    </div>
  );
}
