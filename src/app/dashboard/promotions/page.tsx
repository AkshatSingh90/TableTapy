"use client";

import React, { useState, useEffect, useMemo } from "react";
import {
  Sparkles,
  Coins,
  Check,
  Plus,
  Trash2,
  ShieldCheck,
  Save,
  RefreshCw,
  Gift,
  TrendingUp,
  Tag,
  BarChart3,
  Repeat,
  CalendarDays,
  ArrowUpRight,
} from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { useRouter } from "next/navigation";
import { showDashboardAlert } from "@/utils/toastAlert";
import { getCanonicalRestaurantId, LocalSqliteStore } from "@/lib/localSqliteStore";
import { patchRestaurantBgConfig } from "@/utils/adminConfig";
import {
  PromotionsConfig,
  DEFAULT_PROMOTIONS_CONFIG,
  sanitizePromotionsConfig,
  parsePromotionsFromBgImage,
  LoyaltyMilestone,
  CartUpsellRule,
  PromoCoupon,
  computePromotionsAnalytics,
} from "@/utils/promotionsEngine";

interface MenuItemOption {
  id: string;
  name: string;
  category: string;
  base_price: number;
  is_available: boolean;
}

interface OrderAnalyticsRow {
  id: string;
  total: number;
  note?: string | null;
  status?: string;
  payment_status?: string;
  created_at?: string;
  customer_phone?: string | null;
  items_json?: any[];
}

