"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/utils/supabase/client";
import { evaluateRestaurantAccount, isFounderEmail } from "@/utils/accountGate";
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
} from "lucide-react";

export default function FounderConsolePage() {
  const supabase = createClient();
  const router = useRouter();

  const [authChecking, setAuthChecking] = useState(true);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [isAuthorized, setIsAuthorized] = useState(false);

  const [activeTab, setActiveTab] = useState<"RESTAURANTS" | "LEADS">("RESTAURANTS");
  const [restaurants, setRestaurants] = useState<any[]>([]);
  const [demoLeads, setDemoLeads] = useState<any[]>([]);
  const [leadsError, setLeadsError] = useState<string | null>(null);
  const [loadingData, setLoadingData] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "TRIAL" | "ACTIVE" | "BLOCKED" | "EXPIRED">("ALL");
  const [actionId, setActionId] = useState<string | null>(null);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);
  const [blockReasonDraft, setBlockReasonDraft] = useState<Record<string, string>>({});

  const showBanner = (msg: string) => {
    setBannerMsg(msg);
    setTimeout(() => setBannerMsg(null), 4500);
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
      }
    };
    checkFounder();
  }, []);

  const updateRestaurantAccount = async (
    rest: any,
    nextStatus: "ACTIVE" | "TRIAL" | "BLOCKED",
    extraDays: number = 0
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
          ? (blockReasonDraft[rest.id] || "").trim() || "Account paused by administrator. Contact TableTapy to reactivate."
          : "";

      const plan =
        nextStatus === "ACTIVE"
          ? "Pro Active"
          : nextStatus === "TRIAL"
          ? "14-Day Free Trial"
          : rest.subscription_plan || existingBg?.saasAccount?.plan || "Paused";

      const nextBg = {
        ...existingBg,
        saasAccount: {
          status: nextStatus,
          plan,
          trialEndsAt: nextTrialEndsAt,
          reason,
        },
      };

      // First try updating top-level columns + bg_image together
      const { error: colErr } = await supabase
        .from("restaurants")
        .update({
          account_status: nextStatus,
          trial_ends_at: nextTrialEndsAt,
          blocked_reason: reason || null,
          subscription_plan: plan,
          bg_image: JSON.stringify(nextBg),
        })
        .eq("id", rest.id);

      if (colErr) {
        // Fallback if optional SaaS columns haven't been added via SQL yet
        const { error: fallbackErr } = await supabase
          .from("restaurants")
          .update({ bg_image: JSON.stringify(nextBg) })
          .eq("id", rest.id);
        if (fallbackErr) throw fallbackErr;
      }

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
        </div>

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
                    </div>

                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
                      <input
                        type="text"
                        value={blockReasonDraft[rest.id] ?? ""}
                        onChange={(e) =>
                          setBlockReasonDraft((prev) => ({ ...prev, [rest.id]: e.target.value }))
                        }
                        placeholder="Optional block reason..."
                        className="px-3 py-2 rounded-xl border border-zinc-200 text-[12px] bg-zinc-50 focus:bg-white focus:border-[#E46254] outline-none sm:w-44"
                      />

                      <div className="flex items-center gap-2">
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
                            onClick={() => updateRestaurantAccount(rest, "BLOCKED")}
                            className="px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-[12px] font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                          >
                            <Ban size={13} />
                            <span>Block</span>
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
        ) : (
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
        )}
      </div>
    </div>
  );
}
