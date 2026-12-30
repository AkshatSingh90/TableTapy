"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/utils/supabase/client";
import { normalizeTableIdentifier } from "@/utils/tableSessionPin";
import { parseConfigFromRestaurant, calculateBillTaxes, DEFAULT_RESTAURANT_CONFIG, RestaurantConfig } from "@/utils/tax";
import { buildNewTrialSaasMetadata } from "@/utils/accountGate";
import {
  ensureRestaurantPosCredentials,
  extractPosTerminalCredentials,
  formatInr,
  generateRandomFourDigitPin,
  generateRestaurantPosUid,
  isWeakPosPin,
  loadOwnerRestaurants,
  loadRestaurantStaffRoster,
  loadRestaurantTables,
  resolveOwnerSessionAndRestaurant,
  saveRestaurantPosPin,
  switchActiveOutlet,
} from "@/utils/adminConfig";
import { OrderAuditLogRow, readLocalAuditLogs } from "@/utils/auditLogger";
import { extractOrderDiscount } from "@/utils/ownerIntelligence";
import { ShiftCloseModal, ShiftClosureRecord } from "@/components/ShiftCloseModal";
import {
  ActiveShiftSession,
  ExtendedShiftClosureRecord,
  loadShiftHistory,
  summarizeDrawerMovements,
  syncActiveShiftFromCloud,
} from "@/utils/shiftLedger";
import {
  createDateRangePreset,
  DateRangePicker,
  DateRangeSelection,
} from "@/components/admin/DateRangePicker";
import { SubscriptionBillingCard } from "@/components/admin/SubscriptionBillingCard";
import {
  AlertTriangle,
  Award,
  Ban,
  Banknote,
  BarChart3,
  Building,
  Check,
  CheckCircle2,
  Circle,
  Clock,
  Copy,
  CreditCard,
  Eye,
  EyeOff,
  Flame,
  Heart,
  KeyRound,
  Loader2,
  MessageCircle,
  Monitor,
  Package,
  Plus,
  RefreshCw,
  Share2,
  ShieldAlert,
  UtensilsCrossed,
  X,
} from "lucide-react";

type DetailTab = "FLOOR" | "AUDIT" | "ROI" | "OUTLETS";

interface OrderItem {
  item?: { id?: string; name?: string; basePrice?: number };
  name?: string;
  price?: number;
  basePrice?: number;
  quantity?: number;
}

interface OrderRow {
  id: string;
  restaurant_id: string;
  table_no: string;
  total: number;
  status: string;
  payment_status?: string;
  payment_method?: string;
  note?: string;
  items_json: OrderItem[];
  created_at: string;
  customer_name?: string;
  customer_phone?: string;
}

interface TableRow {
  id: string;
  name: string;
  capacity?: number;
}

interface InventoryRow {
  id: string;
  name: string;
  category?: string;
  stock?: number;
  threshold?: number;
  storage_unit?: string;
}