function formatCurrency(amount: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(Number(amount) || 0);
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export default function PromotionsPage() {
  const supabase = createClient();
  const router = useRouter();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [restaurantId, setRestaurantId] = useState<string>("");
  const [activeTab, setActiveTab] = useState<"OVERVIEW" | "COINS" | "BOOSTERS" | "COUPONS">("OVERVIEW");
  const [analyticsWindow, setAnalyticsWindow] = useState<7 | 30 | "ALL">(30);

  const [config, setConfig] = useState<PromotionsConfig>(DEFAULT_PROMOTIONS_CONFIG);
  const [savedSnapshot, setSavedSnapshot] = useState<string>(JSON.stringify(DEFAULT_PROMOTIONS_CONFIG));
  const [menuItems, setMenuItems] = useState<MenuItemOption[]>([]);
  const [ordersHistory, setOrdersHistory] = useState<OrderAnalyticsRow[]>([]);

  // Upsell Builder State
  const [newUpsellItemId, setNewUpsellItemId] = useState("");
  const [newUpsellPrice, setNewUpsellPrice] = useState("");
  const [newUpsellTagline, setNewUpsellTagline] = useState("Pair with your order");
  const [newUpsellMinSpend, setNewUpsellMinSpend] = useState("0");

  // Coupon Builder State
  const [newCouponCode, setNewCouponCode] = useState("");
  const [newCouponType, setNewCouponType] = useState<"PERCENT" | "FLAT">("PERCENT");
  const [newCouponValue, setNewCouponValue] = useState("15");
  const [newCouponMinSpend, setNewCouponMinSpend] = useState("499");
  const [newCouponMaxCap, setNewCouponMaxCap] = useState("150");
  const [newCouponMaxUses, setNewCouponMaxUses] = useState("0");
  const [newCouponNote, setNewCouponNote] = useState("");

  const hasUnsavedChanges = useMemo(
    () => JSON.stringify(config) !== savedSnapshot,
    [config, savedSnapshot]
  );

  const ToggleSwitch = ({
    active,
    onClick,
    title,
  }: {
    active: boolean;
    onClick: () => void;
    title?: string;
  }) => (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      title={title}
      className={`relative inline-flex h-[22px] w-[40px] shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 focus:outline-hidden ${
        active ? "bg-emerald-500 hover:bg-emerald-600" : "bg-zinc-300 hover:bg-zinc-400"
      }`}
    >
      <span
        className={`pointer-events-none inline-block h-[18px] w-[18px] transform rounded-full bg-white shadow-xs transition duration-200 ${
          active ? "translate-x-[18px]" : "translate-x-0"
        }`}
      />
    </button>
  );

  const loadData = async () => {
    try {
      setLoading(true);
      let activeUser: any = null;
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        activeUser = sessionData?.session?.user;
      } catch {}

      if (!activeUser && typeof navigator !== "undefined" && navigator.onLine) {
        try {
          const {
            data: { user },
          } = await supabase.auth.getUser();
          activeUser = user;
        } catch {}
      }

      const isOffline = typeof navigator !== "undefined" && !navigator.onLine;
      const restId =
        (await getCanonicalRestaurantId(supabase)) ||
        activeUser?.user_metadata?.restaurant_id ||
        (typeof window !== "undefined" ? localStorage.getItem("tabletapy_restaurant_id") : null);

      if (!activeUser && !restId && !isOffline) {
        router.push("/login");
        return;
      }

      if (!restId) return;
      setRestaurantId(restId);

      // Load promotions config, live menu items, and real orders in parallel
      const [restRes, menuRes, ordersRes] = await Promise.all([
        supabase.from("restaurants").select("name, bg_image").eq("id", restId).maybeSingle(),
        supabase
          .from("menu_items_v2")
          .select("id, name, category, base_price, is_available")
          .eq("restaurant_id", restId)
          .order("name", { ascending: true }),
        supabase
          .from("orders")
          .select("id, total, note, status, payment_status, created_at, customer_phone, items_json")
          .eq("restaurant_id", restId)
          .order("created_at", { ascending: false })
          .limit(500),
      ]);

      // Config sync (cloud first, then local fallback)
      const savedLocal = localStorage.getItem(`tabletapy_promotions_config_${restId}`);
      let loadedConfig = DEFAULT_PROMOTIONS_CONFIG;
      if (restRes.data?.bg_image) {
        const parsedCloud = parsePromotionsFromBgImage(restRes.data.bg_image);
        loadedConfig = parsedCloud;
        try {
          localStorage.setItem(`tabletapy_promotions_config_${restId}`, JSON.stringify(parsedCloud));
        } catch {}
      } else if (savedLocal) {
        try {
          loadedConfig = sanitizePromotionsConfig(JSON.parse(savedLocal));
        } catch {}
      }
      setConfig(loadedConfig);
      setSavedSnapshot(JSON.stringify(loadedConfig));

      // Menu items (cloud or local SQLite fallback)
      let loadedMenu: MenuItemOption[] = [];
      if (Array.isArray(menuRes.data) && menuRes.data.length > 0) {
        loadedMenu = menuRes.data.map((m: any) => ({
          id: String(m.id),
          name: String(m.name || "Dish"),
          category: String(m.category || "General"),
          base_price: Number(m.base_price || 0),
          is_available: m.is_available !== false,
        }));
      } else {
        try {
          const localDishes = await LocalSqliteStore.getMenuItems(restId, false);
          loadedMenu = localDishes.map((m) => ({
            id: String(m.id),
            name: String(m.name || "Dish"),
            category: String(m.category || "General"),
            base_price: Number(m.base_price || 0),
            is_available: m.is_available !== false,
          }));
        } catch {}
      }
      setMenuItems(loadedMenu);
      if (loadedMenu.length > 0 && !newUpsellItemId) {
        setNewUpsellItemId(loadedMenu[0].id);
        setNewUpsellPrice(String(Math.max(0, Math.round(loadedMenu[0].base_price * 0.8))));
      }

      if (Array.isArray(ordersRes.data)) {
        setOrdersHistory(ordersRes.data as OrderAnalyticsRow[]);
      }
    } catch (err) {
      console.error("Error loading promotions:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleSaveConfig = async () => {
    if (!restaurantId) return;
    setSaving(true);
    const clean = sanitizePromotionsConfig(config);
    setConfig(clean);

    try {
      localStorage.setItem(`tabletapy_promotions_config_${restaurantId}`, JSON.stringify(clean));
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("storage"));
      }
      const { error } = await patchRestaurantBgConfig(supabase, restaurantId, {
        promotionsConfig: clean,
      });
      if (error) {
        showDashboardAlert("Saved locally, cloud sync pending: " + error.message);
      } else {
        setSavedSnapshot(JSON.stringify(clean));
        showDashboardAlert("Promotions & loyalty rules saved and live!");
      }
    } catch {
      showDashboardAlert("Error saving promotions. Please retry.");
    } finally {
      setSaving(false);
    }
  };

  const analytics = useMemo(
    () => computePromotionsAnalytics(ordersHistory, config, analyticsWindow),
    [ordersHistory, config, analyticsWindow]
  );

  // Loyalty milestone helpers
  const handleUpdateMilestone = (id: string, field: "minSpend" | "coinsEarned", val: number) => {
    setConfig((prev) => ({
      ...prev,
      milestones: prev.milestones.map((m) => (m.id === id ? { ...m, [field]: Math.max(0, val) } : m)),
    }));
  };

  const handleAddMilestone = () => {
    const last = config.milestones[config.milestones.length - 1];
    const next: LoyaltyMilestone = {
      id: `m-${Date.now()}`,
      minSpend: last ? last.minSpend + 500 : 1000,
      coinsEarned: last ? last.coinsEarned + 10 : 15,
    };
    setConfig((prev) => ({ ...prev, milestones: [...prev.milestones, next] }));
  };

  const handleRemoveMilestone = (id: string) => {
    if (config.milestones.length <= 1) {
      showDashboardAlert("At least one spend tier is required.");
      return;
    }
    setConfig((prev) => ({
      ...prev,
      milestones: prev.milestones.filter((m) => m.id !== id),
    }));
  };

  // Upsell helpers
  const handleSelectNewUpsellItem = (itemId: string) => {
    setNewUpsellItemId(itemId);
    const matched = menuItems.find((m) => m.id === itemId);
    if (matched) {
      setNewUpsellPrice(String(Math.max(0, Math.round(matched.base_price * 0.8))));
    }
  };

  const handleAddUpsell = () => {
    const dish = menuItems.find((m) => m.id === newUpsellItemId);
    if (!dish) {
      showDashboardAlert("Please select a menu dish for the upsell.");
      return;
    }
    if (config.upsells.some((u) => u.menuItemId === dish.id)) {
      showDashboardAlert(`"${dish.name}" is already in your upsells list.`);
      return;
    }
    const offerPrice = Math.max(0, Number(newUpsellPrice) || dish.base_price);
    const rule: CartUpsellRule = {
      id: `up-${Date.now()}`,
      menuItemId: dish.id,
      menuItemName: dish.name,
      originalPrice: dish.base_price,
      offerPrice,
      tagline: newUpsellTagline.trim() || "Pair with your meal",
      minCartSpend: Math.max(0, Number(newUpsellMinSpend) || 0),
      active: true,
    };
    setConfig((prev) => ({
      ...prev,
      upsellsEnabled: true,
      upsells: [...prev.upsells, rule],
    }));
    showDashboardAlert(`Added "${dish.name}" to 1-tap cart upsells. Click Save Changes to publish.`);
  };

  // Coupon helpers
  const handleCreateCoupon = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = newCouponCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
    if (!cleanCode || cleanCode.length < 3) {
      showDashboardAlert("Promo code must be at least 3 letters/numbers (e.g. WELCOME10).");
      return;
    }
    if (config.coupons.some((c) => c.code === cleanCode)) {
      showDashboardAlert(`Code "${cleanCode}" already exists.`);
      return;
    }
    const val = Math.max(1, Number(newCouponValue) || 0);
    if (newCouponType === "PERCENT" && val > 100) {
      showDashboardAlert("Percentage discount cannot exceed 100%.");
      return;
    }

    const coupon: PromoCoupon = {
      id: `cp-${Date.now()}`,
      code: cleanCode,
      discountType: newCouponType,
      discountValue: val,
      minSpend: Math.max(0, Number(newCouponMinSpend) || 0),
      maxDiscount: newCouponType === "PERCENT" ? Math.max(0, Number(newCouponMaxCap) || 0) : 0,
      maxUses: Math.max(0, Number(newCouponMaxUses) || 0),
      active: true,
      note: newCouponNote.trim(),
      createdAt: new Date().toISOString(),
    };

    setConfig((prev) => ({
      ...prev,
      couponsEnabled: true,
      coupons: [coupon, ...prev.coupons],
    }));
    setNewCouponCode("");
    setNewCouponNote("");
    showDashboardAlert(`Created promo code "${cleanCode}". Click Save Changes to publish.`);
  };

  const activeEnginesCount =
    (config.loyaltyEnabled ? 1 : 0) +
    (config.cartBoosterEnabled ? 1 : 0) +
    (config.upsellsEnabled && config.upsells.some((u) => u.active) ? 1 : 0) +
    (config.couponsEnabled && config.coupons.some((c) => c.active) ? 1 : 0);

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center bg-[#FAF8F7]">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-2 border-zinc-200 border-t-[#E46254] rounded-full animate-spin" />
          <p className="text-zinc-500 font-medium text-[13px]">Loading promotions studio...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col bg-[#FAF8F7] overflow-hidden font-sans text-zinc-900">
      {/* ─── TOP HEADER + CLEAN UNDERLINE TABS ─── */}
      <header className="shrink-0 z-20 bg-white border-b border-zinc-200/75 px-5 sm:px-8 pt-4">
        <div className="max-w-6xl mx-auto flex flex-col gap-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h1 className="text-[19px] sm:text-[21px] font-bold tracking-tight text-zinc-950">
                Promotions &amp; Growth
              </h1>
              <p className="text-zinc-500 text-xs mt-0.5">
                Full control over coins, threshold rewards, 1-tap upsells, and trackable promo codes across QR &amp; POS.
              </p>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              {hasUnsavedChanges && (
                <span className="text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200/80 px-2.5 py-1 rounded-full">
                  Unsaved changes
                </span>
              )}
              <button
                type="button"
                onClick={loadData}
                className="p-2 rounded-xl border border-zinc-200 text-zinc-500 hover:text-zinc-900 hover:bg-zinc-50 transition-colors cursor-pointer"
                title="Refresh store data & orders"
              >
                <RefreshCw size={14} />
              </button>
              <button
                type="button"
                onClick={handleSaveConfig}
                disabled={saving}
                className="px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-60 text-white text-xs font-semibold transition-all flex items-center gap-1.5 shadow-2xs cursor-pointer"
              >
                <Save size={13.5} className="text-[#E46254]" />
                <span>{saving ? "Saving..." : "Save & Publish"}</span>
              </button>
            </div>
          </div>

          {/* Clean Editorial Underline Navigation */}
          <nav className="flex items-center gap-6 overflow-x-auto no-scrollbar">
            {(
              [
                { id: "OVERVIEW", label: "Overview & Data", icon: BarChart3 },
                { id: "COINS", label: "Coins & Comeback", icon: Coins },
                { id: "BOOSTERS", label: "Boosters & Upsells", icon: Gift },
                {
                  id: "COUPONS",
                  label: `Promo Codes${config.coupons.length > 0 ? ` (${config.coupons.length})` : ""}`,
                  icon: Tag,
                },
              ] as const
            ).map((tab) => {
              const active = activeTab === tab.id;
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`py-2.5 -mb-px text-[13px] border-b-2 transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                    active
                      ? "border-[#E46254] text-zinc-950 font-semibold"
                      : "border-transparent text-zinc-500 hover:text-zinc-800 font-medium"
                  }`}
                >
                  <Icon size={14} className={active ? "text-[#E46254]" : "text-zinc-400"} />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {/* ─── WORKSPACE BODY ─── */}
      <main className="flex-1 overflow-y-auto px-5 sm:px-8 py-6 pb-20">
        <div className="max-w-6xl mx-auto space-y-5">
          {/* ===============================================================
              TAB 1: OVERVIEW & LIVE ROI DATA
             =============================================================== */}
          {activeTab === "OVERVIEW" && (
            <div className="space-y-5">
              {/* Timeframe Header */}
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold text-zinc-900">Real Store Promotion Performance</h2>
                  <p className="text-xs text-zinc-500">
                    Computed from your last {ordersHistory.length} store orders across QR ordering &amp; POS.
                  </p>
                </div>
                <div className="flex items-center p-0.5 bg-white rounded-xl border border-zinc-200/80 text-xs">
                  {([7, 30, "ALL"] as const).map((win) => (
                    <button
                      key={String(win)}
                      type="button"
                      onClick={() => setAnalyticsWindow(win)}
                      className={`px-3 py-1 rounded-lg font-semibold transition-colors cursor-pointer ${
                        analyticsWindow === win
                          ? "bg-zinc-900 text-white"
                          : "text-zinc-500 hover:text-zinc-900"
                      }`}
                    >
                      {win === "ALL" ? "All Time" : `${win} Days`}
                    </button>
                  ))}
                </div>
              </div>

              {/* 4 KPI Summary Cards */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
                <div className="bg-white rounded-2xl border border-zinc-200/75 p-4 space-y-1">
                  <span className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider">
                    Promo-Driven Revenue
                  </span>
                  <div className="text-xl font-bold font-mono text-zinc-950 tabular-nums">
                    {formatCurrency(analytics.promoRevenueDriven)}
                  </div>
                  <p className="text-[11px] text-zinc-500">
                    Across {analytics.totalPromoOrders} orders
                  </p>
                </div>

                <div className="bg-white rounded-2xl border border-zinc-200/75 p-4 space-y-1">
                  <span className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider">
                    1-Tap Upsell Sales
                  </span>
                  <div className="text-xl font-bold font-mono text-zinc-950 tabular-nums">
                    {formatCurrency(analytics.upsellRevenueDriven)}
                  </div>
                  <p className="text-[11px] text-zinc-500">
                    From {analytics.upsellOrdersCount} upsell orders
                  </p>
                </div>

                <div className="bg-white rounded-2xl border border-zinc-200/75 p-4 space-y-1">
                  <span className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider">
                    Coupon Discounts Cost
                  </span>
                  <div className="text-xl font-bold font-mono text-[#E46254] tabular-nums">
                    {formatCurrency(analytics.totalDiscountGiven)}
                  </div>
                  <p className="text-[11px] text-zinc-500">
                    {analytics.boosterOrdersCount} threshold rewards unlocked
                  </p>
                </div>

                <div className="bg-white rounded-2xl border border-zinc-200/75 p-4 space-y-1">
                  <span className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider">
                    Active Engines
                  </span>
                  <div className="text-xl font-bold font-mono text-zinc-950 tabular-nums">
                    {activeEnginesCount} / 4
                  </div>
                  <p className="text-[11px] text-zinc-500">Live across QR &amp; POS</p>
                </div>
              </div>

              {/* 4 Quick Toggle Cards (No Hunting) */}
              <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                {[
                  {
                    title: "Coins & Comeback",
                    desc: `₹${config.coinValueInRupees.toFixed(2)}/coin${config.weekdayMultiplierEnabled ? ` · ${config.weekdayMultiplier}x weekdays` : ""}${config.comebackBonusEnabled ? ` · +${config.comebackBonusCoins} return` : ""}`,
                    enabled: config.loyaltyEnabled,
                    onToggle: () => setConfig((p) => ({ ...p, loyaltyEnabled: !p.loyaltyEnabled })),
                    tab: "COINS" as const,
                  },
                  {
                    title: "Threshold Reward",
                    desc:
                      config.cartBoosterType === "FREE_ITEM"
                        ? `Free ${config.cartBoosterFreeItemName || "Dish"} above ${formatCurrency(config.cartBoosterMinSpend)}`
                        : `${formatCurrency(config.cartBoosterDiscount)} Off above ${formatCurrency(config.cartBoosterMinSpend)}`,
                    enabled: config.cartBoosterEnabled,
                    onToggle: () => setConfig((p) => ({ ...p, cartBoosterEnabled: !p.cartBoosterEnabled })),
                    tab: "BOOSTERS" as const,
                  },
                  {
                    title: "1-Tap Cart Upsells",
                    desc: `${config.upsells.filter((u) => u.active).length} active pairing offers in QR cart`,
                    enabled: config.upsellsEnabled,
                    onToggle: () => setConfig((p) => ({ ...p, upsellsEnabled: !p.upsellsEnabled })),
                    tab: "BOOSTERS" as const,
                  },
                  {
                    title: "Promo Codes",
                    desc: `${config.coupons.filter((c) => c.active).length} active codes on QR & POS`,
                    enabled: config.couponsEnabled,
                    onToggle: () => setConfig((p) => ({ ...p, couponsEnabled: !p.couponsEnabled })),
                    tab: "COUPONS" as const,
                  },
                ].map((card) => (
                  <div
                    key={card.title}
                    className="bg-white rounded-2xl border border-zinc-200/75 p-4 flex flex-col justify-between gap-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="text-[13.5px] font-bold text-zinc-900">{card.title}</h3>
                        <p className="text-[11.5px] text-zinc-500 mt-1 leading-snug">{card.desc}</p>
                      </div>
                      <ToggleSwitch active={card.enabled} onClick={card.onToggle} />
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTab(card.tab)}
                      className="text-xs font-semibold text-[#E46254] hover:underline flex items-center gap-1 w-fit cursor-pointer"
                    >
                      <span>Configure</span>
                      <ArrowUpRight size={12} />
                    </button>
                  </div>
                ))}
              </section>

              {/* Coupon & Upsell ROI Ledger Table */}
              <section className="bg-white rounded-2xl border border-zinc-200/75 overflow-hidden">
                <div className="px-5 py-3.5 border-b border-zinc-100 flex items-center justify-between">
                  <h3 className="text-sm font-bold text-zinc-900">Code &amp; Upsell Breakdown</h3>
                  <span className="text-xs text-zinc-400">
                    {analyticsWindow === "ALL" ? "All recorded orders" : `Last ${analyticsWindow} days`}
                  </span>
                </div>

                {config.coupons.length === 0 && config.upsells.length === 0 ? (
                  <div className="px-5 py-10 text-center space-y-2">
                    <p className="text-xs text-zinc-500">
                      No promo codes or upsells configured yet. Add one in the{" "}
                      <button
                        type="button"
                        onClick={() => setActiveTab("COUPONS")}
                        className="text-[#E46254] font-semibold hover:underline cursor-pointer"
                      >
                        Promo Codes
                      </button>{" "}
                      or{" "}
                      <button
                        type="button"
                        onClick={() => setActiveTab("BOOSTERS")}
                        className="text-[#E46254] font-semibold hover:underline cursor-pointer"
                      >
                        Boosters &amp; Upsells
                      </button>{" "}
                      tab to start tracking live ROI.
                    </p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-zinc-50/70 text-zinc-400 uppercase tracking-wider text-[10.5px]">
                        <tr>
                          <th className="px-5 py-2.5 font-semibold">Campaign</th>
                          <th className="px-5 py-2.5 font-semibold">Type</th>
                          <th className="px-5 py-2.5 font-semibold">Status</th>
                          <th className="px-5 py-2.5 font-semibold text-right">Uses / Orders</th>
                          <th className="px-5 py-2.5 font-semibold text-right">Discount Cost</th>
                          <th className="px-5 py-2.5 font-semibold text-right">Revenue Driven</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100">
                        {config.coupons.map((cp) => {
                          const st = analytics.couponStats[cp.code.toUpperCase()] || {
                            uses: 0,
                            revenue: 0,
                            discountGiven: 0,
                          };
                          return (
                            <tr key={cp.id} className="hover:bg-zinc-50/60">
                              <td className="px-5 py-3 font-mono font-bold text-zinc-900">
                                {cp.code}
                                {cp.note && (
                                  <span className="block font-sans font-normal text-[11px] text-zinc-400">
                                    {cp.note}
                                  </span>
                                )}
                              </td>
                              <td className="px-5 py-3 text-zinc-600">
                                {cp.discountType === "PERCENT"
                                  ? `${cp.discountValue}% off`
                                  : `Flat ${formatCurrency(cp.discountValue)} off`}
                              </td>
                              <td className="px-5 py-3">
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold ${
                                    cp.active ? "bg-emerald-50 text-emerald-700" : "bg-zinc-100 text-zinc-500"
                                  }`}
                                >
                                  {cp.active ? "Active" : "Paused"}
                                </span>
                              </td>
                              <td className="px-5 py-3 text-right font-mono font-semibold text-zinc-800">
                                {st.uses}
                                {cp.maxUses > 0 ? ` / ${cp.maxUses}` : ""}
                              </td>
                              <td className="px-5 py-3 text-right font-mono text-[#E46254]">
                                {formatCurrency(st.discountGiven)}
                              </td>
                              <td className="px-5 py-3 text-right font-mono font-bold text-zinc-950">
                                {formatCurrency(st.revenue)}
                              </td>
                            </tr>
                          );
                        })}
                        {config.upsells.map((up) => {
                          const st = analytics.upsellStats[up.menuItemName.toLowerCase()] || {
                            orders: 0,
                            qty: 0,
                            revenue: 0,
                          };
                          return (
                            <tr key={up.id} className="hover:bg-zinc-50/60">
                              <td className="px-5 py-3 font-semibold text-zinc-900">
                                {up.menuItemName}
                                <span className="block font-normal text-[11px] text-zinc-400">
                                  Cart Upsell @ {formatCurrency(up.offerPrice)}
                                </span>
                              </td>
                              <td className="px-5 py-3 text-zinc-600">1-Tap Upsell</td>
                              <td className="px-5 py-3">
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold ${
                                    up.active ? "bg-emerald-50 text-emerald-700" : "bg-zinc-100 text-zinc-500"
                                  }`}
                                >
                                  {up.active ? "Active" : "Paused"}
                                </span>
                              </td>
                              <td className="px-5 py-3 text-right font-mono font-semibold text-zinc-800">
                                {st.qty} items
                              </td>
                              <td className="px-5 py-3 text-right font-mono text-zinc-400">—</td>
                              <td className="px-5 py-3 text-right font-mono font-bold text-zinc-950">
                                {formatCurrency(st.revenue)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          )}

          {/* ===============================================================
              TAB 2: COINS & COMEBACK RETENTION
             =============================================================== */}
          {activeTab === "COINS" && (
            <div className="space-y-5">
              {/* Program Toggle & Custom Coin Rate */}
              <section className="bg-white rounded-2xl border border-zinc-200/75 p-5 md:p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="text-[15.5px] font-bold text-zinc-950">
                      1. Loyalty Coin Program &amp; Rupee Value
                    </h2>
                    <p className="text-xs text-zinc-500 mt-0.5">
                      Guests earn coins tied to their phone number automatically—no extra app needed.
                    </p>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <span className="text-xs font-semibold text-zinc-600">
                      {config.loyaltyEnabled ? "Active" : "Paused"}
                    </span>
                    <ToggleSwitch
                      active={config.loyaltyEnabled}
                      onClick={() => setConfig((p) => ({ ...p, loyaltyEnabled: !p.loyaltyEnabled }))}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  {[
                    { label: "Conservative", val: 0.5 },
                    { label: "Standard (Recommended)", val: 1.0 },
                    { label: "VIP High Value", val: 2.0 },
                  ].map((opt) => (
                    <button
                      key={opt.val}
                      type="button"
                      onClick={() => setConfig((p) => ({ ...p, coinValueInRupees: opt.val }))}
                      className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                        config.coinValueInRupees === opt.val
                          ? "border-[#E46254] bg-[#E46254]/[0.05] ring-1 ring-[#E46254]/25"
                          : "border-zinc-200/75 bg-zinc-50/50 hover:bg-zinc-50"
                      }`}
                    >
                      <div className="text-xs font-bold text-zinc-900">1 Coin = ₹{opt.val.toFixed(2)}</div>
                      <span className="text-[11px] text-zinc-500 block mt-0.5">{opt.label}</span>
                    </button>
                  ))}

                  <div className="p-3.5 rounded-xl border border-zinc-200/75 bg-zinc-50/50 space-y-1">
                    <label className="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider block">
                      Custom Value (₹)
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      min="0.1"
                      value={config.coinValueInRupees}
                      onChange={(e) =>
                        setConfig((p) => ({
                          ...p,
                          coinValueInRupees: Math.max(0.1, parseFloat(e.target.value) || 0.1),
                        }))
                      }
                      className="w-full px-2.5 py-1 text-sm font-mono font-bold rounded-lg border border-zinc-200 bg-white outline-none focus:border-[#E46254]"
                    />
                  </div>
                </div>
              </section>

              {/* Spend Milestones */}
              <section className="bg-white rounded-2xl border border-zinc-200/75 p-5 md:p-6 space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h2 className="text-[15.5px] font-bold text-zinc-950">2. Spend Milestones</h2>
                    <p className="text-xs text-zinc-500 mt-0.5">
                      Higher bills reward more coins. Customers see the next tier progress right on their bill.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleAddMilestone}
                    className="px-3 py-1.5 rounded-xl border border-zinc-200 hover:border-zinc-300 text-xs font-semibold text-zinc-800 flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus size={13} className="text-[#E46254]" />
                    <span>Add Tier</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                  {config.milestones.map((m, idx) => (
                    <div
                      key={m.id}
                      className="p-4 rounded-xl border border-zinc-200/75 bg-zinc-50/50 space-y-3"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold text-[#E46254]">Tier #{idx + 1}</span>
                        {config.milestones.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleRemoveMilestone(m.id)}
                            className="text-zinc-400 hover:text-zinc-700 p-0.5 cursor-pointer"
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                      <div className="space-y-1">
                        <label className="text-[10.5px] font-semibold text-zinc-500 uppercase tracking-wider">
                          Min Spend (₹)
                        </label>
                        <input
                          type="number"
                          value={m.minSpend}
                          onChange={(e) =>
                            handleUpdateMilestone(m.id, "minSpend", parseFloat(e.target.value) || 0)
                          }
                          className="w-full px-2.5 py-1.5 text-sm font-mono font-semibold rounded-lg border border-zinc-200 bg-white outline-none focus:border-[#E46254]"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[10.5px] font-semibold text-zinc-500 uppercase tracking-wider">
                          Coins Earned
                        </label>
                        <input
                          type="number"
                          value={m.coinsEarned}
                          onChange={(e) =>
                            handleUpdateMilestone(m.id, "coinsEarned", parseFloat(e.target.value) || 0)
                          }
                          className="w-full px-2.5 py-1.5 text-sm font-mono font-semibold rounded-lg border border-zinc-200 bg-white outline-none focus:border-[#E46254]"
                        />
                      </div>
                      <div className="pt-2 border-t border-zinc-200/70 flex items-center justify-between text-[11px] text-zinc-500">
                        <span>Value</span>
                        <span className="font-mono font-semibold text-zinc-900">
                          {formatCurrency(m.coinsEarned * config.coinValueInRupees)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              {/* Comeback & Weekday Multiplier */}
              <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                {/* Weekday Multiplier */}
                <div className="bg-white rounded-2xl border border-zinc-200/75 p-5 space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <CalendarDays size={16} className="text-[#E46254]" />
                        <h3 className="text-sm font-bold text-zinc-950">Weekday Coin Multiplier</h3>
                      </div>
                      <p className="text-xs text-zinc-500 mt-1">
                        Boost traffic on quiet days with 2× or 3× coins—zero menu price cuts.
                      </p>
                    </div>
                    <ToggleSwitch
                      active={config.weekdayMultiplierEnabled}
                      onClick={() =>
                        setConfig((p) => ({
                          ...p,
                          weekdayMultiplierEnabled: !p.weekdayMultiplierEnabled,
                        }))
                      }
                    />
                  </div>

                  <div className="space-y-3 pt-1">
                    <div>
                      <label className="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider block mb-1.5">
                        Coin Multiplier
                      </label>
                      <div className="flex items-center gap-2">
                        {[1.5, 2, 3].map((mult) => (
                          <button
                            key={mult}
                            type="button"
                            onClick={() => setConfig((p) => ({ ...p, weekdayMultiplier: mult }))}
                            className={`px-3 py-1.5 rounded-lg text-xs font-mono font-bold border cursor-pointer ${
                              config.weekdayMultiplier === mult
                                ? "bg-zinc-900 text-white border-zinc-900"
                                : "bg-zinc-50 text-zinc-700 border-zinc-200 hover:bg-zinc-100"
                            }`}
                          >
                            {mult}×
                          </button>
                        ))}
                        <input
                          type="number"
                          step="0.5"
                          min="1"
                          value={config.weekdayMultiplier}
                          onChange={(e) =>
                            setConfig((p) => ({
                              ...p,
                              weekdayMultiplier: Math.max(1, parseFloat(e.target.value) || 1),
                            }))
                          }
                          className="w-20 px-2.5 py-1.5 text-xs font-mono font-bold rounded-lg border border-zinc-200 bg-white outline-none focus:border-[#E46254]"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider block mb-1.5">
                        Bonus Days
                      </label>
                      <div className="flex flex-wrap gap-1.5">
                        {WEEKDAYS.map((day) => {
                          const selected = config.weekdayBonusDays.includes(day);
                          return (
                            <button
                              key={day}
                              type="button"
                              onClick={() =>
                                setConfig((p) => ({
                                  ...p,
                                  weekdayBonusDays: selected
                                    ? p.weekdayBonusDays.filter((d) => d !== day)
                                    : [...p.weekdayBonusDays, day],
                                }))
                              }
                              className={`px-2.5 py-1 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
                                selected
                                  ? "bg-[#E46254] text-white border-[#E46254]"
                                  : "bg-zinc-50 text-zinc-600 border-zinc-200 hover:bg-zinc-100"
                              }`}
                            >
                              {day}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Comeback Return Bonus */}
                <div className="bg-white rounded-2xl border border-zinc-200/75 p-5 space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <Repeat size={16} className="text-[#E46254]" />
                        <h3 className="text-sm font-bold text-zinc-950">Comeback Return Bonus</h3>
                      </div>
                      <p className="text-xs text-zinc-500 mt-1">
                        Reward guests who visit again within your chosen repeat window.
                      </p>
                    </div>
                    <ToggleSwitch
                      active={config.comebackBonusEnabled}
                      onClick={() =>
                        setConfig((p) => ({
                          ...p,
                          comebackBonusEnabled: !p.comebackBonusEnabled,
                        }))
                      }
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3 pt-1">
                    <div className="space-y-1">
                      <label className="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider">
                        Return Window (Days)
                      </label>
                      <input
                        type="number"
                        min="1"
                        value={config.comebackDaysWindow}
                        onChange={(e) =>
                          setConfig((p) => ({
                            ...p,
                            comebackDaysWindow: Math.max(1, parseInt(e.target.value, 10) || 7),
                          }))
                        }
                        className="w-full px-3 py-2 text-sm font-mono font-bold rounded-xl border border-zinc-200 bg-zinc-50/50 focus:bg-white outline-none focus:border-[#E46254]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider">
                        Extra Bonus Coins
                      </label>
                      <input
                        type="number"
                        min="0"
                        value={config.comebackBonusCoins}
                        onChange={(e) =>
                          setConfig((p) => ({
                            ...p,
                            comebackBonusCoins: Math.max(0, parseInt(e.target.value, 10) || 0),
                          }))
                        }
                        className="w-full px-3 py-2 text-sm font-mono font-bold rounded-xl border border-zinc-200 bg-zinc-50/50 focus:bg-white outline-none focus:border-[#E46254]"
                      />
                    </div>
                  </div>
                  <p className="text-[11.5px] text-zinc-500 bg-[#FAF8F7] border border-zinc-200/70 rounded-xl px-3 py-2">
                    Guests visiting again within <strong>{config.comebackDaysWindow} days</strong> earn{" "}
                    <strong>+{config.comebackBonusCoins} bonus coins</strong> ({formatCurrency(config.comebackBonusCoins * config.coinValueInRupees)} value).
                  </p>
                </div>
              </section>

              {/* Redemption Guardrails */}
              <section className="bg-white rounded-2xl border border-zinc-200/75 p-5 md:p-6 space-y-4">
                <div className="flex items-center gap-2">
                  <ShieldCheck size={17} className="text-[#E46254]" />
                  <div>
                    <h2 className="text-[15.5px] font-bold text-zinc-950">3. Redemption Guardrails</h2>
                    <p className="text-xs text-zinc-500">
                      Protect your bill margins by capping max coins and setting an optional minimum spend.
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="p-4 rounded-xl border border-zinc-200/75 bg-zinc-50/50 space-y-1.5">
                    <label className="text-xs font-semibold text-zinc-700">Max Coins Redeemable Per Bill</label>
                    <input
                      type="number"
                      min="0"
                      value={config.maxCoinsPerOrder}
                      onChange={(e) =>
                        setConfig((p) => ({
                          ...p,
                          maxCoinsPerOrder: Math.max(0, parseFloat(e.target.value) || 0),
                        }))
                      }
                      className="w-full px-3 py-2 text-sm font-mono font-bold rounded-xl border border-zinc-200 bg-white outline-none focus:border-[#E46254]"
                    />
                    <p className="text-[11px] text-zinc-400">
                      Max discount: {formatCurrency(config.maxCoinsPerOrder * config.coinValueInRupees)}
                    </p>
                  </div>
                  <div className="p-4 rounded-xl border border-zinc-200/75 bg-zinc-50/50 space-y-1.5">
                    <label className="text-xs font-semibold text-zinc-700">
                      Minimum Bill Required to Redeem (₹0 = Any Bill)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={config.minOrderToRedeem}
                      onChange={(e) =>
                        setConfig((p) => ({
                          ...p,
                          minOrderToRedeem: Math.max(0, parseFloat(e.target.value) || 0),
                        }))
                      }
                      className="w-full px-3 py-2 text-sm font-mono font-bold rounded-xl border border-zinc-200 bg-white outline-none focus:border-[#E46254]"
                    />
                    <p className="text-[11px] text-zinc-400">
                      {config.minOrderToRedeem === 0
                        ? "Guests can redeem coins on any order size."
                        : `Unlocks once bill reaches ${formatCurrency(config.minOrderToRedeem)}.`}
                    </p>
                  </div>
                </div>
              </section>
            </div>
          )}

          {/* ===============================================================
              TAB 3: CART VALUE BOOSTERS & 1-TAP CHECKOUT UPSELLS
             =============================================================== */}
          {activeTab === "BOOSTERS" && (
            <div className="space-y-5">
              {/* Threshold Reward Card */}
              <section className="bg-white rounded-2xl border border-zinc-200/75 p-5 md:p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <Gift size={17} className="text-[#E46254]" />
                      <h2 className="text-[15.5px] font-bold text-zinc-950">
                        Threshold Reward (Progress Bar in Guest Cart)
                      </h2>
                    </div>
                    <p className="text-xs text-zinc-500 mt-0.5">
                      Motivate larger orders with either a Flat ₹ discount or a Free Dish unlock at your chosen bill target.
                    </p>
                  </div>
                  <ToggleSwitch
                    active={config.cartBoosterEnabled}
                    onClick={() =>
                      setConfig((p) => ({ ...p, cartBoosterEnabled: !p.cartBoosterEnabled }))
                    }
                  />
                </div>

                {/* Type Selector */}
                <div className="inline-flex p-1 bg-zinc-100 rounded-xl border border-zinc-200/60">
                  <button
                    type="button"
                    onClick={() => setConfig((p) => ({ ...p, cartBoosterType: "FLAT_OFF" }))}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-all ${
                      config.cartBoosterType === "FLAT_OFF"
                        ? "bg-white text-zinc-950 shadow-2xs"
                        : "text-zinc-500 hover:text-zinc-900"
                    }`}
                  >
                    Flat ₹ Off
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfig((p) => ({ ...p, cartBoosterType: "FREE_ITEM" }))}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-all ${
                      config.cartBoosterType === "FREE_ITEM"
                        ? "bg-white text-zinc-950 shadow-2xs"
                        : "text-zinc-500 hover:text-zinc-900"
                    }`}
                  >
                    Free Dish Unlock (Higher Margin)
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="p-4 rounded-xl border border-zinc-200/75 bg-zinc-50/50 space-y-1.5">
                    <label className="text-xs font-semibold text-zinc-700">
                      Minimum Order Threshold (₹)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={config.cartBoosterMinSpend}
                      onChange={(e) =>
                        setConfig((p) => ({
                          ...p,
                          cartBoosterMinSpend: Math.max(0, parseFloat(e.target.value) || 0),
                        }))
                      }
                      className="w-full px-3 py-2 text-sm font-mono font-bold rounded-xl border border-zinc-200 bg-white outline-none focus:border-[#E46254]"
                    />
                  </div>

                  {config.cartBoosterType === "FLAT_OFF" ? (
                    <div className="p-4 rounded-xl border border-zinc-200/75 bg-zinc-50/50 space-y-1.5">
                      <label className="text-xs font-semibold text-zinc-700">
                        Flat Discount Amount (₹)
                      </label>
                      <input
                        type="number"
                        min="0"
                        value={config.cartBoosterDiscount}
                        onChange={(e) =>
                          setConfig((p) => ({
                            ...p,
                            cartBoosterDiscount: Math.max(0, parseFloat(e.target.value) || 0),
                          }))
                        }
                        className="w-full px-3 py-2 text-sm font-mono font-bold rounded-xl border border-zinc-200 bg-white outline-none focus:border-[#E46254]"
                      />
                    </div>
                  ) : (
                    <div className="p-4 rounded-xl border border-zinc-200/75 bg-zinc-50/50 space-y-1.5">
                      <label className="text-xs font-semibold text-zinc-700">
                        Free Dish Reward (From Your Menu)
                      </label>
                      {menuItems.length > 0 ? (
                        <select
                          value={config.cartBoosterFreeItemId || ""}
                          onChange={(e) => {
                            const dish = menuItems.find((m) => m.id === e.target.value);
                            setConfig((p) => ({
                              ...p,
                              cartBoosterFreeItemId: dish?.id || "",
                              cartBoosterFreeItemName: dish?.name || "",
                              cartBoosterFreeItemValue: dish?.base_price || 0,
                            }));
                          }}
                          className="w-full px-3 py-2 text-xs font-semibold rounded-xl border border-zinc-200 bg-white outline-none focus:border-[#E46254] cursor-pointer"
                        >
                          <option value="">-- Choose dish to gift --</option>
                          {menuItems.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name} ({m.category}) — Worth ₹{m.base_price}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="text"
                          placeholder="e.g. Classic Masala Fries"
                          value={config.cartBoosterFreeItemName || ""}
                          onChange={(e) =>
                            setConfig((p) => ({ ...p, cartBoosterFreeItemName: e.target.value }))
                          }
                          className="w-full px-3 py-2 text-xs font-semibold rounded-xl border border-zinc-200 bg-white outline-none focus:border-[#E46254]"
                        />
                      )}
                      {config.cartBoosterFreeItemName && (
                        <p className="text-[11px] text-emerald-700 font-medium">
                          Guest unlocks complimentary {config.cartBoosterFreeItemName} (worth{" "}
                          {formatCurrency(config.cartBoosterFreeItemValue || 0)}) at ₹0!
                        </p>
                      )}
                    </div>
                  )}
                </div>

                {/* Guest Cart Preview */}
                <div className="p-3.5 rounded-xl bg-zinc-900 text-white text-xs flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2">
                    <Sparkles size={14} className="text-amber-300 shrink-0" />
                    <span>
                      Cart Preview:{" "}
                      <strong>
                        {config.cartBoosterType === "FREE_ITEM"
                          ? `"Add ₹180 more to unlock a FREE ${config.cartBoosterFreeItemName || "Dish"}!"`
                          : `"Add ₹180 more for Flat ${formatCurrency(config.cartBoosterDiscount)} OFF!"`}
                      </strong>
                    </span>
                  </span>
                </div>
              </section>

              {/* 1-Tap Cart Checkout Upsells */}
              <section className="bg-white rounded-2xl border border-zinc-200/75 p-5 md:p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <TrendingUp size={17} className="text-[#E46254]" />
                      <h2 className="text-[15.5px] font-bold text-zinc-950">
                        1-Tap Checkout Cart Upsells
                      </h2>
                    </div>
                    <p className="text-xs text-zinc-500 mt-0.5">
                      Pick high-margin dishes or combos to show as 1-tap add-on deals inside the guest QR cart.
                    </p>
                  </div>
                  <ToggleSwitch
                    active={config.upsellsEnabled}
                    onClick={() => setConfig((p) => ({ ...p, upsellsEnabled: !p.upsellsEnabled }))}
                  />
                </div>

                {/* Add New Upsell Builder */}
                <div className="p-4 rounded-xl bg-[#FAF8F7] border border-zinc-200/75 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                  <div className="sm:col-span-4 space-y-1">
                    <label className="text-[10.5px] font-semibold text-zinc-500 uppercase tracking-wider">
                      Menu Dish
                    </label>
                    <select
                      value={newUpsellItemId}
                      onChange={(e) => handleSelectNewUpsellItem(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-semibold rounded-xl border border-zinc-200 bg-white outline-none focus:border-[#E46254] cursor-pointer"
                    >
                      {menuItems.length === 0 ? (
                        <option value="">No menu items found</option>
                      ) : (
                        menuItems.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name} (₹{m.base_price})
                          </option>
                        ))
                      )}
                    </select>
                  </div>

                  <div className="sm:col-span-2 space-y-1">
                    <label className="text-[10.5px] font-semibold text-zinc-500 uppercase tracking-wider">
                      Deal Price (₹)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={newUpsellPrice}
                      onChange={(e) => setNewUpsellPrice(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono font-bold rounded-xl border border-zinc-200 bg-white outline-none focus:border-[#E46254]"
                    />
                  </div>

                  <div className="sm:col-span-2 space-y-1">
                    <label className="text-[10.5px] font-semibold text-zinc-500 uppercase tracking-wider">
                      Min Cart (₹)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={newUpsellMinSpend}
                      onChange={(e) => setNewUpsellMinSpend(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono font-bold rounded-xl border border-zinc-200 bg-white outline-none focus:border-[#E46254]"
                    />
                  </div>

                  <div className="sm:col-span-2 space-y-1">
                    <label className="text-[10.5px] font-semibold text-zinc-500 uppercase tracking-wider">
                      Short Tagline
                    </label>
                    <input
                      type="text"
                      value={newUpsellTagline}
                      onChange={(e) => setNewUpsellTagline(e.target.value)}
                      placeholder="Pair with meal"
                      className="w-full px-3 py-2 text-xs font-medium rounded-xl border border-zinc-200 bg-white outline-none focus:border-[#E46254]"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <button
                      type="button"
                      onClick={handleAddUpsell}
                      disabled={menuItems.length === 0}
                      className="w-full py-2 px-3 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 text-white text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <Plus size={13} />
                      <span>Add Upsell</span>
                    </button>
                  </div>
                </div>

                {/* Upsells List */}
                {config.upsells.length === 0 ? (
                  <p className="text-xs text-zinc-400 text-center py-4">
                    No checkout upsells added yet. Pick a drink, side, or dessert above to lift average ticket value.
                  </p>
                ) : (
                  <div className="divide-y divide-zinc-100 border border-zinc-200/75 rounded-2xl overflow-hidden">
                    {config.upsells.map((up) => {
                      const st = analytics.upsellStats[up.menuItemName.toLowerCase()] || {
                        orders: 0,
                        qty: 0,
                        revenue: 0,
                      };
                      return (
                        <div
                          key={up.id}
                          className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white hover:bg-zinc-50/50"
                        >
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-bold text-zinc-900">{up.menuItemName}</span>
                              {up.tagline && (
                                <span className="text-[11px] bg-zinc-100 text-zinc-600 px-2 py-0.5 rounded-full">
                                  {up.tagline}
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-3 text-xs text-zinc-500">
                              <span className="font-mono font-bold text-[#E46254]">
                                ₹{up.offerPrice}
                              </span>
                              {up.originalPrice > up.offerPrice && (
                                <span className="font-mono line-through text-zinc-400">
                                  ₹{up.originalPrice}
                                </span>
                              )}
                              {up.minCartSpend > 0 && <span>· Cart ₹{up.minCartSpend}+</span>}
                              <span>· Sold {st.qty} ({formatCurrency(st.revenue)})</span>
                            </div>
                          </div>

                          <div className="flex items-center gap-3 self-end sm:self-auto">
                            <ToggleSwitch
                              active={up.active}
                              onClick={() =>
                                setConfig((p) => ({
                                  ...p,
                                  upsells: p.upsells.map((x) =>
                                    x.id === up.id ? { ...x, active: !x.active } : x
                                  ),
                                }))
                              }
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setConfig((p) => ({
                                  ...p,
                                  upsells: p.upsells.filter((x) => x.id !== up.id),
                                }))
                              }
                              className="p-1.5 rounded-lg text-zinc-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer transition-colors"
                              title="Delete upsell"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          )}

          {/* ===============================================================
              TAB 4: TRACKABLE PROMO CODES (QR & POS 1-TAP)
             =============================================================== */}
          {activeTab === "COUPONS" && (
            <div className="space-y-5">
              {/* Create Promo Code Card */}
              <section className="bg-white rounded-2xl border border-zinc-200/75 p-5 md:p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <Tag size={17} className="text-[#E46254]" />
                      <h2 className="text-[15.5px] font-bold text-zinc-950">
                        Trackable Promo &amp; Creator Codes
                      </h2>
                    </div>
                    <p className="text-xs text-zinc-500 mt-0.5">
                      Guests can enter codes in QR Checkout or cashiers can apply them in 1 tap on POS. Every redemption is tracked cleanly.
                    </p>
                  </div>
                  <ToggleSwitch
                    active={config.couponsEnabled}
                    onClick={() =>
                      setConfig((p) => ({ ...p, couponsEnabled: !p.couponsEnabled }))
                    }
                  />
                </div>

                <form
                  onSubmit={handleCreateCoupon}
                  className="p-4 rounded-xl bg-[#FAF8F7] border border-zinc-200/75 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
                >
                  <div className="sm:col-span-2 space-y-1">
                    <label className="text-[10.5px] font-semibold text-zinc-500 uppercase tracking-wider">
                      Code
                    </label>
                    <input
                      type="text"
                      value={newCouponCode}
                      onChange={(e) =>
                        setNewCouponCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ""))
                      }
                      placeholder="WELCOME10"
                      className="w-full px-3 py-2 text-xs font-mono font-bold rounded-xl border border-zinc-200 bg-white outline-none focus:border-[#E46254]"
                    />
                  </div>

                  <div className="sm:col-span-2 space-y-1">
                    <label className="text-[10.5px] font-semibold text-zinc-500 uppercase tracking-wider">
                      Discount Type
                    </label>
                    <select
                      value={newCouponType}
                      onChange={(e) => setNewCouponType(e.target.value as "PERCENT" | "FLAT")}
                      className="w-full px-2.5 py-2 text-xs font-semibold rounded-xl border border-zinc-200 bg-white outline-none focus:border-[#E46254] cursor-pointer"
                    >
                      <option value="PERCENT">Percent (%)</option>
                      <option value="FLAT">Flat (₹)</option>
                    </select>
                  </div>

                  <div className="sm:col-span-2 space-y-1">
                    <label className="text-[10.5px] font-semibold text-zinc-500 uppercase tracking-wider">
                      {newCouponType === "PERCENT" ? "Percent (%)" : "Flat Off (₹)"}
                    </label>
                    <input
                      type="number"
                      min="1"
                      value={newCouponValue}
                      onChange={(e) => setNewCouponValue(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono font-bold rounded-xl border border-zinc-200 bg-white outline-none focus:border-[#E46254]"
                    />
                  </div>

                  <div className="sm:col-span-2 space-y-1">
                    <label className="text-[10.5px] font-semibold text-zinc-500 uppercase tracking-wider">
                      Min Bill (₹)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={newCouponMinSpend}
                      onChange={(e) => setNewCouponMinSpend(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono font-bold rounded-xl border border-zinc-200 bg-white outline-none focus:border-[#E46254]"
                    />
                  </div>

                  <div className="sm:col-span-2 space-y-1">
                    <label className="text-[10.5px] font-semibold text-zinc-500 uppercase tracking-wider">
                      {newCouponType === "PERCENT" ? "Max Cap (₹, 0=none)" : "Max Uses (0=∞)"}
                    </label>
                    {newCouponType === "PERCENT" ? (
                      <input
                        type="number"
                        min="0"
                        value={newCouponMaxCap}
                        onChange={(e) => setNewCouponMaxCap(e.target.value)}
                        className="w-full px-3 py-2 text-xs font-mono font-bold rounded-xl border border-zinc-200 bg-white outline-none focus:border-[#E46254]"
                      />
                    ) : (
                      <input
                        type="number"
                        min="0"
                        value={newCouponMaxUses}
                        onChange={(e) => setNewCouponMaxUses(e.target.value)}
                        className="w-full px-3 py-2 text-xs font-mono font-bold rounded-xl border border-zinc-200 bg-white outline-none focus:border-[#E46254]"
                      />
                    )}
                  </div>

                  <div className="sm:col-span-2">
                    <button
                      type="submit"
                      className="w-full py-2 px-3 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <Plus size={13} />
                      <span>Create Code</span>
                    </button>
                  </div>

                  <div className="sm:col-span-8 space-y-1">
                    <label className="text-[10.5px] font-semibold text-zinc-500 uppercase tracking-wider">
                      Campaign Note (Optional — e.g. &ldquo;Tech Park Flyers&rdquo; or &ldquo;Instagram Reel&rdquo;)
                    </label>
                    <input
                      type="text"
                      value={newCouponNote}
                      onChange={(e) => setNewCouponNote(e.target.value)}
                      placeholder="Who or where is this code for?"
                      className="w-full px-3 py-1.5 text-xs rounded-xl border border-zinc-200 bg-white outline-none focus:border-[#E46254]"
                    />
                  </div>

                  {newCouponType === "PERCENT" && (
                    <div className="sm:col-span-4 space-y-1">
                      <label className="text-[10.5px] font-semibold text-zinc-500 uppercase tracking-wider">
                        Max Total Uses (0 = Unlimited)
                      </label>
                      <input
                        type="number"
                        min="0"
                        value={newCouponMaxUses}
                        onChange={(e) => setNewCouponMaxUses(e.target.value)}
                        className="w-full px-3 py-1.5 text-xs font-mono font-bold rounded-xl border border-zinc-200 bg-white outline-none focus:border-[#E46254]"
                      />
                    </div>
                  )}
                </form>
              </section>

              {/* Coupon List with Live Data */}
              <section className="bg-white rounded-2xl border border-zinc-200/75 overflow-hidden">
                {config.coupons.length === 0 ? (
                  <div className="px-6 py-12 text-center space-y-1">
                    <p className="text-sm font-semibold text-zinc-700">No promo codes yet</p>
                    <p className="text-xs text-zinc-400">
                      Create codes like <span className="font-mono font-bold">WELCOME10</span> or{" "}
                      <span className="font-mono font-bold">OFFICE15</span> above.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-zinc-100">
                    {config.coupons.map((cp) => {
                      const st = analytics.couponStats[cp.code.toUpperCase()] || {
                        uses: 0,
                        revenue: 0,
                        discountGiven: 0,
                      };
                      return (
                        <div
                          key={cp.id}
                          className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-zinc-50/50"
                        >
                          <div className="space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="px-2.5 py-1 rounded-lg bg-zinc-900 text-white font-mono font-bold text-xs tracking-wider">
                                {cp.code}
                              </span>
                              <span className="text-xs font-bold text-zinc-900">
                                {cp.discountType === "PERCENT"
                                  ? `${cp.discountValue}% Off${cp.maxDiscount > 0 ? ` (up to ₹${cp.maxDiscount})` : ""}`
                                  : `Flat ₹${cp.discountValue} Off`}
                              </span>
                              {cp.minSpend > 0 && (
                                <span className="text-[11px] text-zinc-500">· Min bill ₹{cp.minSpend}</span>
                              )}
                              {cp.note && (
                                <span className="text-[11px] bg-zinc-100 text-zinc-600 px-2 py-0.5 rounded-full">
                                  {cp.note}
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-4 text-[11.5px] text-zinc-500">
                              <span>
                                Uses: <strong className="font-mono text-zinc-800">{st.uses}</strong>
                                {cp.maxUses > 0 ? ` / ${cp.maxUses}` : ""}
                              </span>
                              <span>
                                Revenue:{" "}
                                <strong className="font-mono text-zinc-900">
                                  {formatCurrency(st.revenue)}
                                </strong>
                              </span>
                              <span>
                                Discount cost:{" "}
                                <strong className="font-mono text-[#E46254]">
                                  {formatCurrency(st.discountGiven)}
                                </strong>
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center gap-3 self-end sm:self-auto">
                            <span className="text-xs font-medium text-zinc-500">
                              {cp.active ? "Active" : "Paused"}
                            </span>
                            <ToggleSwitch
                              active={cp.active}
                              onClick={() =>
                                setConfig((p) => ({
                                  ...p,
                                  coupons: p.coupons.map((x) =>
                                    x.id === cp.id ? { ...x, active: !x.active } : x
                                  ),
                                }))
                              }
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setConfig((p) => ({
                                  ...p,
                                  coupons: p.coupons.filter((x) => x.id !== cp.id),
                                }))
                              }
                              className="p-1.5 rounded-lg text-zinc-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer transition-colors"
                              title="Delete coupon"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
