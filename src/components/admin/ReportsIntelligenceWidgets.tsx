"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowUpRight,
  BarChart2,
  Check,
  Clock,
  Copy,
  Flame,
  MessageCircle,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { formatInr } from "@/utils/adminConfig";
import {
  DaypartSummary,
  formatHourLabel,
  GuestAndOrderQualityStats,
  HourlyHeatmapData,
  MatrixDish,
  MatrixQuadrant,
  MorningBrief,
  StaffTrustRow,
} from "@/utils/ownerIntelligence";

export function OwnerPulseBanner({
  brief,
  onJumpToFlagged,
}: {
  brief: MorningBrief;
  onJumpToFlagged: () => void;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(brief.whatsappDigest);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {}
  };

  const whatsappHref = `https://wa.me/?text=${encodeURIComponent(brief.whatsappDigest)}`;

  return (
    <div className="bg-white border border-zinc-200/80 rounded-2xl p-4 sm:px-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3.5 shadow-2xs">
      <div className="flex items-start sm:items-center gap-3 min-w-0">
        <div
          className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
            brief.deltaPct === null
              ? "bg-[#E46254]/10 text-[#C85346]"
              : brief.deltaPct >= 0
              ? "bg-emerald-50 text-emerald-700"
              : "bg-amber-50 text-amber-700"
          }`}
        >
          {brief.deltaPct !== null && brief.deltaPct < 0 ? <TrendingDown size={18} /> : <TrendingUp size={18} />}
        </div>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[10.5px] font-bold uppercase tracking-wider text-zinc-400">Daily Summary</span>
            {brief.deltaPct !== null && (
              <span
                className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold ${
                  brief.deltaPct >= 0 ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-800"
                }`}
              >
                {brief.deltaPct >= 0 ? "+" : ""}
                {brief.deltaPct}% vs {brief.weekdayName} avg ({formatInr(brief.baselineAvg)})
              </span>
            )}
          </div>
          <p className="text-[13.5px] font-semibold text-zinc-900 mt-0.5 leading-snug">{brief.headline}</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 shrink-0">
        {brief.flaggedCount > 0 && (
          <button
            type="button"
            onClick={onJumpToFlagged}
            className="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <AlertTriangle size={13} />
            <span>Check {brief.flaggedCount} Flagged</span>
          </button>
        )}
        <button
          type="button"
          onClick={handleCopy}
          className="px-3 py-1.5 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
        >
          {copied ? <Check size={13} className="text-emerald-600" /> : <Copy size={13} />}
          <span>{copied ? "Copied" : "Copy Brief"}</span>
        </button>
        <a
          href={whatsappHref}
          target="_blank"
          rel="noopener noreferrer"
          className="px-3 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold flex items-center gap-1.5"
        >
          <MessageCircle size={13} />
          <span>Send on WhatsApp</span>
        </a>
      </div>
    </div>
  );
}

