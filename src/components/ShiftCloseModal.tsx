"use client";

import React, { useEffect, useMemo, useState } from "react";
import { createClient } from "@/utils/supabase/client";
import { logOrderAuditEvent } from "@/utils/auditLogger";
import { patchRestaurantBgConfig } from "@/utils/adminConfig";
import { printThermalChit } from "@/lib/thermalPrinterBridge";
import {
  ActiveShiftSession,
  DrawerMovement,
  DrawerMovementKind,
  computeShiftSalesBreakdown,
  getBusinessDateKey,
  readActiveShiftLocal,
  readNextShiftFloatLocal,
  recordDrawerMovement,
  removeDrawerMovementFromShift,
  saveActiveShiftLocal,
  saveDayClosureRecord,
  saveNextShiftFloatLocal,
  startShiftSession,
  summarizeDrawerMovements,
  syncActiveShiftFromCloud,
} from "@/utils/shiftLedger";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Banknote,
  Calculator,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  EyeOff,
  Loader2,
  Plus,
  Printer,
  Trash2,
  Vault,
  X,
} from "lucide-react";

export interface PettyCashEntry {
  id: string;
  label: string;
  amount: number;
  kind?: DrawerMovementKind;
  createdAt?: string;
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
  petty_cash_items?: any;
  notes?: string;
  created_at: string;
  business_date?: string;
  opened_at?: string;
  opened_by?: string;
  cash_in_total?: number;
  safe_drop_total?: number;
  kept_in_drawer?: number;
  handed_over_cash?: number;
  gross_sales?: number;
  discounts_total?: number;
  order_count?: number;
  blind_close?: boolean;
  movements?: DrawerMovement[];
}

interface ShiftCloseModalProps {
  restaurantId: string;
  restaurantName?: string;
  closedByName?: string;
  blindClose?: boolean;
  defaultFloat?: number;
  openOrdersCount?: number;
  openOrdersTotal?: number;
  initialMode?: "AUTO" | "OPEN" | "DRAWER" | "CLOSE";
  variant?: "POS_DAY" | "OWNER_RECONCILE";
  onClose: () => void;
  onSaved?: (record: ShiftClosureRecord) => void;
  onShiftChanged?: (shift: ActiveShiftSession | null) => void;
}

const DENOMINATIONS = [500, 200, 100, 50, 20, 10] as const;

