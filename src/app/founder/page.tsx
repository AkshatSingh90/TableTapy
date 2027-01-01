"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient } from "@/utils/supabase/client";
import { isFounderEmail } from "@/utils/accountGate";
import { enterFounderStoreContext } from "@/utils/adminConfig";
import { BILLING_PLAN_LIST } from "@/lib/billingPlans";
import { BillingPopupTarget, extractLiveBillingPopup } from "@/lib/liveBillingPopup";
import {
  HorizontalBreakdown,
  TrendBarChart,
} from "@/components/founder/FounderCharts";
import { FounderXrayModal } from "@/components/founder/FounderXrayModal";
import { FounderExplorerTab } from "@/components/founder/FounderExplorerTab";
import { CreateRestaurantModal } from "@/components/founder/CreateRestaurantModal";
import {
  ArrowLeft,
  Ban,
  BarChart3,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  Database,
  ExternalLink,
  LayoutDashboard,
  Loader2,
  LogOut,
  Mail,
  MapPin,
  MessageCircle,
  Monitor,
  Phone,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Sparkles,
  Store,
  Trash2,
  Users,
  X,
  XCircle,
} from "lucide-react";

type FounderTab = "OVERVIEW" | "RESTAURANTS" | "LEADS" | "BILLING" | "EXPLORER";

