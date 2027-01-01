"use client";

import React, { useState } from "react";

interface DailySeriesPoint {
  date: string;
  label: string;
  orders: number;
  revenue: number;
  scans: number;
  signups?: number;
}

export function TrendBarChart({
  data,
  title,
  subtitle,
}: {
  data: DailySeriesPoint[];
  title: string;
  subtitle?: string;
}) {
  const [metric, setMetric] = useState<"revenue" | "orders" | "scans">("revenue");
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const maxVal = Math.max(
    1,
    ...data.map((d) => (metric === "revenue" ? d.revenue : metric === "orders" ? d.orders : d.scans))
  );

  const activePoint = hoverIdx !== null ? data[hoverIdx] : data[data.length - 1];

  return (
    <div className="bg-white border border-zinc-200/80 rounded-2xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-[14px] font-bold text-zinc-950">{title}</h3>
          {subtitle && <p className="text-[11.5px] text-zinc-500 mt-0.5">{subtitle}</p>}
        </div>

        <div className="inline-flex items-center p-1 rounded-xl bg-zinc-100 border border-zinc-200 self-start">
          {(
            [
              { id: "revenue", label: "Revenue (₹)" },
              { id: "orders", label: "Orders" },
              { id: "scans", label: "QR Scans" },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setMetric(opt.id)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors ${
                metric === opt.id
                  ? "bg-white text-zinc-950 shadow-2xs"
                  : "text-zinc-500 hover:text-zinc-900"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {activePoint && (
        <div className="flex flex-wrap items-center gap-4 text-xs px-3 py-2 rounded-xl bg-zinc-50 border border-zinc-200/70">
          <span className="font-bold text-zinc-800">{activePoint.date}</span>
          <span className="text-zinc-600">
            Revenue: <strong className="text-zinc-950">₹{Math.round(activePoint.revenue).toLocaleString("en-IN")}</strong>
          </span>
          <span className="text-zinc-600">
            Orders: <strong className="text-zinc-950">{activePoint.orders}</strong>
          </span>
          <span className="text-zinc-600">
            QR Scans: <strong className="text-[#C86256]">{activePoint.scans}</strong>
          </span>
          {typeof activePoint.signups === "number" && (
            <span className="text-zinc-600">
              Signups: <strong className="text-emerald-700">{activePoint.signups}</strong>
            </span>
          )}
        </div>
      )}

      <div className="h-44 flex items-end gap-1.5 pt-2">
        {data.map((pt, idx) => {
          const val = metric === "revenue" ? pt.revenue : metric === "orders" ? pt.orders : pt.scans;
          const pct = Math.max(val > 0 ? 6 : 2, Math.round((val / maxVal) * 100));
          const isActive = hoverIdx === idx;
          return (
            <div
              key={pt.date}
              onMouseEnter={() => setHoverIdx(idx)}
              onMouseLeave={() => setHoverIdx(null)}
              className="flex-1 h-full flex flex-col items-center justify-end gap-1.5 group cursor-pointer"
            >
              <div className="w-full flex-1 flex items-end">
                <div
                  style={{ height: `${pct}%` }}
                  className={`w-full rounded-t-md transition-all ${
                    metric === "scans"
                      ? isActive
                        ? "bg-amber-600"
                        : "bg-amber-400/90"
                      : metric === "orders"
                      ? isActive
                        ? "bg-zinc-950"
                        : "bg-zinc-700"
                      : isActive
                      ? "bg-[#d55446]"
                      : "bg-[#E46254]"
                  }`}
                  title={`${pt.date}: ₹${pt.revenue} · ${pt.orders} orders · ${pt.scans} scans`}
                />
              </div>
              <span className="text-[9.5px] font-mono text-zinc-400 truncate max-w-full">
                {pt.label}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function HourlyRushChart({
  data,
}: {
  data: Array<{ hour: number; label: string; orders: number; scans: number; revenue: number }>;
}) {
  const maxActivity = Math.max(1, ...data.map((h) => Math.max(h.orders, h.scans)));
  return (
    <div className="bg-white border border-zinc-200/80 rounded-2xl p-4 sm:p-5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-[14px] font-bold text-zinc-950">24-Hour Peak Rush (IST)</h3>
          <p className="text-[11.5px] text-zinc-500">Orders vs QR Scans by hour of day</p>
        </div>
        <div className="flex items-center gap-3 text-[11px] font-semibold">
          <span className="inline-flex items-center gap-1 text-zinc-700">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#E46254]" /> Orders
          </span>
          <span className="inline-flex items-center gap-1 text-zinc-700">
            <span className="w-2.5 h-2.5 rounded-xs bg-amber-400" /> Scans
          </span>
        </div>
      </div>

      <div className="h-36 flex items-end gap-1 pt-2">
        {data.map((h) => {
          const orderPct = h.orders > 0 ? Math.max(6, Math.round((h.orders / maxActivity) * 100)) : 2;
          const scanPct = h.scans > 0 ? Math.max(6, Math.round((h.scans / maxActivity) * 100)) : 2;
          return (
            <div
              key={h.hour}
              className="flex-1 h-full flex flex-col items-center justify-end gap-1"
              title={`${h.label} IST: ${h.orders} orders (₹${h.revenue}) · ${h.scans} QR scans`}
            >
              <div className="w-full flex-1 flex items-end justify-center gap-0.5">
                <div style={{ height: `${orderPct}%` }} className="flex-1 bg-[#E46254] rounded-t-xs" />
                <div style={{ height: `${scanPct}%` }} className="flex-1 bg-amber-400 rounded-t-xs" />
              </div>
              <span className="text-[8.5px] font-mono text-zinc-400">
                {h.hour % 3 === 0 ? h.hour : ""}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function HorizontalBreakdown({
  title,
  emptyLabel,
  rows,
}: {
  title: string;
  emptyLabel: string;
  rows: Array<{ label: string; subLabel?: string; valueText: string; valueNum: number }>;
}) {
  const max = Math.max(1, ...rows.map((r) => r.valueNum));
  return (
    <div className="bg-white border border-zinc-200/80 rounded-2xl p-4 sm:p-5 space-y-3">
      <h3 className="text-[14px] font-bold text-zinc-950">{title}</h3>
      {rows.length === 0 ? (
        <p className="text-xs text-zinc-500 py-4 text-center">{emptyLabel}</p>
      ) : (
        <div className="space-y-2.5">
          {rows.map((r, i) => {
            const pct = Math.max(4, Math.round((r.valueNum / max) * 100));
            return (
              <div key={`${r.label}-${i}`} className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-zinc-800 truncate">
                    {r.label}
                    {r.subLabel && (
                      <span className="ml-1.5 text-[11px] font-normal text-zinc-400">
                        ({r.subLabel})
                      </span>
                    )}
                  </span>
                  <span className="font-mono font-bold text-zinc-950 shrink-0">{r.valueText}</span>
                </div>
                <div className="h-2 rounded-full bg-zinc-100 overflow-hidden">
                  <div
                    style={{ width: `${pct}%` }}
                    className="h-full rounded-full bg-[#E46254]"
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
