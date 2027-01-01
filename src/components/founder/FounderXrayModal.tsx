"use client";

import React, { useEffect, useState } from "react";
import {
  FEATURE_FLAG_CATALOG,
  FeatureFlagsMap,
  FounderFeatureKey,
  rowsToCsv,
} from "@/lib/founderAnalytics";
import { parseMenuCsv } from "@/utils/menuCatalogMeta";
import {
  HourlyRushChart,
  HorizontalBreakdown,
  TrendBarChart,
} from "@/components/founder/FounderCharts";
import {
  BarChart3,
  Check,
  Copy,
  Database,
  Download,
  ExternalLink,
  KeyRound,
  LayoutDashboard,
  Loader2,
  Plus,
  QrCode,
  RefreshCw,
  Save,
  Settings,
  ShieldAlert,
  Store,
  Trash2,
  Upload,
  UtensilsCrossed,
  X,
} from "lucide-react";

type XrayTab = "CONTROL" | "REPORTS" | "TABLES" | "MENU" | "SETTINGS" | "DATA";

interface FounderXrayModalProps {
  restaurantId: string | null;
  onClose: () => void;
  onEnterStore: (rest: any, destination: "/admin" | "/dashboard/pos") => void;
  onMutated: () => void;
  onBanner: (msg: string) => void;
}

