"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import QRCode from "react-qr-code";
import {
  CheckCircle2,
  Clock,
  Copy,
  Check,
  ExternalLink,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  AlertCircle,
  XCircle,
} from "lucide-react";

interface CheckoutSessionData {
  linkStatus: "OPEN" | "PAID" | "CANCELLED";
  link?: {
    id: string;
    token: string;
    plan_id: string;
    plan_label: string;
    duration_days: number;
    amount: number;
    status: string;
    paid_at?: string | null;
  };
  restaurant?: {
    id: string;
    name: string;
    slug: string;
  } | null;
  order?: {
    order_id: string;
    base_amount: number;
    amount: number;
    status: "PENDING" | "PAID" | "EXPIRED" | "CANCELLED";
    late_payment?: boolean;
    expires_at: string;
    paid_at?: string | null;
    transaction_id?: string | null;
  } | null;
  transaction?: {
    utr?: string | null;
    fam_tx_id?: string | null;
    sender?: string | null;
    received_at?: string | null;
  } | null;
  upiLink?: string;
  gpayLink?: string;
  upiId?: string;
}

export default function HostedSubscriptionPayPage() {
  const params = useParams<{ token: string }>();
  const token = String(params?.token || "").trim();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [session, setSession] = useState<CheckoutSessionData | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number>(0);
  const [checkingManual, setCheckingManual] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string>("");
  const [copiedField, setCopiedField] = useState<string>("");
  const [usePlainQr, setUsePlainQr] = useState(false);

  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const initSession = useCallback(async (forceNew = false) => {
    if (!token) return;
    setLoading(true);
    setError("");
    setStatusNotice("");
    try {
      const res = await fetch("/api/billing/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, forceNew }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) {
        setError(json?.error || "Unable to open this payment link.");
        setSession(null);
      } else {
        setSession(json);
      }
    } catch {
      setError("Network error loading payment session. Please retry.");
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void initSession(false);
    return () => stopPolling();
  }, [initSession, stopPolling]);

  const checkStatusOnce = useCallback(
    async (manual = false) => {
      const orderId = session?.order?.order_id;
      if (!orderId && !token) return;
      if (manual) {
        setCheckingManual(true);
        setStatusNotice("");
      }

      try {
        const qs = new URLSearchParams();
        if (orderId) qs.set("orderId", orderId);
        else qs.set("token", token);
        if (manual) qs.set("manual", "1");

        const res = await fetch(`/api/billing/status?${qs.toString()}`, { cache: "no-store" });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json?.ok) {
          if (manual) setStatusNotice(json?.error || "Could not verify payment status yet.");
          return;
        }

        setSession((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            linkStatus: json.status === "PAID" ? "PAID" : prev.linkStatus,
            order: prev.order
              ? {
                  ...prev.order,
                  status: json.status,
                  late_payment: json.latePayment,
                  paid_at: json.paidAt,
                  transaction_id: json.transactionId,
                }
              : prev.order,
            transaction:
              json.utr || json.famTxId || json.sender
                ? {
                    utr: json.utr,
                    fam_tx_id: json.famTxId,
                    sender: json.sender,
                  }
                : prev.transaction,
          };
        });

        if (json.status === "PAID" || json.status === "EXPIRED" || json.status === "CANCELLED") {
          stopPolling();
        }

        if (manual) {
          if (json.status === "PAID") {
            setStatusNotice("Payment confirmed and subscription activated!");
          } else if (json.pollWarning) {
            setStatusNotice(`Check note: ${json.pollWarning}`);
          } else {
            setStatusNotice(
              "No matching payment credit seen yet. If you just paid, wait 5–10 seconds and tap Check Payment Status again."
            );
          }
        }
      } catch {
        if (manual) setStatusNotice("Connection issue while checking Gmail status.");
      } finally {
        if (manual) setCheckingManual(false);
      }
    },
    [session?.order?.order_id, token, stopPolling]
  );

  // Live 5-minute countdown + 4.5s background polling while PENDING
  useEffect(() => {
    stopPolling();
    const order = session?.order;
    if (!order || session?.linkStatus === "PAID" || order.status !== "PENDING") {
      setSecondsLeft(0);
      return;
    }

    const updateTimer = () => {
      const rem = Math.max(0, Math.floor((new Date(order.expires_at).getTime() - Date.now()) / 1000));
      setSecondsLeft(rem);
      if (rem <= 0) {
        stopPolling();
        void checkStatusOnce(false);
      }
    };

    updateTimer();
    const countdown = setInterval(updateTimer, 1000);
    pollTimerRef.current = setInterval(() => {
      void checkStatusOnce(false);
    }, 4500);

    return () => {
      clearInterval(countdown);
      stopPolling();
    };
  }, [session?.order?.order_id, session?.order?.status, session?.order?.expires_at, session?.linkStatus, checkStatusOnce, stopPolling]);

  const handleCopy = (label: string, val: string) => {
    navigator.clipboard?.writeText(val);
    setCopiedField(label);
    setTimeout(() => setCopiedField(""), 2000);
  };

  const mins = String(Math.floor(secondsLeft / 60)).padStart(2, "0");
  const secs = String(secondsLeft % 60).padStart(2, "0");

  const order = session?.order;
  const link = session?.link;
  const isPaid = session?.linkStatus === "PAID" || order?.status === "PAID";
  const isCancelled = session?.linkStatus === "CANCELLED" || order?.status === "CANCELLED";
  const isExpired = !isPaid && !isCancelled && order?.status === "EXPIRED";
  const payableAmount = Number(order?.amount ?? link?.amount ?? 0);
  const baseAmount = Number(order?.base_amount ?? link?.amount ?? 0);
  const hasUniquePaise = Math.abs(payableAmount - baseAmount) >= 0.005;

  return (
    <main className="min-h-screen bg-[#FCFBFC] text-zinc-900 flex flex-col items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-md space-y-4">
        <div className="flex items-center justify-between px-1">
          <Link href="/" className="flex items-center gap-2">
            <img
              src="/logo-header.png"
              alt="TableTapy"
              className="h-7 w-auto object-contain"
              style={{ imageRendering: "-webkit-optimize-contrast" }}
            />
          </Link>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white border border-zinc-200 text-[11px] font-semibold text-zinc-600">
            <ShieldCheck size={13} className="text-emerald-600" />
            <span>Direct UPI Verification</span>
          </span>
        </div>

        <div className="bg-white rounded-3xl border border-zinc-200/90 shadow-xl shadow-zinc-200/40 overflow-hidden">
          {loading ? (
            <div className="py-16 px-6 text-center space-y-3">
              <Loader2 size={28} className="animate-spin text-[#E46254] mx-auto" />
              <p className="text-xs font-semibold text-zinc-500">Preparing secure UPI checkout…</p>
            </div>
          ) : error ? (
            <div className="p-7 text-center space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 border border-rose-200 flex items-center justify-center mx-auto">
                <AlertCircle size={22} />
              </div>
              <div>
                <h1 className="text-lg font-bold text-zinc-950">Checkout Unavailable</h1>
                <p className="text-xs text-zinc-500 mt-1.5 leading-relaxed">{error}</p>
              </div>
              <button
                type="button"
                onClick={() => void initSession(false)}
                className="px-4 py-2.5 rounded-xl bg-zinc-900 hover:bg-black text-white text-xs font-semibold cursor-pointer"
              >
                Retry
              </button>
            </div>
          ) : isCancelled ? (
            <div className="p-7 text-center space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-zinc-100 text-zinc-500 border border-zinc-200 flex items-center justify-center mx-auto">
                <XCircle size={22} />
              </div>
              <div>
                <h1 className="text-lg font-bold text-zinc-950">Payment Link Cancelled</h1>
                <p className="text-xs text-zinc-500 mt-1.5">
                  This TableTapy payment link has been cancelled. Contact TableTapy for a fresh link.
                </p>
              </div>
            </div>
          ) : isPaid ? (
            <div className="p-7 text-center space-y-5">
              <div className="w-14 h-14 rounded-2xl bg-emerald-50 text-emerald-600 border border-emerald-200 flex items-center justify-center mx-auto">
                <CheckCircle2 size={28} />
              </div>
              <div>
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10.5px] font-bold uppercase tracking-wider">
                  Subscription Activated
                </span>
                <h1 className="text-xl font-bold text-zinc-950 mt-2">
                  Payment Received · ₹{payableAmount.toFixed(2)}
                </h1>
                <p className="text-xs text-zinc-500 mt-1">
                  {session?.restaurant?.name || "Your restaurant"} is now active on{" "}
                  <strong className="text-zinc-800">{link?.plan_label}</strong>.
                </p>
              </div>

              <div className="rounded-2xl bg-[#FCFBFC] border border-zinc-200/80 p-4 text-left space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-zinc-400">Order Ref</span>
                  <span className="font-mono font-bold text-zinc-800">{order?.order_id || "Confirmed"}</span>
                </div>
                {session?.transaction?.utr && (
                  <div className="flex justify-between">
                    <span className="text-zinc-400">UTR / Ref</span>
                    <span className="font-mono font-semibold text-zinc-800">{session.transaction.utr}</span>
                  </div>
                )}
                {session?.transaction?.fam_tx_id && (
                  <div className="flex justify-between">
                    <span className="text-zinc-400">FamApp TX</span>
                    <span className="font-mono text-zinc-700 truncate max-w-[190px]">
                      {session.transaction.fam_tx_id}
                    </span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-zinc-400">Validity</span>
                  <span className="font-semibold text-zinc-800">{link?.duration_days || 30} days</span>
                </div>
              </div>

              <Link
                href="/admin"
                className="w-full py-3 px-4 rounded-xl bg-[#E46254] hover:bg-[#d55446] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors shadow-xs"
              >
                <span>Open Owner Admin</span>
                <ExternalLink size={15} />
              </Link>
            </div>
          ) : (
            <>
              {/* Plan & Store Header */}
              <div className="px-6 py-5 bg-[#FCFBFC] border-b border-zinc-100 flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#C86256]">
                    {link?.plan_label || "TableTapy Subscription"}
                  </p>
                  <h1 className="text-base font-bold text-zinc-950 truncate mt-0.5">
                    {session?.restaurant?.name || "Restaurant Subscription"}
                  </h1>
                  <p className="text-[11.5px] text-zinc-500 mt-0.5">
                    {link?.duration_days || 30}-day validity · Instant activation
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-2xl font-black text-zinc-950 font-mono tabular-nums tracking-tight">
                    ₹{payableAmount.toFixed(2)}
                  </div>
                  {!isExpired ? (
                    <span className="inline-flex items-center gap-1 text-[11px] font-mono font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full mt-1">
                      <Clock size={11} />
                      <span>
                        {mins}:{secs}
                      </span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-full mt-1">
                      Session Expired
                    </span>
                  )}
                </div>
              </div>

              <div className="p-6 space-y-5">
                {hasUniquePaise && !isExpired && (
                  <div className="rounded-xl bg-amber-50/90 border border-amber-200/90 px-3.5 py-2.5 text-[11.5px] text-amber-950 leading-relaxed">
                    Pay the exact amount <strong>₹{payableAmount.toFixed(2)}</strong> (includes unique paise for instant auto-match).
                  </div>
                )}

                {isExpired ? (
                  <div className="rounded-2xl bg-zinc-50 border border-zinc-200 p-5 text-center space-y-3">
                    <p className="text-xs font-semibold text-zinc-800">
                      This 5-minute session expired.
                    </p>
                    <p className="text-[11.5px] text-zinc-500 leading-relaxed">
                      Already sent ₹{payableAmount.toFixed(2)}? Tap <strong>Check Payment Status</strong> below (30-minute recovery window). Otherwise generate a fresh QR session.
                    </p>
                    <div className="flex flex-col sm:flex-row gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => void checkStatusOnce(true)}
                        disabled={checkingManual}
                        className="flex-1 py-2.5 px-3 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-800 flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        {checkingManual ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
                        <span>Check Payment Status</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void initSession(true)}
                        className="flex-1 py-2.5 px-3 rounded-xl bg-[#E46254] hover:bg-[#d55446] text-white text-xs font-semibold cursor-pointer"
                      >
                        New Payment Session
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    {/* Scannable UPI QR Code */}
                    {session?.upiLink && (
                      <div className="flex flex-col items-center">
                        <div className="p-4 rounded-2xl bg-white border-2 border-zinc-100 shadow-xs">
                          <QRCode
                            value={
                              usePlainQr
                                ? `upi://pay?pa=${encodeURIComponent(session.upiId || "8073459074@fam")}&pn=Tabletapy&cu=INR`
                                : session.upiLink
                            }
                            size={184}
                          />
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
                    )}

                    {/* Copy UPI ID & Exact Amount (Zero-Block Fallback) */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={() => handleCopy("upi", session?.upiId || "8073459074@fam")}
                        className="py-2.5 px-3.5 rounded-xl bg-zinc-900 hover:bg-black text-white text-xs font-bold flex items-center justify-center gap-2 transition-colors shadow-xs cursor-pointer"
                      >
                        {copiedField === "upi" ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
                        <span>{copiedField === "upi" ? "UPI ID Copied" : `Copy ${session?.upiId || "8073459074@fam"}`}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCopy("amount", payableAmount.toFixed(2))}
                        className="py-2.5 px-3.5 rounded-xl bg-[#E46254] hover:bg-[#d55446] text-white text-xs font-bold flex items-center justify-center gap-2 transition-colors shadow-xs cursor-pointer"
                      >
                        {copiedField === "amount" ? <Check size={14} /> : <Copy size={14} />}
                        <span>{copiedField === "amount" ? "Amount Copied" : `Copy ₹${payableAmount.toFixed(2)}`}</span>
                      </button>
                    </div>

                    {/* Optional Mobile UPI App Trigger */}
                    {session?.upiLink && (
                      <div className="flex items-center justify-center gap-4 text-[11px] text-zinc-500">
                        <a href={session.upiLink} className="inline-flex items-center gap-1 hover:text-zinc-900 underline underline-offset-2">
                          <ExternalLink size={11} />
                          <span>Open UPI App Directly</span>
                        </a>
                        {session?.gpayLink && (
                          <a href={session.gpayLink} className="inline-flex items-center gap-1 hover:text-zinc-900 underline underline-offset-2">
                            <Smartphone size={11} />
                            <span>Try GPay</span>
                          </a>
                        )}
                      </div>
                    )}

                    {/* Required Verified Banking Name Note */}
                    <div className="rounded-xl bg-zinc-50 border border-zinc-200/80 px-3.5 py-2.5 text-[11.5px] text-zinc-600 text-center">
                      Verified banking/UPI name in GPay/PhonePe will show as{" "}
                      <strong className="text-zinc-900">Akshat (Tabletapy)</strong>.
                    </div>

                    {/* Auto-Poll Indicator + Manual Recovery Check Button */}
                    <div className="pt-1 border-t border-zinc-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                      <div className="flex items-center gap-2 text-[11.5px] text-zinc-500">
                        <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                        <span>Listening for UPI confirmation…</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void checkStatusOnce(true)}
                        disabled={checkingManual}
                        className="px-3 py-1.5 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-[11.5px] font-semibold text-zinc-700 inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        {checkingManual ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
                        <span>Check Payment Status</span>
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
          )}
        </div>
      </div>
    </main>
  );
}
