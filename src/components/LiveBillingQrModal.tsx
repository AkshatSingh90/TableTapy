"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import QRCode from "react-qr-code";
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  Loader2,
  Minimize2,
  QrCode,
  RefreshCw,
  ShieldCheck,
  X,
} from "lucide-react";
import { BillingPopupSurface, LiveBillingPopup } from "@/lib/liveBillingPopup";
import { getCloudApiUrl } from "@/utils/appRuntime";

interface LiveBillingQrModalProps {
  surface: BillingPopupSurface;
  restaurantId?: string | null;
  restaurantName?: string | null;
  popup: LiveBillingPopup | null;
  onActivated?: () => void;
}

interface PaidConfirmation {
  orderId: string;
  amount: number;
  planLabel: string;
  utr?: string | null;
  famTxId?: string | null;
}

export function LiveBillingQrModal({
  surface,
  restaurantName,
  popup,
  onActivated,
}: LiveBillingQrModalProps) {
  const [activePopup, setActivePopup] = useState<LiveBillingPopup | null>(popup);
  const [minimized, setMinimized] = useState(false);
  const [usePlainQr, setUsePlainQr] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [isExpired, setIsExpired] = useState(false);
  const [checkingManual, setCheckingManual] = useState(false);
  const [statusNotice, setStatusNotice] = useState("");
  const [copiedField, setCopiedField] = useState("");
  const [paidInfo, setPaidInfo] = useState<PaidConfirmation | null>(null);
  const [dismissedOrderId, setDismissedOrderId] = useState<string | null>(null);

  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastOrderIdRef = useRef<string | null>(null);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const schedulePaidAutoClose = useCallback(
    (conf: PaidConfirmation) => {
      stopPolling();
      setPaidInfo(conf);
      setMinimized(false);
      onActivated?.();
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
      closeTimerRef.current = setTimeout(() => {
        setPaidInfo(null);
        setActivePopup(null);
        lastOrderIdRef.current = null;
      }, 2800);
    },
    [onActivated, stopPolling]
  );

  const checkOrderStatus = useCallback(
    async (orderId: string, manual = false) => {
      if (!orderId) return;
      if (manual) {
        setCheckingManual(true);
        setStatusNotice("");
      }
      try {
        const url = getCloudApiUrl(
          `/api/billing/status?orderId=${encodeURIComponent(orderId)}${manual ? "&manual=1" : ""}`
        );
        const res = await fetch(url, { cache: "no-store" });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json?.ok) {
          if (manual) setStatusNotice(json?.error || "Could not check payment status yet.");
          return;
        }

        if (json.status === "PAID") {
          schedulePaidAutoClose({
            orderId: json.orderId || orderId,
            amount: Number(json.amount || activePopup?.amount || 0),
            planLabel: json.planLabel || activePopup?.planLabel || "TableTapy Active",
            utr: json.utr || null,
            famTxId: json.famTxId || null,
          });
          return;
        }

        if (json.status === "CANCELLED") {
          stopPolling();
          setActivePopup(null);
          lastOrderIdRef.current = null;
          return;
        }

        if (json.status === "EXPIRED") {
          setIsExpired(true);
        }

        if (manual) {
          if (json.pollWarning) {
            setStatusNotice(`Check note: ${json.pollWarning}`);
          } else {
            setStatusNotice("No matching credit email received yet. Wait 5–10s after paying and tap Check Now.");
          }
        }
      } catch {
        if (manual) setStatusNotice("Network issue checking payment confirmation.");
      } finally {
        if (manual) setCheckingManual(false);
      }
    },
    [activePopup?.amount, activePopup?.planLabel, schedulePaidAutoClose, stopPolling]
  );

  // Sync incoming Realtime `popup` prop cleanly
  useEffect(() => {
    if (popup && popup.orderId !== dismissedOrderId) {
      const isNewOrder = lastOrderIdRef.current !== popup.orderId;
      lastOrderIdRef.current = popup.orderId;
      setActivePopup(popup);
      if (isNewOrder) {
        setPaidInfo(null);
        setMinimized(false);
        setUsePlainQr(false);
        setStatusNotice("");
        setIsExpired(new Date(popup.expiresAt).getTime() <= Date.now());
      }
      return;
    }

    // If Supabase cleared liveBillingPopup while we were displaying it, verify whether PAID or CANCELLED
    if (!popup && activePopup && !paidInfo) {
      void checkOrderStatus(activePopup.orderId, false);
    }
  }, [popup, activePopup, paidInfo, dismissedOrderId, checkOrderStatus]);

  useEffect(() => {
    return () => {
      stopPolling();
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    };
  }, [stopPolling]);

  // Live 5-minute countdown + 4.5s Gmail status polling while modal is open
  useEffect(() => {
    stopPolling();
    if (!activePopup || paidInfo) {
      setSecondsLeft(0);
      return;
    }

    const updateTimer = () => {
      const rem = Math.max(0, Math.floor((new Date(activePopup.expiresAt).getTime() - Date.now()) / 1000));
      setSecondsLeft(rem);
      if (rem <= 0) {
        setIsExpired(true);
      }
    };

    updateTimer();
    const countdown = setInterval(updateTimer, 1000);

    // Poll every 4.5s while active; stop auto-poll only after expiry (manual button remains active)
    if (new Date(activePopup.expiresAt).getTime() > Date.now()) {
      pollTimerRef.current = setInterval(() => {
        void checkOrderStatus(activePopup.orderId, false);
      }, 4500);
    }

    return () => {
      clearInterval(countdown);
      stopPolling();
    };
  }, [activePopup, paidInfo, checkOrderStatus, stopPolling]);

  const handleCopy = (field: string, value: string) => {
    navigator.clipboard?.writeText(value)?.catch?.(() => {});
    setCopiedField(field);
    setTimeout(() => setCopiedField(""), 1800);
  };

  if (!activePopup && !paidInfo) return null;

  const mins = String(Math.floor(secondsLeft / 60)).padStart(2, "0");
  const secs = String(secondsLeft % 60).padStart(2, "0");
  const qrValue = usePlainQr
    ? activePopup?.plainQrValue || `upi://pay?pa=${activePopup?.upiId || "8073459074@fam"}&pn=Tabletapy&cu=INR`
    : activePopup?.upiLink || "";

  // Compact minimized pill (prevents blocking POS counter billing during rush)
  if (minimized && activePopup && !paidInfo) {
    return (
      <button
        type="button"
        onClick={() => setMinimized(false)}
        className="fixed bottom-5 right-5 z-[90] flex items-center gap-2.5 px-4 py-2.5 rounded-2xl bg-zinc-950 hover:bg-black text-white shadow-2xl border border-zinc-800 cursor-pointer transition-transform active:scale-95"
      >
        <span className="w-2 h-2 rounded-full bg-[#E46254] animate-pulse shrink-0" />
        <QrCode size={15} className="text-[#E46254] shrink-0" />
        <span className="text-xs font-bold">
          Pay ₹{activePopup.amount.toFixed(2)} ({activePopup.planLabel})
        </span>
        {!isExpired && (
          <span className="px-1.5 py-0.5 rounded-md bg-white/10 font-mono text-[11px] font-bold">
            {mins}:{secs}
          </span>
        )}
      </button>
    );
  }

  return (
    <div className="fixed inset-0 z-[100] bg-black/55 backdrop-blur-[3px] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-3xl border border-zinc-200 shadow-2xl overflow-hidden text-zinc-900">
        {paidInfo ? (
          <div className="p-7 text-center space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-emerald-50 text-emerald-600 border border-emerald-200 flex items-center justify-center mx-auto">
              <CheckCircle2 size={28} />
            </div>
            <div>
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10.5px] font-bold uppercase tracking-wider">
                Payment Verified
              </span>
              <h2 className="text-xl font-bold text-zinc-950 mt-2">
                ₹{paidInfo.amount.toFixed(2)} Received
              </h2>
              <p className="text-xs text-zinc-500 mt-1">
                {restaurantName || "Your restaurant"} is now active on{" "}
                <strong className="text-zinc-800">{paidInfo.planLabel}</strong>. Closing automatically…
              </p>
            </div>
            {(paidInfo.utr || paidInfo.orderId) && (
              <div className="rounded-2xl bg-[#FCFBFA] border border-zinc-200/80 p-3.5 text-left space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-zinc-400">Ref</span>
                  <span className="font-mono font-bold text-zinc-800">{paidInfo.orderId}</span>
                </div>
                {paidInfo.utr && (
                  <div className="flex justify-between">
                    <span className="text-zinc-400">UTR</span>
                    <span className="font-mono font-semibold text-zinc-800">{paidInfo.utr}</span>
                  </div>
                )}
              </div>
            )}
          </div>
        ) : activePopup ? (
          <>
            {/* Top Header */}
            <div className="px-5 py-4 bg-[#FCFBFA] border-b border-zinc-100 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <CreditCard size={13} className="text-[#E46254]" />
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#C86256]">
                    {activePopup.planLabel} · {activePopup.durationDays}d
                  </span>
                </div>
                <h2 className="text-[16px] font-bold text-zinc-950 truncate mt-0.5">
                  {restaurantName || "TableTapy Plan Activation"}
                </h2>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {!isExpired ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[11.5px] font-mono font-bold">
                    <Clock size={11} />
                    <span>
                      {mins}:{secs}
                    </span>
                  </span>
                ) : (
                  <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-rose-50 border border-rose-200 text-rose-700 text-[11px] font-bold">
                    Timer Ended
                  </span>
                )}

                <button
                  type="button"
                  onClick={() => setMinimized(true)}
                  title={surface === "POS" ? "Minimize while billing" : "Minimize popup"}
                  className="p-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-100 text-zinc-500 hover:text-zinc-800 cursor-pointer"
                >
                  <Minimize2 size={14} />
                </button>
              </div>
            </div>

            {/* Body */}
            <div className="p-5 sm:p-6 space-y-4">
              {isExpired ? (
                <div className="rounded-2xl bg-[#FCFBFA] border border-zinc-200 p-5 text-center space-y-3">
                  <p className="text-sm font-bold text-zinc-900">5-Minute Payment Window Ended</p>
                  <p className="text-xs text-zinc-500 leading-relaxed">
                    Already paid <strong>₹{activePopup.amount.toFixed(2)}</strong>? Tap{" "}
                    <strong>Check Payment Status</strong> below (30-min recovery active) — otherwise dismiss and ask TableTapy to resend.
                  </p>
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => void checkOrderStatus(activePopup.orderId, true)}
                      disabled={checkingManual}
                      className="flex-1 py-2.5 px-3 rounded-xl bg-[#E46254] hover:bg-[#d55446] text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      {checkingManual ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
                      <span>Check Payment Status</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDismissedOrderId(activePopup.orderId);
                        setActivePopup(null);
                      }}
                      className="px-3.5 py-2.5 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-600 cursor-pointer flex items-center gap-1"
                    >
                      <X size={13} />
                      <span>Close</span>
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {/* Amount Banner */}
                  <div className="flex items-center justify-between px-4 py-3 rounded-2xl bg-zinc-950 text-white">
                    <div>
                      <p className="text-[10.5px] uppercase tracking-wider text-zinc-400 font-semibold">
                        Scan &amp; Pay Exact Amount
                      </p>
                      <p className="text-2xl font-black font-mono tabular-nums tracking-tight">
                        ₹{activePopup.amount.toFixed(2)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopy("amount", activePopup.amount.toFixed(2))}
                      className="px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedField === "amount" ? (
                        <Check size={12} className="text-emerald-400" />
                      ) : (
                        <Copy size={12} />
                      )}
                      <span>{copiedField === "amount" ? "Copied" : "Copy ₹"}</span>
                    </button>
                  </div>

                  {/* QR Code */}
                  <div className="flex flex-col items-center">
                    <div className="p-3.5 rounded-2xl bg-white border-2 border-zinc-100 shadow-xs">
                      <QRCode value={qrValue} size={188} />
                    </div>

                    <button
                      type="button"
                      onClick={() => setUsePlainQr((v) => !v)}
                      className="mt-2.5 text-[11px] font-semibold text-zinc-500 hover:text-zinc-900 underline underline-offset-2 cursor-pointer"
                    >
                      {usePlainQr
                        ? "Using Plain UPI QR (enter amount manually) · Switch back"
                        : "Scanner showing bank limit? Switch to Plain UPI QR"}
                    </button>
                  </div>

                  {/* Copy UPI ID + Banking Name Note */}
                  <div className="rounded-2xl bg-[#FCFBFA] border border-zinc-200/80 p-3 space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-zinc-500">UPI ID</span>
                      <button
                        type="button"
                        onClick={() => handleCopy("upi", activePopup.upiId)}
                        className="inline-flex items-center gap-1.5 font-mono font-bold text-zinc-900 hover:text-black cursor-pointer"
                      >
                        <span>{activePopup.upiId}</span>
                        {copiedField === "upi" ? (
                          <Check size={12} className="text-emerald-600" />
                        ) : (
                          <Copy size={12} className="text-zinc-400" />
                        )}
                      </button>
                    </div>
                    <div className="flex items-center gap-1.5 text-[11px] text-zinc-500 pt-1 border-t border-zinc-200/60">
                      <ShieldCheck size={12} className="text-emerald-600 shrink-0" />
                      <span>
                        Verified name shows as <strong className="text-zinc-800">Akshat (Tabletapy)</strong>
                      </span>
                    </div>
                  </div>

                  {/* Footer Listener + Manual Trigger */}
                  <div className="pt-1 border-t border-zinc-100 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-[11.5px] text-zinc-500">
                      <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                      <span>Waiting for UPI confirmation…</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void checkOrderStatus(activePopup.orderId, true)}
                      disabled={checkingManual}
                      className="px-3 py-1.5 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-[11.5px] font-semibold text-zinc-700 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      {checkingManual ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
                      <span>Check Now</span>
                    </button>
                  </div>
                </>
              )}

              {statusNotice && (
                <p className="text-[11.5px] text-center font-medium text-zinc-700 bg-zinc-100 rounded-xl px-3 py-2">
                  {statusNotice}
                </p>
              )}
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
