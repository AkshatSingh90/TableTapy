"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/utils/supabase/client";
import {
  ADMIN_PIN_UPDATED_EVENT,
  fetchAdminPinFromCloud,
  isAdminPinProtectedPath,
  isAdminPinUnlocked,
  lockAdminPinSession,
  readAdminPinLocal,
  saveAdminPinCloudAndLocal,
  unlockAdminPinSession,
  verifyAdminPinCloudOrLocal,
} from "@/utils/roleAccess";
import { ArrowLeft, Delete, Eye, EyeOff, KeyRound, Loader2, Lock, ShieldCheck } from "lucide-react";
import { isFounderEmail } from "@/utils/accountGate";
import { FOUNDER_SUPPORT_REST_ID_KEY } from "@/utils/adminConfig";

interface AdminPinGateProps {
  restaurantId?: string | null;
  pathname: string;
}

function resolvePageLabel(pathname: string): string {
  const clean = (pathname || "/").replace(/\/+$/, "") || "/";
  if (clean === "/dashboard") return "Admin Dashboard";
  if (clean.startsWith("/dashboard/reports")) return "Reports & Register Audit";
  if (clean.startsWith("/dashboard/invoices")) return "Invoices & Bills";
  if (clean.startsWith("/dashboard/menu")) return "Menu Availability & Pricing";
  if (clean.startsWith("/designer_app")) return "Menu Designer";
  if (clean.startsWith("/dashboard/inventory")) return "Inventory & Stock";
  if (clean.startsWith("/dashboard/customers")) return "Customers CRM";
  if (clean.startsWith("/dashboard/promotions")) return "Promotions & Loyalty";
  if (clean.startsWith("/dashboard/locations")) return "Tables & QRs";
  if (clean.startsWith("/dashboard/staffs")) return "Staff & Terminal PINs";
  if (clean.startsWith("/dashboard/settings")) return "Store Settings";
  if (clean.startsWith("/dashboard/studio")) return "Hardware Studio";
  return "Protected Admin Area";
}