export function FounderXrayModal({
  restaurantId,
  onClose,
  onEnterStore,
  onMutated,
  onBanner,
}: FounderXrayModalProps) {
  const [tab, setTab] = useState<XrayTab>("CONTROL");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [data, setData] = useState<any>(null);
  const [loadErr, setLoadErr] = useState("");

  // Account & Control state
  const [nameInput, setNameInput] = useState("");
  const [slugInput, setSlugInput] = useState("");
  const [addressInput, setAddressInput] = useState("");
  const [businessTypeInput, setBusinessTypeInput] = useState<"RESTAURANT" | "HOTEL">("RESTAURANT");
  const [statusInput, setStatusInput] = useState("TRIAL");
  const [planInput, setPlanInput] = useState("");
  const [expiryDateInput, setExpiryDateInput] = useState("");
  const [reasonInput, setReasonInput] = useState("");
  const [flags, setFlags] = useState<FeatureFlagsMap>({
    qrOrdering: true,
    kds: true,
    loyalty: true,
    inventory: true,
    promotions: true,
    reports: true,
  });

  // PINs & Auth reset state
  const [newAdminPin, setNewAdminPin] = useState("");
  const [newPosUid, setNewPosUid] = useState("");
  const [newPosPin, setNewPosPin] = useState("");
  const [passwordDraftByUser, setPasswordDraftByUser] = useState<Record<string, string>>({});
  const [magicLink, setMagicLink] = useState("");
  const [dangerSlugConfirm, setDangerSlugConfirm] = useState("");

  // Tables tab state
  const [newTableName, setNewTableName] = useState("");
  const [newTableType, setNewTableType] = useState("TABLE");
  const [newTableCode, setNewTableCode] = useState("");
  const [renamingTableId, setRenamingTableId] = useState<string | null>(null);
  const [renameTableText, setRenameTableText] = useState("");

  // Menu tab state
  const [menuSearch, setMenuSearch] = useState("");
  const [newDishName, setNewDishName] = useState("");
  const [newDishCategory, setNewDishCategory] = useState("Mains");
  const [newDishPrice, setNewDishPrice] = useState("");
  const [newDishTakeaway, setNewDishTakeaway] = useState("");
  const [newDishGst, setNewDishGst] = useState("5");
  const [newDishVeg, setNewDishVeg] = useState(true);
  const [csvOpen, setCsvOpen] = useState(false);
  const [csvText, setCsvText] = useState("");
  const [editingPriceId, setEditingPriceId] = useState<string | null>(null);
  const [editPriceVal, setEditPriceVal] = useState("");

  // Settings tab state
  const [upiInput, setUpiInput] = useState("");
  const [gstinInput, setGstinInput] = useState("");
  const [fssaiInput, setFssaiInput] = useState("");
  const [headerTextInput, setHeaderTextInput] = useState("");
  const [footerTextInput, setFooterTextInput] = useState("");
  const [primaryColorInput, setPrimaryColorInput] = useState("#E46254");
  const [serviceChargeInput, setServiceChargeInput] = useState("0");
  const [packagingFeeInput, setPackagingFeeInput] = useState("0");
  const [rawBgJsonInput, setRawBgJsonInput] = useState("");
  const [rawPatternInput, setRawPatternInput] = useState("");

  // Data tab state
  const [dataSubTab, setDataSubTab] = useState<
    "ORDERS" | "INVOICES" | "CUSTOMERS" | "ORDER_LOGS" | "FOUNDER_LOGS"
  >("ORDERS");
  const [copiedId, setCopiedId] = useState("");

  const syncFormState = (payload: any) => {
    const r = payload?.restaurant;
    if (!r) return;
    setNameInput(r.name || "");
    setSlugInput(r.slug || "");
    setAddressInput(r.address || "");
    setBusinessTypeInput(r.business_type === "HOTEL" ? "HOTEL" : "RESTAURANT");
    setStatusInput(payload?.gate?.status || r.account_status || "TRIAL");
    setPlanInput(r.subscription_plan || payload?.gate?.plan || "");
    const rawExpiry = payload?.gate?.trialEndsAt || r.trial_ends_at;
    setExpiryDateInput(rawExpiry ? new Date(rawExpiry).toISOString().slice(0, 10) : "");
    setReasonInput(r.blocked_reason || "");
    if (payload?.featureFlags) setFlags(payload.featureFlags);
    setNewPosUid(payload?.posCredentials?.uid || "");
    setNewPosPin(payload?.posCredentials?.pin || "");
    setPrimaryColorInput(r.primary_color || "#E46254");

    const bg = payload?.bgConfig || {};
    setUpiInput(String(bg.upiId || bg.upi_vpa || ""));
    setGstinInput(String(bg.gstin || bg.gstNumber || ""));
    setFssaiInput(String(bg.fssai || bg.fssaiLicense || ""));
    setHeaderTextInput(String(bg.receiptHeader || bg.headerText || ""));
    setFooterTextInput(String(bg.receiptFooter || bg.footerText || ""));
    setServiceChargeInput(String(bg.serviceChargePct ?? bg.serviceCharge ?? 0));
    setPackagingFeeInput(String(bg.packagingCharge ?? bg.packagingFee ?? 0));
    setRawBgJsonInput(JSON.stringify(bg, null, 2));
    setRawPatternInput(String(r.bg_pattern || ""));
  };

  const fetchXray = async () => {
    if (!restaurantId) return;
    setLoading(true);
    setLoadErr("");
    try {
      const res = await fetch(`/api/founder/restaurant?id=${encodeURIComponent(restaurantId)}`, {
        cache: "no-store",
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) {
        setLoadErr(json?.error || "Could not load restaurant details.");
        return;
      }
      setData(json);
      syncFormState(json);
    } catch (err: any) {
      setLoadErr(err?.message || "Failed loading X-Ray.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (restaurantId) {
      setMagicLink("");
      setDangerSlugConfirm("");
      void fetchXray();
    } else {
      setData(null);
    }
  }, [restaurantId]);

  if (!restaurantId) return null;

  const rest = data?.restaurant;

  const patchRestaurant = async (payload: Record<string, any>, msg: string) => {
    if (!restaurantId) return;
    setSaving(true);
    try {
      const res = await fetch("/api/founder/restaurant", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: restaurantId, ...payload }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) {
        onBanner(`Error: ${json?.error || "Update failed."}`);
        return json;
      }
      onBanner(msg);
      onMutated();
      await fetchXray();
      return json;
    } finally {
      setSaving(false);
    }
  };

  const extendDays = async (days: number) => {
    const baseMs = expiryDateInput
      ? Math.max(Date.now(), new Date(`${expiryDateInput}T23:59:59Z`).getTime())
      : Date.now();
    const nextIso = new Date(baseMs + days * 86400000).toISOString();
    setExpiryDateInput(nextIso.slice(0, 10));
    await patchRestaurant(
      {
        trial_ends_at: nextIso,
        account_status: statusInput === "BLOCKED" ? "TRIAL" : statusInput,
      },
      `Extended access by +${days} days.`
    );
  };

  const addLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTableName.trim()) return;
    setSaving(true);
    try {
      const res = await fetch("/api/founder/restaurant/resources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          restaurantId,
          resource: "location",
          name: newTableName.trim(),
          type: newTableType,
          secure_code: newTableCode.trim() || undefined,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) {
        onBanner(`Error: ${json?.error || "Could not add table."}`);
        return;
      }
      setNewTableName("");
      setNewTableCode("");
      onBanner(`Added ${newTableType} "${json.row.name}".`);
      onMutated();
      await fetchXray();
    } finally {
      setSaving(false);
    }
  };

  const addMenuItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDishName.trim()) return;
    setSaving(true);
    try {
      const res = await fetch("/api/founder/restaurant/resources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          restaurantId,
          resource: "menu_item",
          name: newDishName.trim(),
          category: newDishCategory.trim() || "Mains",
          base_price: Number(newDishPrice || 0),
          takeaway_price: newDishTakeaway.trim() || undefined,
          gst_rate: newDishGst.trim() || undefined,
          is_veg: newDishVeg,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) {
        onBanner(`Error: ${json?.error || "Could not add dish."}`);
        return;
      }
      setNewDishName("");
      setNewDishPrice("");
      setNewDishTakeaway("");
      onBanner(`Added "${json.row.name}" to menu.`);
      onMutated();
      await fetchXray();
    } finally {
      setSaving(false);
    }
  };

  const handleBulkCsvMenu = async () => {
    const { rows, errors } = parseMenuCsv(csvText);
    if (rows.length === 0) {
      onBanner(errors[0] || "No valid CSV rows found.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/founder/restaurant/resources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          restaurantId,
          resource: "menu_item",
          items: rows,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) {
        onBanner(`Error: ${json?.error || "CSV import failed."}`);
        return;
      }
      setCsvOpen(false);
      setCsvText("");
      onBanner(`Imported ${rows.length} dishes to ${rest?.name}.`);
      onMutated();
      await fetchXray();
    } finally {
      setSaving(false);
    }
  };

  const deleteResource = async (resource: string, id: string, label: string) => {
    if (!window.confirm(`Delete ${label}?`)) return;
    setSaving(true);
    try {
      const res = await fetch(
        `/api/founder/restaurant/resources?resource=${encodeURIComponent(resource)}&id=${encodeURIComponent(id)}`,
        { method: "DELETE" }
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) {
        onBanner(`Error: ${json?.error || "Delete failed."}`);
        return;
      }
      onBanner(`Deleted ${label}.`);
      onMutated();
      await fetchXray();
    } finally {
      setSaving(false);
    }
  };

  const patchResource = async (resource: string, id: string, updates: Record<string, any>, msg: string) => {
    setSaving(true);
    try {
      const res = await fetch("/api/founder/restaurant/resources", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resource, id, updates }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) {
        onBanner(`Error: ${json?.error || "Update failed."}`);
        return;
      }
      onBanner(msg);
      await fetchXray();
    } finally {
      setSaving(false);
    }
  };

  const filteredMenu = (data?.menuItems || []).filter((item: any) => {
    const q = menuSearch.trim().toLowerCase();
    return (
      !q ||
      String(item.name || "").toLowerCase().includes(q) ||
      String(item.category || "").toLowerCase().includes(q)
    );
  });

  const downloadCsv = (filename: string, rows: any[]) => {
    const csv = rowsToCsv(rows);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const tablePerfById = new Map<string, any>(
    (data?.analytics?.tablePerformance || []).map((t: any) => [t.id, t])
  );

  return (
    <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex justify-end">
      <div className="w-full max-w-5xl bg-[#FBFBFC] h-full shadow-2xl border-l border-zinc-200 flex flex-col overflow-hidden text-zinc-900">
        {/* Top Bar */}
        <div className="bg-white border-b border-zinc-200 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="px-2 py-0.5 rounded-full bg-zinc-900 text-white text-[10px] font-bold uppercase tracking-wider">
                X-Ray Mode
              </span>
              <h2 className="text-base sm:text-lg font-bold text-zinc-950 truncate">
                {rest?.name || "Loading store..."}
              </h2>
              {data?.gate && (
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                    data.gate.status === "ACTIVE"
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                      : data.gate.status === "TRIAL"
                      ? "bg-amber-50 text-amber-700 border-amber-200"
                      : "bg-rose-50 text-rose-700 border-rose-200"
                  }`}
                >
                  {data.gate.status}
                </span>
              )}
            </div>
            {rest?.slug && (
              <a
                href={`https://${rest.slug}.tabletapy.online`}
                target="_blank"
                rel="noreferrer"
                className="text-[11.5px] font-mono text-[#C86256] hover:underline inline-flex items-center gap-1 mt-0.5"
              >
                <span>{rest.slug}.tabletapy.online</span>
                <ExternalLink size={10} />
              </a>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {rest && (
              <>
                <button
                  type="button"
                  onClick={() => onEnterStore(rest, "/admin")}
                  className="px-3 py-1.5 rounded-xl bg-zinc-900 hover:bg-black text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Store size={13} />
                  <span>Open Admin</span>
                </button>
                <button
                  type="button"
                  onClick={() => onEnterStore(rest, "/dashboard/pos")}
                  className="px-3 py-1.5 rounded-xl bg-[#E46254] hover:bg-[#d55446] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <LayoutDashboard size={13} />
                  <span>Open POS</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => void fetchXray()}
              disabled={loading}
              className="p-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-600 cursor-pointer"
              title="Refresh X-Ray"
            >
              <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-600 cursor-pointer"
              aria-label="Close X-Ray"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {/* Sub-Tabs */}
        <div className="bg-white border-b border-zinc-200 px-5 py-2 flex items-center gap-1.5 overflow-x-auto shrink-0">
          {(
            [
              { id: "CONTROL", label: "Control & Plan", icon: KeyRound },
              { id: "REPORTS", label: "Reports & Graphs", icon: BarChart3 },
              { id: "TABLES", label: `Tables & Scans (${data?.locations?.length ?? 0})`, icon: QrCode },
              { id: "MENU", label: `Menu (${data?.menuItems?.length ?? 0})`, icon: UtensilsCrossed },
              { id: "SETTINGS", label: "Settings & Raw", icon: Settings },
              { id: "DATA", label: `Orders & Data (${data?.orders?.length ?? 0})`, icon: Database },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                  tab === item.id
                    ? "bg-zinc-950 text-white"
                    : "text-zinc-600 hover:text-zinc-950 hover:bg-zinc-100"
                }`}
              >
                <Icon size={13} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {loading && !data ? (
            <div className="py-20 flex flex-col items-center justify-center text-zinc-500 gap-2">
              <Loader2 size={24} className="animate-spin text-[#E46254]" />
              <span className="text-xs font-medium">Loading full restaurant intelligence...</span>
            </div>
          ) : loadErr ? (
            <div className="p-5 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
              {loadErr}
            </div>
          ) : (
            <>
              {tab === "CONTROL" && (
                <div className="space-y-5">
                  {/* Account + Plan Control */}
                  <div className="bg-white border border-zinc-200/80 rounded-2xl p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-bold text-zinc-950">Store Identity, Plan & Expiry</h3>
                      <div className="flex items-center gap-1.5">
                        {[7, 30, 365].map((d) => (
                          <button
                            key={d}
                            type="button"
                            disabled={saving}
                            onClick={() => void extendDays(d)}
                            className="px-2.5 py-1 rounded-lg border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 text-[11px] font-semibold cursor-pointer"
                          >
                            +{d}d
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                      <div>
                        <label className="block font-bold text-zinc-600 mb-1">Restaurant Name</label>
                        <input
                          value={nameInput}
                          onChange={(e) => setNameInput(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-[#FCFBFA]"
                        />
                      </div>
                      <div>
                        <label className="block font-bold text-zinc-600 mb-1">Subdomain Slug</label>
                        <input
                          value={slugInput}
                          onChange={(e) => setSlugInput(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-[#FCFBFA] font-mono"
                        />
                      </div>
                      <div>
                        <label className="block font-bold text-zinc-600 mb-1">Business Type</label>
                        <select
                          value={businessTypeInput}
                          onChange={(e) => setBusinessTypeInput(e.target.value as any)}
                          className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-[#FCFBFA]"
                        >
                          <option value="RESTAURANT">RESTAURANT</option>
                          <option value="HOTEL">HOTEL</option>
                        </select>
                      </div>
                      <div>
                        <label className="block font-bold text-zinc-600 mb-1">Account Status</label>
                        <select
                          value={statusInput}
                          onChange={(e) => setStatusInput(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-[#FCFBFA] font-semibold"
                        >
                          <option value="TRIAL">TRIAL</option>
                          <option value="ACTIVE">ACTIVE (Paid)</option>
                          <option value="BLOCKED">BLOCKED (Paused)</option>
                          <option value="EXPIRED">EXPIRED</option>
                        </select>
                      </div>
                      <div>
                        <label className="block font-bold text-zinc-600 mb-1">Subscription Plan</label>
                        <input
                          value={planInput}
                          onChange={(e) => setPlanInput(e.target.value)}
                          placeholder="Full Suite Monthly (₹999)"
                          className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-[#FCFBFA]"
                        />
                      </div>
                      <div>
                        <label className="block font-bold text-zinc-600 mb-1">Exact Expiry Date</label>
                        <input
                          type="date"
                          value={expiryDateInput}
                          onChange={(e) => setExpiryDateInput(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-[#FCFBFA]"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <div>
                        <label className="block font-bold text-zinc-600 mb-1">Store Address</label>
                        <input
                          value={addressInput}
                          onChange={(e) => setAddressInput(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-[#FCFBFA]"
                        />
                      </div>
                      <div>
                        <label className="block font-bold text-zinc-600 mb-1">Block / Pause Reason</label>
                        <input
                          value={reasonInput}
                          onChange={(e) => setReasonInput(e.target.value)}
                          placeholder="Shown when account is paused"
                          className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-[#FCFBFA]"
                        />
                      </div>
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() =>
                          void patchRestaurant(
                            {
                              name: nameInput.trim(),
                              slug: slugInput.trim(),
                              address: addressInput.trim(),
                              business_type: businessTypeInput,
                              account_status: statusInput,
                              subscription_plan: planInput.trim(),
                              trial_ends_at: expiryDateInput
                                ? new Date(`${expiryDateInput}T23:59:59Z`).toISOString()
                                : null,
                              blocked_reason: reasonInput.trim(),
                            },
                            "Saved store account & plan settings."
                          )
                        }
                        className="px-4 py-2 rounded-xl bg-zinc-900 hover:bg-black text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <Save size={13} />
                        <span>Save Account Settings</span>
                      </button>
                    </div>
                  </div>

                  {/* Per-Restaurant Feature Flags */}
                  <div className="bg-white border border-zinc-200/80 rounded-2xl p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-bold text-zinc-950">Feature Access Switches</h3>
                        <p className="text-[11.5px] text-zinc-500">
                          Override individual modules for this restaurant regardless of plan
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setFlags({
                              reports: true,
                              qrOrdering: false,
                              kds: false,
                              loyalty: false,
                              inventory: false,
                              promotions: false,
                            })
                          }
                          className="px-2.5 py-1 rounded-lg border border-zinc-200 text-[11px] font-semibold hover:bg-zinc-50 cursor-pointer"
                        >
                          Base (₹699)
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setFlags({
                              reports: true,
                              qrOrdering: true,
                              kds: true,
                              loyalty: true,
                              inventory: true,
                              promotions: true,
                            })
                          }
                          className="px-2.5 py-1 rounded-lg bg-[#E46254]/10 text-[#C86256] border border-[#E46254]/30 text-[11px] font-semibold cursor-pointer"
                        >
                          Enable All (₹999)
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                      {FEATURE_FLAG_CATALOG.map((spec) => {
                        const enabled = Boolean(flags[spec.key]);
                        return (
                          <button
                            key={spec.key}
                            type="button"
                            onClick={() =>
                              setFlags((prev) => ({
                                ...prev,
                                [spec.key]: !prev[spec.key as FounderFeatureKey],
                              }))
                            }
                            className={`p-3 rounded-xl border text-left flex items-start justify-between gap-2 cursor-pointer transition-colors ${
                              enabled
                                ? "bg-emerald-50/60 border-emerald-200"
                                : "bg-zinc-50 border-zinc-200 opacity-75"
                            }`}
                          >
                            <div>
                              <p className="text-xs font-bold text-zinc-900">{spec.label}</p>
                              <p className="text-[11px] text-zinc-500 mt-0.5">{spec.description}</p>
                            </div>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                enabled
                                  ? "bg-emerald-600 text-white"
                                  : "bg-zinc-300 text-zinc-700"
                              }`}
                            >
                              {enabled ? "ON" : "OFF"}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() =>
                          void patchRestaurant({ featureFlags: flags }, "Updated feature toggles.")
                        }
                        className="px-4 py-2 rounded-xl bg-[#E46254] hover:bg-[#d55446] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <Save size={13} />
                        <span>Save Feature Flags</span>
                      </button>
                    </div>
                  </div>

                  {/* PINs & Auth Users */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <div className="bg-white border border-zinc-200/80 rounded-2xl p-5 space-y-3 text-xs">
                      <h3 className="text-sm font-bold text-zinc-950">PINs & POS Terminal Credentials</h3>
                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <label className="block font-bold text-zinc-600 mb-1">POS UID</label>
                          <input
                            value={newPosUid}
                            onChange={(e) => setNewPosUid(e.target.value)}
                            className="w-full px-2.5 py-2 rounded-xl border border-zinc-200 font-mono uppercase"
                          />
                        </div>
                        <div>
                          <label className="block font-bold text-zinc-600 mb-1">POS PIN (4d)</label>
                          <input
                            value={newPosPin}
                            maxLength={4}
                            onChange={(e) => setNewPosPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                            className="w-full px-2.5 py-2 rounded-xl border border-zinc-200 font-mono"
                          />
                        </div>
                        <div>
                          <label className="block font-bold text-zinc-600 mb-1">Reset Admin PIN</label>
                          <input
                            value={newAdminPin}
                            maxLength={4}
                            placeholder="Optional 4d"
                            onChange={(e) => setNewAdminPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                            className="w-full px-2.5 py-2 rounded-xl border border-zinc-200 font-mono"
                          />
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() =>
                          void patchRestaurant(
                            {
                              resetPins: {
                                posUid: newPosUid,
                                posPin: newPosPin,
                                ...(newAdminPin.length === 4 ? { adminPin: newAdminPin } : {}),
                              },
                            },
                            "Updated terminal & admin PINs."
                          )
                        }
                        className="px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-black text-white font-bold cursor-pointer"
                      >
                        Save Terminal / Admin PINs
                      </button>
                    </div>

                    <div className="bg-white border border-zinc-200/80 rounded-2xl p-5 space-y-3 text-xs">
                      <h3 className="text-sm font-bold text-zinc-950">
                        Linked Owner Logins ({(data?.linkedUsers || []).length})
                      </h3>
                      {(data?.linkedUsers || []).length === 0 ? (
                        <p className="text-zinc-500">No Supabase Auth user linked to this store ID yet.</p>
                      ) : (
                        <div className="space-y-2.5">
                          {(data?.linkedUsers || []).map((u: any) => (
                            <div key={u.id} className="p-2.5 rounded-xl bg-zinc-50 border border-zinc-200 space-y-2">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-zinc-900 truncate">{u.email}</span>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const res = await patchRestaurant(
                                      { authAction: { type: "magic_link", email: u.email } },
                                      `Generated magic login link for ${u.email}`
                                    );
                                    if (res?.actionLink) setMagicLink(res.actionLink);
                                  }}
                                  className="px-2 py-1 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-100 text-[11px] font-semibold cursor-pointer"
                                >
                                  Magic Login Link
                                </button>
                              </div>
                              <div className="flex items-center gap-2">
                                <input
                                  type="text"
                                  placeholder="New password (min 6 chars)"
                                  value={passwordDraftByUser[u.id] || ""}
                                  onChange={(e) =>
                                    setPasswordDraftByUser((prev) => ({
                                      ...prev,
                                      [u.id]: e.target.value,
                                    }))
                                  }
                                  className="flex-1 px-2.5 py-1.5 rounded-lg border border-zinc-200 bg-white text-xs"
                                />
                                <button
                                  type="button"
                                  disabled={(passwordDraftByUser[u.id] || "").length < 6}
                                  onClick={() =>
                                    void patchRestaurant(
                                      {
                                        authAction: {
                                          type: "set_password",
                                          userId: u.id,
                                          newPassword: passwordDraftByUser[u.id],
                                        },
                                      },
                                      `Password reset for ${u.email}`
                                    )
                                  }
                                  className="px-2.5 py-1.5 rounded-lg bg-zinc-900 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-40"
                                >
                                  Set Password
                                </button>
                              </div>
                            </div>
                          ))}
                          {magicLink && (
                            <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-2">
                              <span className="font-mono text-[11px] truncate text-emerald-900">{magicLink}</span>
                              <button
                                type="button"
                                onClick={() => {
                                  navigator.clipboard?.writeText(magicLink);
                                  onBanner("Copied magic link!");
                                }}
                                className="px-2 py-1 rounded bg-white border border-emerald-200 text-[11px] font-bold shrink-0 cursor-pointer"
                              >
                                Copy
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Danger Zone */}
                  <div className="bg-rose-50/70 border border-rose-200 rounded-2xl p-5 space-y-3 text-xs">
                    <div className="flex items-center gap-2 text-rose-800 font-bold text-sm">
                      <ShieldAlert size={16} />
                      <span>Danger Zone (Cleanup & Delete)</span>
                    </div>
                    <p className="text-rose-700">
                      Type exact slug <code className="font-mono font-bold">{rest?.slug}</code> to purge test orders or delete this entire restaurant permanently.
                    </p>
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                      <input
                        value={dangerSlugConfirm}
                        onChange={(e) => setDangerSlugConfirm(e.target.value)}
                        placeholder={`Type "${rest?.slug || ""}" to confirm`}
                        className="flex-1 px-3 py-2 rounded-xl border border-rose-300 bg-white font-mono outline-none"
                      />
                      <button
                        type="button"
                        disabled={
                          saving ||
                          dangerSlugConfirm.trim().toLowerCase() !== String(rest?.slug || "").toLowerCase()
                        }
                        onClick={async () => {
                          setSaving(true);
                          try {
                            const res = await fetch("/api/founder/restaurant/resources", {
                              method: "POST",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({
                                restaurantId,
                                resource: "order_action",
                                action: "purge_test_orders",
                                confirmSlug: dangerSlugConfirm.trim(),
                              }),
                            });
                            const json = await res.json().catch(() => ({}));
                            if (!res.ok || !json?.ok) {
                              onBanner(json?.error || "Could not purge orders.");
                              return;
                            }
                            onBanner("Purged all orders for store.");
                            onMutated();
                            await fetchXray();
                          } finally {
                            setSaving(false);
                          }
                        }}
                        className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold cursor-pointer disabled:opacity-40"
                      >
                        Purge All Orders
                      </button>
                      <button
                        type="button"
                        disabled={
                          saving ||
                          dangerSlugConfirm.trim().toLowerCase() !== String(rest?.slug || "").toLowerCase()
                        }
                        onClick={async () => {
                          setSaving(true);
                          try {
                            const res = await fetch(
                              `/api/founder/restaurant?id=${encodeURIComponent(
                                restaurantId
                              )}&confirmSlug=${encodeURIComponent(dangerSlugConfirm.trim())}`,
                              { method: "DELETE" }
                            );
                            const json = await res.json().catch(() => ({}));
                            if (!res.ok || !json?.ok) {
                              onBanner(json?.error || "Delete failed.");
                              return;
                            }
                            onBanner(`Deleted ${rest?.name}.`);
                            onMutated();
                            onClose();
                          } finally {
                            setSaving(false);
                          }
                        }}
                        className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold cursor-pointer disabled:opacity-40"
                      >
                        Delete Restaurant Forever
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {tab === "REPORTS" && (
                <div className="space-y-5">
                  <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
                    {[
                      { label: "Today Revenue", val: `₹${Math.round(data?.telemetry?.revenueToday || 0).toLocaleString("en-IN")}` },
                      { label: "30d Revenue", val: `₹${Math.round(data?.telemetry?.revenueMonth || 0).toLocaleString("en-IN")}` },
                      { label: "All-Time GMV", val: `₹${Math.round(data?.telemetry?.revenueTotal || 0).toLocaleString("en-IN")}` },
                      { label: "QR Scans Today", val: String(data?.telemetry?.scansToday || 0) },
                      { label: "QR Scans Total", val: String(data?.telemetry?.scansTotal || 0) },
                      { label: "Scan → Order %", val: `${data?.telemetry?.conversionPct || 0}%` },
                    ].map((kpi) => (
                      <div key={kpi.label} className="bg-white border border-zinc-200/80 rounded-2xl p-3.5">
                        <span className="text-[10.5px] font-bold uppercase tracking-wider text-zinc-400">
                          {kpi.label}
                        </span>
                        <p className="text-xl font-bold text-zinc-950 mt-1 tabular-nums">{kpi.val}</p>
                      </div>
                    ))}
                  </div>

                  {data?.qrScansMissingTable && (
                    <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                      Run <code className="font-mono font-bold">supabase_founder_godmode.sql</code> in Supabase SQL Editor to start recording live <code className="font-mono font-bold">qr_scans</code> counts.
                    </div>
                  )}

                  <TrendBarChart
                    data={data?.analytics?.dailySeries || []}
                    title="14-Day Store Performance"
                    subtitle="Revenue, orders, and QR scans per day (IST)"
                  />

                  <HourlyRushChart data={data?.analytics?.hourlyBuckets || []} />

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <HorizontalBreakdown
                      title="Payment Tender Breakdown"
                      emptyLabel="No order tenders recorded yet."
                      rows={(data?.analytics?.paymentSplit || []).map((p: any) => ({
                        label: p.method,
                        subLabel: `${p.count} orders`,
                        valueText: `₹${Math.round(p.amount).toLocaleString("en-IN")}`,
                        valueNum: p.amount,
                      }))}
                    />
                    <HorizontalBreakdown
                      title="Top Selling Dishes"
                      emptyLabel="No item sales recorded yet."
                      rows={(data?.analytics?.topDishes || []).map((d: any) => ({
                        label: d.name,
                        subLabel: `${d.qty} sold`,
                        valueText: `₹${Math.round(d.revenue).toLocaleString("en-IN")}`,
                        valueNum: d.revenue,
                      }))}
                    />
                  </div>
                </div>
              )}

              {tab === "TABLES" && (
                <div className="space-y-4">
                  <form
                    onSubmit={addLocation}
                    className="bg-white border border-zinc-200/80 rounded-2xl p-4 flex flex-col sm:flex-row items-stretch sm:items-end gap-2.5 text-xs"
                  >
                    <div className="flex-1">
                      <label className="block font-bold text-zinc-600 mb-1">Table / Room Name *</label>
                      <input
                        required
                        value={newTableName}
                        onChange={(e) => setNewTableName(e.target.value)}
                        placeholder="e.g. Table 9 or Garden 2"
                        className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-[#FCFBFA]"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-zinc-600 mb-1">Type</label>
                      <select
                        value={newTableType}
                        onChange={(e) => setNewTableType(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-[#FCFBFA]"
                      >
                        <option value="TABLE">TABLE</option>
                        <option value="ROOM">ROOM</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-bold text-zinc-600 mb-1">Custom QR Code (opt)</label>
                      <input
                        value={newTableCode}
                        onChange={(e) => setNewTableCode(e.target.value)}
                        placeholder="Auto"
                        className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-[#FCFBFA] font-mono"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={saving}
                      className="px-4 py-2 rounded-xl bg-[#E46254] hover:bg-[#d55446] text-white font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Plus size={14} />
                      <span>Add Table</span>
                    </button>
                  </form>

                  <div className="bg-white border border-zinc-200/80 rounded-2xl divide-y divide-zinc-100">
                    {(data?.locations || []).length === 0 ? (
                      <p className="p-8 text-center text-xs text-zinc-500">No tables created yet.</p>
                    ) : (
                      (data?.locations || []).map((loc: any) => {
                        const stats = tablePerfById.get(loc.id);
                        const qrUrl = rest?.slug
                          ? `https://${rest.slug}.tabletapy.online/r/${loc.secure_code}?scan=true`
                          : `/r/${loc.secure_code}?scan=true`;
                        return (
                          <div
                            key={loc.id}
                            className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                          >
                            <div className="space-y-1 min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                {renamingTableId === loc.id ? (
                                  <div className="flex items-center gap-1.5">
                                    <input
                                      value={renameTableText}
                                      onChange={(e) => setRenameTableText(e.target.value)}
                                      className="px-2 py-1 rounded-lg border border-zinc-300 text-xs font-bold"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => {
                                        void patchResource(
                                          "location",
                                          loc.id,
                                          { name: renameTableText.trim() },
                                          "Table renamed."
                                        );
                                        setRenamingTableId(null);
                                      }}
                                      className="px-2 py-1 rounded-lg bg-zinc-900 text-white font-semibold cursor-pointer"
                                    >
                                      Save
                                    </button>
                                  </div>
                                ) : (
                                  <span className="font-bold text-sm text-zinc-950">{loc.name}</span>
                                )}
                                <span className="px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-600 text-[10px] font-bold">
                                  {loc.type}
                                </span>
                                <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
                                  {stats?.scans || 0} scans
                                </span>
                                <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                                  {stats?.orders || 0} orders · ₹{Math.round(stats?.revenue || 0)}
                                </span>
                              </div>
                              <p className="font-mono text-[11px] text-zinc-400 truncate">{qrUrl}</p>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  navigator.clipboard?.writeText(qrUrl);
                                  setCopiedId(loc.id);
                                  setTimeout(() => setCopiedId(""), 1500);
                                }}
                                className="px-2.5 py-1.5 rounded-lg border border-zinc-200 hover:bg-zinc-50 font-semibold inline-flex items-center gap-1 cursor-pointer"
                              >
                                {copiedId === loc.id ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
                                <span>{copiedId === loc.id ? "Copied" : "QR URL"}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setRenamingTableId(loc.id);
                                  setRenameTableText(loc.name);
                                }}
                                className="px-2.5 py-1.5 rounded-lg border border-zinc-200 hover:bg-zinc-50 font-semibold cursor-pointer"
                              >
                                Rename
                              </button>
                              <button
                                type="button"
                                onClick={() => void deleteResource("location", loc.id, loc.name)}
                                className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 cursor-pointer"
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}

              {tab === "MENU" && (
                <div className="space-y-4">
                  <form
                    onSubmit={addMenuItem}
                    className="bg-white border border-zinc-200/80 rounded-2xl p-4 space-y-3 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-zinc-950 text-sm">Add Dish Directly</span>
                      <button
                        type="button"
                        onClick={() => setCsvOpen((v) => !v)}
                        className="px-3 py-1.5 rounded-xl border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Upload size={12} />
                        <span>{csvOpen ? "Hide CSV" : "Bulk CSV Import"}</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5">
                      <input
                        required
                        value={newDishName}
                        onChange={(e) => setNewDishName(e.target.value)}
                        placeholder="Dish Name *"
                        className="col-span-2 px-3 py-2 rounded-xl border border-zinc-200 bg-[#FCFBFA]"
                      />
                      <input
                        value={newDishCategory}
                        onChange={(e) => setNewDishCategory(e.target.value)}
                        placeholder="Category"
                        className="px-3 py-2 rounded-xl border border-zinc-200 bg-[#FCFBFA]"
                      />
                      <input
                        type="number"
                        min={0}
                        required
                        value={newDishPrice}
                        onChange={(e) => setNewDishPrice(e.target.value)}
                        placeholder="Price ₹ *"
                        className="px-3 py-2 rounded-xl border border-zinc-200 bg-[#FCFBFA]"
                      />
                      <input
                        type="number"
                        min={0}
                        value={newDishTakeaway}
                        onChange={(e) => setNewDishTakeaway(e.target.value)}
                        placeholder="Takeaway ₹"
                        className="px-3 py-2 rounded-xl border border-zinc-200 bg-[#FCFBFA]"
                      />
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setNewDishVeg((v) => !v)}
                          className={`px-2.5 py-2 rounded-xl border font-bold cursor-pointer ${
                            newDishVeg
                              ? "bg-emerald-50 border-emerald-200 text-emerald-700"
                              : "bg-rose-50 border-rose-200 text-rose-700"
                          }`}
                        >
                          {newDishVeg ? "VEG" : "NON-VEG"}
                        </button>
                        <button
                          type="submit"
                          disabled={saving}
                          className="flex-1 py-2 rounded-xl bg-[#E46254] hover:bg-[#d55446] text-white font-bold cursor-pointer"
                        >
                          + Add
                        </button>
                      </div>
                    </div>

                    {csvOpen && (
                      <div className="pt-2 border-t border-zinc-100 space-y-2">
                        <p className="text-[11px] text-zinc-500">
                          Headers: <code className="font-mono">name,category,base_price,takeaway_price,gst_rate,hsn_code,is_veg,is_available,dayparts,description</code>
                        </p>
                        <textarea
                          rows={4}
                          value={csvText}
                          onChange={(e) => setCsvText(e.target.value)}
                          placeholder="Paneer Butter Masala,Mains,260,280,5,996331,true,true,ALL,Rich tomato gravy"
                          className="w-full p-3 rounded-xl border border-zinc-200 bg-[#FCFBFA] font-mono text-xs"
                        />
                        <button
                          type="button"
                          disabled={saving || !csvText.trim()}
                          onClick={() => void handleBulkCsvMenu()}
                          className="px-4 py-2 rounded-xl bg-zinc-900 text-white font-bold cursor-pointer disabled:opacity-40"
                        >
                          Import CSV Dishes
                        </button>
                      </div>
                    )}
                  </form>

                  <div className="bg-white border border-zinc-200/80 rounded-2xl overflow-hidden">
                    <div className="p-3.5 border-b border-zinc-100 flex items-center justify-between gap-2">
                      <input
                        value={menuSearch}
                        onChange={(e) => setMenuSearch(e.target.value)}
                        placeholder="Filter menu dishes..."
                        className="flex-1 px-3 py-1.5 rounded-xl border border-zinc-200 text-xs outline-none focus:border-[#E46254]"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          downloadCsv(`${rest?.slug || "store"}-menu.csv`, data?.menuItems || [])
                        }
                        className="px-3 py-1.5 rounded-xl border border-zinc-200 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Download size={12} />
                        <span>Export CSV</span>
                      </button>
                    </div>

                    <div className="divide-y divide-zinc-100 max-h-[420px] overflow-y-auto">
                      {filteredMenu.map((item: any) => (
                        <div
                          key={item.id}
                          className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span
                                className={`w-2 h-2 rounded-full ${
                                  item.is_veg !== false ? "bg-emerald-600" : "bg-rose-600"
                                }`}
                              />
                              <span className="font-bold text-zinc-950 truncate">{item.name}</span>
                              <span className="text-[11px] text-zinc-400">{item.category}</span>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {editingPriceId === item.id ? (
                              <>
                                <input
                                  type="number"
                                  value={editPriceVal}
                                  onChange={(e) => setEditPriceVal(e.target.value)}
                                  className="w-20 px-2 py-1 rounded border border-zinc-300 font-mono"
                                />
                                <button
                                  type="button"
                                  onClick={() => {
                                    void patchResource(
                                      "menu_item",
                                      item.id,
                                      { base_price: Number(editPriceVal || 0) },
                                      `Updated price of ${item.name}`
                                    );
                                    setEditingPriceId(null);
                                  }}
                                  className="px-2 py-1 rounded bg-zinc-900 text-white font-semibold cursor-pointer"
                                >
                                  Save
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingPriceId(item.id);
                                  setEditPriceVal(String(item.base_price ?? 0));
                                }}
                                className="px-2 py-1 rounded-lg border border-zinc-200 font-mono font-bold hover:bg-zinc-50 cursor-pointer"
                                title="Click to change price"
                              >
                                ₹{item.base_price}
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() =>
                                void patchResource(
                                  "menu_item",
                                  item.id,
                                  { is_available: item.is_available === false },
                                  `Marked ${item.name} ${item.is_available === false ? "Available" : "86 / Out"}`
                                )
                              }
                              className={`px-2 py-1 rounded-lg font-bold cursor-pointer ${
                                item.is_available !== false
                                  ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                  : "bg-zinc-100 text-zinc-500 border border-zinc-200"
                              }`}
                            >
                              {item.is_available !== false ? "In Stock" : "86 Out"}
                            </button>

                            <button
                              type="button"
                              onClick={() => void deleteResource("menu_item", item.id, item.name)}
                              className="p-1.5 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 cursor-pointer"
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </div>
                      ))}
                      {filteredMenu.length === 0 && (
                        <p className="p-8 text-center text-zinc-500 text-xs">No menu items found.</p>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {tab === "SETTINGS" && (
                <div className="space-y-4 text-xs">
                  <div className="bg-white border border-zinc-200/80 rounded-2xl p-5 space-y-3">
                    <h3 className="text-sm font-bold text-zinc-950">Store Financial, Tax & Brand Settings</h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      <div>
                        <label className="block font-bold text-zinc-600 mb-1">Merchant UPI VPA</label>
                        <input
                          value={upiInput}
                          onChange={(e) => setUpiInput(e.target.value)}
                          placeholder="merchant@okicici"
                          className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-[#FCFBFA] font-mono"
                        />
                      </div>
                      <div>
                        <label className="block font-bold text-zinc-600 mb-1">GSTIN</label>
                        <input
                          value={gstinInput}
                          onChange={(e) => setGstinInput(e.target.value.toUpperCase())}
                          className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-[#FCFBFA] font-mono"
                        />
                      </div>
                      <div>
                        <label className="block font-bold text-zinc-600 mb-1">FSSAI License</label>
                        <input
                          value={fssaiInput}
                          onChange={(e) => setFssaiInput(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-[#FCFBFA] font-mono"
                        />
                      </div>
                      <div>
                        <label className="block font-bold text-zinc-600 mb-1">Primary Brand Color</label>
                        <input
                          value={primaryColorInput}
                          onChange={(e) => setPrimaryColorInput(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-[#FCFBFA] font-mono"
                        />
                      </div>
                      <div>
                        <label className="block font-bold text-zinc-600 mb-1">Service Charge (%)</label>
                        <input
                          type="number"
                          value={serviceChargeInput}
                          onChange={(e) => setServiceChargeInput(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-[#FCFBFA]"
                        />
                      </div>
                      <div>
                        <label className="block font-bold text-zinc-600 mb-1">Packaging Fee (₹)</label>
                        <input
                          type="number"
                          value={packagingFeeInput}
                          onChange={(e) => setPackagingFeeInput(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-[#FCFBFA]"
                        />
                      </div>
                      <div>
                        <label className="block font-bold text-zinc-600 mb-1">Bill Header Text</label>
                        <input
                          value={headerTextInput}
                          onChange={(e) => setHeaderTextInput(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-[#FCFBFA]"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block font-bold text-zinc-600 mb-1">Bill Footer Text</label>
                        <input
                          value={footerTextInput}
                          onChange={(e) => setFooterTextInput(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-[#FCFBFA]"
                        />
                      </div>
                    </div>
                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() =>
                          void patchRestaurant(
                            {
                              primary_color: primaryColorInput.trim(),
                              bgConfigPatch: {
                                upiId: upiInput.trim(),
                                gstin: gstinInput.trim(),
                                fssai: fssaiInput.trim(),
                                receiptHeader: headerTextInput,
                                receiptFooter: footerTextInput,
                                serviceChargePct: Number(serviceChargeInput || 0),
                                packagingCharge: Number(packagingFeeInput || 0),
                              },
                            },
                            "Saved store settings."
                          )
                        }
                        className="px-4 py-2 rounded-xl bg-zinc-900 hover:bg-black text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Save size={13} />
                        <span>Save Store Settings</span>
                      </button>
                    </div>
                  </div>

                  {/* Raw JSON God Mode */}
                  <div className="bg-white border border-zinc-200/80 rounded-2xl p-5 space-y-3">
                    <h3 className="text-sm font-bold text-zinc-950">Raw Config Override (`bg_image` & `bg_pattern`)</h3>
                    <div>
                      <label className="block font-bold text-zinc-600 mb-1">bg_pattern</label>
                      <input
                        value={rawPatternInput}
                        onChange={(e) => setRawPatternInput(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-[#FCFBFA] font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-zinc-600 mb-1">bg_image JSON</label>
                      <textarea
                        rows={10}
                        value={rawBgJsonInput}
                        onChange={(e) => setRawBgJsonInput(e.target.value)}
                        className="w-full p-3 rounded-xl border border-zinc-200 bg-zinc-950 text-emerald-300 font-mono text-[11.5px]"
                      />
                    </div>
                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => {
                          try {
                            JSON.parse(rawBgJsonInput);
                          } catch (err: any) {
                            onBanner(`Invalid JSON: ${err?.message}`);
                            return;
                          }
                          void patchRestaurant(
                            {
                              rawBgPattern: rawPatternInput,
                              rawBgImageJson: rawBgJsonInput,
                            },
                            "Saved raw store JSON config."
                          );
                        }}
                        className="px-4 py-2 rounded-xl bg-[#E46254] hover:bg-[#d55446] text-white font-bold cursor-pointer"
                      >
                        Apply Raw JSON Override
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {tab === "DATA" && (
                <div className="space-y-4 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-1.5">
                      {(
                        [
                          { id: "ORDERS", label: `Orders (${data?.orders?.length ?? 0})` },
                          { id: "INVOICES", label: `Invoices (${data?.invoices?.length ?? 0})` },
                          { id: "CUSTOMERS", label: `Customers (${data?.customers?.length ?? 0})` },
                          { id: "ORDER_LOGS", label: `Audit Watch (${data?.orderAuditLogs?.length ?? 0})` },
                          { id: "FOUNDER_LOGS", label: `Founder Log (${data?.founderAuditLogs?.length ?? 0})` },
                        ] as const
                      ).map((sub) => (
                        <button
                          key={sub.id}
                          type="button"
                          onClick={() => setDataSubTab(sub.id)}
                          className={`px-3 py-1.5 rounded-xl font-semibold cursor-pointer ${
                            dataSubTab === sub.id
                              ? "bg-zinc-950 text-white"
                              : "bg-white border border-zinc-200 text-zinc-700"
                          }`}
                        >
                          {sub.label}
                        </button>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        const map: Record<string, any[]> = {
                          ORDERS: data?.orders || [],
                          INVOICES: data?.invoices || [],
                          CUSTOMERS: data?.customers || [],
                          ORDER_LOGS: data?.orderAuditLogs || [],
                          FOUNDER_LOGS: data?.founderAuditLogs || [],
                        };
                        downloadCsv(`${rest?.slug || "store"}-${dataSubTab.toLowerCase()}.csv`, map[dataSubTab]);
                      }}
                      className="px-3 py-1.5 rounded-xl bg-white border border-zinc-200 font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Download size={12} />
                      <span>Download CSV</span>
                    </button>
                  </div>

                  <div className="bg-white border border-zinc-200/80 rounded-2xl divide-y divide-zinc-100 max-h-[480px] overflow-y-auto">
                    {dataSubTab === "ORDERS" &&
                      (data?.orders || []).map((ord: any) => (
                        <div key={ord.id} className="p-3.5 flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-bold text-zinc-950">{ord.table_no || "Counter"}</span>
                              <span className="font-mono font-bold text-[#C86256]">₹{Number(ord.total || 0).toFixed(2)}</span>
                              <span className="px-2 py-0.5 rounded bg-zinc-100 font-bold text-[10px]">{ord.status}</span>
                              {ord.payment_method && (
                                <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 font-bold text-[10px]">
                                  {ord.payment_method}
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-zinc-400 mt-0.5">
                              {new Date(ord.created_at).toLocaleString()} · {ord.customer_phone || "Guest"}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5">
                            {ord.status !== "COMPLETED" && (
                              <button
                                type="button"
                                onClick={() =>
                                  void patchResource(
                                    "order",
                                    ord.id,
                                    { status: "COMPLETED", payment_status: "PAID" },
                                    "Marked order completed."
                                  )
                                }
                                className="px-2 py-1 rounded-lg bg-emerald-600 text-white font-semibold cursor-pointer"
                              >
                                Complete
                              </button>
                            )}
                            {ord.status !== "CANCELLED" && (
                              <button
                                type="button"
                                onClick={() =>
                                  void patchResource("order", ord.id, { status: "CANCELLED" }, "Order cancelled.")
                                }
                                className="px-2 py-1 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 font-semibold cursor-pointer"
                              >
                                Cancel
                              </button>
                            )}
                          </div>
                        </div>
                      ))}

                    {dataSubTab === "INVOICES" &&
                      (data?.invoices || []).map((inv: any) => (
                        <div key={inv.id} className="p-3.5 flex items-center justify-between gap-2">
                          <div>
                            <span className="font-mono font-bold text-zinc-950">{inv.invoice_number}</span>
                            <span className="ml-2 text-zinc-600">{inv.customer_name || inv.table_no || "Walk-in"}</span>
                            {inv.buyer_gstin && (
                              <span className="ml-2 px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 font-mono text-[10px] font-bold">
                                B2B {inv.buyer_gstin}
                              </span>
                            )}
                          </div>
                          <span className="font-mono font-bold text-zinc-950">
                            ₹{Number(inv.grand_total || 0).toFixed(2)} ({inv.payment_method})
                          </span>
                        </div>
                      ))}

                    {dataSubTab === "CUSTOMERS" &&
                      (data?.customers || []).map((c: any) => (
                        <div key={c.id} className="p-3.5 flex items-center justify-between gap-2">
                          <div>
                            <span className="font-bold text-zinc-950">{c.name || "Guest"}</span>
                            <span className="ml-2 font-mono text-zinc-500">{c.phone}</span>
                          </div>
                          <span className="text-zinc-600">
                            {c.loyalty_points ?? 0} pts · {c.total_visits ?? 0} visits
                          </span>
                        </div>
                      ))}

                    {dataSubTab === "ORDER_LOGS" &&
                      (data?.orderAuditLogs || []).map((log: any) => (
                        <div key={log.id} className="p-3.5 flex items-center justify-between gap-2">
                          <div>
                            <span className="font-bold text-rose-700">{log.event_type}</span>
                            <span className="ml-2 text-zinc-800">{log.item_name || log.table_no}</span>
                            {log.reason && <span className="ml-2 text-zinc-500">({log.reason})</span>}
                          </div>
                          <span className="text-[11px] text-zinc-400">
                            {new Date(log.created_at).toLocaleString()}
                          </span>
                        </div>
                      ))}

                    {dataSubTab === "FOUNDER_LOGS" &&
                      (data?.founderAuditLogs || []).map((log: any) => (
                        <div key={log.id} className="p-3.5 flex items-center justify-between gap-2">
                          <div>
                            <span className="font-bold text-zinc-950">{log.action}</span>
                            <span className="ml-2 text-zinc-600">{log.summary}</span>
                          </div>
                          <span className="text-[11px] text-zinc-400">
                            {new Date(log.created_at).toLocaleString()}
                          </span>
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