export function SplitInsightsStrip({
  totalPaid,
  upi,
  cash,
  card,
  dineInSales,
  takeawaySales,
  guestStats,
}: {
  totalPaid: number;
  upi: number;
  cash: number;
  card: number;
  dineInSales: number;
  takeawaySales: number;
  guestStats: GuestAndOrderQualityStats;
}) {
  const denom = Math.max(1, totalPaid);
  const upiPct = totalPaid > 0 ? Math.round((upi / denom) * 100) : 0;
  const cashPct = totalPaid > 0 ? Math.round((cash / denom) * 100) : 0;
  const cardPct = totalPaid > 0 ? Math.max(0, 100 - upiPct - cashPct) : 0;

  const chDenom = Math.max(1, dineInSales + takeawaySales);
  const dinePct = dineInSales + takeawaySales > 0 ? Math.round((dineInSales / chDenom) * 100) : 0;
  const taPct = dineInSales + takeawaySales > 0 ? 100 - dinePct : 0;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-3.5">
      {/* Payment Breakdown Bar */}
      <div className="bg-white border border-zinc-200/80 rounded-2xl p-4 space-y-2.5">
        <div className="flex items-center justify-between text-xs">
          <span className="font-bold text-zinc-900">Payment Mode Mix</span>
          <span className="text-zinc-400">UPI · Cash · Card</span>
        </div>
        <div className="h-2.5 w-full rounded-full bg-zinc-100 overflow-hidden flex">
          {upiPct > 0 && <div className="bg-[#E46254] h-full" style={{ width: `${upiPct}%` }} title={`UPI ${upiPct}%`} />}
          {cashPct > 0 && <div className="bg-emerald-500 h-full" style={{ width: `${cashPct}%` }} title={`Cash ${cashPct}%`} />}
          {cardPct > 0 && <div className="bg-zinc-800 h-full" style={{ width: `${cardPct}%` }} title={`Card ${cardPct}%`} />}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
          <span className="inline-flex items-center gap-1.5 text-zinc-700 font-medium">
            <span className="w-2 h-2 rounded-full bg-[#E46254]" />
            UPI <strong>{upiPct}%</strong> ({formatInr(upi)})
          </span>
          <span className="inline-flex items-center gap-1.5 text-zinc-700 font-medium">
            <span className="w-2 h-2 rounded-full bg-emerald-500" />
            Cash <strong>{cashPct}%</strong> ({formatInr(cash)})
          </span>
          <span className="inline-flex items-center gap-1.5 text-zinc-700 font-medium">
            <span className="w-2 h-2 rounded-full bg-zinc-800" />
            Card <strong>{cardPct}%</strong>
          </span>
        </div>
      </div>

      {/* Dine-In vs Takeaway Split */}
      <div className="bg-white border border-zinc-200/80 rounded-2xl p-4 space-y-2.5">
        <div className="flex items-center justify-between text-xs">
          <span className="font-bold text-zinc-900">Dine-In vs Takeaway</span>
          <span className="text-zinc-400">Order Channel</span>
        </div>
        <div className="h-2.5 w-full rounded-full bg-zinc-100 overflow-hidden flex">
          {dinePct > 0 && <div className="bg-zinc-900 h-full" style={{ width: `${dinePct}%` }} />}
          {taPct > 0 && <div className="bg-[#E46254]/70 h-full" style={{ width: `${taPct}%` }} />}
        </div>
        <div className="flex items-center justify-between gap-2 text-[11.5px]">
          <span className="text-zinc-700 font-medium">
            Dine-In <strong>{dinePct}%</strong> ({formatInr(dineInSales)})
          </span>
          <span className="text-zinc-700 font-medium">
            Takeaway <strong>{taPct}%</strong> ({formatInr(takeawaySales)})
          </span>
        </div>
      </div>

      {/* Order & Customer Quality */}
      <div className="bg-white border border-zinc-200/80 rounded-2xl p-4 flex items-center justify-between gap-2">
        <div>
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-zinc-400">Items / Bill</span>
          <p className="text-lg font-bold text-zinc-950 tabular-nums mt-0.5">{guestStats.avgItemsPerBill}</p>
          <span className="text-[11px] text-zinc-500">{guestStats.totalItemsSold} dishes total</span>
        </div>
        <div className="h-9 w-px bg-zinc-100" />
        <div>
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-zinc-400">Phone Capture</span>
          <p className="text-lg font-bold text-zinc-950 tabular-nums mt-0.5">{guestStats.phoneCapturePct}%</p>
          <span className="text-[11px] text-zinc-500">{guestStats.uniqueGuestsCount} unique guests</span>
        </div>
        <div className="h-9 w-px bg-zinc-100" />
        <div>
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-zinc-400">Repeat Share</span>
          <p className="text-lg font-bold text-[#C85346] tabular-nums mt-0.5">{guestStats.repeatRevenuePct}%</p>
          <span className="text-[11px] text-zinc-500">{guestStats.repeatBillsCount} repeat bills</span>
        </div>
      </div>
    </div>
  );
}

