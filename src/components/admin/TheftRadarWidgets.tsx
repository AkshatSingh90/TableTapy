"use client";

import React from "react";
import {
  AlertTriangle,
  CopyCheck,
  Percent,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
} from "lucide-react";
import { formatInr } from "@/utils/adminConfig";
import { TheftAndLeakageSummary } from "@/utils/ownerIntelligence";

export function TheftAndLeakageKPIStrip({
  summary,
  totalPaid,
  onOpenAuditTab,
  onOpenDiscountBills,
}: {
  summary: TheftAndLeakageSummary;
  totalPaid: number;
  onOpenAuditTab: () => void;
  onOpenDiscountBills: () => void;
}) {
  const grossBeforeDisc = totalPaid + summary.totalDiscountsGiven;
  const discPctOfGross = grossBeforeDisc > 0 ? Math.round((summary.totalDiscountsGiven / grossBeforeDisc) * 100) : 0;

  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      {/* Dishes Removed */}
      <button
        type="button"
        onClick={onOpenAuditTab}
        className={`text-left rounded-2xl p-4 border transition-colors cursor-pointer ${
          summary.removedDishesCount > 0
            ? "bg-rose-50/50 border-rose-200/80 hover:bg-rose-50"
            : "bg-white border-zinc-200/80 hover:bg-zinc-50"
        }`}
      >
        <div className="flex items-center justify-between">
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-rose-700">
            Dishes Removed
          </span>
          <Trash2 size={14} className="text-rose-500" />
        </div>
        <p className="text-xl font-extrabold text-zinc-950 mt-1 tabular-nums">
          {summary.removedDishesCount} <span className="text-xs font-semibold text-zinc-500">({formatInr(summary.removedDishesValue)})</span>
        </p>
        <span className="text-[11px] text-zinc-600">
          {summary.midPrepRemovedCount > 0
            ? `${summary.midPrepRemovedCount} removed mid-prep / served`
            : "Across Captain & POS"}
        </span>
      </button>

      {/* Discounts Given */}
      <button
        type="button"
        onClick={onOpenDiscountBills}
        className="text-left rounded-2xl p-4 border bg-white border-zinc-200/80 hover:bg-zinc-50 transition-colors cursor-pointer"
      >
        <div className="flex items-center justify-between">
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-amber-700">
            Discounts Given
          </span>
          <Percent size={14} className="text-amber-600" />
        </div>
        <p className="text-xl font-extrabold text-zinc-950 mt-1 tabular-nums">
          {formatInr(summary.totalDiscountsGiven)}
        </p>
        <span className="text-[11px] text-zinc-600">
          {summary.discountedBillsCount} discounted bills ({discPctOfGross}% of gross)
        </span>
      </button>

      {/* Running Tables With Cancelled Dishes */}
      <button
        type="button"
        onClick={onOpenAuditTab}
        className={`text-left rounded-2xl p-4 border transition-colors cursor-pointer ${
          summary.runningTablesWithCancels.length > 0
            ? "bg-rose-600 text-white border-rose-700 shadow-xs"
            : "bg-white border-zinc-200/80 hover:bg-zinc-50"
        }`}
      >
        <div className="flex items-center justify-between">
          <span
            className={`text-[10.5px] font-bold uppercase tracking-wider ${
              summary.runningTablesWithCancels.length > 0 ? "text-rose-100" : "text-zinc-500"
            }`}
          >
            Live Tables w/ Cancels
          </span>
          <AlertTriangle
            size={14}
            className={summary.runningTablesWithCancels.length > 0 ? "text-white" : "text-zinc-400"}
          />
        </div>
        <p className="text-xl font-extrabold mt-1 tabular-nums">
          {summary.runningTablesWithCancels.length} {summary.runningTablesWithCancels.length === 1 ? "table" : "tables"}
        </p>
        <span
          className={`text-[11px] ${
            summary.runningTablesWithCancels.length > 0 ? "text-rose-100 font-medium" : "text-zinc-500"
          }`}
        >
          {summary.runningTablesWithCancels.length > 0
            ? "Active guests had items removed — inspect"
            : "No active tables with removed dishes"}
        </span>
      </button>

      {/* Duplicate Bill Reprints */}
      <button
        type="button"
        onClick={onOpenAuditTab}
        className="text-left rounded-2xl p-4 border bg-white border-zinc-200/80 hover:bg-zinc-50 transition-colors cursor-pointer"
      >
        <div className="flex items-center justify-between">
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-zinc-500">
            Bill Reprints
          </span>
          <CopyCheck size={14} className="text-zinc-400" />
        </div>
        <p className="text-xl font-extrabold text-zinc-950 mt-1 tabular-nums">{summary.reprintsCount}</p>
        <span className="text-[11px] text-zinc-500">Duplicate thermal/bill prints</span>
      </button>
    </div>
  );
}

