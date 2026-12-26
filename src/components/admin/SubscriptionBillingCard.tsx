"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  CreditCard,
  Loader2,
  QrCode,
} from "lucide-react";
import { evaluateRestaurantAccount } from "@/utils/accountGate";
import { BILLING_PLAN_LIST } from "@/lib/billingPlans";
import { LiveBillingPopup } from "@/lib/liveBillingPopup";
import { LiveBillingQrModal } from "@/components/LiveBillingQrModal";
import { getCloudApiUrl } from "@/utils/appRuntime";

interface SubscriptionBillingCardProps {
  restaurantData: any;
}

export function SubscriptionBillingCard({ restaurantData }: SubscriptionBillingCardProps) {
  const [loading, setLoading] = useState(false);
  const [startingPay, setStartingPay] = useState(false);
  const [selectedPlanId, setSelectedPlanId] = useState<string>("starter_monthly");
  const [latestPaidLink, setLatestPaidLink] = useState<any>(null);
  const [latestPaidTx, setLatestPaidTx] = useState<any>(null);
  const [localPopup, setLocalPopup] = useState<LiveBillingPopup | null>(null);
  const [billingError, setBillingError] = useState("");

  const restId = restaurantData?.id || "";
  const gate = evaluateRestaurantAccount(restaurantData);

  const loadBillingSummary = useCallback(() => {
    if (!restId) return;
    let cancelled = false;
    setLoading(true);
    fetch(getCloudApiUrl(`/api/billing/owner?restaurantId=${encodeURIComponent(restId)}`), {
      cache: "no-store",
    })
      .then((r) => r.json())
      .then((json) => {
        if (cancelled) return;
        if (json?.ok) {
          setLatestPaidLink(json.latestPaidLink || null);
          setLatestPaidTx(json.latestPaidTx || null);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [restId]);

  useEffect(() => {
    return loadBillingSummary();
  }, [loadBillingSummary, restaurantData?.account_status, restaurantData?.subscription_plan]);

  const handleOpenPlanQr = async (planOverride?: string) => {
    const planId = planOverride || selectedPlanId;
    if (!restId || startingPay) return;
    setStartingPay(true);
    setBillingError("");
    try {
      const res = await fetch(getCloudApiUrl("/api/billing/owner"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ restaurantId: restId, planId }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok || !json?.popup) {
        setBillingError(json?.error || "Could not start UPI checkout.");
        return;
      }
      setLocalPopup(json.popup);
    } catch {
      setBillingError("Network error starting UPI checkout.");
    } finally {
      setStartingPay(false);
    }
  };

  if (!restId) return null;

  return (
    <>
      <div className="bg-white border border-zinc-200/90 rounded-2xl p-4 sm:p-5 shadow-2xs space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                gate.status === "ACTIVE"
                  ? "bg-emerald-50 text-emerald-700"
                  : "bg-amber-50 text-amber-700"
              }`}
            >
              <CreditCard size={18} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-[14px] font-bold text-zinc-950">TableTapy Plan &amp; Billing</h3>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border ${
                    gate.status === "ACTIVE"
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                      : gate.status === "TRIAL"
                      ? "bg-amber-50 text-amber-700 border-amber-200"
                      : "bg-rose-50 text-rose-700 border-rose-200"
                  }`}
                >
                  {gate.plan}
                  {gate.daysLeft !== null ? ` · ${gate.daysLeft}d left` : ""}
                </span>
              </div>

              <p className="text-[12px] text-zinc-500 mt-0.5">
                {gate.trialEndsAt
                  ? `Current period ends ${new Date(gate.trialEndsAt).toLocaleDateString()}`
                  : "Instant UPI QR activation with automatic verification."}
              </p>

              {latestPaidLink && (
                <div className="mt-1.5 inline-flex items-center gap-1.5 text-[11.5px] font-medium text-emerald-700 bg-emerald-50/70 border border-emerald-200/80 px-2.5 py-1 rounded-lg">
                  <CheckCircle2 size={12} />
                  <span>
                    Last payment verified: ₹{Number(latestPaidLink.amount).toFixed(2)} ({latestPaidLink.plan_label})
                    {latestPaidTx?.utr ? ` · UTR ${latestPaidTx.utr}` : ""}
                  </span>
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <select
              value={selectedPlanId}
              onChange={(e) => setSelectedPlanId(e.target.value)}
              className="px-3 py-2 rounded-xl border border-zinc-200 bg-[#FCFBFA] text-xs font-semibold text-zinc-800 outline-none focus:border-[#E46254] cursor-pointer"
            >
              {BILLING_PLAN_LIST.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label} · ₹{p.amount}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => void handleOpenPlanQr()}
              disabled={startingPay || loading}
              className="px-4 py-2 rounded-xl bg-[#E46254] hover:bg-[#d55446] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 shadow-2xs"
            >
              {startingPay ? (
                <Loader2 size={13} className="animate-spin" />
              ) : (
                <QrCode size={13} />
              )}
              <span>{startingPay ? "Opening QR..." : gate.status === "ACTIVE" ? "Renew / Upgrade" : "Pay via UPI QR"}</span>
            </button>
          </div>
        </div>

        {billingError && (
          <p className="text-[11.5px] font-medium text-rose-600 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
            {billingError}
          </p>
        )}
      </div>

      <LiveBillingQrModal
        surface="ADMIN"
        restaurantId={restId}
        restaurantName={restaurantData?.name}
        popup={localPopup}
        onClearPopup={(_orderId, paid) => {
          setLocalPopup(null);
          if (paid) {
            loadBillingSummary();
            window.dispatchEvent(new CustomEvent("tabletapy_billing_activated"));
          }
        }}
      />
    </>
  );
}
