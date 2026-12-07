"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Calendar, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";

export type DatePresetId =
  | "TODAY"
  | "YESTERDAY"
  | "LAST_7"
  | "LAST_30"
  | "THIS_MONTH"
  | "LAST_MONTH"
  | "CUSTOM";

export interface DateRangeSelection {
  presetId: DatePresetId;
  start: Date;
  end: Date;
  label: string;
}

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
}

function endOfDay(d: Date): Date {
  const now = new Date();
  const isSameToday =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (isSameToday) return now;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
}

function isSameCalendarDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function formatShortDate(d: Date): string {
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

export function formatSelectionLabel(presetId: DatePresetId, start: Date, end: Date): string {
  const sameDay = isSameCalendarDay(start, end);
  if (presetId === "TODAY") return `Today · ${formatShortDate(start)}`;
  if (presetId === "YESTERDAY") return `Yesterday · ${formatShortDate(start)}`;
  if (presetId === "LAST_7") return `Last 7 Days · ${formatShortDate(start)} – ${formatShortDate(end)}`;
  if (presetId === "LAST_30") return `Last 30 Days · ${formatShortDate(start)} – ${formatShortDate(end)}`;
  if (presetId === "THIS_MONTH") return start.toLocaleDateString("en-IN", { month: "long", year: "numeric" });
  if (presetId === "LAST_MONTH") return start.toLocaleDateString("en-IN", { month: "long", year: "numeric" });
  if (sameDay) {
    return start.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  }
  const sameYear = start.getFullYear() === end.getFullYear();
  if (sameYear) {
    return `${formatShortDate(start)} – ${formatShortDate(end)}, ${end.getFullYear()}`;
  }
  return `${formatShortDate(start)} ${start.getFullYear()} – ${formatShortDate(end)} ${end.getFullYear()}`;
}

export function createDateRangePreset(presetId: Exclude<DatePresetId, "CUSTOM">): DateRangeSelection {
  const now = new Date();
  const today = startOfDay(now);

  if (presetId === "TODAY") {
    return { presetId, start: today, end: now, label: formatSelectionLabel("TODAY", today, now) };
  }
  if (presetId === "YESTERDAY") {
    const y = new Date(today);
    y.setDate(y.getDate() - 1);
    const yEnd = endOfDay(y);
    return { presetId, start: y, end: yEnd, label: formatSelectionLabel("YESTERDAY", y, yEnd) };
  }
  if (presetId === "LAST_7") {
    const s = new Date(today);
    s.setDate(s.getDate() - 6);
    return { presetId, start: s, end: now, label: formatSelectionLabel("LAST_7", s, now) };
  }
  if (presetId === "LAST_30") {
    const s = new Date(today);
    s.setDate(s.getDate() - 29);
    return { presetId, start: s, end: now, label: formatSelectionLabel("LAST_30", s, now) };
  }
  if (presetId === "THIS_MONTH") {
    const s = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    return { presetId, start: s, end: now, label: formatSelectionLabel("THIS_MONTH", s, now) };
  }
  // LAST_MONTH
  const s = new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0, 0);
  const e = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
  return { presetId, start: s, end: e, label: formatSelectionLabel("LAST_MONTH", s, e) };
}

const PRESET_OPTIONS: Array<{ id: Exclude<DatePresetId, "CUSTOM">; label: string }> = [
  { id: "TODAY", label: "Today" },
  { id: "YESTERDAY", label: "Yesterday" },
  { id: "LAST_7", label: "Last 7 Days" },
  { id: "LAST_30", label: "Last 30 Days" },
  { id: "THIS_MONTH", label: "This Month" },
  { id: "LAST_MONTH", label: "Last Month" },
];

const WEEK_HEADERS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

