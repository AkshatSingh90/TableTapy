"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { createClient } from "@/utils/supabase/client";
import { formatInr, resolveOwnerSessionAndRestaurant } from "@/utils/adminConfig";
import { calculateBillTaxes, DEFAULT_RESTAURANT_CONFIG, parseConfigFromRestaurant, RestaurantConfig } from "@/utils/tax";
import { OrderAuditLogRow, readLocalAuditLogs } from "@/utils/auditLogger";
import { ShiftClosureRecord } from "@/components/ShiftCloseModal";
import {
  buildAccountingRecordsFromOrders,
  buildCaFilingPackRows,
  buildDaypartBreakdown,
  buildGuestQualityStats,
  buildHourlyHeatmap,
  buildStaffScorecard,
  buildTheftAndLeakageSummary,
  classifyMenuMatrix,
  classifyTender,
  computeOwnerBrief,
  evaluateOrdersIntelligence,
  extractCatalogMeta,
  extractOrderDiscount,
  isTakeawayOrder,
  parseOrderLineItems,
} from "@/utils/ownerIntelligence";
import { ItemCatalogMeta } from "@/utils/menuCatalogMeta";
import { buildGstr1PortalJson } from "@/utils/gstr1Engine";
import {
  DailySalesVisualAndDayparts,
  MenuEngineeringGrid,
  OwnerPulseBanner,
  PeakHoursHeatmap,
  SplitInsightsStrip,
} from "@/components/admin/ReportsIntelligenceWidgets";
import {
  CaptainAndStaffLeakageTable,
  MostRemovedAndDiscountsGrid,
  RunningTablesCancelWatch,
  TheftAndLeakageKPIStrip,
} from "@/components/admin/TheftRadarWidgets";
import { BillInspectorModal } from "@/components/admin/BillInspectorModal";
import {
  createDateRangePreset,
  DateRangePicker,
  DateRangeSelection,
} from "@/components/admin/DateRangePicker";
import {
  Building2,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Flame,
  Loader2,
  MessageCircle,
  Search,
  ShieldAlert,
} from "lucide-react";
import {
  AccountingInvoiceRecord,
  buildOwnerEodDigestText,
  buildTallyPrimeXml,
  buildZohoBooksCsv,
} from "@/utils/accountingExport";
import { CreditNoteRow, fetchInvoicesAndCreditNotes } from "@/utils/invoiceLedger";

type ReportTab = "DAY_WISE" | "ITEMS" | "BILLS" | "GST" | "AUDIT";
type BillFilterChip = "ALL" | "UPI" | "CASH" | "CARD" | "FLAGGED" | "DISCOUNTED" | "B2B";

function parseItemCostsFromRestaurant(restRow: any): Record<string, number> {
  const out: Record<string, number> = {};
  if (!restRow?.bg_image) return out;
  try {
    const parsed = typeof restRow.bg_image === "string" ? JSON.parse(restRow.bg_image) : restRow.bg_image;
    const rawCosts = parsed?.itemCostsByName || parsed?.itemCosts;
    if (rawCosts && typeof rawCosts === "object") {
      Object.entries(rawCosts).forEach(([k, v]) => {
        const n = Number(v);
        if (!Number.isNaN(n) && n > 0) out[k.toLowerCase()] = n;
      });
    }
  } catch {}
  return out;
}

