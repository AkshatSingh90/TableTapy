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
  onClearPopup?: (orderId: string, paid: boolean) => void;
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
  onClearPopup,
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

  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastOrderIdRef = useRef<string | null>(null);
  const closedOrderIdsRef = useRef<Set<string>>(new Set());

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const markOrderClosed = useCallback((orderId?: string | null) => {
    if (orderId) {
      closedOrderIdsRef.current.add(orderId);
    }
  }, []);

  const schedulePaidAutoClose = useCallback(
    (conf: PaidConfirmation) => {
      stopPolling();
      markOrderClosed(conf.orderId);
      setPaidInfo(conf);
      setMinimized(false);
      onClearPopup?.(conf.orderId, true);
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
      closeTimerRef.current = setTimeout(() => {
        setPaidInfo(null);
        setActivePopup(null);
        lastOrderIdRef.current = null;
      }, 2600);
    },
    [markOrderClosed, onClearPopup, stopPolling]
  );

  const checkOrderStatus = useCallback(
    async (orderId: string, manual = false) => {
      if (!orderId || closedOrderIdsRef.current.has(orderId)) return;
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
          if (manual) setStatusNotice(json?.error || "Could not verify payment status yet.");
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
          markOrderClosed(orderId);
          setActivePopup(null);
          lastOrderIdRef.current = null;
          onClearPopup?.(orderId, false);
          return;
        }

        if (json.status === "EXPIRED") {
          setIsExpired(true);
        }

        if (manual) {
          if (json.pollWarning) {
            setStatusNotice(`Check note: ${json.pollWarning}`);
          } else {
            setStatusNotice("No payment credit seen since this QR opened. If you just paid, wait 5–10s and tap Check Now.");
          }
        }
      } catch {
        if (manual) setStatusNotice("Network issue checking payment confirmation.");
      } finally {
        if (manual) setCheckingManual(false);
      }
    },
    [activePopup?.amount, activePopup?.planLabel, markOrderClosed, onClearPopup, schedulePaidAutoClose, stopPolling]
  );

  // Sync incoming Realtime or parent-updated `popup` prop strictly without reopening closed orders
  useEffect(() => {
    if (popup && !closedOrderIdsRef.current.has(popup.orderId)) {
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

    if (!popup && activePopup && !paidInfo) {
      if (closedOrderIdsRef.current.has(activePopup.orderId)) {
        setActivePopup(null);
        lastOrderIdRef.current = null;
      } else {
        void checkOrderStatus(activePopup.orderId, false);
      }
    }
  }, [popup, activePopup, paidInfo, checkOrderStatus]);

  useEffect(() => {
    return () => {
      stopPolling();
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    };
  }, [stopPolling]);

  // Live 5-minute countdown + 4.5s Gmail status polling while active
  useEffect(() => {
    stopPolling();
    if (!activePopup || paidInfo || closedOrderIdsRef.current.has(activePopup.orderId)) {
      setSecondsLeft(0);
      return;
    }

    const updateTimer = () => {
      const rem = Math.max(0, Math.floor((new Date(activePopup.expiresAt).getTime() - Date.now()) / 1000));
      setSecondsLeft(rem);
      if (rem <= 0) {
        setIsExpired(true);
        stopPolling();
      }
    };

    updateTimer();
    const countdown = setInterval(updateTimer, 1000);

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

  // Compact floating pill when minimized (never blocks POS counter billing)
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
      <div className="w-full max-w-2xl bg-white rounded-3xl border border-zinc-200/90 shadow-2xl overflow-hidden text-zinc-900">
        {paidInfo ? (
          <div className="p-8 text-center space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-emerald-50 text-emerald-600 border border-emerald-200 flex items-center justify-center mx-auto">
              <CheckCircle2 size={28} />
            </div>
            <div>
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10.5px] font-bold uppercase tracking-wider">
                Payment Confirmed
              </span>
              <h2 className="text-xl font-bold text-zinc-950 mt-2">
                ₹{paidInfo.amount.toFixed(2)} Received · Subscription Active
              </h2>
              <p className="text-xs text-zinc-500 mt-1">
                {restaurantName || "Your restaurant"} is now active on{" "}
                <strong className="text-zinc-800">{paidInfo.planLabel}</strong>.
              </p>
            </div>
            {(paidInfo.utr || paidInfo.orderId) && (
              <div className="max-w-xs mx-auto rounded-2xl bg-[#FCFBFA] border border-zinc-200/80 p-3.5 text-left space-y-1.5 text-xs">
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
            {/* Top Bar */}
            <div className="px-6 py-4 bg-[#FCFBFA] border-b border-zinc-100 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-[#E46254]/10 text-[#E46254] flex items-center justify-center shrink-0">
                  <CreditCard size={16} />
                </div>
                <div className="min-w-0">
                  <h2 className="text-[15px] font-bold text-zinc-950 truncate leading-tight">
                    {restaurantName || "TableTapy Subscription"}
                  </h2>
                  <p className="text-[11.5px] font-medium text-zinc-500 truncate">
                    {activePopup.planLabel} · {activePopup.durationDays} days validity
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {!isExpired ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-xs font-mono font-bold">
                    <Clock size={12} />
                    <span>
                      {mins}:{secs}
                    </span>
                  </span>
                ) : (
                  <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-rose-50 border border-rose-200 text-rose-700 text-[11px] font-bold">
                    Expired
                  </span>
                )}

                <button
                  type="button"
                  onClick={() => setMinimized(true)}
                  title={surface === "POS" ? "Minimize while billing" : "Minimize"}
                  className="p-1.5 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-100 text-zinc-500 hover:text-zinc-900 cursor-pointer"
                >
                  <Minimize2 size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    markOrderClosed(activePopup.orderId);
                    stopPolling();
                    setActivePopup(null);
                    onClearPopup?.(activePopup.orderId, false);
                  }}
                  title="Close"
                  className="p-1.5 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-100 text-zinc-500 hover:text-zinc-900 cursor-pointer"
                >
                  <X size={14} />
                </button>
              </div>
            </div>

            {/* Body */}
            {isExpired ? (
              <div className="p-7 text-center space-y-4">
                <p className="text-sm font-bold text-zinc-950">5-Minute QR Session Ended</p>
                <p className="text-xs text-zinc-500 max-w-md mx-auto leading-relaxed">
                  Only if you already sent <strong>₹{activePopup.amount.toFixed(2)}</strong> during this session, click{" "}
                  <strong>Check Payment Status</strong> below. Otherwise close and request a fresh QR.
                </p>
                <div className="flex items-center justify-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => void checkOrderStatus(activePopup.orderId, true)}
                    disabled={checkingManual}
                    className="px-4 py-2.5 rounded-xl bg-[#E46254] hover:bg-[#d55446] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {checkingManual ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
                    <span>Check Payment Status</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      markOrderClosed(activePopup.orderId);
                      setActivePopup(null);
                      onClearPopup?.(activePopup.orderId, false);
                    }}
                    className="px-4 py-2.5 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-700 cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
                {statusNotice && (
                  <p className="text-[11.5px] font-medium text-zinc-700 bg-zinc-100 rounded-xl px-3.5 py-2 max-w-md mx-auto">
                    {statusNotice}
                  </p>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-12">
                {/* Left Column: Crisp Scan QR */}
                <div className="md:col-span-5 p-6 bg-white flex flex-col items-center justify-center border-b md:border-b-0 md:border-r border-zinc-100">
                  <div className="p-3.5 rounded-2xl bg-white border-2 border-zinc-100 shadow-xs">
                    <QRCode value={qrValue} size={172} />
                  </div>
                  <p className="mt-3 text-[11px] font-semibold text-zinc-700 text-center">
                    Scan with GPay, PhonePe or Paytm
                  </p>
                  <button
                    type="button"
                    onClick={() => setUsePlainQr((v) => !v)}
                    className="mt-1.5 text-[11px] font-medium text-zinc-500 hover:text-zinc-900 underline underline-offset-2 cursor-pointer"
                  >
                    {usePlainQr ? "Switch to Amount-Locked QR" : "Bank limit warning? Use Open QR"}
                  </button>
                </div>

                {/* Right Column: Amount, Copy UPI, Status */}
                <div className="md:col-span-7 p-6 bg-[#FCFBFA] flex flex-col justify-between gap-4">
                  <div className="space-y-3.5">
                    <div className="flex items-center justify-between px-4 py-3 rounded-2xl bg-zinc-950 text-white">
                      <div>
                        <p className="text-[10px] uppercase tracking-wider text-zinc-400 font-semibold">
                          Exact Payable Amount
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

                    <div className="rounded-2xl bg-white border border-zinc-200/90 p-3.5 space-y-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-zinc-500 font-medium">Or pay UPI ID</span>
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
                      <div className="flex items-center gap-1.5 text-[11px] text-zinc-500 pt-2 border-t border-zinc-100">
                        <ShieldCheck size={13} className="text-emerald-600 shrink-0" />
                        <span>
                          Verified name: <strong className="text-zinc-800">Akshat (Tabletapy)</strong>
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-zinc-200/70">
                      <div className="flex items-center gap-2 text-[11.5px] font-medium text-zinc-600">
                        <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                        <span>Listening for confirmation…</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void checkOrderStatus(activePopup.orderId, true)}
                        disabled={checkingManual}
                        className="px-3 py-1.5 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-[11.5px] font-semibold text-zinc-800 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        {checkingManual ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
                        <span>Check Now</span>
                      </button>
                    </div>
                    {statusNotice && (
                      <p className="text-[11px] font-medium text-zinc-700 bg-zinc-200/70 rounded-xl px-3 py-1.5">
                        {statusNotice}
                      </p>
                    )}
                  </div>
                </div>
              </div>
            )}
          </>
        ) : null}
      </div>
    </div>
  );
}