function FounderConsoleInner() {
  const supabase = createClient();
  const router = useRouter();
  const searchParams = useSearchParams();

  const [authChecking, setAuthChecking] = useState(true);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [isAuthorized, setIsAuthorized] = useState(false);

  const [activeTab, setActiveTab] = useState<FounderTab>("RESTAURANTS");
  const [restaurants, setRestaurants] = useState<any[]>([]);
  const [demoLeads, setDemoLeads] = useState<any[]>([]);
  const [leadsError, setLeadsError] = useState<string | null>(null);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [dailySeries, setDailySeries] = useState<any[]>([]);
  const [platformStats, setPlatformStats] = useState<any>(null);
  const [needsSqlMigration, setNeedsSqlMigration] = useState(false);

  const [loadingData, setLoadingData] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "TRIAL" | "ACTIVE" | "BLOCKED" | "EXPIRED">("ALL");
  const [actionId, setActionId] = useState<string | null>(null);
  const [enteringStoreId, setEnteringStoreId] = useState<string | null>(null);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);
  const [xrayRestId, setXrayRestId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const [blockModalRest, setBlockModalRest] = useState<any | null>(null);
  const [blockReasonInput, setBlockReasonInput] = useState<string>("");
  const [nowTick, setNowTick] = useState<number>(() => Date.now());

  // FamApp SaaS Billing State (supports Preset + Custom Amount & Days)
  const [selectedPlanByRest, setSelectedPlanByRest] = useState<Record<string, string>>({});
  const [creatingLinkFor, setCreatingLinkFor] = useState<string | null>(null);
  const [lastCreatedLink, setLastCreatedLink] = useState<{
    restaurantId: string;
    restaurantName: string;
    url: string;
    amount: number;
  } | null>(null);
  const [quickLinkRestId, setQuickLinkRestId] = useState<string>("");
  const [quickLinkPlanId, setQuickLinkPlanId] = useState<string>("base_monthly");
  const [quickCustomAmount, setQuickCustomAmount] = useState<string>("");
  const [quickCustomDays, setQuickCustomDays] = useState<string>("");
  const [quickPushTarget, setQuickPushTarget] = useState<BillingPopupTarget>("ADMIN");

  const [qrModalRest, setQrModalRest] = useState<any | null>(null);
  const [qrModalPlanId, setQrModalPlanId] = useState<string>("base_monthly");
  const [qrModalCustomAmount, setQrModalCustomAmount] = useState<string>("");
  const [qrModalCustomDays, setQrModalCustomDays] = useState<string>("");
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
      const res = await fetch("/api/founder/overview", { cache: "no-store" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) {
        showBanner(`Error loading console: ${json?.error || `HTTP ${res.status}`}`);
        return;
      }
      setRestaurants(json.restaurants || []);
      setDemoLeads(json.demoLeads || []);
      setLeadsError(json.leadsError || null);
      setAuditLogs(json.auditLogs || []);
      setDailySeries(json.dailySeries || []);
      setPlatformStats(json.platformStats || null);
      setNeedsSqlMigration(Boolean(json.needsSqlMigration));
    } catch (err: any) {
      showBanner(`Error loading data: ${err?.message || "Unknown error"}`);
    } finally {
      setLoadingData(false);
    }
  };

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
              : `Gmail synced: checked ${json.syncResult.checkedMessages} email(s), matched ${json.syncResult.matchedCount} payment(s).`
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

  useEffect(() => {
    const checkFounder = async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        router.push("/login?next=/founder");
        return;
      }
      setUserEmail(user.email || null);
      const allowed = isFounderEmail(user.email);
      setIsAuthorized(allowed);
      setAuthChecking(false);
      if (allowed) {
        void loadConsoleData();
        void loadBillingData(false);
      }
    };
    void checkFounder();
    const tick = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);

  useEffect(() => {
    const deepRest = searchParams.get("rest");
    if (deepRest) {
      setXrayRestId(deepRest);
    }
  }, [searchParams]);

  const handleEnterStore = async (rest: any, destination: "/admin" | "/dashboard/pos") => {
    setEnteringStoreId(rest.id);
    try {
      await enterFounderStoreContext(supabase, {
        id: rest.id,
        name: rest.name,
        slug: rest.slug,
      });
      router.push(destination);
      router.refresh();
    } catch (err: any) {
      showBanner(`Could not enter ${rest.name}: ${err?.message || "Failed"}`);
    } finally {
      setEnteringStoreId(null);
    }
  };

  const handleGeneratePayLink = async (
    rest: any,
    overridePlanId?: string,
    customAmount?: string,
    customDays?: string
  ) => {
    const planId = overridePlanId || selectedPlanByRest[rest.id] || "base_monthly";
    setCreatingLinkFor(rest.id);
    setBillingErr(null);
    try {
      const payload: Record<string, any> = { restaurantId: rest.id, planId };
      if (customAmount && Number(customAmount) >= 1) {
        payload.amount = Number(customAmount);
        payload.planLabel = `Custom Plan (₹${Number(customAmount)})`;
      }
      if (customDays && Number(customDays) >= 1) {
        payload.durationDays = Number(customDays);
      }
      const res = await fetch("/api/billing/links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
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
      showBanner(`Payment link copied for ${rest.name} (₹${json.link?.amount}).`);
      void loadBillingData(false);
    } finally {
      setCreatingLinkFor(null);
    }
  };

  const handlePushQrLive = async (
    rest: any,
    planId: string,
    target: BillingPopupTarget,
    customAmount?: string,
    customDays?: string
  ) => {
    setPushingQr(true);
    setBillingErr(null);
    try {
      const payload: Record<string, any> = {
        restaurantId: rest.id,
        planId,
        target,
      };
      if (customAmount && Number(customAmount) >= 1) {
        payload.amount = Number(customAmount);
        payload.planLabel = `Custom Plan (₹${Number(customAmount)})`;
      }
      if (customDays && Number(customDays) >= 1) {
        payload.durationDays = Number(customDays);
      }
      const res = await fetch("/api/billing/push", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok || !json?.popup) {
        const errMsg = json?.error || `Could not push QR (HTTP ${res.status}).`;
        setBillingErr(errMsg);
        showBanner(`Error: ${errMsg}`);
        return;
      }
      const targetLabel = target === "BOTH" ? "Admin & POS" : target;
      showBanner(`Live ₹${json.popup.amount.toFixed(2)} QR pushed to ${rest.name} (${targetLabel}) for 5 min!`);
      setQrModalRest(null);
      void loadConsoleData();
      void loadBillingData(false);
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
      showBanner(`Live QR hidden for ${rest.name}.`);
      void loadConsoleData();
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

  const quickUpdateRestaurant = async (
    rest: any,
    nextStatus: "ACTIVE" | "TRIAL" | "BLOCKED",
    extraDays: number = 0,
    customReason?: string
  ) => {
    setActionId(rest.id);
    try {
      const nextTrialEndsAt =
        extraDays > 0
          ? new Date(
              Math.max(
                Date.now(),
                rest.trial_ends_at ? new Date(rest.trial_ends_at).getTime() : Date.now()
              ) +
                extraDays * 86400000
            ).toISOString()
          : rest.trial_ends_at || null;

      const plan =
        nextStatus === "ACTIVE"
          ? "Full Suite Monthly (₹999)"
          : nextStatus === "TRIAL"
          ? "14-Day Free Trial"
          : rest.subscription_plan || "Paused";

      const res = await fetch("/api/founder/restaurant", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: rest.id,
          account_status: nextStatus,
          trial_ends_at: nextTrialEndsAt,
          subscription_plan: plan,
          blocked_reason:
            nextStatus === "BLOCKED"
              ? (customReason || "").trim() || "Paused by TableTapy administration."
              : "",
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) {
        showBanner(`Update failed: ${json?.error || "Unknown error"}`);
        return;
      }
      showBanner(
        nextStatus === "BLOCKED"
          ? `${rest.name} paused across all surfaces.`
          : nextStatus === "ACTIVE"
          ? `${rest.name} activated.`
          : `${rest.name} trial updated.`
      );
      void loadConsoleData();
    } finally {
      setActionId(null);
    }
  };

  const updateLead = async (leadId: string, payload: { status?: string; delete?: boolean }) => {
    setActionId(leadId);
    try {
      const res = await fetch("/api/founder/restaurant", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ leadAction: { id: leadId, ...payload } }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) {
        showBanner(`Lead action failed: ${json?.error || "Error"}`);
        return;
      }
      void loadConsoleData();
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
            can access the TableTapy Founder Command Center.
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

  const filteredRestaurants = restaurants.filter((r) => {
    const q = searchQuery.trim().toLowerCase();
    const ownerMatch = (r.owners || []).some((o: any) =>
      String(o.email || "").toLowerCase().includes(q)
    );
    const matchesSearch =
      !q ||
      (r.name || "").toLowerCase().includes(q) ||
      (r.slug || "").toLowerCase().includes(q) ||
      (r.id || "").toLowerCase().includes(q) ||
      ownerMatch;
    const matchesStatus = statusFilter === "ALL" || r.gate?.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const topByGmv = [...restaurants]
    .sort((a, b) => (b.telemetry?.revenueTotal || 0) - (a.telemetry?.revenueTotal || 0))
    .slice(0, 6)
    .map((r) => ({
      label: r.name,
      subLabel: `${r.telemetry?.ordersTotal || 0} orders`,
      valueText: `₹${Math.round(r.telemetry?.revenueTotal || 0).toLocaleString("en-IN")}`,
      valueNum: r.telemetry?.revenueTotal || 0,
    }));

  const topByScans = [...restaurants]
    .sort((a, b) => (b.telemetry?.scansTotal || 0) - (a.telemetry?.scansTotal || 0))
    .slice(0, 6)
    .map((r) => ({
      label: r.name,
      subLabel: `${r.telemetry?.conversionPct || 0}% order conv.`,
      valueText: `${r.telemetry?.scansTotal || 0} scans`,
      valueNum: r.telemetry?.scansTotal || 0,
    }));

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
              <h1 className="text-[17px] font-bold tracking-tight text-zinc-950">
                TableTapy Founder Command Center
              </h1>
              <span className="px-2 py-0.5 rounded-full bg-zinc-900 text-white text-[10px] font-bold uppercase tracking-wider">
                God Mode
              </span>
            </div>
            <p className="text-[12px] text-zinc-500">{userEmail}</p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="px-3 py-2 rounded-xl bg-[#E46254] hover:bg-[#d55446] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus size={14} />
            <span className="hidden sm:inline">New Store</span>
          </button>
          <button
            type="button"
            onClick={() => void loadConsoleData()}
            disabled={loadingData}
            className="px-3 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-[12px] font-semibold text-zinc-700 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw size={13} className={loadingData ? "animate-spin" : ""} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
          <button
            type="button"
            onClick={handleSignOut}
            className="p-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-500 hover:text-zinc-900 cursor-pointer"
            title="Sign Out"
          >
            <LogOut size={15} />
          </button>
        </div>
      </header>

      <div className="max-w-7xl mx-auto px-5 sm:px-8 py-6 space-y-5">
        {needsSqlMigration && (
          <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2">
            <div>
              <strong>One-time DB Upgrade Recommended:</strong> Run{" "}
              <code className="font-mono font-bold">supabase_founder_godmode.sql</code> in Supabase SQL Editor to enable persistent{" "}
              <code className="font-mono">qr_scans</code> tracking and <code className="font-mono">founder_audit_logs</code>.
            </div>
          </div>
        )}

        {/* Global KPI Strip */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="bg-white border border-zinc-200/80 rounded-2xl p-4">
            <span className="text-[10.5px] font-bold uppercase tracking-wider text-zinc-400">
              Restaurants
            </span>
            <p className="text-2xl font-bold text-zinc-950 mt-1 tabular-nums">
              {platformStats?.totalRestaurants ?? restaurants.length}
            </p>
            <p className="text-[11px] text-zinc-500 mt-0.5">
              {platformStats?.trialCount ?? 0} trial · {platformStats?.lockedCount ?? 0} paused
            </p>
          </div>
          <div className="bg-white border border-zinc-200/80 rounded-2xl p-4">
            <span className="text-[10.5px] font-bold uppercase tracking-wider text-emerald-600">
              Paid MRR
            </span>
            <p className="text-2xl font-bold text-zinc-950 mt-1 tabular-nums">
              ₹{Number(platformStats?.paidMrr || 0).toLocaleString("en-IN")}
            </p>
            <p className="text-[11px] text-zinc-500 mt-0.5">
              {platformStats?.activeCount ?? 0} active · {platformStats?.expiring7d ?? 0} expiring ≤7d
            </p>
          </div>
          <div className="bg-white border border-zinc-200/80 rounded-2xl p-4">
            <span className="text-[10.5px] font-bold uppercase tracking-wider text-[#C86256]">
              Platform GMV
            </span>
            <p className="text-2xl font-bold text-zinc-950 mt-1 tabular-nums">
              ₹{Math.round(platformStats?.totalRevenue || 0).toLocaleString("en-IN")}
            </p>
            <p className="text-[11px] text-zinc-500 mt-0.5">
              {platformStats?.ordersToday ?? 0} orders today
            </p>
          </div>
          <div className="bg-white border border-zinc-200/80 rounded-2xl p-4">
            <span className="text-[10.5px] font-bold uppercase tracking-wider text-amber-600">
              QR Scans
            </span>
            <p className="text-2xl font-bold text-zinc-950 mt-1 tabular-nums">
              {platformStats?.scansTotal ?? 0}
            </p>
            <p className="text-[11px] text-zinc-500 mt-0.5">
              {platformStats?.scansToday ?? 0} scanned today
            </p>
          </div>
          <div className="bg-white border border-zinc-200/80 rounded-2xl p-4">
            <span className="text-[10.5px] font-bold uppercase tracking-wider text-zinc-400">
              Catalog & Floor
            </span>
            <p className="text-2xl font-bold text-zinc-950 mt-1 tabular-nums">
              {platformStats?.dishesCount ?? 0}
            </p>
            <p className="text-[11px] text-zinc-500 mt-0.5">
              dishes · {platformStats?.tablesCount ?? 0} tables
            </p>
          </div>
          <div className="bg-white border border-zinc-200/80 rounded-2xl p-4">
            <span className="text-[10.5px] font-bold uppercase tracking-wider text-zinc-400">
              DB Volume Watch
            </span>
            <p className="text-2xl font-bold text-zinc-950 mt-1 tabular-nums">
              {platformStats?.invoicesCount ?? 0}
            </p>
            <p className="text-[11px] text-zinc-500 mt-0.5">
              invoices · {platformStats?.customersCount ?? 0} CRM guests
            </p>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex items-center gap-2 border-b border-zinc-200/80 pb-3 overflow-x-auto">
          {(
            [
              { id: "OVERVIEW", label: "Platform & Graphs", icon: BarChart3 },
              { id: "RESTAURANTS", label: `Client Stores (${restaurants.length})`, icon: Store },
              { id: "LEADS", label: `Demo Leads (${demoLeads.length})`, icon: Users },
              { id: "BILLING", label: `SaaS Billing (${billingLinks.length})`, icon: CreditCard },
              { id: "EXPLORER", label: "Data Explorer", icon: Database },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  if (item.id === "BILLING") void loadBillingData(false);
                }}
                className={`px-4 py-2 rounded-xl text-[13px] font-semibold inline-flex items-center gap-2 whitespace-nowrap cursor-pointer transition-colors ${
                  activeTab === item.id
                    ? "bg-zinc-900 text-white"
                    : "bg-white border border-zinc-200 text-zinc-600 hover:text-zinc-950"
                }`}
              >
                <Icon size={15} />
                <span>{item.label}</span>
              </button>
            );
          })}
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
                className="px-2.5 py-1.5 rounded-lg bg-white border border-emerald-200 font-semibold text-emerald-900 cursor-pointer"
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

        {activeTab === "OVERVIEW" && (
          <div className="space-y-5">
            <TrendBarChart
              data={dailySeries}
              title="Platform-Wide 14-Day Activity"
              subtitle="Combined revenue, orders, QR scans, and signups across all restaurants (IST)"
            />

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <HorizontalBreakdown
                title="Top Restaurants by GMV"
                emptyLabel="No revenue recorded yet."
                rows={topByGmv}
              />
              <HorizontalBreakdown
                title="Top Restaurants by QR Scans"
                emptyLabel="No QR scans recorded yet (run supabase_founder_godmode.sql)."
                rows={topByScans}
              />
            </div>

            <div className="bg-white border border-zinc-200/80 rounded-2xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-zinc-100 flex items-center justify-between">
                <h3 className="text-[13.5px] font-bold text-zinc-950">
                  Recent Founder Audit Trail ({auditLogs.length})
                </h3>
                <button
                  type="button"
                  onClick={() => setActiveTab("EXPLORER")}
                  className="text-xs font-semibold text-[#C86256] hover:underline cursor-pointer"
                >
                  Open Data Explorer →
                </button>
              </div>
              {auditLogs.length === 0 ? (
                <p className="p-6 text-center text-xs text-zinc-500">No founder actions logged yet.</p>
              ) : (
                <div className="divide-y divide-zinc-100 max-h-72 overflow-y-auto">
                  {auditLogs.map((log: any) => (
                    <div key={log.id} className="px-5 py-3 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <span className="px-2 py-0.5 rounded bg-zinc-100 text-zinc-800 font-bold text-[10px]">
                          {log.action}
                        </span>
                        <span className="ml-2 font-medium text-zinc-800">{log.summary}</span>
                      </div>
                      <span className="text-[11px] text-zinc-400 shrink-0">
                        {new Date(log.created_at).toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === "RESTAURANTS" && (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row gap-3 justify-between">
              <div className="relative flex-1 max-w-md">
                <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400" />
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search store name, slug, owner email, or ID..."
                  className="w-full bg-white border border-zinc-200 rounded-xl pl-9 pr-4 py-2.5 text-[13px] outline-none focus:border-[#E46254]"
                />
              </div>

              <div className="flex items-center gap-1.5 flex-wrap">
                {(["ALL", "TRIAL", "ACTIVE", "BLOCKED", "EXPIRED"] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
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
                const { gate, telemetry } = rest;
                const isBusy = actionId === rest.id || enteringStoreId === rest.id;
                const livePopup =
                  extractLiveBillingPopup(rest, "ADMIN", nowTick) ||
                  extractLiveBillingPopup(rest, "POS", nowTick);
                const liveRemSec = livePopup
                  ? Math.max(0, Math.floor((new Date(livePopup.expiresAt).getTime() - nowTick) / 1000))
                  : 0;
                const liveMins = String(Math.floor(liveRemSec / 60)).padStart(2, "0");
                const liveSecs = String(liveRemSec % 60).padStart(2, "0");
                const ownerEmail = rest.owners?.[0]?.email || null;

                return (
                  <div
                    key={rest.id}
                    className="bg-white border border-zinc-200/80 rounded-2xl p-4 sm:p-5 flex flex-col gap-3.5 shadow-2xs"
                  >
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <button
                            type="button"
                            onClick={() => setXrayRestId(rest.id)}
                            className="text-[16px] font-bold text-zinc-950 hover:text-[#C86256] truncate cursor-pointer text-left"
                          >
                            {rest.name}
                          </button>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold uppercase tracking-wider border ${
                              gate?.status === "ACTIVE"
                                ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                : gate?.status === "TRIAL"
                                ? "bg-amber-50 text-amber-700 border-amber-200"
                                : "bg-rose-50 text-rose-700 border-rose-200"
                            }`}
                          >
                            {gate?.status}
                            {gate?.status === "TRIAL" && gate?.daysLeft !== null ? ` · ${gate.daysLeft}d left` : ""}
                          </span>

                          {livePopup && (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#E46254]/10 text-[#C86256] border border-[#E46254]/30 text-[10.5px] font-bold">
                              <span className="w-1.5 h-1.5 rounded-full bg-[#E46254] animate-pulse" />
                              <span>
                                QR Live ({livePopup.target}) · ₹{livePopup.amount.toFixed(2)} · {liveMins}:{liveSecs}
                              </span>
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

                        <div className="flex items-center gap-2.5 text-[12px] text-zinc-500 flex-wrap">
                          <a
                            href={`https://${rest.slug}.tabletapy.online`}
                            target="_blank"
                            rel="noreferrer"
                            className="font-mono text-[#C86256] hover:underline inline-flex items-center gap-1"
                          >
                            {rest.slug}.tabletapy.online
                            <ExternalLink size={10} />
                          </a>
                          <span>·</span>
                          <span>{gate?.plan}</span>
                          {ownerEmail && (
                            <>
                              <span>·</span>
                              <span className="font-medium text-zinc-700">{ownerEmail}</span>
                            </>
                          )}
                          {gate?.trialEndsAt && (
                            <>
                              <span>·</span>
                              <span>Ends {new Date(gate.trialEndsAt).toLocaleDateString()}</span>
                            </>
                          )}
                        </div>

                        {/* Live Store Telemetry Pills */}
                        <div className="flex items-center gap-2 pt-1 flex-wrap text-[11px] font-semibold">
                          <span className="px-2 py-0.5 rounded-lg bg-zinc-100 text-zinc-800">
                            {telemetry?.ordersToday || 0} today · {telemetry?.ordersTotal || 0} orders
                          </span>
                          <span className="px-2 py-0.5 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200/80">
                            ₹{Math.round(telemetry?.revenueTotal || 0).toLocaleString("en-IN")} GMV
                          </span>
                          <span className="px-2 py-0.5 rounded-lg bg-amber-50 text-amber-800 border border-amber-200/80">
                            {telemetry?.scansTotal || 0} QR scans ({telemetry?.scansToday || 0} today)
                          </span>
                          <span className="px-2 py-0.5 rounded-lg bg-zinc-50 text-zinc-600 border border-zinc-200/80">
                            {telemetry?.dishesCount || 0} dishes · {telemetry?.tablesCount || 0} tables · {telemetry?.staffCount || 0} staff
                          </span>
                        </div>
                      </div>

                      {/* Full Control Buttons */}
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setXrayRestId(rest.id)}
                          className="px-3 py-2 rounded-xl bg-zinc-950 hover:bg-black text-white text-[12px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                          title="Inspect all data, reports, scans, menu, tables & raw config"
                        >
                          <Sliders size={13} />
                          <span>X-Ray & Edit</span>
                        </button>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleEnterStore(rest, "/admin")}
                          className="px-2.5 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-800 text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                          title="Open Owner Admin for this store in Founder Mode"
                        >
                          <Store size={13} />
                          <span>Admin</span>
                        </button>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleEnterStore(rest, "/dashboard/pos")}
                          className="px-2.5 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-800 text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                          title="Open Live Floor POS & Dashboard for this store"
                        >
                          <LayoutDashboard size={13} />
                          <span>POS</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setQrModalRest(rest);
                            setQrModalPlanId(selectedPlanByRest[rest.id] || "base_monthly");
                            setQrModalCustomAmount("");
                            setQrModalCustomDays("");
                            setQrModalTarget("ADMIN");
                          }}
                          className="px-2.5 py-2 rounded-xl bg-[#E46254] hover:bg-[#d55446] text-white text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <QrCode size={13} />
                          <span>Pay QR</span>
                        </button>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void quickUpdateRestaurant(rest, "TRIAL", 7)}
                          className="px-2.5 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Clock size={12} />
                          <span>+7d</span>
                        </button>

                        {gate?.status !== "ACTIVE" && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void quickUpdateRestaurant(rest, "ACTIVE")}
                            className="px-2.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <CheckCircle2 size={12} />
                            <span>Activate</span>
                          </button>
                        )}

                        {!gate?.isLocked ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setBlockModalRest(rest);
                              setBlockReasonInput(rest.blocked_reason || "");
                            }}
                            className="px-2.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Ban size={12} />
                            <span>Pause</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void quickUpdateRestaurant(rest, "TRIAL", 7)}
                            className="px-2.5 py-2 rounded-xl bg-zinc-800 hover:bg-black text-white text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <ShieldCheck size={12} />
                            <span>Unblock</span>
                          </button>
                        )}
                      </div>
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
        )}

        {activeTab === "LEADS" && (
          <div className="space-y-3">
            {leadsError && (
              <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 text-[13px] text-amber-900">
                Could not load <code className="font-mono">demo_requests</code> ({leadsError}).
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
                  </a>

                  <select
                    value={lead.status || "NEW"}
                    disabled={actionId === lead.id}
                    onChange={(e) => void updateLead(lead.id, { status: e.target.value })}
                    className="px-2.5 py-2 rounded-xl border border-zinc-200 bg-zinc-50 text-[12px] font-semibold text-zinc-800 outline-none cursor-pointer"
                  >
                    <option value="NEW">NEW</option>
                    <option value="CONTACTED">CONTACTED</option>
                    <option value="DEMO_DONE">DEMO_DONE</option>
                    <option value="CONVERTED">CONVERTED</option>
                  </select>

                  <button
                    type="button"
                    onClick={() => {
                      if (window.confirm(`Delete demo request from ${lead.restaurant_name}?`)) {
                        void updateLead(lead.id, { delete: true });
                      }
                    }}
                    className="p-2 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 cursor-pointer"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            ))}

            {!leadsError && demoLeads.length === 0 && (
              <div className="bg-white border border-zinc-200 rounded-2xl p-10 text-center text-zinc-500 text-sm">
                No demo requests yet.
              </div>
            )}
          </div>
        )}

        {activeTab === "BILLING" && (
          <div className="space-y-5">
            <div className="bg-white border border-zinc-200/80 rounded-2xl p-4 sm:p-5 space-y-3">
              <div>
                <h2 className="text-[15px] font-bold text-zinc-950">
                  Push Live QR or Generate Custom Link
                </h2>
                <p className="text-[12px] text-zinc-500 mt-0.5">
                  Pick Base ₹699 / Full ₹999 or enter any custom rupee amount &amp; days.
                </p>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-6 gap-2.5">
                <select
                  value={quickLinkRestId || restaurants[0]?.id || ""}
                  onChange={(e) => setQuickLinkRestId(e.target.value)}
                  className="md:col-span-2 px-3 py-2.5 rounded-xl border border-zinc-200 bg-zinc-50 text-[13px] font-semibold text-zinc-800 outline-none"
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
                <input
                  type="number"
                  min={1}
                  placeholder="Custom ₹ (opt)"
                  value={quickCustomAmount}
                  onChange={(e) => setQuickCustomAmount(e.target.value)}
                  className="px-3 py-2.5 rounded-xl border border-zinc-200 bg-white text-[13px] outline-none"
                />
                <input
                  type="number"
                  min={1}
                  placeholder="Custom days (opt)"
                  value={quickCustomDays}
                  onChange={(e) => setQuickCustomDays(e.target.value)}
                  className="px-3 py-2.5 rounded-xl border border-zinc-200 bg-white text-[13px] outline-none"
                />
                <div className="inline-flex items-center p-1 rounded-xl bg-zinc-100 border border-zinc-200">
                  {(["ADMIN", "POS", "BOTH"] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setQuickPushTarget(t)}
                      className={`flex-1 py-1.5 rounded-lg text-[11.5px] font-semibold cursor-pointer ${
                        quickPushTarget === t ? "bg-white text-zinc-950 shadow-2xs" : "text-zinc-500"
                      }`}
                    >
                      {t === "ADMIN" ? "Admin" : t === "POS" ? "POS" : "Both"}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!restaurants.length || pushingQr}
                  onClick={() => {
                    const targetId = quickLinkRestId || restaurants[0]?.id;
                    const targetRest = restaurants.find((r) => r.id === targetId);
                    if (targetRest) {
                      void handlePushQrLive(
                        targetRest,
                        quickLinkPlanId,
                        quickPushTarget,
                        quickCustomAmount,
                        quickCustomDays
                      );
                    }
                  }}
                  className="px-4 py-2.5 rounded-xl bg-[#E46254] hover:bg-[#d55446] text-white text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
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
                    if (targetRest) {
                      void handleGeneratePayLink(
                        targetRest,
                        quickLinkPlanId,
                        quickCustomAmount,
                        quickCustomDays
                      );
                    }
                  }}
                  className="px-4 py-2.5 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {creatingLinkFor ? <Loader2 size={14} className="animate-spin" /> : <CreditCard size={14} />}
                  <span>Copy Pay Link</span>
                </button>
              </div>
            </div>

            <div className="bg-white border border-zinc-200/80 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-[15px] font-bold text-zinc-950">FamApp Gmail Auto-Sync</h2>
                <p className="text-[12px] text-zinc-500 mt-0.5">
                  {gatewayState?.last_polled_at
                    ? `Last Gmail check: ${new Date(gatewayState.last_polled_at).toLocaleString()}`
                    : "Polls automatically during active checkouts."}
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
                {billingErr}
              </div>
            )}

            <div className="bg-white border border-zinc-200/80 rounded-2xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-zinc-100 flex items-center justify-between">
                <h3 className="text-[13.5px] font-bold text-zinc-950">
                  Generated Payment Links ({billingLinks.length})
                </h3>
                {billingLoading && <Loader2 size={14} className="animate-spin text-zinc-400" />}
              </div>
              {billingLinks.length === 0 ? (
                <p className="p-6 text-center text-xs text-zinc-500">No payment links generated yet.</p>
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
                              className="px-2.5 py-1.5 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 text-[11.5px] font-semibold inline-flex items-center gap-1 cursor-pointer"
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

        {activeTab === "EXPLORER" && (
          <FounderExplorerTab restaurants={restaurants} onBanner={showBanner} />
        )}
      </div>

      {/* Per-Restaurant Full X-Ray & God Mode Workspace */}
      <FounderXrayModal
        restaurantId={xrayRestId}
        onClose={() => {
          setXrayRestId(null);
          if (searchParams.get("rest")) {
            router.replace("/founder");
          }
        }}
        onEnterStore={handleEnterStore}
        onMutated={() => void loadConsoleData()}
        onBanner={showBanner}
      />

      {/* Create Restaurant Modal */}
      <CreateRestaurantModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={() => void loadConsoleData()}
      />

      {/* Live Payment QR Modal */}
      {qrModalRest && (
        <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-3xl border border-zinc-200 shadow-2xl overflow-hidden text-zinc-900">
            <div className="px-6 py-4 bg-[#FCFBFA] border-b border-zinc-100 flex items-center justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#C86256]">
                  Live 5-Minute QR / Pay Link
                </p>
                <h3 className="text-base font-bold text-zinc-950 truncate">{qrModalRest.name}</h3>
              </div>
              <button
                type="button"
                onClick={() => setQrModalRest(null)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-800 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-6 space-y-4 text-xs">
              <div>
                <label className="block font-bold text-zinc-700 mb-1.5">1. Select Preset Plan</label>
                <select
                  value={qrModalPlanId}
                  onChange={(e) => setQrModalPlanId(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 bg-[#FCFBFA] text-[13px] font-semibold"
                >
                  {BILLING_PLAN_LIST.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label} · ₹{p.amount} ({p.durationDays} days)
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-bold text-zinc-700 mb-1">Custom ₹ (optional)</label>
                  <input
                    type="number"
                    min={1}
                    placeholder="Override ₹"
                    value={qrModalCustomAmount}
                    onChange={(e) => setQrModalCustomAmount(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-[#FCFBFA]"
                  />
                </div>
                <div>
                  <label className="block font-bold text-zinc-700 mb-1">Custom Days (optional)</label>
                  <input
                    type="number"
                    min={1}
                    placeholder="Override days"
                    value={qrModalCustomDays}
                    onChange={(e) => setQrModalCustomDays(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-[#FCFBFA]"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-zinc-700 mb-2">2. Pop Up Target</label>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: "ADMIN" as const, label: "Admin", icon: ShieldCheck },
                    { id: "POS" as const, label: "POS App", icon: Monitor },
                    { id: "BOTH" as const, label: "Both", icon: Sparkles },
                  ].map((opt) => {
                    const selected = qrModalTarget === opt.id;
                    const Icon = opt.icon;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setQrModalTarget(opt.id)}
                        className={`p-2.5 rounded-xl border text-left cursor-pointer ${
                          selected
                            ? "border-[#E46254] bg-[#E46254]/[0.08]"
                            : "border-zinc-200 bg-white hover:bg-zinc-50"
                        }`}
                      >
                        <Icon size={14} className={selected ? "text-[#E46254]" : "text-zinc-400"} />
                        <p className="mt-1 font-bold text-zinc-950">{opt.label}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    const target = qrModalRest;
                    setQrModalRest(null);
                    void handleGeneratePayLink(
                      target,
                      qrModalPlanId,
                      qrModalCustomAmount,
                      qrModalCustomDays
                    );
                  }}
                  className="px-3.5 py-2.5 rounded-xl border border-zinc-200 font-semibold text-zinc-700 hover:bg-zinc-50 cursor-pointer"
                >
                  Copy Link Instead
                </button>
                <button
                  type="button"
                  disabled={pushingQr}
                  onClick={() =>
                    void handlePushQrLive(
                      qrModalRest,
                      qrModalPlanId,
                      qrModalTarget,
                      qrModalCustomAmount,
                      qrModalCustomDays
                    )
                  }
                  className="flex-1 py-2.5 px-4 rounded-xl bg-[#E46254] hover:bg-[#d55446] text-white font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {pushingQr ? <Loader2 size={14} className="animate-spin" /> : <QrCode size={14} />}
                  <span>{pushingQr ? "Pushing..." : "Push QR Live"}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Pause Modal */}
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
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-800 cursor-pointer"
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
                  className="px-4 py-2.5 rounded-xl border border-zinc-200 text-xs font-semibold text-zinc-700 cursor-pointer"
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
                    await quickUpdateRestaurant(target, "BLOCKED", 0, reason);
                  }}
                  className="flex-1 py-2.5 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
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

export default function FounderConsolePage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#FBFBFC] flex items-center justify-center text-zinc-500">
          <Loader2 className="animate-spin" size={28} />
        </div>
      }
    >
      <FounderConsoleInner />
    </Suspense>
  );
}
