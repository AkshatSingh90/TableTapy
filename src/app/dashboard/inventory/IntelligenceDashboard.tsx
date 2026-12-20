import React, { useMemo, useState } from 'react';
import {
  TrendingDown,
  PackageOpen,
  AlertTriangle,
  Search,
  ArrowRight,
  CheckCircle2,
  Plus,
} from 'lucide-react';
import { formatStockQty, formatCleanInr, formatCleanNumber, computeMaterialEconomics } from '@/utils/inventoryFormat';

export interface IntelligenceItem {
  id: string;
  name: string;
  category: string;
  stock: number;
  threshold: number | null;
  vendorUnit: string;
  storageUnit: string;
  recipeUnit: string;
  vendorToStorage: number;
  costPerVendorUnit: number;
  priceLastMonth?: number;
  yieldPercentage: number;
  expiryDate?: string;
  usedInRecipes: {
    name: string;
    amountPerOrder: number;
    timesOrdered: number;
    ingredientCostPerOrder: number;
    dishPrice: number;
    profitImpact: string;
  }[];
  ledger: {
    id: string;
    date: string;
    type: 'POS_DEDUCTION' | 'DELIVERY' | 'WASTE' | 'MANUAL_COUNT' | string;
    amount: number;
    note?: string;
  }[];
}

interface IntelligenceDashboardProps {
  items: IntelligenceItem[];
  onSelectItem: (item: IntelligenceItem) => void;
  onAddMaterial: () => void;
  onOpenMaterialsTab: (lowStockOnly?: boolean) => void;
}

type FocusPanel = 'MARGIN' | 'REORDER' | 'RISK' | 'VARIANCE';