export function DailySalesVisualAndDayparts({
  dayRows,
  dayparts,
}: {
  dayRows: Array<{ dateKey: string; label: string; bills: number; total: number }>;
  dayparts: DaypartSummary[];
}) {
  const chronological = [...dayRows].reverse().slice(-14);
  const maxDayRev = Math.max(1, ...chronological.map((d) => d.total));

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-5">
      {/* Visual Daily Revenue Bar Chart */}
      <div className="lg:col-span-2 p-4 rounded-2xl bg-[#FCFBFA] border border-zinc-200/70 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
            <BarChart2 size={13} className="text-[#E46254]" />
            <span>Daily Revenue Trend</span>
          </h4>
          <span className="text-[11px] text-zinc-400">Hover bars for exact sales</span>
        </div>
        <div className="h-36 flex items-end gap-1.5 sm:gap-2 pt-3">
          {chronological.map((d) => {
            const pct = Math.max(6, Math.round((d.total / maxDayRev) * 100));
            return (
              <div
                key={d.dateKey}
                title={`${d.label}: ${formatInr(d.total)} (${d.bills} bills)`}
                className="flex-1 flex flex-col items-center gap-1.5 h-full justify-end group"
              >
                <span className="text-[10px] font-bold text-zinc-700 opacity-0 group-hover:opacity-100 transition-opacity tabular-nums">
                  {formatInr(d.total)}
                </span>
                <div
                  className="w-full max-w-[34px] rounded-t-lg bg-[#E46254]/80 group-hover:bg-[#E46254] transition-all"
                  style={{ height: `${pct}%` }}
                />
                <span className="text-[10px] font-medium text-zinc-500 truncate max-w-full">
                  {d.label.split(",")[0]}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Meal / Daypart Split */}
      <div className="p-4 rounded-2xl bg-[#FCFBFA] border border-zinc-200/70 space-y-3">
        <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
          <Clock size={13} className="text-[#E46254]" />
          <span>Sales by Meal Time</span>
        </h4>
        <div className="space-y-2.5">
          {dayparts.map((dp) => (
            <div key={dp.key} className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <div>
                  <span className="font-semibold text-zinc-900">{dp.label}</span>
                  <span className="text-[10.5px] text-zinc-400 ml-1.5">{dp.windowLabel}</span>
                </div>
                <span className="font-bold text-zinc-950 tabular-nums">
                  {formatInr(dp.revenue)} <span className="text-zinc-400 font-normal">({dp.sharePct}%)</span>
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-zinc-200/70 overflow-hidden">
                <div className="h-full bg-zinc-900 rounded-full" style={{ width: `${dp.sharePct}%` }} />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

const QUADRANT_META: Record<
  MatrixQuadrant,
  { title: string; subtitle: string; badgeClass: string; borderClass: string }
> = {
  STAR: {
    title: "Best Earners (Keep & Protect)",
    subtitle: "High Orders · High Revenue/Margin",
    badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
    borderClass: "border-emerald-200/70 bg-emerald-50/25",
  },
  CASH_COW: {
    title: "Popular Staples (Test +₹15 Price)",
    subtitle: "High Orders · Lower Ticket Size",
    badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
    borderClass: "border-amber-200/70 bg-amber-50/25",
  },
  HIDDEN_GEM: {
    title: "High-Margin Gems (Promote More)",
    subtitle: "Low Orders · High Return per Dish",
    badgeClass: "bg-[#E46254]/10 text-[#C85346] border-[#E46254]/30",
    borderClass: "border-[#E46254]/25 bg-[#E46254]/[0.03]",
  },
  DEAD_WEIGHT: {
    title: "Slow Movers (Review or Trim)",
    subtitle: "Low Orders · Low Contribution",
    badgeClass: "bg-zinc-100 text-zinc-600 border-zinc-200",
    borderClass: "border-zinc-200/80 bg-zinc-50/60",
  },
};

export function MenuEngineeringGrid({
  hasCostData,
  quadrants,
}: {
  hasCostData: boolean;
  quadrants: Record<MatrixQuadrant, MatrixDish[]>;
}) {
  return (
    <div className="space-y-4">
      <div className="p-3.5 rounded-xl bg-[#FCFBFA] border border-zinc-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 text-zinc-700">
          <Sparkles size={14} className="text-[#E46254] shrink-0" />
          <span>
            {hasCostData
              ? "Using your dish Making Costs to rank true profit margin × popularity."
              : "Ranked automatically by Revenue × Quantity sold. Add optional Making Cost on dishes for exact profit margins."}
          </span>
        </div>
        <Link
          href="/admin/menu"
          className="text-[#C85346] font-semibold hover:underline flex items-center gap-1 shrink-0"
        >
          <span>{hasCostData ? "Edit Item Costs" : "Add Making Costs"}</span>
          <ArrowUpRight size={13} />
        </Link>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {(["STAR", "CASH_COW", "HIDDEN_GEM", "DEAD_WEIGHT"] as MatrixQuadrant[]).map((q) => {
          const meta = QUADRANT_META[q];
          const list = quadrants[q];
          return (
            <div key={q} className={`rounded-2xl border p-4 space-y-3 ${meta.borderClass}`}>
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-bold text-zinc-950">{meta.title}</h4>
                  <p className="text-[11px] text-zinc-500">{meta.subtitle}</p>
                </div>
                <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${meta.badgeClass}`}>
                  {list.length} dishes
                </span>
              </div>

              {list.length === 0 ? (
                <p className="text-xs text-zinc-400 py-4 text-center">No dishes in this group yet.</p>
              ) : (
                <div className="space-y-2">
                  {list.slice(0, 5).map((d) => (
                    <div key={d.name} className="p-2.5 rounded-xl bg-white border border-zinc-200/70 space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-zinc-900 truncate">{d.name}</span>
                        <span className="font-bold text-zinc-950 tabular-nums shrink-0">
                          {d.qty} sold · {formatInr(d.contribution)}
                        </span>
                      </div>
                      <p className="text-[11px] text-zinc-500 leading-snug">{d.actionTip}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function PeakHoursHeatmap({ data }: { data: HourlyHeatmapData }) {
  if (data.maxRevenue === 0) return null;

  const getIntensityClass = (rev: number) => {
    if (rev <= 0) return "bg-zinc-100/70 text-zinc-300";
    const ratio = rev / data.maxRevenue;
    if (ratio >= 0.75) return "bg-[#E46254] text-white";
    if (ratio >= 0.45) return "bg-[#E46254]/65 text-zinc-950";
    if (ratio >= 0.2) return "bg-[#E46254]/30 text-zinc-900";
    return "bg-[#E46254]/12 text-zinc-700";
  };

  return (
    <div className="mt-6 pt-5 border-t border-zinc-100 space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
            <Flame size={13} className="text-[#E46254]" />
            <span>Busiest Hours by Weekday</span>
          </h4>
          <p className="text-[11.5px] text-zinc-500 mt-0.5">
            Numbers inside cells show bill count; darker coral = higher sales
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 text-[10.5px] text-zinc-500">
            <span>Quiet</span>
            <span className="w-3 h-3 rounded-xs bg-zinc-100" />
            <span className="w-3 h-3 rounded-xs bg-[#E46254]/25" />
            <span className="w-3 h-3 rounded-xs bg-[#E46254]/60" />
            <span className="w-3 h-3 rounded-xs bg-[#E46254]" />
            <span>Rush</span>
          </div>
          {data.peakSlot && (
            <span className="px-3 py-1 rounded-full bg-[#E46254]/10 text-[#C85346] text-[11.5px] font-bold">
              Busiest: {data.peakSlot.dayLabel} {data.peakSlot.hourLabel} ({formatInr(data.peakSlot.revenue)})
            </span>
          )}
        </div>
      </div>

      <div className="overflow-x-auto pb-1">
        <div className="min-w-[640px] space-y-1">
          <div
            className="grid gap-1"
            style={{ gridTemplateColumns: `48px repeat(${data.hours.length}, minmax(26px, 1fr))` }}
          >
            <div />
            {data.hours.map((hr) => (
              <div key={hr} className="text-[10px] font-semibold text-zinc-400 text-center">
                {formatHourLabel(hr)}
              </div>
            ))}
          </div>
          {data.dayLabels.map((day, dIdx) => (
            <div
              key={day}
              className="grid gap-1 items-center"
              style={{ gridTemplateColumns: `48px repeat(${data.hours.length}, minmax(26px, 1fr))` }}
            >
              <span className="text-[11px] font-semibold text-zinc-600">{day}</span>
              {data.hours.map((hr) => {
                const cell = data.cells[`${dIdx}_${hr}`];
                const rev = cell?.revenue || 0;
                const bills = cell?.bills || 0;
                return (
                  <div
                    key={hr}
                    title={`${day} ${formatHourLabel(hr)}: ${formatInr(rev)} (${bills} bills)`}
                    className={`h-7 rounded-md flex items-center justify-center text-[10px] font-bold tabular-nums transition-colors ${getIntensityClass(
                      rev
                    )}`}
                  >
                    {bills > 0 ? bills : ""}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function StaffTrustScorecard({ rows }: { rows: StaffTrustRow[] }) {
  if (rows.length === 0) return null;

  return (
    <div className="mb-6 pb-5 border-b border-zinc-100 space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
        <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-400">
          Staff Trust & Cash Variance Scorecard
        </h4>
        <span className="text-[11px] text-zinc-400">Auto-flags ≥ ₹200 variance, ≥ 3 voids, or ≥ 4 reprints</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-[12.5px]">
          <thead>
            <tr className="border-b border-zinc-100 text-[11px] uppercase tracking-wider text-zinc-400">
              <th className="py-2 pr-4 font-bold">Staff Member</th>
              <th className="py-2 px-3 font-bold text-right">Shifts Closed</th>
              <th className="py-2 px-3 font-bold text-right">Net Cash Variance</th>
              <th className="py-2 px-3 font-bold text-right">Cancellations</th>
              <th className="py-2 px-3 font-bold text-right">Reprints</th>
              <th className="py-2 pl-3 font-bold text-right">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">
            {rows.map((r) => (
              <tr key={r.name} className="hover:bg-zinc-50/70">
                <td className="py-2.5 pr-4 font-semibold text-zinc-900">{r.name}</td>
                <td className="py-2.5 px-3 text-right tabular-nums text-zinc-600">{r.shiftsClosed}</td>
                <td
                  className={`py-2.5 px-3 text-right tabular-nums font-semibold ${
                    r.cashVariance < 0
                      ? "text-rose-600"
                      : r.cashVariance > 0
                      ? "text-amber-700"
                      : "text-emerald-700"
                  }`}
                >
                  {r.cashVariance === 0
                    ? "₹0"
                    : `${r.cashVariance > 0 ? "+" : "-"}${formatInr(Math.abs(r.cashVariance))}`}
                </td>
                <td className="py-2.5 px-3 text-right tabular-nums text-zinc-700">
                  {r.voidCount > 0 ? `${r.voidCount} (${formatInr(r.voidAmount)})` : "0"}
                </td>
                <td className="py-2.5 px-3 text-right tabular-nums text-zinc-700">{r.reprintCount}</td>
                <td className="py-2.5 pl-3 text-right">
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold ${
                      r.status === "REVIEW"
                        ? "bg-rose-50 text-rose-700 border border-rose-200"
                        : "bg-emerald-50 text-emerald-700"
                    }`}
                  >
                    {r.status === "REVIEW" ? "Needs Review" : "Clean"}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
