"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { ShieldAlert, LogOut, MessageCircle, Clock, QrCode, Loader2 } from "lucide-react";
import { AccountGateInfo } from "@/utils/accountGate";
import { LiveBillingPopup } from "@/lib/liveBillingPopup";
import { LiveBillingQrModal } from "@/components/LiveBillingQrModal";
import { getCloudApiUrl } from "@/utils/appRuntime";
import { TABLETAPY_SUPPORT_EMAIL } from "@/lib/brandContact";

interface AccountLockedScreenProps {
  restaurantId?: string;
  restaurantName?: string;
  gate: AccountGateInfo;
  onSignOut?: () => void;
  isFounder?: boolean;
  contextLabel?: string;
  onActivated?: () => void;
}

export function AccountLockedScreen({
  restaurantId,
  restaurantName,
  gate,
  onSignOut,
  isFounder = false,
  contextLabel = "Admin & POS Access",
  onActivated,
}: AccountLockedScreenProps) {
  const [openPayLink, setOpenPayLink] = useState<{ plan_id?: string; token: string; amount: number; plan_label: string } | null>(null);
  const [openingQr, setOpeningQr] = useState(false);
  const [localPopup, setLocalPopup] = useState<LiveBillingPopup | null>(null);
  const [payErr, setPayErr] = useState("");

  useEffect(() => {
    if (!restaurantId) return;
    let cancelled = false;
    fetch(getCloudApiUrl(`/api/billing/owner?restaurantId=${encodeURIComponent(restaurantId)}`), {
      cache: "no-store",
    })
      .then((r) => r.json())
      .then((json) => {
        if (!cancelled && json?.ok && json?.openLink?.token) {
          setOpenPayLink(json.openLink);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [restaurantId]);

  const handlePayViaQrNow = async () => {
    if (!restaurantId || openingQr) return;
    setOpeningQr(true);
    setPayErr("");
    try {
      const res = await fetch(getCloudApiUrl("/api/billing/owner"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          restaurantId,
          planId: openPayLink?.plan_id || "starter_monthly",
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok || !json?.popup) {
        setPayErr(json?.error || "Could not open UPI QR right now.");
        return;
      }
      setLocalPopup(json.popup);
    } catch {
      setPayErr("Network error starting UPI payment.");
    } finally {
      setOpeningQr(false);
    }
  };

  const isExpired = gate.status === "EXPIRED";
  const supportEmail = TABLETAPY_SUPPORT_EMAIL;
  const supportWhatsapp = process.env.NEXT_PUBLIC_FOUNDER_WHATSAPP || "";
  const waHref = supportWhatsapp
    ? `https://wa.me/${supportWhatsapp.replace(/[^0-9]/g, "")}?text=${encodeURIComponent(
        `Hi TableTapy team, I want to reactivate my account${restaurantName ? ` (${restaurantName})` : ""}.`
      )}`
    : `mailto:${supportEmail}?subject=${encodeURIComponent(
        `Reactivate TableTapy Account${restaurantName ? ` - ${restaurantName}` : ""}`
      )}`;

  return (
    <div className="min-h-screen bg-[#FBFBFC] flex items-center justify-center p-5 text-zinc-900">
      <div className="w-full max-w-md bg-white border border-zinc-200/90 rounded-3xl p-7 shadow-xl shadow-zinc-200/40 text-center">
        <div
          className={`w-14 h-14 rounded-2xl mx-auto mb-4 flex items-center justify-center ${
            isExpired
              ? "bg-amber-50 text-amber-600 border border-amber-200"
              : "bg-rose-50 text-rose-600 border border-rose-200"
          }`}
        >
          {isExpired ? <Clock size={26} /> : <ShieldAlert size={26} />}
        </div>

        <span
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider mb-3 ${
            isExpired
              ? "bg-amber-50 text-amber-700 border border-amber-200"
              : "bg-rose-50 text-rose-700 border border-rose-200"
          }`}
        >
          {contextLabel} · {isExpired ? "Trial Ended" : "Account Paused"}
        </span>

        <h1 className="text-[22px] font-bold tracking-tight text-zinc-950">
          {restaurantName ? `${restaurantName} is Paused` : "Account Access Paused"}
        </h1>

        <p className="mt-2.5 text-[13.5px] text-zinc-600 leading-relaxed">
          {gate.reason}
        </p>

        <div className="mt-5 p-3.5 rounded-2xl bg-zinc-50 border border-zinc-200/80 text-left space-y-1.5 text-[12px] text-zinc-600">
          <div className="flex justify-between">
            <span className="text-zinc-400 font-medium">Current Plan</span>
            <span className="font-semibold text-zinc-800">{gate.plan}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-zinc-400 font-medium">Status</span>
            <span className="font-bold text-rose-600">{gate.status}</span>
          </div>
          {gate.trialEndsAt && (
            <div className="flex justify-between">
              <span className="text-zinc-400 font-medium">Period End Date</span>
              <span className="font-medium text-zinc-700">
                {new Date(gate.trialEndsAt).toLocaleDateString()}
              </span>
            </div>
          )}
        </div>

        <div className="mt-6 space-y-2.5">
          {restaurantId && (
            <button
              type="button"
              onClick={() => void handlePayViaQrNow()}
              disabled={openingQr}
              className="w-full py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[13.5px] font-semibold flex items-center justify-center gap-2 transition-colors shadow-sm cursor-pointer disabled:opacity-60"
            >
              {openingQr ? <Loader2 size={16} className="animate-spin" /> : <QrCode size={16} />}
              <span>
                {openPayLink
                  ? `Pay ${openPayLink.plan_label} via QR (₹${Number(openPayLink.amount).toFixed(0)})`
                  : "Renew Subscription via UPI QR"}
              </span>
            </button>
          )}
          {payErr && <p className="text-xs font-medium text-rose-600">{payErr}</p>}

          {isFounder && (
            <Link
              href="/founder"
              className="w-full py-3 px-4 rounded-xl bg-zinc-900 hover:bg-black text-white text-[13.5px] font-semibold flex items-center justify-center gap-2 transition-colors shadow-sm"
            >
              <ShieldAlert size={16} />
              <span>Open Founder Console</span>
            </Link>
          )}
          <a
            href={waHref}
            target="_blank"
            rel="noreferrer"
            className="w-full py-3 px-4 rounded-xl bg-[#E46254] hover:bg-[#d55446] text-white text-[13.5px] font-semibold flex items-center justify-center gap-2 transition-colors shadow-sm"
          >
            <MessageCircle size={16} />
            <span>Contact Founder to Activate</span>
          </a>

          <div className="flex items-center gap-2">
            <Link
              href="/"
              className="flex-1 py-2.5 px-3 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-[12.5px] font-semibold transition-colors text-center"
            >
              Back to Home
            </Link>
            {onSignOut && (
              <button
                type="button"
                onClick={onSignOut}
                className="flex-1 py-2.5 px-3 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-600 text-[12.5px] font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <LogOut size={14} />
                <span>Sign Out</span>
              </button>
            )}
          </div>
        </div>
      </div>

      <LiveBillingQrModal
        surface="ADMIN"
        restaurantId={restaurantId}
        restaurantName={restaurantName}
        popup={localPopup}
        onClearPopup={(_orderId, paid) => {
          setLocalPopup(null);
          if (paid) {
            onActivated?.();
            window.dispatchEvent(new CustomEvent("tabletapy_billing_activated"));
          }
        }}
      />
    </div>
  );
}
