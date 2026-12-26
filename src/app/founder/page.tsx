"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/utils/supabase/client";
import { evaluateRestaurantAccount, isFounderEmail } from "@/utils/accountGate";
import { patchRestaurantBgConfig } from "@/utils/adminConfig";
import { BILLING_PLAN_LIST } from "@/lib/billingPlans";
import { BillingPopupTarget, extractLiveBillingPopup } from "@/lib/liveBillingPopup";
import {
  ShieldCheck,
  ShieldAlert,
  Ban,
  CheckCircle2,
  Clock,
  Search,
  RefreshCw,
  LogOut,
  Users,
  Store,
  Phone,
  Mail,
  MapPin,
  Loader2,
  ExternalLink,
  MessageCircle,
  ArrowLeft,
  CreditCard,
  Copy,
  Check,
  XCircle,
  QrCode,
  Monitor,
  Sparkles,
  X,
} from "lucide-react";

export default function FounderConsolePage() {
  const supabase = createClient();
  const router = useRouter();

  const [authChecking, setAuthChecking] = useState(true);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [isAuthorized, setIsAuthorized] = useState(false);

  const [activeTab, setActiveTab] = useState<"RESTAURANTS" | "LEADS" | "BILLING">("RESTAURANTS");
  const [restaurants, setRestaurants] = useState<any[]>([]);
  const [demoLeads, setDemoLeads] = useState<any[]>([]);
  const [leadsError, setLeadsError] = useState<string | null>(null);
  const [loadingData, setLoadingData] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "TRIAL" | "ACTIVE" | "BLOCKED" | "EXPIRED">("ALL");
  const [actionId, setActionId] = useState<string | null>(null);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);
  const [blockModalRest, setBlockModalRest] = useState<any | null>(null);
  const [blockReasonInput, setBlockReasonInput] = useState<string>("");
  const [nowTick, setNowTick] = useState<number>(() => Date.now());

  // FamApp SaaS Billing Links State
  const [selectedPlanByRest, setSelectedPlanByRest] = useState<Record<string, string>>({});
  const [creatingLinkFor, setCreatingLinkFor] = useState<string | null>(null);
  const [lastCreatedLink, setLastCreatedLink] = useState<{
    restaurantId: string;
    restaurantName: string;
    url: string;
    amount: number;
  } | null>(null);
  const [quickLinkRestId, setQuickLinkRestId] = useState<string>("");
  const [quickLinkPlanId, setQuickLinkPlanId] = useState<string>("test_1");
  const [quickPushTarget, setQuickPushTarget] = useState<BillingPopupTarget>("ADMIN");
  const [qrModalRest, setQrModalRest] = useState<any | null>(null);
  const [qrModalPlanId, setQrModalPlanId] = useState<string>("test_1");
  const [qrModalTarget, setQrModalTarget] = useState<BillingPopupTarget>("ADMIN");
  const [pushingQr, setPushingQr] = useState(false);
  const [hidingQrFor, setHidingQrFor] = useState<string | null>(null);
  const [copiedToken, setCopiedToken] = useState<string>("");
  const [billingLoading, setBillingLoading] = useState(false);
  const [billingSyncing, setBillingSyncing] = useState(false);
  const [billingLinks, setBillingLinks] = useState<any[]>([]);
  const [billingOrders, setBillingOrders] = useState<any[]>([]);
  const [billingTx, setBillingTx] = useState<any[]>([]);
  const [gatewayState, setGatewayState] = useState<any>(null);
  const [billingErr, setBillingErr] = useState<string | null>(null);

  const showBanner = (msg: string) => {
    setBannerMsg(msg);
    setTimeout(() => setBannerMsg(null), 8500);
  };

  const loadConsoleData = async () => {
    setLoadingData(true);
    setLeadsError(null);
    try {
      const { data: restRows, error: restErr } = await supabase
        .from("restaurants")
        .select("*")
        .order("created_at", { ascending: false });

      if (restErr) throw restErr;
      setRestaurants(restRows || []);

      const { data: leadRows, error: leadErr } = await supabase
        .from("demo_requests")
        .select("*")
        .order("created_at", { ascending: false });

      if (leadErr) {
        setLeadsError(leadErr.message);
      } else {
        setDemoLeads(leadRows || []);
      }
    } catch (err: any) {
      showBanner(`Error loading data: ${err?.message || "Unknown error"}`);
    } finally {
      setLoadingData(false);
    }
  };

  useEffect(() => {
    const checkFounder = async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        router.push("/login?next=/founder");
        return;
      }
      setUserEmail(user.email || null);
      const allowed = isFounderEmail(user.email);
      setIsAuthorized(allowed);
      setAuthChecking(false);
      if (allowed) {
        loadConsoleData();
        loadBillingData(false);
      }
    };
    checkFounder();
    const tick = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);

  const loadBillingData = async (syncGmail = false) => {
    if (syncGmail) setBillingSyncing(true);
    else setBillingLoading(true);
    setBillingErr(null);
    try {
      const res = await fetch(`/api/billing/links${syncGmail ? "?sync=1" : ""}`, { cache: "no-store" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) {
        setBillingErr(json?.error || "Could not load billing ledger.");
      } else {
        setBillingLinks(json.links || []);
        setBillingOrders(json.orders || []);
        setBillingTx(json.transactions || []);
        setGatewayState(json.gatewayState || null);
        if (syncGmail && json.syncResult) {
          showBanner(
            json.syncResult.error
              ? `Gmail sync notice: ${json.syncResult.error}`
              : `Gmail synced: checked ${json.syncResult.checkedMessages} new email(s), matched ${json.syncResult.matchedCount} payment(s).`
          );
          if (json.syncResult.matchedCount > 0) {
            void loadConsoleData();
          }
        }
      }
    } catch (err: any) {
      setBillingErr(err?.message || "Failed loading billing ledger.");
    } finally {
      setBillingLoading(false);
      setBillingSyncing(false);
    }
  };

  const handleGeneratePayLink = async (rest: any, overridePlanId?: string) => {
    const planId = overridePlanId || selectedPlanByRest[rest.id] || "test_1";
    setCreatingLinkFor(rest.id);
    setBillingErr(null);
    try {
      const res = await fetch("/api/billing/links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ restaurantId: rest.id, planId }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok || !json?.payPath) {
        const errMsg = json?.error || `Could not create payment link (HTTP ${res.status}).`;
        setBillingErr(errMsg);
        showBanner(`Error: ${errMsg}`);
        return;
      }
      const origin = typeof window !== "undefined" ? window.location.origin : "https://tabletapy.online";
      const fullUrl = `${origin}${json.payPath}`;
      navigator.clipboard?.writeText(fullUrl)?.catch?.(() => {});
      setLastCreatedLink({
        restaurantId: rest.id,
        restaurantName: rest.name,
        url: fullUrl,
        amount: Number(json.link?.amount || 0),
      });
      showBanner(`Payment link ready for ${rest.name} (₹${json.link?.amount}).`);
      void loadBillingData(false);
    } catch (err: any) {
      const errMsg = err?.message || "Failed generating payment link.";
      setBillingErr(errMsg);
      showBanner(`Error: ${errMsg}`);
    } finally {
      setCreatingLinkFor(null);
    }
  };

  const handlePushQrLive = async (rest: any, planId: string, target: BillingPopupTarget) => {
    setPushingQr(true);
    setBillingErr(null);
    try {
      const res = await fetch("/api/billing/push", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          restaurantId: rest.id,
          planId,
          target,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok || !json?.popup) {
        const errMsg = json?.error || `Could not push QR (HTTP ${res.status}).`;
        setBillingErr(errMsg);
        showBanner(`Error: ${errMsg}`);
        return;
      }

      // Update local restaurant cache so Founder shows "Live QR active" badge immediately
      setRestaurants((prev) =>
        prev.map((r) => {
          if (r.id !== rest.id) return r;
          let bg: Record<string, any> = {};
          try {
            bg = typeof r.bg_image === "string" ? JSON.parse(r.bg_image) : r.bg_image || {};
          } catch {
            bg = {};
          }
          return {
            ...r,
            bg_image: JSON.stringify({ ...bg, liveBillingPopup: json.popup }),
          };
        })
      );

      const targetLabel = target === "BOTH" ? "Admin & POS" : target;
      showBanner(`Live ₹${json.popup.amount.toFixed(2)} QR pushed to ${rest.name} (${targetLabel}) for 5 min!`);
      setQrModalRest(null);
      void loadBillingData(false);
    } catch (err: any) {
      const errMsg = err?.message || "Failed pushing live QR.";
      setBillingErr(errMsg);
      showBanner(`Error: ${errMsg}`);
    } finally {
      setPushingQr(false);
    }
  };

  const handleHideLiveQr = async (rest: any) => {
    setHidingQrFor(rest.id);
    try {
      const res = await fetch("/api/billing/push", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ restaurantId: rest.id, action: "HIDE" }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) {
        showBanner(json?.error || "Could not hide QR popup.");
        return;
      }
      setRestaurants((prev) =>
        prev.map((r) => {
          if (r.id !== rest.id) return r;
          let bg: Record<string, any> = {};
          try {
            bg = typeof r.bg_image === "string" ? JSON.parse(r.bg_image) : r.bg_image || {};
          } catch {
            bg = {};
          }
          return {
            ...r,
            bg_image: JSON.stringify({ ...bg, liveBillingPopup: null }),
          };
        })
      );
      showBanner(`Live QR hidden for ${rest.name}.`);
    } finally {
      setHidingQrFor(null);
    }
  };

  const handleCancelBillingLink = async (linkId: string) => {
    setActionId(linkId);
    try {
      const res = await fetch("/api/billing/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ linkId }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) {
        showBanner(json?.error || "Could not cancel link.");
      } else {
        showBanner("Payment link cancelled.");
        void loadBillingData(false);
      }
    } finally {
      setActionId(null);
    }
  };

  const updateRestaurantAccount = async (
    rest: any,
    nextStatus: "ACTIVE" | "TRIAL" | "BLOCKED",
    extraDays: number = 0,
    customReason?: string
  ) => {
    setActionId(rest.id);
    try {
      let existingBg: any = {};
      if (rest.bg_image) {
        try {
          existingBg = typeof rest.bg_image === "string" ? JSON.parse(rest.bg_image) : rest.bg_image;
        } catch {
          existingBg = {};
        }
      }

      const nextTrialEndsAt =
        extraDays > 0
          ? new Date(
              Math.max(Date.now(), rest.trial_ends_at ? new Date(rest.trial_ends_at).getTime() : Date.now()) +
                extraDays * 86400000
            ).toISOString()
          : rest.trial_ends_at || existingBg?.saasAccount?.trialEndsAt || null;

      const reason =
        nextStatus === "BLOCKED"
          ? (customReason || "").trim() || "Account paused by administrator. Contact TableTapy to reactivate."
          : "";

      const plan =
        nextStatus === "ACTIVE"
          ? "Pro Active"
          : nextStatus === "TRIAL"
          ? "14-Day Free Trial"
          : rest.subscription_plan || existingBg?.saasAccount?.plan || "Paused";

      const nextSaasAccount = {
        status: nextStatus,
        plan,
        trialEndsAt: nextTrialEndsAt,
        reason,
      };
      const { error: colErr } = await supabase
        .from("restaurants")
        .update({
          account_status: nextStatus,
          trial_ends_at: nextTrialEndsAt,
          blocked_reason: reason || null,
          subscription_plan: plan,
        })
        .eq("id", rest.id);

      const { error: bgErr, mergedConfig } = await patchRestaurantBgConfig(supabase, rest.id, {
        saasAccount: nextSaasAccount,
      });
      if (colErr && bgErr) throw bgErr;
      const nextBg = mergedConfig;

      setRestaurants((prev) =>
        prev.map((r) =>
          r.id === rest.id
            ? {
                ...r,
                account_status: nextStatus,
                trial_ends_at: nextTrialEndsAt,
                blocked_reason: reason || null,
                subscription_plan: plan,
                bg_image: JSON.stringify(nextBg),
              }
            : r
        )
      );

      showBanner(
        nextStatus === "BLOCKED"
          ? `${rest.name} has been blocked across Admin, POS, Captain & QR.`
          : nextStatus === "ACTIVE"
          ? `${rest.name} marked Active.`
          : `${rest.name} trial updated.`
      );
    } catch (err: any) {
      showBanner(`Failed to update ${rest.name}: ${err?.message || "Unknown error"}`);
    } finally {
      setActionId(null);
    }
  };

  const updateLeadStatus = async (leadId: string, status: string) => {
    setActionId(leadId);
    try {
      const { error } = await supabase.from("demo_requests").update({ status }).eq("id", leadId);
      if (error) throw error;
      setDemoLeads((prev) => prev.map((l) => (l.id === leadId ? { ...l, status } : l)));
    } catch (err: any) {
      showBanner(`Could not update lead: ${err?.message}`);
    } finally {
      setActionId(null);
    }
  };

  const handleSignOut = async () => {
    if (typeof window !== "undefined") {
      localStorage.removeItem("tabletapy_restaurant_id");
      localStorage.removeItem("tabletapy_last_active_restaurant_id");
      localStorage.removeItem("tabletapy_admin_rest_id");
      localStorage.removeItem("tabletapy_pos_terminal_uid");
    }
    await supabase.auth.signOut().catch(() => {});
    router.push("/login?next=/founder");
  };

  if (authChecking) {
    return (
      <div className="min-h-screen bg-[#FBFBFC] flex items-center justify-center text-zinc-500">
        <Loader2 className="animate-spin" size={28} />
      </div>
    );
  }

  if (!isAuthorized) {
    return (
      <div className="min-h-screen bg-[#FBFBFC] flex items-center justify-center p-6 text-zinc-900">
        <div className="max-w-md w-full bg-white border border-zinc-200 rounded-3xl p-7 text-center shadow-lg">
          <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 border border-rose-200 flex items-center justify-center mx-auto mb-4">
            <ShieldAlert size={22} />
          </div>
          <h1 className="text-xl font-bold text-zinc-950">Founder Access Restricted</h1>
          <p className="mt-2 text-[13px] text-zinc-600 leading-relaxed">
            Signed in as <span className="font-semibold text-zinc-900">{userEmail}</span>. Only emails listed in{" "}
            <code className="px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-800 text-[11px]">
              NEXT_PUBLIC_FOUNDER_EMAIL
            </code>{" "}
            can access the TableTapy Founder Console.
          </p>
          <div className="mt-6 flex items-center gap-2.5">
            <Link
              href="/admin"
              className="flex-1 py-2.5 px-4 rounded-xl bg-zinc-900 text-white text-[13px] font-semibold hover:bg-black transition-colors"
            >
              Go to Owner Admin
            </Link>
            <button
              onClick={handleSignOut}
              className="py-2.5 px-4 rounded-xl border border-zinc-200 text-zinc-600 text-[13px] font-semibold hover:bg-zinc-50 cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  const enriched = restaurants.map((r) => ({
    ...r,
    gate: evaluateRestaurantAccount(r),
  }));

  const filteredRestaurants = enriched.filter((r) => {
    const q = searchQuery.trim().toLowerCase();
    const matchesSearch =
      !q ||
      (r.name || "").toLowerCase().includes(q) ||
      (r.slug || "").toLowerCase().includes(q) ||
      (r.id || "").toLowerCase().includes(q);
    const matchesStatus = statusFilter === "ALL" || r.gate.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const stats = {
    total: enriched.length,
    trial: enriched.filter((r) => r.gate.status === "TRIAL").length,
    active: enriched.filter((r) => r.gate.status === "ACTIVE").length,
    locked: enriched.filter((r) => r.gate.isLocked).length,
  };

  return (
    <div className="min-h-screen bg-[#FBFBFC] text-zinc-900">
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-zinc-200/80 px-5 sm:px-8 py-3.5 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Link
            href="/admin"
            className="w-9 h-9 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 flex items-center justify-center text-zinc-600"
            title="Back to Owner Admin"
          >
            <ArrowLeft size={16} />
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-[17px] font-bold tracking-tight text-zinc-950">TableTapy Founder Console</h1>
              <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold uppercase tracking-wider">
                SaaS Admin
              </span>
            </div>
            <p className="text-[12px] text-zinc-500">{userEmail}</p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={loadConsoleData}
            disabled={loadingData}
            className="px-3 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-[12px] font-semibold text-zinc-700 flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw size={13} className={loadingData ? "animate-spin" : ""} />
            <span>Refresh</span>
          </button>
          <button
            onClick={handleSignOut}
            className="p-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-500 hover:text-zinc-900 cursor-pointer"
            title="Sign Out"
          >
            <LogOut size={15} />
          </button>
        </div>
      </header>

      <div className="max-w-6xl mx-auto px-5 sm:px-8 py-6 space-y-6">
        {bannerMsg && (
          <div className="p-3.5 rounded-2xl bg-zinc-900 text-white text-[13px] font-medium flex items-center justify-between shadow-lg">
            <span>{bannerMsg}</span>
            <button onClick={() => setBannerMsg(null)} className="text-zinc-400 hover:text-white text-xs cursor-pointer">
              Dismiss
            </button>
          </div>
        )}

        {/* Summary Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div className="bg-white border border-zinc-200/80 rounded-2xl p-4">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">Total Restaurants</span>
            <p className="text-2xl font-bold text-zinc-950 mt-1 tabular-nums">{stats.total}</p>
          </div>
          <div className="bg-white border border-zinc-200/80 rounded-2xl p-4">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-600">Active Trials</span>
            <p className="text-2xl font-bold text-zinc-950 mt-1 tabular-nums">{stats.trial}</p>
          </div>
          <div className="bg-white border border-zinc-200/80 rounded-2xl p-4">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-600">Paid Active</span>
            <p className="text-2xl font-bold text-zinc-950 mt-1 tabular-nums">{stats.active}</p>
          </div>
          <div className="bg-white border border-zinc-200/80 rounded-2xl p-4">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-rose-600">Blocked / Expired</span>
            <p className="text-2xl font-bold text-zinc-950 mt-1 tabular-nums">{stats.locked}</p>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex items-center gap-2 border-b border-zinc-200/80 pb-3">
          <button
            onClick={() => setActiveTab("RESTAURANTS")}
            className={`px-4 py-2 rounded-xl text-[13px] font-semibold flex items-center gap-2 cursor-pointer transition-colors ${
              activeTab === "RESTAURANTS"
                ? "bg-zinc-900 text-white"
                : "bg-white border border-zinc-200 text-zinc-600 hover:text-zinc-950"
            }`}
          >
            <Store size={15} />
            <span>Client Accounts ({restaurants.length})</span>
          </button>
          <button
            onClick={() => setActiveTab("LEADS")}
            className={`px-4 py-2 rounded-xl text-[13px] font-semibold flex items-center gap-2 cursor-pointer transition-colors ${
              activeTab === "LEADS"
                ? "bg-zinc-900 text-white"
                : "bg-white border border-zinc-200 text-zinc-600 hover:text-zinc-950"
            }`}
          >
            <Users size={15} />
            <span>Demo Requests ({demoLeads.length})</span>
          </button>
          <button
            onClick={() => {
              setActiveTab("BILLING");
              void loadBillingData(false);
            }}
            className={`px-4 py-2 rounded-xl text-[13px] font-semibold flex items-center gap-2 cursor-pointer transition-colors ${
              activeTab === "BILLING"
                ? "bg-zinc-900 text-white"
                : "bg-white border border-zinc-200 text-zinc-600 hover:text-zinc-950"
            }`}
          >
            <CreditCard size={15} />
            <span>FamApp Pay Links ({billingLinks.length})</span>
          </button>
        </div>

        {lastCreatedLink && (
          <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-emerald-950">
            <div className="min-w-0">
              <p className="font-bold">
                Payment link copied for {lastCreatedLink.restaurantName} (₹{lastCreatedLink.amount})
              </p>
              <p className="font-mono text-[11px] text-emerald-800 truncate mt-0.5">{lastCreatedLink.url}</p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => navigator.clipboard?.writeText(lastCreatedLink.url)}
                className="px-2.5 py-1.5 rounded-lg bg-white border border-emerald-200 font-semibold text-emerald-900 hover:bg-emerald-100/60 cursor-pointer"
              >
                Copy Again
              </button>
              <a
                href={lastCreatedLink.url}
                target="_blank"
                rel="noreferrer"
                className="px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold inline-flex items-center gap-1"
              >
                <span>Open</span>
                <ExternalLink size={11} />
              </a>
            </div>
          </div>
        )}

        {activeTab === "RESTAURANTS" ? (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row gap-3 justify-between">
              <div className="relative flex-1 max-w-md">
                <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400" />
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search restaurant name, slug, or ID..."
                  className="w-full bg-white border border-zinc-200 rounded-xl pl-9 pr-4 py-2.5 text-[13px] outline-none focus:border-[#E46254]"
                />
              </div>

              <div className="flex items-center gap-1.5 flex-wrap">
                {(["ALL", "TRIAL", "ACTIVE", "BLOCKED", "EXPIRED"] as const).map((st) => (
                  <button
                    key={st}
                    onClick={() => setStatusFilter(st)}
                    className={`px-3 py-1.5 rounded-xl text-[12px] font-semibold cursor-pointer transition-colors ${
                      statusFilter === st
                        ? "bg-[#E46254] text-white"
                        : "bg-white border border-zinc-200 text-zinc-600 hover:bg-zinc-50"
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-3">
              {filteredRestaurants.map((rest) => {
                const { gate } = rest;
                const isBusy = actionId === rest.id;
                const livePopup =
                  extractLiveBillingPopup(rest, "ADMIN", nowTick) ||
                  extractLiveBillingPopup(rest, "POS", nowTick);
                const liveRemSec = livePopup
                  ? Math.max(0, Math.floor((new Date(livePopup.expiresAt).getTime() - nowTick) / 1000))
                  : 0;
                const liveMins = String(Math.floor(liveRemSec / 60)).padStart(2, "0");
                const liveSecs = String(liveRemSec % 60).padStart(2, "0");
                return (
                  <div
                    key={rest.id}
                    className="bg-white border border-zinc-200/80 rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 shadow-2xs"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <h3 className="text-[15.5px] font-bold text-zinc-950 truncate">{rest.name}</h3>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold uppercase tracking-wider border ${
                            gate.status === "ACTIVE"
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                              : gate.status === "TRIAL"
                              ? "bg-amber-50 text-amber-700 border-amber-200"
                              : "bg-rose-50 text-rose-700 border-rose-200"
                          }`}
                        >
                          {gate.status}
                          {gate.status === "TRIAL" && gate.daysLeft !== null ? ` · ${gate.daysLeft}d left` : ""}
                        </span>

                        {livePopup && (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#E46254]/10 text-[#C86256] border border-[#E46254]/30 text-[10.5px] font-bold">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#E46254] animate-pulse" />
                            <span>
                              QR Live ({livePopup.target}) · ₹{livePopup.amount.toFixed(2)} · {liveMins}:{liveSecs}
                            </span>
                            <button
                              type="button"
                              disabled={billingSyncing}
                              onClick={() => void loadBillingData(true)}
                              className="ml-1 underline hover:text-zinc-900 cursor-pointer"
                            >
                              {billingSyncing ? "..." : "Verify"}
                            </button>
                            <span>·</span>
                            <button
                              type="button"
                              disabled={hidingQrFor === rest.id}
                              onClick={() => void handleHideLiveQr(rest)}
                              className="underline hover:text-zinc-900 cursor-pointer"
                            >
                              {hidingQrFor === rest.id ? "Hiding..." : "Hide"}
                            </button>
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-3 text-[12px] text-zinc-500 flex-wrap">
                        <span className="font-mono text-zinc-700">{rest.slug}.tabletapy.online</span>
                        <span>·</span>
                        <span>{gate.plan}</span>
                        {gate.trialEndsAt && (
                          <>
                            <span>·</span>
                            <span>Trial ends {new Date(gate.trialEndsAt).toLocaleDateString()}</span>
                          </>
                        )}
                      </div>

                      {gate.isLocked && gate.reason && (
                        <p className="text-[12px] text-rose-600 font-medium">{gate.reason}</p>
                      )}

                      {lastCreatedLink && lastCreatedLink.restaurantId === rest.id && (
                        <div className="mt-2 inline-flex flex-wrap items-center gap-2 px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-[11.5px] text-emerald-950">
                          <span className="font-semibold">₹{lastCreatedLink.amount} link ready:</span>
                          <a
                            href={lastCreatedLink.url}
                            target="_blank"
                            rel="noreferrer"
                            className="font-mono underline text-emerald-800 truncate max-w-[220px]"
                          >
                            {lastCreatedLink.url}
                          </a>
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard?.writeText(lastCreatedLink.url)?.catch?.(() => {});
                              setCopiedToken(rest.id);
                              setTimeout(() => setCopiedToken(""), 1800);
                            }}
                            className="px-2 py-0.5 rounded-md bg-white border border-emerald-200 font-semibold text-emerald-900 cursor-pointer"
                          >
                            {copiedToken === rest.id ? "Copied!" : "Copy"}
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <select
                        value={selectedPlanByRest[rest.id] || "test_1"}
                        onChange={(e) =>
                          setSelectedPlanByRest((prev) => ({ ...prev, [rest.id]: e.target.value }))
                        }
                        className="px-2.5 py-2 rounded-xl border border-zinc-200 bg-zinc-50 text-[12px] font-semibold text-zinc-800 outline-none cursor-pointer"
                      >
                        {BILLING_PLAN_LIST.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.label} · ₹{p.amount}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        onClick={() => {
                          setQrModalRest(rest);
                          setQrModalPlanId(selectedPlanByRest[rest.id] || "test_1");
                          setQrModalTarget("ADMIN");
                        }}
                        className="px-3 py-2 rounded-xl bg-[#E46254] hover:bg-[#d55446] text-white text-[12px] font-semibold flex items-center gap-1.5 cursor-pointer"
                        title="Push live 5-min payment QR popup to Admin, POS, or Both"
                      >
                        <QrCode size={13} />
                        <span>Show QR</span>
                      </button>

                      <button
                        type="button"
                        disabled={creatingLinkFor === rest.id}
                        onClick={() => handleGeneratePayLink(rest)}
                        className="px-2.5 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-[12px] font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        title="Copy shareable hosted link (/pay/...)"
                      >
                        {creatingLinkFor === rest.id ? (
                          <Loader2 size={13} className="animate-spin" />
                        ) : (
                          <CreditCard size={13} />
                        )}
                        <span>Link</span>
                      </button>

                      <span className="hidden sm:inline-block w-px h-5 bg-zinc-200 mx-0.5" />

                      <button
                        disabled={isBusy}
                        onClick={() => updateRestaurantAccount(rest, "TRIAL", 7)}
                        className="px-3 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-[12px] font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        title="Add 7 days to trial"
                      >
                        <Clock size={13} />
                        <span>+7d Trial</span>
                      </button>

                      {gate.status !== "ACTIVE" && (
                        <button
                          disabled={isBusy}
                          onClick={() => updateRestaurantAccount(rest, "ACTIVE")}
                          className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[12px] font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <CheckCircle2 size={13} />
                          <span>Activate</span>
                        </button>
                      )}

                      {!gate.isLocked ? (
                        <button
                          disabled={isBusy}
                          onClick={() => {
                            setBlockModalRest(rest);
                            setBlockReasonInput(rest.blocked_reason || "");
                          }}
                          className="px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-[12px] font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <Ban size={13} />
                          <span>Pause</span>
                        </button>
                      ) : (
                        <button
                          disabled={isBusy}
                          onClick={() => updateRestaurantAccount(rest, "TRIAL", 7)}
                          className="px-3 py-2 rounded-xl bg-zinc-900 hover:bg-black text-white text-[12px] font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <ShieldCheck size={13} />
                          <span>Unblock</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}

              {filteredRestaurants.length === 0 && (
                <div className="bg-white border border-zinc-200 rounded-2xl p-10 text-center text-zinc-500 text-sm">
                  No restaurants match the current filter.
                </div>
              )}
            </div>
          </div>
        ) : activeTab === "LEADS" ? (
          <div className="space-y-3">
            {leadsError && (
              <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 text-[13px] text-amber-900">
                Could not load <code className="font-mono">demo_requests</code> ({leadsError}). Run{" "}
                <code className="font-mono">supabase_saas_setup.sql</code> in Supabase SQL Editor to create the table and founder policy.
              </div>
            )}

            {demoLeads.map((lead) => (
              <div
                key={lead.id}
                className="bg-white border border-zinc-200/80 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h3 className="text-[15px] font-bold text-zinc-950">{lead.restaurant_name}</h3>
                    <span className="px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-zinc-100 text-zinc-700 border border-zinc-200">
                      {lead.status || "NEW"}
                    </span>
                    <span className="text-[11.5px] text-zinc-400">
                      {new Date(lead.created_at).toLocaleString()}
                    </span>
                  </div>
                  <div className="flex items-center gap-4 text-[12.5px] text-zinc-600 flex-wrap">
                    <span className="font-semibold text-zinc-800">{lead.name}</span>
                    <span className="flex items-center gap-1">
                      <Phone size={12} className="text-zinc-400" />
                      {lead.phone}
                    </span>
                    <span className="flex items-center gap-1">
                      <Mail size={12} className="text-zinc-400" />
                      {lead.email}
                    </span>
                    <span className="flex items-center gap-1">
                      <MapPin size={12} className="text-zinc-400" />
                      {lead.city}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <a
                    href={`https://wa.me/${String(lead.phone || "").replace(/[^0-9]/g, "")}?text=${encodeURIComponent(
                      `Hi ${lead.name}, this is from TableTapy regarding your demo request for ${lead.restaurant_name}. When is a good time for a 10-min walkthrough?`
                    )}`}
                    target="_blank"
                    rel="noreferrer"
                    className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[12px] font-semibold flex items-center gap-1.5"
                  >
                    <MessageCircle size={13} />
                    <span>WhatsApp</span>
                    <ExternalLink size={11} />
                  </a>

                  <select
                    value={lead.status || "NEW"}
                    disabled={actionId === lead.id}
                    onChange={(e) => updateLeadStatus(lead.id, e.target.value)}
                    className="px-2.5 py-2 rounded-xl border border-zinc-200 bg-zinc-50 text-[12px] font-semibold text-zinc-800 outline-none cursor-pointer"
                  >
                    <option value="NEW">NEW</option>
                    <option value="CONTACTED">CONTACTED</option>
                    <option value="DEMO_DONE">DEMO_DONE</option>
                    <option value="CONVERTED">CONVERTED</option>
                  </select>
                </div>
              </div>
            ))}

            {!leadsError && demoLeads.length === 0 && (
              <div className="bg-white border border-zinc-200 rounded-2xl p-10 text-center text-zinc-500 text-sm">
                No demo requests yet. Leads submitted from the homepage founder demo form appear here.
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-5">
            <div className="bg-white border border-zinc-200/80 rounded-2xl p-4 sm:p-5 space-y-3">
              <div>
                <h2 className="text-[15px] font-bold text-zinc-950">Push Live QR or Generate Link</h2>
                <p className="text-[12px] text-zinc-500 mt-0.5">
                  Pop up a 5-minute payment QR directly on the owner&apos;s Admin/POS screen in real time, or generate a link.
                </p>
              </div>
              <div className="flex flex-col lg:flex-row items-stretch lg:items-center gap-2.5">
                <select
                  value={quickLinkRestId || restaurants[0]?.id || ""}
                  onChange={(e) => setQuickLinkRestId(e.target.value)}
                  className="flex-1 px-3 py-2.5 rounded-xl border border-zinc-200 bg-zinc-50 text-[13px] font-semibold text-zinc-800 outline-none"
                >
                  {restaurants.length === 0 ? (
                    <option value="">No restaurants found</option>
                  ) : (
                    restaurants.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name} ({r.slug}.tabletapy.online)
                      </option>
                    ))
                  )}
                </select>
                <select
                  value={quickLinkPlanId}
                  onChange={(e) => setQuickLinkPlanId(e.target.value)}
                  className="px-3 py-2.5 rounded-xl border border-zinc-200 bg-zinc-50 text-[13px] font-semibold text-zinc-800 outline-none"
                >
                  {BILLING_PLAN_LIST.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label} · ₹{p.amount}
                    </option>
                  ))}
                </select>
                <div className="inline-flex items-center p-1 rounded-xl bg-zinc-100 border border-zinc-200 shrink-0">
                  {(["ADMIN", "POS", "BOTH"] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setQuickPushTarget(t)}
                      className={`px-2.5 py-1.5 rounded-lg text-[12px] font-semibold cursor-pointer transition-colors ${
                        quickPushTarget === t
                          ? "bg-white text-zinc-950 shadow-2xs"
                          : "text-zinc-500 hover:text-zinc-800"
                      }`}
                    >
                      {t === "ADMIN" ? "Admin" : t === "POS" ? "POS" : "Both"}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={!restaurants.length || pushingQr}
                  onClick={() => {
                    const targetId = quickLinkRestId || restaurants[0]?.id;
                    const targetRest = restaurants.find((r) => r.id === targetId);
                    if (targetRest) void handlePushQrLive(targetRest, quickLinkPlanId, quickPushTarget);
                  }}
                  className="px-4 py-2.5 rounded-xl bg-[#E46254] hover:bg-[#d55446] text-white text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {pushingQr ? <Loader2 size={14} className="animate-spin" /> : <QrCode size={14} />}
                  <span>Push QR Live</span>
                </button>
                <button
                  type="button"
                  disabled={!restaurants.length || creatingLinkFor !== null}
                  onClick={() => {
                    const targetId = quickLinkRestId || restaurants[0]?.id;
                    const targetRest = restaurants.find((r) => r.id === targetId);
                    if (targetRest) void handleGeneratePayLink(targetRest, quickLinkPlanId);
                  }}
                  className="px-3.5 py-2.5 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {creatingLinkFor ? <Loader2 size={14} className="animate-spin" /> : <CreditCard size={14} />}
                  <span>Copy Link</span>
                </button>
              </div>
            </div>

            <div className="bg-white border border-zinc-200/80 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-[15px] font-bold text-zinc-950">FamApp Hosted Payment Links &amp; Gmail Sync</h2>
                <p className="text-[12px] text-zinc-500 mt-0.5">
                  {gatewayState?.last_polled_at
                    ? `Last Gmail check: ${new Date(gatewayState.last_polled_at).toLocaleString()}`
                    : "Gmail REST poller runs automatically while an owner checkout is open."}
                </p>
                {gatewayState?.last_poll_error && (
                  <p className="text-[11.5px] text-rose-600 font-medium mt-1">
                    Last Gmail error: {gatewayState.last_poll_error}
                  </p>
                )}
              </div>
              <button
                type="button"
                disabled={billingSyncing}
                onClick={() => void loadBillingData(true)}
                className="px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-black text-white text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
              >
                <RefreshCw size={13} className={billingSyncing ? "animate-spin" : ""} />
                <span>{billingSyncing ? "Syncing Gmail..." : "Sync Gmail Now"}</span>
              </button>
            </div>

            {billingErr && (
              <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 text-[13px] text-amber-900">
                {billingErr} — make sure you ran <code className="font-mono">supabase_famapp_billing.sql</code> and set{" "}
                <code className="font-mono">SUPABASE_SERVICE_ROLE_KEY</code>.
              </div>
            )}

            <div className="bg-white border border-zinc-200/80 rounded-2xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-zinc-100 flex items-center justify-between">
                <h3 className="text-[13.5px] font-bold text-zinc-950">Generated Payment Links ({billingLinks.length})</h3>
                {billingLoading && <Loader2 size={14} className="animate-spin text-zinc-400" />}
              </div>
              {billingLinks.length === 0 ? (
                <p className="p-6 text-center text-xs text-zinc-500">
                  No payment links generated yet. Pick a plan on any restaurant card and click Pay Link.
                </p>
              ) : (
                <div className="divide-y divide-zinc-100">
                  {billingLinks.map((lnk) => {
                    const payUrl =
                      typeof window !== "undefined"
                        ? `${window.location.origin}/pay/${lnk.token}`
                        : `https://tabletapy.online/pay/${lnk.token}`;
                    return (
                      <div key={lnk.id} className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-bold text-[13.5px] text-zinc-950">
                              {lnk.restaurants?.name || lnk.restaurant_id}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                                lnk.status === "PAID"
                                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                  : lnk.status === "OPEN"
                                  ? "bg-amber-50 text-amber-700 border-amber-200"
                                  : "bg-zinc-100 text-zinc-500 border-zinc-200"
                              }`}
                            >
                              {lnk.status}
                            </span>
                            <span className="text-[12px] font-mono font-bold text-zinc-800">
                              ₹{Number(lnk.amount).toFixed(2)}
                            </span>
                            <span className="text-[11.5px] text-zinc-500">{lnk.plan_label}</span>
                          </div>
                          <p className="text-[11px] font-mono text-zinc-400 truncate mt-0.5">/pay/{lnk.token}</p>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard?.writeText(payUrl);
                              setCopiedToken(lnk.token);
                              setTimeout(() => setCopiedToken(""), 1800);
                            }}
                            className="px-2.5 py-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-[11.5px] font-semibold text-zinc-700 inline-flex items-center gap-1 cursor-pointer"
                          >
                            {copiedToken === lnk.token ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
                            <span>{copiedToken === lnk.token ? "Copied" : "Copy"}</span>
                          </button>
                          <a
                            href={`/pay/${lnk.token}`}
                            target="_blank"
                            rel="noreferrer"
                            className="px-2.5 py-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-[11.5px] font-semibold text-zinc-700 inline-flex items-center gap-1"
                          >
                            <span>Open</span>
                            <ExternalLink size={11} />
                          </a>
                          {lnk.status === "OPEN" && (
                            <button
                              type="button"
                              disabled={actionId === lnk.id}
                              onClick={() => void handleCancelBillingLink(lnk.id)}
                              className="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11.5px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <XCircle size={12} />
                              <span>Cancel</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="bg-white border border-zinc-200/80 rounded-2xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-zinc-100">
                  <h3 className="text-[13.5px] font-bold text-zinc-950">Checkout Sessions ({billingOrders.length})</h3>
                </div>
                {billingOrders.length === 0 ? (
                  <p className="p-6 text-center text-xs text-zinc-500">No checkout sessions started yet.</p>
                ) : (
                  <div className="divide-y divide-zinc-100 max-h-80 overflow-y-auto">
                    {billingOrders.map((ord) => (
                      <div key={ord.order_id} className="px-5 py-3 flex items-center justify-between gap-2 text-xs">
                        <div>
                          <span className="font-mono font-bold text-zinc-900">{ord.order_id}</span>
                          <span className="ml-2 text-zinc-500">₹{Number(ord.amount).toFixed(2)}</span>
                          {ord.late_payment && (
                            <span className="ml-2 px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 text-[10px] font-bold">
                              Late Recovery
                            </span>
                          )}
                        </div>
                        <span className="font-bold text-[11px] text-zinc-600">{ord.status}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="bg-white border border-zinc-200/80 rounded-2xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-zinc-100">
                  <h3 className="text-[13.5px] font-bold text-zinc-950">FamApp Credit Emails ({billingTx.length})</h3>
                </div>
                {billingTx.length === 0 ? (
                  <p className="p-6 text-center text-xs text-zinc-500">No verified FamApp credit emails matched yet.</p>
                ) : (
                  <div className="divide-y divide-zinc-100 max-h-80 overflow-y-auto">
                    {billingTx.map((tx) => (
                      <div key={tx.tx_id} className="px-5 py-3 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <span className="font-bold text-emerald-700 font-mono">₹{Number(tx.amount).toFixed(2)}</span>
                          <span className="ml-2 text-zinc-700">{tx.sender || "UPI Sender"}</span>
                          {tx.utr && <p className="text-[10.5px] font-mono text-zinc-400">UTR {tx.utr}</p>}
                        </div>
                        <span className="text-[11px] font-mono text-zinc-600 shrink-0">
                          {tx.matched_order_id || "Unmatched"}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {qrModalRest && (
        <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-3xl border border-zinc-200 shadow-2xl overflow-hidden text-zinc-900">
            <div className="px-6 py-4 bg-[#FCFBFA] border-b border-zinc-100 flex items-center justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#C86256]">
                  Live 5-Minute QR Popup
                </p>
                <h3 className="text-base font-bold text-zinc-950 truncate">{qrModalRest.name}</h3>
              </div>
              <button
                type="button"
                onClick={() => setQrModalRest(null)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-800 hover:bg-zinc-100 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-6 space-y-5">
              <div>
                <label className="block text-xs font-bold text-zinc-700 mb-1.5">1. Select Plan</label>
                <select
                  value={qrModalPlanId}
                  onChange={(e) => setQrModalPlanId(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 bg-[#FCFBFA] text-[13px] font-semibold text-zinc-900 outline-none focus:border-[#E46254]"
                >
                  {BILLING_PLAN_LIST.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label} · ₹{p.amount} ({p.durationDays} days)
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-zinc-700 mb-2">
                  2. Choose Where to Pop Up QR
                </label>
                <div className="grid grid-cols-3 gap-2.5">
                  {[
                    { id: "ADMIN" as const, label: "Admin", desc: "Owner Portal", icon: ShieldCheck },
                    { id: "POS" as const, label: "POS App", desc: "Counter Screen", icon: Monitor },
                    { id: "BOTH" as const, label: "Both", desc: "Admin + POS", icon: Sparkles },
                  ].map((opt) => {
                    const selected = qrModalTarget === opt.id;
                    const Icon = opt.icon;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setQrModalTarget(opt.id)}
                        className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
                          selected
                            ? "border-[#E46254] bg-[#E46254]/[0.07] ring-2 ring-[#E46254]/20"
                            : "border-zinc-200 bg-white hover:bg-zinc-50"
                        }`}
                      >
                        <Icon
                          size={16}
                          className={selected ? "text-[#E46254]" : "text-zinc-400"}
                        />
                        <p className="mt-2 text-xs font-bold text-zinc-950">{opt.label}</p>
                        <p className="text-[10.5px] text-zinc-500 mt-0.5">{opt.desc}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-xl bg-zinc-50 border border-zinc-200/80 px-3.5 py-2.5 text-[11.5px] text-zinc-600 leading-relaxed">
                Pops up immediately on the selected screen(s) for <strong>5 minutes</strong>, listens for FamApp payment automatically, and removes the popup once verified.
              </div>

              <div className="flex items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => setQrModalRest(null)}
                  className="px-4 py-2.5 rounded-xl border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={pushingQr}
                  onClick={() => void handlePushQrLive(qrModalRest, qrModalPlanId, qrModalTarget)}
                  className="flex-1 py-2.5 px-4 rounded-xl bg-[#E46254] hover:bg-[#d55446] text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {pushingQr ? <Loader2 size={14} className="animate-spin" /> : <QrCode size={14} />}
                  <span>{pushingQr ? "Pushing Live..." : "Push QR Live (5 min)"}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {blockModalRest && (
        <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-3xl border border-zinc-200 shadow-2xl overflow-hidden text-zinc-900">
            <div className="px-6 py-4 bg-[#FCFBFA] border-b border-zinc-100 flex items-center justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-rose-600">
                  Pause Restaurant Access
                </p>
                <h3 className="text-base font-bold text-zinc-950 truncate">{blockModalRest.name}</h3>
              </div>
              <button
                type="button"
                onClick={() => setBlockModalRest(null)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-800 hover:bg-zinc-100 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-bold text-zinc-700 mb-1.5">
                  Message shown to owner (optional)
                </label>
                <input
                  type="text"
                  value={blockReasonInput}
                  onChange={(e) => setBlockReasonInput(e.target.value)}
                  placeholder="e.g. Monthly subscription renewal pending..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 bg-[#FCFBFA] text-[13px] outline-none focus:border-rose-500"
                />
              </div>
              <div className="flex items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => setBlockModalRest(null)}
                  className="px-4 py-2.5 rounded-xl border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={actionId === blockModalRest.id}
                  onClick={async () => {
                    const target = blockModalRest;
                    const reason = blockReasonInput;
                    setBlockModalRest(null);
                    await updateRestaurantAccount(target, "BLOCKED", 0, reason);
                  }}
                  className="flex-1 py-2.5 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Ban size={14} />
                  <span>Confirm Pause</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {bannerMsg && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 w-[min(92vw,34rem)] px-4 py-3 rounded-2xl bg-zinc-950 text-white text-[13px] font-medium flex items-center justify-between gap-3 shadow-2xl border border-zinc-800">
          <span className="truncate">{bannerMsg}</span>
          <button
            type="button"
            onClick={() => setBannerMsg(null)}
            className="text-zinc-400 hover:text-white text-xs shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}
    </div>
  );
}