export default function AdminReportsPage() {
  const supabase = createClient();
  const [loading, setLoading] = useState(true);
  const [dateRange, setDateRange] = useState<DateRangeSelection>(() => createDateRangePreset("LAST_7"));
  const [activeTab, setActiveTab] = useState<ReportTab>("DAY_WISE");
  const [itemsSubView, setItemsSubView] = useState<"TABLE" | "MATRIX">("TABLE");

  const [restaurant, setRestaurant] = useState<any>(null);
  const [restConfig, setRestConfig] = useState<RestaurantConfig>(DEFAULT_RESTAURANT_CONFIG);
  const [allOrders, setAllOrders] = useState<any[]>([]);
  const [liveUnpaidOrders, setLiveUnpaidOrders] = useState<any[]>([]);
  const [baselineOrders, setBaselineOrders] = useState<any[]>([]);
  const [menuCategoryMap, setMenuCategoryMap] = useState<Record<string, string>>({});
  const [menuMetaMap, setMenuMetaMap] = useState<Record<string, ItemCatalogMeta>>({});
  const [itemCostMap, setItemCostMap] = useState<Record<string, number>>({});
  const [shifts, setShifts] = useState<ShiftClosureRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<OrderAuditLogRow[]>([]);

  const [billFilter, setBillFilter] = useState<BillFilterChip>("ALL");
  const [billSearch, setBillSearch] = useState("");
  const [itemSearch, setItemSearch] = useState("");
  const [selectedBill, setSelectedBill] = useState<any | null>(null);
  const [creditNotes, setCreditNotes] = useState<CreditNoteRow[]>([]);

  useEffect(() => {
    const loadReports = async () => {
      setLoading(true);
      const { restaurantId, restaurant: restRow } = await resolveOwnerSessionAndRestaurant(supabase);
      const nextCostMap = parseItemCostsFromRestaurant(restRow);

      if (restRow) {
        setRestaurant(restRow);
        setRestConfig(parseConfigFromRestaurant(restRow));
      }

      if (restaurantId) {
        const { start, end } = dateRange;
        const baselineStart = new Date(start);
        baselineStart.setDate(baselineStart.getDate() - 28);
        const shouldFetchBaseline = dateRange.presetId === "TODAY" || dateRange.presetId === "YESTERDAY";

        const [ordRes, menuRes, shiftRes, baselineRes, liveUnpaidRes] = await Promise.all([
          supabase
            .from("orders")
            .select("*")
            .eq("restaurant_id", restaurantId)
            .gte("created_at", start.toISOString())
            .lte("created_at", end.toISOString())
            .order("created_at", { ascending: false }),
          supabase.from("menu_items_v2").select("id, name, category, description").eq("restaurant_id", restaurantId),
          supabase
            .from("shift_closures")
            .select("*")
            .eq("restaurant_id", restaurantId)
            .order("created_at", { ascending: false })
            .limit(30),
          shouldFetchBaseline
            ? supabase
                .from("orders")
                .select("id, total, created_at, status, payment_status")
                .eq("restaurant_id", restaurantId)
                .eq("payment_status", "PAID")
                .gte("created_at", baselineStart.toISOString())
                .lt("created_at", start.toISOString())
            : Promise.resolve({ data: [] as any[] }),
          supabase
            .from("orders")
            .select("*")
            .eq("restaurant_id", restaurantId)
            .neq("payment_status", "PAID")
            .neq("status", "CANCELLED")
            .order("created_at", { ascending: false })
            .limit(100),
        ]);

        setAllOrders(ordRes.data || []);
        setLiveUnpaidOrders(liveUnpaidRes.data || []);

        const targetWeekday = start.getDay();
        const matchingWeekdayOrders = (baselineRes.data || []).filter(
          (o: any) => o.status !== "CANCELLED" && new Date(o.created_at).getDay() === targetWeekday
        );
        setBaselineOrders(matchingWeekdayOrders);

        const catMap: Record<string, string> = {};
        const nextMetaMap: Record<string, ItemCatalogMeta> = {};
        (menuRes.data || []).forEach((m: any) => {
          if (m.name && m.category) catMap[m.name.toLowerCase()] = m.category;
          if (m.name) nextMetaMap[m.name.toLowerCase().trim()] = extractCatalogMeta(m).meta;
        });
        setMenuCategoryMap(catMap);
        setMenuMetaMap(nextMetaMap);

        try {
          const { data: costRows, error: costErr } = await supabase
            .from("menu_items_v2")
            .select("name, cost_price")
            .eq("restaurant_id", restaurantId);
          if (!costErr && costRows) {
            costRows.forEach((cr: any) => {
              const val = Number(cr.cost_price);
              if (cr.name && !Number.isNaN(val) && val > 0) {
                nextCostMap[cr.name.toLowerCase()] = val;
              }
            });
          }
        } catch {}
        setItemCostMap(nextCostMap);

        let shiftRows: ShiftClosureRecord[] = (shiftRes.data as ShiftClosureRecord[]) || [];
        if (shiftRows.length === 0 && typeof window !== "undefined") {
          try {
            const raw = localStorage.getItem(`tabletapy_shift_closures_${restaurantId}`);
            if (raw) shiftRows = JSON.parse(raw);
          } catch {}
        }
        setShifts(shiftRows);

        const localLogs = readLocalAuditLogs(restaurantId);
        try {
          const { data: cloudLogs } = await supabase
            .from("order_audit_logs")
            .select("*")
            .eq("restaurant_id", restaurantId)
            .gte("created_at", start.toISOString())
            .lte("created_at", end.toISOString())
            .order("created_at", { ascending: false })
            .limit(150);

          const normalizedCloud: OrderAuditLogRow[] = ((cloudLogs as any[]) || []).map((c) => ({
            id: c.id,
            restaurantId: c.restaurant_id || restaurantId,
            orderId: c.order_id || null,
            tableNo: c.table_no || null,
            eventType: (c.event_type || c.eventType || "ITEM_CANCELLED") as any,
            itemName: c.item_name || null,
            quantity: Number(c.quantity ?? 1),
            amount: Number(c.amount ?? 0),
            actorName: c.actor_name || "Staff",
            actorRole: c.actor_role || "STAFF",
            reason: c.reason || null,
            metadata: c.metadata || null,
            created_at: c.created_at,
          }));
          const merged = [...normalizedCloud];
          localLogs.forEach((loc) => {
            const t = new Date(loc.created_at).getTime();
            if (t >= start.getTime() && t <= end.getTime()) {
              const dup = merged.some(
                (c) =>
                  c.eventType === loc.eventType &&
                  c.tableNo === loc.tableNo &&
                  c.itemName === loc.itemName &&
                  Math.abs(new Date(c.created_at).getTime() - t) < 5000
              );
              if (!dup) merged.push(loc);
            }
          });
          setAuditLogs(merged.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()));
        } catch {
          setAuditLogs(
            localLogs.filter((l) => {
              const t = new Date(l.created_at).getTime();
              return t >= start.getTime() && t <= end.getTime();
            })
          );
        }
        try {
          const ledger = await fetchInvoicesAndCreditNotes(supabase, restaurantId);
          setCreditNotes(
            ledger.creditNotes.filter((c) => {
              const t = new Date(c.created_at).getTime();
              return t >= start.getTime() && t <= end.getTime();
            })
          );
        } catch {}
      }
      setLoading(false);
    };
    loadReports();
  }, [dateRange]);

  const analytics = useMemo(() => {
    const paidOrders = allOrders.filter((o) => o.status !== "CANCELLED" && o.payment_status === "PAID");
    const unpaidOrders = allOrders.filter((o) => o.status !== "CANCELLED" && o.payment_status !== "PAID");
    const cancelledOrders = allOrders.filter((o) => o.status === "CANCELLED");

    let totalPaid = 0;
    let cash = 0;
    let upi = 0;
    let card = 0;
    let taxableTotal = 0;
    let cgstTotal = 0;
    let sgstTotal = 0;
    let serviceTotal = 0;
    let dineInSales = 0;
    let takeawaySales = 0;

    const dayMap = new Map<
      string,
      {
        dateKey: string;
        label: string;
        bills: number;
        dineIn: number;
        takeaway: number;
        upi: number;
        cash: number;
        card: number;
        voided: number;
        total: number;
      }
    >();

    const itemMap = new Map<string, { name: string; category: string; qty: number; revenue: number }>();
    const catTotals = new Map<string, { category: string; qty: number; revenue: number }>();

    const ensureDay = (iso: string) => {
      const d = new Date(iso);
      const dateKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      if (!dayMap.has(dateKey)) {
        dayMap.set(dateKey, {
          dateKey,
          label: d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" }),
          bills: 0,
          dineIn: 0,
          takeaway: 0,
          upi: 0,
          cash: 0,
          card: 0,
          voided: 0,
          total: 0,
        });
      }
      return dayMap.get(dateKey)!;
    };

    paidOrders.forEach((o) => {
      const amt = Number(o.total) || 0;
      totalPaid += amt;

      const tender = classifyTender(o.payment_method);
      if (tender === "UPI") upi += amt;
      else if (tender === "CARD") card += amt;
      else cash += amt;

      const takeaway = isTakeawayOrder(o);
      if (takeaway) takeawaySales += amt;
      else dineInSales += amt;

      const day = ensureDay(o.created_at);
      day.bills += 1;
      day.total += amt;
      if (takeaway) day.takeaway += 1;
      else day.dineIn += 1;
      if (tender === "UPI") day.upi += amt;
      else if (tender === "CARD") day.card += amt;
      else day.cash += amt;

      const lines = parseOrderLineItems(o, menuCategoryMap);
      const ordSub = lines.reduce((s, l) => s + l.revenue, 0);
      const taxCalc = calculateBillTaxes({
        subtotal: ordSub,
        discountAmount: extractOrderDiscount(o, auditLogs),
        isDineIn: !takeaway,
        settings: restConfig.taxSettings,
      });
      taxableTotal += taxCalc.taxableAmount;
      cgstTotal += taxCalc.cgstAmount;
      sgstTotal += taxCalc.sgstAmount;
      serviceTotal += taxCalc.serviceChargeAmount;

      lines.forEach((l) => {
        const itemEntry = itemMap.get(l.name) || { name: l.name, category: l.category, qty: 0, revenue: 0 };
        itemEntry.qty += l.qty;
        itemEntry.revenue += l.revenue;
        itemMap.set(l.name, itemEntry);

        const catEntry = catTotals.get(l.category) || { category: l.category, qty: 0, revenue: 0 };
        catEntry.qty += l.qty;
        catEntry.revenue += l.revenue;
        catTotals.set(l.category, catEntry);
      });
    });

    let voidedTotal = 0;
    cancelledOrders.forEach((o) => {
      const amt = Number(o.total) || 0;
      voidedTotal += amt;
      const day = ensureDay(o.created_at);
      day.voided += amt;
    });

    const unpaidTotal = unpaidOrders.reduce((s, o) => s + Number(o.total || 0), 0);

    const dayRows = Array.from(dayMap.values()).sort((a, b) => b.dateKey.localeCompare(a.dateKey));
    const itemRows = Array.from(itemMap.values()).sort((a, b) => b.revenue - a.revenue);
    const categoryRows = Array.from(catTotals.values()).sort((a, b) => b.revenue - a.revenue);
    const totalItemRevenue = Math.max(1, itemRows.reduce((s, r) => s + r.revenue, 0));
    const topByQty = [...itemRows].sort((a, b) => b.qty - a.qty)[0] || null;
    const slowestDish = itemRows.length > 1 ? itemRows[itemRows.length - 1] : null;

    const billIntel = evaluateOrdersIntelligence(paidOrders, auditLogs, itemCostMap);
    const matrix = classifyMenuMatrix(itemRows, itemCostMap);
    const heatmap = buildHourlyHeatmap(paidOrders);
    const dayparts = buildDaypartBreakdown(paidOrders);
    const guestStats = buildGuestQualityStats(paidOrders);
    const staffScorecard = buildStaffScorecard(shifts, auditLogs);
    const brief = computeOwnerBrief({
      restaurantName: restaurant?.name || "TableTapy",
      preset: dateRange.label,
      paidOrders,
      baselineOrders,
      billIntel,
      itemRows,
      totalPaid,
      upiTotal: upi,
      cashTotal: cash,
      voidedTotal,
    });
    const caPack = buildCaFilingPackRows(paidOrders, restConfig, {
      menuMetaMap,
      creditNotes,
      supplierGstin: restaurant?.gstin || restConfig.taxSettings.gstin || "",
      cancelledCount: cancelledOrders.length,
      periodLabel: dateRange.label,
      gstMonth: dateRange.start.toISOString().slice(0, 7),
    });

    const flaggedBillCount = paidOrders.filter((o) => billIntel[o.id]?.isFlagged).length;
    const b2bBillCount = paidOrders.filter((o) => Boolean(billIntel[o.id]?.b2b.gstin)).length;
    const mergedLiveUnpaid = liveUnpaidOrders.length > 0 ? liveUnpaidOrders : unpaidOrders;
    const theftSummary = buildTheftAndLeakageSummary({
      allOrders,
      paidOrders,
      unpaidOrders: mergedLiveUnpaid,
      cancelledOrders,
      auditLogs,
      shifts,
    });

    const netExTax = Math.max(0, totalPaid - (cgstTotal + sgstTotal));
    const estimatedCogs = itemRows.reduce((sum, it) => {
      const unitCost = Number(itemCostMap[it.name.toLowerCase()] || 0);
      return sum + unitCost * it.qty;
    }, 0);
    const grossProfitEst = Math.max(0, netExTax - estimatedCogs);
    const grossMarginPct = netExTax > 0 && estimatedCogs > 0 ? Math.round((grossProfitEst / netExTax) * 100) : null;

    return {
      paidOrders,
      unpaidOrders,
      unpaidTotal,
      cancelledOrders,
      totalPaid,
      netExTax,
      estimatedCogs,
      grossProfitEst,
      grossMarginPct,
      avgBill: paidOrders.length > 0 ? totalPaid / paidOrders.length : 0,
      cash,
      upi,
      card,
      voidedTotal,
      taxableTotal,
      cgstTotal,
      sgstTotal,
      serviceTotal,
      totalTax: cgstTotal + sgstTotal,
      dineInSales,
      takeawaySales,
      dayRows,
      itemRows,
      topByQty,
      slowestDish,
      categoryRows,
      totalItemRevenue,
      billIntel,
      matrix,
      heatmap,
      dayparts,
      guestStats,
      staffScorecard,
      brief,
      caPack,
      theftSummary,
      flaggedBillCount,
      b2bBillCount,
    };
  }, [allOrders, liveUnpaidOrders, baselineOrders, restConfig, menuCategoryMap, menuMetaMap, creditNotes, auditLogs, shifts, itemCostMap, restaurant?.name, restaurant?.gstin, dateRange]);

  const filteredBills = useMemo(() => {
    const q = billSearch.trim().toLowerCase();
    return analytics.paidOrders.filter((o) => {
      const intel = analytics.billIntel[o.id];
      const matchFilter =
        billFilter === "ALL"
          ? true
          : billFilter === "FLAGGED"
          ? Boolean(intel?.isFlagged)
          : billFilter === "DISCOUNTED"
          ? Boolean(intel && intel.discountAmount > 0)
          : billFilter === "B2B"
          ? Boolean(intel?.b2b.gstin)
          : classifyTender(o.payment_method) === billFilter;

      const matchSearch =
        !q ||
        String(o.table_no || "").toLowerCase().includes(q) ||
        String(o.customer_name || "").toLowerCase().includes(q) ||
        String(o.customer_phone || "").includes(q) ||
        String(intel?.b2b.gstin || "").toLowerCase().includes(q) ||
        String(o.id || "").toLowerCase().includes(q);

      return matchFilter && matchSearch;
    });
  }, [analytics.paidOrders, analytics.billIntel, billFilter, billSearch]);

  const filteredItems = useMemo(() => {
    const q = itemSearch.trim().toLowerCase();
    return analytics.itemRows.filter(
      (it) => !q || it.name.toLowerCase().includes(q) || it.category.toLowerCase().includes(q)
    );
  }, [analytics.itemRows, itemSearch]);

  const downloadCsv = (filename: string, headers: string[], rows: Array<Array<string | number>>) => {
    const csv = [
      headers.join(","),
      ...rows.map((r) => r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(",")),
    ].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const rangeSlug = dateRange.presetId.toLowerCase();

  const handleExportActiveReport = () => {
    if (activeTab === "ITEMS") {
      downloadCsv(
        `tabletapy-item-sales-${rangeSlug}.csv`,
        ["Item", "Category", "Qty Sold", "Avg Price", "Unit Cost", "Est Profit", "Revenue", "Share %"],
        filteredItems.map((it) => {
          const avgPrice = it.qty > 0 ? it.revenue / it.qty : 0;
          const cost = itemCostMap[it.name.toLowerCase()] || 0;
          const profit = cost > 0 ? it.revenue - cost * it.qty : 0;
          return [
            it.name,
            it.category,
            it.qty,
            avgPrice.toFixed(2),
            cost > 0 ? cost.toFixed(2) : "",
            cost > 0 ? profit.toFixed(2) : "",
            it.revenue.toFixed(2),
            `${Math.round((it.revenue / analytics.totalItemRevenue) * 100)}%`,
          ];
        })
      );
      return;
    }

    if (activeTab === "DAY_WISE") {
      downloadCsv(
        `tabletapy-daily-sales-${rangeSlug}.csv`,
        ["Date", "Bills", "Avg Bill", "Dine-In", "Takeaway", "UPI", "Cash", "Card", "Voided", "Total Paid"],
        analytics.dayRows.map((d) => [
          d.dateKey,
          d.bills,
          d.bills > 0 ? (d.total / d.bills).toFixed(2) : "0",
          d.dineIn,
          d.takeaway,
          d.upi.toFixed(2),
          d.cash.toFixed(2),
          d.card.toFixed(2),
          d.voided.toFixed(2),
          d.total.toFixed(2),
        ])
      );
      return;
    }

    if (activeTab === "GST") {
      downloadCsv(
        `tabletapy-gstr1-b2c-${rangeSlug}.csv`,
        ["Date", "Invoices", "Taxable Value", "CGST", "SGST", "Service Charge", "Gross Total"],
        analytics.caPack.b2cRows.map((r) => [
          r.date,
          r.bills,
          r.taxable.toFixed(2),
          r.cgst.toFixed(2),
          r.sgst.toFixed(2),
          r.service.toFixed(2),
          r.gross.toFixed(2),
        ])
      );
      return;
    }

    downloadCsv(
      `tabletapy-invoices-${rangeSlug}.csv`,
      ["Invoice #", "Date", "Time", "Channel", "Table", "Customer", "Phone", "B2B GSTIN", "Payment", "Audit", "Total"],
      filteredBills.map((o) => {
        const dt = new Date(o.created_at);
        const intel = analytics.billIntel[o.id];
        return [
          String(o.id).slice(0, 8).toUpperCase(),
          dt.toLocaleDateString(),
          dt.toLocaleTimeString(),
          isTakeawayOrder(o) ? "Takeaway" : "Dine-In",
          o.table_no || "",
          o.customer_name || "Guest",
          o.customer_phone || "",
          intel?.b2b.gstin || "",
          classifyTender(o.payment_method),
          intel?.isFlagged ? intel.flags.map((f) => f.label).join("; ") : "Clean",
          Number(o.total || 0).toFixed(2),
        ];
      })
    );
  };

  const handleBillUpdated = (updatedOrder: any) => {
    setAllOrders((prev) => prev.map((o) => (o.id === updatedOrder.id ? updatedOrder : o)));
    setSelectedBill(updatedOrder);
  };

  if (loading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center text-zinc-400">
        <Loader2 className="animate-spin" size={26} />
      </div>
    );
  }

  return (
    <div className="px-4 sm:px-7 py-6 max-w-7xl mx-auto space-y-5 pb-16">
      {/* ── Top Date Range & Contextual Export Bar ───────────────── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <DateRangePicker value={dateRange} onChange={setDateRange} />

        <button
          type="button"
          onClick={handleExportActiveReport}
          className="px-4 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer w-max"
        >
          <Download size={14} />
          <span>
            {activeTab === "ITEMS"
              ? "Export Item Report CSV"
              : activeTab === "DAY_WISE"
              ? "Export Daily Sales CSV"
              : activeTab === "GST"
              ? "Export B2C GSTR-1 CSV"
              : "Export Invoices CSV"}
          </span>
        </button>
      </div>

      {/* ── Daily Pulse Banner ───────────────────────────────────── */}
      <OwnerPulseBanner
        brief={analytics.brief}
        onJumpToFlagged={() => {
          setActiveTab("BILLS");
          setBillFilter("FLAGGED");
        }}
      />

      {/* ── 4 Crisp Primary KPIs ─────────────────────────────────── */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white border border-zinc-200/80 rounded-2xl p-4 sm:p-5">
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-zinc-400">Settled Sales</span>
          <p className="text-2xl font-extrabold text-zinc-950 mt-1 tabular-nums">{formatInr(analytics.totalPaid)}</p>
          <span className="text-xs text-zinc-500">
            {analytics.paidOrders.length} paid bills · Net ex-GST {formatInr(analytics.netExTax)}
            {analytics.grossMarginPct !== null ? ` · Margin ~${analytics.grossMarginPct}%` : ""}
          </span>
        </div>

        <div className="bg-white border border-zinc-200/80 rounded-2xl p-4 sm:p-5">
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-zinc-400">Average Bill</span>
          <p className="text-2xl font-extrabold text-zinc-950 mt-1 tabular-nums">{formatInr(analytics.avgBill)}</p>
          <span className="text-xs text-zinc-500">
            {analytics.guestStats.avgItemsPerBill} items per bill avg
          </span>
        </div>

        <div className="bg-white border border-zinc-200/80 rounded-2xl p-4 sm:p-5">
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-[#C85346]">Total GST Est.</span>
          <p className="text-2xl font-extrabold text-zinc-950 mt-1 tabular-nums">{formatInr(analytics.totalTax)}</p>
          <span className="text-xs text-zinc-500">
            CGST {formatInr(analytics.cgstTotal)} · SGST {formatInr(analytics.sgstTotal)}
          </span>
        </div>

        <div
          className={`rounded-2xl p-4 sm:p-5 border ${
            analytics.voidedTotal > 0 ? "bg-rose-50/70 border-rose-200" : "bg-white border-zinc-200/80"
          }`}
        >
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-rose-600">
            Voided & Open Orders
          </span>
          <p className="text-2xl font-extrabold text-zinc-950 mt-1 tabular-nums">{formatInr(analytics.voidedTotal)}</p>
          <span className="text-xs text-zinc-500">
            {analytics.cancelledOrders.length} cancelled · {analytics.unpaidOrders.length} open unpaid ({formatInr(analytics.unpaidTotal)})
          </span>
        </div>
      </div>

      {/* ── Visual Payment, Channel & Guest Quality Strip ────────── */}
      <SplitInsightsStrip
        totalPaid={analytics.totalPaid}
        upi={analytics.upi}
        cash={analytics.cash}
        card={analytics.card}
        dineInSales={analytics.dineInSales}
        takeawaySales={analytics.takeawaySales}
        guestStats={analytics.guestStats}
      />

      {/* ── Leakage, Discounts & Live Running-Table Theft Radar ── */}
      <TheftAndLeakageKPIStrip
        summary={analytics.theftSummary}
        totalPaid={analytics.totalPaid}
        onOpenAuditTab={() => setActiveTab("AUDIT")}
        onOpenDiscountBills={() => {
          setActiveTab("BILLS");
          setBillFilter("DISCOUNTED");
        }}
      />

      {/* ── 5-Tab Reports & Invoices Hub ─────────────────────────── */}
      <div className="bg-white border border-zinc-200/80 rounded-2xl shadow-2xs overflow-hidden">
        <div className="px-4 sm:px-5 pt-2.5 border-b border-zinc-100 flex items-center gap-1 overflow-x-auto">
          {(
            [
              ["DAY_WISE", "Overview & Daily"],
              ["ITEMS", "Menu & Profit"],
              ["BILLS", `Invoices (${analytics.paidOrders.length})`],
              ["GST", "GST & CA Pack"],
              [
                "AUDIT",
                `Theft, Cash & Audit (${analytics.theftSummary.runningTablesWithCancels.length + shifts.length + auditLogs.length})`,
              ],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setActiveTab(key)}
              className={`px-3.5 py-2.5 text-[12.5px] font-semibold border-b-2 whitespace-nowrap cursor-pointer transition-colors ${
                activeTab === key
                  ? "border-[#E46254] text-zinc-950"
                  : "border-transparent text-zinc-500 hover:text-zinc-800"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="p-4 sm:p-5">
          {/* TAB 1: OVERVIEW & DAILY */}
          {activeTab === "DAY_WISE" && (
            analytics.dayRows.length === 0 ? (
              <div className="p-10 text-center text-sm text-zinc-500">
                No settled or cancelled orders found in this date range.
              </div>
            ) : (
              <div>
                <DailySalesVisualAndDayparts dayRows={analytics.dayRows} dayparts={analytics.dayparts} />

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[12.5px]">
                    <thead>
                      <tr className="border-b border-zinc-100 text-[11px] uppercase tracking-wider text-zinc-400">
                        <th className="py-2.5 pr-4 font-bold">Date</th>
                        <th className="py-2.5 px-3 font-bold text-right">Bills</th>
                        <th className="py-2.5 px-3 font-bold text-right">Avg Bill</th>
                        <th className="py-2.5 px-3 font-bold text-right">Dine-In / T/A</th>
                        <th className="py-2.5 px-3 font-bold text-right">UPI</th>
                        <th className="py-2.5 px-3 font-bold text-right">Cash</th>
                        <th className="py-2.5 px-3 font-bold text-right">Card</th>
                        <th className="py-2.5 px-3 font-bold text-right">Voided</th>
                        <th className="py-2.5 pl-3 font-bold text-right">Total Sales</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100">
                      {analytics.dayRows.map((d) => (
                        <tr key={d.dateKey} className="hover:bg-zinc-50/70">
                          <td className="py-3 pr-4 font-semibold text-zinc-900">{d.label}</td>
                          <td className="py-3 px-3 text-right tabular-nums text-zinc-700">{d.bills}</td>
                          <td className="py-3 px-3 text-right tabular-nums text-zinc-500">
                            {d.bills > 0 ? formatInr(d.total / d.bills) : "—"}
                          </td>
                          <td className="py-3 px-3 text-right tabular-nums text-zinc-500">
                            {d.dineIn} / {d.takeaway}
                          </td>
                          <td className="py-3 px-3 text-right tabular-nums text-zinc-700">{formatInr(d.upi)}</td>
                          <td className="py-3 px-3 text-right tabular-nums text-zinc-700">{formatInr(d.cash)}</td>
                          <td className="py-3 px-3 text-right tabular-nums text-zinc-700">{formatInr(d.card)}</td>
                          <td className="py-3 px-3 text-right tabular-nums text-rose-600">
                            {d.voided > 0 ? formatInr(d.voided) : "—"}
                          </td>
                          <td className="py-3 pl-3 text-right tabular-nums font-bold text-zinc-950">
                            {formatInr(d.total)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <PeakHoursHeatmap data={analytics.heatmap} />
              </div>
            )
          )}

          {/* TAB 2: MENU & PROFIT */}
          {activeTab === "ITEMS" && (
            <div className="space-y-6">
              {/* Top Dish Callouts */}
              {analytics.itemRows.length > 0 && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="p-3.5 rounded-2xl bg-[#FCFBFA] border border-zinc-200/80">
                    <span className="text-[10.5px] font-bold uppercase tracking-wider text-zinc-400">
                      Highest Revenue Dish
                    </span>
                    <p className="text-sm font-bold text-zinc-950 mt-1 truncate">{analytics.itemRows[0].name}</p>
                    <p className="text-xs text-zinc-500 tabular-nums">
                      {formatInr(analytics.itemRows[0].revenue)} ({analytics.itemRows[0].qty} sold)
                    </p>
                  </div>
                  <div className="p-3.5 rounded-2xl bg-[#FCFBFA] border border-zinc-200/80">
                    <span className="text-[10.5px] font-bold uppercase tracking-wider text-zinc-400">
                      Most Ordered Dish
                    </span>
                    <p className="text-sm font-bold text-zinc-950 mt-1 truncate">
                      {analytics.topByQty?.name || "—"}
                    </p>
                    <p className="text-xs text-zinc-500 tabular-nums">
                      {analytics.topByQty ? `${analytics.topByQty.qty} portions · ${formatInr(analytics.topByQty.revenue)}` : ""}
                    </p>
                  </div>
                  <div className="p-3.5 rounded-2xl bg-[#FCFBFA] border border-zinc-200/80">
                    <span className="text-[10.5px] font-bold uppercase tracking-wider text-zinc-400">
                      Slowest Moving Sold Item
                    </span>
                    <p className="text-sm font-bold text-zinc-950 mt-1 truncate">
                      {analytics.slowestDish?.name || "Need more sales data"}
                    </p>
                    <p className="text-xs text-zinc-500 tabular-nums">
                      {analytics.slowestDish ? `${analytics.slowestDish.qty} sold · ${formatInr(analytics.slowestDish.revenue)}` : ""}
                    </p>
                  </div>
                </div>
              )}

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="inline-flex p-1 bg-zinc-100 rounded-xl w-max">
                  <button
                    type="button"
                    onClick={() => setItemsSubView("TABLE")}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                      itemsSubView === "TABLE" ? "bg-white text-zinc-950 shadow-2xs" : "text-zinc-500"
                    }`}
                  >
                    Sales Breakdown
                  </button>
                  <button
                    type="button"
                    onClick={() => setItemsSubView("MATRIX")}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                      itemsSubView === "MATRIX" ? "bg-white text-zinc-950 shadow-2xs" : "text-zinc-500"
                    }`}
                  >
                    Profit & Price Matrix
                  </button>
                </div>

                {itemsSubView === "TABLE" && (
                  <div className="relative w-full sm:w-64">
                    <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
                    <input
                      value={itemSearch}
                      onChange={(e) => setItemSearch(e.target.value)}
                      placeholder="Search dish or category..."
                      className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-zinc-200 text-xs outline-none focus:border-[#E46254]"
                    />
                  </div>
                )}
              </div>

              {itemsSubView === "MATRIX" ? (
                <MenuEngineeringGrid
                  hasCostData={analytics.matrix.hasCostData}
                  quadrants={analytics.matrix.quadrants}
                />
              ) : (
                <>
                  {analytics.categoryRows.length > 0 && (
                    <div>
                      <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-400 mb-3">
                        Category Revenue Share
                      </h4>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                        {analytics.categoryRows.map((c) => {
                          const share = Math.round((c.revenue / analytics.totalItemRevenue) * 100);
                          return (
                            <div key={c.category} className="p-3.5 rounded-xl bg-zinc-50 border border-zinc-200/70 space-y-2">
                              <div className="flex items-center justify-between text-xs">
                                <span className="font-bold text-zinc-900 truncate">{c.category}</span>
                                <span className="font-bold text-zinc-950 tabular-nums">
                                  {formatInr(c.revenue)} <span className="text-zinc-400 font-normal">({share}%)</span>
                                </span>
                              </div>
                              <div className="h-1.5 w-full rounded-full bg-zinc-200/70 overflow-hidden">
                                <div className="h-full bg-[#E46254] rounded-full" style={{ width: `${share}%` }} />
                              </div>
                              <p className="text-[11px] text-zinc-500">{c.qty} items sold</p>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5 mb-3">
                      <Flame size={13} className="text-[#E46254]" />
                      <span>Item-Wise Sales ({filteredItems.length} dishes)</span>
                    </h4>

                    {filteredItems.length === 0 ? (
                      <p className="py-8 text-center text-sm text-zinc-500">No item sales match this period.</p>
                    ) : (
                      <div className="overflow-x-auto max-h-[440px] overflow-y-auto">
                        <table className="w-full text-left text-[12.5px]">
                          <thead>
                            <tr className="border-b border-zinc-100 text-[11px] uppercase tracking-wider text-zinc-400">
                              <th className="py-2 pr-4 font-bold">Dish Name</th>
                              <th className="py-2 px-3 font-bold">Category</th>
                              <th className="py-2 px-3 font-bold text-right">Qty</th>
                              <th className="py-2 px-3 font-bold text-right">Avg Price</th>
                              <th className="py-2 px-3 font-bold text-right">Est. Profit</th>
                              <th className="py-2 px-3 font-bold text-right">Share</th>
                              <th className="py-2 pl-3 font-bold text-right">Revenue</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-zinc-100">
                            {filteredItems.map((it) => {
                              const share = Math.round((it.revenue / analytics.totalItemRevenue) * 100);
                              const unitCost = itemCostMap[it.name.toLowerCase()];
                              const estProfit = unitCost ? it.revenue - unitCost * it.qty : null;
                              return (
                                <tr key={it.name} className="hover:bg-zinc-50/70">
                                  <td className="py-2.5 pr-4 font-semibold text-zinc-900">{it.name}</td>
                                  <td className="py-2.5 px-3 text-zinc-500">{it.category}</td>
                                  <td className="py-2.5 px-3 text-right tabular-nums text-zinc-800 font-semibold">{it.qty}</td>
                                  <td className="py-2.5 px-3 text-right tabular-nums text-zinc-500">
                                    {it.qty > 0 ? formatInr(it.revenue / it.qty) : "—"}
                                  </td>
                                  <td className="py-2.5 px-3 text-right tabular-nums text-emerald-700 font-semibold">
                                    {estProfit !== null ? formatInr(estProfit) : "—"}
                                  </td>
                                  <td className="py-2.5 px-3 text-right tabular-nums text-zinc-500">{share}%</td>
                                  <td className="py-2.5 pl-3 text-right tabular-nums font-bold text-zinc-950">
                                    {formatInr(it.revenue)}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {/* TAB 3: STRUCTURED INVOICE REGISTER */}
          {activeTab === "BILLS" && (
            <div className="space-y-4">
              {analytics.unpaidOrders.length > 0 && (
                <div className="p-3 rounded-2xl bg-amber-50/80 border border-amber-200/80 flex items-center justify-between text-xs text-amber-900">
                  <span>
                    <strong>{analytics.unpaidOrders.length} active unpaid order(s)</strong> currently open on the floor totaling{" "}
                    <strong>{formatInr(analytics.unpaidTotal)}</strong> (not counted in settled revenue yet).
                  </span>
                </div>
              )}

              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="relative flex-1 max-w-sm">
                  <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
                  <input
                    value={billSearch}
                    onChange={(e) => setBillSearch(e.target.value)}
                    placeholder="Search invoice #, table, guest, phone, GSTIN..."
                    className="w-full pl-8 pr-3 py-2 rounded-xl border border-zinc-200 text-xs outline-none focus:border-[#E46254]"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-1.5 bg-zinc-100 p-1 rounded-xl w-max">
                  {(
                    [
                      ["ALL", "All"],
                      ["UPI", "UPI"],
                      ["CASH", "Cash"],
                      ["CARD", "Card"],
                      ["FLAGGED", `Flagged (${analytics.flaggedBillCount})`],
                      ["DISCOUNTED", `Discounted (${analytics.theftSummary.discountedBillsCount})`],
                      ["B2B", `B2B GST (${analytics.b2bBillCount})`],
                    ] as const
                  ).map(([code, label]) => (
                    <button
                      key={code}
                      type="button"
                      onClick={() => setBillFilter(code)}
                      className={`px-3 py-1 rounded-lg text-[11.5px] font-semibold cursor-pointer ${
                        billFilter === code
                          ? code === "FLAGGED"
                            ? "bg-rose-600 text-white shadow-2xs"
                            : "bg-white text-zinc-950 shadow-2xs"
                          : code === "FLAGGED" && analytics.flaggedBillCount > 0
                          ? "text-rose-700"
                          : "text-zinc-500"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {filteredBills.length === 0 ? (
                <div className="p-10 text-center text-sm text-zinc-500">No paid invoices match this filter.</div>
              ) : (
                <div className="overflow-x-auto max-h-[500px] overflow-y-auto">
                  <table className="w-full text-left text-[12.5px]">
                    <thead>
                      <tr className="border-b border-zinc-100 text-[11px] uppercase tracking-wider text-zinc-400">
                        <th className="py-2.5 pr-3 font-bold">Invoice</th>
                        <th className="py-2.5 px-3 font-bold">Date & Time</th>
                        <th className="py-2.5 px-3 font-bold">Table / Mode</th>
                        <th className="py-2.5 px-3 font-bold">Customer</th>
                        <th className="py-2.5 px-3 font-bold">Items Ordered</th>
                        <th className="py-2.5 px-3 font-bold">Pay</th>
                        <th className="py-2.5 px-3 font-bold">Status</th>
                        <th className="py-2.5 pl-3 font-bold text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100">
                      {filteredBills.map((ord) => {
                        const tender = classifyTender(ord.payment_method);
                        const intel = analytics.billIntel[ord.id];
                        const lines = parseOrderLineItems(ord, menuCategoryMap);
                        const preview =
                          lines.length === 0
                            ? "—"
                            : lines
                                .slice(0, 2)
                                .map((l) => `${l.qty}× ${l.name}`)
                                .join(", ") + (lines.length > 2 ? ` +${lines.length - 2} more` : "");
                        return (
                          <tr
                            key={ord.id}
                            onClick={() => setSelectedBill(ord)}
                            className={`cursor-pointer transition-colors ${
                              intel?.isFlagged ? "bg-rose-50/40 hover:bg-rose-50/80" : "hover:bg-zinc-50"
                            }`}
                          >
                            <td className="py-3 pr-3 whitespace-nowrap">
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono font-bold text-zinc-900">
                                  #{String(ord.id).slice(0, 8).toUpperCase()}
                                </span>
                                {intel?.b2b.gstin && (
                                  <span className="px-1.5 py-0.5 rounded bg-zinc-900 text-white text-[9.5px] font-bold inline-flex items-center gap-0.5">
                                    <Building2 size={9} />
                                    B2B
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-3 px-3 whitespace-nowrap text-zinc-500">
                              {new Date(ord.created_at).toLocaleString("en-IN", {
                                day: "numeric",
                                month: "short",
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </td>
                            <td className="py-3 px-3 whitespace-nowrap">
                              <p className="font-medium text-zinc-800">
                                {isTakeawayOrder(ord) ? "Takeaway" : "Dine-In"} · {ord.table_no || "Counter"}
                              </p>
                              {(intel?.settledBy || intel?.serverName) && (
                                <p className="text-[10.5px] text-[#C85346] font-semibold">
                                  Captain: {intel.settledBy || intel.serverName}
                                </p>
                              )}
                            </td>
                            <td className="py-3 px-3 whitespace-nowrap">
                              <p className="font-medium text-zinc-900">{ord.customer_name || "Walk-in"}</p>
                              {ord.customer_phone && (
                                <p className="text-[11px] text-zinc-400 font-mono">{ord.customer_phone}</p>
                              )}
                            </td>
                            <td className="py-3 px-3 max-w-[220px] truncate text-zinc-600">{preview}</td>
                            <td className="py-3 px-3 whitespace-nowrap">
                              <span className="px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-zinc-100 text-zinc-700">
                                {tender}
                              </span>
                            </td>
                            <td className="py-3 px-3 whitespace-nowrap">
                              <div className="flex flex-wrap items-center gap-1">
                                {intel?.isFlagged ? (
                                  <span className="px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-rose-100 text-rose-700">
                                    {intel.flags[0]?.label}
                                  </span>
                                ) : (
                                  <span className="text-[11px] text-emerald-700 font-semibold">Clean</span>
                                )}
                                {intel && intel.discountAmount > 0 && (
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">
                                    -₹{Math.round(intel.discountAmount)}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-3 pl-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-2">
                                <span className="font-bold text-zinc-950 tabular-nums">{formatInr(ord.total)}</span>
                                <a
                                  href={`/bill/${ord.id}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={(e) => e.stopPropagation()}
                                  title="Open Digital Invoice"
                                  className="p-1 rounded-lg text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100"
                                >
                                  <ExternalLink size={12} />
                                </a>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* TAB 4: GST & CA FILING PACK */}
          {activeTab === "GST" && (
            <div className="space-y-5">
              <div className="p-4 rounded-2xl bg-[#FCFBFA] border border-zinc-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1 text-xs text-zinc-600">
                  <p className="font-bold text-zinc-950 text-sm">Configured Compliance Profile</p>
                  <p>
                    GSTIN:{" "}
                    <span className="font-mono font-semibold text-zinc-900">
                      {restConfig.taxSettings.gstin || "Not configured"}
                    </span>{" "}
                    · FSSAI:{" "}
                    <span className="font-mono font-semibold text-zinc-900">
                      {restConfig.taxSettings.fssai || "Not configured"}
                    </span>
                  </p>
                  <p>
                    Mode: <span className="font-semibold text-zinc-800">{restConfig.taxSettings.gstType}</span> · Pricing:{" "}
                    <span className="font-semibold text-zinc-800">{restConfig.taxSettings.pricingType}</span>
                  </p>
                </div>
                <Link
                  href="/admin/settings"
                  className="px-3.5 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-800 w-max"
                >
                  Update GST / Tax Settings
                </Link>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                <div className="p-4 rounded-xl bg-zinc-50 border border-zinc-200/70">
                  <span className="text-[10.5px] font-bold uppercase text-zinc-400">Taxable Value</span>
                  <p className="text-xl font-bold text-zinc-950 mt-1 tabular-nums">{formatInr(analytics.taxableTotal)}</p>
                </div>
                <div className="p-4 rounded-xl bg-zinc-50 border border-zinc-200/70">
                  <span className="text-[10.5px] font-bold uppercase text-zinc-400">CGST Est.</span>
                  <p className="text-xl font-bold text-zinc-950 mt-1 tabular-nums">{formatInr(analytics.cgstTotal)}</p>
                </div>
                <div className="p-4 rounded-xl bg-zinc-50 border border-zinc-200/70">
                  <span className="text-[10.5px] font-bold uppercase text-zinc-400">SGST Est.</span>
                  <p className="text-xl font-bold text-zinc-950 mt-1 tabular-nums">{formatInr(analytics.sgstTotal)}</p>
                </div>
                <div className="p-4 rounded-xl bg-zinc-50 border border-zinc-200/70">
                  <span className="text-[10.5px] font-bold uppercase text-zinc-400">Service Charge</span>
                  <p className="text-xl font-bold text-zinc-950 mt-1 tabular-nums">{formatInr(analytics.serviceTotal)}</p>
                </div>
                <div className="p-4 rounded-xl bg-[#E46254]/10 border border-[#E46254]/25">
                  <span className="text-[10.5px] font-bold uppercase text-[#C85346]">Total Tax Collected</span>
                  <p className="text-xl font-bold text-zinc-950 mt-1 tabular-nums">{formatInr(analytics.totalTax)}</p>
                </div>
              </div>

              {/* CA Filing Export Actions */}
              <div className="p-4 sm:p-5 rounded-2xl border border-zinc-200/80 bg-zinc-50/70 flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="space-y-1">
                  <h4 className="text-sm font-bold text-zinc-950 flex items-center gap-2">
                    <FileSpreadsheet size={15} className="text-[#E46254]" />
                    <span>Chartered Accountant (CA) Filing Pack</span>
                  </h4>
                  <p className="text-xs text-zinc-500">
                    {analytics.caPack.b2cRows.length} B2C summary days · {analytics.caPack.b2bRows.length} B2B GSTIN invoices ·{" "}
                    {analytics.caPack.gstr1Summary.hsnB2bRows.length + analytics.caPack.gstr1Summary.hsnB2cRows.length} HSN/SAC lines ·{" "}
                    {analytics.cancelledOrders.length} cancelled bills
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      downloadCsv(
                        `GSTR1-B2C-${rangeSlug}.csv`,
                        ["Date", "Invoices", "Taxable", "CGST", "SGST", "Service Charge", "Gross Total"],
                        analytics.caPack.b2cRows.map((r) => [
                          r.date,
                          r.bills,
                          r.taxable.toFixed(2),
                          r.cgst.toFixed(2),
                          r.sgst.toFixed(2),
                          r.service.toFixed(2),
                          r.gross.toFixed(2),
                        ])
                      )
                    }
                    className="px-3 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-800 cursor-pointer"
                  >
                    B2C GSTR-1 CSV
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadCsv(
                        `GSTR1-B2B-GSTIN-${rangeSlug}.csv`,
                        ["Date", "Invoice Ref", "Customer GSTIN", "Company", "Taxable", "CGST", "SGST", "Gross Total"],
                        analytics.caPack.b2bRows.map((r) => [
                          r.date,
                          r.invoiceRef,
                          r.gstin,
                          r.company,
                          r.taxable.toFixed(2),
                          r.cgst.toFixed(2),
                          r.sgst.toFixed(2),
                          r.gross.toFixed(2),
                        ])
                      )
                    }
                    className="px-3 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-800 cursor-pointer"
                  >
                    B2B GSTIN CSV ({analytics.caPack.b2bRows.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const allHsn = [
                        ...analytics.caPack.gstr1Summary.hsnB2bRows,
                        ...analytics.caPack.gstr1Summary.hsnB2cRows,
                      ];
                      downloadCsv(
                        `GSTR1-Table12-HSN-B2B-B2C-${rangeSlug}.csv`,
                        ["Segment", "HSN/SAC", "Description", "UQC", "Total Qty", "Rate %", "Taxable Value", "IGST", "CGST", "SGST", "Cess", "Total Value"],
                        allHsn.map((h) => [
                          h.segment,
                          h.hsnCode,
                          h.description,
                          h.uqc,
                          h.totalQty,
                          h.rate,
                          h.taxableValue.toFixed(2),
                          h.igst.toFixed(2),
                          h.cgst.toFixed(2),
                          h.sgst.toFixed(2),
                          h.cess.toFixed(2),
                          h.totalValue.toFixed(2),
                        ])
                      );
                    }}
                    className="px-3 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-800 cursor-pointer"
                  >
                    Table 12 HSN CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const jsonPayload = buildGstr1PortalJson(analytics.caPack.gstr1Summary);
                      const blob = new Blob([JSON.stringify(jsonPayload, null, 2)], { type: "application/json;charset=utf-8" });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement("a");
                      a.href = url;
                      a.download = `GSTR1-GSTN-${rangeSlug}.json`;
                      a.click();
                      URL.revokeObjectURL(url);
                    }}
                    className="px-3 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-800 cursor-pointer"
                  >
                    GSTR-1 JSON
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const records: AccountingInvoiceRecord[] = buildAccountingRecordsFromOrders(
                        analytics.paidOrders,
                        restConfig,
                        menuMetaMap,
                        creditNotes
                      );
                      const xml = buildTallyPrimeXml({ companyName: restaurant?.name || "TableTapy Outlet", records });
                      const blob = new Blob([xml], { type: "application/xml;charset=utf-8" });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement("a");
                      a.href = url;
                      a.download = `TallyPrime-${rangeSlug}.xml`;
                      a.click();
                      URL.revokeObjectURL(url);
                    }}
                    className="px-3 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-800 cursor-pointer"
                  >
                    TallyPrime XML
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const records: AccountingInvoiceRecord[] = buildAccountingRecordsFromOrders(
                        analytics.paidOrders,
                        restConfig,
                        menuMetaMap,
                        creditNotes
                      );
                      const csv = buildZohoBooksCsv(records);
                      const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement("a");
                      a.href = url;
                      a.download = `ZohoBooks-${rangeSlug}.csv`;
                      a.click();
                      URL.revokeObjectURL(url);
                    }}
                    className="px-3 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-800 cursor-pointer"
                  >
                    Zoho Books CSV
                  </button>
                  <a
                    href={`https://wa.me/?text=${encodeURIComponent(
                      buildOwnerEodDigestText({
                        restaurantName: restaurant?.name || "Outlet",
                        dateLabel: dateRange.label,
                        grossSales: analytics.totalPaid,
                        creditNotesTotal: creditNotes.reduce((s, c) => s + Number(c.refund_total || 0), 0),
                        netSales: Math.max(0, analytics.totalPaid - creditNotes.reduce((s, c) => s + Number(c.refund_total || 0), 0)),
                        ordersCount: analytics.paidOrders.length,
                        upiTotal: analytics.upi,
                        cashTotal: analytics.cash,
                        cardTotal: analytics.card,
                        totalGst: analytics.totalTax,
                        voidCount: analytics.cancelledOrders.length,
                      })
                    )}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <MessageCircle size={13} />
                    <span>WhatsApp CA / EOD</span>
                  </a>
                </div>
              </div>

              {/* On-Screen Daily Tax Register */}
              {analytics.caPack.b2cRows.length > 0 && (
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-400 mb-3">
                    B2C Daily Tax Register
                  </h4>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-[12.5px]">
                      <thead>
                        <tr className="border-b border-zinc-100 text-[11px] uppercase tracking-wider text-zinc-400">
                          <th className="py-2 pr-4 font-bold">Date</th>
                          <th className="py-2 px-3 font-bold text-right">Invoices</th>
                          <th className="py-2 px-3 font-bold text-right">Taxable Value</th>
                          <th className="py-2 px-3 font-bold text-right">CGST</th>
                          <th className="py-2 px-3 font-bold text-right">SGST</th>
                          <th className="py-2 px-3 font-bold text-right">Service Chg</th>
                          <th className="py-2 pl-3 font-bold text-right">Gross Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100">
                        {analytics.caPack.b2cRows.map((r) => (
                          <tr key={r.date} className="hover:bg-zinc-50/70">
                            <td className="py-2.5 pr-4 font-semibold text-zinc-900">{r.date}</td>
                            <td className="py-2.5 px-3 text-right tabular-nums text-zinc-700">{r.bills}</td>
                            <td className="py-2.5 px-3 text-right tabular-nums text-zinc-700">{formatInr(r.taxable)}</td>
                            <td className="py-2.5 px-3 text-right tabular-nums text-zinc-600">₹{r.cgst.toFixed(2)}</td>
                            <td className="py-2.5 px-3 text-right tabular-nums text-zinc-600">₹{r.sgst.toFixed(2)}</td>
                            <td className="py-2.5 px-3 text-right tabular-nums text-zinc-600">{formatInr(r.service)}</td>
                            <td className="py-2.5 pl-3 text-right tabular-nums font-bold text-zinc-950">{formatInr(r.gross)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* On-Screen B2B GSTIN Register */}
              {analytics.caPack.b2bRows.length > 0 && (
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-400 mb-3">
                    B2B Corporate GSTIN Invoices ({analytics.caPack.b2bRows.length})
                  </h4>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-[12.5px]">
                      <thead>
                        <tr className="border-b border-zinc-100 text-[11px] uppercase tracking-wider text-zinc-400">
                          <th className="py-2 pr-4 font-bold">Date</th>
                          <th className="py-2 px-3 font-bold">Invoice #</th>
                          <th className="py-2 px-3 font-bold">Buyer GSTIN</th>
                          <th className="py-2 px-3 font-bold">Company</th>
                          <th className="py-2 px-3 font-bold text-right">Tax</th>
                          <th className="py-2 pl-3 font-bold text-right">Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100">
                        {analytics.caPack.b2bRows.map((b) => (
                          <tr key={b.invoiceRef} className="hover:bg-zinc-50/70">
                            <td className="py-2.5 pr-4 text-zinc-600">{b.date}</td>
                            <td className="py-2.5 px-3 font-mono font-bold text-zinc-900">#{b.invoiceRef}</td>
                            <td className="py-2.5 px-3 font-mono text-zinc-800">{b.gstin}</td>
                            <td className="py-2.5 px-3 font-medium text-zinc-900">{b.company}</td>
                            <td className="py-2.5 px-3 text-right tabular-nums text-zinc-600">
                              ₹{(b.cgst + b.sgst).toFixed(2)}
                            </td>
                            <td className="py-2.5 pl-3 text-right tabular-nums font-bold text-zinc-950">
                              {formatInr(b.gross)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* On-Screen Table 12 HSN / SAC B2B & B2C Register */}
              {(analytics.caPack.gstr1Summary.hsnB2bRows.length > 0 ||
                analytics.caPack.gstr1Summary.hsnB2cRows.length > 0) && (
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-400 mb-3">
                    GSTR-1 Table 12 — HSN / SAC Summary (B2B &amp; B2C Split)
                  </h4>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-[12.5px]">
                      <thead>
                        <tr className="border-b border-zinc-100 text-[11px] uppercase tracking-wider text-zinc-400">
                          <th className="py-2 pr-3 font-bold">Segment</th>
                          <th className="py-2 px-3 font-bold">HSN / SAC</th>
                          <th className="py-2 px-3 font-bold">UQC</th>
                          <th className="py-2 px-3 font-bold text-right">Qty</th>
                          <th className="py-2 px-3 font-bold text-right">Rate</th>
                          <th className="py-2 px-3 font-bold text-right">Taxable</th>
                          <th className="py-2 px-3 font-bold text-right">CGST+SGST</th>
                          <th className="py-2 pl-3 font-bold text-right">Total Value</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100">
                        {[
                          ...analytics.caPack.gstr1Summary.hsnB2bRows,
                          ...analytics.caPack.gstr1Summary.hsnB2cRows,
                        ].map((h) => (
                          <tr key={`${h.segment}-${h.hsnCode}-${h.uqc}-${h.rate}`} className="hover:bg-zinc-50/70">
                            <td className="py-2.5 pr-3">
                              <span
                                className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                  h.segment === "B2B"
                                    ? "bg-indigo-50 text-indigo-700"
                                    : "bg-zinc-100 text-zinc-700"
                                }`}
                              >
                                {h.segment}
                              </span>
                            </td>
                            <td className="py-2.5 px-3">
                              <span className="font-mono font-bold text-zinc-900">{h.hsnCode}</span>
                              <span className="block text-[10.5px] text-zinc-400 truncate max-w-[200px]">
                                {h.description}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 font-mono text-zinc-600">{h.uqc}</td>
                            <td className="py-2.5 px-3 text-right tabular-nums text-zinc-700">{h.totalQty}</td>
                            <td className="py-2.5 px-3 text-right tabular-nums text-zinc-700">{h.rate}%</td>
                            <td className="py-2.5 px-3 text-right tabular-nums text-zinc-700">
                              {formatInr(h.taxableValue)}
                            </td>
                            <td className="py-2.5 px-3 text-right tabular-nums text-zinc-600">
                              ₹{(h.cgst + h.sgst).toFixed(2)}
                            </td>
                            <td className="py-2.5 pl-3 text-right tabular-nums font-bold text-zinc-950">
                              {formatInr(h.totalValue)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 5: THEFT RADAR, CASH & AUDIT */}
          {activeTab === "AUDIT" && (
            <div>
              <RunningTablesCancelWatch summary={analytics.theftSummary} />

              <CaptainAndStaffLeakageTable summary={analytics.theftSummary} />

              <MostRemovedAndDiscountsGrid
                summary={analytics.theftSummary}
                onInspectOrderId={(orderId) => {
                  const found = allOrders.find((o) => o.id === orderId);
                  if (found) setSelectedBill(found);
                }}
              />

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <div className="space-y-3">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-400">
                    Cash Drawer Z-Report History
                  </h4>
                  {shifts.length === 0 ? (
                    <p className="p-6 rounded-2xl bg-zinc-50 border border-zinc-200/70 text-center text-xs text-zinc-500">
                      No shift closures recorded yet.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {shifts.map((sh) => (
                        <div
                          key={sh.id}
                          className="p-3.5 rounded-xl bg-zinc-50 border border-zinc-200/80 flex items-center justify-between gap-3 text-[12.5px]"
                        >
                          <div>
                            <p className="font-semibold text-zinc-900">
                              {sh.closed_by} · {new Date(sh.created_at).toLocaleString()}
                            </p>
                            <p className="text-[11px] text-zinc-500">
                              Expected {formatInr(sh.expected_cash)} · Counted {formatInr(sh.counted_cash)} · Petty Cash{" "}
                              {formatInr(sh.petty_cash_total)}
                            </p>
                          </div>
                          <span
                            className={`px-2.5 py-1 rounded-full text-[11px] font-bold shrink-0 ${
                              sh.variance === 0
                                ? "bg-emerald-50 text-emerald-700"
                                : sh.variance < 0
                                ? "bg-rose-50 text-rose-700"
                                : "bg-amber-50 text-amber-800"
                            }`}
                          >
                            {sh.variance === 0
                              ? "Matched"
                              : sh.variance < 0
                              ? `Short -₹${Math.abs(Math.round(sh.variance))}`
                              : `Excess +₹${Math.round(sh.variance)}`}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="space-y-3">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
                    <ShieldAlert size={13} className="text-rose-500" />
                    <span>Voids, Reprints, Discounts & Private Feedback</span>
                  </h4>
                  <div className="space-y-2 max-h-96 overflow-y-auto">
                    {auditLogs.map((log) => {
                      const isFeedback = String(log.eventType) === "GUEST_FEEDBACK";
                      const isCaptainSource =
                        String(log.metadata?.source || "").toUpperCase().includes("CAPTAIN") ||
                        ["CAPTAIN", "WAITER", "STEWARD"].includes(String(log.actorRole || "").toUpperCase());
                      return (
                        <div
                          key={log.id}
                          className={`p-3 rounded-xl border flex items-center justify-between text-xs ${
                            isFeedback ? "bg-amber-50/70 border-amber-200" : "bg-zinc-50 border-zinc-200/80"
                          }`}
                        >
                          <div className="min-w-0 pr-2 space-y-0.5">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <p className="font-bold text-zinc-900 truncate">
                                {isFeedback
                                  ? `Guest Private Note (${log.amount || 0}★)`
                                  : log.eventType.replace(/_/g, " ")}{" "}
                                · {log.tableNo || "Outlet"}
                              </p>
                              {!isFeedback && (
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[9.5px] font-bold ${
                                    isCaptainSource
                                      ? "bg-[#E46254]/10 text-[#C85346]"
                                      : "bg-zinc-200/80 text-zinc-700"
                                  }`}
                                >
                                  {isCaptainSource ? "Captain App" : "POS"}
                                </span>
                              )}
                            </div>
                            <p className="text-zinc-500 text-[11px] truncate">
                              {isFeedback
                                ? log.reason || "No comment"
                                : `${log.itemName ? `${log.itemName} · ` : ""}By ${log.actorName || "Staff"}${
                                    log.actorRole ? ` (${log.actorRole})` : ""
                                  }${log.reason ? ` · ${log.reason}` : ""}`}{" "}
                              · {new Date(log.created_at).toLocaleString()}
                            </p>
                          </div>
                          {!isFeedback && (
                            <span className="font-bold text-zinc-950 tabular-nums shrink-0">
                              {formatInr(Number(log.amount || 0))}
                            </span>
                          )}
                        </div>
                      );
                    })}
                    {analytics.cancelledOrders.map((ord) => (
                      <div
                        key={ord.id}
                        className="p-3 rounded-xl bg-rose-50/70 border border-rose-200 flex items-center justify-between text-xs"
                      >
                        <div className="min-w-0 pr-2">
                          <p className="font-bold text-rose-950 truncate">{ord.table_no} · Cancelled Order</p>
                          <p className="text-rose-700 text-[11px]">{new Date(ord.created_at).toLocaleString()}</p>
                        </div>
                        <span className="font-bold text-rose-700 tabular-nums shrink-0">{formatInr(ord.total)}</span>
                      </div>
                    ))}
                    {auditLogs.length === 0 && analytics.cancelledOrders.length === 0 && (
                      <p className="p-6 rounded-2xl bg-zinc-50 border border-zinc-200/70 text-center text-xs text-zinc-500">
                        Zero voids, reprints, or discounts logged in this range.
                      </p>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ── Structured Invoice Inspector Modal ───────────────────── */}
      {selectedBill && (
        <BillInspectorModal
          bill={selectedBill}
          intel={analytics.billIntel[selectedBill.id]}
          restaurantName={restaurant?.name || "TableTapy"}
          taxSettings={restConfig.taxSettings}
          supabase={supabase}
          onClose={() => setSelectedBill(null)}
          onBillUpdated={handleBillUpdated}
        />
      )}
    </div>
  );
}