export function ShiftCloseModal({
  restaurantId,
  restaurantName = "Restaurant",
  closedByName = "Counter Staff",
  blindClose = true,
  defaultFloat = 1500,
  openOrdersCount = 0,
  openOrdersTotal = 0,
  initialMode = "AUTO",
  variant = "OWNER_RECONCILE",
  onClose,
  onSaved,
  onShiftChanged,
}: ShiftCloseModalProps) {
  const isPosDay = variant === "POS_DAY";
  const supabase = createClient();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [printingZ, setPrintingZ] = useState(false);
  const [error, setError] = useState("");

  // Shift session state
  const [activeShift, setActiveShift] = useState<ActiveShiftSession | null>(null);
  const [viewMode, setViewMode] = useState<"OPEN" | "DRAWER" | "CLOSE">("CLOSE");
  const [savedRecord, setSavedRecord] = useState<ShiftClosureRecord | null>(null);

  // Open Shift inputs
  const [openFloatInput, setOpenFloatInput] = useState(String(defaultFloat));
  const [openStaffName, setOpenStaffName] = useState(closedByName);
  const [carriedFromLastFloat, setCarriedFromLastFloat] = useState<number>(defaultFloat);

  // Mid-shift Drawer Movement inputs
  const [movKind, setMovKind] = useState<DrawerMovementKind>("PETTY_OUT");
  const [movLabel, setMovLabel] = useState("");
  const [movAmount, setMovAmount] = useState("");
  const [savingMov, setSavingMov] = useState(false);

  // Close Shift Totals (loaded from orders since shift opened / last close)
  const [shiftStartIso, setShiftStartIso] = useState<string>("");
  const [cashSales, setCashSales] = useState(0);
  const [upiTotal, setUpiTotal] = useState(0);
  const [cardTotal, setCardTotal] = useState(0);
  const [grossSales, setGrossSales] = useState(0);
  const [discountsTotal, setDiscountsTotal] = useState(0);
  const [orderCount, setOrderCount] = useState(0);

  // Physical Cash Count & Handover
  const [openingFloatOverride, setOpeningFloatOverride] = useState(String(defaultFloat));
  const [countedCash, setCountedCash] = useState("");
  const [keepInDrawer, setKeepInDrawer] = useState(String(defaultFloat));
  const [notes, setNotes] = useState("");
  const [showDenomCalc, setShowDenomCalc] = useState(false);
  const [denomCounts, setDenomCounts] = useState<Record<number, string>>({});
  const [coinsTotal, setCoinsTotal] = useState("");

  const loadShiftTotalsForWindow = async (startIso: string) => {
    const { data: paidOrders } = await supabase
      .from("orders")
      .select("total, payment_method, payment_status, status, note, discount_amount, created_at")
      .eq("restaurant_id", restaurantId)
      .eq("payment_status", "PAID")
      .neq("status", "CANCELLED")
      .gte("created_at", startIso);

    const breakdown = computeShiftSalesBreakdown(paidOrders || []);
    setCashSales(breakdown.cashSales);
    setUpiTotal(breakdown.upiTotal);
    setCardTotal(breakdown.cardTotal);
    setGrossSales(breakdown.grossSales);
    setDiscountsTotal(breakdown.discountsTotal);
    setOrderCount(breakdown.orderCount);
    return breakdown;
  };

  useEffect(() => {
    let cancelled = false;

    const init = async () => {
      if (!restaurantId) return;
      setLoading(true);
      setError("");
      try {
        const localShift = readActiveShiftLocal(restaurantId);
        const localFloat = readNextShiftFloatLocal(restaurantId, defaultFloat);

        const { activeShift: syncedShift, nextShiftFloat } = await syncActiveShiftFromCloud(
          supabase,
          restaurantId
        );
        if (cancelled) return;

        const effectiveShift = syncedShift || localShift;
        const effectiveFloat = nextShiftFloat ?? localFloat;
        setActiveShift(effectiveShift);
        setCarriedFromLastFloat(effectiveFloat);
        setOpenFloatInput(String(effectiveFloat));

        const initialFloatForClose = effectiveShift ? effectiveShift.openingFloat : effectiveFloat;
        setOpeningFloatOverride(String(initialFloatForClose));
        setKeepInDrawer(String(initialFloatForClose));

        // Decide opening tab cleanly
        if (initialMode === "OPEN") {
          setViewMode("OPEN");
        } else if (initialMode === "DRAWER" && effectiveShift) {
          setViewMode("DRAWER");
        } else if (initialMode === "CLOSE") {
          setViewMode("CLOSE");
        } else {
          setViewMode(effectiveShift ? "CLOSE" : "OPEN");
        }

        // Resolve window start: activeShift.openedAt OR last closure created_at OR start of today
        const startOfToday = new Date();
        startOfToday.setHours(0, 0, 0, 0);
        let sinceIso = effectiveShift?.openedAt || startOfToday.toISOString();

        if (!effectiveShift) {
          try {
            const { data: lastClosures } = await supabase
              .from("shift_closures")
              .select("created_at")
              .eq("restaurant_id", restaurantId)
              .order("created_at", { ascending: false })
              .limit(1);
            if (lastClosures?.[0]?.created_at) {
              sinceIso = lastClosures[0].created_at;
            }
          } catch {}
        }

        setShiftStartIso(sinceIso);
        const breakdown = await loadShiftTotalsForWindow(sinceIso);
        if (cancelled) return;

        if (!blindClose) {
          const movs = summarizeDrawerMovements(effectiveShift?.movements || []);
          const preExpected = Math.max(0, initialFloatForClose + breakdown.cashSales + movs.netAdjustment);
          setCountedCash(String(Math.round(preExpected)));
        }
      } catch (err: any) {
        if (!cancelled) setError(err?.message || "Could not load shift drawer state.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    init();
    return () => {
      cancelled = true;
    };
  }, [restaurantId]);

  const drawerMovements = activeShift?.movements || [];
  const movSummary = useMemo(() => summarizeDrawerMovements(drawerMovements), [drawerMovements]);

  const openingNum = activeShift
    ? activeShift.openingFloat
    : Math.max(0, Math.round(Number(openingFloatOverride) || 0));

  const expectedCash = Math.max(0, Math.round(openingNum + cashSales + movSummary.netAdjustment));
  const countedNum = Math.max(0, Math.round(Number(countedCash) || 0));
  const variance = Math.round(countedNum - expectedCash);
  const keptFloatNum = Math.min(countedNum, Math.max(0, Math.round(Number(keepInDrawer) || 0)));
  const handedOverNum = Math.max(0, countedNum - keptFloatNum);

  const applyDenomSum = (nextCounts: Record<number, string>, nextCoins: string) => {
    let total = Math.max(0, Number(nextCoins) || 0);
    for (const d of DENOMINATIONS) {
      total += d * Math.max(0, Number(nextCounts[d]) || 0);
    }
    setCountedCash(String(Math.round(total)));
  };

  const handleOpenShift = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      const created = await startShiftSession(supabase, restaurantId, {
        openingFloat: Math.max(0, Number(openFloatInput) || 0),
        openedBy: openStaffName,
      });
      setActiveShift(created);
      setOpeningFloatOverride(String(created.openingFloat));
      setKeepInDrawer(String(created.openingFloat));
      setShiftStartIso(created.openedAt);
      await loadShiftTotalsForWindow(created.openedAt);
      onShiftChanged?.(created);
      onClose();
    } catch (err: any) {
      setError(err?.message || "Could not start shift.");
    } finally {
      setSaving(false);
    }
  };

  const handleAddMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Math.round(Number(movAmount) || 0);
    if (!movLabel.trim() || amt <= 0) return;
    setSavingMov(true);
    try {
      const updated = await recordDrawerMovement(supabase, restaurantId, {
        kind: movKind,
        label: movLabel.trim(),
        amount: amt,
        actorName: closedByName,
      });
      if (updated) {
        setActiveShift(updated);
        onShiftChanged?.(updated);
      }
      setMovLabel("");
      setMovAmount("");
    } finally {
      setSavingMov(false);
    }
  };

  const handleRemoveMovement = async (movId: string) => {
    const updated = await removeDrawerMovementFromShift(supabase, restaurantId, movId);
    if (updated) {
      setActiveShift(updated);
      onShiftChanged?.(updated);
    }
  };

  const buildZReportLines = (rec: ShiftClosureRecord) => {
    const openedStr = rec.opened_at
      ? new Date(rec.opened_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
      : "Start of Day";
    const closedStr = new Date(rec.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

    return [
      { label: "Shift Window", value: `${openedStr} - ${closedStr}` },
      { label: "Paid Bills", value: String(rec.order_count ?? orderCount) },
      { label: "", value: "" },
      { label: "Cash Sales", value: `Rs ${Math.round(rec.cash_sales)}` },
      { label: "UPI / QR Sales", value: `Rs ${Math.round(rec.upi_total)}` },
      { label: "Card Sales", value: `Rs ${Math.round(rec.card_total)}` },
      { label: "Total Sales", value: `Rs ${Math.round(rec.gross_sales ?? rec.cash_sales + rec.upi_total + rec.card_total)}`, bold: true },
      ...(rec.discounts_total ? [{ label: "Discounts Given", value: `-Rs ${Math.round(rec.discounts_total)}` }] : []),
      { label: "", value: "" },
      { label: "Opening Float", value: `Rs ${Math.round(rec.opening_float)}` },
      { label: "+ Cash Sales", value: `Rs ${Math.round(rec.cash_sales)}` },
      ...(Number(rec.cash_in_total || 0) > 0 ? [{ label: "+ Cash Added", value: `Rs ${Math.round(Number(rec.cash_in_total))}` }] : []),
      ...(Number(rec.petty_cash_total || 0) > 0 ? [{ label: "- Petty Cash Out", value: `-Rs ${Math.round(Number(rec.petty_cash_total))}` }] : []),
      ...(Number(rec.safe_drop_total || 0) > 0 ? [{ label: "- Safe Drops", value: `-Rs ${Math.round(Number(rec.safe_drop_total))}` }] : []),
      { label: "= Expected Drawer", value: `Rs ${Math.round(rec.expected_cash)}`, bold: true },
      { label: "Counted Cash", value: `Rs ${Math.round(rec.counted_cash)}`, bold: true },
      {
        label: "Variance",
        value: rec.variance === 0 ? "Rs 0 (BALANCED)" : `${rec.variance < 0 ? "-" : "+"}Rs ${Math.abs(Math.round(rec.variance))}`,
        bold: true,
      },
      { label: "", value: "" },
      { label: "Keep for Next Shift", value: `Rs ${Math.round(Number(rec.kept_in_drawer ?? 0))}` },
      { label: "Hand Over / Deposit", value: `Rs ${Math.round(Number(rec.handed_over_cash ?? 0))}`, bold: true },
    ];
  };

  const handlePrintZReport = async (rec: ShiftClosureRecord) => {
    setPrintingZ(true);
    try {
      await printThermalChit(
        {
          type: "Z_REPORT",
          restaurantName,
          title: "SHIFT Z-REPORT",
          serverName: rec.closed_by,
          timestamp: new Date(rec.created_at).toLocaleString([], {
            day: "2-digit",
            month: "short",
            hour: "2-digit",
            minute: "2-digit",
          }),
          items: [],
          reportLines: buildZReportLines(rec),
          kickDrawer: true,
          footerMessage: rec.notes ? `Note: ${rec.notes}` : "Shift reconciled & audited",
        },
        {
          fallbackCallback: () => {
            if (typeof window !== "undefined") window.print();
          },
        }
      );
    } finally {
      setPrintingZ(false);
    }
  };

  const buildRecordAndPersist = async (params: {
    countedOverride?: number;
    keptOverride?: number;
    noteText?: string;
    closedLabel?: string;
  }) => {
    const startIso = activeShift?.openedAt || shiftStartIso || new Date().toISOString();
    const bizDate = activeShift?.businessDate || getBusinessDateKey(startIso);
    const countedFinal =
      params.countedOverride !== undefined ? Math.max(0, Math.round(params.countedOverride)) : countedNum;
    const varianceFinal = Math.round(countedFinal - expectedCash);
    const keptFinal =
      params.keptOverride !== undefined
        ? Math.min(countedFinal, Math.max(0, Math.round(params.keptOverride)))
        : Math.min(countedFinal, Math.max(0, Math.round(Number(keepInDrawer) || 0)));
    const handedFinal = Math.max(0, countedFinal - keptFinal);

    const richMetadata = {
      _meta: {
        business_date: bizDate,
        opened_at: startIso,
        opened_by: activeShift?.openedBy || closedByName,
        cash_in_total: movSummary.cashInTotal,
        safe_drop_total: movSummary.safeDropTotal,
        kept_in_drawer: keptFinal,
        handed_over_cash: handedFinal,
        gross_sales: grossSales,
        discounts_total: discountsTotal,
        order_count: orderCount,
        blind_close: blindClose,
      },
      movements: drawerMovements,
    };

    const draftRecord: ShiftClosureRecord = {
      id: `day_${bizDate.replace(/-/g, "")}`,
      restaurant_id: restaurantId,
      business_date: bizDate,
      closed_by: params.closedLabel || closedByName,
      opening_float: openingNum,
      cash_sales: cashSales,
      petty_cash_total: movSummary.pettyOutTotal,
      expected_cash: expectedCash,
      counted_cash: countedFinal,
      variance: varianceFinal,
      upi_total: upiTotal,
      card_total: cardTotal,
      petty_cash_items: richMetadata,
      notes: (params.noteText ?? notes).trim(),
      created_at: new Date().toISOString(),
      opened_at: startIso,
      opened_by: activeShift?.openedBy || closedByName,
      cash_in_total: movSummary.cashInTotal,
      safe_drop_total: movSummary.safeDropTotal,
      kept_in_drawer: keptFinal,
      handed_over_cash: handedFinal,
      gross_sales: grossSales,
      discounts_total: discountsTotal,
      order_count: orderCount,
      blind_close: blindClose,
      movements: drawerMovements,
    };

    saveNextShiftFloatLocal(restaurantId, keptFinal);
    saveActiveShiftLocal(restaurantId, null);
    setActiveShift(null);
    onShiftChanged?.(null);

    const saved = await saveDayClosureRecord(supabase, restaurantId, draftRecord);

    void patchRestaurantBgConfig(supabase, restaurantId, {
      activeShift: null,
      nextShiftFloat: keptFinal,
    });

    await logOrderAuditEvent(supabase, {
      restaurantId,
      tableNo: `Day ${bizDate}`,
      eventType: "SHIFT_CLOSED",
      itemName: isPosDay
        ? `Business Day Ended · ${orderCount} bills`
        : varianceFinal === 0
        ? `Balanced · Handover ₹${handedFinal}`
        : varianceFinal < 0
        ? `Short -₹${Math.abs(varianceFinal)} · Handover ₹${handedFinal}`
        : `Excess +₹${varianceFinal} · Handover ₹${handedFinal}`,
      amount: isPosDay ? grossSales : Math.abs(varianceFinal),
      actorName: closedByName,
      actorRole: "CASHIER",
      reason:
        draftRecord.notes ||
        (isPosDay
          ? `Day closed cleanly (${orderCount} bills, ₹${Math.round(grossSales)} sales)`
          : `Expected ₹${Math.round(expectedCash)}, Counted ₹${Math.round(countedFinal)}, Next Float ₹${keptFinal}`),
    });

    return { ...draftRecord, ...saved, movements: drawerMovements };
  };

  const handleSaveShiftClose = async (e: React.FormEvent) => {
    e.preventDefault();
    if (countedCash.trim() === "") {
      setError("Enter physical cash counted in drawer before closing shift.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const finalRecord = await buildRecordAndPersist({});
      setSavedRecord(finalRecord);
      onSaved?.(finalRecord);
    } catch (err: any) {
      setError(err?.message || "Saved locally, cloud sync pending.");
    } finally {
      setSaving(false);
    }
  };

  const handleEndPosDay = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      const finalRecord = await buildRecordAndPersist({
        countedOverride: expectedCash,
        keptOverride: Math.min(expectedCash, carriedFromLastFloat),
      });
      setSavedRecord(finalRecord);
      onSaved?.(finalRecord);
    } catch (err: any) {
      setError(err?.message || "Could not end day cleanly.");
    } finally {
      setSaving(false);
    }
  };

  const activeStartMs = activeShift?.openedAt
    ? new Date(activeShift.openedAt).getTime()
    : shiftStartIso
    ? new Date(shiftStartIso).getTime()
    : Date.now();
  const activeElapsedMins = Math.max(0, Math.floor((Date.now() - activeStartMs) / 60000));
  const activeDurationLabel =
    activeElapsedMins >= 60
      ? `${Math.floor(activeElapsedMins / 60)}h ${activeElapsedMins % 60}m`
      : `${activeElapsedMins}m`;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[120] bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full ${isPosDay ? "max-w-sm" : "max-w-lg"} bg-white rounded-3xl border border-zinc-200 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]`}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-zinc-100 flex items-center justify-between bg-zinc-50/80 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-zinc-900 text-white flex items-center justify-center shrink-0">
              {isPosDay ? <Clock size={16} /> : <Banknote size={17} />}
            </div>
            <div>
              <h3 className="text-[15px] font-bold text-zinc-950">
                {isPosDay
                  ? "End Business Day"
                  : viewMode === "OPEN"
                  ? "Open Cash Shift"
                  : activeShift
                  ? "Cash Drawer & Shift Close"
                  : "Close Register (Z-Report)"}
              </h3>
              <p className="text-[11px] text-zinc-500 flex items-center gap-1.5">
                {isPosDay ? (
                  <>
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                    <span>
                      Started {new Date(activeStartMs).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · {activeDurationLabel} active
                    </span>
                  </>
                ) : activeShift ? (
                  <>
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                    <span>
                      Opened at {new Date(activeShift.openedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · Float ₹{activeShift.openingFloat}
                    </span>
                  </>
                ) : (
                  <span>Carry-over float &amp; daily reconciliation</span>
                )}
              </p>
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

        {/* Segmented Switch ONLY in Back-Office Owner Mode */}
        {!isPosDay && !loading && !savedRecord && activeShift && (
          <div className="px-5 pt-3 pb-1 shrink-0">
            <div className="grid grid-cols-2 p-1 bg-zinc-100 rounded-xl border border-zinc-200/70">
              <button
                type="button"
                onClick={() => setViewMode("DRAWER")}
                className={`py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                  viewMode === "DRAWER"
                    ? "bg-white text-zinc-950 shadow-2xs"
                    : "text-zinc-500 hover:text-zinc-800"
                }`}
              >
                Cash In / Out ({drawerMovements.length})
              </button>
              <button
                type="button"
                onClick={() => setViewMode("CLOSE")}
                className={`py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                  viewMode === "CLOSE"
                    ? "bg-white text-zinc-950 shadow-2xs"
                    : "text-zinc-500 hover:text-zinc-800"
                }`}
              >
                Close Shift &amp; Z-Report
              </button>
            </div>
          </div>
        )}

        {loading ? (
          <div className="p-12 flex items-center justify-center text-zinc-400 gap-2">
            <Loader2 size={18} className="animate-spin text-[#E46254]" />
            <span className="text-xs font-medium">{isPosDay ? "Loading today's summary..." : "Syncing drawer state..."}</span>
          </div>
        ) : savedRecord ? (
          isPosDay ? (
            /* ── CLEAN POS DAY-ENDED SCREEN (No Cash Drawer Clutter) ── */
            <div className="p-5 space-y-4">
              <div className="text-center space-y-2 pt-1">
                <div className="w-11 h-11 rounded-2xl bg-emerald-50 text-emerald-600 border border-emerald-200 flex items-center justify-center mx-auto">
                  <CheckCircle2 size={22} />
                </div>
                <h4 className="text-base font-bold text-zinc-950">Business Day Closed</h4>
                <p className="text-xs text-zinc-500">
                  {savedRecord.order_count ?? orderCount} bills · <strong className="text-zinc-900">₹{Math.round(Number(savedRecord.gross_sales ?? grossSales)).toLocaleString("en-IN")}</strong> total sales
                </p>
                <p className="text-[11px] text-zinc-400">
                  Cash reconciliation &amp; float audit are available in Admin &amp; Reports.
                </p>
              </div>
              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  disabled={printingZ}
                  onClick={() => handlePrintZReport(savedRecord)}
                  className="flex-1 py-2.5 rounded-xl border border-zinc-200 hover:bg-zinc-50 text-zinc-800 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {printingZ ? <Loader2 size={14} className="animate-spin" /> : <Printer size={14} />}
                  <span>Print Summary</span>
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="flex-1 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
          ) : (
            /* ── FULL OWNER RECONCILIATION SCREEN ── */
            <div className="p-5 overflow-y-auto space-y-4">
              <div className="text-center space-y-2 pt-1">
                <div className="w-11 h-11 rounded-2xl bg-emerald-50 text-emerald-600 border border-emerald-200 flex items-center justify-center mx-auto">
                  <CheckCircle2 size={22} />
                </div>
                <h4 className="text-base font-bold text-zinc-950">Shift Closed &amp; Audited</h4>
                <p className="text-xs text-zinc-500">
                  Leave <strong className="text-zinc-900">₹{Math.round(Number(savedRecord.kept_in_drawer ?? 0))}</strong> in drawer for next shift · Hand over{" "}
                  <strong className="text-zinc-900">₹{Math.round(Number(savedRecord.handed_over_cash ?? 0))}</strong>
                </p>
              </div>

              <div
                className={`p-3.5 rounded-2xl border flex items-center justify-between ${
                  savedRecord.variance === 0
                    ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                    : savedRecord.variance < 0
                    ? "bg-rose-50 border-rose-200 text-rose-900"
                    : "bg-amber-50 border-amber-200 text-amber-900"
                }`}
              >
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider opacity-75">
                    Expected Drawer: ₹{Math.round(savedRecord.expected_cash)}
                  </p>
                  <p className="text-sm font-bold mt-0.5">
                    {savedRecord.variance === 0
                      ? "Drawer Balanced (₹0 Variance)"
                      : savedRecord.variance < 0
                      ? `Cash Shortage: -₹${Math.abs(Math.round(savedRecord.variance))}`
                      : `Cash Excess: +₹${Math.round(savedRecord.variance)}`}
                  </p>
                </div>
                <span className="text-lg font-black tabular-nums">
                  ₹{Math.round(savedRecord.counted_cash)}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center text-xs">
                <div className="p-2.5 rounded-xl bg-zinc-50 border border-zinc-200/80">
                  <span className="text-[10px] font-semibold uppercase text-zinc-400 block">Cash Sales</span>
                  <span className="font-bold text-zinc-900 tabular-nums">₹{Math.round(savedRecord.cash_sales)}</span>
                </div>
                <div className="p-2.5 rounded-xl bg-zinc-50 border border-zinc-200/80">
                  <span className="text-[10px] font-semibold uppercase text-zinc-400 block">UPI / QR</span>
                  <span className="font-bold text-zinc-900 tabular-nums">₹{Math.round(savedRecord.upi_total)}</span>
                </div>
                <div className="p-2.5 rounded-xl bg-zinc-50 border border-zinc-200/80">
                  <span className="text-[10px] font-semibold uppercase text-zinc-400 block">Card / EDC</span>
                  <span className="font-bold text-zinc-900 tabular-nums">₹{Math.round(savedRecord.card_total)}</span>
                </div>
              </div>

              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  disabled={printingZ}
                  onClick={() => handlePrintZReport(savedRecord)}
                  className="flex-1 py-2.5 rounded-xl border border-zinc-200 hover:bg-zinc-50 text-zinc-800 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {printingZ ? <Loader2 size={14} className="animate-spin" /> : <Printer size={14} />}
                  <span>Print Z-Report</span>
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="flex-1 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
          )
        ) : isPosDay ? (
          /* ── CLEAN MINIMAL POS END-DAY VIEW (No Cash Float / Calculator / Drawer) ── */
          <form onSubmit={handleEndPosDay} className="p-5 space-y-4">
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="p-3 rounded-2xl bg-zinc-50 border border-zinc-200/80">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400 block">Started</span>
                <span className="text-xs font-bold text-zinc-900 mt-1 block">
                  {new Date(activeStartMs).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                </span>
              </div>
              <div className="p-3 rounded-2xl bg-zinc-50 border border-zinc-200/80">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400 block">Bills</span>
                <span className="text-xs font-bold text-zinc-900 mt-1 block tabular-nums">{orderCount}</span>
              </div>
              <div className="p-3 rounded-2xl bg-zinc-50 border border-zinc-200/80">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400 block">Sales</span>
                <span className="text-xs font-bold text-zinc-900 mt-1 block tabular-nums">
                  ₹{Math.round(grossSales).toLocaleString("en-IN")}
                </span>
              </div>
            </div>

            {openOrdersCount > 0 && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2 text-xs text-amber-900">
                <AlertTriangle size={15} className="text-amber-600 shrink-0 mt-0.5" />
                <span>
                  {openOrdersCount} open table/bill (₹{Math.round(openOrdersTotal)}) still unsettled.
                </span>
              </div>
            )}

            <div>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Closing note (optional)"
                className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 bg-zinc-50 focus:bg-white focus:border-zinc-400 text-xs font-medium outline-none"
              />
            </div>

            {error && <p className="text-xs font-semibold text-rose-600">{error}</p>}

            <button
              type="submit"
              disabled={saving}
              className="w-full py-3 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors"
            >
              {saving ? <Loader2 size={14} className="animate-spin" /> : null}
              <span>End Business Day</span>
            </button>

            <p className="text-[10.5px] text-center text-zinc-400">
              If the app opens again today, this same day resumes automatically.
            </p>
          </form>
        ) : viewMode === "OPEN" ? (
          /* ── VIEW 1: START / OPEN SHIFT ── */
          <form onSubmit={handleOpenShift} className="p-5 overflow-y-auto space-y-4">
            <div className="p-3.5 rounded-2xl bg-zinc-50 border border-zinc-200/80 flex items-center justify-between">
              <div>
                <p className="text-xs font-bold text-zinc-900">Opening Cash in Drawer</p>
                <p className="text-[11px] text-zinc-500 mt-0.5">
                  Carried over from previous close: ₹{carriedFromLastFloat}
                </p>
              </div>
              <Clock size={16} className="text-zinc-400" />
            </div>

            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1.5">Opening Cash Float (₹)</label>
              <input
                type="number"
                min={0}
                required
                autoFocus
                value={openFloatInput}
                onChange={(e) => setOpenFloatInput(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-300 bg-white focus:border-[#E46254] text-lg font-bold outline-none tabular-nums"
              />
              <div className="flex flex-wrap gap-1.5 mt-2">
                {[0, 500, 1000, 1500, 2000, 5000].map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setOpenFloatInput(String(amt))}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer transition-colors ${
                      Number(openFloatInput) === amt
                        ? "bg-zinc-900 text-white border-zinc-900"
                        : "bg-zinc-50 text-zinc-600 border-zinc-200 hover:bg-zinc-100"
                    }`}
                  >
                    ₹{amt}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1">Opened By (Cashier / Manager)</label>
              <input
                type="text"
                value={openStaffName}
                onChange={(e) => setOpenStaffName(e.target.value)}
                placeholder="Cashier name"
                className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-zinc-50 focus:bg-white text-xs font-medium outline-none"
              />
            </div>

            {error && <p className="text-xs font-semibold text-rose-600">{error}</p>}

            <button
              type="submit"
              disabled={saving}
              className="w-full py-3 rounded-xl bg-[#E46254] hover:bg-[#d55446] text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
            >
              {saving ? <Loader2 size={14} className="animate-spin" /> : null}
              <span>Start Shift (₹{Math.max(0, Math.round(Number(openFloatInput) || 0))} Float)</span>
            </button>

            <button
              type="button"
              onClick={() => setViewMode("CLOSE")}
              className="w-full text-center text-[11.5px] font-medium text-zinc-400 hover:text-zinc-700 cursor-pointer pt-1"
            >
              Or close today&apos;s register directly without opening a shift &rarr;
            </button>
          </form>
        ) : viewMode === "DRAWER" ? (
          /* ── VIEW 2: MID-SHIFT CASH IN / OUT / SAFE DROP ── */
          <div className="p-5 overflow-y-auto space-y-4">
            <form onSubmit={handleAddMovement} className="space-y-3">
              <div className="grid grid-cols-3 gap-1.5">
                {[
                  { id: "PETTY_OUT" as const, label: "Cash Expense", icon: ArrowUpRight },
                  { id: "SAFE_DROP" as const, label: "Safe Drop", icon: Vault },
                  { id: "CASH_IN" as const, label: "Cash Added", icon: ArrowDownLeft },
                ].map((opt) => {
                  const Icon = opt.icon;
                  const active = movKind === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setMovKind(opt.id)}
                      className={`py-2 px-2 rounded-xl border text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                        active
                          ? "bg-zinc-900 text-white border-zinc-900"
                          : "bg-zinc-50 text-zinc-600 border-zinc-200 hover:bg-zinc-100"
                      }`}
                    >
                      <Icon size={12} />
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Quick Preset Chips */}
              <div className="flex flex-wrap gap-1.5">
                {(movKind === "PETTY_OUT"
                  ? ["Milk / Dairy", "Ice Blocks", "Vegetables", "Staff Tea", "Delivery COD"]
                  : movKind === "SAFE_DROP"
                  ? ["Owner Safe Drop", "Bank Cash Deposit"]
                  : ["Loose Change Added", "Float Top-up"]
                ).map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setMovLabel(preset)}
                    className={`px-2.5 py-1 rounded-lg text-[10.5px] font-medium border cursor-pointer ${
                      movLabel === preset
                        ? "bg-[#E46254]/10 text-[#E46254] border-[#E46254]/30"
                        : "bg-white text-zinc-500 border-zinc-200 hover:text-zinc-800"
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  required
                  value={movLabel}
                  onChange={(e) => setMovLabel(e.target.value)}
                  placeholder="Reason / note..."
                  className="flex-1 px-3 py-2 rounded-xl border border-zinc-200 bg-zinc-50 focus:bg-white text-xs outline-none"
                />
                <input
                  type="number"
                  required
                  min={1}
                  value={movAmount}
                  onChange={(e) => setMovAmount(e.target.value)}
                  placeholder="₹"
                  className="w-24 px-3 py-2 rounded-xl border border-zinc-200 bg-zinc-50 focus:bg-white text-xs font-bold outline-none tabular-nums"
                />
                <button
                  type="submit"
                  disabled={savingMov}
                  className="px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <Plus size={13} />
                  <span>Log</span>
                </button>
              </div>
            </form>

            {/* Drawer Summary */}
            <div className="grid grid-cols-3 gap-2 text-center text-[11px]">
              <div className="p-2 rounded-xl bg-zinc-50 border border-zinc-200/70">
                <span className="text-zinc-400 block">Cash Out</span>
                <span className="font-bold text-rose-600 tabular-nums">-₹{movSummary.pettyOutTotal}</span>
              </div>
              <div className="p-2 rounded-xl bg-zinc-50 border border-zinc-200/70">
                <span className="text-zinc-400 block">Safe Drops</span>
                <span className="font-bold text-zinc-800 tabular-nums">-₹{movSummary.safeDropTotal}</span>
              </div>
              <div className="p-2 rounded-xl bg-zinc-50 border border-zinc-200/70">
                <span className="text-zinc-400 block">Cash Added</span>
                <span className="font-bold text-emerald-700 tabular-nums">+₹{movSummary.cashInTotal}</span>
              </div>
            </div>

            {/* Movement Log */}
            <div className="space-y-1.5 max-h-48 overflow-y-auto">
              {drawerMovements.length === 0 ? (
                <p className="text-center text-xs text-zinc-400 py-5 border border-dashed border-zinc-200 rounded-xl">
                  No mid-shift cash movements recorded yet.
                </p>
              ) : (
                drawerMovements.map((m) => (
                  <div
                    key={m.id}
                    className="flex items-center justify-between px-3 py-2 rounded-xl bg-zinc-50 border border-zinc-200/70 text-xs"
                  >
                    <div>
                      <span className="font-semibold text-zinc-900">{m.label}</span>
                      <span className="text-[10.5px] text-zinc-400 ml-2">
                        {m.kind === "SAFE_DROP" ? "Safe Drop" : m.kind === "CASH_IN" ? "Added" : "Expense"} ·{" "}
                        {new Date(m.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`font-bold tabular-nums ${
                          m.kind === "CASH_IN" ? "text-emerald-700" : "text-rose-600"
                        }`}
                      >
                        {m.kind === "CASH_IN" ? "+" : "-"}₹{m.amount}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRemoveMovement(m.id)}
                        className="text-zinc-400 hover:text-rose-600 cursor-pointer"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        ) : (
          /* ── VIEW 3: CLOSE SHIFT & BLIND COUNT ── */
          <form onSubmit={handleSaveShiftClose} className="p-5 overflow-y-auto space-y-4">
            {openOrdersCount > 0 && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-xs text-amber-900">
                <AlertTriangle size={15} className="text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold">
                    {openOrdersCount} open {openOrdersCount === 1 ? "table/order" : "tables/orders"} unsettled (₹{Math.round(openOrdersTotal)})
                  </p>
                  <p className="text-[11px] text-amber-800/80 mt-0.5">
                    Only settled &amp; paid bills are included in this Z-Report. Open tables stay active for the next shift.
                  </p>
                </div>
              </div>
            )}

            {/* Blind vs Non-Blind Expected Cash Header */}
            {blindClose ? (
              <div className="p-3 rounded-xl bg-zinc-50 border border-zinc-200/80 flex items-center justify-between text-xs">
                <div className="flex items-center gap-2 text-zinc-700 font-medium">
                  <EyeOff size={14} className="text-zinc-400" />
                  <span>Blind Count Active — expected total reveals after submit</span>
                </div>
                <span className="font-mono font-bold text-zinc-500">Float ₹{openingNum}</span>
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="p-2.5 rounded-xl bg-emerald-50/70 border border-emerald-200/70">
                  <span className="text-[10px] font-bold uppercase text-emerald-700">Expected Cash</span>
                  <p className="text-base font-bold text-zinc-950 tabular-nums mt-0.5">₹{Math.round(expectedCash)}</p>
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
            )}

            {/* Opening Float lock / fallback input if shift wasn't formally opened */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">
                  {activeShift ? "Locked Opening Float (₹)" : "Opening Float (₹)"}
                </label>
                <input
                  type="number"
                  min={0}
                  disabled={Boolean(activeShift)}
                  value={activeShift ? activeShift.openingFloat : openingFloatOverride}
                  onChange={(e) => setOpeningFloatOverride(e.target.value)}
                  className={`w-full px-3 py-2.5 rounded-xl border text-sm font-semibold outline-none tabular-nums ${
                    activeShift
                      ? "bg-zinc-100 border-zinc-200 text-zinc-500 cursor-not-allowed"
                      : "bg-zinc-50 border-zinc-200 text-zinc-900 focus:bg-white focus:border-[#E46254]"
                  }`}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">Physical Cash Counted (₹)</label>
                <input
                  type="number"
                  min={0}
                  required
                  autoFocus
                  placeholder="Count drawer notes..."
                  value={countedCash}
                  onChange={(e) => setCountedCash(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-zinc-300 bg-white focus:border-[#E46254] text-sm font-bold outline-none tabular-nums"
                />
              </div>
            </div>

            {/* Optional Note Denomination Helper (Collapsible to avoid friction) */}
            <div className="rounded-xl border border-zinc-200/80 bg-zinc-50/60 overflow-hidden">
              <button
                type="button"
                onClick={() => setShowDenomCalc((v) => !v)}
                className="w-full px-3 py-2 flex items-center justify-between text-[11.5px] font-semibold text-zinc-600 hover:text-zinc-900 cursor-pointer"
              >
                <span className="flex items-center gap-1.5">
                  <Calculator size={13} className="text-zinc-400" />
                  <span>Note Denomination Helper (₹500 / ₹200 / ₹100...)</span>
                </span>
                {showDenomCalc ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              </button>
              {showDenomCalc && (
                <div className="px-3 pb-3 pt-1 grid grid-cols-3 sm:grid-cols-4 gap-2 border-t border-zinc-200/60">
                  {DENOMINATIONS.map((d) => (
                    <div key={d} className="flex items-center gap-1.5 bg-white px-2 py-1 rounded-lg border border-zinc-200">
                      <span className="text-[11px] font-bold text-zinc-500 w-8">₹{d}</span>
                      <input
                        type="number"
                        min={0}
                        placeholder="0"
                        value={denomCounts[d] || ""}
                        onChange={(e) => {
                          const next = { ...denomCounts, [d]: e.target.value };
                          setDenomCounts(next);
                          applyDenomSum(next, coinsTotal);
                        }}
                        className="w-full text-xs font-bold text-right outline-none tabular-nums"
                      />
                    </div>
                  ))}
                  <div className="flex items-center gap-1.5 bg-white px-2 py-1 rounded-lg border border-zinc-200 col-span-2 sm:col-span-1">
                    <span className="text-[10.5px] font-bold text-zinc-500">Coins</span>
                    <input
                      type="number"
                      min={0}
                      placeholder="₹0"
                      value={coinsTotal}
                      onChange={(e) => {
                        setCoinsTotal(e.target.value);
                        applyDenomSum(denomCounts, e.target.value);
                      }}
                      className="w-full text-xs font-bold text-right outline-none tabular-nums"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Leave in Drawer vs Hand Over */}
            <div className="p-3.5 rounded-2xl bg-zinc-50 border border-zinc-200/80 grid grid-cols-2 gap-3 items-center">
              <div>
                <label className="block text-[11px] font-semibold text-zinc-600 mb-1">
                  Leave in Drawer (Next Float ₹)
                </label>
                <input
                  type="number"
                  min={0}
                  value={keepInDrawer}
                  onChange={(e) => setKeepInDrawer(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-zinc-200 bg-white text-xs font-bold outline-none tabular-nums"
                />
              </div>
              <div className="text-right">
                <span className="text-[10.5px] font-semibold uppercase tracking-wider text-zinc-400 block">
                  Hand Over / Deposit
                </span>
                <span className="text-base font-black text-zinc-950 tabular-nums">
                  ₹{countedCash.trim() === "" ? "—" : handedOverNum}
                </span>
              </div>
            </div>

            {!blindClose && countedCash.trim() !== "" && (
              <div
                className={`p-3 rounded-xl border flex items-center justify-between text-xs font-bold ${
                  variance === 0
                    ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                    : variance < 0
                    ? "bg-rose-50 border-rose-200 text-rose-800"
                    : "bg-amber-50 border-amber-200 text-amber-800"
                }`}
              >
                <span>
                  {variance === 0
                    ? "Drawer Matched"
                    : variance < 0
                    ? `Shortage: -₹${Math.abs(variance)}`
                    : `Excess: +₹${variance}`}
                </span>
                <span>Expected: ₹{Math.round(expectedCash)}</span>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1">Handover Note (Optional)</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Any variance explanation or note for owner..."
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
              <span>Close Shift &amp; Save Z-Report</span>
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
