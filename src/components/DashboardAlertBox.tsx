"use client";

import React, { useEffect, useRef, useState } from "react";
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from "lucide-react";
import {
  AlertVariant,
  DASHBOARD_ALERT_DISMISS_EVENT,
  DASHBOARD_ALERT_EVENT,
  DashboardAlertEventDetail,
  LOW_STOCK_DISMISSED_PREFIX,
} from "@/utils/toastAlert";

const VARIANT_STYLES: Record<
  AlertVariant,
  {
    label: string;
    border: string;
    accent: string;
    iconColor: string;
    Icon: React.ComponentType<{ size?: number; className?: string }>;
  }
> = {
  success: {
    label: "Done",
    border: "border-emerald-200/90",
    accent: "bg-emerald-500",
    iconColor: "text-emerald-600",
    Icon: CheckCircle2,
  },
  warning: {
    label: "Notice",
    border: "border-amber-200/90",
    accent: "bg-amber-500",
    iconColor: "text-amber-600",
    Icon: AlertTriangle,
  },
  error: {
    label: "Error",
    border: "border-rose-200/90",
    accent: "bg-rose-500",
    iconColor: "text-rose-600",
    Icon: AlertCircle,
  },
  info: {
    label: "Update",
    border: "border-zinc-200/90",
    accent: "bg-[#E46254]",
    iconColor: "text-[#E46254]",
    Icon: Info,
  },
};

export function DashboardAlertBox() {
  const [alerts, setAlerts] = useState<DashboardAlertEventDetail[]>([]);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const clearTimer = (id: string) => {
    const existingTimer = timersRef.current.get(id);
    if (existingTimer) {
      clearTimeout(existingTimer);
      timersRef.current.delete(id);
    }
  };

  const dismissAlert = (alert: DashboardAlertEventDetail, byUserClick = false) => {
    clearTimer(alert.id);

    // Record explicit user dismissal of persistent low-stock alerts so they stay hidden until stock changes
    if (byUserClick && alert.meta?.type === "LOW_STOCK" && alert.meta.restaurantId) {
      try {
        const key = `${LOW_STOCK_DISMISSED_PREFIX}${alert.meta.restaurantId}`;
        const raw = sessionStorage.getItem(key);
        const map: Record<string, number> = raw ? JSON.parse(raw) : {};
        for (const it of alert.meta.items) {
          map[it.id] = it.stock;
        }
        sessionStorage.setItem(key, JSON.stringify(map));
      } catch {}
    }

    setAlerts((prev) => prev.filter((a) => a.id !== alert.id));
  };

  useEffect(() => {
    const handleAlert = (event: Event) => {
      const detail = (event as CustomEvent<DashboardAlertEventDetail>).detail;
      if (!detail || !detail.message) return;

      clearTimer(detail.id);

      setAlerts((prev) => {
        const filtered = prev.filter(
          (a) => a.id !== detail.id && (!detail.alertKey || a.alertKey !== detail.alertKey) && a.message !== detail.message
        );
        return [...filtered, detail].slice(-4);
      });

      // Only auto-dismiss transient toasts when durationMs > 0; durationMs === 0 stays until user presses X
      if (detail.durationMs > 0) {
        const timer = setTimeout(() => {
          dismissAlert(detail, false);
        }, detail.durationMs);
        timersRef.current.set(detail.id, timer);
      }
    };

    const handleDismissByKey = (event: Event) => {
      const key = (event as CustomEvent<{ alertKey: string }>).detail?.alertKey;
      if (!key) return;
      clearTimer(key);
      setAlerts((prev) => prev.filter((a) => a.alertKey !== key && a.id !== key));
    };

    window.addEventListener(DASHBOARD_ALERT_EVENT, handleAlert);
    window.addEventListener(DASHBOARD_ALERT_DISMISS_EVENT, handleDismissByKey);
    return () => {
      window.removeEventListener(DASHBOARD_ALERT_EVENT, handleAlert);
      window.removeEventListener(DASHBOARD_ALERT_DISMISS_EVENT, handleDismissByKey);
      timersRef.current.forEach((t) => clearTimeout(t));
      timersRef.current.clear();
    };
  }, []);

  if (alerts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed bottom-5 right-5 z-[140] flex flex-col gap-2.5 w-[calc(100vw-2rem)] max-w-sm pointer-events-none print:hidden"
    >
      {alerts.map((alert) => {
        const cfg = VARIANT_STYLES[alert.variant] || VARIANT_STYLES.info;
        const Icon = cfg.Icon;

        return (
          <div
            key={alert.id}
            role="alert"
            className={`pointer-events-auto relative overflow-hidden bg-white border ${cfg.border} rounded-2xl shadow-[0_14px_38px_-10px_rgba(0,0,0,0.16)] p-3.5 pl-4 flex items-start gap-3 animate-in fade-in slide-in-from-bottom-2 duration-200`}
          >
            <div className={`absolute left-0 top-0 bottom-0 w-1 ${cfg.accent}`} />

            <Icon size={17} className={`${cfg.iconColor} shrink-0 mt-0.5`} />

            <div className="flex-1 min-w-0">
              <span className="text-[10.5px] font-bold uppercase tracking-wider text-zinc-400 block leading-none mb-1">
                {alert.meta?.type === "LOW_STOCK" ? "Low Stock Alert" : cfg.label}
              </span>
              <p className="text-[12.5px] font-semibold text-zinc-800 leading-snug break-words">
                {alert.message}
              </p>
            </div>

            <button
              type="button"
              onClick={() => dismissAlert(alert, true)}
              aria-label="Close alert"
              className="p-1 -mr-1 -mt-1 rounded-lg text-zinc-400 hover:text-zinc-800 hover:bg-zinc-100 transition-colors cursor-pointer shrink-0"
            >
              <X size={15} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