export function DateRangePicker({
  value,
  onChange,
}: {
  value: DateRangeSelection;
  onChange: (next: DateRangeSelection) => void;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const [viewYear, setViewYear] = useState(value.end.getFullYear());
  const [viewMonth, setViewMonth] = useState(value.end.getMonth());
  const [draftStart, setDraftStart] = useState<Date>(startOfDay(value.start));
  const [draftEnd, setDraftEnd] = useState<Date | null>(startOfDay(value.end));
  const [hoverDay, setHoverDay] = useState<Date | null>(null);

  useEffect(() => {
    if (!open) return;
    setDraftStart(startOfDay(value.start));
    setDraftEnd(startOfDay(value.end));
    setViewYear(value.end.getFullYear());
    setViewMonth(value.end.getMonth());
  }, [open, value.start, value.end]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const todayStart = useMemo(() => startOfDay(new Date()), []);

  const stepRange = (dir: -1 | 1) => {
    if (value.presetId === "THIS_MONTH" || value.presetId === "LAST_MONTH") {
      const targetStart = new Date(value.start.getFullYear(), value.start.getMonth() + dir, 1, 0, 0, 0, 0);
      if (targetStart > todayStart) return;
      const targetEndRaw = new Date(targetStart.getFullYear(), targetStart.getMonth() + 1, 0);
      const targetEnd = targetEndRaw > todayStart ? new Date() : endOfDay(targetEndRaw);
      const isCurMonth =
        targetStart.getFullYear() === todayStart.getFullYear() && targetStart.getMonth() === todayStart.getMonth();
      const presetId: DatePresetId = isCurMonth ? "THIS_MONTH" : "CUSTOM";
      onChange({
        presetId,
        start: targetStart,
        end: targetEnd,
        label: targetStart.toLocaleDateString("en-IN", { month: "long", year: "numeric" }),
      });
      return;
    }

    const s0 = startOfDay(value.start);
    const e0 = startOfDay(value.end);
    const spanDays = Math.max(1, Math.round((e0.getTime() - s0.getTime()) / 86400000) + 1);

    const nextStart = new Date(s0);
    nextStart.setDate(nextStart.getDate() + dir * spanDays);
    const nextEndDay = new Date(e0);
    nextEndDay.setDate(nextEndDay.getDate() + dir * spanDays);

    if (nextStart > todayStart) return;
    const clampedEndDay = nextEndDay > todayStart ? todayStart : nextEndDay;
    const finalEnd = endOfDay(clampedEndDay);

    let nextPreset: DatePresetId = "CUSTOM";
    if (spanDays === 1) {
      if (isSameCalendarDay(nextStart, todayStart)) nextPreset = "TODAY";
      else {
        const yest = new Date(todayStart);
        yest.setDate(yest.getDate() - 1);
        if (isSameCalendarDay(nextStart, yest)) nextPreset = "YESTERDAY";
      }
    }

    onChange({
      presetId: nextPreset,
      start: nextStart,
      end: finalEnd,
      label: formatSelectionLabel(nextPreset, nextStart, finalEnd),
    });
  };

  const canStepForward = useMemo(() => {
    return startOfDay(value.end).getTime() < todayStart.getTime();
  }, [value.end, todayStart]);

  const calendarCells = useMemo(() => {
    const firstOfMonth = new Date(viewYear, viewMonth, 1);
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    // Monday-first offset: Sun(0) -> 6, Mon(1) -> 0, ...
    const startOffset = (firstOfMonth.getDay() + 6) % 7;

    const cells: Array<{ date: Date | null }> = [];
    for (let i = 0; i < startOffset; i++) cells.push({ date: null });
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({ date: new Date(viewYear, viewMonth, d, 0, 0, 0, 0) });
    }
    return cells;
  }, [viewYear, viewMonth]);

  const handleDayClick = (day: Date) => {
    if (day > todayStart) return;
    if (draftStart && draftEnd) {
      // Starting a fresh selection
      setDraftStart(day);
      setDraftEnd(null);
      return;
    }
    if (draftStart && !draftEnd) {
      if (day < draftStart) {
        setDraftEnd(draftStart);
        setDraftStart(day);
      } else {
        setDraftEnd(day);
      }
    }
  };

  const applyCustomRange = (sDate: Date, eDate: Date) => {
    const finalStart = startOfDay(sDate);
    const finalEnd = endOfDay(eDate);
    let presetId: DatePresetId = "CUSTOM";
    if (isSameCalendarDay(finalStart, finalEnd)) {
      if (isSameCalendarDay(finalStart, todayStart)) presetId = "TODAY";
      else {
        const y = new Date(todayStart);
        y.setDate(y.getDate() - 1);
        if (isSameCalendarDay(finalStart, y)) presetId = "YESTERDAY";
      }
    }
    onChange({
      presetId,
      start: finalStart,
      end: finalEnd,
      label: formatSelectionLabel(presetId, finalStart, finalEnd),
    });
    setOpen(false);
  };

  const effectiveEnd = draftEnd || (hoverDay && hoverDay >= draftStart ? hoverDay : draftStart);
  const draftDaysCount = Math.max(
    1,
    Math.round((startOfDay(effectiveEnd).getTime() - startOfDay(draftStart).getTime()) / 86400000) + 1
  );

  const monthTitle = new Date(viewYear, viewMonth, 1).toLocaleDateString("en-IN", {
    month: "long",
    year: "numeric",
  });

  const canNextMonth =
    viewYear < todayStart.getFullYear() ||
    (viewYear === todayStart.getFullYear() && viewMonth < todayStart.getMonth());

  return (
    <div ref={containerRef} className="relative inline-flex items-center">
      <div className="inline-flex items-center bg-white border border-zinc-200/90 rounded-xl shadow-2xs overflow-hidden">
        <button
          type="button"
          onClick={() => stepRange(-1)}
          title="Previous period"
          className="px-2.5 py-2 text-zinc-500 hover:text-zinc-950 hover:bg-zinc-50 border-r border-zinc-100 cursor-pointer transition-colors"
        >
          <ChevronLeft size={14} />
        </button>

        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="px-3.5 py-1.5 flex items-center gap-2 text-xs font-semibold text-zinc-900 hover:bg-zinc-50/80 cursor-pointer transition-colors"
        >
          <Calendar size={14} className="text-[#E46254] shrink-0" />
          <span className="whitespace-nowrap">{value.label}</span>
          <ChevronDown size={13} className={`text-zinc-400 transition-transform ${open ? "rotate-180" : ""}`} />
        </button>

        <button
          type="button"
          disabled={!canStepForward}
          onClick={() => stepRange(1)}
          title="Next period"
          className="px-2.5 py-2 text-zinc-500 hover:text-zinc-950 hover:bg-zinc-50 border-l border-zinc-100 cursor-pointer transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
        >
          <ChevronRight size={14} />
        </button>
      </div>

      {open && (
        <div className="absolute left-0 top-full mt-2 z-50 bg-white border border-zinc-200 rounded-2xl shadow-xl overflow-hidden flex flex-col sm:flex-row w-[310px] sm:w-[480px]">
          {/* Quick Presets Rail */}
          <div className="sm:w-40 border-b sm:border-b-0 sm:border-r border-zinc-100 bg-[#FCFBFA] p-2.5 flex sm:flex-col gap-1 overflow-x-auto">
            <span className="hidden sm:block px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-zinc-400">
              Quick Select
            </span>
            {PRESET_OPTIONS.map((opt) => {
              const active = value.presetId === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    onChange(createDateRangePreset(opt.id));
                    setOpen(false);
                  }}
                  className={`px-2.5 py-1.5 rounded-lg text-left text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                    active
                      ? "bg-[#E46254]/10 text-[#C85346]"
                      : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {/* Interactive Month Calendar */}
          <div className="flex-1 p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => {
                  const prev = new Date(viewYear, viewMonth - 1, 1);
                  setViewYear(prev.getFullYear());
                  setViewMonth(prev.getMonth());
                }}
                className="p-1.5 rounded-lg border border-zinc-200 text-zinc-600 hover:bg-zinc-50 cursor-pointer"
              >
                <ChevronLeft size={13} />
              </button>
              <span className="text-xs font-bold text-zinc-950">{monthTitle}</span>
              <button
                type="button"
                disabled={!canNextMonth}
                onClick={() => {
                  const next = new Date(viewYear, viewMonth + 1, 1);
                  setViewYear(next.getFullYear());
                  setViewMonth(next.getMonth());
                }}
                className="p-1.5 rounded-lg border border-zinc-200 text-zinc-600 hover:bg-zinc-50 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
              >
                <ChevronRight size={13} />
              </button>
            </div>

            <div className="grid grid-cols-7 gap-1 text-center">
              {WEEK_HEADERS.map((w) => (
                <div key={w} className="text-[10px] font-bold text-zinc-400 py-1">
                  {w}
                </div>
              ))}
              {calendarCells.map((cell, idx) => {
                if (!cell.date) return <div key={`empty_${idx}`} className="h-8" />;
                const day = cell.date;
                const isFuture = day > todayStart;
                const isStart = isSameCalendarDay(day, draftStart);
                const isEnd = isSameCalendarDay(day, effectiveEnd);
                const inRange = day > draftStart && day < effectiveEnd;

                return (
                  <button
                    key={day.toISOString()}
                    type="button"
                    disabled={isFuture}
                    onClick={() => handleDayClick(day)}
                    onDoubleClick={() => applyCustomRange(day, day)}
                    onMouseEnter={() => {
                      if (!draftEnd) setHoverDay(day);
                    }}
                    onMouseLeave={() => setHoverDay(null)}
                    className={`h-8 rounded-lg text-xs font-semibold tabular-nums transition-colors ${
                      isFuture
                        ? "text-zinc-300 cursor-not-allowed"
                        : isStart || isEnd
                        ? "bg-[#E46254] text-white cursor-pointer font-bold"
                        : inRange
                        ? "bg-[#E46254]/12 text-[#C85346] cursor-pointer"
                        : "text-zinc-700 hover:bg-zinc-100 cursor-pointer"
                    }`}
                  >
                    {day.getDate()}
                  </button>
                );
              })}
            </div>

            <div className="pt-2 border-t border-zinc-100 flex items-center justify-between gap-2">
              <span className="text-[11px] text-zinc-500">
                {draftEnd
                  ? `${formatShortDate(draftStart)} – ${formatShortDate(draftEnd)} (${draftDaysCount}d)`
                  : `Pick end date or click Apply (${formatShortDate(draftStart)})`}
              </span>
              <button
                type="button"
                onClick={() => applyCustomRange(draftStart, draftEnd || draftStart)}
                className="px-3.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold cursor-pointer"
              >
                Apply
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