export function RunningTablesCancelWatch({ summary }: { summary: TheftAndLeakageSummary }) {
  return (
    <div className="mb-6 pb-5 border-b border-zinc-100 space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h4 className="text-xs font-bold uppercase tracking-wider text-rose-700 flex items-center gap-1.5">
            <AlertTriangle size={13} />
            <span>Running Tables With Cancelled Dishes (Live Theft Watch)</span>
          </h4>
          <p className="text-[11.5px] text-zinc-500 mt-0.5">
            Unpaid tables currently dining that already had items cancelled or removed before final billing
          </p>
        </div>
      </div>

      {summary.runningTablesWithCancels.length === 0 ? (
        <div className="p-4 rounded-2xl bg-emerald-50/50 border border-emerald-200/70 flex items-center gap-2.5 text-xs text-emerald-800">
          <ShieldCheck size={15} className="shrink-0" />
          <span>Clean floor right now — zero open unpaid tables have removed dishes.</span>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {summary.runningTablesWithCancels.map((tbl) => (
            <div
              key={tbl.tableNo}
              className="p-4 rounded-2xl bg-rose-50/60 border border-rose-200 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <span className="text-sm font-extrabold text-zinc-950">{tbl.tableNo}</span>
                  {tbl.serverName && (
                    <span className="ml-2 text-[11px] font-semibold text-zinc-600">
                      · Captain: {tbl.serverName}
                    </span>
                  )}
                </div>
                <span className="px-2.5 py-0.5 rounded-full bg-rose-600 text-white text-[11px] font-bold tabular-nums">
                  {tbl.removedCount} removed (-{formatInr(tbl.removedValue)})
                </span>
              </div>

              <div className="text-[11.5px] text-zinc-600">
                Current Active Bill: <strong className="text-zinc-950">{formatInr(tbl.activeBill)}</strong> ({tbl.activeItemsCount} active items)
                {tbl.midPrepCount > 0 && (
                  <span className="ml-2 font-bold text-rose-700">· {tbl.midPrepCount} cancelled mid-service!</span>
                )}
              </div>

              <div className="space-y-1.5 pt-1">
                {tbl.removedItems.map((it, idx) => (
                  <div
                    key={idx}
                    className="px-3 py-2 rounded-xl bg-white border border-rose-200/70 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-zinc-900 truncate">{it.name}</p>
                      <p className="text-[10.5px] text-zinc-500">
                        By <strong className="text-zinc-800">{it.actorName}</strong> ({it.source === "CAPTAIN" ? "Captain App" : "POS"}) ·{" "}
                        {it.stage}
                      </p>
                    </div>
                    <span className="font-bold text-rose-700 tabular-nums shrink-0">{formatInr(it.amount)}</span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function CaptainAndStaffLeakageTable({ summary }: { summary: TheftAndLeakageSummary }) {
  if (summary.staffLeakageRows.length === 0) return null;

  return (
    <div className="mb-6 pb-5 border-b border-zinc-100 space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
        <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
          <UserCheck size={13} className="text-[#E46254]" />
          <span>Captain & Staff Anti-Theft Accountability</span>
        </h4>
        <span className="text-[11px] text-zinc-400">
          Tracks who removed dishes, who removed mid-cooking, discounts given & cash variance
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-[12.5px]">
          <thead>
            <tr className="border-b border-zinc-100 text-[11px] uppercase tracking-wider text-zinc-400">
              <th className="py-2 pr-4 font-bold">Staff / Captain</th>
              <th className="py-2 px-3 font-bold">Terminal</th>
              <th className="py-2 px-3 font-bold text-right">Dishes Removed</th>
              <th className="py-2 px-3 font-bold text-right">Mid-Prep Voids</th>
              <th className="py-2 px-3 font-bold text-right">Discounts Given</th>
              <th className="py-2 px-3 font-bold text-right">Reprints</th>
              <th className="py-2 px-3 font-bold text-right">Cash Variance</th>
              <th className="py-2 pl-3 font-bold text-right">Risk Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">
            {summary.staffLeakageRows.map((r) => (
              <tr key={`${r.name}_${r.role}`} className="hover:bg-zinc-50/70">
                <td className="py-2.5 pr-4">
                  <span className="font-semibold text-zinc-900">{r.name}</span>
                  <span className="ml-2 px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-600 text-[10px] font-bold">
                    {r.role}
                  </span>
                </td>
                <td className="py-2.5 px-3">
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold ${
                      r.source === "CAPTAIN"
                        ? "bg-[#E46254]/10 text-[#C85346]"
                        : "bg-zinc-100 text-zinc-700"
                    }`}
                  >
                    {r.source === "CAPTAIN" ? "Captain App" : "POS Counter"}
                  </span>
                </td>
                <td className="py-2.5 px-3 text-right tabular-nums text-zinc-800 font-semibold">
                  {r.voidCount > 0 ? `${r.voidCount} (${formatInr(r.voidAmount)})` : "0"}
                </td>
                <td className="py-2.5 px-3 text-right tabular-nums">
                  {r.midPrepVoidCount > 0 ? (
                    <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 font-bold text-[11px]">
                      {r.midPrepVoidCount}
                    </span>
                  ) : (
                    <span className="text-zinc-400">0</span>
                  )}
                </td>
                <td className="py-2.5 px-3 text-right tabular-nums text-zinc-700">
                  {r.discountCount > 0 ? `${r.discountCount} (${formatInr(r.discountAmount)})` : "₹0"}
                </td>
                <td className="py-2.5 px-3 text-right tabular-nums text-zinc-700">{r.reprintCount}</td>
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
                <td className="py-2.5 pl-3 text-right">
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold ${
                      r.status === "REVIEW"
                        ? "bg-rose-50 text-rose-700 border border-rose-200"
                        : "bg-emerald-50 text-emerald-700"
                    }`}
                  >
                    {r.status === "REVIEW" ? "Review" : "Clean"}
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

export function MostRemovedAndDiscountsGrid({
  summary,
  onInspectOrderId,
}: {
  summary: TheftAndLeakageSummary;
  onInspectOrderId: (orderId: string) => void;
}) {
  return (
    <div className="mb-6 pb-5 border-b border-zinc-100 grid grid-cols-1 lg:grid-cols-2 gap-5">
      {/* Most Frequently Removed Dishes */}
      <div className="space-y-2.5">
        <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
          <ShieldAlert size={13} className="text-rose-500" />
          <span>Most Removed Dishes (Shrinkage Hotspots)</span>
        </h4>
        {summary.mostRemovedDishes.length === 0 ? (
          <p className="p-5 rounded-2xl bg-zinc-50 border border-zinc-200/70 text-center text-xs text-zinc-500">
            Zero dishes removed in this date range.
          </p>
        ) : (
          <div className="space-y-2 max-h-64 overflow-y-auto">
            {summary.mostRemovedDishes.slice(0, 8).map((d) => (
              <div
                key={d.name}
                className="p-3 rounded-xl bg-zinc-50 border border-zinc-200/70 flex items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-bold text-zinc-900 truncate">{d.name}</p>
                  <p className="text-[11px] text-zinc-500">
                    {d.qty} portion(s) · Last by <strong className="text-zinc-800">{d.lastActor}</strong>{" "}
                    {d.captainCount > 0 ? `(${d.captainCount} via Captain App)` : ""}
                  </p>
                </div>
                <span className="font-bold text-rose-700 tabular-nums shrink-0">{formatInr(d.amount)}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Discounted Bills Register */}
      <div className="space-y-2.5">
        <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
          <Percent size={13} className="text-amber-600" />
          <span>Discounts Applied ({summary.discountedBillsCount} bills · {formatInr(summary.totalDiscountsGiven)})</span>
        </h4>
        {summary.discountedBills.length === 0 ? (
          <p className="p-5 rounded-2xl bg-zinc-50 border border-zinc-200/70 text-center text-xs text-zinc-500">
            No bill discounts recorded in this date range.
          </p>
        ) : (
          <div className="space-y-2 max-h-64 overflow-y-auto">
            {summary.discountedBills.slice(0, 10).map((b) => (
              <button
                key={b.orderId}
                type="button"
                onClick={() => onInspectOrderId(b.orderId)}
                className="w-full text-left p-3 rounded-xl bg-amber-50/40 hover:bg-amber-50 border border-amber-200/70 flex items-center justify-between gap-3 text-xs cursor-pointer transition-colors"
              >
                <div className="min-w-0">
                  <p className="font-bold text-zinc-900 truncate">
                    #{b.invoiceRef} · {b.tableNo} ({b.customerName})
                  </p>
                  <p className="text-[11px] text-zinc-600">
                    By <strong>{b.actorName}</strong> · Bill Total {formatInr(b.total)}
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-full bg-amber-100 text-amber-900 font-bold tabular-nums shrink-0">
                  -{formatInr(b.discountAmount)} ({b.discountPct}%)
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