export function OwnerAdminDashboard() {
  const supabase = createClient();
  const router = useRouter();

  const [email, setEmail] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [hasRestaurant, setHasRestaurant] = useState(false);

  // Onboarding
  const [step, setStep] = useState(1);
  const [businessType, setBusinessType] = useState<"RESTAURANT" | "HOTEL">("RESTAURANT");
  const [storeName, setStoreName] = useState("");
  const [storeSlug, setStoreSlug] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState("");

  // Operational State
  const [restaurantData, setRestaurantData] = useState<any>(null);
  const [restConfig, setRestConfig] = useState<RestaurantConfig>(DEFAULT_RESTAURANT_CONFIG);
  const [dateRange, setDateRange] = useState<DateRangeSelection>(() => createDateRangePreset("TODAY"));
  const [activeTab, setActiveTab] = useState<DetailTab>("FLOOR");
  const [periodOrders, setPeriodOrders] = useState<OrderRow[]>([]);
  const [prevOrders, setPrevOrders] = useState<OrderRow[]>([]);
  const [activeFloorOrders, setActiveFloorOrders] = useState<OrderRow[]>([]);
  const [tables, setTables] = useState<TableRow[]>([]);
  const [staffCount, setStaffCount] = useState(0);
  const [menuCount, setMenuCount] = useState(0);
  const [inventoryRows, setInventoryRows] = useState<InventoryRow[]>([]);
  const [auditLogs, setAuditLogs] = useState<OrderAuditLogRow[]>([]);
  const [latestShiftClosure, setLatestShiftClosure] = useState<ShiftClosureRecord | null>(null);
  const [activeShift, setActiveShift] = useState<ActiveShiftSession | null>(null);
  const [shiftHistory, setShiftHistory] = useState<ExtendedShiftClosureRecord[]>([]);
  const [historicalCustomers, setHistoricalCustomers] = useState<
    Array<{ customer_phone?: string; customer_name?: string; total: number; created_at: string }>
  >([]);

  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date>(new Date());
  const [inspectedTable, setInspectedTable] = useState<TableRow | null>(null);
  const [isShiftCloseOpen, setIsShiftCloseOpen] = useState(false);
  const [isDigestOpen, setIsDigestOpen] = useState(false);
  const [copiedDigest, setCopiedDigest] = useState(false);

  // Multi-Outlet Summary State
  const [ownerOutlets, setOwnerOutlets] = useState<any[]>([]);
  const [allOutletsView, setAllOutletsView] = useState(false);
  const [allOutletsStats, setAllOutletsStats] = useState<
    Array<{
      outlet: any;
      uid: string;
      pin: string;
      settledSales: number;
      settledCount: number;
      openOrdersCount: number;
      tablesCount: number;
    }>
  >([]);
  const [loadingOutletsStats, setLoadingOutletsStats] = useState(false);
  const [revealedBranchPins, setRevealedBranchPins] = useState<Record<string, boolean>>({});

  // Counter POS Terminal UID & 4-Digit Random PIN
  const [posTerminalUid, setPosTerminalUid] = useState("");
  const [posTerminalPin, setPosTerminalPin] = useState("");
  const [showPosUid, setShowPosUid] = useState(true);
  const [showPosPin, setShowPosPin] = useState(false);
  const [copiedPosField, setCopiedPosField] = useState<"UID" | "PIN" | null>(null);
  const [editingPosPin, setEditingPosPin] = useState(false);
  const [posPinDraft, setPosPinDraft] = useState("");
  const [posPinError, setPosPinError] = useState("");
  const [savingPosPin, setSavingPosPin] = useState(false);

  const loadOperationalData = async (restId: string, selectedRange: DateRangeSelection, silent = false) => {
    if (!silent) setRefreshing(true);
    try {
      const { start, end } = selectedRange;
      const isToday = selectedRange.presetId === "TODAY";
      const prevStart = isToday ? new Date(start.getFullYear(), start.getMonth(), start.getDate() - 1, 0, 0, 0, 0) : undefined;
      const prevEnd = isToday ? start : undefined;
      const fetchStart = prevStart && prevStart < start ? prevStart : start;
      const ninetyDaysAgo = new Date(Date.now() - 90 * 86400000).toISOString();

      const [restRes, tableList, rosterList, menuRes, rangeOrdRes, activeOrdRes, invRes, custHistRes] = await Promise.all([
        supabase.from("restaurants").select("*").eq("id", restId).maybeSingle(),
        loadRestaurantTables(supabase, restId),
        loadRestaurantStaffRoster(supabase, restId),
        supabase.from("menu_items_v2").select("id", { count: "exact", head: true }).eq("restaurant_id", restId),
        supabase
          .from("orders")
          .select("*")
          .eq("restaurant_id", restId)
          .gte("created_at", fetchStart.toISOString())
          .lte("created_at", end.toISOString())
          .order("created_at", { ascending: false }),
        supabase
          .from("orders")
          .select("*")
          .eq("restaurant_id", restId)
          .neq("payment_status", "PAID")
          .neq("status", "CANCELLED")
          .order("created_at", { ascending: false }),
        supabase.from("inventory_items").select("id, name, category, stock, threshold, storage_unit").eq("restaurant_id", restId),
        supabase
          .from("orders")
          .select("customer_phone, customer_name, total, created_at")
          .eq("restaurant_id", restId)
          .neq("status", "CANCELLED")
          .gte("created_at", ninetyDaysAgo)
          .order("created_at", { ascending: false })
          .limit(800),
      ]);

      if (restRes.data) {
        const creds = await ensureRestaurantPosCredentials(supabase, restRes.data);
        setPosTerminalUid(creds.uid);
        setPosTerminalPin(creds.pin);
        const enrichedRest = { ...restRes.data, bg_pattern: creds.bg_pattern || restRes.data.bg_pattern };
        setRestaurantData(enrichedRest);
        setRestConfig(parseConfigFromRestaurant(enrichedRest));
        setHasRestaurant(true);
      }
      setTables(tableList as TableRow[]);
      setStaffCount(rosterList.length);
      setMenuCount(menuRes.count || 0);
      if (activeOrdRes.data) setActiveFloorOrders(activeOrdRes.data as OrderRow[]);
      if (invRes.data) setInventoryRows(invRes.data as InventoryRow[]);
      if (custHistRes.data) setHistoricalCustomers(custHistRes.data as any[]);

      // Load immutable audit logs
      const localLogs = readLocalAuditLogs(restId);
      try {
        const { data: cloudLogs } = await supabase
          .from("order_audit_logs")
          .select("*")
          .eq("restaurant_id", restId)
          .gte("created_at", start.toISOString())
          .order("created_at", { ascending: false })
          .limit(30);

        const normalizedCloud: OrderAuditLogRow[] = ((cloudLogs as any[]) || []).map((c) => ({
          id: c.id,
          restaurantId: c.restaurant_id || restId,
          orderId: c.order_id || null,
          tableNo: c.table_no || null,
          eventType: (c.event_type || c.eventType || "ITEM_CANCELLED") as any,
          itemName: c.item_name || null,
          quantity: Number(c.quantity ?? 1),
          amount: Number(c.amount ?? 0),
          actorName: c.actor_name || c.actorName || "Staff",
          actorRole: c.actor_role || c.actorRole || "STAFF",
          reason: c.reason || null,
          metadata: c.metadata || null,
          created_at: c.created_at,
        }));
        const combined = [...normalizedCloud];
        localLogs.forEach((loc) => {
          if (new Date(loc.created_at).getTime() >= start.getTime()) {
            const exists = combined.some(
              (c) =>
                c.eventType === loc.eventType &&
                c.tableNo === loc.tableNo &&
                c.itemName === loc.itemName &&
                Math.abs(new Date(c.created_at).getTime() - new Date(loc.created_at).getTime()) < 5000
            );
            if (!exists) combined.push(loc);
          }
        });
        setAuditLogs(
          combined.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
        );
      } catch {
        setAuditLogs(localLogs.filter((l) => new Date(l.created_at).getTime() >= start.getTime()));
      }

      // Latest Shift Closures (Z-Report History) + Live Open Shift
      try {
        const [history, { activeShift: liveShift }] = await Promise.all([
          loadShiftHistory(supabase, restId, 7),
          syncActiveShiftFromCloud(supabase, restId),
        ]);
        setShiftHistory(history);
        setActiveShift(liveShift);
        setLatestShiftClosure(history[0] || null);
      } catch {
        setLatestShiftClosure(null);
      }

      const allFetched = (rangeOrdRes.data || []) as OrderRow[];
      setPeriodOrders(
        allFetched.filter((o) => {
          const t = new Date(o.created_at).getTime();
          return t >= start.getTime() && t <= end.getTime();
        })
      );
      if (prevStart && prevEnd) {
        setPrevOrders(
          allFetched.filter((o) => {
            const t = new Date(o.created_at).getTime();
            return t >= prevStart.getTime() && t < prevEnd.getTime();
          })
        );
      } else {
        setPrevOrders([]);
      }

      setLastUpdatedAt(new Date());
    } catch (err) {
      console.error("Owner Admin load error:", err);
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    let channel: any = null;
    let mounted = true;

    async function init() {
      const { user, restaurantId } = await resolveOwnerSessionAndRestaurant(supabase);
      if (!mounted) return;

      if (!user) {
        router.push("/login");
        return;
      }

      setEmail(user.email || "");

      const { outlets } = await loadOwnerRestaurants(supabase, user);
      if (mounted) {
        setOwnerOutlets(outlets);
      }

      if (restaurantId) {
        await loadOperationalData(restaurantId, dateRange, true);
        if (!mounted) return;

        channel = supabase
          .channel(`owner_admin_${restaurantId}`)
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "orders", filter: `restaurant_id=eq.${restaurantId}` },
            () => {
              loadOperationalData(restaurantId, dateRange, true);
            }
          )
          .subscribe();
      }
      if (mounted) setLoading(false);
    }

    init();
    return () => {
      mounted = false;
      if (channel) supabase.removeChannel(channel);
    };
  }, [dateRange]);

  const handleCreateStore = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsCreating(true);
    setError("");

    const cleanSlug = storeSlug.toLowerCase().trim().replace(/[^a-z0-9-]/g, "-");
    const trialMeta = buildNewTrialSaasMetadata(14);
    const posUid = generateRestaurantPosUid(storeName.trim());
    const posPin = generateRandomFourDigitPin();
    const initialBgPattern = `POS_UID:${posUid}|POS_PIN:${posPin}`;
    const initialBgImage = JSON.stringify({
      saasAccount: trialMeta,
      posTerminalAccess: { uid: posUid, pin: posPin, updatedAt: new Date().toISOString() },
    });

    try {
      let createdRow: any = null;
      const { data: withCols, error: colErr } = await supabase
        .from("restaurants")
        .insert({
          name: storeName.trim(),
          slug: cleanSlug,
          primary_color: "#111827",
          font: "Inter, sans-serif",
          radius: "rounded",
          business_type: businessType,
          account_status: trialMeta.status,
          trial_ends_at: trialMeta.trialEndsAt,
          subscription_plan: trialMeta.plan,
          bg_pattern: initialBgPattern,
          bg_image: initialBgImage,
        })
        .select()
        .single();

      if (!colErr && withCols) {
        createdRow = withCols;
      } else {
        const { data: basicRow, error: insertError } = await supabase
          .from("restaurants")
          .insert({
            name: storeName.trim(),
            slug: cleanSlug,
            primary_color: "#111827",
            font: "Inter, sans-serif",
            radius: "rounded",
            business_type: businessType,
            bg_pattern: initialBgPattern,
            bg_image: initialBgImage,
          })
          .select()
          .single();

        if (insertError) throw new Error(insertError.message);
        createdRow = basicRow;
      }

      const { error: updateError } = await supabase.auth.updateUser({
        data: { restaurant_id: createdRow.id, slug: createdRow.slug, restaurant_ids: [createdRow.id] },
      });
      if (updateError) throw new Error(updateError.message);

      if (typeof window !== "undefined") {
        localStorage.setItem("tabletapy_admin_rest_id", createdRow.id);
      }

      setRestaurantData(createdRow);
      setHasRestaurant(true);
      window.location.href = "/admin";
    } catch (err: any) {
      setError(err.message || "Failed to create store. That URL slug may already be taken.");
    } finally {
      setIsCreating(false);
    }
  };

  const metrics = useMemo(() => {
    const validOrders = periodOrders.filter((o) => o.status !== "CANCELLED");
    const cancelledOrders = periodOrders.filter((o) => o.status === "CANCELLED");
    // Strict financial accuracy: only PAID bills count toward Settled Sales
    const settledOrders = validOrders.filter((o) => o.payment_status === "PAID");

    const grossSales = settledOrders.reduce((s, o) => s + (Number(o.total) || 0), 0);
    const settledPrev = prevOrders.filter((o) => o.status !== "CANCELLED" && o.payment_status === "PAID");
    const prevSettledSales = settledPrev.reduce((s, o) => s + (Number(o.total) || 0), 0);
    const prevSettledCount = settledPrev.length;

    const salesDeltaPct =
      prevSettledSales > 0 ? Math.round(((grossSales - prevSettledSales) / prevSettledSales) * 100) : null;

    const avgTicket = settledOrders.length > 0 ? grossSales / settledOrders.length : 0;
    const cancelledValue = cancelledOrders.reduce((s, o) => s + (Number(o.total) || 0), 0);
    const runningFloorValue = activeFloorOrders.reduce((s, o) => s + (Number(o.total) || 0), 0);

    // Sum per-order tax estimates cleanly using configured settings (after discounts)
    let estimatedTaxes = 0;
    settledOrders.forEach((ord) => {
      const ordSub = (ord.items_json || []).reduce(
        (s, it) => s + Number(it.price ?? it.basePrice ?? it.item?.basePrice ?? 0) * Number(it.quantity ?? 1),
        0
      );
      const calc = calculateBillTaxes({
        subtotal: ordSub,
        discountAmount: extractOrderDiscount(ord),
        isDineIn: !(ord.table_no || "").toLowerCase().includes("takeaway"),
        settings: restConfig.taxSettings,
      });
      estimatedTaxes += calc.totalGst + calc.serviceChargeAmount;
    });

    const tenders = { cash: 0, upi: 0, card: 0, pending: 0 };
    validOrders.forEach((o) => {
      const amt = Number(o.total) || 0;
      const pm = (o.payment_method || "").toUpperCase();
      const ps = (o.payment_status || "").toUpperCase();

      if (ps !== "PAID") {
        tenders.pending += amt;
      } else if (pm.includes("CASH")) {
        tenders.cash += amt;
      } else if (pm.includes("UPI") || pm.includes("QR")) {
        tenders.upi += amt;
      } else if (pm.includes("CARD") || pm.includes("EDC")) {
        tenders.card += amt;
      } else {
        tenders.cash += amt;
      }
    });

    const channels = { pos: 0, qr: 0, captain: 0, takeaway: 0 };
    validOrders.forEach((o) => {
      const note = o.note || "";
      const tbl = (o.table_no || "").toLowerCase();
      if (tbl.includes("takeaway") || tbl.includes("counter") || note.includes("Takeaway")) {
        channels.takeaway += 1;
      } else if (note.includes("[PIN:") || note.includes("[QR_PENDING_APPROVAL]") || note.includes("[tid:")) {
        channels.qr += 1;
      } else if ((o.customer_name || "").startsWith("Captain:") || note.includes("Server:")) {
        channels.captain += 1;
      } else {
        channels.pos += 1;
      }
    });

    const hours = Array.from({ length: 15 }, (_, idx) => {
      const hour = idx + 9;
      return {
        hour,
        label: hour === 12 ? "12p" : hour > 12 ? `${hour - 12}p` : `${hour}a`,
        revenue: 0,
        count: 0,
      };
    });
    settledOrders.forEach((o) => {
      const h = new Date(o.created_at).getHours();
      const bucket = hours.find((b) => b.hour === h);
      if (bucket) {
        bucket.revenue += Number(o.total) || 0;
        bucket.count += 1;
      }
    });
    const maxHourlyRevenue = Math.max(1, ...hours.map((h) => h.revenue));
    const peakHour = hours.reduce((best, cur) => (cur.revenue > best.revenue ? cur : best), hours[0]);

    const dishMap = new Map<string, { name: string; qty: number; revenue: number }>();
    validOrders.forEach((o) => {
      (o.items_json || []).forEach((it) => {
        const name = it.item?.name || it.name || "Item";
        const qty = Number(it.quantity ?? 1);
        const unit = Number(it.price ?? it.basePrice ?? it.item?.basePrice ?? 0);
        const prev = dishMap.get(name) || { name, qty: 0, revenue: 0 };
        prev.qty += qty;
        prev.revenue += unit * qty;
        dishMap.set(name, prev);
      });
    });
    const topDishes = Array.from(dishMap.values()).sort((a, b) => b.revenue - a.revenue).slice(0, 5);

    const occupiedTableNorms = new Set(
      activeFloorOrders.map((o) => normalizeTableIdentifier(o.table_no)).filter(Boolean)
    );

    const lowStockItems = inventoryRows.filter(
      (i) => i.category !== "STAFF_ROSTER" && Number(i.stock ?? 0) <= Number(i.threshold ?? 0)
    );

    const phoneStats = new Map<string, { name: string; visits: number; spend: number; lastVisitMs: number }>();
    historicalCustomers.forEach((row) => {
      const cleanPhone = String(row.customer_phone || "").replace(/\D/g, "");
      if (cleanPhone.length < 10) return;
      const existing = phoneStats.get(cleanPhone) || {
        name: row.customer_name || "Guest",
        visits: 0,
        spend: 0,
        lastVisitMs: 0,
      };
      existing.visits += 1;
      existing.spend += Number(row.total) || 0;
      const t = new Date(row.created_at).getTime();
      if (t > existing.lastVisitMs) {
        existing.lastVisitMs = t;
        if (row.customer_name && !row.customer_name.startsWith("Captain:")) existing.name = row.customer_name;
      }
      phoneStats.set(cleanPhone, existing);
    });

    let repeatOrdersCount = 0;
    let repeatRevenue = 0;
    let guestIdentifiedCount = 0;
    validOrders.forEach((o) => {
      const cleanPhone = String(o.customer_phone || "").replace(/\D/g, "");
      if (cleanPhone.length >= 10) {
        guestIdentifiedCount += 1;
        const st = phoneStats.get(cleanPhone);
        if (st && st.visits >= 2) {
          repeatOrdersCount += 1;
          repeatRevenue += Number(o.total) || 0;
        }
      }
    });
    const repeatSharePct =
      guestIdentifiedCount > 0 ? Math.round((repeatOrdersCount / guestIdentifiedCount) * 100) : 0;

    const twentyOneDaysAgo = Date.now() - 21 * 86400000;
    const winBackGuests = Array.from(phoneStats.entries())
      .filter(([, st]) => st.visits >= 2 && st.lastVisitMs > 0 && st.lastVisitMs < twentyOneDaysAgo)
      .sort((a, b) => b[1].spend - a[1].spend)
      .slice(0, 3)
      .map(([phone, st]) => ({ phone, ...st }));

    const staffPerfMap = new Map<string, { name: string; orders: number; revenue: number }>();
    validOrders.forEach((o) => {
      let actor = "";
      const note = o.note || "";
      const serverMatch = note.match(/Server:\s*([^·\[]+)/i);
      if (serverMatch && serverMatch[1]) actor = serverMatch[1].trim();
      else if ((o.customer_name || "").startsWith("Captain:")) {
        actor = (o.customer_name || "").replace("Captain:", "").trim();
      }
      if (!actor) return;
      const prev = staffPerfMap.get(actor) || { name: actor, orders: 0, revenue: 0 };
      prev.orders += 1;
      prev.revenue += Number(o.total) || 0;
      staffPerfMap.set(actor, prev);
    });
    const staffLeaderboard = Array.from(staffPerfMap.values()).sort((a, b) => b.revenue - a.revenue).slice(0, 4);

    const slowKitchenOrders = activeFloorOrders.filter((o) => {
      if (o.status !== "PREPARING" && o.status !== "NEW") return false;
      return (Date.now() - new Date(o.created_at).getTime()) / 60000 >= 20;
    });

    const pendingCallOrders = activeFloorOrders.filter(
      (o) =>
        o.payment_status === "CASH_REQUESTED" ||
        o.payment_status === "UPI_VERIFICATION_PENDING" ||
        o.status === "NEW"
    );

    return {
      validOrders,
      cancelledOrders,
      settledOrders,
      grossSales,
      prevSettledSales,
      prevSettledCount,
      salesDeltaPct,
      avgTicket,
      cancelledValue,
      runningFloorValue,
      estimatedTaxes,
      tenders,
      channels,
      hours,
      maxHourlyRevenue,
      peakHour,
      topDishes,
      occupiedCount: occupiedTableNorms.size,
      staffCount,
      lowStockItems,
      repeatRevenue,
      repeatOrdersCount,
      repeatSharePct,
      winBackGuests,
      staffLeaderboard,
      slowKitchenOrders,
      pendingCallOrders,
    };
  }, [periodOrders, prevOrders, activeFloorOrders, restConfig, inventoryRows, historicalCustomers]);

  if (loading) {
    return (
      <div className="min-h-[70vh] flex items-center justify-center text-zinc-400">
        <Loader2 className="animate-spin" size={28} />
      </div>
    );
  }

  // ONBOARDING (New User Without Store)
  if (!hasRestaurant) {
    if (step === 1) {
      return (
        <div className="px-5 py-12 max-w-2xl mx-auto">
          <div className="text-center mb-9">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#E46254]/10 text-[#E46254] text-[11px] font-bold uppercase tracking-wider mb-3">
              14-Day Free Trial · Step 1 of 2
            </span>
            <h1 className="text-3xl font-bold text-zinc-950 tracking-tight">Set up your restaurant</h1>
            <p className="text-zinc-500 mt-2 text-sm">Choose your property type to tailor your Admin & QR menus.</p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <button
              onClick={() => {
                setBusinessType("RESTAURANT");
                setStep(2);
              }}
              className="bg-white hover:border-[#E46254] border border-zinc-200/90 p-7 rounded-2xl flex flex-col items-center text-center gap-4 transition-all shadow-2xs hover:shadow-md cursor-pointer group"
            >
              <div className="w-16 h-16 rounded-2xl bg-[#E46254]/10 text-[#E46254] flex items-center justify-center group-hover:scale-105 transition-transform">
                <UtensilsCrossed size={30} />
              </div>
              <div>
                <h3 className="text-lg font-bold text-zinc-950">Restaurant / Cafe</h3>
                <p className="text-xs text-zinc-500 mt-1 leading-relaxed">
                  Dine-in tables, QR ordering, Kitchen Display, Captain app, and Windows POS.
                </p>
              </div>
            </button>

            <button
              onClick={() => {
                setBusinessType("HOTEL");
                setStep(2);
              }}
              className="bg-white hover:border-[#E46254] border border-zinc-200/90 p-7 rounded-2xl flex flex-col items-center text-center gap-4 transition-all shadow-2xs hover:shadow-md cursor-pointer group"
            >
              <div className="w-16 h-16 rounded-2xl bg-[#E46254]/10 text-[#E46254] flex items-center justify-center group-hover:scale-105 transition-transform">
                <Building size={30} />
              </div>
              <div>
                <h3 className="text-lg font-bold text-zinc-950">Hotel / Resort</h3>
                <p className="text-xs text-zinc-500 mt-1 leading-relaxed">
                  In-room dining catalogs, room QR menus, and room service workflows.
                </p>
              </div>
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className="px-5 py-12 max-w-lg mx-auto">
        <div className="bg-white border border-zinc-200/90 p-7 rounded-3xl shadow-sm">
          <button
            onClick={() => setStep(1)}
            className="text-xs font-semibold text-zinc-500 hover:text-zinc-900 cursor-pointer mb-4"
          >
            &larr; Back
          </button>
          <h2 className="text-xl font-bold text-zinc-950">Name & Menu Link</h2>
          <p className="text-xs text-zinc-500 mt-1">Starts your 14-day TableTapy trial immediately.</p>

          <form onSubmit={handleCreateStore} className="space-y-4 mt-5">
            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                {businessType === "HOTEL" ? "Hotel" : "Restaurant"} Name
              </label>
              <input
                required
                type="text"
                value={storeName}
                onChange={(e) => {
                  setStoreName(e.target.value);
                  if (!storeSlug) {
                    setStoreSlug(e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, ""));
                  }
                }}
                className="w-full bg-zinc-50 focus:bg-white border border-zinc-200 rounded-xl p-3 text-sm outline-none focus:border-[#E46254] text-zinc-900"
                placeholder={businessType === "HOTEL" ? "e.g. The Grand Plaza" : "e.g. Spice Garden"}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1.5">Menu Subdomain</label>
              <div className="flex">
                <input
                  required
                  type="text"
                  value={storeSlug}
                  onChange={(e) => setStoreSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-"))}
                  className="flex-1 bg-zinc-50 focus:bg-white border border-r-0 border-zinc-200 rounded-l-xl p-3 text-sm outline-none focus:border-[#E46254] text-zinc-900 text-right font-mono"
                  placeholder="spice-garden"
                />
                <div className="bg-zinc-100 border border-zinc-200 rounded-r-xl px-3 text-xs text-zinc-600 flex items-center font-mono">
                  .tabletapy.online
                </div>
              </div>
            </div>

            {error && <p className="text-rose-600 text-xs font-semibold">{error}</p>}

            <button
              type="submit"
              disabled={isCreating}
              className="w-full py-3 bg-[#E46254] text-white text-sm font-semibold rounded-xl hover:bg-[#d55446] transition-colors flex justify-center items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {isCreating ? <Loader2 size={16} className="animate-spin" /> : "Launch Owner Admin"}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const posLastSyncMs = restaurantData?.last_pos_sync_at
    ? new Date(restaurantData.last_pos_sync_at).getTime()
    : 0;
  const isPosOnline = posLastSyncMs > 0 && Date.now() - posLastSyncMs < 5 * 60 * 1000;

  const totalTenderAmount =
    metrics.tenders.cash + metrics.tenders.upi + metrics.tenders.card + metrics.tenders.pending;
  const pct = (val: number) => (totalTenderAmount > 0 ? Math.round((val / totalTenderAmount) * 100) : 0);

  // Launch Readiness Checks (for new or incomplete outlets)
  const readinessSteps = [
    { label: "Add Menu Items", done: menuCount > 0, href: "/admin/menu" },
    { label: "Create Tables & QRs", done: tables.length > 0, href: "/admin/tables" },
    { label: "Set UPI ID & Tax", done: Boolean(restConfig.upiId || restConfig.taxSettings.upiId || restConfig.taxSettings.gstin), href: "/admin/settings" },
    { label: "Add Floor Staff / PIN", done: metrics.staffCount > 0, href: "/admin/staff" },
  ];
  const isSetupIncomplete = readinessSteps.some((s) => !s.done);

  // Attention Signals (Exception-first)
  const hasDrawerShortage = latestShiftClosure && latestShiftClosure.variance < 0;
  const attentionCount =
    metrics.slowKitchenOrders.length +
    metrics.pendingCallOrders.length +
    auditLogs.length +
    metrics.cancelledOrders.length +
    (hasDrawerShortage ? 1 : 0);

  const topDishText = metrics.topDishes[0]
    ? `${metrics.topDishes[0].name} (${metrics.topDishes[0].qty} sold)`
    : "No items sold yet";

  const digestMessage = [
    `*${restaurantData?.name || "Restaurant"} · Owner Summary (${dateRange.label})*`,
    `• Settled Sales: ${formatInr(metrics.grossSales)} (${metrics.settledOrders.length} bills, Avg ${formatInr(metrics.avgTicket)})`,
    `• UPI: ${formatInr(metrics.tenders.upi)} | Cash: ${formatInr(metrics.tenders.cash)} | Card: ${formatInr(metrics.tenders.card)}`,
    `• Repeat Guests: ${metrics.repeatSharePct}% (${formatInr(metrics.repeatRevenue)})`,
    `• Voids / Cancelled: ${metrics.cancelledOrders.length} (${formatInr(metrics.cancelledValue)}) | Audit Events: ${auditLogs.length}`,
    `• Top Dish: ${topDishText}`,
  ].join("\n");

  const loadAllOutletsOverview = async (outletsList: any[], selectedRange: DateRangeSelection) => {
    if (!outletsList.length) return;
    setLoadingOutletsStats(true);
    try {
      const ids = outletsList.map((o) => o.id);
      const { start, end } = selectedRange;
      const [{ data: multiOrders }, { data: multiOpen }, { data: multiTables }] = await Promise.all([
        supabase
          .from("orders")
          .select("restaurant_id, total, status, payment_status, created_at")
          .in("restaurant_id", ids)
          .gte("created_at", start.toISOString())
          .lte("created_at", end.toISOString()),
        supabase
          .from("orders")
          .select("restaurant_id, table_no, status, payment_status")
          .in("restaurant_id", ids)
          .neq("payment_status", "PAID")
          .neq("status", "CANCELLED"),
        supabase.from("locations").select("id, restaurant_id").in("restaurant_id", ids),
      ]);

      const enriched = await Promise.all(
        outletsList.map(async (out) => {
          const creds = await ensureRestaurantPosCredentials(supabase, out);
          const settled = ((multiOrders as any[]) || []).filter(
            (o) => o.restaurant_id === out.id && o.status !== "CANCELLED" && o.payment_status === "PAID"
          );
          const settledSales = settled.reduce((s, o) => s + Number(o.total || 0), 0);
          const openRows = ((multiOpen as any[]) || []).filter((o) => o.restaurant_id === out.id);
          const tablesCount = ((multiTables as any[]) || []).filter((t) => t.restaurant_id === out.id).length;

          return {
            outlet: out,
            uid: creds.uid,
            pin: creds.pin,
            settledSales,
            settledCount: settled.length,
            openOrdersCount: openRows.length,
            tablesCount,
          };
        })
      );
      setAllOutletsStats(enriched);
    } catch (err) {
      console.warn("All-outlets overview load warning:", err);
    } finally {
      setLoadingOutletsStats(false);
    }
  };

  return (
    <div className="px-4 sm:px-7 py-6 max-w-7xl mx-auto space-y-5 pb-16">
      {/* ── Multi-Outlet Command Toggle (Shown cleanly when owner has 2+ branches) ── */}
      {ownerOutlets.length > 1 && (
        <div className="bg-white border border-zinc-200/90 rounded-2xl p-3 px-4 shadow-2xs flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex bg-zinc-100 p-1 rounded-xl border border-zinc-200/70">
            <button
              type="button"
              onClick={() => setAllOutletsView(false)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                !allOutletsView ? "bg-white text-zinc-950 shadow-2xs" : "text-zinc-500 hover:text-zinc-900"
              }`}
            >
              This Branch ({restaurantData?.name || "Active"})
            </button>
            <button
              type="button"
              onClick={() => {
                setAllOutletsView(true);
                void loadAllOutletsOverview(ownerOutlets, dateRange);
              }}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                allOutletsView ? "bg-white text-[#E46254] shadow-2xs" : "text-zinc-500 hover:text-zinc-900"
              }`}
            >
              <Building size={13} />
              <span>All {ownerOutlets.length} Outlets</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent("tabletapy_open_add_branch"))}
            className="px-3 py-1.5 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-800 flex items-center gap-1.5 cursor-pointer"
          >
            <Plus size={13} className="text-[#E46254]" />
            <span>Add Branch</span>
          </button>
        </div>
      )}

      {/* ── ALL-OUTLETS CONSOLIDATED OVERVIEW ── */}
      {allOutletsView && ownerOutlets.length > 1 ? (
        <div className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <DateRangePicker
              value={dateRange}
              onChange={(next) => {
                setDateRange(next);
                void loadAllOutletsOverview(ownerOutlets, next);
              }}
            />
            <button
              type="button"
              onClick={() => void loadAllOutletsOverview(ownerOutlets, dateRange)}
              disabled={loadingOutletsStats}
              className="px-3 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-700 flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
            >
              <RefreshCw size={13.5} className={loadingOutletsStats ? "animate-spin" : ""} />
              <span>Refresh All Branches</span>
            </button>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="bg-white rounded-2xl border border-zinc-200/80 p-4 shadow-2xs">
              <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                Combined Sales ({dateRange.label})
              </span>
              <p className="text-2xl font-black text-zinc-950 mt-1 tabular-nums">
                {formatInr(allOutletsStats.reduce((s, r) => s + r.settledSales, 0))}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-zinc-200/80 p-4 shadow-2xs">
              <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                Settled Bills
              </span>
              <p className="text-2xl font-black text-zinc-950 mt-1 tabular-nums">
                {allOutletsStats.reduce((s, r) => s + r.settledCount, 0)}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-zinc-200/80 p-4 shadow-2xs">
              <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                Live Open Orders
              </span>
              <p className="text-2xl font-black text-zinc-950 mt-1 tabular-nums">
                {allOutletsStats.reduce((s, r) => s + r.openOrdersCount, 0)}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-zinc-200/80 p-4 shadow-2xs">
              <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                Active Branches
              </span>
              <p className="text-2xl font-black text-zinc-950 mt-1 tabular-nums">
                {ownerOutlets.length}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {allOutletsStats.map((row) => {
              const showPin = Boolean(revealedBranchPins[row.outlet.id]);
              const isCurrent = row.outlet.id === restaurantData?.id;
              return (
                <div
                  key={row.outlet.id}
                  className={`bg-white rounded-2xl border p-5 space-y-4 shadow-2xs ${
                    isCurrent ? "border-[#E46254]/45" : "border-zinc-200/90"
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h3 className="text-[15px] font-bold text-zinc-950 truncate">
                          {row.outlet.name}
                        </h3>
                        {isCurrent && (
                          <span className="px-2 py-0.5 rounded-full bg-[#E46254]/10 text-[#C85346] text-[10px] font-bold">
                            Active
                          </span>
                        )}
                      </div>
                      <p className="text-[11.5px] font-mono text-zinc-400 truncate mt-0.5">
                        {row.outlet.slug}.tabletapy.online · {row.tablesCount} tables
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-[17px] font-black text-zinc-950 tabular-nums">
                        {formatInr(row.settledSales)}
                      </p>
                      <p className="text-[11px] text-zinc-500">
                        {row.settledCount} bills · {row.openOrdersCount} live
                      </p>
                    </div>
                  </div>

                  {/* Branch POS Credentials */}
                  <div className="grid grid-cols-2 gap-2.5 p-3 rounded-xl bg-[#FCFBFA] border border-zinc-200/80">
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 block">
                        POS Terminal ID
                      </span>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <span className="font-mono font-black text-xs text-zinc-900">
                          {row.uid}
                        </span>
                        <button
                          type="button"
                          onClick={() => navigator.clipboard?.writeText(row.uid)}
                          className="p-1 rounded hover:bg-zinc-200/70 text-zinc-500 cursor-pointer"
                          title="Copy Terminal ID"
                        >
                          <Copy size={11.5} />
                        </button>
                      </div>
                    </div>
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 block">
                        Branch POS PIN
                      </span>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <span className="font-mono font-black text-xs text-zinc-900 tracking-widest">
                          {showPin ? row.pin : "••••"}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setRevealedBranchPins((p) => ({ ...p, [row.outlet.id]: !p[row.outlet.id] }))
                          }
                          className="p-1 rounded hover:bg-zinc-200/70 text-zinc-500 cursor-pointer"
                          title={showPin ? "Hide PIN" : "Show PIN"}
                        >
                          {showPin ? <EyeOff size={11.5} /> : <Eye size={11.5} />}
                        </button>
                        <button
                          type="button"
                          onClick={() => navigator.clipboard?.writeText(row.pin)}
                          className="p-1 rounded hover:bg-zinc-200/70 text-zinc-500 cursor-pointer"
                          title="Copy PIN"
                        >
                          <Copy size={11.5} />
                        </button>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={async () => {
                      await switchActiveOutlet(supabase, row.outlet);
                      window.location.reload();
                    }}
                    className="w-full py-2.5 rounded-xl bg-zinc-900 hover:bg-black text-white text-xs font-bold transition-colors cursor-pointer"
                  >
                    Manage {row.outlet.name} →
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <>
      {/* ── Top Date & Action Controls ─────────────────────────────── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 flex-wrap">
          <DateRangePicker value={dateRange} onChange={setDateRange} />

          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11.5px] font-semibold border ${
              isPosOnline
                ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                : "bg-white text-zinc-500 border-zinc-200/80"
            }`}
          >
            <Monitor size={12} />
            <span>{isPosOnline ? "Desktop POS Online" : "POS Standby"}</span>
            <span className="text-zinc-300">·</span>
            <span className="text-[11px] font-normal">
              Synced {lastUpdatedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
            </span>
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setIsDigestOpen(true)}
            className="px-3 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-[12px] font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Share2 size={13} />
            <span>Daily Digest</span>
          </button>

          <button
            type="button"
            onClick={() => setIsShiftCloseOpen(true)}
            className="px-3 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-[12px] font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Banknote size={13} className="text-emerald-600" />
            <span>Shift Z-Report</span>
          </button>

          <button
            type="button"
            onClick={() => restaurantData?.id && loadOperationalData(restaurantData.id, dateRange)}
            disabled={refreshing}
            className="p-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-600 cursor-pointer"
            title="Refresh live data"
          >
            <RefreshCw size={14} className={refreshing ? "animate-spin" : ""} />
          </button>
        </div>
      </div>

      {/* ── Counter POS Terminal Access (UID + Random 4-Digit PIN) ── */}
      {posTerminalUid && (
        <div className="bg-white border border-zinc-200/90 rounded-2xl p-4 sm:p-5 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#E46254]/10 text-[#C85346] flex items-center justify-center shrink-0 mt-0.5">
              <KeyRound size={18} />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-[14px] font-bold text-zinc-950">Counter POS Terminal Access</h3>
                <span className="px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-600 text-[10px] font-bold uppercase tracking-wider">
                  No Email Needed
                </span>
              </div>
              <p className="text-[12px] text-zinc-500 mt-0.5">
                Enter this short Terminal ID and 4-digit PIN in the Windows POS App to open billing without sharing your owner email.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <div className="px-3.5 py-2 rounded-xl bg-[#FCFBFA] border border-zinc-200 flex items-center gap-2">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">Terminal ID</p>
                <p className="text-[14px] font-black font-mono tracking-wider text-zinc-950">
                  {showPosUid ? posTerminalUid : "••••-••••"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPosUid((v) => !v)}
                className="p-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-600 cursor-pointer"
                title={showPosUid ? "Hide Terminal ID" : "Show Terminal ID"}
              >
                {showPosUid ? <EyeOff size={13} /> : <Eye size={13} />}
              </button>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(posTerminalUid);
                  setCopiedPosField("UID");
                  setTimeout(() => setCopiedPosField(null), 1800);
                }}
                className="p-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-600 cursor-pointer"
                title="Copy Terminal ID"
              >
                {copiedPosField === "UID" ? <Check size={13} className="text-emerald-600" /> : <Copy size={13} />}
              </button>
            </div>

            {editingPosPin ? (
              <div className="px-3 py-2 rounded-xl bg-[#FCFBFA] border border-zinc-200 flex items-center gap-2 flex-wrap">
                <input
                  type="text"
                  maxLength={4}
                  value={posPinDraft}
                  onChange={(e) => setPosPinDraft(e.target.value.replace(/\D/g, "").slice(0, 4))}
                  placeholder="4 digits"
                  className="w-20 px-2.5 py-1.5 rounded-lg border border-zinc-200 bg-white text-xs font-mono font-bold text-zinc-900 outline-none focus:border-[#E46254]"
                />
                <button
                  type="button"
                  disabled={savingPosPin}
                  onClick={async () => {
                    setPosPinError("");
                    if (isWeakPosPin(posPinDraft)) {
                      setPosPinError("Choose a non-obvious 4-digit PIN (avoid 1234 or 0000).");
                      return;
                    }
                    setSavingPosPin(true);
                    const { error: pinErr, bg_pattern } = await saveRestaurantPosPin(
                      supabase,
                      restaurantData,
                      posTerminalUid,
                      posPinDraft
                    );
                    setSavingPosPin(false);
                    if (pinErr) {
                      setPosPinError(pinErr.message || "Could not update PIN.");
                      return;
                    }
                    setPosTerminalPin(posPinDraft);
                    setRestaurantData((prev: any) => (prev ? { ...prev, bg_pattern } : prev));
                    setEditingPosPin(false);
                    setShowPosPin(true);
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-[#E46254] text-white text-[11.5px] font-semibold cursor-pointer disabled:opacity-50"
                >
                  {savingPosPin ? "Saving..." : "Save"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingPosPin(false);
                    setPosPinError("");
                  }}
                  className="px-2 py-1.5 rounded-lg border border-zinc-200 bg-white text-zinc-600 text-[11.5px] font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                {posPinError && <p className="w-full text-[11px] font-semibold text-rose-600">{posPinError}</p>}
              </div>
            ) : (
              <div className="px-3.5 py-2 rounded-xl bg-[#FCFBFA] border border-zinc-200 flex items-center gap-2">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">POS PIN</p>
                  <p className="text-[14px] font-black font-mono tracking-widest text-zinc-950">
                    {showPosPin ? posTerminalPin : "••••"}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowPosPin((v) => !v)}
                  className="p-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-600 cursor-pointer"
                  title={showPosPin ? "Hide PIN" : "Show PIN"}
                >
                  {showPosPin ? <EyeOff size={13} /> : <Eye size={13} />}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(posTerminalPin);
                    setCopiedPosField("PIN");
                    setTimeout(() => setCopiedPosField(null), 1800);
                  }}
                  className="p-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-600 cursor-pointer"
                  title="Copy POS PIN"
                >
                  {copiedPosField === "PIN" ? <Check size={13} className="text-emerald-600" /> : <Copy size={13} />}
                </button>
                <button
                  type="button"
                  disabled={savingPosPin}
                  onClick={async () => {
                    const nextRandom = generateRandomFourDigitPin();
                    setSavingPosPin(true);
                    const { error: pinErr, bg_pattern } = await saveRestaurantPosPin(
                      supabase,
                      restaurantData,
                      posTerminalUid,
                      nextRandom
                    );
                    setSavingPosPin(false);
                    if (!pinErr) {
                      setPosTerminalPin(nextRandom);
                      setRestaurantData((prev: any) => (prev ? { ...prev, bg_pattern } : prev));
                      setShowPosPin(true);
                    }
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                  title="Generate a new random 4-digit PIN"
                >
                  Rotate
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPosPinDraft(posTerminalPin);
                    setPosPinError("");
                    setEditingPosPin(true);
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-[11px] font-semibold cursor-pointer"
                >
                  Edit
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── TableTapy Subscription & ₹1 Live Billing Card ── */}
      <SubscriptionBillingCard restaurantData={restaurantData} />

      {/* ── Launch Readiness Checklist (Shown only until store setup completes) ── */}
      {isSetupIncomplete && (
        <div className="bg-white border border-zinc-200/90 rounded-2xl p-4 sm:p-5 shadow-2xs">
          <div className="flex items-center justify-between gap-3 mb-3">
            <div>
              <h3 className="text-[14px] font-bold text-zinc-950">Store Launch Checklist</h3>
              <p className="text-[12px] text-zinc-500">Finish these 4 essentials to go live for table & counter service</p>
            </div>
            <span className="text-[11.5px] font-bold text-[#C85346]">
              {readinessSteps.filter((s) => s.done).length} / 4 Ready
            </span>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
            {readinessSteps.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={`p-3 rounded-xl border text-[12.5px] font-semibold flex items-center gap-2 transition-colors ${
                  item.done
                    ? "bg-emerald-50/60 border-emerald-200 text-emerald-800"
                    : "bg-[#FCFBFA] border-zinc-200 hover:border-[#E46254]/50 text-zinc-800"
                }`}
              >
                {item.done ? (
                  <CheckCircle2 size={15} className="text-emerald-600 shrink-0" />
                ) : (
                  <Circle size={15} className="text-zinc-300 shrink-0" />
                )}
                <span className="truncate">{item.label}</span>
              </Link>
            ))}
          </div>
        </div>
      )}

      {/* ── Tier 1: Exception-First Attention Strip ────────────────── */}
      {attentionCount > 0 ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/80 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-[12.5px] text-amber-950 font-semibold flex-wrap">
            <AlertTriangle size={16} className="text-amber-600 shrink-0" />
            <span>Attention Needed:</span>
            {metrics.pendingCallOrders.length > 0 && (
              <button
                type="button"
                onClick={() => setActiveTab("FLOOR")}
                className="px-2 py-0.5 rounded-lg bg-white border border-amber-300 text-amber-900 text-[11.5px] cursor-pointer"
              >
                {metrics.pendingCallOrders.length} Table/Bill Alert(s)
              </button>
            )}
            {metrics.slowKitchenOrders.length > 0 && (
              <button
                type="button"
                onClick={() => setActiveTab("FLOOR")}
                className="px-2 py-0.5 rounded-lg bg-white border border-amber-300 text-amber-900 text-[11.5px] cursor-pointer"
              >
                {metrics.slowKitchenOrders.length} Kitchen &gt;20m
              </button>
            )}
            {(auditLogs.length > 0 || metrics.cancelledOrders.length > 0) && (
              <button
                type="button"
                onClick={() => setActiveTab("AUDIT")}
                className="px-2 py-0.5 rounded-lg bg-rose-100 border border-rose-200 text-rose-800 text-[11.5px] cursor-pointer"
              >
                {auditLogs.length + metrics.cancelledOrders.length} Audit / Void Event(s)
              </button>
            )}
            {hasDrawerShortage && latestShiftClosure && (
              <button
                type="button"
                onClick={() => setActiveTab("AUDIT")}
                className="px-2 py-0.5 rounded-lg bg-rose-100 border border-rose-200 text-rose-800 text-[11.5px] cursor-pointer"
              >
                Cash Short {formatInr(Math.abs(latestShiftClosure.variance))}
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-emerald-200/80 bg-emerald-50/50 px-4 py-2.5 flex items-center justify-between text-[12.5px] text-emerald-900">
          <span className="flex items-center gap-2 font-medium">
            <CheckCircle2 size={15} className="text-emerald-600" />
            All smooth — zero cancellations, zero delayed tickets (&gt;20m), and zero drawer shortages.
          </span>
        </div>
      )}

      {/* ── Morning / Quiet-Day Context Banner (Prevents Scary ₹0 Morning Screen) ── */}
      {dateRange.presetId === "TODAY" && metrics.grossSales === 0 && metrics.prevSettledSales > 0 && (
        <div className="rounded-2xl border border-zinc-200/90 bg-white px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs">
          <div className="text-xs text-zinc-600">
            <span className="font-bold text-zinc-950">No bills settled yet today</span>{" "}
            <span>
              — Yesterday closed at <strong className="text-zinc-950">{formatInr(metrics.prevSettledSales)}</strong> across{" "}
              <strong>{metrics.prevSettledCount}</strong> settled bill{metrics.prevSettledCount === 1 ? "" : "s"}.
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setDateRange(createDateRangePreset("YESTERDAY"))}
              className="px-3 py-1.5 rounded-xl border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 text-zinc-800 text-xs font-semibold cursor-pointer"
            >
              View Yesterday
            </button>
            <button
              type="button"
              onClick={() => setDateRange(createDateRangePreset("LAST_7"))}
              className="px-3 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold cursor-pointer"
            >
              Last 7 Days
            </button>
          </div>
        </div>
      )}

      {/* ── Tier 2: Executive Pulse (2-Column Hero) ────────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: Money & Tender Reconciliation */}
        <div className="lg:col-span-6 bg-white border border-zinc-200/80 rounded-2xl p-5 shadow-2xs space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                Settled Sales ({dateRange.label})
              </span>
              <div className="flex items-baseline gap-2.5 mt-1">
                <p className="text-3xl font-bold text-zinc-950 tabular-nums">{formatInr(metrics.grossSales)}</p>
                {metrics.salesDeltaPct !== null && (
                  <span
                    className={`text-xs font-bold ${
                      metrics.salesDeltaPct >= 0 ? "text-emerald-600" : "text-rose-600"
                    }`}
                  >
                    {metrics.salesDeltaPct >= 0 ? `+${metrics.salesDeltaPct}%` : `${metrics.salesDeltaPct}%`} vs yesterday
                  </span>
                )}
              </div>
            </div>

            <div className="text-right">
              <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">Open Floor</span>
              <p className="text-lg font-bold text-[#C85346] tabular-nums mt-0.5">
                {formatInr(metrics.runningFloorValue)}
              </p>
              <span className="text-[11px] text-zinc-500">
                {metrics.occupiedCount}/{tables.length} tables
              </span>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div className="p-3 rounded-xl bg-zinc-50 border border-zinc-100">
              <span className="text-[10.5px] font-semibold text-zinc-400 uppercase">Paid Bills</span>
              <p className="text-base font-bold text-zinc-950 tabular-nums mt-0.5">{metrics.settledOrders.length}</p>
              <span className="text-[11px] text-zinc-500">Avg {formatInr(metrics.avgTicket)}</span>
            </div>
            <div className="p-3 rounded-xl bg-zinc-50 border border-zinc-100">
              <span className="text-[10.5px] font-semibold text-zinc-400 uppercase">Est. Tax</span>
              <p className="text-base font-bold text-zinc-950 tabular-nums mt-0.5">{formatInr(metrics.estimatedTaxes)}</p>
              <span className="text-[11px] text-zinc-500">{restConfig.taxSettings.gstType}</span>
            </div>
            <div className={`p-3 rounded-xl border ${metrics.cancelledOrders.length > 0 ? "bg-rose-50/70 border-rose-200" : "bg-zinc-50 border-zinc-100"}`}>
              <span className="text-[10.5px] font-semibold text-zinc-400 uppercase">Voided</span>
              <p className="text-base font-bold text-zinc-950 tabular-nums mt-0.5">{formatInr(metrics.cancelledValue)}</p>
              <span className="text-[11px] text-zinc-500">{metrics.cancelledOrders.length} cancelled</span>
            </div>
          </div>

          <div className="space-y-2.5 pt-1 border-t border-zinc-100">
            <div className="flex items-center justify-between text-xs font-bold text-zinc-800">
              <span className="flex items-center gap-1.5">
                <CreditCard size={14} className="text-zinc-400" />
                <span>Payment Reconciliation</span>
              </span>
              <span className="text-[11px] font-medium text-zinc-400">Where money landed</span>
            </div>
            {[
              { label: "UPI / QR", val: metrics.tenders.upi, bar: "bg-[#E46254]" },
              { label: "Cash Drawer", val: metrics.tenders.cash, bar: "bg-emerald-500" },
              { label: "Card / EDC", val: metrics.tenders.card, bar: "bg-zinc-800" },
              { label: "Open / Unpaid", val: metrics.tenders.pending, bar: "bg-amber-400" },
            ].map((t) => {
              const p = pct(t.val);
              return (
                <div key={t.label} className="space-y-1">
                  <div className="flex justify-between text-[12px]">
                    <span className="text-zinc-600 font-medium">{t.label}</span>
                    <span className="font-bold text-zinc-950 tabular-nums">
                      {formatInr(t.val)} <span className="text-zinc-400 font-normal">({p}%)</span>
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-zinc-100 overflow-hidden">
                    <div className={`h-full rounded-full ${t.bar}`} style={{ width: `${p}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Right: Hourly Rush Rhythm & Order Sources */}
        <div className="lg:col-span-6 bg-white border border-zinc-200/80 rounded-2xl p-5 shadow-2xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-3">
              <div>
                <h2 className="text-[15px] font-bold text-zinc-950">Hourly Sales Rhythm</h2>
                <p className="text-[12px] text-zinc-500">
                  {metrics.peakHour && metrics.peakHour.revenue > 0
                    ? `Peak hour: ${metrics.peakHour.label} (${formatInr(metrics.peakHour.revenue)})`
                    : "Revenue by service hour (9 AM – 11 PM)"}
                </p>
              </div>
              <span className="text-[11px] font-mono text-zinc-400">
                Max {formatInr(metrics.maxHourlyRevenue)}
              </span>
            </div>

            <div className="h-44 flex items-end gap-1.5 sm:gap-2 pt-3">
              {metrics.hours.map((bucket) => {
                const heightPct =
                  bucket.revenue > 0 ? Math.max(8, Math.round((bucket.revenue / metrics.maxHourlyRevenue) * 100)) : 4;
                return (
                  <div key={bucket.hour} className="flex-1 flex flex-col items-center gap-1.5 group">
                    <div className="w-full h-36 flex items-end justify-center">
                      <div
                        title={`${bucket.label}: ${formatInr(bucket.revenue)} (${bucket.count} bills)`}
                        className={`w-full max-w-[24px] rounded-t-lg transition-all ${
                          bucket.revenue > 0 ? "bg-[#E46254]/85 group-hover:bg-[#E46254]" : "bg-zinc-100"
                        }`}
                        style={{ height: `${heightPct}%` }}
                      />
                    </div>
                    <span className="text-[10px] font-medium text-zinc-400 tabular-nums">{bucket.label}</span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="mt-4 pt-4 border-t border-zinc-100 grid grid-cols-4 gap-2 text-center">
            {[
              ["QR Menu", metrics.channels.qr],
              ["Captain", metrics.channels.captain],
              ["POS", metrics.channels.pos],
              ["Takeaway", metrics.channels.takeaway],
            ].map(([name, count]) => (
              <div key={String(name)} className="rounded-xl bg-zinc-50 border border-zinc-100 py-2 px-1">
                <p className="text-[10px] font-semibold uppercase text-zinc-400">{name}</p>
                <p className="text-[14px] font-bold text-zinc-900 tabular-nums mt-0.5">{count}</p>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* ── Tier 3: Focused Operational Tabs ───────────────────────── */}
      <div className="bg-white border border-zinc-200/80 rounded-2xl shadow-2xs overflow-hidden">
        <div className="px-4 sm:px-5 pt-3 border-b border-zinc-100 flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-1">
            {(
              [
                ["FLOOR", `Floor & Kitchen (${metrics.occupiedCount}/${tables.length})`],
                ["AUDIT", `Cash Drawer & Audit (${auditLogs.length + metrics.cancelledOrders.length})`],
                ["ROI", "Top Dishes & Repeat ROI"],
              ] as const
            ).map(([tabKey, label]) => (
              <button
                key={tabKey}
                type="button"
                onClick={() => setActiveTab(tabKey)}
                className={`px-3.5 py-2.5 text-[12.5px] font-semibold border-b-2 transition-colors cursor-pointer ${
                  activeTab === tabKey
                    ? "border-[#E46254] text-zinc-950"
                    : "border-transparent text-zinc-500 hover:text-zinc-800"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="p-4 sm:p-5">
          {activeTab === "FLOOR" && (
            <div className="space-y-4">
              {tables.length === 0 ? (
                <div className="rounded-xl border border-dashed border-zinc-200 p-8 text-center text-sm text-zinc-500">
                  No tables configured yet.{" "}
                  <Link href="/admin/tables" className="text-[#E46254] font-semibold underline">
                    Create tables & QR codes
                  </Link>
                  .
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-2.5">
                  {tables.map((tbl) => {
                    const norm = normalizeTableIdentifier(tbl.name);
                    const tOrders = activeFloorOrders.filter((o) => normalizeTableIdentifier(o.table_no) === norm);
                    const isOccupied = tOrders.length > 0;
                    const isBillReq = tOrders.some(
                      (o) => o.payment_status === "CASH_REQUESTED" || o.payment_status === "UPI_VERIFICATION_PENDING"
                    );
                    const isReady = tOrders.some((o) => o.status === "SERVED");
                    const isCooking = tOrders.some((o) => o.status === "PREPARING" || o.status === "NEW");
                    const tblTotal = tOrders.reduce((s, o) => s + (Number(o.total) || 0), 0);
                    const oldestOrder = tOrders[tOrders.length - 1];
                    const mins = oldestOrder
                      ? Math.max(0, Math.floor((Date.now() - new Date(oldestOrder.created_at).getTime()) / 60000))
                      : 0;

                    return (
                      <button
                        key={tbl.id}
                        type="button"
                        onClick={() => isOccupied && setInspectedTable(tbl)}
                        className={`rounded-xl p-3 border text-left transition-all ${
                          !isOccupied
                            ? "bg-zinc-50/70 border-zinc-200/70 text-zinc-400 cursor-default"
                            : isBillReq
                            ? "bg-amber-50 border-amber-300 text-amber-950 cursor-pointer"
                            : isReady
                            ? "bg-emerald-50 border-emerald-300 text-emerald-950 cursor-pointer"
                            : "bg-white border-[#E46254]/45 text-zinc-900 cursor-pointer hover:border-[#E46254]"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-1.5">
                          <span
                            title={tbl.name}
                            className="text-[12.5px] font-bold leading-snug break-words line-clamp-2 min-w-0"
                          >
                            {tbl.name}
                          </span>
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 mt-1 ${
                              !isOccupied
                                ? "bg-zinc-300"
                                : isBillReq
                                ? "bg-amber-500 animate-pulse"
                                : isReady
                                ? "bg-emerald-500"
                                : isCooking
                                ? "bg-[#E46254]"
                                : "bg-zinc-700"
                            }`}
                          />
                        </div>
                        {isOccupied ? (
                          <div className="mt-2">
                            <p className="text-[14px] font-bold tabular-nums">{formatInr(tblTotal)}</p>
                            <p className="text-[10.5px] opacity-75 mt-0.5 flex items-center gap-1">
                              <Clock size={10} />
                              <span>{mins}m</span>
                              <span>· {isBillReq ? "Bill" : isReady ? "Ready" : isCooking ? "Cooking" : "Dining"}</span>
                            </p>
                          </div>
                        ) : (
                          <p className="text-[11px] mt-2 text-zinc-400">Vacant</p>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {activeTab === "AUDIT" && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* Cash Drawer Z-Report & Shift Lifecycle */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <h3 className="text-[14px] font-bold text-zinc-950 truncate">Cash Drawer &amp; Shift Ledger</h3>
                    {activeShift && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-[10.5px] font-semibold text-emerald-700 shrink-0">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                        Live Shift · {formatInr(activeShift.openingFloat)} Float
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsShiftCloseOpen(true)}
                    className="text-xs font-semibold text-[#E46254] hover:underline cursor-pointer shrink-0"
                  >
                    {activeShift ? "+ Drawer / Close Shift" : "+ Start / Reconcile Shift"}
                  </button>
                </div>

                {activeShift && (() => {
                  const mv = summarizeDrawerMovements(activeShift.movements);
                  return (
                    <div className="p-3 rounded-2xl bg-zinc-50 border border-zinc-200/80 flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                      <div className="text-zinc-600">
                        Opened <span className="font-semibold text-zinc-900">{new Date(activeShift.openedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span> by <span className="font-semibold text-zinc-900">{activeShift.openedBy}</span>
                      </div>
                      <div className="flex items-center gap-3 tabular-nums text-zinc-700">
                        <span>Float <b>{formatInr(activeShift.openingFloat)}</b></span>
                        {mv.safeDropTotal > 0 && <span className="text-amber-700">Drop <b>-{formatInr(mv.safeDropTotal)}</b></span>}
                        {mv.pettyOutTotal > 0 && <span className="text-rose-700">Petty <b>-{formatInr(mv.pettyOutTotal)}</b></span>}
                        {mv.cashInTotal > 0 && <span className="text-emerald-700">In <b>+{formatInr(mv.cashInTotal)}</b></span>}
                      </div>
                    </div>
                  );
                })()}

                {(shiftHistory[0] || latestShiftClosure) ? (() => {
                  const latest = (shiftHistory[0] || latestShiftClosure) as ExtendedShiftClosureRecord;
                  return (
                    <div className="space-y-2.5">
                      <div
                        className={`p-4 rounded-2xl border space-y-2.5 text-[12.5px] ${
                          latest.variance === 0
                            ? "bg-emerald-50/60 border-emerald-200"
                            : latest.variance < 0
                            ? "bg-rose-50/70 border-rose-200"
                            : "bg-amber-50/70 border-amber-200"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 font-bold text-zinc-950">
                          <span className="truncate">
                            {latest.variance === 0
                              ? "Last Shift Matched (₹0 Variance)"
                              : latest.variance < 0
                              ? `Shortage: -₹${Math.abs(Math.round(latest.variance))}`
                              : `Excess: +₹${Math.round(latest.variance)}`}
                          </span>
                          <span className="text-[11px] font-medium text-zinc-500 shrink-0">
                            {new Date(latest.created_at).toLocaleString([], {
                              month: "short",
                              day: "numeric",
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-xs">
                          <div>
                            <span className="text-zinc-500 block">Expected</span>
                            <span className="font-bold tabular-nums">{formatInr(latest.expected_cash)}</span>
                          </div>
                          <div>
                            <span className="text-zinc-500 block">Counted</span>
                            <span className="font-bold tabular-nums">{formatInr(latest.counted_cash)}</span>
                          </div>
                          <div>
                            <span className="text-zinc-500 block">Kept Float</span>
                            <span className="font-bold tabular-nums">
                              {formatInr(latest.kept_in_drawer ?? latest.counted_cash)}
                            </span>
                          </div>
                          <div>
                            <span className="text-zinc-500 block">Handed Over</span>
                            <span className="font-bold text-zinc-900 tabular-nums">
                              {formatInr(latest.handed_over_cash ?? 0)}
                            </span>
                          </div>
                        </div>
                        {(latest.petty_cash_total > 0 || (latest.safe_drop_total ?? 0) > 0) && (
                          <div className="pt-1.5 border-t border-black/5 flex flex-wrap gap-3 text-[11px] text-zinc-600">
                            {latest.petty_cash_total > 0 && <span>Petty Out: <b>{formatInr(latest.petty_cash_total)}</b></span>}
                            {(latest.safe_drop_total ?? 0) > 0 && <span>Safe Drop: <b>{formatInr(latest.safe_drop_total ?? 0)}</b></span>}
                            <span>Closed by: <b>{latest.closed_by || "Cashier"}</b></span>
                          </div>
                        )}
                      </div>

                      {shiftHistory.length > 1 && (
                        <div className="rounded-xl border border-zinc-200/70 divide-y divide-zinc-100 bg-white">
                          {shiftHistory.slice(1, 4).map((sh) => (
                            <div key={sh.id} className="px-3 py-2 flex items-center justify-between text-[11.5px] gap-2">
                              <div className="min-w-0 truncate">
                                <span className="font-semibold text-zinc-800">
                                  {new Date(sh.created_at).toLocaleDateString([], { month: "short", day: "numeric" })}
                                </span>
                                <span className="text-zinc-400 mx-1.5">·</span>
                                <span className="text-zinc-500">{sh.closed_by || "Cashier"}</span>
                              </div>
                              <div className="flex items-center gap-2 shrink-0 tabular-nums">
                                <span className="text-zinc-600">
                                  Handed {formatInr(sh.handed_over_cash ?? 0)}
                                </span>
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                    sh.variance === 0
                                      ? "bg-emerald-50 text-emerald-700"
                                      : sh.variance < 0
                                      ? "bg-rose-50 text-rose-700"
                                      : "bg-amber-50 text-amber-700"
                                  }`}
                                >
                                  {sh.variance === 0 ? "₹0" : sh.variance > 0 ? `+₹${Math.round(sh.variance)}` : `-₹${Math.abs(Math.round(sh.variance))}`}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })() : (
                  <div className="p-6 rounded-2xl bg-zinc-50 border border-zinc-200/70 text-center text-xs text-zinc-500">
                    No shift close Z-Report submitted yet. Click &ldquo;+ Start / Reconcile Shift&rdquo; to open or close the drawer.
                  </div>
                )}

                <h3 className="text-[14px] font-bold text-zinc-950 pt-2">Staff Leaderboard</h3>
                <div className="space-y-2">
                  {metrics.staffLeaderboard.map((st, idx) => (
                    <div
                      key={st.name}
                      className="p-3 rounded-xl bg-zinc-50 border border-zinc-100 flex items-center justify-between text-[12.5px]"
                    >
                      <span className="font-semibold text-zinc-900">
                        #{idx + 1} {st.name}{" "}
                        <span className="text-zinc-400 font-normal">({st.orders} orders)</span>
                      </span>
                      <span className="font-bold text-zinc-950 tabular-nums">{formatInr(st.revenue)}</span>
                    </div>
                  ))}
                  {metrics.staffLeaderboard.length === 0 && (
                    <p className="text-xs text-zinc-400 py-2">No server-attributed orders in this period.</p>
                  )}
                </div>
              </div>

              {/* Immutable Anti-Theft Audit Feed */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-[14px] font-bold text-zinc-950">Anti-Theft Audit Trail</h3>
                  <ShieldAlert size={15} className="text-zinc-400" />
                </div>

                <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                  {auditLogs.map((log) => (
                    <div
                      key={log.id}
                      className={`p-3 rounded-xl border flex items-center justify-between text-[12px] ${
                        log.eventType === "ITEM_CANCELLED" || log.eventType === "ORDER_CANCELLED"
                          ? "bg-rose-50/70 border-rose-200"
                          : "bg-zinc-50 border-zinc-200/80"
                      }`}
                    >
                      <div className="min-w-0 pr-2">
                        <p className="font-bold text-zinc-900 truncate">
                          {log.eventType.replace(/_/g, " ")} · {log.tableNo || "Outlet"}
                        </p>
                        <p className="text-zinc-500 text-[11px] truncate">
                          {log.itemName ? `${log.itemName} · ` : ""}
                          {log.actorName || "Staff"} ·{" "}
                          {new Date(log.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                        </p>
                      </div>
                      <span className="font-bold text-zinc-900 tabular-nums shrink-0">
                        {formatInr(Number(log.amount || 0))}
                      </span>
                    </div>
                  ))}

                  {metrics.cancelledOrders.map((ord) => (
                    <div
                      key={ord.id}
                      className="p-3 rounded-xl bg-rose-50/60 border border-rose-200/80 flex items-center justify-between text-[12px]"
                    >
                      <div className="min-w-0 pr-2">
                        <p className="font-bold text-rose-950 truncate">{ord.table_no} · Cancelled Order</p>
                        <p className="text-rose-700 text-[11px]">
                          {new Date(ord.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                        </p>
                      </div>
                      <span className="font-bold text-rose-700 tabular-nums shrink-0">
                        {formatInr(Number(ord.total || 0))}
                      </span>
                    </div>
                  ))}

                  {auditLogs.length === 0 && metrics.cancelledOrders.length === 0 && (
                    <div className="p-6 rounded-2xl bg-zinc-50 border border-zinc-200/70 text-center text-xs text-zinc-500">
                      Zero item cancellations, bill reprints, discounts, or voids logged.
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {activeTab === "ROI" && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* Top Selling Dishes + Low Stock */}
              <div className="space-y-3">
                <h3 className="text-[14px] font-bold text-zinc-950 flex items-center gap-1.5">
                  <Flame size={15} className="text-[#E46254]" />
                  <span>Top Selling Dishes</span>
                </h3>
                <div className="space-y-2">
                  {metrics.topDishes.map((dish, idx) => (
                    <div
                      key={dish.name}
                      className="flex items-center justify-between py-2.5 px-3 rounded-xl bg-zinc-50 border border-zinc-100 text-[12.5px]"
                    >
                      <span className="font-semibold text-zinc-900 truncate">
                        #{idx + 1} {dish.name}{" "}
                        <span className="text-zinc-400 font-normal">({dish.qty} sold)</span>
                      </span>
                      <span className="font-bold text-zinc-950 tabular-nums">{formatInr(dish.revenue)}</span>
                    </div>
                  ))}
                  {metrics.topDishes.length === 0 && (
                    <p className="text-xs text-zinc-400 py-4 text-center">No dish sales recorded in this period.</p>
                  )}
                </div>

                {metrics.lowStockItems.length > 0 && (
                  <div className="pt-2 space-y-2">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-amber-700 flex items-center gap-1.5">
                      <Package size={13} />
                      <span>Low Stock Warnings</span>
                    </h4>
                    {metrics.lowStockItems.slice(0, 3).map((item) => (
                      <div
                        key={item.id}
                        className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-200 flex items-center justify-between text-xs"
                      >
                        <span className="font-semibold text-amber-950">{item.name}</span>
                        <span className="font-bold text-amber-800">
                          {item.stock ?? 0} {item.storage_unit || "left"}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Repeat Guest ROI & Win-Back */}
              <div className="space-y-3">
                <h3 className="text-[14px] font-bold text-zinc-950 flex items-center gap-1.5">
                  <Heart size={15} className="text-[#E46254]" />
                  <span>Repeat Guest ROI & Win-Back</span>
                </h3>
                <div className="grid grid-cols-2 gap-3">
                  <div className="p-3.5 rounded-xl bg-[#FCFBFA] border border-zinc-200/80">
                    <span className="text-[10.5px] font-semibold uppercase text-zinc-400">Repeat Revenue</span>
                    <p className="text-xl font-bold text-zinc-950 tabular-nums mt-0.5">
                      {formatInr(metrics.repeatRevenue)}
                    </p>
                    <span className="text-[11px] text-zinc-500">{metrics.repeatOrdersCount} returning orders</span>
                  </div>
                  <div className="p-3.5 rounded-xl bg-[#FCFBFA] border border-zinc-200/80">
                    <span className="text-[10.5px] font-semibold uppercase text-zinc-400">Repeat Share</span>
                    <p className="text-xl font-bold text-[#C85346] tabular-nums mt-0.5">{metrics.repeatSharePct}%</p>
                    <span className="text-[11px] text-zinc-500">Of guests with phone</span>
                  </div>
                </div>

                <div className="space-y-2">
                  {metrics.winBackGuests.map((guest) => (
                    <div
                      key={guest.phone}
                      className="p-3 rounded-xl bg-zinc-50 border border-zinc-100 flex items-center justify-between gap-3 text-[12px]"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-zinc-900 truncate">
                          {guest.name} · {guest.visits} visits ({formatInr(guest.spend)})
                        </p>
                        <p className="text-[11px] text-zinc-500">
                          Last visit {new Date(guest.lastVisitMs).toLocaleDateString()}
                        </p>
                      </div>
                      <a
                        href={`https://wa.me/91${guest.phone.slice(-10)}?text=${encodeURIComponent(
                          `Hi ${guest.name}, we miss you at ${restaurantData?.name || "our restaurant"}! Show this message on your next visit for a returning guest perk.`
                        )}`}
                        target="_blank"
                        rel="noreferrer"
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold flex items-center gap-1 shrink-0"
                      >
                        <MessageCircle size={12} />
                        <span>WhatsApp</span>
                      </a>
                    </div>
                  ))}
                  {metrics.winBackGuests.length === 0 && (
                    <p className="text-xs text-zinc-400 py-3 text-center">
                      VIP win-back nudges appear once repeat diners cross 21 days without a visit.
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ── Read-Only Table Inspector Modal ────────────────────────── */}
      {inspectedTable && (() => {
        const norm = normalizeTableIdentifier(inspectedTable.name);
        const tOrders = activeFloorOrders.filter((o) => normalizeTableIdentifier(o.table_no) === norm);
        const total = tOrders.reduce((s, o) => s + (Number(o.total) || 0), 0);

        return (
          <div
            onClick={() => setInspectedTable(null)}
            className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md bg-white rounded-3xl border border-zinc-200 shadow-2xl overflow-hidden"
            >
              <div className="p-4 sm:p-5 border-b border-zinc-100 flex items-center justify-between bg-zinc-50/70">
                <div>
                  <h3 className="text-[16px] font-bold text-zinc-950">{inspectedTable.name} · Live Snapshot</h3>
                  <p className="text-[11.5px] text-zinc-500">Read-only owner view · {tOrders.length} active rounds</p>
                </div>
                <button
                  onClick={() => setInspectedTable(null)}
                  className="w-8 h-8 rounded-full bg-white border border-zinc-200 flex items-center justify-center text-zinc-500 hover:text-zinc-900 cursor-pointer"
                >
                  <X size={15} />
                </button>
              </div>
              <div className="p-5 max-h-[60vh] overflow-y-auto space-y-4">
                {tOrders.map((rnd, idx) => (
                  <div key={rnd.id} className="space-y-2 border-b border-zinc-100 pb-3 last:border-b-0">
                    <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                      <span>Round {idx + 1} · {rnd.status}</span>
                      <span className="text-zinc-800">{formatInr(Number(rnd.total || 0))}</span>
                    </div>
                    {(rnd.items_json || []).map((it, iIdx) => (
                      <div key={iIdx} className="flex items-center justify-between text-[12.5px]">
                        <span className="text-zinc-800">
                          <span className="font-bold text-zinc-500 mr-1.5">{it.quantity ?? 1}×</span>
                          {it.item?.name || it.name || "Dish"}
                        </span>
                        <span className="font-semibold text-zinc-700 tabular-nums">
                          {formatInr(Number(it.price ?? it.basePrice ?? it.item?.basePrice ?? 0) * Number(it.quantity ?? 1))}
                        </span>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
              <div className="p-4 border-t border-zinc-100 bg-zinc-50 flex items-center justify-between">
                <div>
                  <span className="text-[11px] text-zinc-400 font-semibold uppercase">Running Total</span>
                  <p className="text-lg font-bold text-zinc-950 tabular-nums">{formatInr(total)}</p>
                </div>
                <button
                  onClick={() => setInspectedTable(null)}
                  className="px-4 py-2 rounded-xl bg-zinc-900 text-white text-[12.5px] font-semibold cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ── Daily Digest Preview & WhatsApp Share Modal ─────────────── */}
      {isDigestOpen && (
        <div
          onClick={() => setIsDigestOpen(false)}
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white rounded-3xl border border-zinc-200 shadow-2xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[16px] font-bold text-zinc-950">Daily Owner Digest</h3>
              <button
                onClick={() => setIsDigestOpen(false)}
                className="w-8 h-8 rounded-full border border-zinc-200 flex items-center justify-center text-zinc-500 cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>
            <pre className="p-3.5 rounded-2xl bg-[#FCFBFA] border border-zinc-200 text-[12px] text-zinc-800 whitespace-pre-wrap font-sans leading-relaxed">
              {digestMessage}
            </pre>
            <div className="flex gap-2.5">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(digestMessage);
                  setCopiedDigest(true);
                  setTimeout(() => setCopiedDigest(false), 2000);
                }}
                className="flex-1 py-2.5 px-4 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-800 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {copiedDigest ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />}
                <span>{copiedDigest ? "Copied" : "Copy Text"}</span>
              </button>
              <a
                href={`https://wa.me/?text=${encodeURIComponent(digestMessage)}`}
                target="_blank"
                rel="noreferrer"
                className="flex-1 py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
              >
                <MessageCircle size={14} />
                <span>Send via WhatsApp</span>
              </a>
            </div>
          </div>
        </div>
      )}

      {isShiftCloseOpen && restaurantData?.id && (
        <ShiftCloseModal
          restaurantId={restaurantData.id}
          restaurantName={restaurantData.name}
          closedByName={email || "Owner"}
          variant="OWNER_RECONCILE"
          blindClose={restConfig.shiftBlindClose !== false}
          defaultFloat={restConfig.shiftDefaultFloat ?? 1500}
          openOrdersCount={activeFloorOrders.filter((o) => o.payment_status !== "PAID").length}
          openOrdersTotal={Math.round(
            activeFloorOrders
              .filter((o) => o.payment_status !== "PAID")
              .reduce((s, o) => s + Number(o.total || 0), 0)
          )}
          onClose={() => setIsShiftCloseOpen(false)}
          onShiftChanged={(next) => setActiveShift(next)}
          onSaved={(rec) => {
            setLatestShiftClosure(rec);
            setActiveShift(null);
            loadShiftHistory(supabase, restaurantData.id, 7).then((h) => setShiftHistory(h)).catch(() => {});
          }}
        />
      )}
        </>
      )}
    </div>
  );
}