export default function IntelligenceDashboard({
  items,
  onSelectItem,
  onAddMaterial,
  onOpenMaterialsTab,
}: IntelligenceDashboardProps) {
  const [activePanel, setActivePanel] = useState<FocusPanel>('REORDER');

  const analytics = useMemo(() => {
    const todayMs = new Date().setHours(0, 0, 0, 0);

    const enriched = items.map((item) => {
      const conv = item.vendorToStorage > 0 ? item.vendorToStorage : 1;
      const rawUnitCost = (item.costPerVendorUnit || 0) / conv;
      const yieldPct = item.yieldPercentage > 0 ? item.yieldPercentage : 100;
      const usableUnitCost = rawUnitCost / (yieldPct / 100);
      const prepLossPct = Math.max(0, 100 - yieldPct);

      const consumed = (item.ledger || [])
        .filter((l) => l.type === 'POS_DEDUCTION' || l.type === 'CONSUMPTION' || (l.amount < 0 && l.type !== 'WASTE'))
        .reduce((s, l) => s + Math.abs(Number(l.amount) || 0), 0);

      const waste = (item.ledger || [])
        .filter((l) => l.type === 'WASTE')
        .reduce((s, l) => s + Math.abs(Number(l.amount) || 0), 0);

      const manualDelta = (item.ledger || [])
        .filter((l) => l.type === 'MANUAL_COUNT')
        .reduce((s, l) => s + (Number(l.amount) || 0), 0);

      const priceDeltaPct =
        item.priceLastMonth && item.priceLastMonth > 0
          ? ((item.costPerVendorUnit - item.priceLastMonth) / item.priceLastMonth) * 100
          : 0;

      const isLow = item.threshold != null && item.stock <= item.threshold;
      const isNearLow = item.threshold != null && item.stock <= item.threshold * 1.25;
      const isOut = item.stock <= 0;

      let expiryDaysLeft: number | null = null;
      if (item.expiryDate) {
        const parsed = new Date(item.expiryDate).setHours(0, 0, 0, 0);
        if (!isNaN(parsed)) {
          expiryDaysLeft = Math.round((parsed - todayMs) / (1000 * 60 * 60 * 24));
        }
      }

      const targetStock = item.threshold != null && item.threshold > 0 ? Math.max(item.threshold * 2, item.threshold + conv) : conv;
      const shortfallStorage = isNearLow ? Math.max(0, targetStock - item.stock) : 0;
      const suggestedVendorUnits = shortfallStorage > 0 ? Math.max(1, Math.ceil(shortfallStorage / conv)) : 0;
      const estimatedPoCost = suggestedVendorUnits * (item.costPerVendorUnit || 0);

      return {
        item,
        rawUnitCost,
        usableUnitCost,
        prepLossPct,
        consumed,
        waste,
        manualDelta,
        priceDeltaPct,
        isLow,
        isNearLow,
        isOut,
        expiryDaysLeft,
        suggestedVendorUnits,
        estimatedPoCost,
      };
    });

    const marginWatch = enriched
      .filter((e) => e.prepLossPct > 0 || e.priceDeltaPct > 0 || (e.item.usedInRecipes || []).length > 0)
      .sort((a, b) => b.prepLossPct - a.prepLossPct || b.usableUnitCost - a.usableUnitCost);

    const reorderList = enriched
      .filter((e) => e.isNearLow || e.isOut)
      .sort((a, b) => Number(a.item.stock) - Number(b.item.stock));

    const riskList = enriched
      .filter((e) => e.isOut || e.isLow || (e.expiryDaysLeft !== null && e.expiryDaysLeft <= 5))
      .sort((a, b) => (a.expiryDaysLeft ?? 999) - (b.expiryDaysLeft ?? 999));

    const varianceList = enriched
      .filter((e) => e.waste > 0 || e.manualDelta !== 0 || e.consumed > 0)
      .sort((a, b) => (b.waste + Math.abs(b.manualDelta)) - (a.waste + Math.abs(a.manualDelta)) || b.consumed - a.consumed);

    const totalReorderCost = reorderList.reduce((s, r) => s + r.estimatedPoCost, 0);

    return { marginWatch, reorderList, riskList, varianceList, totalReorderCost };
  }, [items]);

  const formatInr = (amt: number) =>
    new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(amt);

  return (
    <div className="flex flex-col h-full w-full max-w-5xl mx-auto mt-6 pb-12 font-sans">
      <div className="mb-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold text-gray-900 tracking-tight">Tabletapy Inventory Intelligence</h1>
          <p className="text-[13px] text-gray-500 mt-1">
            Live reorder calculations, prep-loss cost watch, expiring stock alerts, and consumption variances.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onOpenMaterialsTab(false)}
            className="px-3.5 py-2 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-[12px] font-semibold text-gray-700 transition-colors cursor-pointer"
          >
            All Materials ({items.length})
          </button>
          <button
            type="button"
            onClick={onAddMaterial}
            className="px-3.5 py-2 rounded-xl bg-[#E46254] hover:bg-[#D35546] text-white text-[12px] font-semibold flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs"
          >
            <Plus size={14} /> Add Material
          </button>
        </div>
      </div>

      {/* 4 Live Selector Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <button
          type="button"
          onClick={() => setActivePanel('MARGIN')}
          className={`text-left p-5 rounded-2xl bg-white border transition-all cursor-pointer group flex flex-col gap-1.5 ${
            activePanel === 'MARGIN'
              ? 'border-[#E46254] ring-2 ring-[#E46254]/15 shadow-sm'
              : 'border-gray-100 shadow-[0_2px_12px_rgba(0,0,0,0.03)] hover:shadow-[0_4px_24px_rgba(0,0,0,0.06)]'
          }`}
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <TrendingDown size={22} className="text-[#E46254] transition-transform group-hover:-translate-y-0.5" />
              <h2 className="text-[15px] font-semibold text-gray-900 tracking-tight">Yield &amp; Cost Impact</h2>
            </div>
            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-700">
              {analytics.marginWatch.length} tracked
            </span>
          </div>
          <p className="text-[13px] text-gray-500 font-medium pl-[34px]">
            Prep-loss inflation &amp; recipe ingredient cost watch
          </p>
        </button>

        <button
          type="button"
          onClick={() => setActivePanel('REORDER')}
          className={`text-left p-5 rounded-2xl bg-white border transition-all cursor-pointer group flex flex-col gap-1.5 ${
            activePanel === 'REORDER'
              ? 'border-[#E46254] ring-2 ring-[#E46254]/15 shadow-sm'
              : 'border-gray-100 shadow-[0_2px_12px_rgba(0,0,0,0.03)] hover:shadow-[0_4px_24px_rgba(0,0,0,0.06)]'
          }`}
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <PackageOpen size={22} className="text-[#E46254] transition-transform group-hover:-translate-y-0.5" />
              <h2 className="text-[15px] font-semibold text-gray-900 tracking-tight">Order Recommendations</h2>
            </div>
            <span
              className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                analytics.reorderList.length > 0 ? 'bg-amber-100 text-amber-800' : 'bg-emerald-50 text-emerald-700'
              }`}
            >
              {analytics.reorderList.length > 0
                ? `${analytics.reorderList.length} to order · ${formatInr(analytics.totalReorderCost)}`
                : 'Stocked'}
            </span>
          </div>
          <p className="text-[13px] text-gray-500 font-medium pl-[34px]">
            Suggested vendor purchase quantities below reorder limits
          </p>
        </button>

        <button
          type="button"
          onClick={() => setActivePanel('RISK')}
          className={`text-left p-5 rounded-2xl bg-white border transition-all cursor-pointer group flex flex-col gap-1.5 ${
            activePanel === 'RISK'
              ? 'border-[#E46254] ring-2 ring-[#E46254]/15 shadow-sm'
              : 'border-gray-100 shadow-[0_2px_12px_rgba(0,0,0,0.03)] hover:shadow-[0_4px_24px_rgba(0,0,0,0.06)]'
          }`}
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <AlertTriangle size={22} className="text-[#E46254] transition-transform group-hover:-translate-y-0.5" />
              <h2 className="text-[15px] font-semibold text-gray-900 tracking-tight">Stock at Risk</h2>
            </div>
            <span
              className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                analytics.riskList.length > 0 ? 'bg-rose-100 text-rose-700' : 'bg-emerald-50 text-emerald-700'
              }`}
            >
              {analytics.riskList.length} alerts
            </span>
          </div>
          <p className="text-[13px] text-gray-500 font-medium pl-[34px]">
            Zero-stock, low-threshold, and soon-expiring ingredients
          </p>
        </button>

        <button
          type="button"
          onClick={() => setActivePanel('VARIANCE')}
          className={`text-left p-5 rounded-2xl bg-white border transition-all cursor-pointer group flex flex-col gap-1.5 ${
            activePanel === 'VARIANCE'
              ? 'border-[#E46254] ring-2 ring-[#E46254]/15 shadow-sm'
              : 'border-gray-100 shadow-[0_2px_12px_rgba(0,0,0,0.03)] hover:shadow-[0_4px_24px_rgba(0,0,0,0.06)]'
          }`}
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <Search size={22} className="text-[#E46254] transition-transform group-hover:-translate-y-0.5" />
              <h2 className="text-[15px] font-semibold text-gray-900 tracking-tight">Variances &amp; Burn</h2>
            </div>
            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-700">
              {analytics.varianceList.length} logged
            </span>
          </div>
          <p className="text-[13px] text-gray-500 font-medium pl-[34px]">
            Logged waste, physical count discrepancies, and POS consumption
          </p>
        </button>
      </div>

      {/* Live Drill-Down Table */}
      <div className="mt-6 rounded-2xl bg-white border border-gray-200/80 shadow-xs overflow-hidden">
        {items.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <p className="text-sm font-semibold text-gray-800">No raw materials added yet</p>
            <p className="text-xs text-gray-500 max-w-md mx-auto">
              Add your kitchen ingredients with purchase unit, prep loss %, and threshold to activate live stock intelligence and auto-deduction.
            </p>
            <button
              type="button"
              onClick={onAddMaterial}
              className="px-4 py-2 rounded-xl bg-[#E46254] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus size={14} /> Add First Material
            </button>
          </div>
        ) : (
          (() => {
            const rows =
              activePanel === 'REORDER'
                ? analytics.reorderList
                : activePanel === 'RISK'
                  ? analytics.riskList
                  : activePanel === 'MARGIN'
                    ? analytics.marginWatch
                    : analytics.varianceList;

            if (rows.length === 0) {
              return (
                <div className="p-8 text-center flex flex-col items-center gap-2 text-gray-500">
                  <CheckCircle2 size={20} className="text-emerald-600" />
                  <p className="text-xs font-semibold text-gray-800">Everything looks healthy in this view</p>
                  <p className="text-[11px] text-gray-400">No alerts or discrepancies detected right now.</p>
                </div>
              );
            }

            return (
              <div className="divide-y divide-gray-100">
                <div className="px-5 py-3 bg-gray-50/70 flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-gray-500">
                  <span>
                    {activePanel === 'REORDER' && 'Suggested Purchase Orders'}
                    {activePanel === 'RISK' && 'Critical Stock & Expiry Watch'}
                    {activePanel === 'MARGIN' && 'True Usable Cost & Prep Loss Ranking'}
                    {activePanel === 'VARIANCE' && 'Consumption, Waste & Count Variances'}
                  </span>
                  <span>Click row for Master Profile</span>
                </div>
                {rows.slice(0, 12).map((row) => (
                  <button
                    key={row.item.id}
                    type="button"
                    onClick={() => onSelectItem(row.item)}
                    className="w-full px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-[#FAF8F7] transition-colors text-left cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-[13px] font-semibold text-gray-900 truncate">{row.item.name}</span>
                        <span className="px-2 py-0.5 rounded bg-gray-100 text-[10.5px] font-medium text-gray-600">
                          {row.item.category}
                        </span>
                      </div>
                      <p className="text-[11.5px] text-gray-500 mt-0.5">
                        {activePanel === 'REORDER' && (
                          <>
                            Live: <span className="font-semibold text-gray-800">{formatStockQty(row.item.stock, row.item.storageUnit)}</span>
                            {row.item.threshold != null ? ` · Threshold: ${formatStockQty(row.item.threshold, row.item.storageUnit)}` : ''}
                          </>
                        )}
                        {activePanel === 'RISK' && (
                          <>
                            {row.isOut ? 'Out of stock (0 remaining)' : `${formatStockQty(row.item.stock, row.item.storageUnit)} remaining`}
                            {row.expiryDaysLeft !== null ? ` · Expiry in ${row.expiryDaysLeft}d` : ''}
                          </>
                        )}
                        {activePanel === 'MARGIN' && (
                          <>
                            Raw: {formatCleanInr(row.rawUnitCost, true)}/{row.item.storageUnit} → Plate Cost: {formatCleanInr(row.usableUnitCost, true)}/{row.item.storageUnit} ({formatCleanNumber(row.prepLossPct, 1)}% trim loss)
                          </>
                        )}
                        {activePanel === 'VARIANCE' && (
                          <>
                            POS Consumed: {formatStockQty(row.consumed, row.item.storageUnit)} · Waste: {formatStockQty(row.waste, row.item.storageUnit)}
                            {row.manualDelta !== 0 ? ` · Count adj: ${formatStockQty(row.manualDelta, row.item.storageUnit, { signed: true })}` : ''}
                          </>
                        )}
                      </p>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      {activePanel === 'REORDER' && row.suggestedVendorUnits > 0 && (
                        <div className="text-right">
                          <span className="text-[12px] font-bold text-[#E46254] block">
                            Order {row.suggestedVendorUnits} {row.item.vendorUnit}
                          </span>
                          <span className="text-[11px] font-medium text-gray-500">{formatInr(row.estimatedPoCost)}</span>
                        </div>
                      )}
                      {activePanel === 'RISK' && (
                        <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${row.isOut ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-800'}`}>
                          {row.isOut ? 'Out of Stock' : 'At Risk'}
                        </span>
                      )}
                      {activePanel === 'MARGIN' && (
                        <span className="text-[12px] font-bold text-gray-900 tabular-nums">
                          {(row.item.usedInRecipes || []).length} dishes
                        </span>
                      )}
                      {activePanel === 'VARIANCE' && (
                        <span className="text-[12px] font-bold text-gray-900 tabular-nums">
                          {formatStockQty(row.item.stock, row.item.storageUnit)} left
                        </span>
                      )}
                      <ArrowRight size={14} className="text-gray-400" />
                    </div>
                  </button>
                ))}
              </div>
            );
          })()
        )}
      </div>
    </div>
  );
}
