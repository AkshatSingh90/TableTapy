"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CheckCircle2,
  CreditCard,
  ExternalLink,
  Loader2,
  Sparkles,
} from "lucide-react";
import { evaluateRestaurantAccount } from "@/utils/accountGate";

interface SubscriptionBillingCardProps {
  restaurantData: any;
}

export function SubscriptionBillingCard({ restaurantData }: SubscriptionBillingCardProps) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [creatingTest, setCreatingTest] = useState(false);
  const [openLink, setOpenLink] = useState<any>(null);
  const [latestPaidLink, setLatestPaidLink] = useState<any>(null);
  const [latestPaidTx, setLatestPaidTx] = useState<any>(null);
  const [billingError, setBillingError] = useState("");

  const restId = restaurantData?.id || "";
  const gate = evaluateRestaurantAccount(restaurantData);

  useEffect(() => {
    if (!restId) return;
    let cancelled = false;
    setLoading(true);
    fetch(`/api/billing/owner?restaurantId=${encodeURIComponent(restId)}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((json) => {
        if (cancelled) return;
        if (json?.ok) {
          setOpenLink(json.openLink || null);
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
  }, [restId, restaurantData?.account_status, restaurantData?.subscription_plan]);

  const handleStartTestRupeePay = async () => {
    if (!restId || creatingTest) return;
    setCreatingTest(true);
    setBillingError("");
    try {
      const res = await fetch("/api/billing/owner", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ restaurantId: restId, planId: "test_1" }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.payPath) {
        setBillingError(json?.error || "Could not start ₹1 test checkout. Run billing SQL setup first.");
        return;
      }
      router.push(json.payPath);
    } catch {
      setBillingError("Network error creating ₹1 test payment link.");
    } finally {
      setCreatingTest(false);
    }
  };

  if (!restId) return null;

  return (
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
                : "Direct UPI subscription verification with instant activation."}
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
          {openLink && (
            <Link
              href={`/pay/${openLink.token}`}
              className="px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-black text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors shadow-2xs"
            >
              <span>
                Pay {openLink.plan_label} (₹{Number(openLink.amount).toFixed(0)})
              </span>
              <ExternalLink size={12} />
            </Link>
          )}

          <button
            type="button"
            onClick={handleStartTestRupeePay}
            disabled={creatingTest || loading}
            className="px-3.5 py-2 rounded-xl bg-[#E46254] hover:bg-[#d55446] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 shadow-2xs"
          >
            {creatingTest ? (
              <Loader2 size={13} className="animate-spin" />
            ) : (
              <Sparkles size={13} />
            )}
            <span>{creatingTest ? "Opening Checkout..." : "Pay ₹1 Test"}</span>
          </button>
        </div>
      </div>

      {billingError && (
        <p className="text-[11.5px] font-medium text-rose-600 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
          {billingError}
        </p>
      )}
    </div>
  );
}
