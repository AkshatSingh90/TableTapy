"use client";

import React, { useEffect, useState } from "react";
import { createClient } from "@/utils/supabase/client";
import { logOrderAuditEvent } from "@/utils/auditLogger";
import { Banknote, CheckCircle2, Loader2, Plus, Trash2, X, AlertTriangle } from "lucide-react";

interface PettyCashEntry {
  id: string;
  label: string;
  amount: number;
}

export interface ShiftClosureRecord {
  id: string;
  restaurant_id: string;
  closed_by: string;
  opening_float: number;
  cash_sales: number;
  petty_cash_total: number;
  expected_cash: number;
  counted_cash: number;
  variance: number;
  upi_total: number;
  card_total: number;
  petty_cash_items?: PettyCashEntry[];
  notes?: string;
  created_at: string;
}

interface ShiftCloseModalProps {
  restaurantId: string;
  closedByName?: string;
  onClose: () => void;
  onSaved?: (record: ShiftClosureRecord) => void;
}

export function ShiftCloseModal({
  restaurantId,
  closedByName = "Counter Staff",
  onClose,
  onSaved,
}: ShiftCloseModalProps) {
  const supabase = createClient();

  const [loadingStats, setLoadingStats] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedRecord, setSavedRecord] = useState<ShiftClosureRecord | null>(null);
  const [error, setError] = useState("");

  const [openingFloat, setOpeningFloat] = useState("0");
  const [cashSales, setCashSales] = useState(0);
  const [upiTotal, setUpiTotal] = useState(0);
  const [cardTotal, setCardTotal] = useState(0);
  const [countedCash, setCountedCash] = useState("");
  const [notes, setNotes] = useState("");

  const [pettyItems, setPettyItems] = useState<PettyCashEntry[]>([]);
  const [pettyLabel, setPettyLabel] = useState("");
  const [pettyAmount, setPettyAmount] = useState("");

  useEffect(() => {
    const loadShiftTotals = async () => {
      setLoadingStats(true);
      try {
        // Determine start boundary: either latest shift close or start of today
        const startOfToday = new Date();
        startOfToday.setHours(0, 0, 0, 0);
        let sinceIso = startOfToday.toISOString();

        try {
          const { data: lastClosures } = await supabase
            .from("shift_closures")
            .select("created_at")
            .eq("restaurant_id", restaurantId)
            .order("created_at", { ascending: false })
            .limit(1);
          if (lastClosures && lastClosures[0]?.created_at) {
            sinceIso = lastClosures[0].created_at;
          }
        } catch {}

        const { data: paidOrders } = await supabase
          .from("orders")
          .select("total, payment_method, payment_status, status, created_at")
          .eq("restaurant_id", restaurantId)
          .eq("payment_status", "PAID")
          .neq("status", "CANCELLED")
          .gte("created_at", sinceIso);

        let cash = 0;
        let upi = 0;
        let card = 0;
        (paidOrders || []).forEach((o: any) => {
          const amt = Number(o.total) || 0;
          const pm = String(o.payment_method || "").toUpperCase();
          if (pm.includes("CASH")) cash += amt;
          else if (pm.includes("UPI") || pm.includes("QR")) upi += amt;
          else if (pm.includes("CARD") || pm.includes("EDC")) card += amt;
          else cash += amt;
        });

        setCashSales(cash);
        setUpiTotal(upi);
        setCardTotal(card);
        setCountedCash(String(Math.round(cash)));
      } catch (err: any) {
        setError(err?.message || "Could not load today's payment totals.");
      } finally {
        setLoadingStats(false);
      }
    };
    if (restaurantId) loadShiftTotals();
  }, [restaurantId]);

  const openingNum = Math.max(0, Number(openingFloat) || 0);
  const pettyTotal = pettyItems.reduce((s, p) => s + (Number(p.amount) || 0), 0);
  const expectedCash = Math.max(0, openingNum + cashSales - pettyTotal);
  const countedNum = Math.max(0, Number(countedCash) || 0);
  const variance = Math.round(countedNum - expectedCash);

  const handleAddPettyItem = () => {
    const amt = Number(pettyAmount);
    if (!pettyLabel.trim() || Number.isNaN(amt) || amt <= 0) return;
    setPettyItems((prev) => [
      ...prev,
      { id: `pc_${Date.now()}`, label: pettyLabel.trim(), amount: amt },
    ]);
    setPettyLabel("");
    setPettyAmount("");
  };

  const handleSaveShiftClose = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError("");

    const record: ShiftClosureRecord = {
      id: `sc_${Date.now()}`,
      restaurant_id: restaurantId,
      closed_by: closedByName,
      opening_float: openingNum,
      cash_sales: cashSales,
      petty_cash_total: pettyTotal,
      expected_cash: expectedCash,
      counted_cash: countedNum,
      variance,
      upi_total: upiTotal,
      card_total: cardTotal,
      petty_cash_items: pettyItems,
      notes: notes.trim(),
      created_at: new Date().toISOString(),
    };

    try {
      // Save locally first so offline POS closes reliably
      try {
        const key = `tabletapy_shift_closures_${restaurantId}`;
        const existingRaw = localStorage.getItem(key);
        const existing = existingRaw ? JSON.parse(existingRaw) : [];
        localStorage.setItem(key, JSON.stringify([record, ...existing].slice(0, 30)));
      } catch {}

      // Persist in Supabase if table exists
      const { data: inserted } = await supabase
        .from("shift_closures")
        .insert({
          restaurant_id: restaurantId,
          closed_by: record.closed_by,
          opening_float: record.opening_float,
          cash_sales: record.cash_sales,
          petty_cash_total: record.petty_cash_total,
          expected_cash: record.expected_cash,
          counted_cash: record.counted_cash,
          variance: record.variance,
          upi_total: record.upi_total,
          card_total: record.card_total,
          petty_cash_items: record.petty_cash_items,
          notes: record.notes || null,
        })
        .select()
        .maybeSingle();

      // Log petty cash and shift closure to immutable audit logs
      for (const pc of pettyItems) {
        await logOrderAuditEvent(supabase, {
          restaurantId,
          tableNo: "Cash Drawer",
          eventType: "PETTY_CASH_OUT",
          itemName: pc.label,
          quantity: 1,
          amount: pc.amount,
          actorName: closedByName,
          actorRole: "CASHIER",
          reason: "Drawer cash paid out",
        });
      }

      await logOrderAuditEvent(supabase, {
        restaurantId,
        tableNo: "Shift Close",
        eventType: "SHIFT_CLOSED",
        itemName: variance === 0 ? "Drawer Matched" : variance < 0 ? `Short ₹${Math.abs(variance)}` : `Excess ₹${variance}`,
        amount: Math.abs(variance),
        actorName: closedByName,
        actorRole: "CASHIER",
        reason: notes.trim() || `Expected ₹${Math.round(expectedCash)}, Counted ₹${Math.round(countedNum)}`,
      });

      const finalRecord = inserted || record;
      setSavedRecord(finalRecord);
      onSaved?.(finalRecord);
    } catch (err: any) {
      setError(err?.message || "Saved locally, cloud sync pending.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[120] bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg bg-white rounded-3xl border border-zinc-200 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        <div className="px-5 py-4 border-b border-zinc-100 flex items-center justify-between bg-zinc-50/80">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 border border-emerald-200 flex items-center justify-center">
              <Banknote size={18} />
            </div>
            <div>
              <h3 className="text-[15.5px] font-bold text-zinc-950">Shift Close & Cash Drawer (Z-Report)</h3>
              <p className="text-[11.5px] text-zinc-500">Reconcile physical cash box & log petty cash expenses</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-white border border-zinc-200 flex items-center justify-center text-zinc-500 hover:text-zinc-900 cursor-pointer"
          >
            <X size={15} />
          </button>
        </div>

        {loadingStats ? (
          <div className="p-12 flex items-center justify-center text-zinc-400 gap-2">
            <Loader2 size={20} className="animate-spin" />
            <span className="text-sm font-medium">Calculating shift totals...</span>
          </div>
        ) : savedRecord ? (
          <div className="p-7 text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-600 border border-emerald-200 flex items-center justify-center mx-auto">
              <CheckCircle2 size={24} />
            </div>
            <div>
              <h4 className="text-lg font-bold text-zinc-950">Shift Z-Report Saved</h4>
              <p className="text-xs text-zinc-500 mt-1">
                Owner Admin now shows Expected ₹{Math.round(savedRecord.expected_cash)} vs Counted ₹{Math.round(savedRecord.counted_cash)}.
              </p>
            </div>
            <div
              className={`p-3 rounded-xl border text-xs font-bold ${
                savedRecord.variance === 0
                  ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                  : savedRecord.variance < 0
                  ? "bg-rose-50 border-rose-200 text-rose-800"
                  : "bg-amber-50 border-amber-200 text-amber-800"
              }`}
            >
              {savedRecord.variance === 0
                ? "Drawer Balanced (₹0 Variance)"
                : savedRecord.variance < 0
                ? `Cash Shortage: -₹${Math.abs(savedRecord.variance)}`
                : `Cash Excess: +₹${savedRecord.variance}`}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-full py-3 rounded-xl bg-zinc-900 text-white text-sm font-semibold cursor-pointer"
            >
              Done
            </button>
          </div>
        ) : (
          <form onSubmit={handleSaveShiftClose} className="p-5 overflow-y-auto space-y-4">
            {/* Shift Tender Summary */}
            <div className="grid grid-cols-3 gap-2.5 text-center">
              <div className="p-2.5 rounded-xl bg-emerald-50/70 border border-emerald-200/70">
                <span className="text-[10px] font-bold uppercase text-emerald-700">Cash Sales</span>
                <p className="text-base font-bold text-zinc-950 tabular-nums mt-0.5">₹{Math.round(cashSales)}</p>
              </div>
              <div className="p-2.5 rounded-xl bg-zinc-50 border border-zinc-200/80">
                <span className="text-[10px] font-bold uppercase text-zinc-500">UPI / QR</span>
                <p className="text-base font-bold text-zinc-950 tabular-nums mt-0.5">₹{Math.round(upiTotal)}</p>
              </div>
              <div className="p-2.5 rounded-xl bg-zinc-50 border border-zinc-200/80">
                <span className="text-[10px] font-bold uppercase text-zinc-500">Card / EDC</span>
                <p className="text-base font-bold text-zinc-950 tabular-nums mt-0.5">₹{Math.round(cardTotal)}</p>
              </div>
            </div>

            {/* Opening Float & Counted Cash */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">Opening Drawer Float (₹)</label>
                <input
                  type="number"
                  min={0}
                  value={openingFloat}
                  onChange={(e) => setOpeningFloat(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 bg-zinc-50 focus:bg-white focus:border-[#E46254] text-sm font-semibold outline-none tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">Actual Cash Counted (₹)</label>
                <input
                  type="number"
                  min={0}
                  required
                  value={countedCash}
                  onChange={(e) => setCountedCash(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 bg-white focus:border-[#E46254] text-sm font-bold outline-none tabular-nums"
                />
              </div>
            </div>

            {/* Petty Cash Out */}
            <div className="p-3.5 rounded-2xl bg-zinc-50 border border-zinc-200/80 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-zinc-800">Petty Cash / Expenses Paid from Drawer</span>
                <span className="text-xs font-bold text-rose-600 tabular-nums">-₹{Math.round(pettyTotal)}</span>
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  value={pettyLabel}
                  onChange={(e) => setPettyLabel(e.target.value)}
                  placeholder="e.g. Ice, Milk, Delivery tip"
                  className="flex-1 px-3 py-1.5 rounded-lg border border-zinc-200 bg-white text-xs outline-none"
                />
                <input
                  type="number"
                  min={1}
                  value={pettyAmount}
                  onChange={(e) => setPettyAmount(e.target.value)}
                  placeholder="₹"
                  className="w-20 px-2.5 py-1.5 rounded-lg border border-zinc-200 bg-white text-xs font-semibold outline-none tabular-nums"
                />
                <button
                  type="button"
                  onClick={handleAddPettyItem}
                  className="px-2.5 py-1.5 rounded-lg bg-zinc-900 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <Plus size={12} />
                  <span>Add</span>
                </button>
              </div>

              {pettyItems.length > 0 && (
                <div className="space-y-1 pt-1">
                  {pettyItems.map((pc) => (
                    <div key={pc.id} className="flex items-center justify-between text-xs bg-white px-2.5 py-1.5 rounded-lg border border-zinc-200/70">
                      <span className="text-zinc-700 font-medium">{pc.label}</span>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-rose-600 tabular-nums">-₹{pc.amount}</span>
                        <button
                          type="button"
                          onClick={() => setPettyItems((prev) => prev.filter((x) => x.id !== pc.id))}
                          className="text-zinc-400 hover:text-rose-600 cursor-pointer"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Variance Live Comparison */}
            <div
              className={`p-3.5 rounded-2xl border flex items-center justify-between ${
                variance === 0
                  ? "bg-emerald-50 border-emerald-200"
                  : variance < 0
                  ? "bg-rose-50 border-rose-200"
                  : "bg-amber-50 border-amber-200"
              }`}
            >
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                  Expected Cash: ₹{Math.round(expectedCash)}
                </p>
                <p className="text-sm font-bold text-zinc-950 mt-0.5 flex items-center gap-1.5">
                  {variance !== 0 && <AlertTriangle size={14} className={variance < 0 ? "text-rose-600" : "text-amber-600"} />}
                  <span>
                    {variance === 0
                      ? "Drawer Matched Perfectly"
                      : variance < 0
                      ? `Shortage: -₹${Math.abs(variance)}`
                      : `Excess: +₹${variance}`}
                  </span>
                </p>
              </div>
              <span className="text-lg font-black tabular-nums text-zinc-950">₹{Math.round(countedNum)}</span>
            </div>

            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1">Shift Handover Note (Optional)</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Any note for owner..."
                className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-zinc-50 focus:bg-white text-xs outline-none"
              />
            </div>

            {error && <p className="text-xs font-semibold text-rose-600">{error}</p>}

            <button
              type="submit"
              disabled={saving}
              className="w-full py-3 rounded-xl bg-[#E46254] hover:bg-[#d55446] text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
            >
              {saving ? <Loader2 size={15} className="animate-spin" /> : null}
              <span>Submit Shift Close Report</span>
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