export function AdminPinGate({ restaurantId, pathname }: AdminPinGateProps) {
  const router = useRouter();
  const supabase = createClient();

  const [configuredPin, setConfiguredPin] = useState<string>("");
  const [cloudChecked, setCloudChecked] = useState(false);
  const [unlocked, setUnlocked] = useState(false);
  const [founderBypass, setFounderBypass] = useState(false);

  // Setup state (when no Admin PIN exists yet)
  const [setupPin, setSetupPin] = useState("");
  const [confirmSetupPin, setConfirmSetupPin] = useState("");
  const [showSetupPin, setShowSetupPin] = useState(false);
  const [setupError, setSetupError] = useState("");
  const [savingSetup, setSavingSetup] = useState(false);

  // Unlock keypad state
  const [enteredPin, setEnteredPin] = useState("");
  const [unlockError, setUnlockError] = useState("");

  useEffect(() => {
    if (!restaurantId) return;

    const supportRestId =
      typeof window !== "undefined" ? localStorage.getItem(FOUNDER_SUPPORT_REST_ID_KEY) : null;
    if (supportRestId && supportRestId === restaurantId) {
      void supabase.auth
        .getUser()
        .then(({ data }) => {
          if (isFounderEmail(data?.user?.email)) {
            setFounderBypass(true);
            setUnlocked(true);
          }
        })
        .catch(() => {});
    } else {
      setFounderBypass(false);
    }

    const local = readAdminPinLocal(restaurantId);
    if (local) setConfiguredPin(local);
    setUnlocked(isAdminPinUnlocked(restaurantId));

    let cancelled = false;
    fetchAdminPinFromCloud(supabase, restaurantId)
      .then((pin) => {
        if (cancelled) return;
        setConfiguredPin(pin);
        setCloudChecked(true);
      })
      .catch(() => {
        if (!cancelled) setCloudChecked(true);
      });

    const handlePinSync = (e: any) => {
      if (e?.detail?.restaurantId && e.detail.restaurantId !== restaurantId) return;
      setConfiguredPin(readAdminPinLocal(restaurantId));
      setUnlocked(isAdminPinUnlocked(restaurantId));
    };

    window.addEventListener(ADMIN_PIN_UPDATED_EVENT, handlePinSync);
    return () => {
      cancelled = true;
      window.removeEventListener(ADMIN_PIN_UPDATED_EVENT, handlePinSync);
    };
  }, [restaurantId]);

  // Automatically re-lock admin pages when navigating back to floor POS or Kitchen KDS
  useEffect(() => {
    if (!restaurantId) return;
    if (pathname.startsWith("/dashboard/pos") || pathname.startsWith("/dashboard/kds")) {
      if (isAdminPinUnlocked(restaurantId)) {
        lockAdminPinSession(restaurantId);
        setUnlocked(false);
      }
    } else {
      setUnlocked(isAdminPinUnlocked(restaurantId));
    }
    setEnteredPin("");
    setUnlockError("");
  }, [pathname, restaurantId]);

  // Physical keyboard digit input support when lock screen is visible
  const needsSetup = Boolean(!founderBypass && restaurantId && cloudChecked && !configuredPin);
  const isProtected = isAdminPinProtectedPath(pathname);
  const needsUnlock = Boolean(!founderBypass && restaurantId && configuredPin && isProtected && !unlocked);
  const waitingCloudPin = Boolean(!founderBypass && restaurantId && !cloudChecked && !configuredPin && isProtected && !unlocked);

  const tryVerifyPin = async (candidate: string) => {
    if (candidate.length !== 4 || !restaurantId) return;
    if (candidate === configuredPin) {
      unlockAdminPinSession(restaurantId);
      setUnlocked(true);
      setEnteredPin("");
      setUnlockError("");
      return;
    }
    const res = await verifyAdminPinCloudOrLocal(restaurantId, candidate);
    if (res.valid) {
      unlockAdminPinSession(restaurantId);
      setUnlocked(true);
      setEnteredPin("");
      setUnlockError("");
    } else {
      setUnlockError(res.error || "Incorrect Admin PIN. Try again.");
      setEnteredPin("");
    }
  };

  const appendDigit = (digit: string) => {
    if (enteredPin.length >= 4) return;
    setUnlockError("");
    const next = `${enteredPin}${digit}`;
    setEnteredPin(next);
    if (next.length === 4) {
      setTimeout(() => tryVerifyPin(next), 90);
    }
  };

  const handleBackspace = () => {
    setUnlockError("");
    setEnteredPin((prev) => prev.slice(0, -1));
  };

  useEffect(() => {
    if (!needsUnlock || needsSetup) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) {
        e.preventDefault();
        appendDigit(e.key);
      } else if (e.key === "Backspace") {
        e.preventDefault();
        handleBackspace();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [needsUnlock, needsSetup, enteredPin, configuredPin]);

  const handleSaveInitialPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restaurantId) return;
    const clean = setupPin.trim();
    const confirm = confirmSetupPin.trim();
    if (!/^\d{4}$/.test(clean)) {
      setSetupError("Enter a 4-digit numeric PIN.");
      return;
    }
    if (clean !== confirm) {
      setSetupError("PINs do not match.");
      return;
    }

    setSavingSetup(true);
    setSetupError("");
    const { error } = await saveAdminPinCloudAndLocal(supabase, restaurantId, clean);
    setSavingSetup(false);
    if (error) {
      setSetupError(error.message || "Could not save Admin PIN.");
      return;
    }
    setConfiguredPin(clean);
    setUnlocked(true);
  };

  // 1. First-time immediate setup popup (asks right away even in middle of POS usage if no PIN set)
  if (needsSetup) {
    return (
      <div className="fixed inset-0 z-[150] bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
        <div className="w-full max-w-sm bg-white rounded-3xl border border-zinc-200 shadow-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-zinc-100 bg-zinc-50/80 flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-zinc-900 text-white flex items-center justify-center shrink-0">
              <KeyRound size={17} />
            </div>
            <div>
              <h3 className="text-[15px] font-bold text-zinc-950">Set Your Admin PIN</h3>
              <p className="text-[11px] text-zinc-500">One-time security setup for owner pages</p>
            </div>
          </div>

          <form onSubmit={handleSaveInitialPin} className="p-5 space-y-4">
            <p className="text-xs text-zinc-600 leading-relaxed">
              This 4-digit PIN locks <strong className="text-zinc-900">Reports, Dashboard, Menu Designer, Invoices &amp; Settings</strong> so counter staff only access POS &amp; Kitchen.
            </p>

            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                Choose 4-Digit Admin PIN
              </label>
              <div className="relative">
                <input
                  type={showSetupPin ? "text" : "password"}
                  inputMode="numeric"
                  maxLength={4}
                  autoFocus
                  value={setupPin}
                  onChange={(e) => {
                    setSetupError("");
                    setSetupPin(e.target.value.replace(/\D/g, "").slice(0, 4));
                  }}
                  placeholder="••••"
                  className="w-full px-3.5 py-2.5 pr-10 rounded-xl border border-zinc-300 bg-zinc-50 focus:bg-white focus:border-[#E46254] text-base font-bold tracking-[0.4em] text-center outline-none tabular-nums"
                />
                <button
                  type="button"
                  onClick={() => setShowSetupPin((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700 cursor-pointer"
                >
                  {showSetupPin ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                Confirm Admin PIN
              </label>
              <input
                type={showSetupPin ? "text" : "password"}
                inputMode="numeric"
                maxLength={4}
                value={confirmSetupPin}
                onChange={(e) => {
                  setSetupError("");
                  setConfirmSetupPin(e.target.value.replace(/\D/g, "").slice(0, 4));
                }}
                placeholder="••••"
                className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-300 bg-zinc-50 focus:bg-white focus:border-[#E46254] text-base font-bold tracking-[0.4em] text-center outline-none tabular-nums"
              />
            </div>

            {setupError && (
              <p className="text-xs font-semibold text-rose-600 text-center">{setupError}</p>
            )}

            <button
              type="submit"
              disabled={savingSetup || setupPin.length !== 4 || confirmSetupPin.length !== 4}
              className="w-full py-3 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-45 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors"
            >
              {savingSetup ? <Loader2 size={14} className="animate-spin" /> : <ShieldCheck size={15} />}
              <span>Save Admin PIN</span>
            </button>
          </form>
        </div>
      </div>
    );
  }

  // 2. Protected Page Lock Screen (until Admin enters PIN; auto-relocks on return to POS)
  if (needsUnlock) {
    const label = resolvePageLabel(pathname);
    return (
      <div className="fixed inset-0 z-[110] bg-[#FAF9F8]/95 backdrop-blur-md flex items-center justify-center p-4">
        <div className="w-full max-w-xs bg-white rounded-3xl border border-zinc-200/90 shadow-2xl p-6 space-y-5">
          <div className="text-center space-y-1.5">
            <div className="w-11 h-11 rounded-2xl bg-zinc-900 text-white flex items-center justify-center mx-auto">
              <Lock size={18} />
            </div>
            <h2 className="text-base font-bold text-zinc-950 tracking-tight pt-1">
              Admin PIN Required
            </h2>
            <p className="text-[11.5px] text-zinc-500">
              Enter PIN to open <span className="font-semibold text-zinc-800">{label}</span>
            </p>
          </div>

          {/* 4-dot PIN indicator */}
          <div className="flex items-center justify-center gap-3 py-1">
            {[0, 1, 2, 3].map((idx) => {
              const filled = idx < enteredPin.length;
              return (
                <div
                  key={idx}
                  className={`w-3.5 h-3.5 rounded-full transition-all ${
                    filled
                      ? "bg-[#E46254] scale-110"
                      : "bg-zinc-200"
                  }`}
                />
              );
            })}
          </div>

          {unlockError && (
            <p className="text-[11.5px] font-semibold text-rose-600 text-center -mt-2">
              {unlockError}
            </p>
          )}

          {/* Crisp Numeric Touch Keypad */}
          <div className="grid grid-cols-3 gap-2">
            {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => appendDigit(d)}
                className="h-12 rounded-2xl bg-zinc-50 hover:bg-zinc-100 active:scale-95 border border-zinc-200/80 text-base font-bold text-zinc-900 cursor-pointer transition-all"
              >
                {d}
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                setEnteredPin("");
                setUnlockError("");
              }}
              className="h-12 rounded-2xl bg-zinc-50 hover:bg-zinc-100 text-[11px] font-semibold text-zinc-500 border border-zinc-200/80 cursor-pointer transition-all"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={() => appendDigit("0")}
              className="h-12 rounded-2xl bg-zinc-50 hover:bg-zinc-100 active:scale-95 border border-zinc-200/80 text-base font-bold text-zinc-900 cursor-pointer transition-all"
            >
              0
            </button>
            <button
              type="button"
              onClick={handleBackspace}
              className="h-12 rounded-2xl bg-zinc-50 hover:bg-zinc-100 active:scale-95 border border-zinc-200/80 flex items-center justify-center text-zinc-600 cursor-pointer transition-all"
              aria-label="Backspace"
            >
              <Delete size={17} />
            </button>
          </div>

          <button
            type="button"
            onClick={() => router.push("/dashboard/pos")}
            className="w-full py-2.5 rounded-xl border border-zinc-200 hover:bg-zinc-50 text-xs font-semibold text-zinc-600 flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
          >
            <ArrowLeft size={13} />
            <span>Back to POS Terminal</span>
          </button>
        </div>
      </div>
    );
  }

  if (waitingCloudPin) {
    return (
      <div className="fixed inset-0 z-[110] bg-[#FAF9F8] flex items-center justify-center">
        <Loader2 size={20} className="animate-spin text-zinc-400" />
      </div>
    );
  }

  return null;
}
