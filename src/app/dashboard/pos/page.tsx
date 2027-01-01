"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";
import Link from "next/link";
import { Search, Plus, Minus, Trash2, Receipt, Printer, ShoppingBag, Send, RotateCcw, CheckCircle2, ChevronRight, ChevronLeft, ArrowRightLeft, Copy, Tag, Pencil, X, Check, UtensilsCrossed, User, Phone, Clock, Users, Sparkles, CreditCard, ArrowUpRight, MapPin } from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import {
  ItemVariantsConfig,
  extractVariantsFromDescription,
  PortionOption,
  AddonOption,
  COMMON_PREP_TAGS,
} from "@/utils/menuItemVariants";
import { resolveTablePinAndSeed, normalizeTableIdentifier } from "@/utils/tableSessionPin";
import {
  TaxSettings,
  DEFAULT_TAX_SETTINGS,
  RestaurantConfig,
  DEFAULT_RESTAURANT_CONFIG,
  parseConfigFromRestaurant,
  getStoredRestaurantConfig,
  saveRestaurantConfig,
  calculateBillTaxes,
  BillTaxCalculation,
} from "@/utils/tax";
import { playNewOrderChime, playBillRequestChime, playUpiNotificationChime } from "@/utils/audioAlerts";
import { formatGeoBadgeForStaff, GeoFenceRadiusMeters, normalizeGeoRadiusMeters } from "@/utils/venueGeolocation";
import {
  printThermalChit,
  hasConfiguredKotPrinter,
  syncPrinterDevicesFromCloud,
  getPendingPrintJobs,
  drainPendingPrintJobs,
} from "@/lib/thermalPrinterBridge";
import { LocalSqliteStore, getCanonicalRestaurantId } from "@/lib/localSqliteStore";
import { OfflineSyncEngine } from "@/lib/offlineSyncEngine";
import { LocalCache } from "@/utils/localCache";
import { SyncBus } from "@/utils/syncBus";
import { logOrderAuditEvent } from "@/utils/auditLogger";
import { showDashboardAlert } from "@/utils/toastAlert";
import { ShiftCloseModal } from "@/components/ShiftCloseModal";
import {
  PromotionsConfig,
  DEFAULT_PROMOTIONS_CONFIG,
  parsePromotionsFromBgImage,
  evaluateCouponDiscount,
  formatPromoTag,
  isFreeRewardCartEntry,
} from "@/utils/promotionsEngine";
import {
  ActiveShiftSession,
  ensureSmartDayShift,
  readActiveShiftLocal,
  SHIFT_STATE_EVENT,
} from "@/utils/shiftLedger";
import { buildByItemSplitPlan } from "@/utils/posSplitCheck";
import { persistImmutableInvoice } from "@/utils/invoiceLedger";
import {
  pullOrdersFromLanRelay,
  pushOrdersToLanRelay,
  subscribeLanOrderBroadcast,
} from "@/lib/lanSyncRelay";
import {
  extractCatalogMeta,
  isItemActiveForDaypart,
  resolveChannelPrice,
} from "@/utils/menuCatalogMeta";
import {
  extractB2BFromOrder,
  formatB2BNoteTag,
  upsertB2BInNote,
  validateGstin,
} from "@/utils/gstCompliance";
import {
  allocateGrandTotalAcrossOrders,
  computeSingleRoundTotal,
  computeTablePayableSummary,
  extractDiscountFromNotes,
  extractGuestUtrFromNotes,
  upsertDiscountTag,
  upsertGuestUtrTag,
} from "@/utils/paymentHelpers";

function generateUUID(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/* ─── Domain Models ────────────────────────────────────────────────── */
interface Location {
  id: string;
  name: string;
  type?: string;
  capacity?: number;
  restaurant_id?: string;
  zone?: string;
}

interface MenuItem {
  id: string;
  name: string;
  category: string;
  subcategory?: string;
  base_price: number;
  is_veg: boolean;
  is_available: boolean;
  description?: string;
  variantsConfig?: ItemVariantsConfig;
}

interface OrderRecord {
  id: string;
  restaurant_id: string;
  table_no: string;
  total: number;
  status: "NEW" | "PREPARING" | "SERVED" | "COMPLETED" | "CANCELLED";
  payment_status: "PENDING" | "PAID";
  payment_method?: string;
  customer_name?: string;
  customer_phone?: string;
  items_json: any[];
  created_at: string;
  note?: string;
}

interface TableRound {
  orderId: string;
  roundNumber: number;
  status: string;
  source: "QR" | "STAFF" | "CAPTAIN";
  createdAt: string;
  note?: string;
  items: Array<{
    itemIndex: number;
    name: string;
    quantity: number;
    price: number;
    isVeg?: boolean;
    notes?: string;
    rawItem?: any;
  }>;
}

interface TableSessionData {
  status: "COOKING" | "BILLED" | "VACANT";
  orders: OrderRecord[];
  rounds: TableRound[];
  allItems: Array<{
    itemIndex: number;
    name: string;
    quantity: number;
    price: number;
    isVeg?: boolean;
    notes?: string;
    source: "QR" | "STAFF" | "CAPTAIN";
    roundNumber: number;
    orderId: string;
  }>;
  totalBill: number;
  payableBill: number;
  customerName?: string;
  customerPhone?: string;
  b2bGstin?: string;
  b2bCompany?: string;
  guestDiscountAmount?: number;
  guestUtr?: string;
  firstOrderAt?: string;
  latestOrderAt?: string;
  hasNewRound: boolean;
  hasBillRequest: boolean;
  hasUpiVerifyRequest: boolean;
  isPaid: boolean;
}

type TerminalMode = "DINE_IN" | "TAKEAWAY";

interface NewStaffItem {
  id: string;
  dishId: string;
  name: string;
  portionName?: string;
  price: number;
  quantity: number;
  isVeg: boolean;
  category: string;
  notes?: string;
  addons?: { name: string; price: number }[];
  prepTags?: string[];
}

interface EditingRoundItemState {
  orderId: string;
  roundNumber: number;
  itemIndex: number;
  name: string;
  quantity: number;
  price: number;
  notes: string;
  isVeg?: boolean;
  dishId?: string;
  matchedMenuItem?: MenuItem | null;
}

/* ─── Main Terminal Component ─────────────────────────────────────── */
export default function PosPage() {
  const supabase = useMemo(() => createClient(), []);

  // Restaurant Context
  const [restaurantId, setRestaurantId] = useState<string | null>(null);
  const [restaurantName, setRestaurantName] = useState<string>("My Restaurant");
  const [restaurantAddress, setRestaurantAddress] = useState<string>("");
  const [locations, setLocations] = useState<Location[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [activeOrders, setActiveOrders] = useState<OrderRecord[]>([]);
  const [pastOrdersHistory, setPastOrdersHistory] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [pendingPrintCount, setPendingPrintCount] = useState(0);

  // Cash Register Shift & Drawer Lifecycle
  const [activeShift, setActiveShift] = useState<ActiveShiftSession | null>(null);
  const [isShiftModalOpen, setIsShiftModalOpen] = useState(false);
  const [shiftModalMode, setShiftModalMode] = useState<"AUTO" | "OPEN" | "DRAWER" | "CLOSE">("AUTO");
  const [shiftRequireOpen, setShiftRequireOpen] = useState(false);
  const [shiftBlindClose, setShiftBlindClose] = useState(true);
  const [shiftDefaultFloat, setShiftDefaultFloat] = useState(1500);

  // Terminal Navigation & Floor Filters
  const [terminalMode, setTerminalMode] = useState<TerminalMode>("DINE_IN");
  const explicitStartupModeRef = useRef(false);
  const hasUserSwitchedModeRef = useRef(false);

  const applyModeSynced = (mode: TerminalMode, userInitiated = false) => {
    if (userInitiated) {
      hasUserSwitchedModeRef.current = true;
    }
    setTerminalMode(mode);
    if (mode === "TAKEAWAY") {
      setActiveTableModal(null);
    }
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("pos_mode_sync", { detail: mode }));
    }
  };

  // Resolve URL (?mode=TAKEAWAY|DINE_IN) or sidebar navigation mode on initial mount + sync top header toggle
  useEffect(() => {
    if (typeof window !== "undefined") {
      try {
        const params = new URLSearchParams(window.location.search);
        const queryMode = String(params.get("mode") || "").toUpperCase();
        const storedNavMode = String(sessionStorage.getItem("tabletapy_nav_target_mode") || "").toUpperCase();
        if (storedNavMode) {
          sessionStorage.removeItem("tabletapy_nav_target_mode");
        }
        const explicit = queryMode === "TAKEAWAY" || queryMode === "DINE_IN"
          ? (queryMode as TerminalMode)
          : storedNavMode === "TAKEAWAY" || storedNavMode === "DINE_IN"
            ? (storedNavMode as TerminalMode)
            : null;
        if (explicit) {
          explicitStartupModeRef.current = true;
          applyModeSynced(explicit, false);
        } else {
          const defMode = localStorage.getItem("tabletapy_default_pos_mode_default");
          if (defMode === "TAKEAWAY") {
            applyModeSynced("TAKEAWAY", false);
          }
        }
      } catch {}
    }

    const handleModeChange = (e: any) => {
      if (e.detail === "DINE_IN" || e.detail === "TAKEAWAY") {
        applyModeSynced(e.detail, true);
      }
    };
    window.addEventListener("pos_mode_change", handleModeChange);
    return () => window.removeEventListener("pos_mode_change", handleModeChange);
  }, []);

  const switchMode = (mode: TerminalMode) => {
    applyModeSynced(mode, true);
  };

  // Live Clock Tick (60s interval for accurate table duration badges without hydration mismatch)
  const [currentTimeTick, setCurrentTimeTick] = useState(0);
  useEffect(() => {
    setCurrentTimeTick(Date.now());
    const timer = setInterval(() => setCurrentTimeTick(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);

  // Debounce & Generation guard so StrictMode remounts or rapid triggers never skip cloud sync
  const cloudSyncGenRef = useRef<number>(0);
  const fetchOrdersDebounceRef = useRef<any>(null);
  const lastPastFetchAtRef = useRef<number>(0);
  const isFetchingActiveOrdersRef = useRef(false);
  const knownActiveOrderIdsRef = useRef<Set<string> | null>(null);

  // Full-Screen Dine-In Modal: Active Table
  const [activeTableModal, setActiveTableModal] = useState<string | null>(null);
  const [activeTableId, setActiveTableId] = useState<string | null>(null);

  // Floor Zones State
  const [tableZones, setTableZones] = useState<Record<string, string>>({});
  const [restaurantZonesList, setRestaurantZonesList] = useState<string[]>([]);
  const [selectedZone, setSelectedZone] = useState<string>("ALL");

  // Set of dismissed/acknowledged order IDs for floor card alert (hydrated post-mount to avoid SSR mismatch)
  const printedBillCountsRef = useRef<Record<string, number>>({});
  const [acknowledgedOrderIds, setAcknowledgedOrderIds] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    try {
      const saved = localStorage.getItem("tabletapy_pos_ack_orders");
      if (saved) {
        setAcknowledgedOrderIds(new Set(JSON.parse(saved)));
      }
    } catch {}
  }, []);

  // Command Station Menu Catalog State
  const [dishSearchQuery, setDishSearchQuery] = useState("");
  const [selectedDrawerCat, setSelectedDrawerCat] = useState("ALL");
  const [dineInVegOnly, setDineInVegOnly] = useState(false);
  const dineInSearchInputRef = useRef<HTMLInputElement>(null);

  // Manual Punching / Staged Cart (Lives directly on the Unified Ticket Stream)
  const [manualCart, setManualCart] = useState<NewStaffItem[]>([]);
  const [batchNote, setBatchNote] = useState("");
  const [manualCustomerName, setManualCustomerName] = useState("");
  const [manualCustomerPhone, setManualCustomerPhone] = useState("");
  const [manualB2bGstin, setManualB2bGstin] = useState("");
  const [manualB2bCompany, setManualB2bCompany] = useState("");
  const [dineInPax, setDineInPax] = useState<number>(2);
  const [isGuestInfoModalOpen, setIsGuestInfoModalOpen] = useState(false);
  const [editingManualNoteId, setEditingManualNoteId] = useState<string | null>(null);

  // Quick Dish Customizer Popover (For staged cart add-ons / instructions)
  const [customizingDish, setCustomizingDish] = useState<MenuItem | null>(null);
  const [selectedPortion, setSelectedPortion] = useState<PortionOption | null>(null);
  const [selectedAddons, setSelectedAddons] = useState<AddonOption[]>([]);
  const [selectedPrepTags, setSelectedPrepTags] = useState<string[]>([]);
  const [customDishNote, setCustomDishNote] = useState<string>("");

  // Editing Fired Round Item Modal State
  const [editingRoundItem, setEditingRoundItem] = useState<EditingRoundItemState | null>(null);
  const [editItemQty, setEditItemQty] = useState<number>(1);
  const [editItemPortion, setEditItemPortion] = useState<PortionOption | null>(null);
  const [editItemAddons, setEditItemAddons] = useState<AddonOption[]>([]);
  const [editItemPrepTags, setEditItemPrepTags] = useState<string[]>([]);
  const [editItemNotes, setEditItemNotes] = useState<string>("");

  // Settlement & Discount State (Suppressed by default)
  const [showDiscountControls, setShowDiscountControls] = useState(false);
  const [discountPercent, setDiscountPercent] = useState<number>(0);
  const [customDiscountRupees, setCustomDiscountRupees] = useState<string>("");
  const [dineInAppliedPromo, setDineInAppliedPromo] = useState<string>("");
  const [promotionsConfig, setPromotionsConfig] = useState<PromotionsConfig>(DEFAULT_PROMOTIONS_CONFIG);
  const [isComplimentaryNC, setIsComplimentaryNC] = useState(false);
  const [waiveServiceCharge, setWaiveServiceCharge] = useState(false);
  const [dineInPaymentMethod, setDineInPaymentMethod] = useState<"UPI" | "CASH" | "CARD" | "SPLIT">("UPI");
  const [dineInSplitCash, setDineInSplitCash] = useState<string>("");
  const [dineInCashTender, setDineInCashTender] = useState<string>("");
  const [cashTenderContext, setCashTenderContext] = useState<"TAKEAWAY" | "DINE_IN">("TAKEAWAY");
  const [dineInSettleMode, setDineInSettleMode] = useState<"ONE_CLICK_FREE" | "TWO_STEP_HOLD">("ONE_CLICK_FREE");
  const [keepTableSeatedAfterPay, setKeepTableSeatedAfterPay] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const manualKotLockRef = useRef(false);
  const approvingOrderIdsRef = useRef<Set<string>>(new Set());
  const printedKotOrderIdsRef = useRef<Set<string>>(new Set());
  const activeOrdersRef = useRef<OrderRecord[]>([]);
  useEffect(() => {
    activeOrdersRef.current = activeOrders;
  }, [activeOrders]);

  // Void Round / Reject QR Order / Split Bill / Partial Table Transfer State
  const [voidRoundModal, setVoidRoundModal] = useState<TableRound | null>(null);
  const [voidRoundReason, setVoidRoundReason] = useState<string>("Wrong round punched");
  const [rejectOrderModal, setRejectOrderModal] = useState<OrderRecord | null>(null);
  const [rejectOrderReason, setRejectOrderReason] = useState<string>("Wrong table / unverified");
  const [isSplitBillModalOpen, setIsSplitBillModalOpen] = useState(false);
  const [splitBillMode, setSplitBillMode] = useState<"EQUAL" | "ITEMS">("EQUAL");
  const [splitBillWays, setSplitBillWays] = useState<number>(2);
  const [splitSelectedItemKeys, setSplitSelectedItemKeys] = useState<Set<string>>(() => new Set());
  const [splitSettleMethod, setSplitSettleMethod] = useState<"UPI" | "CASH" | "CARD">("UPI");
  const [isSplittingSubCheck, setIsSplittingSubCheck] = useState(false);
  const [isTransferModalOpen, setIsTransferModalOpen] = useState(false);
  const [transferTargetTable, setTransferTargetTable] = useState<string>("");
  const [transferMode, setTransferMode] = useState<"ALL" | "ITEMS">("ALL");
  const [transferSelectedItems, setTransferSelectedItems] = useState<Record<string, Set<number>>>({});

  // Round Highlight (auto-scroll + premium flash for newest round)
  const [highlightRoundId, setHighlightRoundId] = useState<string | null>(null);
  const newestRoundRef = useRef<HTMLDivElement>(null);
  // Bill breakdown toggle
  const [showBillBreakdown, setShowBillBreakdown] = useState(false);

  // Toast Notification (Routed to Global Bottom-Right Dashboard Alert Box)
  const showToast = (msg: string) => {
    showDashboardAlert(msg);
  };

  // Restaurant Configuration State (Synced via Supabase + localStorage)
  const [taxSettings, setTaxSettings] = useState<TaxSettings>(DEFAULT_TAX_SETTINGS);
  const [qrOrderMode, setQrOrderMode] = useState<'PIN_DIRECT_FIRE' | 'OPEN_STAFF_APPROVAL'>('PIN_DIRECT_FIRE');
  const [geoFenceRadiusMeters, setGeoFenceRadiusMeters] = useState<GeoFenceRadiusMeters>(80);
  const [paperWidth, setPaperWidth] = useState<'80MM' | '58MM'>('80MM');
  const [printCopies, setPrintCopies] = useState<1 | 2>(1);
  const [autoPrintOnSettle, setAutoPrintOnSettle] = useState(false);

  // Printable Thermal Chit State
  const [printChit, setPrintChit] = useState<{
    type: "KOT" | "BILL";
    mode: "DINE_IN" | "TAKEAWAY";
    tableOrToken: string;
    kotNumber?: number;
    customerName?: string;
    customerPhone?: string;
    b2bGstin?: string;
    b2bCompany?: string;
    items: Array<{ name: string; quantity: number; notes?: string; price?: number }>;
    subtotal?: number;
    packaging?: number;
    discount?: number;
    serviceCharge?: number;
    serviceChargeRate?: number;
    cgst?: number;
    sgst?: number;
    cgstRate?: number;
    sgstRate?: number;
    tax?: number;
    roundOff?: number;
    grandTotal?: number;
    isInclusive?: boolean;
    isComposition?: boolean;
    time: string;
  } | null>(null);

  // Takeaway Mode State (Independent high-speed counter workflow)
  interface HeldTakeawayOrder {
    id: string;
    label: string;
    items: NewStaffItem[];
    customerName: string;
    customerPhone: string;
    b2bGstin?: string;
    b2bCompany?: string;
    packagingTier: "NONE" | "BAG_5" | "BOX_15";
    discountPercent: number;
    discountRupees: string;
    note: string;
    heldAt: string;
  }
  const [takeawayFlowMode, setTakeawayFlowMode] = useState<"EXPRESS" | "PICKUP_QUEUE">("EXPRESS");
  const [takeawayTokenStart, setTakeawayTokenStart] = useState<1 | 101>(1);
  const [autoPrintTakeawayKot, setAutoPrintTakeawayKot] = useState<boolean>(true);
  const [kitchenRoutingMode, setKitchenRoutingMode] = useState<"KOT_ONLY" | "KDS_ONLY" | "BOTH">("BOTH");
  const kotPrintContextRef = useRef({
    restaurantName,
    restaurantAddress,
    kitchenRoutingMode,
    menuItems,
  });
  useEffect(() => {
    kotPrintContextRef.current = {
      restaurantName,
      restaurantAddress,
      kitchenRoutingMode,
      menuItems,
    };
  }, [restaurantName, restaurantAddress, kitchenRoutingMode, menuItems]);
  const [takeawayPackagingMode, setTakeawayPackagingMode] = useState<"FLAT" | "PER_ITEM">("FLAT");
  const [takeawayBagPrice, setTakeawayBagPrice] = useState<number>(5);
  const [takeawayBoxPrice, setTakeawayBoxPrice] = useState<number>(15);
  const [heldTakeawayOrders, setHeldTakeawayOrders] = useState<HeldTakeawayOrder[]>([]);
  const [lastFiredTakeaway, setLastFiredTakeaway] = useState<{ order: OrderRecord; token: number } | null>(null);
  const takeawayLockRef = useRef<boolean>(false);

  const [takeawayCart, setTakeawayCart] = useState<NewStaffItem[]>([]);
  const [takeawayCustomerName, setTakeawayCustomerName] = useState("");
  const [takeawayCustomerPhone, setTakeawayCustomerPhone] = useState("");
  const [takeawayB2bGstin, setTakeawayB2bGstin] = useState("");
  const [takeawayB2bCompany, setTakeawayB2bCompany] = useState("");
  const [showTakeawayB2b, setShowTakeawayB2b] = useState(false);
  const [showGuestDetails, setShowGuestDetails] = useState(false);
  const [takeawayPackagingTier, setTakeawayPackagingTier] = useState<"NONE" | "BAG_5" | "BOX_15">("NONE");
  const [takeawayPaymentMethod, setTakeawayPaymentMethod] = useState<"CASH" | "UPI" | "CARD" | "SPLIT">("UPI");
  const [splitCashAmount, setSplitCashAmount] = useState<string>("");
  const [takeawayPayLater, setTakeawayPayLater] = useState<boolean>(false);
  const [editingTakeawayNoteId, setEditingTakeawayNoteId] = useState<string | null>(null);
  const [cancelTokenModal, setCancelTokenModal] = useState<{ order: OrderRecord; token: number } | null>(null);
  const [cancelTokenReason, setCancelTokenReason] = useState<string>("Customer changed mind");
  const [collectQueueModal, setCollectQueueModal] = useState<OrderRecord | null>(null);
  const [collectQueuePayMode, setCollectQueuePayMode] = useState<"UPI" | "CASH" | "CARD" | "SPLIT">("UPI");
  const [collectQueueSplitCash, setCollectQueueSplitCash] = useState<string>("");
  const [takeawayCloudGuest, setTakeawayCloudGuest] = useState<{
    phone: string;
    name: string;
    visits: number;
    topDish?: string;
    lastItems?: any[];
  } | null>(null);
  const [cashTenderAmount, setCashTenderAmount] = useState<string>("");
  const [showCashTenderModal, setShowCashTenderModal] = useState(false);
  const [showTakeawayBreakdown, setShowTakeawayBreakdown] = useState(false);
  const [dailyTokenSeq, setDailyTokenSeq] = useState<number>(0);
  const [tokenOverride, setTokenOverride] = useState<number | null>(null);
  const [takeawayShowDiscount, setTakeawayShowDiscount] = useState(false);
  const [takeawayDiscountPercent, setTakeawayDiscountPercent] = useState<number>(0);
  const [takeawayDiscountRupees, setTakeawayDiscountRupees] = useState<string>("");
  const [takeawayAppliedPromo, setTakeawayAppliedPromo] = useState<string>("");
  const [takeawayBatchNote, setTakeawayBatchNote] = useState("");
  const [takeawayTab, setTakeawayTab] = useState<"CURRENT_ORDER" | "READY_ORDERS">("CURRENT_ORDER");
  const takeawaySearchInputRef = useRef<HTMLInputElement>(null);

  const getTodayKey = () => new Date().toISOString().slice(0, 10);

  // Hydrate daily sequential token counter + held bills cleanly per restaurant
  useEffect(() => {
    if (typeof window === "undefined" || !restaurantId) return;
    try {
      const seqRaw = localStorage.getItem(`tabletapy_takeaway_seq_${restaurantId}`);
      if (seqRaw) {
        const parsed = JSON.parse(seqRaw);
        if (parsed?.date === getTodayKey() && typeof parsed.lastToken === "number") {
          setDailyTokenSeq(parsed.lastToken);
        } else {
          setDailyTokenSeq(0);
        }
      }
      const holdsRaw = localStorage.getItem(`tabletapy_takeaway_holds_${restaurantId}`);
      if (holdsRaw) {
        const parsedHolds = JSON.parse(holdsRaw);
        if (Array.isArray(parsedHolds)) setHeldTakeawayOrders(parsedHolds);
      }
    } catch {}
  }, [restaurantId]);

  const applyPosConfig = (cfg: RestaurantConfig, applyFullTax = true) => {
    if (applyFullTax) {
      setTaxSettings(cfg.taxSettings);
      setQrOrderMode(cfg.qrOrderMode);
      setGeoFenceRadiusMeters(normalizeGeoRadiusMeters(cfg.geoFenceRadiusMeters));
      setPaperWidth(cfg.paperWidth);
      setPrintCopies(cfg.printCopies);
      setAutoPrintOnSettle(cfg.autoPrintOnSettle);
    }
    if (cfg.takeawayFlowMode) setTakeawayFlowMode(cfg.takeawayFlowMode);
    if (cfg.takeawayTokenStart) setTakeawayTokenStart(cfg.takeawayTokenStart === 101 ? 101 : 1);
    if (typeof cfg.autoPrintTakeawayKot === "boolean") setAutoPrintTakeawayKot(cfg.autoPrintTakeawayKot);
    if (cfg.kitchenRoutingMode) setKitchenRoutingMode(cfg.kitchenRoutingMode);
    if (cfg.dineInSettleMode) {
      setDineInSettleMode(cfg.dineInSettleMode === "TWO_STEP_HOLD" ? "TWO_STEP_HOLD" : "ONE_CLICK_FREE");
    }
    if (cfg.takeawayPackagingMode) setTakeawayPackagingMode(cfg.takeawayPackagingMode === "PER_ITEM" ? "PER_ITEM" : "FLAT");
    if (typeof cfg.takeawayBagPrice === "number") setTakeawayBagPrice(cfg.takeawayBagPrice);
    if (typeof cfg.takeawayBoxPrice === "number") setTakeawayBoxPrice(cfg.takeawayBoxPrice);
    if (typeof cfg.shiftRequireOpen === "boolean") setShiftRequireOpen(cfg.shiftRequireOpen);
    if (typeof cfg.shiftBlindClose === "boolean") setShiftBlindClose(cfg.shiftBlindClose);
    if (typeof cfg.shiftDefaultFloat === "number") setShiftDefaultFloat(cfg.shiftDefaultFloat);
    if (
      (cfg.defaultPosMode === "TAKEAWAY" || cfg.defaultPosMode === "DINE_IN") &&
      !explicitStartupModeRef.current &&
      !hasUserSwitchedModeRef.current
    ) {
      applyModeSynced(cfg.defaultPosMode, false);
    }
  };

  /* ─── 1. Load Floor, Catalog & Realtime Orders (100% Offline-First via Local SQLite) ─── */
  const loadInitialData = async () => {
    try {
      // 1. Resolve restaurantId without waiting for external network
      let restId = await getCanonicalRestaurantId(supabase);
      if (restId) {
        setRestaurantId(restId);
        setActiveShift(readActiveShiftLocal(restId));
        void syncPrinterDevicesFromCloud(supabase, restId);
      }

      // 2. Load cached zones
      let loadedTableZones: Record<string, string> = {};
      if (typeof window !== "undefined" && restId) {
        try {
          const rawZones = localStorage.getItem(`tabletapy_table_zones_${restId}`);
          if (rawZones) loadedTableZones = JSON.parse(rawZones);
          const rawZoneList = localStorage.getItem(`tabletapy_restaurant_zones_${restId}`);
          if (rawZoneList) {
            const parsedList = JSON.parse(rawZoneList);
            if (Array.isArray(parsedList)) setRestaurantZonesList(parsedList.filter((z: any) => typeof z === "string" && z.trim()));
          }
        } catch {}
      }

      // 3. ⚡ INSTANT 0ms HYDRATION FROM LOCAL SQLITE (Dishes, Tables, Settings)
      if (restId) {
        // A. Settings from SQLite
        const localSettings = await LocalSqliteStore.getSettings(restId);
        if (localSettings) {
          if (localSettings.name) setRestaurantName(localSettings.name);
          if (localSettings.address) setRestaurantAddress(localSettings.address);
          if (localSettings.taxSettings) setTaxSettings(localSettings.taxSettings);
          if (localSettings.paperWidth) setPaperWidth(localSettings.paperWidth.toUpperCase() as "80MM" | "58MM");
          if (localSettings.printCopies === 1 || localSettings.printCopies === 2) setPrintCopies(localSettings.printCopies as 1 | 2);
          if (localSettings.autoPrintOnSettle !== undefined) setAutoPrintOnSettle(localSettings.autoPrintOnSettle);
          if (localSettings.qrOrderMode) setQrOrderMode(localSettings.qrOrderMode as any);
          if (localSettings.tableZones && Object.keys(loadedTableZones).length === 0) {
            loadedTableZones = localSettings.tableZones;
          }
        } else {
          const storedCfg = getStoredRestaurantConfig(restId);
          applyPosConfig(storedCfg, true);
        }
        const cfgOverlay = getStoredRestaurantConfig(restId);
        applyPosConfig(cfgOverlay, false);

        setTableZones(loadedTableZones);

        // B. Tables from SQLite
        const localTables = await LocalSqliteStore.getTables(restId);
        if (localTables && localTables.length > 0) {
          const validTables = localTables.filter((loc) => !loc.restaurant_id || loc.restaurant_id === restId);
          const enriched = validTables.map((loc) => ({
            ...loc,
            zone: loadedTableZones[loc.id] || loc.zone || "Main Floor",
          }));
          const sorted = enriched.sort((a, b) => {
            const numA = parseInt(a.name.replace(/\D/g, ""), 10);
            const numB = parseInt(b.name.replace(/\D/g, ""), 10);
            if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
            return a.name.localeCompare(b.name);
          });
          setLocations(sorted);
        }

        // C. Dishes from SQLite (Available items)
        let localDishes = await LocalSqliteStore.getMenuItems(restId, true);
        if (!localDishes || localDishes.length === 0) {
          localDishes = await LocalSqliteStore.getMenuItems(restId, false);
        }
        if (localDishes && localDishes.length > 0) {
          setMenuItems((prev) => {
            if (prev.length > 0) return prev;
            return localDishes.map((dish) => ({
              ...dish,
              variantsConfig: dish.variantsConfig || extractVariantsFromDescription(dish.description, Number(dish.base_price || 0)).config,
            }));
          });
        }

        // D. Active Orders from SQLite (Loaded only when offline; when online, background sync loads smoothly)
        const localOrders = await LocalSqliteStore.getLocalOrders(restId);
        if (localOrders && localOrders.length > 0) {
          const isOnline = typeof navigator !== "undefined" && navigator.onLine;
          if (!isOnline) {
            const activeLocal = localOrders.filter((o) => {
              return ["NEW", "PREPARING", "SERVED"].includes(o.status) || o.payment_status === "UNPAID" || o.payment_status === "PENDING";
            });
            if (activeLocal.length > 0) {
              setActiveOrders(activeLocal as any);
            }
          }
        }

        // Stop loading spinner immediately - Screen is live!
        setLoading(false);
      }

      // 4. 🌐 SILENT BACKGROUND CLOUD SYNC (If online, updates SQLite quietly without disrupting UI)
      if (typeof navigator !== "undefined" && navigator.onLine && restId) {
        syncFromCloudInBackground(restId, loadedTableZones);
      }
    } catch (err) {
      console.error("Failed to load POS floor:", err);
    } finally {
      setLoading(false);
    }
  };

  const syncFromCloudInBackground = async (restId: string, currentZones: Record<string, string>) => {
    cloudSyncGenRef.current += 1;
    const syncGen = cloudSyncGenRef.current;
    try {
      // 1. Revalidate restaurant profile & settings
      const { data: restRec } = await supabase
        .from("restaurants")
        .select("id, name, address, bg_image")
        .eq("id", restId)
        .maybeSingle();

      if (cloudSyncGenRef.current !== syncGen) return;

      let resolvedZones: Record<string, string> = { ...currentZones };

      if (restRec) {
        setRestaurantName(restRec.name || "My Restaurant");
        setRestaurantAddress(restRec.address || "");
        if (restRec.bg_image) {
          const cloudCfg = parseConfigFromRestaurant(restRec);
          applyPosConfig(cloudCfg, true);
          saveRestaurantConfig(cloudCfg, restId);
          setPromotionsConfig(parsePromotionsFromBgImage(restRec.bg_image));

          try {
            const parsed = typeof restRec.bg_image === "string" ? JSON.parse(restRec.bg_image) : restRec.bg_image;
            if (parsed?.tableZones && typeof parsed.tableZones === "object") {
              // Trust cloud tableZones map so deleted/moved IDs aren't resurrected from stale localStorage
              resolvedZones = { ...parsed.tableZones };
              setTableZones(resolvedZones);
              if (typeof window !== "undefined") {
                try {
                  localStorage.setItem(`tabletapy_table_zones_${restId}`, JSON.stringify(resolvedZones));
                } catch {}
              }
            }
            if (Array.isArray(parsed?.zones)) {
              const cleanZoneList = parsed.zones
                .map((z: any) => String(z || "").trim())
                .filter(Boolean);
              setRestaurantZonesList(cleanZoneList);
              if (typeof window !== "undefined") {
                try {
                  localStorage.setItem(`tabletapy_restaurant_zones_${restId}`, JSON.stringify(cleanZoneList));
                } catch {}
              }
            }
          } catch {}

          await LocalSqliteStore.saveSettings({
            restaurant_id: restId,
            name: restRec.name || "",
            address: restRec.address || "",
            taxSettings: cloudCfg.taxSettings,
            paperWidth: cloudCfg.paperWidth,
            printCopies: cloudCfg.printCopies,
            autoPrintOnSettle: cloudCfg.autoPrintOnSettle,
            qrOrderMode: cloudCfg.qrOrderMode,
            tableZones: resolvedZones,
            last_synced_at: new Date().toISOString(),
          });
        }
        const staffName =
          typeof window !== "undefined" ? localStorage.getItem("tabletapy_staff_name") || "POS Counter" : "POS Counter";
        ensureSmartDayShift(supabase, restId, { staffName, defaultFloat: shiftDefaultFloat })
          .then(({ activeShift: s }) => setActiveShift(s))
          .catch(() => {});
      }

      // 2. Revalidate Tables (respect pending local deletes & clear stale tables even when 0 remain)
      const { data: locData } = await supabase
        .from("locations")
        .select("id, name, type, restaurant_id")
        .eq("restaurant_id", restId)
        .order("name", { ascending: true });

      if (locData) {
        const pendingMut = await LocalSqliteStore.getPendingMutations(restId).catch(() => []);
        const pendingDeletes = new Set(
          (pendingMut || [])
            .filter((m) => m.entity === "TABLE" && m.action === "DELETE" && m.payload?.id)
            .map((m) => String(m.payload.id))
        );
        const validLocs = locData.filter((l) => !pendingDeletes.has(l.id));
        const activeIds = new Set(validLocs.map((l) => l.id));

        // Prune deleted table IDs from resolvedZones & prune empty zones
        const prunedZoneMap: Record<string, string> = {};
        const activeZoneNames = new Set<string>();
        validLocs.forEach((l) => {
          const z = (resolvedZones[l.id] || (l as any).zone || "Main Floor").trim() || "Main Floor";
          prunedZoneMap[l.id] = z;
          activeZoneNames.add(z);
        });
        Object.keys(resolvedZones).forEach((k) => {
          if (activeIds.has(k) && !prunedZoneMap[k]) prunedZoneMap[k] = resolvedZones[k];
        });
        setTableZones(prunedZoneMap);
        setRestaurantZonesList((prev) => {
          const kept = prev.filter((z) => activeZoneNames.has(z));
          activeZoneNames.forEach((z) => {
            if (!kept.includes(z)) kept.push(z);
          });
          return kept;
        });

        const enriched = validLocs.map((loc) => ({
          ...loc,
          zone: prunedZoneMap[loc.id] || "Main Floor",
        }));
        const sorted = enriched.sort((a, b) => {
          const numA = parseInt(a.name.replace(/\D/g, ""), 10);
          const numB = parseInt(b.name.replace(/\D/g, ""), 10);
          if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
          return a.name.localeCompare(b.name);
        });
        setLocations(sorted);

        await LocalSqliteStore.saveTables(
          restId,
          enriched.map((l) => ({
            id: l.id,
            restaurant_id: restId,
            name: l.name,
            type: l.type,
            zone: l.zone,
          })),
          true // replaceAll = true to flush out old stale/deleted tables
        );
      }

      // 3. Revalidate Menu Items
      const { data: allMenu } = await supabase
        .from("menu_items_v2")
        .select("id, name, category, subcategory, base_price, is_veg, is_available, description, restaurant_id")
        .eq("is_available", true)
        .eq("restaurant_id", restId)
        .order("name", { ascending: true });

      if (allMenu && allMenu.length > 0) {
        setMenuItems((prev) => {
          if (
            prev.length === allMenu.length &&
            prev.every((p, idx) => p.id === allMenu[idx].id && p.name === allMenu[idx].name && p.base_price === allMenu[idx].base_price)
          ) {
            return prev;
          }
          return allMenu.map((dish) => ({
            ...dish,
            variantsConfig: extractVariantsFromDescription(dish.description, Number(dish.base_price || 0)).config,
          }));
        });

        await LocalSqliteStore.saveMenuItems(
          restId,
          allMenu.map((d) => ({
            id: d.id,
            restaurant_id: restId,
            name: d.name,
            category: d.category,
            subcategory: d.subcategory,
            base_price: Number(d.base_price || 0),
            is_veg: Boolean(d.is_veg),
            is_available: Boolean(d.is_available),
            description: d.description,
            variantsConfig: extractVariantsFromDescription(d.description, Number(d.base_price || 0)).config,
            updated_at: new Date().toISOString(),
          })),
          true // replaceAll = true to flush out old stale/demo items
        );
      }

      // 4. Revalidate Active Orders & Push any unsynced offline orders
      await fetchActiveOrders(restId);
      await fetchPastOrders(restId);

      // Auto-flush any pending offline orders
      const unsyncedOrders = await LocalSqliteStore.getUnsyncedOrders(restId);
      for (const unsynced of unsyncedOrders) {
        try {
          const { error: pushErr } = await supabase.from("orders").insert({
            restaurant_id: unsynced.restaurant_id,
            table_no: unsynced.table_no,
            total: unsynced.total,
            status: unsynced.status,
            payment_status: unsynced.payment_status,
            payment_method: unsynced.payment_method,
            customer_name: unsynced.customer_name || null,
            customer_phone: unsynced.customer_phone || null,
            items_json: unsynced.items_json,
            created_at: unsynced.created_at,
          });
          if (!pushErr) {
            await LocalSqliteStore.markOrderSynced(unsynced.id);
          }
        } catch {}
      }
    } catch (syncErr) {
      console.warn("[POS] Background sync deferred:", syncErr);
    }
  };

  const scheduleFetchOrders = (restId: string, includePast = false) => {
    if (!restId) return;
    if (fetchOrdersDebounceRef.current) {
      clearTimeout(fetchOrdersDebounceRef.current);
    }
    fetchOrdersDebounceRef.current = setTimeout(() => {
      fetchOrdersDebounceRef.current = null;
      fetchActiveOrders(restId);
      const now = Date.now();
      if (includePast || now - lastPastFetchAtRef.current > 45000) {
        lastPastFetchAtRef.current = now;
        fetchPastOrders(restId);
      }
    }, 300);
  };

  const fetchActiveOrders = async (restId: string) => {
    if (!restId || isFetchingActiveOrdersRef.current) return;
    isFetchingActiveOrdersRef.current = true;
    const isOnline = typeof navigator !== "undefined" && navigator.onLine;

    try {
      // 1. If offline, merge local SQLite with LAN peer relay so Counter + KDS + Captain stay synced over Wi-Fi
      if (!isOnline) {
        const [localOrders, lanOrders] = await Promise.all([
          LocalSqliteStore.getLocalOrders(restId),
          pullOrdersFromLanRelay(restId),
        ]);
        const mergedOffline = new Map<string, any>();
        for (const o of [...(localOrders || []), ...(lanOrders || [])]) {
          if (!o?.id) continue;
          const prev = mergedOffline.get(o.id);
          if (!prev || Number(o.updatedAtMs || 0) >= Number(prev.updatedAtMs || 0)) {
            mergedOffline.set(o.id, o);
          }
        }
        const active = Array.from(mergedOffline.values()).filter((o) => {
          return (
            o.status !== "CANCELLED" &&
            (o.status !== "COMPLETED" || o.payment_status === "UNPAID" || o.payment_status === "PENDING")
          );
        });
        if (active.length > 0 || (lanOrders && lanOrders.length > 0)) {
          setActiveOrders(active as any);
        }
        return;
      }

      // 2. If online, fetch from Supabase and merge any unsynced offline mutations (include PAID seated tables until COMPLETED + unpaid COMPLETED orders)
      const { data: orderData, error } = await supabase
        .from("orders")
        .select("*")
        .eq("restaurant_id", restId)
        .neq("status", "CANCELLED")
        .or("status.neq.COMPLETED,payment_status.is.null,payment_status.neq.PAID")
        .order("created_at", { ascending: true });

      if (!error && orderData) {
        const localOrders = await LocalSqliteStore.getLocalOrders(restId);
        const unsyncedLocals = (localOrders || []).filter(
          (o) =>
            o.synced === 0 &&
            !orderData.some((c: any) => c.id === o.id) &&
            o.status !== "CANCELLED" &&
            (o.status !== "COMPLETED" ||
              o.payment_status === "UNPAID" ||
              o.payment_status === "PENDING")
        );

        const merged = [...orderData, ...unsyncedLocals].sort(
          (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
        );

        // Chime if a genuine new QR/incoming order just arrived via sync/poll
        if (knownActiveOrderIdsRef.current !== null) {
          const hasBrandNewExternalOrder = merged.some((o: any) => {
            if (knownActiveOrderIdsRef.current!.has(o.id)) return false;
            const noteLower = (o.note || "").toLowerCase();
            const isSelfPos = noteLower.includes("pos fired round") || noteLower.includes("counter");
            return o.status === "NEW" || !isSelfPos;
          });
          if (hasBrandNewExternalOrder) {
            playNewOrderChime(true);
          }
        }
        knownActiveOrderIdsRef.current = new Set(merged.map((o: any) => o.id));

        setActiveOrders(merged as OrderRecord[]);
        void pushOrdersToLanRelay(restId, merged);

        // Sync into SQLite in background (preserving unsynced offline records)
        LocalSqliteStore.syncActiveOrders(
          restId,
          orderData.map((ord: any) => ({
            id: ord.id,
            restaurant_id: ord.restaurant_id,
            table_no: ord.table_no,
            customer_name: ord.customer_name,
            customer_phone: ord.customer_phone,
            total: Number(ord.total || 0),
            items_json: ord.items_json,
            status: ord.status,
            payment_status: ord.payment_status,
            payment_method: ord.payment_method,
            note: ord.note || "",
            created_at: ord.created_at,
            synced: 1,
          })),
          true // replaceAll = true to flush out old completed/ghost orders from SQLite!
        ).catch(() => {});
      }
    } catch (err) {
      console.warn("[POS] fetchActiveOrders offline fallback:", err);
    } finally {
      isFetchingActiveOrdersRef.current = false;
    }
  };

  const fetchPastOrders = async (restId: string) => {
    const loadOfflineInvoicesFallback = async () => {
      const localInvoices = await LocalSqliteStore.getInvoices(restId, 250);
      if (localInvoices && localInvoices.length > 0) {
        setPastOrdersHistory((prev) =>
          prev.length > 0
            ? prev
            : localInvoices.map((inv) => ({
                id: inv.id,
                table_no: String(inv.table_name || inv.order_number),
                customer_name: inv.customer_name,
                customer_phone: inv.customer_phone,
                total: inv.total_amount,
                items_json: inv.items_json,
                note: "",
                created_at: inv.created_at,
                status: "COMPLETED",
                payment_status: "PAID",
              }))
        );
      }
    };

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      await loadOfflineInvoicesFallback();
      return;
    }

    try {
      const { data: pastData, error } = await supabase
        .from("orders")
        .select("id, table_no, customer_name, customer_phone, total, items_json, note, created_at, status, payment_status")
        .eq("restaurant_id", restId)
        .eq("payment_status", "PAID")
        .order("created_at", { ascending: false })
        .limit(250);

      if (!error && pastData) {
        setPastOrdersHistory(pastData);
      } else {
        await loadOfflineInvoicesFallback();
      }
    } catch (err) {
      console.warn("[POS] fetchPastOrders offline fallback:", err);
      await loadOfflineInvoicesFallback();
    }
  };

  // Track bill & UPI verification requests to chime when a guest asks for the bill or submits UPI
  const knownBillRequestedIds = useRef<Set<string>>(new Set());
  const knownUpiPendingIds = useRef<Set<string>>(new Set());
  useEffect(() => {
    let hasNewBillRequest = false;
    let hasNewUpiVerify = false;
    activeOrders.forEach((o) => {
      const payStatus = (o.payment_status || "").toUpperCase();
      if (payStatus === "BILL_REQUESTED" || payStatus === "CASH_REQUESTED") {
        if (!knownBillRequestedIds.current.has(o.id)) {
          knownBillRequestedIds.current.add(o.id);
          hasNewBillRequest = true;
        }
      } else if (payStatus === "UPI_VERIFICATION_PENDING" || payStatus === "VERIFY_UPI") {
        if (!knownUpiPendingIds.current.has(o.id)) {
          knownUpiPendingIds.current.add(o.id);
          hasNewUpiVerify = true;
        }
      } else {
        knownBillRequestedIds.current.delete(o.id);
        knownUpiPendingIds.current.delete(o.id);
      }
    });
    if (hasNewUpiVerify) {
      playUpiNotificationChime(true);
    } else if (hasNewBillRequest) {
      playBillRequestChime(true);
    }
  }, [activeOrders]);

  // Load floor, catalog, and settings ONCE on initial mount
  useEffect(() => {
    loadInitialData();

    // Listen for hardware print retry queue updates (error alert banner is rendered globally in DashboardLayout)
    setPendingPrintCount(getPendingPrintJobs().length);
    const handlePrintFailed = () => {
      setPendingPrintCount(getPendingPrintJobs().length);
    };
    const handlePrintQueueUpdated = (e: any) => {
      setPendingPrintCount(typeof e.detail?.count === "number" ? e.detail.count : getPendingPrintJobs().length);
    };
    window.addEventListener("tabletapy_print_failed", handlePrintFailed);
    window.addEventListener("tabletapy_print_queue_updated", handlePrintQueueUpdated);
    return () => {
      window.removeEventListener("tabletapy_print_failed", handlePrintFailed);
      window.removeEventListener("tabletapy_print_queue_updated", handlePrintQueueUpdated);
    };
  }, []);

  // Listen for Header Shift Drawer Button & Live Shift Sync across tabs
  useEffect(() => {
    const handleOpenShiftDrawer = (e: any) => {
      const mode = e?.detail?.mode;
      setShiftModalMode(
        mode === "OPEN" || mode === "DRAWER" || mode === "CLOSE" ? mode : "AUTO"
      );
      if (restaurantId) {
        setActiveShift(readActiveShiftLocal(restaurantId));
      }
      setIsShiftModalOpen(true);
    };
    const handleShiftState = (e: any) => {
      if (e?.detail?.restaurantId && e.detail.restaurantId === restaurantId) {
        setActiveShift(e.detail.shift || null);
      } else if (restaurantId) {
        setActiveShift(readActiveShiftLocal(restaurantId));
      }
    };
    window.addEventListener("pos_open_shift_drawer", handleOpenShiftDrawer);
    window.addEventListener(SHIFT_STATE_EVENT, handleShiftState);
    return () => {
      window.removeEventListener("pos_open_shift_drawer", handleOpenShiftDrawer);
      window.removeEventListener(SHIFT_STATE_EVENT, handleShiftState);
    };
  }, [restaurantId]);

  const openOrdersSummary = useMemo(() => {
    const unpaidOpen = activeOrders.filter((o) => {
      const st = String(o.status || "").toUpperCase();
      return st !== "CANCELLED" && st !== "VOID" && st !== "COMPLETED" && o.payment_status !== "PAID";
    });
    return {
      count: unpaidOpen.length,
      total: Math.round(unpaidOpen.reduce((sum, o) => sum + Number(o.total || 0), 0)),
    };
  }, [activeOrders]);

  // Global keyboard shortcuts (cleanly isolated so typing or toggling modals NEVER reloads the DB)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "F2" && !isShiftModalOpen && !activeTableModal && !showCashTenderModal && !customizingDish) {
        e.preventDefault();
        switchMode(terminalMode === "TAKEAWAY" ? "DINE_IN" : "TAKEAWAY");
        return;
      }
      if (
        e.key === "/" &&
        document.activeElement !== takeawaySearchInputRef.current &&
        document.activeElement !== dineInSearchInputRef.current &&
        document.activeElement?.tagName !== "INPUT" &&
        document.activeElement?.tagName !== "TEXTAREA"
      ) {
        if (terminalMode === "TAKEAWAY") {
          e.preventDefault();
          takeawaySearchInputRef.current?.focus();
        } else if (activeTableModal) {
          e.preventDefault();
          dineInSearchInputRef.current?.focus();
        }
      }
      if (e.key === "Escape") {
        if (isShiftModalOpen) {
          setIsShiftModalOpen(false);
        } else if (rejectOrderModal) {
          setRejectOrderModal(null);
        } else if (voidRoundModal) {
          setVoidRoundModal(null);
        } else if (isSplitBillModalOpen) {
          setIsSplitBillModalOpen(false);
        } else if (editingRoundItem) {
          setEditingRoundItem(null);
        } else if (customizingDish) {
          setCustomizingDish(null);
        } else if (isTransferModalOpen) {
          setIsTransferModalOpen(false);
        } else if (isGuestInfoModalOpen) {
          setIsGuestInfoModalOpen(false);
        } else if (activeTableModal) {
          setActiveTableModal(null);
        } else if (dishSearchQuery) {
          setDishSearchQuery("");
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isShiftModalOpen, showCashTenderModal, rejectOrderModal, voidRoundModal, isSplitBillModalOpen, editingRoundItem, customizingDish, isTransferModalOpen, isGuestInfoModalOpen, terminalMode, activeTableModal, dishSearchQuery]);

  // Handle opening table command modal, acknowledging alerts, and auto-scrolling to newest round
  const handleOpenTableCommand = (tableName: string, tableId?: string) => {
    setActiveTableModal(tableName);
    setDishSearchQuery("");
    setSelectedDrawerCat("ALL");
    setManualCart([]);
    setBatchNote("");
    setEditingManualNoteId(null);
    setWaiveServiceCharge(false);
    setIsComplimentaryNC(false);
    setDineInPaymentMethod("UPI");
    setDineInSplitCash("");
    setDineInCashTender("");
    setKeepTableSeatedAfterPay(dineInSettleMode === "TWO_STEP_HOLD");
    setTransferMode("ALL");
    setTransferSelectedItems({});

    const targetId = tableId || locations.find((l) => l.name === tableName)?.id;
    if (targetId) {
      setActiveTableId(targetId);
    }

    // Find unacknowledged NEW round on this table to highlight & auto-scroll
    const session = tableSessionMap.get(targetId || "") || tableSessionMap.get(tableName);
    const paxMatch = session?.orders?.map((o) => o.note || "").join(" ").match(/\[Pax:(\d+)\]/i);
    const tableCap = locations.find((l) => l.name === tableName)?.capacity;
    setDineInPax(paxMatch ? Math.max(1, parseInt(paxMatch[1], 10)) : (tableCap && tableCap > 0 ? Math.min(tableCap, 4) : 2));
    const targetRound = session?.rounds?.find((r) => r.status === "NEW" && !acknowledgedOrderIds.has(r.orderId));

    if (targetRound) {
      setHighlightRoundId(targetRound.orderId);
      setTimeout(() => {
        if (newestRoundRef.current) {
          newestRoundRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
        }
      }, 200);
      // Keep showcase highlight active for 4 seconds
      setTimeout(() => setHighlightRoundId(null), 4000);
    }

    // Acknowledge all active orders on this table so shaking stops
    const norm = normalizeTableIdentifier(tableName);
    const tableOrders = activeOrders.filter((o) => {
      if (targetId && o.note && o.note.includes(`[tid:${targetId}]`)) return true;
      return (
        normalizeTableIdentifier(o.table_no) === norm ||
        o.table_no.toLowerCase().trim() === tableName.toLowerCase().trim()
      );
    });

    if (tableOrders.length > 0) {
      setAcknowledgedOrderIds((prev) => {
        const next = new Set(prev);
        let changed = false;
        tableOrders.forEach((o) => {
          if (!next.has(o.id)) {
            next.add(o.id);
            changed = true;
          }
        });
        if (changed && typeof window !== "undefined") {
          try {
            localStorage.setItem("tabletapy_pos_ack_orders", JSON.stringify(Array.from(next)));
          } catch {}
        }
        return next;
      });
    }
  };

  // Realtime Configuration & Locations synchronization across tabs/devices
  useEffect(() => {
    const handleStorage = (e: StorageEvent) => {
      if (e.key && (e.key.includes("tabletapy_full_config") || e.key.includes("tabletapy_tax_settings") || e.key.includes("tabletapy_paper_width") || e.key.includes("tabletapy_print_copies") || e.key.includes("tabletapy_autoprint") || e.key.includes("tabletapy_table_zones") || e.key.includes("tabletapy_takeaway_"))) {
        const updated = getStoredRestaurantConfig(restaurantId || undefined);
        applyPosConfig(updated, true);
        loadInitialData();
      }
    };
    const handleConfigUpdated = (e: any) => {
      if (e.detail?.config) {
        applyPosConfig(e.detail.config, true);
      }
    };
    const handleLocationsUpdated = () => {
      loadInitialData();
    };
    const handleSyncComplete = () => {
      if (restaurantId) {
        scheduleFetchOrders(restaurantId, false);
      }
    };
    // Cross-tab instant synchronization without Supabase egress
    const unsubscribeSyncBus = SyncBus.subscribe((msg) => {
      if (msg.restaurantId !== restaurantId) return;
      if (msg.type === "MENU_UPDATED") {
        LocalSqliteStore.getMenuItems(restaurantId, true).then((items) => {
          if (items && items.length > 0) {
            setMenuItems(
              items.map((dish) => ({
                ...dish,
                variantsConfig: dish.variantsConfig || extractVariantsFromDescription(dish.description, Number(dish.base_price || 0)).config,
              }))
            );
          }
        });
      } else if (msg.type === "LOCATIONS_UPDATED") {
        let freshZones: Record<string, string> = {};
        try {
          const rawZ = localStorage.getItem(`tabletapy_table_zones_${restaurantId}`);
          if (rawZ) freshZones = JSON.parse(rawZ);
          const rawZL = localStorage.getItem(`tabletapy_restaurant_zones_${restaurantId}`);
          if (rawZL) {
            const parsedZL = JSON.parse(rawZL);
            if (Array.isArray(parsedZL)) setRestaurantZonesList(parsedZL.filter((z: any) => typeof z === "string" && z.trim()));
          }
        } catch {}
        setTableZones(freshZones);

        LocalSqliteStore.getTables(restaurantId).then((tables) => {
          if (tables) {
            const enriched = tables.map((loc) => ({
              ...loc,
              zone: freshZones[loc.id] || (loc as any).zone || "Main Floor",
            }));
            const sorted = enriched.sort((a, b) => {
              const numA = parseInt(a.name.replace(/\D/g, ""), 10);
              const numB = parseInt(b.name.replace(/\D/g, ""), 10);
              if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
              return a.name.localeCompare(b.name);
            });
            setLocations(sorted);
          }
        });
      } else if (msg.type === "ORDERS_UPDATED") {
        scheduleFetchOrders(restaurantId, false);
      }
    });

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === "visible" && restaurantId) {
        scheduleFetchOrders(restaurantId, false);
        try {
          const rawZ = localStorage.getItem(`tabletapy_table_zones_${restaurantId}`);
          if (rawZ) {
            const parsedZ = JSON.parse(rawZ);
            if (parsedZ && typeof parsedZ === "object") {
              setTableZones((prev) => ({ ...prev, ...parsedZ }));
            }
          }
          const rawZL = localStorage.getItem(`tabletapy_restaurant_zones_${restaurantId}`);
          if (rawZL) {
            const parsedZL = JSON.parse(rawZL);
            if (Array.isArray(parsedZL)) {
              setRestaurantZonesList(parsedZL.map((z: any) => String(z || "").trim()).filter(Boolean));
            }
          }
        } catch {}
      }
    };

    window.addEventListener("storage", handleStorage);
    window.addEventListener("focus", handleVisibilityOrFocus);
    document.addEventListener("visibilitychange", handleVisibilityOrFocus);
    window.addEventListener("tabletapy_config_updated", handleConfigUpdated);
    window.addEventListener("tabletapy_locations_updated", handleLocationsUpdated);
    window.addEventListener("tabletapy_sync_completed", handleSyncComplete);
    return () => {
      unsubscribeSyncBus();
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener("focus", handleVisibilityOrFocus);
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
      window.removeEventListener("tabletapy_config_updated", handleConfigUpdated);
      window.removeEventListener("tabletapy_locations_updated", handleLocationsUpdated);
      window.removeEventListener("tabletapy_sync_completed", handleSyncComplete);
    };
  }, [restaurantId]);

  // Supabase Realtime Subscription (Orders + Broadcast + Polling Fallback + Config)
  useEffect(() => {
    if (!restaurantId) return;

    const applyRealtimeConfig = (cfg: RestaurantConfig) => {
      applyPosConfig(cfg, true);
      saveRestaurantConfig(cfg, restaurantId);
    };

    const channel = supabase
      .channel(`pos_floor_sync_${restaurantId}_${Date.now()}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "orders",
          filter: `restaurant_id=eq.${restaurantId}`,
        },
        (payload: any) => {
          if (payload.eventType === "INSERT" || (payload.new && payload.new.status === "NEW")) {
            playNewOrderChime(true);
          }
          // Auto-fire POS KOT for direct Captain inserts (PREPARING) or Captain-confirmed QR orders (NEW -> PREPARING)
          if (payload.new?.id && payload.new.status === "PREPARING") {
            const noteLower = String(payload.new.note || "").toLowerCase();
            const isFromSelfPos =
              noteLower.includes("pos fired round") ||
              noteLower.includes("counter") ||
              payload.new.payment_method === "COUNTER";

            if (payload.eventType === "INSERT") {
              if (
                !isFromSelfPos &&
                !approvingOrderIdsRef.current.has(payload.new.id) &&
                !printedKotOrderIdsRef.current.has(payload.new.id)
              ) {
                triggerPosKotPrintForOrder(payload.new as OrderRecord);
              }
            } else if (payload.eventType === "UPDATE") {
              const prevOrd = activeOrdersRef.current.find((o) => o.id === payload.new.id);
              const wasPendingQr =
                prevOrd?.status === "NEW" ||
                (typeof payload.old?.status === "string" && payload.old.status === "NEW");
              if (
                wasPendingQr &&
                !approvingOrderIdsRef.current.has(payload.new.id) &&
                !printedKotOrderIdsRef.current.has(payload.new.id)
              ) {
                triggerPosKotPrintForOrder(payload.new as OrderRecord);
              }
            }
          }
          const rtPayStatus = String(payload.new?.payment_status || "").toUpperCase();
          if (rtPayStatus === "UPI_VERIFICATION_PENDING" || rtPayStatus === "VERIFY_UPI") {
            playUpiNotificationChime(true);
          } else if (rtPayStatus === "BILL_REQUESTED" || rtPayStatus === "CASH_REQUESTED") {
            playBillRequestChime(true);
          }
          const isCompleted = payload.new && (payload.new.status === "COMPLETED" || payload.new.payment_status === "PAID");
          scheduleFetchOrders(restaurantId, Boolean(isCompleted));
        }
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "restaurants",
          filter: `id=eq.${restaurantId}`,
        },
        (payload: any) => {
          if (payload.new?.bg_image) {
            applyRealtimeConfig(parseConfigFromRestaurant(payload.new));
            setPromotionsConfig(parsePromotionsFromBgImage(payload.new.bg_image));
            try {
              const parsedBg = typeof payload.new.bg_image === "string"
                ? JSON.parse(payload.new.bg_image)
                : payload.new.bg_image;
              if (parsedBg?.tableZones && typeof parsedBg.tableZones === "object") {
                setTableZones((prev) => {
                  const next = { ...prev, ...parsedBg.tableZones };
                  if (typeof window !== "undefined") {
                    try {
                      localStorage.setItem(`tabletapy_table_zones_${restaurantId}`, JSON.stringify(next));
                    } catch {}
                  }
                  setLocations((locs) =>
                    locs.map((l) => ({
                      ...l,
                      zone: next[l.id] || l.zone || "Main Floor",
                    }))
                  );
                  return next;
                });
              }
              if (Array.isArray(parsedBg?.zones)) {
                const cleanZ = parsedBg.zones.map((z: any) => String(z || "").trim()).filter(Boolean);
                setRestaurantZonesList(cleanZ);
                if (typeof window !== "undefined") {
                  try {
                    localStorage.setItem(`tabletapy_restaurant_zones_${restaurantId}`, JSON.stringify(cleanZ));
                  } catch {}
                }
              }
            } catch {}
          }
        }
      )
      .on("broadcast", { event: "config_updated" }, (payload: any) => {
        if (payload?.payload?.config) {
          applyRealtimeConfig(payload.payload.config);
        }
      })
      .subscribe();

    // Direct restaurant-wide QR order broadcast channel (guarantees sub-second pickup even if postgres_changes lags)
    const liveOrdersChannel = supabase
      .channel(`pos_live_orders_${restaurantId}`)
      .on("broadcast", { event: "new_qr_order" }, () => {
        playNewOrderChime(true);
        fetchActiveOrders(restaurantId);
      })
      .on("broadcast", { event: "new_captain_order" }, (msg: any) => {
        playNewOrderChime(true);
        const capOrder = msg?.payload?.order;
        if (capOrder?.id && !printedKotOrderIdsRef.current.has(capOrder.id)) {
          triggerPosKotPrintForOrder(capOrder as OrderRecord);
        }
        fetchActiveOrders(restaurantId);
      })
      .on("broadcast", { event: "bill_requested" }, () => {
        playBillRequestChime(true);
        fetchActiveOrders(restaurantId);
      })
      .on("broadcast", { event: "upi_payment_submitted" }, () => {
        playUpiNotificationChime(true);
        fetchActiveOrders(restaurantId);
      })
      .subscribe();

    // Lightweight polling safety net (30s online, 6s LAN relay when internet is down)
    const pollInterval = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        fetchActiveOrders(restaurantId);
      }
    }, typeof navigator !== "undefined" && !navigator.onLine ? 6000 : 30000);

    const unsubscribeLan = subscribeLanOrderBroadcast(restaurantId, () => {
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        fetchActiveOrders(restaurantId);
      }
    });

    const configGlobalChannel = supabase
      .channel("restaurant_config_global")
      .on("broadcast", { event: "config_updated" }, (payload: any) => {
        if (payload?.payload?.config && (!payload.payload.restaurantId || payload.payload.restaurantId === restaurantId)) {
          applyRealtimeConfig(payload.payload.config);
        }
      })
      .subscribe();

    const configScopedChannel = supabase
      .channel(`restaurant_config_${restaurantId}`)
      .on("broadcast", { event: "config_updated" }, (payload: any) => {
        if (payload?.payload?.config) {
          applyRealtimeConfig(payload.payload.config);
        }
      })
      .subscribe();

    return () => {
      clearInterval(pollInterval);
      unsubscribeLan();
      supabase.removeChannel(channel);
      supabase.removeChannel(liveOrdersChannel);
      supabase.removeChannel(configGlobalChannel);
      supabase.removeChannel(configScopedChannel);
    };
  }, [restaurantId]);

  /* ─── 2. Compute Table State Map ────────────────────────────────── */
  const tableSessionMap = useMemo(() => {
    const map = new Map<string, TableSessionData>();

    const createEmptySession = (): TableSessionData => ({
      status: "VACANT",
      orders: [],
      rounds: [],
      allItems: [],
      totalBill: 0,
      payableBill: 0,
      hasNewRound: false,
      hasBillRequest: false,
      hasUpiVerifyRequest: false,
      isPaid: false,
    });

    locations.forEach((loc) => {
      const session = createEmptySession();
      // Primary key: table UUID (isolates alerts to the exact physical table)
      map.set(loc.id, session);
      // Secondary key: table name (only if unique among tables)
      const sameNameCount = locations.filter(
        (l) => l.name.trim().toLowerCase() === loc.name.trim().toLowerCase()
      ).length;
      if (sameNameCount === 1) {
        map.set(loc.name, session);
      }
    });

    const findLocationIdForOrder = (order: OrderRecord): string => {
      // 1. Try matching [tid:UUID] inside order.note
      if (order.note) {
        const tidMatch = order.note.match(/\[tid:([a-f0-9\-]+)\]/i);
        if (tidMatch && tidMatch[1]) {
          const matched = locations.find(
            (l) => l.id.toLowerCase() === tidMatch[1].toLowerCase()
          );
          if (matched) return matched.id;
        }
      }

      // 2. Check if order.table_no is directly a location ID
      const directIdMatch = locations.find((l) => l.id === order.table_no);
      if (directIdMatch) return directIdMatch.id;

      // 3. Match exact location name
      const exactNameMatch = locations.find(
        (l) => l.name.trim().toLowerCase() === order.table_no.trim().toLowerCase()
      );
      if (exactNameMatch) return exactNameMatch.id;

      // 4. Match normalized name
      const normOrder = normalizeTableIdentifier(order.table_no);
      const normMatch = locations.find((l) => normalizeTableIdentifier(l.name) === normOrder);
      if (normMatch) return normMatch.id;

      return order.table_no;
    };

    const sortedOrders = [...activeOrders].sort(
      (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
    );

    sortedOrders.forEach((order) => {
      const isTakeaway =
        order.table_no.toLowerCase().includes("takeaway") ||
        order.table_no.toLowerCase().includes("token");

      if (isTakeaway) return;

      const locKey = findLocationIdForOrder(order);
      let existing = map.get(locKey);
      if (!existing) {
        existing = createEmptySession();
        map.set(locKey, existing);
      }

      existing.orders.push(order);

      // Order Origin Attribution
      let orderSource: "QR" | "STAFF" | "CAPTAIN" = "QR";
      const noteLower = (order.note || "").toLowerCase();
      const customerLower = (order.customer_name || "").toLowerCase();

      if (
        noteLower.includes("pos") ||
        noteLower.includes("counter") ||
        order.payment_method === "COUNTER" ||
        noteLower.includes("pos fired round")
      ) {
        orderSource = "STAFF";
      } else if (
        noteLower.includes("captain") ||
        noteLower.includes("[server:") ||
        customerLower.includes("captain") ||
        customerLower.includes("waiter")
      ) {
        orderSource = "CAPTAIN";
      }

      // Attention shake triggers ONLY if order is genuinely unacknowledged
      const isUnack = (order.status === "NEW" || orderSource === "QR") && !acknowledgedOrderIds.has(order.id);
      if (isUnack) {
        existing.hasNewRound = true;
      }

      // Check payment status alerts
      const payStatus = (order.payment_status || "").toUpperCase();
      if (payStatus === "CASH_REQUESTED" || payStatus === "BILL_REQUESTED") {
        existing.hasBillRequest = true;
      } else if (payStatus === "UPI_VERIFICATION_PENDING" || payStatus === "VERIFY_UPI") {
        existing.hasUpiVerifyRequest = true;
      }

      if (order.customer_name && !existing.customerName) {
        const cleanName = order.customer_name.trim();
        if (!/^(table\s+|captain:|dine-in guest|takeaway guest|table guest|guest$)/i.test(cleanName)) {
          existing.customerName = cleanName;
        }
      }
      if (order.customer_phone && !existing.customerPhone) {
        existing.customerPhone = order.customer_phone;
      }
      const orderB2b = extractB2BFromOrder(order);
      if (orderB2b.gstin && !existing.b2bGstin) {
        existing.b2bGstin = orderB2b.gstin;
        existing.b2bCompany = orderB2b.company;
      }

      if (!existing.firstOrderAt || new Date(order.created_at) < new Date(existing.firstOrderAt)) {
        existing.firstOrderAt = order.created_at;
      }
      if (!existing.latestOrderAt || new Date(order.created_at) > new Date(existing.latestOrderAt)) {
        existing.latestOrderAt = order.created_at;
      }

      // Extract original round number if recorded in note, e.g. [POS Fired Round #2]
      const roundNumMatch = (order.note || "").match(/Round #(\d+)/i);
      const parsedRoundNum = roundNumMatch ? parseInt(roundNumMatch[1], 10) : null;
      const roundIndex = parsedRoundNum || (existing.rounds.length + 1);
      const roundItems: Array<{
        itemIndex: number;
        name: string;
        quantity: number;
        price: number;
        isVeg?: boolean;
        notes?: string;
        rawItem?: any;
      }> = [];

      if (Array.isArray(order.items_json)) {
        order.items_json.forEach((raw: any, idx: number) => {
          const itemObj = raw.item || raw;
          const isVoided = Boolean(raw.isVoided || raw.is_voided || raw.voided);
          if (isVoided) return; // exclude voided items from bill

          const parsedItem = {
            itemIndex: idx,
            name: itemObj.name || "Custom Item",
            price: isFreeRewardCartEntry(raw)
              ? 0
              : Number(raw.price || itemObj.basePrice || itemObj.base_price || 0),
            quantity: Number(raw.quantity || 1),
            isVeg: itemObj.isVeg ?? itemObj.is_veg ?? true,
            notes: raw.notes || raw.specialInstructions || "",
            rawItem: raw,
          };

          roundItems.push(parsedItem);
          existing.totalBill += parsedItem.price * parsedItem.quantity;

          existing.allItems.push({
            ...parsedItem,
            source: orderSource,
            roundNumber: roundIndex,
            orderId: order.id,
          });
        });
      }

      existing.rounds.push({
        orderId: order.id,
        roundNumber: roundIndex,
        status: order.status,
        source: orderSource,
        createdAt: order.created_at,
        note: order.note,
        items: roundItems,
      });

      if (order.status === "SERVED") {
        existing.status = "BILLED";
      } else if (existing.status !== "BILLED") {
        existing.status = "COOKING";
      }
    });

    // Sort rounds descending (latest round on top) & check if table's active orders are paid
    map.forEach((session) => {
      if (session.rounds.length > 1) {
        session.rounds.sort(
          (a, b) =>
            b.roundNumber - a.roundNumber ||
            new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );
      }
      if (session.orders.length > 0) {
        session.isPaid = session.orders.every((o) => o.payment_status === "PAID");
        const payable = computeTablePayableSummary(session.orders, taxSettings, undefined, {
          promotionsConfig,
          menuItems,
          isDineIn: true,
        });
        session.payableBill = payable.grandTotal;
        if (payable.discountAmount > 0) session.guestDiscountAmount = payable.discountAmount;
        const guestUtr = extractGuestUtrFromNotes(session.orders);
        if (guestUtr) session.guestUtr = guestUtr;
      }
    });

    return map;
  }, [locations, activeOrders, acknowledgedOrderIds, taxSettings, promotionsConfig, menuItems]);

  // Floor Stats
  const floorStats = useMemo(() => {
    let occupied = 0;
    let vacant = 0;
    let billed = 0;
    let totalRevenue = 0;

    locations.forEach((loc) => {
      const session = tableSessionMap.get(loc.id) || tableSessionMap.get(loc.name);
      if (!session || session.status === "VACANT") {
        vacant += 1;
      } else {
        occupied += 1;
        totalRevenue += session.payableBill;
        if (session.status === "BILLED") billed += 1;
      }
    });

    return { occupied, vacant, billed, totalRevenue, totalTables: locations.length };
  }, [tableSessionMap, locations]);

  // Distinct zones that actually contain tables (no empty-zone segregation when only 1 active zone exists)
  const allZones = useMemo(() => {
    const activeSet = new Set<string>();
    locations.forEach((l) => {
      const z = (tableZones[l.id] || l.zone || "Main Floor").trim() || "Main Floor";
      activeSet.add(z);
    });
    if (activeSet.size === 0) return ["Main Floor"];
    const ordered: string[] = [];
    restaurantZonesList.forEach((z) => {
      const clean = z.trim();
      if (clean && activeSet.has(clean) && !ordered.includes(clean)) {
        ordered.push(clean);
      }
    });
    activeSet.forEach((z) => {
      if (!ordered.includes(z)) ordered.push(z);
    });
    return ordered;
  }, [locations, tableZones, restaurantZonesList]);

  useEffect(() => {
    if (selectedZone !== "ALL" && !allZones.includes(selectedZone)) {
      setSelectedZone("ALL");
    }
  }, [allZones, selectedZone]);

  // Selected Table Session
  const activeSession = useMemo(() => {
    if (!activeTableModal && !activeTableId) return null;
    if (activeTableId && tableSessionMap.has(activeTableId)) {
      return tableSessionMap.get(activeTableId) || null;
    }
    if (activeTableModal && tableSessionMap.has(activeTableModal)) {
      return tableSessionMap.get(activeTableModal) || null;
    }
    return null;
  }, [activeTableModal, activeTableId, tableSessionMap]);

  // Priority Sorter for Tables in Zones: Alerting Tables FIRST
  const sortTablesByAlertAndName = (tables: Location[]) => {
    const getUrgencyScore = (session?: TableSessionData) => {
      if (!session) return 0;
      if (session.hasNewRound) return 40; // New Order - Top alert
      if (session.hasBillRequest) return 30; // Bill Requested - 2nd alert
      if (session.hasUpiVerifyRequest) return 20; // UPI Verification - 3rd alert
      if (session.status !== "VACANT" && !session.isPaid) return 10; // Running
      if (session.status !== "VACANT" && session.isPaid) return 5; // Paid
      return 0; // Vacant
    };

    return [...tables].sort((a, b) => {
      const sessionA = tableSessionMap.get(a.id) || tableSessionMap.get(a.name);
      const sessionB = tableSessionMap.get(b.id) || tableSessionMap.get(b.name);

      const scoreA = getUrgencyScore(sessionA);
      const scoreB = getUrgencyScore(sessionB);

      if (scoreA !== scoreB) {
        return scoreB - scoreA; // Alerting tables first
      }

      const numA = parseInt(a.name.replace(/\D/g, ""), 10);
      const numB = parseInt(b.name.replace(/\D/g, ""), 10);
      if (!isNaN(numA) && !isNaN(numB) && numA !== numB) {
        return numA - numB;
      }
      return a.name.localeCompare(b.name);
    });
  };

  const isVacantTable = !activeSession || activeSession.status === "VACANT" || activeSession.rounds.length === 0;

  // Has payment been collected for this seated table?
  const isTablePaid = useMemo(() => {
    if (!activeSession || activeSession.orders.length === 0) return false;
    const nonCancelled = activeSession.orders.filter((o) => o.status !== "CANCELLED");
    if (nonCancelled.length === 0) return false;
    return nonCancelled.every((o) => o.payment_status === "PAID");
  }, [activeSession]);

  // Rock-Solid Table PIN sync (Matches Captain & Customer Phone views bit-for-bit)
  const currentTablePin = useMemo(() => {
    if (!activeTableModal) return "1234";
    const normTable = normalizeTableIdentifier(activeTableModal);
    const tableActive = activeOrders.filter(
      (o) => normalizeTableIdentifier(o.table_no) === normTable && o.status !== "CANCELLED"
    );
    const tablePast = pastOrdersHistory.filter(
      (o) => normalizeTableIdentifier(o.table_no) === normTable && o.payment_status === "PAID"
    );
    const { pin } = resolveTablePinAndSeed(activeTableModal, tableActive, tablePast);
    return pin;
  }, [activeTableModal, activeOrders, pastOrdersHistory]);

  const handleCopyPin = (pin: string) => {
    if (navigator?.clipboard) {
      navigator.clipboard.writeText(pin);
      showToast(`Table PIN ${pin} copied`);
    }
  };

  const lastAutoGuestDiscountRef = useRef<string>("");

  // Synchronize customer name, phone & B2B GSTIN into edit inputs when table changes
  useEffect(() => {
    if (activeSession && activeSession.status !== "VACANT") {
      setManualCustomerName(activeSession.customerName || "");
      setManualCustomerPhone(activeSession.customerPhone || "");
      setManualB2bGstin(activeSession.b2bGstin || "");
      setManualB2bCompany(activeSession.b2bCompany || "");
    } else {
      setManualCustomerName("");
      setManualCustomerPhone("");
      setManualB2bGstin("");
      setManualB2bCompany("");
    }
    setManualCart([]);
    setBatchNote("");
    setShowDiscountControls(false);
    setDiscountPercent(0);
    const nextGuestDiscStr =
      activeSession && activeSession.status !== "VACANT" && activeSession.guestDiscountAmount && activeSession.guestDiscountAmount > 0
        ? String(activeSession.guestDiscountAmount)
        : "";
    lastAutoGuestDiscountRef.current = nextGuestDiscStr;
    setCustomDiscountRupees(nextGuestDiscStr);
    setDineInAppliedPromo("");
    setSelectedDrawerCat("ALL");
    setDishSearchQuery("");
  }, [activeTableModal]);

  // Keep POS discount synced if guest submits a promo / VIP booster / coin discount while table panel is open
  useEffect(() => {
    if (!activeTableModal || isComplimentaryNC || discountPercent > 0 || dineInAppliedPromo) return;
    const liveGuestDiscStr =
      activeSession && activeSession.status !== "VACANT" && activeSession.guestDiscountAmount && activeSession.guestDiscountAmount > 0
        ? String(activeSession.guestDiscountAmount)
        : "";
    if (liveGuestDiscStr !== lastAutoGuestDiscountRef.current && customDiscountRupees === lastAutoGuestDiscountRef.current) {
      lastAutoGuestDiscountRef.current = liveGuestDiscStr;
      setCustomDiscountRupees(liveGuestDiscStr);
    }
  }, [activeTableModal, activeSession?.status, activeSession?.guestDiscountAmount, isComplimentaryNC, discountPercent, dineInAppliedPromo, customDiscountRupees]);

  /* ─── 3. Menu Categories, Short Codes & Filter ───────────────────── */
  const drawerCategories = useMemo(() => {
    const set = new Set<string>();
    menuItems.forEach((m) => {
      if (m.category) set.add(m.category);
    });
    return ["ALL", ...Array.from(set)];
  }, [menuItems]);

  const drawerCategoryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    let total = 0;
    menuItems.forEach((m) => {
      if (terminalMode !== "TAKEAWAY" && dineInVegOnly && !m.is_veg) return;
      total += 1;
      if (m.category) {
        counts.set(m.category, (counts.get(m.category) || 0) + 1);
      }
    });
    counts.set("ALL", total);
    return counts;
  }, [menuItems, terminalMode, dineInVegOnly]);

  const menuShortCodes = useMemo(() => {
    const map = new Map<string, { code: string; indexNum: number; acronym: string }>();
    menuItems.forEach((m, idx) => {
      const customMatch = (m.description || "").match(/\[CODE:([a-zA-Z0-9_-]{1,10})\]/i);
      const words = (m.name || "")
        .replace(/[^a-zA-Z0-9\s]/g, " ")
        .trim()
        .split(/\s+/)
        .filter(Boolean);
      const acronym = (
        words.length >= 2
          ? words.slice(0, 3).map((w) => w[0]).join("")
          : (words[0] || "").slice(0, 3)
      ).toUpperCase();
      map.set(m.id, {
        code: customMatch ? customMatch[1].toUpperCase() : acronym,
        indexNum: idx + 1,
        acronym,
      });
    });
    return map;
  }, [menuItems]);

  const parseQuickBillQuery = (raw: string): { qty: number; query: string } => {
    const trimmed = raw.trim();
    const qtyMatch = trimmed.match(/^(\d{1,2})\s*(?:[*xX]|\s+)\s*(.+)$/);
    if (qtyMatch) {
      return {
        qty: Math.max(1, Math.min(99, parseInt(qtyMatch[1], 10))),
        query: qtyMatch[2].trim(),
      };
    }
    return { qty: 1, query: trimmed };
  };

  const filteredCatalog = useMemo(() => {
    const { query } = parseQuickBillQuery(dishSearchQuery);
    const q = query.toLowerCase().trim();
    return menuItems.filter((m) => {
      if (terminalMode !== "TAKEAWAY" && dineInVegOnly && !m.is_veg) return false;
      const catalogMeta = extractCatalogMeta(m as any).meta;
      if (!q && !isItemActiveForDaypart(catalogMeta.dayparts)) return false;
      const matchCat =
        selectedDrawerCat === "ALL" ||
        m.category.toLowerCase() === selectedDrawerCat.toLowerCase();
      if (!q) return matchCat;
      const meta = menuShortCodes.get(m.id);
      const matchSearch =
        m.name.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q) ||
        (meta &&
          (meta.code.toLowerCase() === q ||
            meta.acronym.toLowerCase() === q ||
            String(meta.indexNum) === q.replace(/^#/, "")));
      return matchCat && matchSearch;
    });
  }, [menuItems, menuShortCodes, selectedDrawerCat, dishSearchQuery, terminalMode, dineInVegOnly]);

  const handleQuickAddQty = (dish: MenuItem, qty: number, targetMode: "TAKEAWAY" | "DINE_IN" = terminalMode) => {
    const safeQty = Math.max(1, Math.min(99, qty));
    const hasPortions = Boolean(
      dish.variantsConfig?.hasPortions &&
      dish.variantsConfig.portions &&
      dish.variantsConfig.portions.length > 0
    );
    const defaultPortion = hasPortions
      ? dish.variantsConfig!.portions.find((p) => p.isDefault) || dish.variantsConfig!.portions[0]
      : null;

    const entryId = defaultPortion ? `${dish.id}_${defaultPortion.name}` : dish.id;
    const displayName = defaultPortion && defaultPortion.name.toLowerCase() !== "full"
      ? `${dish.name} (${defaultPortion.name})`
      : dish.name;
    const catalogMeta = extractCatalogMeta(dish as any).meta;
    const baseOrPortionPrice = defaultPortion ? defaultPortion.price : dish.base_price;
    const unitPrice = defaultPortion
      ? baseOrPortionPrice
      : resolveChannelPrice(baseOrPortionPrice, catalogMeta.takeawayPrice, targetMode);

    const applyUpdate = (prev: NewStaffItem[]) => {
      const idx = prev.findIndex(
        (it) => it.id === entryId && (!it.notes || it.notes === "")
      );
      if (idx >= 0) {
        return prev.map((it, i) => (i === idx ? { ...it, quantity: it.quantity + safeQty } : it));
      }
      return [
        ...prev,
        {
          id: entryId,
          dishId: dish.id,
          name: displayName,
          portionName: defaultPortion?.name,
          price: unitPrice,
          quantity: safeQty,
          isVeg: dish.is_veg,
          category: dish.category,
          notes: "",
        },
      ];
    };

    if (targetMode === "TAKEAWAY") {
      setTakeawayCart(applyUpdate);
    } else {
      setManualCart(applyUpdate);
    }
    showToast(`Added ${safeQty}× ${displayName}`);
  };

  const handleCatalogSearchEnter = (targetMode: "TAKEAWAY" | "DINE_IN" = terminalMode) => {
    if (!dishSearchQuery.trim()) return;
    const { qty, query } = parseQuickBillQuery(dishSearchQuery);
    const qLower = query.toLowerCase().replace(/^#/, "");
    if (!qLower) return;

    const exactCodeMatch = menuItems.find((m) => {
      const meta = menuShortCodes.get(m.id);
      return meta && (meta.code.toLowerCase() === qLower || String(meta.indexNum) === qLower);
    });
    const exactAcronymMatch = !exactCodeMatch
      ? menuItems.find((m) => menuShortCodes.get(m.id)?.acronym.toLowerCase() === qLower)
      : undefined;
    const targetDish = exactCodeMatch || exactAcronymMatch || filteredCatalog[0];
    if (!targetDish) {
      showToast(`No dish found matching "${query}"`);
      return;
    }
    handleQuickAddQty(targetDish, qty, targetMode);
    setDishSearchQuery("");
  };

  const handleTakeawaySearchEnter = () => handleCatalogSearchEnter("TAKEAWAY");

  const handleUpdateManualItemNote = (id: string, notes: string) => {
    setManualCart((prev) => prev.map((it) => (it.id === id ? { ...it, notes } : it)));
  };

  const handleRepeatFiredItem = (firedItem: { name: string; price: number; notes?: string; rawItem?: any }) => {
    const matched = menuItems.find((m) => m.name.toLowerCase() === firedItem.name.toLowerCase());
    const dishId = matched?.id || String(firedItem.rawItem?.item?.id || firedItem.rawItem?.id || firedItem.name);
    const entryId = `${dishId}_repeat_${firedItem.price}`;
    setManualCart((prev) => {
      const idx = prev.findIndex((it) => it.id === entryId && (it.notes || "") === (firedItem.notes || ""));
      if (idx >= 0) {
        return prev.map((it, i) => (i === idx ? { ...it, quantity: it.quantity + 1 } : it));
      }
      return [
        ...prev,
        {
          id: entryId,
          dishId,
          name: firedItem.name,
          price: firedItem.price,
          quantity: 1,
          isVeg: matched?.is_veg ?? true,
          category: matched?.category || firedItem.rawItem?.item?.category || "General",
          notes: firedItem.notes || "",
        },
      ];
    });
    showToast(`Staged +1 ${firedItem.name} in Unfired Round`);
  };

  /* ─── 4. Quick Punching (Inline Portions & Base Dish) ───────────── */
  const handleQuickAddPortion = (dish: MenuItem, portion: PortionOption) => {
    const isFull = portion.name.toLowerCase() === "full";
    const displayName = isFull ? dish.name : `${dish.name} (${portion.name})`;
    const cartEntryId = `${dish.id}_${portion.name}`;

    const updateCart = (prev: NewStaffItem[]) => {
      const idx = prev.findIndex((c) => c.id === cartEntryId);
      if (idx >= 0) {
        return prev.map((item, i) =>
          i === idx ? { ...item, quantity: item.quantity + 1 } : item
        );
      }
      return [
        ...prev,
        {
          id: cartEntryId,
          dishId: dish.id,
          name: displayName,
          portionName: portion.name,
          price: portion.price,
          quantity: 1,
          isVeg: dish.is_veg,
          category: dish.category,
          notes: "",
        },
      ];
    };

    if (terminalMode === "TAKEAWAY") {
      setTakeawayCart(updateCart);
    } else {
      setManualCart(updateCart);
    }
  };

  const handleQuickAddBase = (dish: MenuItem) => {
    const updateCart = (prev: NewStaffItem[]) => {
      const idx = prev.findIndex(
        (i) => (i.dishId === dish.id || i.id === dish.id) && !i.portionName && (!i.notes || i.notes === "")
      );
      if (idx >= 0) {
        return prev.map((item, i) =>
          i === idx ? { ...item, quantity: item.quantity + 1 } : item
        );
      }
      return [
        ...prev,
        {
          id: dish.id,
          dishId: dish.id,
          name: dish.name,
          price: dish.base_price,
          quantity: 1,
          isVeg: dish.is_veg,
          category: dish.category,
          notes: "",
        },
      ];
    };

    if (terminalMode === "TAKEAWAY") {
      setTakeawayCart(updateCart);
    } else {
      setManualCart(updateCart);
    }
  };

  // Dedicated strictly immutable stepper handlers for catalog cards (1 2 3 4 5...)
  const handleIncrementDish = (dish: MenuItem) => {
    handleQuickAddBase(dish);
  };

  const handleDecrementDish = (dish: MenuItem) => {
    if (terminalMode === "TAKEAWAY") {
      setTakeawayCart((prev) => {
        const idx = prev.findIndex((i) => i.dishId === dish.id || i.id === dish.id);
        if (idx < 0) return prev;
        if (prev[idx].quantity > 1) {
          return prev.map((item, i) =>
            i === idx ? { ...item, quantity: item.quantity - 1 } : item
          );
        }
        return prev.filter((_, i) => i !== idx);
      });
    } else {
      setManualCart((prev) => {
        const idx = prev.findIndex((i) => i.dishId === dish.id || i.id === dish.id);
        if (idx < 0) return prev;
        if (prev[idx].quantity > 1) {
          return prev.map((item, i) =>
            i === idx ? { ...item, quantity: item.quantity - 1 } : item
          );
        }
        return prev.filter((_, i) => i !== idx);
      });
    }
  };

  const handleOpenCustomizer = (dish: MenuItem) => {
    const defaultPortion =
      dish.variantsConfig?.portions?.find((p) => p.isDefault || p.name.toLowerCase() === "full") ||
      dish.variantsConfig?.portions?.[0] || {
        name: "Full",
        price: dish.base_price,
        isDefault: true,
      };

    setCustomizingDish(dish);
    setSelectedPortion(defaultPortion);
    setSelectedAddons([]);
    setSelectedPrepTags([]);
    setCustomDishNote("");
  };

  const handleConfirmCustomDish = () => {
    if (!customizingDish) return;

    const portionPrice = selectedPortion ? selectedPortion.price : customizingDish.base_price;
    const addonsPrice = selectedAddons.reduce((s, a) => s + (a.price || 0), 0);
    const unitPrice = portionPrice + addonsPrice;

    const portionLabel =
      selectedPortion && selectedPortion.name.toLowerCase() !== "full"
        ? ` (${selectedPortion.name})`
        : "";
    const displayName = `${customizingDish.name}${portionLabel}`;

    const tagsStr = selectedPrepTags.join(", ");
    const addonsStr = selectedAddons.map((a) => a.name).join(", ");
    const noteParts: string[] = [];
    if (tagsStr) noteParts.push(tagsStr);
    if (addonsStr) noteParts.push(`Addons: ${addonsStr}`);
    if (customDishNote.trim()) noteParts.push(customDishNote.trim());
    const finalNotes = noteParts.join(" • ");

    const cartEntryId = `${customizingDish.id}_${selectedPortion?.name || "def"}_${selectedAddons
      .map((a) => a.name)
      .sort()
      .join("_")}_${selectedPrepTags.sort().join("_")}_${customDishNote.trim()}`;

    const updateCart = (prev: NewStaffItem[]) => {
      const idx = prev.findIndex((c) => c.id === cartEntryId);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx].quantity += 1;
        return copy;
      }
      return [
        ...prev,
        {
          id: cartEntryId,
          dishId: customizingDish.id,
          name: displayName,
          portionName: selectedPortion?.name,
          price: unitPrice,
          quantity: 1,
          isVeg: customizingDish.is_veg,
          category: customizingDish.category,
          notes: finalNotes,
          addons: selectedAddons.map((a) => ({ name: a.name, price: a.price })),
          prepTags: selectedPrepTags,
        },
      ];
    };

    if (terminalMode === "TAKEAWAY") {
      setTakeawayCart(updateCart);
    } else {
      setManualCart(updateCart);
    }

    setCustomizingDish(null);
  };

  // Edit an unfired staged cart item's customization
  const handleEditManualCartItem = (cartItem: NewStaffItem) => {
    const dish =
      menuItems.find((m) => m.id === cartItem.dishId || m.name.toLowerCase() === cartItem.name.toLowerCase()) ||
      null;

    if (!dish) return;

    setCustomizingDish(dish);

    if (cartItem.portionName && dish.variantsConfig?.portions) {
      const matchedP = dish.variantsConfig.portions.find(
        (p) => p.name.toLowerCase() === cartItem.portionName?.toLowerCase()
      );
      setSelectedPortion(matchedP || null);
    } else {
      setSelectedPortion(dish.variantsConfig?.portions?.[0] || null);
    }

    if (cartItem.addons && dish.variantsConfig?.addons) {
      const matchedA = dish.variantsConfig.addons.filter((a) =>
        cartItem.addons?.some((ca) => ca.name.toLowerCase() === a.name.toLowerCase())
      );
      setSelectedAddons(matchedA);
    } else {
      setSelectedAddons([]);
    }

    setSelectedPrepTags(cartItem.prepTags || []);
    setCustomDishNote(cartItem.notes || "");

    // Remove the old item so confirming replaces it with updated customizations
    setManualCart((prev) => prev.filter((i) => i.id !== cartItem.id));
  };

  const updateManualQty = (id: string, delta: number) => {
    setManualCart((prev) =>
      prev
        .map((item) => {
          if (item.id === id) {
            const newQty = item.quantity + delta;
            return newQty > 0 ? { ...item, quantity: newQty } : null;
          }
          return item;
        })
        .filter(Boolean) as NewStaffItem[]
    );
  };

  /* ─── 5. Edit and Remove Dishes in Fired Rounds ─────────────────── */
  const handleOpenEditRoundItem = (round: TableRound, it: TableRound["items"][number]) => {
    const order = activeOrders.find((o) => o.id === round.orderId);
    const rawItem = order?.items_json?.[it.itemIndex] || {};
    const rawItemObj = rawItem.item || rawItem;

    const matched =
      menuItems.find(
        (m) =>
          (rawItemObj.id && m.id === rawItemObj.id) ||
          m.name.toLowerCase() === (rawItemObj.name || it.name).toLowerCase() ||
          it.name.toLowerCase().startsWith(m.name.toLowerCase())
      ) || null;

    let initialPortion: PortionOption | null = null;
    if (matched?.variantsConfig?.portions?.length) {
      initialPortion =
        matched.variantsConfig.portions.find(
          (p) =>
            it.name.toLowerCase().includes(`(${p.name.toLowerCase()})`) ||
            (it.notes || "").toLowerCase().includes(p.name.toLowerCase())
        ) ||
        matched.variantsConfig.portions.find((p) => p.isDefault) ||
        matched.variantsConfig.portions[0];
    }

    const initialAddons: AddonOption[] = [];
    if (matched?.variantsConfig?.addons?.length) {
      matched.variantsConfig.addons.forEach((addon) => {
        if ((it.notes || "").toLowerCase().includes(addon.name.toLowerCase())) {
          initialAddons.push(addon);
        }
      });
    }

    const initialTags: string[] = [];
    COMMON_PREP_TAGS.forEach((tag) => {
      if ((it.notes || "").toLowerCase().includes(tag.toLowerCase())) {
        initialTags.push(tag);
      }
    });

    let cleanNotes = it.notes || "";
    if (initialPortion) {
      cleanNotes = cleanNotes.replace(new RegExp(`\\b${initialPortion.name}\\b`, "gi"), "");
    }
    initialAddons.forEach((a) => {
      cleanNotes = cleanNotes.replace(new RegExp(`\\b${a.name}\\b`, "gi"), "");
    });
    initialTags.forEach((t) => {
      cleanNotes = cleanNotes.replace(new RegExp(`\\b${t}\\b`, "gi"), "");
    });
    cleanNotes = cleanNotes.replace(/Addons:\s*/gi, "").replace(/[•,]/g, " ").replace(/\s+/g, " ").trim();

    setEditingRoundItem({
      orderId: round.orderId,
      roundNumber: round.roundNumber,
      itemIndex: it.itemIndex,
      name: it.name,
      quantity: it.quantity,
      price: it.price,
      notes: it.notes || "",
      isVeg: it.isVeg,
      dishId: rawItemObj.id || matched?.id,
      matchedMenuItem: matched,
    });

    setEditItemQty(it.quantity);
    setEditItemPortion(initialPortion);
    setEditItemAddons(initialAddons);
    setEditItemPrepTags(initialTags);
    setEditItemNotes(cleanNotes);
  };

  const handleSaveEditRoundItem = async () => {
    if (!editingRoundItem) return;
    const { orderId, itemIndex, matchedMenuItem } = editingRoundItem;

    const order = activeOrders.find((o) => o.id === orderId);
    if (!order || !Array.isArray(order.items_json)) {
      setEditingRoundItem(null);
      return;
    }

    setIsSubmitting(true);
    try {
      let unitPrice = editingRoundItem.price;
      if (matchedMenuItem) {
        const portionPrice = editItemPortion ? editItemPortion.price : matchedMenuItem.base_price;
        const addonsPrice = editItemAddons.reduce((s, a) => s + (a.price || 0), 0);
        unitPrice = portionPrice + addonsPrice;
      }

      const portionLabel =
        editItemPortion && editItemPortion.name.toLowerCase() !== "full"
          ? ` (${editItemPortion.name})`
          : "";
      const baseName = matchedMenuItem
        ? matchedMenuItem.name
        : editingRoundItem.name.replace(/\s*\([^)]*\)/g, "").trim();
      const finalName = `${baseName}${portionLabel}`;

      const tagsStr = editItemPrepTags.join(", ");
      const addonsStr = editItemAddons.map((a) => a.name).join(", ");
      const noteParts: string[] = [];
      if (tagsStr) noteParts.push(tagsStr);
      if (addonsStr) noteParts.push(`Addons: ${addonsStr}`);
      if (editItemNotes.trim()) noteParts.push(editItemNotes.trim());
      const finalNotes = noteParts.join(" • ");

      const updatedItems = [...order.items_json];
      const originalItem = updatedItems[itemIndex] || {};
      updatedItems[itemIndex] = {
        ...originalItem,
        price: unitPrice,
        quantity: editItemQty,
        notes: finalNotes,
        specialInstructions: finalNotes,
        item: {
          ...(originalItem.item || {}),
          name: finalName,
          basePrice: unitPrice,
          base_price: unitPrice,
        },
      };

      const newTotal = computeSingleRoundTotal(updatedItems, effectiveDineInTaxSettings, {
        menuItems,
        isDineIn: true,
      });

      const qtyReduced = Math.max(0, Number(editingRoundItem.quantity || 0) - Number(editItemQty || 0));
      let nextNote = order.note || null;
      if (qtyReduced > 0) {
        const reducedAmt = unitPrice * qtyReduced;
        const safeDish = finalName.replace(/[|\[\]]/g, "").slice(0, 40);
        const voidTag = `[VOID_ITEM:${safeDish}|₹${Math.round(reducedAmt)}|POS Counter|${order.status}]`;
        nextNote = [order.note, voidTag].filter(Boolean).join(" ").trim();
      }

      const { error } = await supabase
        .from("orders")
        .update({
          items_json: updatedItems,
          total: newTotal,
          ...(qtyReduced > 0 ? { note: nextNote } : {}),
        })
        .eq("id", orderId);

      if (error) throw error;

      if (qtyReduced > 0 && restaurantId) {
        void logOrderAuditEvent(supabase, {
          restaurantId,
          orderId,
          tableNo: order.table_no,
          eventType: "ITEM_CANCELLED",
          itemName: finalName,
          quantity: qtyReduced,
          amount: unitPrice * qtyReduced,
          actorName: "POS Counter",
          actorRole: "CASHIER",
          reason: `Quantity reduced (${editingRoundItem.quantity} -> ${editItemQty}) via POS`,
          metadata: {
            source: "POS_TERMINAL",
            orderStatus: order.status,
            wasRunningTable: order.payment_status !== "PAID",
          },
        });
      }

      setActiveOrders((prev) =>
        prev.map((o) =>
          o.id === orderId ? { ...o, items_json: updatedItems, total: newTotal, note: nextNote || o.note } : o
        )
      );

      showToast(`Updated ${finalName}`);
      setEditingRoundItem(null);
    } catch (err: any) {
      showToast("Failed to update dish: " + (err.message || "Error"));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRemoveRoundItem = async (
    orderId: string,
    itemIndex: number,
    itemName: string,
    roundNumber: number
  ) => {
    if (!confirm(`Remove "${itemName}" from Round #${roundNumber}?`)) {
      return;
    }

    const order = activeOrders.find((o) => o.id === orderId);
    if (!order || !Array.isArray(order.items_json)) return;

    setIsSubmitting(true);
    try {
      const removedRaw = order.items_json[itemIndex];
      const removedQty = Math.max(1, Number(removedRaw?.quantity || 1));
      const removedAmt =
        Number(removedRaw?.price ?? removedRaw?.basePrice ?? removedRaw?.item?.basePrice ?? 0) * removedQty;
      const safeDish = itemName.replace(/[|\[\]]/g, "").slice(0, 40);
      const voidTag = `[VOID_ITEM:${safeDish}|₹${Math.round(removedAmt)}|POS Counter|${order.status}]`;

      const updatedItems = order.items_json.filter((_: any, idx: number) => idx !== itemIndex);

      if (updatedItems.length === 0) {
        const nextCancelledNote = `${order.note || ""} [All items removed by staff] ${voidTag}`.trim();
        const { error } = await supabase
          .from("orders")
          .update({
            status: "CANCELLED",
            note: nextCancelledNote,
          })
          .eq("id", orderId);

        if (error) throw error;

        if (restaurantId) {
          void logOrderAuditEvent(supabase, {
            restaurantId,
            orderId,
            tableNo: order.table_no,
            eventType: "ORDER_CANCELLED",
            itemName,
            quantity: removedQty,
            amount: removedAmt,
            actorName: "POS Counter",
            actorRole: "CASHIER",
            reason: "All items removed via POS",
            metadata: {
              source: "POS_TERMINAL",
              orderStatus: order.status,
              wasRunningTable: order.payment_status !== "PAID",
            },
          });
        }

        setActiveOrders((prev) => prev.filter((o) => o.id !== orderId));
        showToast(`Removed ${itemName} & cancelled empty Round #${roundNumber}`);
      } else {
        const newTotal = computeSingleRoundTotal(updatedItems, effectiveDineInTaxSettings, {
          menuItems,
          isDineIn: true,
        });
        const nextNote = [order.note, voidTag].filter(Boolean).join(" ").trim();

        const { error } = await supabase
          .from("orders")
          .update({
            items_json: updatedItems,
            total: newTotal,
            note: nextNote,
          })
          .eq("id", orderId);

        if (error) throw error;

        if (restaurantId) {
          void logOrderAuditEvent(supabase, {
            restaurantId,
            orderId,
            tableNo: order.table_no,
            eventType: "ITEM_CANCELLED",
            itemName,
            quantity: removedQty,
            amount: removedAmt,
            actorName: "POS Counter",
            actorRole: "CASHIER",
            reason: `Removed from Round #${roundNumber} via POS`,
            metadata: {
              source: "POS_TERMINAL",
              orderStatus: order.status,
              wasRunningTable: order.payment_status !== "PAID",
            },
          });
        }

        setActiveOrders((prev) =>
          prev.map((o) =>
            o.id === orderId ? { ...o, items_json: updatedItems, total: newTotal, note: nextNote } : o
          )
        );
        showToast(`Removed ${itemName} from Round #${roundNumber}`);
      }

      if (editingRoundItem?.orderId === orderId && editingRoundItem?.itemIndex === itemIndex) {
        setEditingRoundItem(null);
      }
    } catch (err: any) {
      showToast("Failed to remove item: " + (err.message || "Error"));
    } finally {
      setIsSubmitting(false);
    }
  };

  /* ─── 6. Financial Calculations (Bill Totals & Round-Off) ──────── */
  const subtotal = useMemo(() => {
    const firedTotal = activeSession?.totalBill || 0;
    const manualTotal = manualCart.reduce((s, it) => s + it.price * it.quantity, 0);
    return firedTotal + manualTotal;
  }, [activeSession, manualCart]);

  const effectiveDiscount = useMemo(() => {
    if (isComplimentaryNC) return subtotal;
    if (customDiscountRupees) {
      const val = parseFloat(customDiscountRupees);
      return isNaN(val) ? 0 : Math.min(val, subtotal);
    }
    if (discountPercent > 0) {
      return (subtotal * discountPercent) / 100;
    }
    return 0;
  }, [subtotal, discountPercent, customDiscountRupees, isComplimentaryNC]);

  const effectiveDineInTaxSettings = useMemo(() => {
    if (!waiveServiceCharge) return taxSettings;
    return { ...taxSettings, serviceChargeEnabled: false };
  }, [taxSettings, waiveServiceCharge]);

  const dineInBillCalc: BillTaxCalculation = useMemo(() => {
    return computeTablePayableSummary(
      activeSession?.orders || [],
      effectiveDineInTaxSettings,
      effectiveDiscount,
      {
        promotionsConfig,
        menuItems,
        extraItems: manualCart,
        isDineIn: true,
      }
    ).billCalc;
  }, [activeSession, effectiveDiscount, effectiveDineInTaxSettings, promotionsConfig, menuItems, manualCart]);

  const dineInCashChangeDue = useMemo(() => {
    if (dineInPaymentMethod !== "CASH") return null;
    const tendered = parseFloat(dineInCashTender);
    if (isNaN(tendered) || tendered <= 0) return null;
    return Math.round(tendered - dineInBillCalc.grandTotal);
  }, [dineInPaymentMethod, dineInCashTender, dineInBillCalc.grandTotal]);

  const {
    taxableAmount,
    cgstAmount,
    sgstAmount,
    totalGst: gstAmount,
    serviceChargeAmount,
    exactTotal,
    grandTotal,
    roundOff,
  } = dineInBillCalc;

  /* ─── 7. Fire Round / Send KOT to Kitchen ───────────────────────── */
  const handleSendManualKOT = async () => {
    if (manualKotLockRef.current) return;
    if (manualCart.length === 0) return;
    if (!activeTableModal) {
      showToast("Please select a table first");
      return;
    }

    manualKotLockRef.current = true;
    setIsSubmitting(true);
    try {
      const itemsPayload = manualCart.map((c) => {
        const matchedDish = menuItems.find((m) => m.id === (c.dishId || c.id));
        const catMeta = matchedDish ? extractCatalogMeta(matchedDish as any).meta : {};
        return {
          item: {
            id: c.dishId || c.id,
            name: c.name,
            basePrice: c.price,
            category: c.category,
            isVeg: c.isVeg,
            hsnCode: catMeta.hsnCode || "996331",
            gstRate: catMeta.gstRate ?? null,
          },
          price: c.price,
          quantity: c.quantity,
          hsnCode: catMeta.hsnCode || "996331",
          gstRate: catMeta.gstRate ?? null,
          notes: c.notes || "",
          specialInstructions: c.notes || "",
          isReady: false,
        };
      });

      const roundNum = (activeSession?.rounds.length || 0) + 1;
      const noteParts: string[] = [`[POS Fired Round #${roundNum}]`];
      if (kitchenRoutingMode === "KOT_ONLY") {
        noteParts.push("[KDS_SKIP]");
      }
      if (activeTableId) {
        noteParts.push(`[tid:${activeTableId}]`);
      }
      if (currentTablePin && currentTablePin !== "----") {
        noteParts.push(`[PIN:${currentTablePin}]`);
      }
      if (roundNum === 1 && dineInPax > 0) {
        noteParts.push(`[Pax:${dineInPax}]`);
      }
      const dineInB2bTag = formatB2BNoteTag(manualB2bGstin, manualB2bCompany);
      if (dineInB2bTag) {
        noteParts.push(dineInB2bTag);
      }
      if (batchNote.trim()) noteParts.push(batchNote.trim());
      const fullNote = noteParts.join(" ");

      // Generate a valid RFC4122 UUID so Supabase Postgres uuid column accepts it with 200 OK
      const localOrderId = generateUUID();

      const newOrderRecord: OrderRecord = {
        id: localOrderId,
        restaurant_id: restaurantId || '',
        table_no: activeTableModal,
        customer_name: manualCustomerName.trim() || activeSession?.customerName || "Dine-in Guest",
        customer_phone: manualCustomerPhone.trim() || activeSession?.customerPhone || undefined,
        total: computeSingleRoundTotal(itemsPayload, effectiveDineInTaxSettings, {
          menuItems,
          isDineIn: true,
        }),
        items_json: itemsPayload,
        status: 'PREPARING',
        payment_status: 'PENDING',
        payment_method: 'COUNTER',
        note: fullNote,
        created_at: new Date().toISOString(),
      };

      // 1. OPTIMISTIC UPDATE (0ms instant UI response — never wait on disk or network)
      setActiveOrders((prev) => {
        if (prev.some((o) => o.id === localOrderId)) return prev;
        return [...prev, newOrderRecord];
      });

      // 2. Dispatch Print Thermal KOT Chit (Non-blocking)
      const kotData = {
        type: "KOT" as const,
        mode: "DINE_IN" as const,
        tableOrToken: activeTableModal,
        kotNumber: roundNum,
        customerName: manualCustomerName.trim() || activeSession?.customerName,
        customerPhone: manualCustomerPhone.trim() || activeSession?.customerPhone,
        items: manualCart.map((c) => ({
          name: c.name,
          quantity: c.quantity,
          notes: c.notes,
          category: c.category || 'General',
        })),
        time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      };
      setPrintChit(kotData);

      if (kitchenRoutingMode !== "KDS_ONLY") {
        void printThermalChit({
          restaurantName,
          restaurantAddress,
          type: 'KOT',
          tableName: activeTableModal,
          orderType: 'DINE_IN',
          orderNumber: roundNum,
          timestamp: kotData.time,
          items: kotData.items.map(it => ({ 
            name: it.name, 
            quantity: it.quantity, 
            notes: it.notes,
            category: (it as any).category || 'General',
          })),
        }, {
          fallbackCallback: () => {
            setTimeout(() => { if (typeof window !== 'undefined') window.print(); }, 100);
          }
        });
      }

      showToast(`${activeTableModal}: Round #${roundNum} fired to kitchen`);
      setManualCart([]);
      setBatchNote("");
      setIsSubmitting(false);

      // 3. Persist locally & sync to cloud silently in background
      const currentTableSnapshot = activeTableModal;
      void (async () => {
        await LocalSqliteStore.saveOrderLocally({
          ...newOrderRecord,
          synced: 0,
        }).catch(e => console.warn('Local SQLite write error:', e));

        if (typeof navigator === 'undefined' || navigator.onLine) {
          try {
            const { error } = await supabase.from("orders").insert({
              id: localOrderId,
              restaurant_id: restaurantId,
              table_no: currentTableSnapshot,
              total: newOrderRecord.total,
              status: "PREPARING",
              payment_status: "PENDING",
              payment_method: "COUNTER",
              customer_name: newOrderRecord.customer_name,
              customer_phone: newOrderRecord.customer_phone || null,
              items_json: itemsPayload,
              note: fullNote,
            });
            if (!error) {
              await LocalSqliteStore.markOrderSynced(localOrderId);
              setActiveOrders((prev) =>
                prev.map((o) => (o.id === localOrderId ? { ...o, synced: 1 } : o))
              );
            } else {
              console.error("[POS] Supabase order insert error:", error);
              OfflineSyncEngine.triggerSync();
            }
          } catch (netErr) {
            console.warn("[POS] Fired KOT offline, queued in SQLite:", netErr);
            OfflineSyncEngine.triggerSync();
          }
        } else {
          OfflineSyncEngine.triggerSync();
        }
      })();
    } catch (err: any) {
      showToast("Failed to fire KOT: " + (err.message || "Network Error"));
      setIsSubmitting(false);
    } finally {
      manualKotLockRef.current = false;
    }
  };

  /* ─── 8. DINE-IN SETTLEMENT (1-CLICK FREE OR 2-STEP PAID → CLEAR) ─── */
  const broadcastTableSettlement = (
    restId: string | null,
    tableName: string,
    mode: "PAID_SEATED" | "FREE_TABLE",
    meta?: { payerName?: string; payerPhone?: string; tenderMethod?: string }
  ) => {
    if (!restId || !tableName || (typeof navigator !== "undefined" && !navigator.onLine)) return;
    try {
      const cleanTable = tableName.toLowerCase().trim().replace(/[^a-z0-9]/g, "");
      const normTable = normalizeTableIdentifier(tableName);
      const targets = Array.from(
        new Set([
          `table_session_${restId}_${cleanTable}`,
          `table_session_${restId}_${normTable}`,
          `table_session_${restId}_${encodeURIComponent(tableName)}`,
        ])
      );
      targets.forEach((chName) => {
        const ch = supabase.channel(chName);
        ch.subscribe((status: string) => {
          if (status === "SUBSCRIBED") {
            ch.send({
              type: "broadcast",
              event: "payment_confirmed",
              payload: {
                tableName,
                action: "payment_confirmed",
                payerPhone: meta?.payerPhone || "",
                payerName: meta?.payerName || "",
                tenderMethod: meta?.tenderMethod || "COUNTER",
                settledAt: Date.now(),
              },
            });
            if (mode === "FREE_TABLE") {
              ch.send({
                type: "broadcast",
                event: "table_cleared",
                payload: {
                  tableName,
                  action: "settled",
                  payerPhone: meta?.payerPhone || "",
                  payerName: meta?.payerName || "",
                  tenderMethod: meta?.tenderMethod || "COUNTER",
                  clearedAt: Date.now(),
                },
              });
              ch.send({
                type: "broadcast",
                event: "pin_changed",
                payload: { tableName, action: "table_cleared", timestamp: Date.now() },
              });
            }
            setTimeout(() => supabase.removeChannel(ch), 1500);
          }
        });
      });
    } catch (bErr) {
      console.warn("[POS] Broadcast settlement notice:", bErr);
    }
  };

  const handleVerifyPendingUpi = async (
    targetOrders: OrderRecord[],
    tableName: string
  ) => {
    const nonCancelled = targetOrders.filter((o) => o.status !== "CANCELLED");
    if (nonCancelled.length === 0) {
      showToast(`No pending orders found for ${tableName}`);
      return;
    }

    const restIdSnap = restaurantId;
    const shouldKeepSeated = keepTableSeatedAfterPay;
    const nextStatus = shouldKeepSeated ? ("SERVED" as const) : ("COMPLETED" as const);
    const payable = computeTablePayableSummary(nonCancelled, taxSettings, undefined, {
      promotionsConfig,
      menuItems,
      isDineIn: true,
    });
    const b2bInfo = nonCancelled.map(extractB2BFromOrder).find((b) => Boolean(b.gstin)) || { gstin: "", company: "" };
    const leadId = nonCancelled[0]?.id;
    const orderIds = nonCancelled.map((o) => o.id);
    const idSet = new Set(orderIds);
    const payerOrder =
      nonCancelled.find((o) => String(o.payment_status || "").toUpperCase() === "UPI_VERIFICATION_PENDING" && o.customer_phone) ||
      nonCancelled.find((o) => o.customer_phone) ||
      nonCancelled[0];

    const updatedOrders = nonCancelled.map((o) => {
      const cleaned = (o.note || "")
        .replace(/\[(UPI VERIFICATION REQUESTED|CASH REQUESTED|BILL REQUESTED)[^\]]*\]/gi, "")
        .trim();
      const nextNote = o.id === leadId && !cleaned.includes("[VerifiedUPI]")
        ? [cleaned, "[VerifiedUPI]"].filter(Boolean).join(" ").trim()
        : cleaned;
      return {
        ...o,
        status: shouldKeepSeated ? (o.status === "NEW" ? ("SERVED" as const) : o.status) : ("COMPLETED" as const),
        payment_status: "PAID" as const,
        payment_method: "UPI",
        note: nextNote,
      };
    });

    if (shouldKeepSeated) {
      setActiveOrders((prev) =>
        prev.map((o) => {
          const hit = updatedOrders.find((u) => u.id === o.id);
          return hit ? hit : o;
        })
      );
      showToast(`${tableName}: UPI ₹${payable.grandTotal} verified & kept Seated`);
    } else {
      setAcknowledgedOrderIds((prev) => {
        const next = new Set(prev);
        orderIds.forEach((id) => next.delete(id));
        return next;
      });
      setActiveOrders((prev) => prev.filter((o) => !idSet.has(o.id)));
      setPastOrdersHistory((prev) => {
        const existingIds = new Set(updatedOrders.map((u) => u.id));
        return [...updatedOrders, ...prev.filter((p) => !existingIds.has(p.id))].sort(
          (a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
        );
      });
      if (activeTableModal === tableName) {
        setActiveTableModal(null);
        setManualCart([]);
        setBatchNote("");
      }
      showToast(`${tableName}: UPI ₹${payable.grandTotal} verified & table settled!`);
    }

    if (autoPrintOnSettle) {
      const billItems = nonCancelled.flatMap((o) =>
        (Array.isArray(o.items_json) ? o.items_json : [])
          .filter((it: any) => !(it?.isVoided || it?.is_voided || it?.voided))
          .map((it: any) => {
            const obj = it?.item || it;
            return {
              name: obj?.name || "Item",
              quantity: Number(it?.quantity || 1),
              price: Number(it?.price ?? obj?.basePrice ?? obj?.base_price ?? 0),
              notes: it?.notes || "",
            };
          })
      );
      if (billItems.length > 0) {
        handlePrintGuestBill({
          tableName,
          items: billItems,
          paymentMode: "UPI",
          customDiscount: payable.discountAmount,
          customSubtotal: payable.subtotal,
          customCalc: payable.billCalc,
          b2bGstin: b2bInfo.gstin || undefined,
          b2bCompany: b2bInfo.company || undefined,
        });
      }
    }

    void (async () => {
      try {
        await Promise.all(
          updatedOrders.map((u) =>
            LocalSqliteStore.saveOrderLocally({
              id: u.id,
              restaurant_id: restIdSnap || "",
              table_no: u.table_no,
              customer_name: u.customer_name,
              customer_phone: u.customer_phone,
              total: u.total,
              items_json: u.items_json,
              status: u.status,
              payment_status: "PAID",
              payment_method: "UPI",
              note: u.note,
              created_at: u.created_at || new Date().toISOString(),
              synced: 0,
            }).catch(() => {})
          )
        );
        if (typeof navigator === "undefined" || navigator.onLine) {
          for (const u of updatedOrders) {
            const { error } = await supabase
              .from("orders")
              .update({
                status: shouldKeepSeated ? u.status : nextStatus,
                payment_status: "PAID",
                payment_method: "UPI",
                note: u.note,
              })
              .eq("id", u.id);
            if (!error) {
              await LocalSqliteStore.markOrderSynced(u.id);
            }
          }
          broadcastTableSettlement(
            restIdSnap,
            tableName,
            shouldKeepSeated ? "PAID_SEATED" : "FREE_TABLE",
            {
              payerName: payerOrder?.customer_name || "",
              payerPhone: payerOrder?.customer_phone || "",
              tenderMethod: "UPI",
            }
          );
          if (restIdSnap) {
            const settledItems = nonCancelled.flatMap((o) => (Array.isArray(o.items_json) ? o.items_json : []));
            void persistImmutableInvoice({
              supabase,
              restaurantId: restIdSnap,
              orderId: leadId || orderIds[0],
              tableNo: tableName,
              channel: "DINE_IN",
              customerName: payerOrder?.customer_name || "Dine-in Guest",
              customerPhone: payerOrder?.customer_phone || "",
              buyerGstin: b2bInfo.gstin || undefined,
              paymentMethod: "UPI",
              items: settledItems,
              discountAmount: payable.discountAmount,
              settings: taxSettings,
            });
          }
        } else {
          OfflineSyncEngine.triggerSync();
        }
      } catch (err) {
        console.warn("[POS] Verify UPI background sync error:", err);
        OfflineSyncEngine.triggerSync();
      }
    })();
  };

  const handleRejectPendingUpi = async (
    targetOrders: OrderRecord[],
    tableName: string
  ) => {
    const pendingList = targetOrders.filter((o) => o.status !== "CANCELLED");
    if (pendingList.length === 0) return;
    const restIdSnap = restaurantId;

    const resetList = pendingList.map((o) => {
      let nextNote = (o.note || "")
        .replace(/\[(UPI VERIFICATION REQUESTED|CASH REQUESTED|BILL REQUESTED)[^\]]*\]/gi, "")
        .trim();
      nextNote = upsertGuestUtrTag(nextNote, "");
      nextNote = upsertDiscountTag(nextNote, 0, 0);
      return {
        ...o,
        payment_status: "PENDING" as const,
        payment_method: "PAY_LATER",
        note: nextNote,
      };
    });

    setActiveOrders((prev) =>
      prev.map((o) => {
        const hit = resetList.find((r) => r.id === o.id);
        return hit ? hit : o;
      })
    );
    showToast(`Reset UPI request for ${tableName} — guest phone unlocked to retry`);

    void (async () => {
      try {
        await Promise.all(
          resetList.map((r) =>
            LocalSqliteStore.saveOrderLocally({
              ...r,
              restaurant_id: restIdSnap || "",
              synced: 0,
            }).catch(() => {})
          )
        );
        if (typeof navigator === "undefined" || navigator.onLine) {
          for (const r of resetList) {
            const { error } = await supabase
              .from("orders")
              .update({
                payment_status: "PENDING",
                payment_method: "PAY_LATER",
                note: r.note,
              })
              .eq("id", r.id);
            if (!error) {
              await LocalSqliteStore.markOrderSynced(r.id);
            }
          }
          if (restIdSnap && tableName) {
            const cleanTable = tableName.toLowerCase().trim().replace(/[^a-z0-9]/g, "");
            const normTable = normalizeTableIdentifier(tableName);
            const targets = Array.from(
              new Set([
                `table_session_${restIdSnap}_${cleanTable}`,
                `table_session_${restIdSnap}_${normTable}`,
                `table_session_${restIdSnap}_${encodeURIComponent(tableName)}`,
              ])
            );
            targets.forEach((chName) => {
              const ch = supabase.channel(chName);
              ch.subscribe((status: string) => {
                if (status === "SUBSCRIBED") {
                  ch.send({
                    type: "broadcast",
                    event: "payment_rejected",
                    payload: { tableName, reason: "UPI payment not received on counter yet" },
                  });
                  setTimeout(() => supabase.removeChannel(ch), 1500);
                }
              });
            });
          }
        } else {
          OfflineSyncEngine.triggerSync();
        }
      } catch (err) {
        console.warn("[POS] Reject UPI background sync error:", err);
      }
    })();
  };

  // STEP 1 (OR 1-CLICK SETTLE): Collect payment — immediately frees table by default, or keeps table Green Paid if keepTableSeatedAfterPay is checked
  const handlePaymentCollected = async () => {
    if (!activeTableModal || subtotal === 0) {
      showToast("No active bill to collect payment for");
      return;
    }
    if (manualCart.length > 0) {
      showToast("Fire the unfired round to kitchen before collecting payment");
      return;
    }
    if (activeSession?.rounds.some((r) => r.status === "NEW")) {
      showToast("Confirm or decline the pending round before collecting payment");
      return;
    }

    const dineInGstinCheck = validateGstin(manualB2bGstin);
    if (!dineInGstinCheck.isEmpty && !dineInGstinCheck.isFormatValid) {
      showToast(dineInGstinCheck.errorMessage);
      return;
    }

    const totalDue = grandTotal;
    const isNc = isComplimentaryNC || totalDue === 0;
    const payMethodSnap = isNc ? "NC" : dineInPaymentMethod;
    const shouldKeepSeated = keepTableSeatedAfterPay;
    const targetOrderStatus = shouldKeepSeated ? "SERVED" : "COMPLETED";

    let splitCashNum = 0;
    let splitUpiNum = 0;
    if (!isNc && payMethodSnap === "SPLIT") {
      splitCashNum = Math.round(Number(dineInSplitCash) || 0);
      splitUpiNum = Math.max(0, totalDue - splitCashNum);
      if (splitCashNum <= 0 || splitCashNum >= totalDue) {
        showToast(`Enter Cash split between ₹1 and ₹${totalDue - 1}`);
        return;
      }
    }

    const tenderNum = Number(dineInCashTender);
    const tenderSnap =
      !isNc && payMethodSnap === "CASH" && dineInCashTender && !isNaN(tenderNum) && tenderNum > 0
        ? tenderNum
        : undefined;
    const changeSnap =
      !isNc && payMethodSnap === "CASH" && dineInCashChangeDue !== null && dineInCashChangeDue > 0
        ? dineInCashChangeDue
        : undefined;

    const tableSnapshot = activeTableModal;
    const tableIdSnapshot = activeTableId;
    const pinSnapshot = currentTablePin;
    const restIdSnapshot = restaurantId;
    const custNameSnapshot = manualCustomerName.trim() || activeSession?.customerName || "Dine-in Guest";
    const custPhoneSnapshot = manualCustomerPhone.trim() || activeSession?.customerPhone || "";
    const b2bGstinSnapshot = dineInGstinCheck.isFormatValid
      ? dineInGstinCheck.normalized
      : (activeSession?.b2bGstin || "");
    const b2bCompanySnapshot = manualB2bCompany.trim() || activeSession?.b2bCompany || "";
    const b2bTagSnapshot = formatB2BNoteTag(b2bGstinSnapshot, b2bCompanySnapshot);
    const stagedCartSnapshot = [...manualCart];
    const discSnap = effectiveDiscount;
    const grandTotalSnap = totalDue;
    const nonCancelledOrders = (activeSession?.orders || []).filter((o) => o.status !== "CANCELLED");
    const orderIds = nonCancelledOrders.map((o) => o.id);
    const idSet = new Set(orderIds);
    const allItemsForArchive = (activeSession?.orders || []).flatMap((o: any) => o.items_json || []);

    const extraNoteTags: string[] = [];
    if (isNc) extraNoteTags.push("[COMPLIMENTARY_NC]");
    if (waiveServiceCharge) extraNoteTags.push("[SVC_WAIVED]");
    if (dineInAppliedPromo && discSnap > 0) extraNoteTags.push(formatPromoTag(dineInAppliedPromo, discSnap));
    if (!isNc && payMethodSnap === "SPLIT") extraNoteTags.push(`[Split: Cash ₹${splitCashNum} + UPI ₹${splitUpiNum}]`);
    if (tenderSnap && changeSnap !== undefined) extraNoteTags.push(`[Tender: ₹${tenderSnap}, Change: ₹${changeSnap}]`);
    const extraTagsStr = extraNoteTags.join(" ");

    let localManualOrder: OrderRecord | null = null;
    if (stagedCartSnapshot.length > 0) {
      const unsavedPayload = stagedCartSnapshot.map((c) => {
        const matchedDish = menuItems.find((m) => m.id === (c.dishId || c.id));
        const catMeta = matchedDish ? extractCatalogMeta(matchedDish as any).meta : {};
        return {
          item: {
            id: c.id,
            name: c.name,
            basePrice: c.price,
            category: c.category,
            isVeg: c.isVeg,
            hsnCode: catMeta.hsnCode || "996331",
            gstRate: catMeta.gstRate ?? null,
          },
          price: c.price,
          quantity: c.quantity,
          hsnCode: catMeta.hsnCode || "996331",
          gstRate: catMeta.gstRate ?? null,
          notes: c.notes || "",
          isReady: true,
        };
      });
      const manualDisc = discSnap > 0 && nonCancelledOrders.length === 0 ? discSnap : 0;
      const discTag = manualDisc > 0 ? ` [Discount: ₹${manualDisc.toFixed(0)}]` : "";
      const netManualTotal = computeSingleRoundTotal(unsavedPayload, effectiveDineInTaxSettings, {
        discountAmount: manualDisc,
        menuItems,
        isDineIn: true,
      });
      localManualOrder = {
        id: generateUUID(),
        restaurant_id: restIdSnapshot || "",
        table_no: tableSnapshot,
        customer_name: custNameSnapshot,
        customer_phone: custPhoneSnapshot || undefined,
        total: netManualTotal,
        items_json: unsavedPayload,
        status: targetOrderStatus,
        payment_status: "PAID",
        payment_method: payMethodSnap,
        created_at: new Date().toISOString(),
        note: upsertB2BInNote(
          `[POS Final Round - PAID] ${tableIdSnapshot ? `[tid:${tableIdSnapshot}] ` : ""}[PIN:${pinSnapshot}]${discTag}${extraTagsStr ? ` ${extraTagsStr}` : ""}`,
          b2bGstinSnapshot,
          b2bCompanySnapshot
        ),
      };
      allItemsForArchive.push(...unsavedPayload);
    }

    // 1. Snapshot bill payload BEFORE clearing manualCart so auto-print includes any final staged items
    const billSnapshotItems: Array<{ name: string; quantity: number; notes?: string; price?: number }> = [
      ...(activeSession?.allItems || []).map((it) => ({
        name: it.name,
        quantity: it.quantity,
        notes: it.notes,
        price: it.price,
      })),
      ...stagedCartSnapshot.map((it) => ({
        name: it.name,
        quantity: it.quantity,
        notes: it.notes,
        price: it.price,
      })),
    ];

    const leadId = nonCancelledOrders[0]?.id;
    const buildSettledLeadNote = (baseNote?: string) => {
      let next = upsertDiscountTag(baseNote, discSnap > 0 ? discSnap : 0);
      if (extraTagsStr) {
        extraNoteTags.forEach((tag) => {
          if (tag && !next.includes(tag)) {
            next = [next, tag].filter(Boolean).join(" ").trim();
          }
        });
      }
      return b2bGstinSnapshot ? upsertB2BInNote(next, b2bGstinSnapshot, b2bCompanySnapshot) : next;
    };

    // 2. INSTANT 0ms OPTIMISTIC STATE UPDATE
    if (shouldKeepSeated) {
      setActiveOrders((prev) => {
        const updated = prev.map((o) =>
          idSet.has(o.id)
            ? {
                ...o,
                status: o.status === "NEW" ? ("SERVED" as const) : o.status,
                payment_status: "PAID" as const,
                payment_method: payMethodSnap,
                ...(o.id === leadId
                  ? {
                      customer_name: custNameSnapshot,
                      customer_phone: custPhoneSnapshot || o.customer_phone,
                      note: buildSettledLeadNote(o.note),
                    }
                  : {}),
              }
            : o
        );
        if (localManualOrder && !updated.some((o) => o.id === localManualOrder!.id)) {
          updated.push(localManualOrder);
        }
        return updated;
      });
      if (stagedCartSnapshot.length > 0) {
        setManualCart([]);
      }
      showToast(`${tableSnapshot}: ${payMethodSnap} ₹${grandTotalSnap} collected. Table kept Paid (Guest Seated).`);
    } else {
      if (orderIds.length > 0) {
        setAcknowledgedOrderIds((prev) => {
          const next = new Set(prev);
          orderIds.forEach((id) => next.delete(id));
          if (typeof window !== "undefined") {
            try {
              localStorage.setItem("tabletapy_pos_ack_orders", JSON.stringify(Array.from(next)));
            } catch {}
          }
          return next;
        });
      }
      setActiveOrders((prev) => prev.filter((o) => !idSet.has(o.id)));
      const archiveRows = [
        ...nonCancelledOrders.map((o) => ({
          ...o,
          status: "COMPLETED" as const,
          payment_status: "PAID" as const,
          payment_method: payMethodSnap,
          ...(o.id === leadId
            ? {
                customer_name: custNameSnapshot,
                customer_phone: custPhoneSnapshot || o.customer_phone,
                note: buildSettledLeadNote(o.note),
              }
            : {}),
        })),
        ...(localManualOrder ? [localManualOrder] : []),
      ].sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());

      if (archiveRows.length > 0) {
        const archiveIdSet = new Set(archiveRows.map((r) => r.id));
        setPastOrdersHistory((prev) =>
          [...archiveRows, ...prev.filter((p) => !archiveIdSet.has(p.id))].sort(
            (a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
          )
        );
      }
      setActiveTableModal(null);
      setManualCart([]);
      setBatchNote("");
      showToast(`${tableSnapshot}: ${payMethodSnap} ₹${grandTotalSnap} collected & table is now Free!`);
    }

    const printerPaymentLabel = isNc
      ? "COMPLIMENTARY (NC)"
      : payMethodSnap === "SPLIT"
        ? `SPLIT (Cash Rs ${splitCashNum} + UPI Rs ${splitUpiNum})`
        : payMethodSnap;

    if (autoPrintOnSettle) {
      handlePrintGuestBill({
        tableName: tableSnapshot,
        items: billSnapshotItems,
        paymentMode: printerPaymentLabel,
        amountReceived: tenderSnap,
        changeDue: changeSnap,
      });
    }
    setIsSubmitting(false);

    // 3. Background SQLite + Cloud Sync + Realtime QR Notification (Non-blocking)
    void (async () => {
      try {
        const sqlitePromises: Promise<any>[] = [];

        if (localManualOrder) {
          sqlitePromises.push(
            LocalSqliteStore.saveOrderLocally({
              ...localManualOrder,
              customer_phone: localManualOrder.customer_phone || "",
              synced: 0,
            }).catch((e) => console.warn("Local SQLite write error:", e))
          );
        }

        nonCancelledOrders.forEach((ord) => {
          sqlitePromises.push(
            LocalSqliteStore.saveOrderLocally({
              id: ord.id,
              restaurant_id: restIdSnapshot || "",
              table_no: ord.table_no,
              customer_name: ord.customer_name,
              customer_phone: ord.customer_phone,
              total: ord.total,
              items_json: ord.items_json,
              status: shouldKeepSeated ? (ord.status === "NEW" ? "SERVED" : ord.status || "SERVED") : "COMPLETED",
              payment_status: "PAID",
              payment_method: payMethodSnap,
              note: ord.id === leadId ? buildSettledLeadNote(ord.note) : ord.note,
              created_at: ord.created_at || new Date().toISOString(),
              synced: 0,
            }).catch(() => {})
          );
        });

        sqlitePromises.push(
          LocalSqliteStore.saveInvoice({
            id: "inv_" + Date.now(),
            restaurant_id: restIdSnapshot || "",
            order_number: String(tableSnapshot),
            table_name: String(tableSnapshot),
            order_type: "DINE_IN",
            customer_name: custNameSnapshot,
            customer_phone: custPhoneSnapshot,
            total_amount: grandTotalSnap || 0,
            payment_mode: payMethodSnap,
            payment_status: "PAID",
            items_json: allItemsForArchive,
            created_at: new Date().toISOString(),
            synced: 0,
          }).catch((e) => console.warn("Local SQLite invoice error:", e))
        );

        await Promise.all(sqlitePromises);

        if (typeof navigator === "undefined" || navigator.onLine) {
          if (localManualOrder) {
            const { error: insErr } = await supabase.from("orders").insert({
              id: localManualOrder.id,
              restaurant_id: restIdSnapshot,
              table_no: localManualOrder.table_no,
              total: localManualOrder.total,
              status: targetOrderStatus,
              payment_status: "PAID",
              payment_method: payMethodSnap,
              customer_name: localManualOrder.customer_name,
              customer_phone: localManualOrder.customer_phone || null,
              items_json: localManualOrder.items_json,
              note: localManualOrder.note,
            });
            if (!insErr) await LocalSqliteStore.markOrderSynced(localManualOrder.id);
          }

          if (orderIds.length > 0) {
            let updErr: any = null;
            if (shouldKeepSeated) {
              // Promote any NEW orders to SERVED while leaving PREPARING/SERVED intact so floor stays Green Paid
              const newIds = nonCancelledOrders.filter((o) => o.status === "NEW").map((o) => o.id);
              const existingIds = nonCancelledOrders.filter((o) => o.status !== "NEW").map((o) => o.id);
              if (newIds.length > 0) {
                const res1 = await supabase
                  .from("orders")
                  .update({ status: "SERVED", payment_status: "PAID", payment_method: payMethodSnap })
                  .in("id", newIds);
                if (res1.error) updErr = res1.error;
              }
              if (existingIds.length > 0) {
                const res2 = await supabase
                  .from("orders")
                  .update({ payment_status: "PAID", payment_method: payMethodSnap })
                  .in("id", existingIds);
                if (res2.error) updErr = res2.error;
              }
            } else {
              const res = await supabase
                .from("orders")
                .update({ status: "COMPLETED", payment_status: "PAID", payment_method: payMethodSnap })
                .in("id", orderIds);
              updErr = res.error;
            }

            // Persist Dine-In discount / split / comp / B2B GSTIN metadata & allocate settled totals cleanly across rounds
            const settledTargetTotal = localManualOrder
              ? Math.max(0, grandTotalSnap - Number(localManualOrder.total || 0))
              : grandTotalSnap;
            const allocatedTotals = allocateGrandTotalAcrossOrders(nonCancelledOrders, settledTargetTotal);
            const allocatedMap = new Map(allocatedTotals.map((a) => [a.id, a.nextTotal]));
            const leadOrd = nonCancelledOrders[0];
            if (!updErr && leadOrd?.id) {
              const leadAllocatedTotal = allocatedMap.get(leadOrd.id) ?? Number(leadOrd.total || 0);
              const needsLeadUpdate =
                discSnap > 0 ||
                Boolean(extraTagsStr) ||
                Boolean(b2bTagSnapshot) ||
                Boolean(manualCustomerName.trim()) ||
                Boolean(manualCustomerPhone.trim()) ||
                Math.abs(leadAllocatedTotal - Number(leadOrd.total || 0)) >= 1;
              if (needsLeadUpdate) {
                const nextLeadNote = buildSettledLeadNote(leadOrd.note);
                await supabase
                  .from("orders")
                  .update({
                    note: nextLeadNote,
                    total: leadAllocatedTotal,
                    customer_name: custNameSnapshot,
                    customer_phone: custPhoneSnapshot || leadOrd.customer_phone || null,
                  })
                  .eq("id", leadOrd.id);
              }
              const siblingUpdates = nonCancelledOrders
                .slice(1)
                .filter((o) => {
                  const nextAmt = allocatedMap.get(o.id);
                  return nextAmt !== undefined && Math.abs(nextAmt - Number(o.total || 0)) >= 1;
                })
                .map((o) =>
                  supabase.from("orders").update({ total: allocatedMap.get(o.id)! }).eq("id", o.id)
                );
              if (siblingUpdates.length > 0) {
                await Promise.all(siblingUpdates);
              }
            }

            if (!updErr) {
              await Promise.all(orderIds.map((oId) => LocalSqliteStore.markOrderSynced(oId)));
            }
          }

          broadcastTableSettlement(
            restIdSnapshot,
            tableSnapshot,
            shouldKeepSeated ? "PAID_SEATED" : "FREE_TABLE",
            { payerName: custNameSnapshot, payerPhone: custPhoneSnapshot, tenderMethod: payMethodSnap }
          );

          if (restIdSnapshot) {
            void persistImmutableInvoice({
              supabase,
              restaurantId: restIdSnapshot,
              orderId: nonCancelledOrders[0]?.id || localManualOrder?.id || generateUUID(),
              tableNo: tableSnapshot,
              channel: "DINE_IN",
              customerName: custNameSnapshot,
              customerPhone: custPhoneSnapshot,
              buyerGstin: b2bGstinSnapshot || undefined,
              paymentMethod: payMethodSnap,
              items: billSnapshotItems,
              discountAmount: discSnap,
              settings: effectiveDineInTaxSettings,
            });
          }

          if (discSnap > 0 && restIdSnapshot) {
            void logOrderAuditEvent(supabase, {
              restaurantId: restIdSnapshot,
              orderId: nonCancelledOrders[0]?.id || localManualOrder?.id || null,
              tableNo: tableSnapshot,
              eventType: "DISCOUNT_APPLIED",
              itemName: isNc ? "Complimentary / No Charge (NC)" : "Dine-In Bill Discount",
              quantity: 1,
              amount: discSnap,
              actorName: "POS Counter",
              actorRole: "CASHIER",
              reason: isNc ? "Marked Complimentary (100% NC) during settlement" : "Applied during Dine-In settlement",
              metadata: { source: "POS_TERMINAL", isComplimentaryNC: isNc },
            });
          }
        }
      } catch (err) {
        console.warn("[POS] Payment collected background sync error:", err);
      } finally {
        if (restIdSnapshot) {
          scheduleFetchOrders(restIdSnapshot, true);
        }
        OfflineSyncEngine.triggerSync();
      }
    })();
  };

  // STEP 2: CLEAR & FREE TABLE (Used when guests paid earlier / via QR while seated and now walk out)
  const handleSettleAndFreeTable = async () => {
    if (!activeTableModal) return;

    const settledTableName = activeTableModal;
    const nonCancelledOrders = (activeSession?.orders || []).filter((o) => o.status !== "CANCELLED");
    const orderIds = nonCancelledOrders.map((o) => o.id);
    const idSet = new Set(orderIds);
    const payerName = activeSession?.customerName || manualCustomerName.trim() || "Dine-in Guest";
    const payerPhone = activeSession?.customerPhone || manualCustomerPhone.trim() || "";
    const tenderMethod = nonCancelledOrders[0]?.payment_method || dineInPaymentMethod || "COUNTER";

    if (orderIds.length > 0) {
      setAcknowledgedOrderIds((prev) => {
        const next = new Set(prev);
        orderIds.forEach((id) => next.delete(id));
        if (typeof window !== "undefined") {
          try {
            localStorage.setItem("tabletapy_pos_ack_orders", JSON.stringify(Array.from(next)));
          } catch {}
        }
        return next;
      });
    }

    setActiveOrders((prev) => prev.filter((o) => !idSet.has(o.id)));
    if (nonCancelledOrders.length > 0) {
      const settledRecords = nonCancelledOrders
        .map((o) => ({
          ...o,
          status: "COMPLETED",
          payment_status: "PAID",
          payment_method: o.payment_method || "COUNTER",
        }))
        .sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
      setPastOrdersHistory((prev) =>
        [...settledRecords, ...prev.filter((p) => !idSet.has(p.id))].sort(
          (a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
        )
      );
    }
    showToast(`${settledTableName} cleared & is now Free. PIN cycled for next party.`);
    setActiveTableModal(null);
    setManualCart([]);
    setBatchNote("");
    setIsSubmitting(false);

    if (orderIds.length > 0) {
      void (async () => {
        try {
          await Promise.all(
            nonCancelledOrders.map((ord) =>
              LocalSqliteStore.saveOrderLocally({
                id: ord.id,
                restaurant_id: restaurantId || '',
                table_no: ord.table_no,
                customer_name: ord.customer_name,
                customer_phone: ord.customer_phone,
                total: ord.total,
                items_json: ord.items_json,
                status: "COMPLETED",
                payment_status: "PAID",
                payment_method: ord.payment_method || "COUNTER",
                created_at: ord.created_at || new Date().toISOString(),
                synced: 0,
              }).catch(() => {})
            )
          );

          if (typeof navigator === 'undefined' || navigator.onLine) {
            const { error } = await supabase
              .from("orders")
              .update({
                status: "COMPLETED",
                payment_status: "PAID",
              })
              .in("id", orderIds);
            if (!error) {
              await Promise.all(orderIds.map((oId) => LocalSqliteStore.markOrderSynced(oId)));
            }
            broadcastTableSettlement(restaurantId, settledTableName, "FREE_TABLE", {
              payerName,
              payerPhone,
              tenderMethod,
            });
          }
        } catch (netErr) {
          console.warn("[POS] Settle table background sync deferred:", netErr);
        } finally {
          if (restaurantId) {
            scheduleFetchOrders(restaurantId, true);
          }
          OfflineSyncEngine.triggerSync();
        }
      })();
    }
  };

  const triggerPosKotPrintForOrder = (
    targetOrd: OrderRecord,
    options?: { allowBrowserFallback?: boolean; roundNumber?: number }
  ) => {
    if (!targetOrd?.id || printedKotOrderIdsRef.current.has(targetOrd.id)) return;

    const { restaurantName: rName, restaurantAddress: rAddr, kitchenRoutingMode: kMode, menuItems: mItems } =
      kotPrintContextRef.current;
    if (kMode === "KDS_ONLY") return;

    const isDirectConfirm = Boolean(options?.allowBrowserFallback);
    const autoKot =
      typeof window !== "undefined" ? localStorage.getItem("tabletapy_auto_kot_print") !== "false" : true;
    const hasHwPrinter = hasConfiguredKotPrinter();

    // Background remote approvals only print automatically when auto-KOT + hardware printer are configured
    if (!isDirectConfirm && (!autoKot || !hasHwPrinter)) return;
    // Direct Confirm click skips KOT print only if operator explicitly turned off auto-KOT AND has no printer configured?
    // Wait: user requested clicking Confirm prints KOT at the same time, then switches Confirm -> KOT button.
    const kotItems = (targetOrd.items_json || []).map((it: any) => {
      const itemName = it.item?.name || it.name || "Item";
      const itemCat =
        it.item?.category || it.category || mItems.find((m) => m.name === itemName)?.category || "General";
      return {
        name: itemName,
        quantity: it.quantity || 1,
        notes: it.notes || it.note || it.item?.notes || it.item?.note,
        category: itemCat,
      };
    });
    if (kotItems.length === 0) return;

    printedKotOrderIdsRef.current.add(targetOrd.id);
    const timeStr = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const kotNumber = options?.roundNumber ?? targetOrd.id.slice(0, 6).toUpperCase();

    if (isDirectConfirm) {
      setPrintChit({
        type: "KOT",
        mode: "DINE_IN",
        tableOrToken: targetOrd.table_no,
        kotNumber: typeof options?.roundNumber === "number" ? options.roundNumber : undefined,
        customerName: targetOrd.customer_name || undefined,
        customerPhone: targetOrd.customer_phone || undefined,
        items: kotItems,
        time: timeStr,
      });
    }

    void printThermalChit(
      {
        restaurantName: rName,
        restaurantAddress: rAddr,
        type: "KOT",
        tableName: targetOrd.table_no,
        orderType: "DINE_IN",
        orderNumber: kotNumber,
        customerName: targetOrd.customer_name || undefined,
        timestamp: timeStr,
        items: kotItems,
      },
      isDirectConfirm
        ? {
            fallbackCallback: () => {
              setTimeout(() => {
                if (typeof window !== "undefined") window.print();
              }, 100);
            },
          }
        : undefined
    );
  };

  const handleApproveOrder = async (orderId: string, roundNumber?: number) => {
    if (approvingOrderIdsRef.current.has(orderId)) return;
    const targetOrd = activeOrders.find((o) => o.id === orderId);
    if (!targetOrd || targetOrd.status !== "NEW") return;

    approvingOrderIdsRef.current.add(orderId);
    try {
      let claimedByThisTerminal = true;

      const cleanedBaseNote = (targetOrd.note || "").replace(/\[QR_PENDING_APPROVAL\]/gi, "").trim();
      const approvedNote =
        kitchenRoutingMode === "KOT_ONLY" && !cleanedBaseNote.includes("[KDS_SKIP]")
          ? `${cleanedBaseNote} [KDS_SKIP]`.trim()
          : cleanedBaseNote;

      if (typeof navigator === "undefined" || navigator.onLine) {
        // Atomic conditional claim: only 1 terminal wins NEW -> PREPARING and prints the KOT
        const { data: claimed, error } = await supabase
          .from("orders")
          .update({
            status: "PREPARING",
            ...(approvedNote !== (targetOrd.note || "") ? { note: approvedNote } : {}),
          })
          .eq("id", orderId)
          .eq("status", "NEW")
          .select("id");

        if (!error) {
          claimedByThisTerminal = Boolean(claimed && claimed.length > 0);
        }
      }

      setActiveOrders((prev) =>
        prev.map((o) =>
          o.id === orderId ? { ...o, status: "PREPARING", note: approvedNote } : o
        )
      );

      if (!claimedByThisTerminal) {
        printedKotOrderIdsRef.current.add(orderId);
        showToast("Order already fired to kitchen by another terminal.");
        if (restaurantId) {
          await LocalSqliteStore.saveOrderLocally({
            id: targetOrd.id,
            restaurant_id: restaurantId,
            table_no: targetOrd.table_no,
            customer_name: targetOrd.customer_name,
            customer_phone: targetOrd.customer_phone,
            total: targetOrd.total,
            items_json: targetOrd.items_json,
            status: "PREPARING",
            payment_status: targetOrd.payment_status,
            payment_method: targetOrd.payment_method,
            created_at: targetOrd.created_at || new Date().toISOString(),
            synced: 1,
          }).catch(() => {});
        }
        return;
      }

      showToast(
        kitchenRoutingMode === "KDS_ONLY"
          ? "Order confirmed & sent to KDS!"
          : "Order confirmed & KOT printed!"
      );
      triggerPosKotPrintForOrder(targetOrd, { allowBrowserFallback: true, roundNumber });

      // Background SQLite sync
      if (restaurantId) {
        void LocalSqliteStore.saveOrderLocally({
          id: targetOrd.id,
          restaurant_id: restaurantId,
          table_no: targetOrd.table_no,
          customer_name: targetOrd.customer_name,
          customer_phone: targetOrd.customer_phone,
          total: targetOrd.total,
          items_json: targetOrd.items_json,
          status: "PREPARING",
          payment_status: targetOrd.payment_status,
          payment_method: targetOrd.payment_method,
          created_at: targetOrd.created_at || new Date().toISOString(),
          synced: typeof navigator === "undefined" || navigator.onLine ? 1 : 0,
        }).catch(() => {});
      }
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        OfflineSyncEngine.triggerSync();
      }
    } catch (netErr) {
      console.warn("[POS] Approve order offline:", netErr);
      OfflineSyncEngine.triggerSync();
    } finally {
      approvingOrderIdsRef.current.delete(orderId);
    }
  };

  const handleRejectOrder = async (orderId: string, reasonInput?: string) => {
    const targetOrd = activeOrders.find((o) => o.id === orderId) || rejectOrderModal;
    const cleanReason = (reasonInput || rejectOrderReason || "Declined by floor staff").trim();
    setRejectOrderModal(null);

    // 1. Instant 0ms optimistic removal from active floor
    setActiveOrders((prev) => prev.filter((o) => o.id !== orderId));
    showToast(`Order declined (${cleanReason}).`);

    const totalPortions = (targetOrd?.items_json || []).reduce(
      (s, it) => s + Math.max(1, Number(it.quantity || 1)),
      0
    );
    const cleanedBaseNote = (targetOrd?.note || "").replace(/\[QR_PENDING_APPROVAL\]/gi, "").trim();
    const nextNote = [cleanedBaseNote, `[REJECT_REASON: ${cleanReason}]`].filter(Boolean).join(" ").trim();

    if (targetOrd && restaurantId) {
      void logOrderAuditEvent(supabase, {
        restaurantId,
        orderId,
        tableNo: targetOrd.table_no,
        eventType: "ORDER_CANCELLED",
        itemName: `Pending QR Order (${totalPortions} items)`,
        quantity: totalPortions,
        amount: Number(targetOrd.total || 0),
        actorName: "POS Cashier",
        actorRole: "POS",
        reason: cleanReason,
        metadata: {
          source: "POS_APPROVAL_QUEUE",
          orderStatus: targetOrd.status,
          items: (targetOrd.items_json || []).map((it) => ({
            name: it.item?.name || it.name || "Dish",
            qty: it.quantity || 1,
            price: Number(it.price ?? it.item?.basePrice ?? 0),
          })),
        },
      });
    }

    // 2. Background SQLite + Supabase update
    void (async () => {
      try {
        if (targetOrd && restaurantId) {
          await LocalSqliteStore.saveOrderLocally({
            id: targetOrd.id,
            restaurant_id: restaurantId,
            table_no: targetOrd.table_no,
            customer_name: targetOrd.customer_name,
            customer_phone: targetOrd.customer_phone,
            total: targetOrd.total,
            items_json: targetOrd.items_json,
            status: "CANCELLED",
            payment_status: targetOrd.payment_status,
            payment_method: targetOrd.payment_method,
            created_at: targetOrd.created_at || new Date().toISOString(),
            synced: 0,
          }).catch(() => {});
        }

        if (typeof navigator === "undefined" || navigator.onLine) {
          const { error } = await supabase
            .from("orders")
            .update({ status: "CANCELLED", note: nextNote })
            .eq("id", orderId);
          if (!error) {
            await LocalSqliteStore.markOrderSynced(orderId);
          }
        }
      } catch (netErr) {
        console.warn("[POS] Reject order offline:", netErr);
      } finally {
        OfflineSyncEngine.triggerSync();
      }
    })();
  };

  /* ─── 9. Print Guest Bill & Reprint KOT ──────────────────────────── */
  const buildThermalTaxFields = (
    calc: BillTaxCalculation,
    b2b?: { gstin?: string; company?: string }
  ) => ({
    sacCode: "996331",
    title: calc.isComposition ? "BILL OF SUPPLY" : undefined,
    taxableValue: calc.taxableAmount,
    cgstRate: calc.effectiveCgstRate,
    sgstRate: calc.effectiveSgstRate,
    cgst: calc.cgstAmount,
    sgst: calc.sgstAmount,
    totalGst: calc.totalGst,
    roundOff: calc.roundOff,
    isInclusive: calc.isInclusive,
    isComposition: calc.isComposition,
    b2bGstin: b2b?.gstin || undefined,
    b2bCompany: b2b?.company || undefined,
  });

  const handlePrintGuestBill = (override?: {
    tableName?: string;
    items?: Array<{ name: string; quantity: number; notes?: string; price?: number }>;
    paymentMode?: string;
    amountReceived?: number;
    changeDue?: number;
    customSubtotal?: number;
    customDiscount?: number;
    customCalc?: BillTaxCalculation;
    b2bGstin?: string;
    b2bCompany?: string;
  }) => {
    const targetTableName = override?.tableName || activeTableModal;
    if (!targetTableName) return;

    const allBillItems: Array<{ name: string; quantity: number; notes?: string; price?: number }> =
      override?.items ? [...override.items] : [];

    if (!override?.items) {
      activeSession?.allItems.forEach((it) => {
        allBillItems.push({
          name: it.name,
          quantity: it.quantity,
          notes: it.notes,
          price: it.price,
        });
      });

      manualCart.forEach((it) => {
        allBillItems.push({
          name: it.name,
          quantity: it.quantity,
          notes: it.notes,
          price: it.price,
        });
      });
    }

    const useCalc = override?.customCalc || dineInBillCalc;
    const useSubtotal = override?.customSubtotal ?? subtotal;
    const useDiscount = override?.customDiscount ?? effectiveDiscount;
    const resolvedGstinCheck = validateGstin(override?.b2bGstin || manualB2bGstin || activeSession?.b2bGstin);
    const resolvedB2bGstin = resolvedGstinCheck.isFormatValid ? resolvedGstinCheck.normalized : "";
    const resolvedB2bCompany = (override?.b2bCompany || manualB2bCompany.trim() || activeSession?.b2bCompany || "").trim();

    const billChitData = {
      type: "BILL" as const,
      mode: "DINE_IN" as const,
      tableOrToken: targetTableName,
      customerName: manualCustomerName || activeSession?.customerName,
      customerPhone: manualCustomerPhone || activeSession?.customerPhone,
      b2bGstin: resolvedB2bGstin || undefined,
      b2bCompany: resolvedB2bCompany || undefined,
      items: allBillItems,
      subtotal: useSubtotal,
      discount: useDiscount > 0 ? useDiscount : undefined,
      serviceCharge: useCalc.serviceChargeAmount > 0 ? useCalc.serviceChargeAmount : undefined,
      serviceChargeRate: taxSettings.serviceChargeRate,
      cgst: useCalc.cgstAmount,
      sgst: useCalc.sgstAmount,
      cgstRate: useCalc.effectiveCgstRate,
      sgstRate: useCalc.effectiveSgstRate,
      tax: useCalc.totalGst,
      roundOff: useCalc.roundOff,
      grandTotal: useCalc.grandTotal,
      isInclusive: useCalc.isInclusive,
      isComposition: useCalc.isComposition,
      time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    };
    setPrintChit(billChitData);

    const resolvedPaymentMode = override?.paymentMode || (activeSession?.isPaid ? dineInPaymentMethod : "PRE-BILL");

    if (!override?.items && restaurantId) {
      const printKey = `${targetTableName}_${activeSession?.orders?.[0]?.id || "cur"}`;
      const prevCount = printedBillCountsRef.current[printKey] || 0;
      printedBillCountsRef.current[printKey] = prevCount + 1;
      if (prevCount >= 1) {
        void logOrderAuditEvent(supabase, {
          restaurantId,
          orderId: activeSession?.orders?.[0]?.id || null,
          tableNo: targetTableName,
          eventType: "BILL_REPRINTED",
          itemName: "Dine-In Bill Reprint",
          quantity: 1,
          amount: useCalc.grandTotal,
          actorName: "POS Counter",
          actorRole: "CASHIER",
          reason: `Print #${prevCount + 1} for ${targetTableName}`,
          metadata: { source: "POS_TERMINAL", printNumber: prevCount + 1 },
        });
      }
    }

    const dineInInvoiceRef = activeSession?.orders?.[0]?.id
      ? activeSession.orders[0].id.slice(0, 8).toUpperCase()
      : undefined;

    printThermalChit({
      restaurantName,
      restaurantAddress,
      gstin: taxSettings.gstin,
      fssai: taxSettings.fssai,
      type: 'BILL',
      orderNumber: dineInInvoiceRef,
      tableName: targetTableName,
      orderType: 'DINE_IN',
      customerName: billChitData.customerName,
      timestamp: billChitData.time,
      items: allBillItems.map(it => ({ name: it.name, quantity: it.quantity, price: it.price, total: (it.price || 0) * (it.quantity || 1) })),
      subtotal: useSubtotal,
      discount: useDiscount > 0 ? useDiscount : undefined,
      serviceCharge: useCalc.serviceChargeAmount > 0 ? useCalc.serviceChargeAmount : undefined,
      ...buildThermalTaxFields(useCalc, { gstin: resolvedB2bGstin, company: resolvedB2bCompany }),
      grandTotal: useCalc.grandTotal,
      paymentMode: resolvedPaymentMode,
      amountReceived: override?.amountReceived,
      changeDue: override?.changeDue,
      footerMessage: taxSettings.receiptFooter || "Thank you! Visit again.",
    }, {
      fallbackCallback: () => {
        setTimeout(() => { if (typeof window !== 'undefined') window.print(); }, 100);
      }
    });
  };

  const handleReprintKOT = (round: TableRound) => {
    const reprintKotData = {
      type: "KOT" as const,
      mode: "DINE_IN" as const,
      tableOrToken: activeTableModal || "Table",
      kotNumber: round.roundNumber,
      customerName: activeSession?.customerName,
      customerPhone: activeSession?.customerPhone,
      items: round.items.map((it) => {
        const cat = (it as any).category || (it as any).rawItem?.category || menuItems.find(m => m.name === it.name)?.category || 'General';
        return {
          name: it.name,
          quantity: it.quantity,
          notes: it.notes,
          category: cat,
        };
      }),
      time: new Date(round.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    };
    setPrintChit(reprintKotData);

    printThermalChit({
      restaurantName,
      restaurantAddress,
      type: 'KOT',
      tableName: activeTableModal || "Table",
      orderType: 'DINE_IN',
      orderNumber: round.roundNumber,
      timestamp: reprintKotData.time,
      items: reprintKotData.items.map(it => ({ 
        name: it.name, 
        quantity: it.quantity, 
        notes: it.notes,
        category: (it as any).category || 'General',
      })),
    }, {
      fallbackCallback: () => {
        setTimeout(() => { if (typeof window !== 'undefined') window.print(); }, 100);
      }
    });
  };

  const handleVoidFiredRound = async () => {
    if (!voidRoundModal || !activeTableModal) return;
    const round = voidRoundModal;
    const targetOrd = activeOrders.find((o) => o.id === round.orderId);
    const reason = voidRoundReason.trim() || "Voided at POS";
    const totalPortions = round.items.reduce((s, it) => s + Math.max(1, it.quantity || 1), 0);
    const roundTotal = round.items.reduce((s, it) => s + Number(it.price || 0) * (it.quantity || 1), 0);
    const nextNote = [targetOrd?.note, `[VOID_ROUND:${totalPortions}items|₹${roundTotal}|POS|${reason}]`]
      .filter(Boolean)
      .join(" ")
      .trim();

    setVoidRoundModal(null);
    setActiveOrders((prev) => prev.filter((o) => o.id !== round.orderId));
    showToast(`Round #${round.roundNumber} voided & logged`);

    if (restaurantId) {
      void logOrderAuditEvent(supabase, {
        restaurantId,
        orderId: round.orderId,
        tableNo: activeTableModal,
        eventType: "ORDER_CANCELLED",
        itemName: `Whole Round #${round.roundNumber} (${totalPortions} dishes)`,
        quantity: totalPortions,
        amount: roundTotal,
        actorName: "POS Counter",
        actorRole: "CASHIER",
        reason,
        metadata: {
          source: "POS_TERMINAL",
          items: round.items.map((it) => ({ name: it.name, qty: it.quantity, price: it.price })),
        },
      });
    }

    try {
      if (targetOrd && restaurantId) {
        await LocalSqliteStore.saveOrderLocally({
          ...targetOrd,
          restaurant_id: restaurantId,
          status: "CANCELLED",
          synced: 0,
        }).catch(() => {});
      }
      if (typeof navigator === "undefined" || navigator.onLine) {
        const { error } = await supabase
          .from("orders")
          .update({ status: "CANCELLED", note: nextNote })
          .eq("id", round.orderId);
        if (!error) await LocalSqliteStore.markOrderSynced(round.orderId);
      }
    } catch {
      OfflineSyncEngine.triggerSync();
    }
  };

  /* ─── 10. Table Transfer (Full Table or Specific Items) ─────────── */
  const handleExecuteTransfer = async () => {
    if (!activeTableModal || !transferTargetTable) return;
    const targetTable = transferTargetTable;
    const activeOrdersForTable = activeSession?.orders || [];
    if (activeOrdersForTable.length === 0) {
      showToast("No active orders on this table to transfer");
      return;
    }

    setIsSubmitting(true);
    try {
      if (transferMode === "ALL") {
        const orderIds = activeOrdersForTable.map((o) => o.id);
        const { error } = await supabase
          .from("orders")
          .update({ table_no: targetTable })
          .in("id", orderIds);
        if (error) throw error;

        showToast(`Transferred active orders to ${targetTable}`);
        setIsTransferModalOpen(false);
        setTransferTargetTable("");
        setActiveTableModal(targetTable);
      } else {
        // Move only checked items into a new order on targetTable, and remove them from source orders
        const movedPayloads: any[] = [];
        for (const ord of activeOrdersForTable) {
          const selSet = transferSelectedItems[ord.id];
          if (!selSet || selSet.size === 0) continue;
          const origItems = Array.isArray(ord.items_json) ? [...ord.items_json] : [];
          const keepItems: any[] = [];
          origItems.forEach((entry: any, idx: number) => {
            if (selSet.has(idx)) {
              movedPayloads.push(entry);
            } else {
              keepItems.push(entry);
            }
          });

          if (keepItems.length === 0) {
            await supabase.from("orders").update({ status: "CANCELLED", note: `${ord.note || ""} [SPLIT_OUT:${targetTable}]`.trim() }).eq("id", ord.id);
          } else {
            const remTotal = keepItems.reduce(
              (s: number, it: any) => s + Number(it.price ?? it.item?.basePrice ?? 0) * Number(it.quantity || 1),
              0
            );
            await supabase.from("orders").update({ items_json: keepItems, total: remTotal }).eq("id", ord.id);
          }
        }

        if (movedPayloads.length === 0) {
          showToast("Select at least one item to move");
          setIsSubmitting(false);
          return;
        }

        const movedTotal = movedPayloads.reduce(
          (s: number, it: any) => s + Number(it.price ?? it.item?.basePrice ?? 0) * Number(it.quantity || 1),
          0
        );
        const targetIdObj = locations.find((l) => l.name === targetTable)?.id;
        await supabase.from("orders").insert({
          id: generateUUID(),
          restaurant_id: restaurantId,
          table_no: targetTable,
          total: movedTotal,
          status: "PREPARING",
          payment_status: "PENDING",
          payment_method: "COUNTER",
          customer_name: activeSession?.customerName || "Dine-in Guest",
          customer_phone: activeSession?.customerPhone || null,
          items_json: movedPayloads,
          note: `[Moved from ${activeTableModal}]${targetIdObj ? ` [tid:${targetIdObj}]` : ""}`,
        });

        showToast(`Moved ${movedPayloads.length} item(s) to ${targetTable}`);
        setIsTransferModalOpen(false);
        setTransferTargetTable("");
        setTransferSelectedItems({});
      }

      if (restaurantId) fetchActiveOrders(restaurantId);
    } catch (err: any) {
      showToast("Transfer failed: " + (err.message || "Error"));
    } finally {
      setIsSubmitting(false);
    }
  };

  /* ─── 11. Takeaway Computations & Handlers ───────────────────────── */
  const activeTakeawayOrders = useMemo(() => {
    return activeOrders.filter((o) => {
      const isTakeaway =
        (o.table_no || "").toLowerCase().includes("takeaway") ||
        (o.table_no || "").toLowerCase().includes("token");
      return isTakeaway && o.status !== "COMPLETED" && o.status !== "CANCELLED";
    });
  }, [activeOrders]);

  const todayTakeawayOrders = useMemo(() => {
    const todayStr = new Date().toDateString();
    return [...activeOrders, ...pastOrdersHistory].filter((o) => {
      const isTakeaway =
        (o.table_no || "").toLowerCase().includes("takeaway") ||
        (o.table_no || "").toLowerCase().includes("token");
      if (!isTakeaway) return false;
      const orderDate = new Date(o.created_at).toDateString();
      return orderDate === todayStr;
    });
  }, [activeOrders, pastOrdersHistory]);

  const todayTakeawayRevenue = useMemo(() => {
    return todayTakeawayOrders
      .filter((o) => o.payment_status === "PAID" && o.status !== "CANCELLED")
      .reduce((sum, o) => sum + (o.total || 0), 0);
  }, [todayTakeawayOrders]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    let floorAlerts = 0;
    tableSessionMap.forEach((s) => {
      if (s.hasNewRound || s.hasBillRequest || s.hasUpiVerifyRequest) {
        floorAlerts += 1;
      }
    });
    const takeawayQueue =
      takeawayFlowMode === "PICKUP_QUEUE"
        ? todayTakeawayOrders.filter((o) => o.status === "NEW" || o.status === "PREPARING").length
        : 0;
    window.dispatchEvent(
      new CustomEvent("pos_nav_stats", {
        detail: {
          floorAlerts,
          occupiedTables: floorStats.occupied,
          takeawayToday: todayTakeawayOrders.length,
          takeawayQueue,
        },
      })
    );
  }, [tableSessionMap, floorStats.occupied, todayTakeawayOrders, takeawayFlowMode]);

  const nextTokenNumber = useMemo(() => {
    let maxTodayOrderToken = 0;
    todayTakeawayOrders.forEach((o) => {
      const match = (o.table_no || "").match(/\d+/);
      if (match) {
        const num = parseInt(match[0], 10);
        if (!isNaN(num) && num > maxTodayOrderToken) {
          maxTodayOrderToken = num;
        }
      }
    });
    const baseCandidate = Math.max(maxTodayOrderToken + 1, dailyTokenSeq + 1, takeawayTokenStart);
    return baseCandidate;
  }, [todayTakeawayOrders, dailyTokenSeq, takeawayTokenStart]);

  const currentToken = tokenOverride ?? nextTokenNumber;

  const persistHeldOrders = (nextHolds: HeldTakeawayOrder[]) => {
    setHeldTakeawayOrders(nextHolds);
    if (typeof window !== "undefined" && restaurantId) {
      try {
        localStorage.setItem(`tabletapy_takeaway_holds_${restaurantId}`, JSON.stringify(nextHolds));
      } catch {}
    }
  };

  const handleHoldTakeawayCart = () => {
    if (takeawayCart.length === 0) {
      showToast("Add items before parking on hold.");
      return;
    }
    const label = takeawayCustomerName.trim() || `Hold #${heldTakeawayOrders.length + 1}`;
    const newHold: HeldTakeawayOrder = {
      id: "hold_" + Date.now(),
      label,
      items: [...takeawayCart],
      customerName: takeawayCustomerName,
      customerPhone: takeawayCustomerPhone,
      b2bGstin: takeawayB2bGstin,
      b2bCompany: takeawayB2bCompany,
      packagingTier: takeawayPackagingTier,
      discountPercent: takeawayDiscountPercent,
      discountRupees: takeawayDiscountRupees,
      note: takeawayBatchNote,
      heldAt: new Date().toISOString(),
    };
    persistHeldOrders([newHold, ...heldTakeawayOrders].slice(0, 8));
    handleClearTakeawayCart();
    showToast(`${label} parked on Hold — counter ready for next guest.`);
  };

  const handleResumeHeldOrder = (holdId: string) => {
    const target = heldTakeawayOrders.find((h) => h.id === holdId);
    if (!target) return;

    let remainingHolds = heldTakeawayOrders.filter((h) => h.id !== holdId);
    if (takeawayCart.length > 0) {
      const parkedCurrent: HeldTakeawayOrder = {
        id: "hold_" + Date.now(),
        label: takeawayCustomerName.trim() || `Hold #${remainingHolds.length + 1}`,
        items: [...takeawayCart],
        customerName: takeawayCustomerName,
        customerPhone: takeawayCustomerPhone,
        b2bGstin: takeawayB2bGstin,
        b2bCompany: takeawayB2bCompany,
        packagingTier: takeawayPackagingTier,
        discountPercent: takeawayDiscountPercent,
        discountRupees: takeawayDiscountRupees,
        note: takeawayBatchNote,
        heldAt: new Date().toISOString(),
      };
      remainingHolds = [parkedCurrent, ...remainingHolds].slice(0, 8);
    }

    setTakeawayCart(target.items);
    setTakeawayCustomerName(target.customerName);
    setTakeawayCustomerPhone(target.customerPhone);
    setTakeawayB2bGstin(target.b2bGstin || "");
    setTakeawayB2bCompany(target.b2bCompany || "");
    setShowTakeawayB2b(Boolean(target.b2bGstin || target.b2bCompany));
    setTakeawayPackagingTier(target.packagingTier);
    setTakeawayDiscountPercent(target.discountPercent);
    setTakeawayDiscountRupees(target.discountRupees);
    setTakeawayBatchNote(target.note);
    setShowGuestDetails(Boolean(target.customerName || target.customerPhone || target.b2bGstin));
    setTakeawayTab("CURRENT_ORDER");
    persistHeldOrders(remainingHolds);
    showToast(`Resumed ${target.label}`);
  };

  const handleRemoveHeldOrder = (holdId: string) => {
    persistHeldOrders(heldTakeawayOrders.filter((h) => h.id !== holdId));
  };

  const takeawaySubtotal = useMemo(() => {
    return takeawayCart.reduce((sum, it) => sum + it.price * it.quantity, 0);
  }, [takeawayCart]);

  const takeawayDiscountAmount = useMemo(() => {
    if (takeawayDiscountPercent > 0) {
      return (takeawaySubtotal * takeawayDiscountPercent) / 100;
    }
    const rup = parseFloat(takeawayDiscountRupees);
    if (!isNaN(rup) && rup > 0) {
      return Math.min(rup, takeawaySubtotal);
    }
    return 0;
  }, [takeawaySubtotal, takeawayDiscountPercent, takeawayDiscountRupees]);

  const takeawayItemCount = useMemo(() => {
    return takeawayCart.reduce((sum, it) => sum + (it.quantity || 1), 0);
  }, [takeawayCart]);

  const takeawayPackagingAmount = useMemo(() => {
    if (takeawayPackagingTier === "NONE") return 0;
    const unitRate = takeawayPackagingTier === "BAG_5" ? takeawayBagPrice : takeawayBoxPrice;
    if (!unitRate || unitRate <= 0) return 0;
    return takeawayPackagingMode === "PER_ITEM"
      ? unitRate * Math.max(1, takeawayItemCount)
      : unitRate;
  }, [takeawayPackagingTier, takeawayPackagingMode, takeawayBagPrice, takeawayBoxPrice, takeawayItemCount]);

  const takeawayBillCalc: BillTaxCalculation = useMemo(() => {
    return computeTablePayableSummary(
      [],
      taxSettings,
      takeawayDiscountAmount,
      {
        extraItems: takeawayCart,
        menuItems,
        packagingAmount: takeawayPackagingAmount,
        isDineIn: false,
      }
    ).billCalc;
  }, [takeawayCart, takeawayDiscountAmount, takeawayPackagingAmount, taxSettings, menuItems]);

  const takeawayTotal = takeawayBillCalc.grandTotal;

  // Phone auto-lookup across loaded orders + cloud fallback when cashier types 10+ digits
  const takeawayGuestDirectory = useMemo(() => {
    const map = new Map<
      string,
      { phone: string; name: string; visits: number; topDish?: string; lastItems: any[]; lastOrderAt: string }
    >();
    const all = [...activeOrders, ...pastOrdersHistory];
    all.forEach((o) => {
      const digits = String(o.customer_phone || "").replace(/\D/g, "");
      if (digits.length < 10) return;
      const key = digits.slice(-10);
      const cur = map.get(key) || {
        phone: key,
        name: "Guest",
        visits: 0,
        lastItems: [],
        lastOrderAt: o.created_at,
      };
      cur.visits += 1;
      const validName =
        o.customer_name &&
        !["Takeaway Guest", "Dine-in Guest", "Guest"].includes(o.customer_name) &&
        !o.customer_name.startsWith("Captain:");
      if (validName) cur.name = o.customer_name!;
      if (new Date(o.created_at) >= new Date(cur.lastOrderAt) && Array.isArray(o.items_json) && o.items_json.length > 0) {
        cur.lastOrderAt = o.created_at;
        cur.lastItems = o.items_json;
      }
      map.set(key, cur);
    });
    return map;
  }, [activeOrders, pastOrdersHistory]);

  const normalizedTakeawayPhone = takeawayCustomerPhone.replace(/\D/g, "").slice(-10);

  const matchedTakeawayGuest = useMemo(() => {
    if (normalizedTakeawayPhone.length < 10) return null;
    const localHit = takeawayGuestDirectory.get(normalizedTakeawayPhone);
    if (localHit) return localHit;
    if (takeawayCloudGuest && takeawayCloudGuest.phone === normalizedTakeawayPhone) {
      return takeawayCloudGuest;
    }
    return null;
  }, [normalizedTakeawayPhone, takeawayGuestDirectory, takeawayCloudGuest]);

  const normalizedDineInPhone = manualCustomerPhone.replace(/\D/g, "").slice(-10);

  const matchedDineInGuest = useMemo(() => {
    if (normalizedDineInPhone.length < 10) return null;
    return takeawayGuestDirectory.get(normalizedDineInPhone) || null;
  }, [normalizedDineInPhone, takeawayGuestDirectory]);

  useEffect(() => {
    if (normalizedDineInPhone.length < 10) return;
    const hit = takeawayGuestDirectory.get(normalizedDineInPhone);
    if (hit && !manualCustomerName.trim() && hit.name && hit.name !== "Guest") {
      setManualCustomerName(hit.name);
      return;
    }
    if (hit || !restaurantId || (typeof navigator !== "undefined" && !navigator.onLine)) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const { data } = await supabase
          .from("orders")
          .select("customer_name")
          .eq("restaurant_id", restaurantId)
          .ilike("customer_phone", `%${normalizedDineInPhone}`)
          .order("created_at", { ascending: false })
          .limit(5);
        if (cancelled || !data) return;
        const valid = data.find(
          (r: any) =>
            r.customer_name &&
            !["Takeaway Guest", "Dine-in Guest", "Guest"].includes(r.customer_name) &&
            !String(r.customer_name).startsWith("Captain:")
        );
        if (valid?.customer_name && !manualCustomerName.trim()) {
          setManualCustomerName(valid.customer_name);
        }
      } catch {}
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [normalizedDineInPhone, restaurantId]);

  useEffect(() => {
    if (normalizedTakeawayPhone.length < 10) {
      setTakeawayCloudGuest(null);
      return;
    }
    const localHit = takeawayGuestDirectory.get(normalizedTakeawayPhone);
    if (localHit) {
      if (!takeawayCustomerName.trim() && localHit.name && localHit.name !== "Guest") {
        setTakeawayCustomerName(localHit.name);
      }
      return;
    }
    if (!restaurantId || (typeof navigator !== "undefined" && !navigator.onLine)) return;

    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const { data } = await supabase
          .from("orders")
          .select("customer_name, customer_phone, items_json, created_at")
          .eq("restaurant_id", restaurantId)
          .ilike("customer_phone", `%${normalizedTakeawayPhone}`)
          .order("created_at", { ascending: false })
          .limit(10);
        if (cancelled || !data || data.length === 0) return;
        const latestValid = data.find(
          (r: any) =>
            r.customer_name &&
            !["Takeaway Guest", "Dine-in Guest", "Guest"].includes(r.customer_name) &&
            !String(r.customer_name).startsWith("Captain:")
        );
        const foundName = latestValid?.customer_name || "";
        const lastWithItems = data.find((r: any) => Array.isArray(r.items_json) && r.items_json.length > 0);
        setTakeawayCloudGuest({
          phone: normalizedTakeawayPhone,
          name: foundName || "Returning Guest",
          visits: data.length,
          lastItems: lastWithItems?.items_json || [],
        });
        if (!takeawayCustomerName.trim() && foundName) {
          setTakeawayCustomerName(foundName);
        }
      } catch {}
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [normalizedTakeawayPhone, restaurantId]);

  const handleRepeatLastGuestOrder = () => {
    const itemsSrc = matchedTakeawayGuest?.lastItems;
    if (!itemsSrc || itemsSrc.length === 0) {
      showToast("No previous items found for this customer");
      return;
    }
    const mapped: NewStaffItem[] = itemsSrc.map((it: any, idx: number) => {
      const dishId = String(it.item?.id || it.id || `rep_${idx}`);
      const name = String(it.item?.name || it.name || "Dish");
      const price = Number(it.price ?? it.item?.basePrice ?? 0);
      return {
        id: `${dishId}_rep_${Date.now()}_${idx}`,
        dishId,
        name,
        price,
        quantity: Number(it.quantity || 1),
        isVeg: it.item?.isVeg ?? true,
        category: it.item?.category || "General",
        notes: it.notes || "",
      };
    });
    setTakeawayCart((prev) => [...prev, ...mapped]);
    showToast(`Added ${mapped.length} item(s) from previous visit`);
  };

  const cashTenderPresets = useMemo(() => {
    if (takeawayTotal <= 0) return [];
    const presets = new Set<number>();
    presets.add(takeawayTotal);

    const next50 = Math.ceil(takeawayTotal / 50) * 50;
    if (next50 > takeawayTotal) presets.add(next50);

    const next100 = Math.ceil(takeawayTotal / 100) * 100;
    if (next100 > takeawayTotal) presets.add(next100);

    if (takeawayTotal < 500) presets.add(500);
    if (takeawayTotal >= 300 && takeawayTotal < 1000) presets.add(1000);

    return Array.from(presets).sort((a, b) => a - b);
  }, [takeawayTotal]);

  const cashChangeDue = useMemo(() => {
    if (takeawayPaymentMethod !== "CASH") return null;
    const tendered = parseFloat(cashTenderAmount);
    if (isNaN(tendered) || tendered <= 0) return null;
    return Math.round(tendered - takeawayTotal);
  }, [takeawayPaymentMethod, cashTenderAmount, takeawayTotal]);

  const handleUpdateTakeawayQty = (id: string, delta: number) => {
    setTakeawayCart((prev) => {
      return prev
        .map((it) => {
          if (it.id === id) {
            const nextQty = it.quantity + delta;
            return nextQty > 0 ? { ...it, quantity: nextQty } : null;
          }
          return it;
        })
        .filter(Boolean) as NewStaffItem[];
    });
  };

  const handleUpdateTakeawayItemNote = (id: string, notes: string) => {
    setTakeawayCart((prev) => prev.map((it) => (it.id === id ? { ...it, notes } : it)));
  };

  const handleRemoveTakeawayItem = (id: string) => {
    setTakeawayCart((prev) => prev.filter((it) => it.id !== id));
  };

  const handleClearTakeawayCart = () => {
    setTakeawayCart([]);
    setTakeawayBatchNote("");
    setTakeawayCustomerName("");
    setTakeawayCustomerPhone("");
    setTakeawayB2bGstin("");
    setTakeawayB2bCompany("");
    setShowTakeawayB2b(false);
    setTakeawayDiscountPercent(0);
    setTakeawayDiscountRupees("");
    setTakeawayAppliedPromo("");
    setTakeawayShowDiscount(false);
    setTakeawayPackagingTier("NONE");
    setCashTenderAmount("");
    setSplitCashAmount("");
    setTakeawayPayLater(false);
    setEditingTakeawayNoteId(null);
    setShowGuestDetails(false);
  };

  const handleCollectAndFireTakeaway = async (methodOverride?: "CASH" | "UPI" | "CARD" | "SPLIT") => {
    if (takeawayLockRef.current) return;
    if (takeawayCart.length === 0) {
      showToast("Cannot fire empty token. Add dishes from catalog.");
      return;
    }

    const isPayLater = takeawayFlowMode === "PICKUP_QUEUE" && takeawayPayLater && !methodOverride;
    const payMethodSnap = methodOverride || takeawayPaymentMethod;

    const takeawayGstinCheck = validateGstin(takeawayB2bGstin);
    if (!takeawayGstinCheck.isEmpty && !takeawayGstinCheck.isFormatValid) {
      showToast(takeawayGstinCheck.errorMessage);
      return;
    }

    let splitCashNum = 0;
    let splitUpiNum = 0;
    if (!isPayLater && payMethodSnap === "SPLIT") {
      splitCashNum = Math.round(Number(splitCashAmount) || 0);
      splitUpiNum = Math.max(0, takeawayTotal - splitCashNum);
      if (splitCashNum <= 0 || splitCashNum >= takeawayTotal) {
        showToast("Enter Cash part between ₹1 and ₹" + (takeawayTotal - 1) + " for Split Payment");
        return;
      }
    }

    takeawayLockRef.current = true;
    setIsSubmitting(true);
    try {
      const tokenSnap = currentToken;
      const tokenFormatted = `Token #${tokenSnap}`;
      const tokenIdentifier = `Takeaway #${tokenSnap}`;
      const targetOrderStatus = takeawayFlowMode === "EXPRESS" ? "COMPLETED" : "PREPARING";
      const paymentStatusSnap: "PAID" | "PENDING" = isPayLater ? "PENDING" : "PAID";
      const storedPaymentMethod = isPayLater ? "PAY_LATER" : payMethodSnap;

      const itemsPayload = takeawayCart.map((c) => {
        const matchedDish = menuItems.find((m) => m.id === (c.dishId || c.id));
        const catMeta = matchedDish ? extractCatalogMeta(matchedDish as any).meta : {};
        return {
          item: {
            id: c.dishId || c.id,
            name: c.name,
            basePrice: c.price,
            category: c.category,
            isVeg: c.isVeg,
            hsnCode: catMeta.hsnCode || "996331",
            gstRate: catMeta.gstRate ?? null,
          },
          price: c.price,
          quantity: c.quantity,
          hsnCode: catMeta.hsnCode || "996331",
          gstRate: catMeta.gstRate ?? null,
          notes: c.notes || "",
          isReady: takeawayFlowMode === "EXPRESS",
        };
      });

      const noteParts: string[] = [`[${tokenFormatted}]`];
      if (kitchenRoutingMode === "KOT_ONLY") noteParts.push("[KDS_SKIP]");
      if (isPayLater) noteParts.push("[PAY_ON_PICKUP]");
      if (takeawayPackagingTier === "BAG_5" && takeawayPackagingAmount > 0) {
        noteParts.push(`[Paper Bag: ₹${takeawayPackagingAmount.toFixed(0)}]`);
      }
      if (takeawayPackagingTier === "BOX_15" && takeawayPackagingAmount > 0) {
        noteParts.push(`[Carrier/Box: ₹${takeawayPackagingAmount.toFixed(0)}]`);
      }
      if (takeawayDiscountAmount > 0) noteParts.push(`[Discount: ₹${takeawayDiscountAmount.toFixed(0)}]`);
      if (takeawayAppliedPromo && takeawayDiscountAmount > 0) {
        noteParts.push(formatPromoTag(takeawayAppliedPromo, takeawayDiscountAmount));
      }
      if (!isPayLater && payMethodSnap === "SPLIT") {
        noteParts.push(`[Split: Cash ₹${splitCashNum} + UPI ₹${splitUpiNum}]`);
      }
      if (!isPayLater && cashChangeDue !== null && cashChangeDue >= 0) {
        noteParts.push(`[Tender: ₹${cashTenderAmount}, Change: ₹${cashChangeDue}]`);
      }
      const takeawayB2bTag = formatB2BNoteTag(
        takeawayGstinCheck.isFormatValid ? takeawayGstinCheck.normalized : "",
        takeawayB2bCompany
      );
      if (takeawayB2bTag) noteParts.push(takeawayB2bTag);
      if (takeawayBatchNote.trim()) noteParts.push(takeawayBatchNote.trim());

      const localTakeawayId = generateUUID();
      const nowIso = new Date().toISOString();
      const cartSnapshot = [...takeawayCart];
      const custNameSnap = takeawayCustomerName.trim() || "Takeaway Guest";
      const custPhoneSnap = takeawayCustomerPhone.trim() || "";
      const totalSnap = takeawayTotal;
      const subTotalSnap = takeawaySubtotal;
      const packSnap = takeawayPackagingAmount;
      const discSnap = takeawayDiscountAmount;
      const tenderNum = Number(cashTenderAmount);
      const tenderSnap = !isPayLater && payMethodSnap === "CASH" && cashTenderAmount && !isNaN(tenderNum) && tenderNum > 0 ? tenderNum : undefined;
      const changeSnap = !isPayLater && payMethodSnap === "CASH" && cashChangeDue !== null && cashChangeDue > 0 ? cashChangeDue : undefined;
      const noteJoined = noteParts.join(" ");

      const newTakeawayOrder: OrderRecord = {
        id: localTakeawayId,
        restaurant_id: restaurantId || "",
        table_no: tokenIdentifier,
        customer_name: custNameSnap,
        customer_phone: custPhoneSnap || undefined,
        total: totalSnap,
        items_json: itemsPayload,
        status: targetOrderStatus,
        payment_status: paymentStatusSnap,
        payment_method: storedPaymentMethod,
        created_at: nowIso,
        note: noteJoined,
      };

      // 1. INSTANT 0ms OPTIMISTIC UI + PRINT DISPATCH
      if (takeawayFlowMode === "PICKUP_QUEUE") {
        setActiveOrders((prev) => [...prev, newTakeawayOrder]);
      }
      setPastOrdersHistory((prev) => [newTakeawayOrder, ...prev]);

      // Advance sequential daily token counter immediately
      setDailyTokenSeq(tokenSnap);
      if (typeof window !== "undefined" && restaurantId) {
        try {
          localStorage.setItem(
            `tabletapy_takeaway_seq_${restaurantId}`,
            JSON.stringify({ date: getTodayKey(), lastToken: tokenSnap })
          );
        } catch {}
      }

      setLastFiredTakeaway({ order: newTakeawayOrder, token: tokenSnap });
      setTimeout(() => {
        setLastFiredTakeaway((prev) => (prev?.order.id === localTakeawayId ? null : prev));
      }, 6000);

      const timeStr = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      const takeawayB2bGstinSnap = takeawayGstinCheck.isFormatValid ? takeawayGstinCheck.normalized : "";
      const takeawayB2bCompanySnap = takeawayB2bCompany.trim();
      setPrintChit({
        type: "BILL",
        mode: "TAKEAWAY",
        tableOrToken: tokenFormatted,
        kotNumber: tokenSnap,
        customerName: custNameSnap,
        customerPhone: custPhoneSnap || undefined,
        b2bGstin: takeawayB2bGstinSnap || undefined,
        b2bCompany: takeawayB2bCompanySnap || undefined,
        items: cartSnapshot.map((c) => ({
          name: c.name,
          quantity: c.quantity,
          notes: c.notes,
          price: c.price,
        })),
        subtotal: subTotalSnap,
        packaging: packSnap > 0 ? packSnap : undefined,
        discount: discSnap > 0 ? discSnap : undefined,
        cgst: takeawayBillCalc.cgstAmount,
        sgst: takeawayBillCalc.sgstAmount,
        cgstRate: takeawayBillCalc.effectiveCgstRate,
        sgstRate: takeawayBillCalc.effectiveSgstRate,
        tax: takeawayBillCalc.totalGst,
        roundOff: takeawayBillCalc.roundOff,
        grandTotal: totalSnap,
        isInclusive: takeawayBillCalc.isInclusive,
        isComposition: takeawayBillCalc.isComposition,
        time: timeStr,
      });

      const printerPaymentLabel = isPayLater
        ? "PAY ON PICKUP (DUE)"
        : payMethodSnap === "SPLIT"
          ? `SPLIT (Cash Rs ${splitCashNum} + UPI Rs ${splitUpiNum})`
          : payMethodSnap;

      showToast(
        isPayLater
          ? `${tokenFormatted} sent to kitchen (Pay ₹${totalSnap} on pickup)`
          : takeawayFlowMode === "EXPRESS"
            ? `${tokenFormatted} completed (${payMethodSnap === "SPLIT" ? `Cash ₹${splitCashNum}+UPI ₹${splitUpiNum}` : `${payMethodSnap} ₹${totalSnap}`})`
            : `${tokenFormatted} sent to kitchen (${payMethodSnap === "SPLIT" ? `Cash ₹${splitCashNum}+UPI ₹${splitUpiNum}` : `${payMethodSnap} ₹${totalSnap}`})`
      );

      if (discSnap > 0 && restaurantId) {
        void logOrderAuditEvent(supabase, {
          restaurantId,
          orderId: localTakeawayId,
          tableNo: tokenIdentifier,
          eventType: "DISCOUNT_APPLIED",
          itemName: "Takeaway Discount",
          quantity: 1,
          amount: discSnap,
          actorName: "POS Counter",
          actorRole: "CASHIER",
          reason: "Applied on Takeaway order",
          metadata: { source: "POS_TERMINAL" },
        });
      }

      setTakeawayCart([]);
      setTakeawayCustomerName("");
      setTakeawayCustomerPhone("");
      setTakeawayB2bGstin("");
      setTakeawayB2bCompany("");
      setShowTakeawayB2b(false);
      setTakeawayBatchNote("");
      setTakeawayPackagingTier("NONE");
      setCashTenderAmount("");
      setSplitCashAmount("");
      setTakeawayPayLater(false);
      setEditingTakeawayNoteId(null);
      setShowGuestDetails(false);
      setTakeawayDiscountPercent(0);
      setTakeawayDiscountRupees("");
      setTakeawayAppliedPromo("");
      setTakeawayShowDiscount(false);
      setTokenOverride(null);
      setShowCashTenderModal(false);
      setIsSubmitting(false);

      void printThermalChit({
        restaurantName,
        restaurantAddress,
        gstin: taxSettings.gstin,
        fssai: taxSettings.fssai,
        type: 'BILL',
        tableName: tokenFormatted,
        orderType: 'TAKEAWAY',
        orderNumber: tokenSnap,
        timestamp: timeStr,
        items: cartSnapshot.map(c => ({ 
          name: c.name, 
          quantity: c.quantity, 
          price: c.price, 
          notes: c.notes,
          category: c.category || 'General',
        })),
        subtotal: subTotalSnap,
        packagingCharge: packSnap,
        discount: discSnap > 0 ? discSnap : undefined,
        ...buildThermalTaxFields(takeawayBillCalc, {
          gstin: takeawayB2bGstinSnap,
          company: takeawayB2bCompanySnap,
        }),
        grandTotal: totalSnap,
        paymentMode: printerPaymentLabel,
        amountReceived: tenderSnap,
        changeDue: changeSnap,
        footerMessage: isPayLater ? "Payment due on counter pickup." : (taxSettings.receiptFooter || "Thank you! Visit again."),
      }, {
        fallbackCallback: () => {
          setTimeout(() => { if (typeof window !== 'undefined') window.print(); }, 100);
        }
      });

      // Print separate Kitchen KOT only when Settings allows KOT printing & takeaway auto-KOT
      if (kitchenRoutingMode !== "KDS_ONLY" && autoPrintTakeawayKot && hasConfiguredKotPrinter()) {
        void printThermalChit({
          restaurantName,
          restaurantAddress,
          type: 'KOT',
          tableName: tokenFormatted,
          orderType: 'TAKEAWAY',
          orderNumber: tokenSnap,
          customerName: custNameSnap,
          timestamp: timeStr,
          items: cartSnapshot.map(c => ({
            name: c.name,
            quantity: c.quantity,
            variant: c.portionName,
            notes: c.notes,
            category: c.category || 'General',
          })),
        });
      }

      // 2. Background SQLite persistence + Silent Cloud Push (identical status local & cloud)
      void (async () => {
        try {
          await Promise.all([
            LocalSqliteStore.saveOrderLocally({
              id: localTakeawayId,
              restaurant_id: restaurantId || '',
              table_no: tokenIdentifier,
              customer_name: custNameSnap,
              customer_phone: custPhoneSnap,
              total: totalSnap,
              items_json: itemsPayload,
              status: targetOrderStatus,
              payment_status: paymentStatusSnap,
              payment_method: storedPaymentMethod,
              created_at: nowIso,
              synced: 0,
            }).catch(e => console.warn('Local SQLite write error:', e)),
            LocalSqliteStore.saveInvoice({
              id: 'inv_' + localTakeawayId,
              restaurant_id: restaurantId || '',
              order_number: tokenFormatted,
              table_name: tokenFormatted,
              order_type: 'TAKEAWAY',
              customer_name: custNameSnap,
              customer_phone: custPhoneSnap,
              total_amount: totalSnap,
              payment_mode: storedPaymentMethod,
              payment_status: paymentStatusSnap,
              items_json: itemsPayload,
              created_at: nowIso,
              synced: 0,
            }).catch(e => console.warn('Local SQLite invoice error:', e))
          ]);

          if (typeof navigator === 'undefined' || navigator.onLine) {
            const { error } = await supabase.from("orders").insert({
              id: localTakeawayId,
              restaurant_id: restaurantId,
              table_no: tokenIdentifier,
              total: totalSnap,
              status: targetOrderStatus,
              payment_status: paymentStatusSnap,
              payment_method: storedPaymentMethod,
              customer_name: custNameSnap,
              customer_phone: custPhoneSnap || null,
              items_json: itemsPayload,
              note: noteJoined,
            });
            if (!error) {
              await Promise.all([
                LocalSqliteStore.markOrderSynced(localTakeawayId),
                LocalSqliteStore.markInvoiceSynced('inv_' + localTakeawayId),
              ]);
            } else {
              OfflineSyncEngine.triggerSync();
            }
            if (!isPayLater && restaurantId) {
              void persistImmutableInvoice({
                supabase,
                restaurantId,
                orderId: localTakeawayId,
                tableNo: tokenIdentifier,
                channel: "TAKEAWAY",
                customerName: custNameSnap,
                customerPhone: custPhoneSnap,
                buyerGstin: takeawayB2bGstinSnap || undefined,
                paymentMethod: payMethodSnap,
                items: itemsPayload,
                discountAmount: discSnap,
                packagingAmount: packSnap,
                settings: taxSettings,
              });
            }
          } else {
            OfflineSyncEngine.triggerSync();
          }
        } catch (netErr) {
          console.warn("[POS] Processed takeaway offline, queued in SQLite:", netErr);
          OfflineSyncEngine.triggerSync();
        }
      })();
    } catch (err: any) {
      showToast("Failed to process token: " + (err.message || "Error"));
      setIsSubmitting(false);
    } finally {
      takeawayLockRef.current = false;
    }
  };

  const handleMarkTakeawayHandedOver = async (orderId: string, tokenName: string) => {
    const target = activeOrders.find((o) => o.id === orderId);
    // If order is Pay-on-Pickup (PENDING), prompt payment collection modal first
    if (target && target.payment_status !== "PAID") {
      setCollectQueuePayMode("UPI");
      setCollectQueueSplitCash("");
      setCollectQueueModal(target);
      return;
    }

    // 0ms optimistic removal from active queue
    setActiveOrders((prev) => prev.map((o) => (o.id === orderId ? { ...o, status: "COMPLETED" } : o)));
    setPastOrdersHistory((prev) => prev.map((o) => (o.id === orderId ? { ...o, status: "COMPLETED" } : o)));
    showToast(`${tokenName.replace("Takeaway", "Token")} handed over`);

    try {
      if (target && restaurantId) {
        await LocalSqliteStore.saveOrderLocally({
          ...target,
          restaurant_id: restaurantId,
          status: "COMPLETED",
          payment_status: "PAID",
          synced: 0,
        }).catch(() => {});
      }
      if (typeof navigator === "undefined" || navigator.onLine) {
        const { error } = await supabase
          .from("orders")
          .update({
            status: "COMPLETED",
            payment_status: "PAID",
          })
          .eq("id", orderId);
        if (!error) {
          await LocalSqliteStore.markOrderSynced(orderId);
        } else {
          OfflineSyncEngine.triggerSync();
        }
      } else {
        OfflineSyncEngine.triggerSync();
      }
    } catch (err: any) {
      showToast("Sync queued for " + tokenName);
      OfflineSyncEngine.triggerSync();
    }
  };

  const handleCollectQueuePaymentAndHandOver = async () => {
    if (!collectQueueModal) return;
    const ord = collectQueueModal;
    const totalDue = Number(ord.total || 0);

    let splitCashNum = 0;
    let splitUpiNum = 0;
    if (collectQueuePayMode === "SPLIT") {
      splitCashNum = Math.round(Number(collectQueueSplitCash) || 0);
      splitUpiNum = Math.max(0, totalDue - splitCashNum);
      if (splitCashNum <= 0 || splitCashNum >= totalDue) {
        showToast(`Enter Cash split between ₹1 and ₹${totalDue - 1}`);
        return;
      }
    }

    const updatedNote =
      collectQueuePayMode === "SPLIT"
        ? `${ord.note || ""} [Split: Cash ₹${splitCashNum} + UPI ₹${splitUpiNum}]`.trim()
        : ord.note || "";

    setCollectQueueModal(null);
    setActiveOrders((prev) =>
      prev.map((o) =>
        o.id === ord.id
          ? { ...o, status: "COMPLETED", payment_status: "PAID", payment_method: collectQueuePayMode, note: updatedNote }
          : o
      )
    );
    setPastOrdersHistory((prev) =>
      prev.map((o) =>
        o.id === ord.id
          ? { ...o, status: "COMPLETED", payment_status: "PAID", payment_method: collectQueuePayMode, note: updatedNote }
          : o
      )
    );
    showToast(`${ord.table_no.replace("Takeaway", "Token")} settled (${collectQueuePayMode} ₹${totalDue}) & handed over`);

    try {
      const queueItems = (Array.isArray(ord.items_json) ? ord.items_json : []).map((it: any) => {
        const obj = it?.item || it;
        return {
          name: obj?.name || "Item",
          quantity: Number(it?.quantity || 1),
          price: Number(it?.price ?? obj?.basePrice ?? obj?.base_price ?? 0),
          notes: it?.notes || "",
        };
      });
      if (queueItems.length > 0 && hasConfiguredKotPrinter()) {
        const tokenFormatted = ord.table_no.replace("Takeaway", "Token");
        const tokenNumberParsed = parseInt(ord.table_no.replace(/\D/g, ""), 10) || 1;
        const queueDisc = extractDiscountFromNotes([ord]);
        const queueSub = queueItems.reduce((s, it) => s + it.price * it.quantity, 0);
        const queuePayable = computeTablePayableSummary([ord], taxSettings, queueDisc, {
          menuItems,
          isDineIn: false,
        });
        const queueCalc = queuePayable.billCalc;
        const queueB2b = extractB2BFromOrder(ord);
        void printThermalChit({
          restaurantName,
          restaurantAddress,
          gstin: taxSettings.gstin,
          fssai: taxSettings.fssai,
          type: "BILL",
          tableName: tokenFormatted,
          orderType: "TAKEAWAY",
          orderNumber: tokenNumberParsed,
          timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          items: queueItems.map((it) => ({ name: it.name, quantity: it.quantity, price: it.price })),
          subtotal: queueSub,
          discount: queueDisc > 0 ? queueDisc : undefined,
          ...buildThermalTaxFields(queueCalc, queueB2b),
          grandTotal: totalDue,
          paymentMode: collectQueuePayMode === "SPLIT" ? "UPI" : (collectQueuePayMode as "CASH" | "UPI" | "CARD"),
          footerMessage: taxSettings.receiptFooter || "Thank you! Visit again.",
        });
      }

      if (restaurantId) {
        await LocalSqliteStore.saveOrderLocally({
          ...ord,
          restaurant_id: restaurantId,
          status: "COMPLETED",
          payment_status: "PAID",
          payment_method: collectQueuePayMode,
          note: updatedNote,
          synced: 0,
        }).catch(() => {});
      }
      if (typeof navigator === "undefined" || navigator.onLine) {
        const { error } = await supabase
          .from("orders")
          .update({
            status: "COMPLETED",
            payment_status: "PAID",
            payment_method: collectQueuePayMode,
            note: updatedNote,
          })
          .eq("id", ord.id);
        if (!error) {
          await LocalSqliteStore.markOrderSynced(ord.id);
        } else {
          OfflineSyncEngine.triggerSync();
        }
        if (restaurantId) {
          const queueB2b = extractB2BFromOrder(ord);
          void persistImmutableInvoice({
            supabase,
            restaurantId,
            orderId: ord.id,
            tableNo: ord.table_no,
            channel: "TAKEAWAY",
            customerName: ord.customer_name || "Takeaway Guest",
            customerPhone: ord.customer_phone || "",
            buyerGstin: queueB2b.gstin || undefined,
            paymentMethod: collectQueuePayMode,
            items: Array.isArray(ord.items_json) ? ord.items_json : [],
            settings: taxSettings,
          });
        }
      } else {
        OfflineSyncEngine.triggerSync();
      }
    } catch {
      OfflineSyncEngine.triggerSync();
    }
  };

  const handleCancelTakeawayOrder = async () => {
    if (!cancelTokenModal) return;
    const { order, token } = cancelTokenModal;
    const cleanReason = cancelTokenReason.trim() || "Cancelled by POS counter";
    const wasPaid = order.payment_status === "PAID";
    const refundTag = wasPaid ? `[CANCELLED_TOKEN:${cleanReason}|Refund:₹${order.total}]` : `[CANCELLED_TOKEN:${cleanReason}]`;
    const nextNote = [order.note, refundTag].filter(Boolean).join(" ").trim();

    setCancelTokenModal(null);
    setActiveOrders((prev) => prev.map((o) => (o.id === order.id ? { ...o, status: "CANCELLED", note: nextNote } : o)));
    setPastOrdersHistory((prev) =>
      prev.map((o) => (o.id === order.id ? { ...o, status: "CANCELLED", note: nextNote } : o))
    );
    setLastFiredTakeaway((prev) => (prev?.order.id === order.id ? null : prev));

    showToast(
      wasPaid
        ? `Token #${token} cancelled · Refund ₹${order.total} logged`
        : `Token #${token} cancelled`
    );

    if (restaurantId) {
      const totalPortions = Array.isArray(order.items_json)
        ? order.items_json.reduce((s: number, it: any) => s + Math.max(1, Number(it.quantity || 1)), 0)
        : 1;
      void logOrderAuditEvent(supabase, {
        restaurantId,
        orderId: order.id,
        tableNo: order.table_no,
        eventType: "ORDER_CANCELLED",
        itemName: `Token #${token} (${totalPortions} items)`,
        quantity: totalPortions,
        amount: Number(order.total || 0),
        actorName: "POS Counter",
        actorRole: "CASHIER",
        reason: cleanReason,
        metadata: {
          source: "TAKEAWAY_POS",
          wasPaid,
          paymentMethod: order.payment_method,
          refundedAmount: wasPaid ? Number(order.total || 0) : 0,
        },
      });
    }

    try {
      if (restaurantId) {
        await LocalSqliteStore.saveOrderLocally({
          ...order,
          restaurant_id: restaurantId,
          status: "CANCELLED",
          synced: 0,
        }).catch(() => {});
      }
      if (typeof navigator === "undefined" || navigator.onLine) {
        const { error } = await supabase
          .from("orders")
          .update({
            status: "CANCELLED",
            note: nextNote,
          })
          .eq("id", order.id);
        if (!error) {
          await LocalSqliteStore.markOrderSynced(order.id);
        } else {
          OfflineSyncEngine.triggerSync();
        }
      } else {
        OfflineSyncEngine.triggerSync();
      }
    } catch {
      OfflineSyncEngine.triggerSync();
    }
  };

  const handleClearOldTakeawayQueue = async () => {
    const staleIds = activeTakeawayOrders
      .filter((o) => ["READY", "SERVED"].includes(o.status) || Date.now() - new Date(o.created_at).getTime() > 45 * 60 * 1000)
      .map((o) => o.id);
    if (staleIds.length === 0) {
      showToast("No served or old tokens to clear.");
      return;
    }
    const idSet = new Set(staleIds);
    setActiveOrders((prev) => prev.map((o) => (idSet.has(o.id) ? { ...o, status: "COMPLETED" } : o)));
    showToast(`Cleared ${staleIds.length} completed token(s) from queue.`);
    if (typeof navigator === "undefined" || navigator.onLine) {
      await supabase.from("orders").update({ status: "COMPLETED", payment_status: "PAID" }).in("id", staleIds);
    }
  };

  const handleReprintTakeawayOrder = (order: OrderRecord) => {
    if (restaurantId) {
      void logOrderAuditEvent(supabase, {
        restaurantId,
        orderId: order.id,
        tableNo: order.table_no,
        eventType: "BILL_REPRINTED",
        itemName: "Takeaway Receipt Reprint",
        quantity: 1,
        amount: Number(order.total || 0),
        actorName: "POS Counter",
        actorRole: "CASHIER",
        reason: "Reprinted takeaway receipt via POS",
        metadata: { source: "POS_TERMINAL" },
      });
    }
    let items: any[] = [];
    if (Array.isArray(order.items_json)) {
      items = order.items_json.map((it: any) => ({
        name: it.item?.name || it.name || "Item",
        quantity: it.quantity || 1,
        notes: it.notes,
        price: it.price || it.item?.basePrice,
      }));
    }

    const tokenFormatted = order.table_no.replace("Takeaway", "Token");
    const tokenMatch = (order.table_no || "").match(/\d+/);
    const tokenNumberParsed = tokenMatch ? parseInt(tokenMatch[0], 10) : undefined;
    const noteStr = order.note || "";
    const bagMatch = noteStr.match(/\[Paper Bag:\s*₹([0-9.]+)\]/i);
    const boxMatch = noteStr.match(/\[Carrier\/Box:\s*₹([0-9.]+)\]/i);
    const discMatch = noteStr.match(/\[Discount:\s*₹([0-9.]+)\]/i);
    const parsedPackaging = (bagMatch ? Number(bagMatch[1]) : 0) + (boxMatch ? Number(boxMatch[1]) : 0);
    const parsedDiscount = discMatch ? Number(discMatch[1]) : 0;

    const gstPct =
      taxSettings.gstType === "COMPOSITION"
        ? 0
        : taxSettings.gstType === "CUSTOM"
          ? taxSettings.customGstRate || 0
          : (taxSettings.cgstRate || 0) + (taxSettings.sgstRate || 0);
    const itemsSubtotal = items.reduce(
      (sum, it) => sum + Number(it.price || 0) * Number(it.quantity || 1),
      0
    );
    const safeSubtotal =
      itemsSubtotal > 0
        ? itemsSubtotal
        : taxSettings.pricingType === "EXCLUSIVE" && gstPct > 0
          ? Number(Math.max(0, (order.total - parsedPackaging + parsedDiscount) / (1 + gstPct / 100)).toFixed(2))
          : Math.max(0, order.total - parsedPackaging + parsedDiscount);

    const reprintCalc = computeTablePayableSummary([order], taxSettings, parsedDiscount, {
      menuItems,
      packagingAmount: parsedPackaging,
      isDineIn: false,
    }).billCalc;

    const takeawayB2b = extractB2BFromOrder(order);
    const reprintTakeawayChit = {
      type: "BILL" as const,
      mode: "TAKEAWAY" as const,
      tableOrToken: tokenFormatted,
      kotNumber: tokenNumberParsed,
      customerName: order.customer_name || "Takeaway Guest",
      customerPhone: order.customer_phone || undefined,
      b2bGstin: takeawayB2b.gstin || undefined,
      b2bCompany: takeawayB2b.company || undefined,
      items,
      subtotal: safeSubtotal,
      packaging: parsedPackaging > 0 ? parsedPackaging : undefined,
      discount: parsedDiscount > 0 ? parsedDiscount : undefined,
      cgst: reprintCalc.cgstAmount,
      sgst: reprintCalc.sgstAmount,
      cgstRate: reprintCalc.effectiveCgstRate,
      sgstRate: reprintCalc.effectiveSgstRate,
      tax: reprintCalc.totalGst,
      roundOff: reprintCalc.roundOff,
      grandTotal: order.total,
      isInclusive: reprintCalc.isInclusive,
      isComposition: reprintCalc.isComposition,
      time: new Date(order.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    };
    setPrintChit(reprintTakeawayChit);

    printThermalChit({
      restaurantName,
      restaurantAddress,
      gstin: taxSettings.gstin,
      fssai: taxSettings.fssai,
      type: 'BILL',
      tableName: tokenFormatted,
      orderType: 'TAKEAWAY',
      orderNumber: tokenNumberParsed,
      timestamp: reprintTakeawayChit.time,
      items: items.map(it => ({ name: it.name, quantity: it.quantity, price: it.price })),
      subtotal: safeSubtotal,
      packagingCharge: parsedPackaging > 0 ? parsedPackaging : undefined,
      discount: parsedDiscount > 0 ? parsedDiscount : undefined,
      ...buildThermalTaxFields(reprintCalc, takeawayB2b),
      grandTotal: order.total,
      paymentMode: (order.payment_method as "CASH" | "UPI" | "CARD" | undefined) || undefined,
      footerMessage: taxSettings.receiptFooter || "Thank you! Visit again.",
    }, {
      fallbackCallback: () => {
        setTimeout(() => { if (typeof window !== 'undefined') window.print(); }, 100);
      }
    });
  };

  /* ─── Render View ────────────────────────────────────────────────── */
  const visibleFloorTableCount =
    selectedZone === "ALL"
      ? locations.length
      : locations.filter(
          (t) => ((tableZones[t.id] || t.zone || "Main Floor").trim() || "Main Floor") === selectedZone
        ).length;

  // Bounded card scaling: max = current size (<=12 tables), scales down as tables grow, never smaller than 3/4 (75%)
  const floorCardScale: "normal" | "medium" | "compact" =
    visibleFloorTableCount <= 12 ? "normal" : visibleFloorTableCount <= 24 ? "medium" : "compact";

  const floorGridClass =
    floorCardScale === "normal"
      ? "grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3 sm:gap-4"
      : floorCardScale === "medium"
      ? "grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7 gap-2.5 sm:gap-3"
      : "grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-7 xl:grid-cols-8 gap-2 sm:gap-2.5";

  const renderFloorTableCard = (table: Location) => {
    const session = tableSessionMap.get(table.id) || tableSessionMap.get(table.name);
    const isOccupied = session && session.status !== "VACANT";
    const pendingNewRound = session?.rounds?.find((r) => r.status === "NEW");
    const hasNewRound = Boolean(pendingNewRound || session?.hasNewRound);
    const hasBillRequest = session?.hasBillRequest;
    const hasUpiVerifyRequest = session?.hasUpiVerifyRequest;
    const isPaid = session?.isPaid;
    const elapsedMinutes = session?.firstOrderAt
      ? Math.max(0, Math.floor((currentTimeTick - new Date(session.firstOrderAt).getTime()) / 60000))
      : 0;
    const totalFormatted = session?.payableBill
      ? `₹${Math.round(session.payableBill).toLocaleString("en-IN")}`
      : "₹0";
    const capacityCount = table.capacity || 4;
    const isCompact = floorCardScale === "compact";
    const isMedium = floorCardScale === "medium";

    return (
      <div
        key={table.id}
        onClick={() => handleOpenTableCommand(table.name, table.id)}
        className={`group relative flex flex-col justify-between cursor-pointer transition-all duration-200 select-none active:scale-[0.98] ${
          isCompact
            ? "rounded-xl p-2.5 sm:p-3 min-h-[112px]"
            : isMedium
            ? "rounded-2xl p-3 min-h-[130px]"
            : "rounded-2xl p-3.5 sm:p-4 min-h-[148px]"
        } ${
          hasNewRound
            ? "bg-white border-2 border-[#E46254] shadow-md shadow-[#E46254]/12 ring-1 ring-[#E46254]/20"
            : hasBillRequest
            ? "bg-white border-2 border-amber-400 shadow-md shadow-amber-400/15"
            : isPaid
            ? "bg-white border-2 border-emerald-500/80 shadow-xs hover:border-emerald-600 hover:shadow-md"
            : hasUpiVerifyRequest
            ? "bg-white border-2 border-blue-400 shadow-xs hover:border-blue-500 hover:shadow-md"
            : isOccupied
            ? "bg-white border border-[#E46254]/70 shadow-[0_2px_12px_-2px_rgba(228,98,84,0.14),0_1px_3px_rgba(0,0,0,0.04)] hover:border-[#E46254]"
            : "bg-white/90 backdrop-blur-2xl border border-zinc-200/80 shadow-xs hover:bg-white hover:border-zinc-300 hover:shadow-md"
        }`}
      >
        {/* Top Accent Edge */}
        {hasNewRound && (
          <div className="absolute top-0 left-4 right-4 h-1 bg-[#E46254] rounded-b-full" />
        )}
        {hasBillRequest && !hasNewRound && (
          <div className="absolute top-0 left-4 right-4 h-1 bg-amber-400 rounded-b-full" />
        )}
        {isPaid && !hasNewRound && (
          <div className="absolute top-0 left-4 right-4 h-1 bg-emerald-500 rounded-b-full" />
        )}
        {isOccupied && !hasNewRound && !hasBillRequest && !isPaid && (
          <div className="absolute top-0 left-3 right-3 h-[2px] bg-gradient-to-r from-transparent via-[#E46254] to-transparent rounded-full opacity-90" />
        )}

        {/* 1. Header: Status Pill + Capacity Micro-Bar above Full-Width Table Name */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1 text-zinc-400 shrink-0">
              <Users size={isCompact ? 10 : 11} strokeWidth={2} />
              <span className={`${isCompact ? "text-[10px]" : "text-[11px]"} font-semibold tracking-tight`}>{capacityCount}</span>
            </div>

            <div className="shrink-0 max-w-full">
              {pendingNewRound ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#E46254]/10 text-[#E46254] border border-[#E46254]/25 text-[10px] font-bold">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#E46254] animate-pulse" />
                  <span>Verify</span>
                </span>
              ) : hasNewRound ? (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#E46254] text-white text-[10px] font-bold tracking-wide shadow-2xs">
                  New Order
                </span>
              ) : isPaid ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/80 text-[10px] font-bold tracking-wide">
                  <CheckCircle2 size={10} />
                  <span>Paid · Seated</span>
                </span>
              ) : hasBillRequest ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200/80 text-[10px] font-bold tracking-wide">
                  <Receipt size={10} />
                  <span>Bill</span>
                </span>
              ) : hasUpiVerifyRequest ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200/80 text-[10px] font-bold tracking-wide">
                  <CreditCard size={10} />
                  <span>UPI</span>
                </span>
              ) : isOccupied ? (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold text-[#E46254] bg-[#E46254]/10 border border-[#E46254]/20">
                  Running
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-100/80 text-zinc-500 border border-zinc-200/60 text-[10px] font-semibold">
                  <span className="w-1.5 h-1.5 rounded-full bg-zinc-400" />
                  <span>Free</span>
                </span>
              )}
            </div>
          </div>

          <span
            title={table.name}
            className={`font-black tracking-tight text-zinc-900 group-hover:text-[#E46254] transition-colors leading-tight block break-words line-clamp-2 ${
              isCompact ? "text-[14px] sm:text-[15px]" : isMedium ? "text-[15px] sm:text-base" : "text-base sm:text-lg"
            }`}
          >
            {table.name}
          </span>
        </div>

        {/* 2. Middle: Guest / Round Summary */}
        <div className={isCompact ? "my-1" : isMedium ? "my-1.5" : "my-2"}>
          {isOccupied ? (() => {
            const pendingGeoBadge = pendingNewRound
              ? formatGeoBadgeForStaff(pendingNewRound.note, geoFenceRadiusMeters)
              : null;
            return (
              <div className="space-y-0.5">
                {pendingGeoBadge && (
                  <div
                    title={pendingGeoBadge.detailText}
                    className={`mb-1 px-1.5 py-0.5 rounded-md border text-[10px] font-bold flex items-center gap-1 w-fit max-w-full ${
                      pendingGeoBadge.tone === "rose"
                        ? "bg-rose-50 text-rose-700 border-rose-200"
                        : pendingGeoBadge.tone === "amber"
                        ? "bg-amber-50 text-amber-800 border-amber-200"
                        : "bg-emerald-50 text-emerald-700 border-emerald-200"
                    }`}
                  >
                    <MapPin size={10} className="shrink-0" />
                    <span className="truncate">{pendingGeoBadge.shortLabel}</span>
                  </div>
                )}
                <div className="flex items-center justify-between gap-2 text-zinc-800">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <User size={11} className="text-zinc-400 shrink-0" />
                    <span className={`${isCompact ? "text-[11px]" : "text-[12px]"} font-bold truncate`}>
                      {session?.customerName || `Seated Guest`}
                    </span>
                  </div>
                  {pendingNewRound && (
                    <span className={`${isCompact ? "text-[11px]" : "text-[12px]"} font-extrabold font-mono text-zinc-900 tabular-nums shrink-0`}>
                      {totalFormatted}
                    </span>
                  )}
                </div>
                <p className={`${isCompact ? "text-[10px]" : "text-[11px]"} font-medium text-zinc-400 pl-4`}>
                  {session?.rounds?.length || 0} {(session?.rounds?.length || 0) === 1 ? "round" : "rounds"} · {session?.allItems?.length || 0} items
                </p>
              </div>
            );
          })() : (
            <div className="py-1">
              <span className={`${isCompact ? "text-[10.5px]" : "text-[11.5px]"} font-medium text-zinc-400 group-hover:text-zinc-700 transition-colors flex items-center gap-1`}>
                <Plus size={12} className="text-zinc-300 group-hover:text-[#E46254] transition-colors" />
                <span>Tap to Seat</span>
              </span>
            </div>
          )}
        </div>

        {/* 3. Footer: Direct 1-Tap Confirm/Decline for Pending Orders OR Standard Bill Total */}
        {pendingNewRound ? (
          <div
            className={`${isCompact ? "pt-1.5" : "pt-2"} border-t border-zinc-100 flex items-center gap-1.5`}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => handleApproveOrder(pendingNewRound.orderId, pendingNewRound.roundNumber)}
              className="flex-1 py-1.5 px-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer active:scale-95 transition-all"
            >
              <Check size={12} strokeWidth={2.5} />
              <span>Confirm</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const matchedOrd = activeOrders.find((o) => o.id === pendingNewRound.orderId);
                if (matchedOrd) {
                  setRejectOrderReason("Wrong table / unverified");
                  setRejectOrderModal(matchedOrd);
                }
              }}
              title="Decline order"
              className="p-1.5 rounded-xl bg-zinc-50 hover:bg-rose-50 text-zinc-400 hover:text-rose-600 border border-zinc-200/80 hover:border-rose-200 cursor-pointer transition-colors"
            >
              <X size={13} strokeWidth={2.25} />
            </button>
          </div>
        ) : (
          <div className={`${isCompact ? "pt-1.5" : "pt-2"} flex items-baseline justify-between border-t border-zinc-100/80`}>
            {isOccupied ? (
              <>
                <span className={`${isCompact ? "text-[14px]" : isMedium ? "text-[15.5px]" : "text-[17px]"} font-black text-zinc-900 font-mono tracking-tight tabular-nums`}>
                  {totalFormatted}
                </span>
                {elapsedMinutes > 0 ? (
                  <span className="flex items-center gap-1 text-[10.5px] font-mono text-zinc-600 font-semibold bg-zinc-100/90 px-1.5 py-0.5 rounded-md border border-zinc-200/60">
                    <Clock size={10} className="text-zinc-400" />
                    <span>{elapsedMinutes}m</span>
                  </span>
                ) : (
                  <span className="text-[10px] font-mono text-emerald-700 font-semibold bg-emerald-50 px-1.5 py-0.5 rounded-md border border-emerald-200/60">
                    Just in
                  </span>
                )}
              </>
            ) : (
              <>
                <span className="text-xs font-mono text-zinc-400 font-medium">Ready</span>
                <span className="text-[11px] font-semibold text-zinc-400 group-hover:text-zinc-700 flex items-center gap-0.5 transition-colors">
                  <span>Open</span>
                  <ArrowUpRight size={12} className="opacity-0 group-hover:opacity-100 transition-opacity" />
                </span>
              </>
            )}
          </div>
        )}
      </div>
    );
  };

  /** Shared unified-canvas category rail (desktop/tablet) + soft floating pill strip (mobile) for POS catalogs. */
  const renderCatalogCategorySidebar = () => {
    const renderCategoryRow = (cat: string) => {
      const active = selectedDrawerCat === cat;
      const label = cat === "ALL" ? "All Items" : cat;
      const count = drawerCategoryCounts.get(cat) ?? 0;
      return (
        <button
          key={cat}
          type="button"
          onClick={() => setSelectedDrawerCat(cat)}
          title={`${label} (${count})`}
          className={`group w-full min-h-[40px] text-left px-3 py-2 rounded-xl text-[13px] tracking-[-0.01em] leading-snug transition-all cursor-pointer select-none flex items-center justify-between gap-2 active:scale-[0.985] shrink-0 ${
            active
              ? "bg-white text-zinc-950 font-semibold shadow-[0_1px_4px_rgba(0,0,0,0.06),0_0_0_1px_rgba(0,0,0,0.04)]"
              : "text-zinc-600 hover:text-zinc-950 hover:bg-white/70 font-medium"
          }`}
        >
          <span className="flex items-center gap-2 min-w-0">
            {active && (
              <span className="w-[3px] h-4 rounded-full bg-[#E46254] shrink-0" />
            )}
            <span className="line-clamp-2 break-words">{label}</span>
          </span>
          <span
            className={`font-mono text-[10.5px] font-semibold px-1.5 py-0.5 rounded-md shrink-0 tabular-nums transition-colors ${
              active
                ? "text-[#E46254] bg-[#E46254]/10"
                : "text-zinc-400 group-hover:text-zinc-600"
            }`}
          >
            {count}
          </span>
        </button>
      );
    };

    const specificCats = drawerCategories.filter((c) => c !== "ALL");

    return (
      <aside className="hidden md:flex md:w-[174px] lg:w-[186px] xl:w-[198px] shrink-0 flex-col border-r border-zinc-200/60 bg-[#FAF8F7] overflow-y-auto py-3 px-2.5 gap-1 slim-scrollbar">
        {renderCategoryRow("ALL")}
        {specificCats.length > 0 && (
          <>
            <div className="my-1.5 mx-1.5 border-t border-zinc-200/70 shrink-0" />
            <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.11em] text-zinc-400 select-none shrink-0">
              Categories
            </div>
            {specificCats.map(renderCategoryRow)}
          </>
        )}
      </aside>
    );
  };

  const renderCatalogCategoryMobileStrip = (scrollId: string) => (
    <div
      id={scrollId}
      onWheel={(e) => {
        if (e.deltaY !== 0) {
          e.currentTarget.scrollLeft += e.deltaY;
        }
      }}
      className="flex md:hidden items-center gap-1.5 overflow-x-auto px-3.5 py-2 bg-[#FAF8F7] border-b border-zinc-200/65 slim-scrollbar shrink-0"
      style={{ scrollbarWidth: "none" }}
    >
      {drawerCategories.map((cat) => {
        const active = selectedDrawerCat === cat;
        const count = drawerCategoryCounts.get(cat) ?? 0;
        return (
          <button
            key={cat}
            type="button"
            onClick={() => setSelectedDrawerCat(cat)}
            className={`px-3 py-1.5 rounded-xl text-[12.5px] transition-all shrink-0 cursor-pointer whitespace-nowrap select-none flex items-center gap-1.5 ${
              active
                ? "bg-white text-zinc-950 font-semibold shadow-xs ring-1 ring-zinc-900/[0.06]"
                : "text-zinc-600 hover:bg-white/70 hover:text-zinc-900 font-medium"
            }`}
          >
            {active && <span className="w-1.5 h-1.5 rounded-full bg-[#E46254]" />}
            <span>{cat === "ALL" ? "All Items" : cat}</span>
            <span className={`font-mono text-[10px] ${active ? "text-[#E46254]" : "text-zinc-400"}`}>
              {count}
            </span>
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="flex flex-col h-full bg-white text-zinc-900 select-none overflow-hidden font-sans relative">
      
      {/* ── FLOOR GRID VIEW ── */}
      <div className={terminalMode === "DINE_IN" ? "flex-1 overflow-y-auto p-4 sm:p-6 slim-scrollbar bg-[#FAF8F7]/40" : "hidden"}>
        {loading ? (
          <div className="h-64 flex flex-col items-center justify-center gap-3 text-zinc-400">
            <div className="w-8 h-8 border-2 border-zinc-200 border-t-[#E46254] rounded-full animate-spin" />
            <p className="text-xs font-medium">Loading tables...</p>
          </div>
        ) : locations.length === 0 ? (
          <div className="h-64 flex flex-col items-center justify-center text-center p-6 bg-white rounded-2xl border border-zinc-200/80 max-w-md mx-auto my-12 shadow-2xs">
            <h3 className="font-bold text-sm text-zinc-800">No tables configured</h3>
            <p className="text-xs text-zinc-500 mt-1 max-w-xs">
              Add your dining tables in Locations to view your floor.
            </p>
          </div>
        ) : (
          <div className="max-w-7xl mx-auto space-y-6">
            {/* ── Floating UPI Verification Alert Bar (1-Tap Verify / Reject) ── */}
            {(() => {
              const seenUpiSessions = new Set<TableSessionData>();
              const pendingUpiList: Array<{ loc: (typeof locations)[number]; session: TableSessionData; payable: number }> = [];
              locations.forEach((loc) => {
                const s = tableSessionMap.get(loc.id) || tableSessionMap.get(loc.name);
                if (!s || !s.hasUpiVerifyRequest || seenUpiSessions.has(s)) return;
                seenUpiSessions.add(s);
                pendingUpiList.push({
                  loc,
                  session: s,
                  payable: computeTablePayableSummary(s.orders, taxSettings, s.guestDiscountAmount, {
                    promotionsConfig,
                    menuItems,
                    isDineIn: true,
                  }).grandTotal,
                });
              });
              if (pendingUpiList.length === 0) return null;
              return (
                <div className="space-y-2">
                  {pendingUpiList.map(({ loc, session, payable }) => (
                    <div
                      key={`upi_verify_${loc.id}`}
                      className="rounded-2xl bg-emerald-600 text-white px-4 py-3 shadow-md border border-emerald-500 flex flex-wrap items-center justify-between gap-3 animate-in fade-in duration-150"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-2.5 h-2.5 rounded-full bg-white animate-ping shrink-0" />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5 text-[13px] font-bold">
                            <span>{loc.name} · Guest paid via UPI</span>
                            <span className="font-mono bg-white/20 px-2 py-0.5 rounded-lg text-[12px]">
                              ₹{payable.toFixed(0)}
                            </span>
                            {session.guestUtr && (
                              <span className="font-mono bg-emerald-900/40 px-2 py-0.5 rounded-lg text-[11px]">
                                UTR: {session.guestUtr}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-emerald-100">
                            Check your soundbox or UPI app, then confirm or unlock the guest phone.
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleVerifyPendingUpi(session.orders, loc.name)}
                          className="px-3 py-1.5 rounded-xl bg-white text-emerald-800 hover:bg-emerald-50 text-[12px] font-extrabold flex items-center gap-1 cursor-pointer shadow-xs active:scale-95"
                        >
                          <Check size={14} strokeWidth={2.8} />
                          <span>Confirm UPI Paid</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRejectPendingUpi(session.orders, loc.name)}
                          className="px-2.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-[11.5px] font-bold flex items-center gap-1 cursor-pointer active:scale-95"
                        >
                          <X size={13} strokeWidth={2.8} />
                          <span>Not Received</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleOpenTableCommand(loc.name, loc.id)}
                          className="px-2.5 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-[11.5px] font-semibold cursor-pointer"
                        >
                          Open
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              );
            })()}

            {/* ── Floating Location & QR Order Confirmation Queue ── */}
            {(() => {
              const seenVerifyOrders = new Set<string>();
              const pendingVerifyQueue: Array<{
                loc: (typeof locations)[number];
                session: TableSessionData;
                round: TableRound;
                order: OrderRecord;
                geoBadge: ReturnType<typeof formatGeoBadgeForStaff>;
              }> = [];

              locations.forEach((loc) => {
                const s = tableSessionMap.get(loc.id) || tableSessionMap.get(loc.name);
                if (!s) return;
                const newRound = s.rounds.find((r) => r.status === "NEW");
                if (!newRound || seenVerifyOrders.has(newRound.orderId)) return;
                const matchedOrder = s.orders.find((o) => o.id === newRound.orderId);
                if (!matchedOrder) return;
                seenVerifyOrders.add(newRound.orderId);
                pendingVerifyQueue.push({
                  loc,
                  session: s,
                  round: newRound,
                  order: matchedOrder,
                  geoBadge: formatGeoBadgeForStaff(matchedOrder.note, geoFenceRadiusMeters),
                });
              });

              if (pendingVerifyQueue.length === 0) return null;

              return (
                <div className="space-y-2">
                  {pendingVerifyQueue.map(({ loc, session, round, order, geoBadge }) => {
                    const isGeoAlert = Boolean(geoBadge?.needsCaution);
                    const totalDishQty = (round.items || []).reduce((acc, it) => acc + (it.quantity || 1), 0);
                    return (
                      <div
                        key={`pending_confirm_${order.id}`}
                        className={`rounded-2xl px-4 py-3 shadow-sm border flex flex-wrap items-center justify-between gap-3 animate-in fade-in duration-150 ${
                          isGeoAlert && geoBadge?.tone === "rose"
                            ? "bg-rose-50/90 border-rose-300 text-rose-950"
                            : isGeoAlert
                            ? "bg-amber-50/90 border-amber-300 text-amber-950"
                            : "bg-white border-[#E46254]/40 text-zinc-900"
                        }`}
                      >
                        <div className="flex items-start gap-2.5 min-w-0">
                          <span
                            className={`mt-1.5 w-2.5 h-2.5 rounded-full animate-pulse shrink-0 ${
                              isGeoAlert && geoBadge?.tone === "rose"
                                ? "bg-rose-600"
                                : isGeoAlert
                                ? "bg-amber-500"
                                : "bg-[#E46254]"
                            }`}
                          />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5 text-[13px] font-bold">
                              <span>{loc.name}</span>
                              {session.customerName && (
                                <span className="font-semibold opacity-75">· {session.customerName}</span>
                              )}
                              <span className="font-mono text-[12px] px-2 py-0.5 rounded-lg bg-black/5">
                                {totalDishQty} {totalDishQty === 1 ? "item" : "items"} · ₹{Number(order.total || 0).toFixed(0)}
                              </span>
                              {geoBadge && (
                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-bold border ${
                                    geoBadge.tone === "rose"
                                      ? "bg-rose-100 text-rose-800 border-rose-200"
                                      : geoBadge.tone === "amber"
                                      ? "bg-amber-100 text-amber-900 border-amber-200"
                                      : "bg-emerald-100 text-emerald-800 border-emerald-200"
                                  }`}
                                >
                                  <MapPin size={11} />
                                  <span>{geoBadge.shortLabel}</span>
                                </span>
                              )}
                            </div>
                            <p className="text-[11.5px] opacity-80 mt-0.5">
                              {geoBadge
                                ? geoBadge.detailText
                                : "Guest order waiting for staff confirmation before firing to kitchen."}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={isSubmitting}
                            onClick={() => handleApproveOrder(round.orderId, round.roundNumber)}
                            className="px-3.5 py-1.5 rounded-xl bg-zinc-900 hover:bg-black text-white text-[12px] font-bold flex items-center gap-1.5 cursor-pointer shadow-xs active:scale-95 transition-all"
                          >
                            <Check size={13} strokeWidth={2.8} />
                            <span>
                              {kitchenRoutingMode === "KDS_ONLY" ? "Confirm & Send KDS" : "Confirm & Print KOT"}
                            </span>
                          </button>
                          <button
                            type="button"
                            disabled={isSubmitting}
                            onClick={() => {
                              setRejectOrderReason("Wrong table / unverified");
                              setRejectOrderModal(order);
                            }}
                            className="px-2.5 py-1.5 rounded-xl bg-white hover:bg-rose-50 text-rose-600 border border-rose-200 text-[11.5px] font-bold flex items-center gap-1 cursor-pointer active:scale-95 transition-colors"
                          >
                            <X size={13} strokeWidth={2.5} />
                            <span>Decline</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenTableCommand(loc.name, loc.id)}
                            className="px-2.5 py-1.5 rounded-xl bg-black/5 hover:bg-black/10 text-[11.5px] font-semibold cursor-pointer"
                          >
                            Open
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })()}

            {/* ── Zone Tabs (clean underline style — shown for 1+ zones) ── */}
            <div className="border-b border-zinc-200/80 flex flex-wrap items-center gap-x-6 gap-y-2">
              <button
                type="button"
                onClick={() => setSelectedZone("ALL")}
                className={`pb-2.5 -mb-px text-[13px] border-b-2 transition-colors cursor-pointer flex items-center gap-1.5 ${
                  selectedZone === "ALL"
                    ? "border-zinc-950 text-zinc-950 font-semibold"
                    : "border-transparent text-zinc-500 hover:text-zinc-800 font-medium"
                }`}
              >
                <span>All Tables</span>
                <span className={`text-[11px] tabular-nums ${selectedZone === "ALL" ? "text-zinc-500 font-semibold" : "text-zinc-400"}`}>
                  {locations.length}
                </span>
              </button>
              {allZones.map((z) => {
                const count = locations.filter(
                  (l) => ((tableZones[l.id] || l.zone || "Main Floor").trim() || "Main Floor") === z
                ).length;
                const active = selectedZone === z;
                return (
                  <button
                    type="button"
                    key={z}
                    onClick={() => setSelectedZone(z)}
                    className={`pb-2.5 -mb-px text-[13px] border-b-2 transition-colors cursor-pointer flex items-center gap-1.5 ${
                      active
                        ? "border-zinc-950 text-zinc-950 font-semibold"
                        : "border-transparent text-zinc-500 hover:text-zinc-800 font-medium"
                    }`}
                  >
                    <span>{z}</span>
                    <span className={`text-[11px] tabular-nums ${active ? "text-zinc-500 font-semibold" : "text-zinc-400"}`}>
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* ── Floor Table Cards (Clean original grouped zone sections for 1+ zones) ── */}
            {selectedZone === "ALL" ? (
              <div className="space-y-7">
                {allZones.map((zoneName) => {
                  const zoneTables = locations.filter(
                    (t) => ((tableZones[t.id] || t.zone || "Main Floor").trim() || "Main Floor") === zoneName
                  );
                  if (zoneTables.length === 0) return null;

                  const sortedZoneTables = sortTablesByAlertAndName(zoneTables);
                  const zoneAlertCount = sortedZoneTables.filter((t) => {
                    const s = tableSessionMap.get(t.id) || tableSessionMap.get(t.name);
                    return s?.hasNewRound || s?.hasBillRequest || s?.hasUpiVerifyRequest;
                  }).length;

                  return (
                    <section key={zoneName} className="space-y-3">
                      <div className="flex items-baseline justify-between px-0.5">
                        <div className="flex items-baseline gap-2">
                          <h3 className="text-[11.5px] font-semibold tracking-wider text-zinc-500 uppercase">
                            {zoneName}
                          </h3>
                          <span className="text-[11px] font-medium text-zinc-400 tabular-nums">
                            {sortedZoneTables.length}
                          </span>
                        </div>
                        {zoneAlertCount > 0 && (
                          <span className="text-[11px] font-semibold text-[#E46254] tabular-nums">
                            {zoneAlertCount} {zoneAlertCount === 1 ? "alert" : "alerts"}
                          </span>
                        )}
                      </div>

                      <div className={floorGridClass}>
                        {sortedZoneTables.map(renderFloorTableCard)}
                      </div>
                    </section>
                  );
                })}
              </div>
            ) : (
              <div className={floorGridClass}>
                {sortTablesByAlertAndName(
                  locations.filter(
                    (t) => ((tableZones[t.id] || t.zone || "Main Floor").trim() || "Main Floor") === selectedZone
                  )
                ).map(renderFloorTableCard)}
              </div>
            )}
          </div>
        )}
      </div>
      {/* ── TAKEAWAY / QUICK-BILL COMMAND STATION (UNIFIED INSIDE MAIN APP SHELL) ── */}
      <div
        className={`absolute inset-0 z-10 bg-[#FAF8F7] flex flex-col transition-all duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] ${
          terminalMode === "TAKEAWAY"
            ? "opacity-100 translate-y-0 pointer-events-auto"
            : "opacity-0 translate-y-2 pointer-events-none"
        }`}
      >
        {/* Slim Contextual Bar (Main TableTapy Navbar stays accessible right above!) */}
        <div className="h-9 bg-white/95 border-b border-zinc-200/80 px-4 sm:px-6 flex items-center justify-between shrink-0 text-xs">
          <div className="flex items-center gap-2.5">
            <span className="font-bold text-zinc-900 tracking-tight">
              Takeaway &amp; Parcel Counter
            </span>
            <button
              type="button"
              onClick={() => switchMode("DINE_IN")}
              className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-zinc-100 hover:bg-zinc-200 text-[11px] font-medium text-zinc-600 transition-colors cursor-pointer"
              title="Switch to Floor Map (F2)"
            >
              <ChevronLeft size={12} />
              <span>Floor Map (F2)</span>
            </button>
          </div>

          <div className="flex items-center gap-2 text-xs text-zinc-500 font-medium">
            <span className="hidden sm:inline">Next Token:</span>
            <span className="font-mono font-bold text-[#E46254] bg-[#E46254]/10 px-2 py-0.5 rounded-md">
              #{currentToken}
            </span>
            <span className="hidden sm:inline text-zinc-300">|</span>
            <span className="hidden sm:inline">Punched Today:</span>
            <span className="font-mono font-bold text-zinc-700 bg-zinc-100 px-2 py-0.5 rounded-md">
              {todayTakeawayOrders.length}
            </span>
          </div>
        </div>

        {/* Main Workspace: Catalog (64%) + Active Counter Ticket (36%) */}
        <div className="flex-1 flex flex-col lg:flex-row overflow-hidden bg-white">
          
          {/* ── LEFT PANEL (64%): High-Speed Menu Catalog ── */}
          <div className="w-full lg:w-[64%] flex flex-col border-r border-zinc-200/80 bg-[#FAF8F7] overflow-hidden">
            
            {/* Top Search Bar */}
            <div className="px-4 py-3 bg-white border-b border-zinc-200/80 shrink-0">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" size={14} />
                <input
                  ref={takeawaySearchInputRef}
                  type="text"
                  placeholder="Search dish, #12, or '2 MT' + Enter (Press '/' to focus)..."
                  value={dishSearchQuery}
                  onChange={(e) => setDishSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleTakeawaySearchEnter();
                    }
                  }}
                  className="w-full pl-9 pr-24 py-2 bg-[#FAF8F7] border border-zinc-200/80 rounded-xl text-xs font-medium outline-none focus:border-[#E46254] focus:bg-white transition-all placeholder:text-zinc-400"
                />
                <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
                  {dishSearchQuery && (
                    <span className="hidden sm:inline text-[10px] font-mono text-zinc-400 bg-white px-1.5 py-0.5 rounded border border-zinc-200">
                      ↵ Add
                    </span>
                  )}
                  {dishSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setDishSearchQuery("")}
                      className="text-zinc-400 hover:text-zinc-600 cursor-pointer"
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Category Rail (Left) + High-Speed 3-Column Food Catalog Grid (Right) */}
            <div className="flex-1 flex flex-col md:flex-row min-h-0 overflow-hidden">
              {renderCatalogCategoryMobileStrip("takeaway-category-scroll")}
              {renderCatalogCategorySidebar()}

              <div className="flex-1 overflow-y-auto p-3.5 sm:p-4 slim-scrollbar">
                {filteredCatalog.length === 0 ? (
                  <div className="h-48 flex flex-col items-center justify-center text-zinc-400 text-center">
                    <UtensilsCrossed size={20} className="mb-2 opacity-50" />
                    <p className="text-xs font-medium">No dishes found matching search</p>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {filteredCatalog.map((dish) => {
                    const hasPortions = Boolean(
                      dish.variantsConfig?.hasPortions &&
                      dish.variantsConfig.portions &&
                      dish.variantsConfig.portions.length > 0
                    );
                    const portions = hasPortions ? dish.variantsConfig!.portions : [];
                    const hasAddons = Boolean(dish.variantsConfig?.hasAddons);

                    const cartMatches = takeawayCart.filter((c) => c.dishId === dish.id || c.name === dish.name);
                    const totalSelectedQty = cartMatches.reduce((s, it) => s + it.quantity, 0);
                    const shortMeta = menuShortCodes.get(dish.id);

                    return (
                      <div
                        key={dish.id}
                        onClick={() => {
                          if (!hasPortions) handleIncrementDish(dish);
                        }}
                        className={`rounded-2xl p-3.5 border transition-all flex flex-col justify-between group shadow-2xs ${
                          !hasPortions ? "cursor-pointer active:scale-[0.985]" : ""
                        } ${
                          totalSelectedQty > 0
                            ? "bg-white border-[#E46254]/50 shadow-sm shadow-[#E46254]/10 ring-1 ring-[#E46254]/25"
                            : "bg-white border-zinc-200/70 hover:border-[#E46254]/30 hover:shadow-md"
                        }`}
                      >
                        {/* Card Header: Veg dot + Clean Title & Optional Short Code */}
                        <div className="flex items-start gap-2 mb-2.5">
                          <span
                            className={`mt-1 w-2.5 h-2.5 rounded-sm border-[1.5px] shrink-0 ${
                              dish.is_veg
                                ? "border-emerald-500 bg-emerald-50"
                                : "border-rose-500 bg-rose-50"
                            }`}
                          />
                          <div className="flex-1 min-w-0">
                            <span
                              title={dish.name}
                              className="font-semibold text-[13px] text-zinc-900 group-hover:text-[#E46254] transition-colors leading-snug line-clamp-2 break-words block"
                            >
                              {dish.name}
                            </span>
                            {(selectedDrawerCat === "ALL" || shortMeta) && (
                              <div className="flex items-center gap-1.5 mt-1">
                                {selectedDrawerCat === "ALL" && (
                                  <span className="text-[10.5px] text-zinc-400 font-medium truncate">
                                    {dish.category}
                                  </span>
                                )}
                                {shortMeta && (
                                  <span className="text-[10px] font-mono font-semibold text-zinc-400 bg-zinc-100 px-1.5 py-0.2 rounded shrink-0">
                                    #{shortMeta.indexNum}·{shortMeta.code}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Bottom: Price + Stepper or Add Button */}
                        <div className="mt-auto pt-1">
                          {hasPortions ? (
                            <div className="space-y-1.5">
                              <div className="grid grid-cols-2 gap-1">
                                {portions.map((portion, pIdx) => (
                                  <button
                                    key={portion.name || pIdx}
                                    type="button"
                                    onClick={() => handleQuickAddPortion(dish, portion)}
                                    className="py-1.5 px-2 rounded-xl bg-white hover:bg-[#E46254] hover:text-white text-zinc-800 text-[10.5px] font-bold border border-zinc-200/80 transition-colors flex items-center justify-between cursor-pointer shadow-2xs"
                                  >
                                    <span className="truncate">{portion.name}</span>
                                    <span className="font-mono text-[10.5px] ml-1">₹{portion.price}</span>
                                  </button>
                                ))}
                              </div>

                              {hasAddons && (
                                <button
                                  type="button"
                                  onClick={() => handleOpenCustomizer(dish)}
                                  className="w-full text-[10px] font-bold text-[#E46254] hover:underline text-center py-0.5 cursor-pointer block"
                                >
                                  + Addons
                                </button>
                              )}
                            </div>
                          ) : (
                            /* Standard Dish with Single Price */
                            <div className="flex items-center justify-between gap-1">
                              <span className="font-mono font-bold text-[14.5px] text-zinc-900 tracking-tight tabular-nums">
                                ₹{dish.base_price}
                              </span>

                              <div className="flex items-center gap-1">
                                {hasAddons && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleOpenCustomizer(dish);
                                    }}
                                    className="px-1.5 py-0.5 rounded-lg bg-zinc-100/80 hover:bg-zinc-200 text-zinc-600 text-[10px] font-bold cursor-pointer transition-colors"
                                    title="Customise addons"
                                  >
                                    Addons
                                  </button>
                                )}

                                {totalSelectedQty > 0 ? (
                                  /* Aesthetic - 1 + Stepper directly on card */
                                  <div className="flex items-center bg-[#E46254] text-white rounded-xl shadow-xs p-0.5 animate-in zoom-in-95 duration-150">
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleDecrementDish(dish);
                                      }}
                                      className="w-5 h-5 flex items-center justify-center hover:bg-black/20 rounded-lg transition-colors cursor-pointer active:scale-90"
                                      title="Decrease"
                                    >
                                      <Minus size={11} strokeWidth={3} />
                                    </button>
                                    <span className="w-5 text-center font-mono font-black text-xs">
                                      {totalSelectedQty}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleIncrementDish(dish);
                                      }}
                                      className="w-5 h-5 flex items-center justify-center hover:bg-black/20 rounded-lg transition-colors cursor-pointer active:scale-90"
                                      title="Increase"
                                    >
                                      <Plus size={11} strokeWidth={3} />
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleIncrementDish(dish);
                                    }}
                                    className="h-7 px-2.5 rounded-xl bg-[#E46254]/10 hover:bg-[#E46254] text-[#E46254] hover:text-white border border-[#E46254]/25 hover:border-[#E46254] flex items-center justify-center gap-1 font-bold text-xs transition-all cursor-pointer shadow-2xs active:scale-95"
                                    title="Add to Ticket"
                                  >
                                    <Plus size={12} strokeWidth={3} />
                                    <span>Add</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              </div>
            </div>
          </div>

          {/* ── RIGHT PANEL (36%): Takeaway Counter Ticket & Billing ── */}
          <div className="w-full lg:w-[36%] flex flex-col bg-white overflow-hidden shadow-sm">
            
            {/* Right Panel Header: Clean Token / Queue Header + Hold + Clear */}
            <div className="p-2.5 bg-white border-b border-zinc-200/80 space-y-2 shrink-0">
              <div className="flex items-center justify-between gap-2">
                {takeawayFlowMode === "PICKUP_QUEUE" ? (
                  <div className="bg-zinc-100 p-1 rounded-xl flex items-center gap-1 flex-1">
                    <button
                      type="button"
                      onClick={() => setTakeawayTab("CURRENT_ORDER")}
                      className={`flex-1 py-1.5 px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                        takeawayTab === "CURRENT_ORDER"
                          ? "bg-white text-zinc-900 shadow-2xs font-bold"
                          : "text-zinc-500 hover:text-zinc-800"
                      }`}
                    >
                      <span>Token</span>
                      <span suppressHydrationWarning className="font-mono text-[11px] text-[#E46254] font-bold">
                        #{currentToken}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setTakeawayTab("READY_ORDERS")}
                      className={`flex-1 py-1.5 px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                        takeawayTab === "READY_ORDERS"
                          ? "bg-white text-zinc-900 shadow-2xs font-bold"
                          : "text-zinc-500 hover:text-zinc-800"
                      }`}
                    >
                      <span>Queue</span>
                      {activeTakeawayOrders.length > 0 && (
                        <span className="px-1.5 py-0.2 rounded-full bg-[#E46254] text-white text-[10px] font-bold font-mono">
                          {activeTakeawayOrders.length}
                        </span>
                      )}
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 px-1 flex-1">
                    <span className="text-xs font-bold text-zinc-900">New Token</span>
                    <span suppressHydrationWarning className="font-mono text-xs px-2 py-0.5 rounded-lg bg-[#E46254]/10 text-[#E46254] font-bold border border-[#E46254]/20">
                      #{currentToken}
                    </span>
                  </div>
                )}

                {(takeawayTab === "CURRENT_ORDER" || takeawayFlowMode !== "PICKUP_QUEUE") && takeawayCart.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={handleHoldTakeawayCart}
                      className="px-2 py-1.5 text-amber-700 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg text-[11px] font-bold flex items-center gap-1 transition-colors cursor-pointer shrink-0"
                      title="Hold this order and bill next customer"
                    >
                      <Clock size={12} />
                      <span>Hold</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleClearTakeawayCart}
                      className="p-1.5 text-zinc-400 hover:text-red-500 rounded-lg hover:bg-red-50 transition-colors cursor-pointer shrink-0"
                      title="Clear Current Cart"
                    >
                      <Trash2 size={13} />
                    </button>
                  </>
                )}
              </div>

              {/* Held Carts Quick-Resume Bar */}
              {heldTakeawayOrders.length > 0 && (
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 slim-scrollbar">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 shrink-0">
                    Held:
                  </span>
                  {heldTakeawayOrders.map((h) => {
                    const hTotal = h.items.reduce((s, it) => s + it.price * it.quantity, 0);
                    return (
                      <div
                        key={h.id}
                        className="inline-flex items-center gap-1 bg-amber-50 border border-amber-200/80 rounded-lg pl-2 pr-1 py-0.5 shrink-0"
                      >
                        <button
                          type="button"
                          onClick={() => handleResumeHeldOrder(h.id)}
                          className="text-[11px] font-bold text-amber-900 hover:text-[#E46254] cursor-pointer flex items-center gap-1"
                          title="Restore this held order"
                        >
                          <span>{h.label}</span>
                          <span className="font-mono text-[10px] text-amber-700">₹{hTotal}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveHeldOrder(h.id)}
                          className="p-0.5 text-amber-600/70 hover:text-red-600 cursor-pointer"
                          title="Discard held cart"
                        >
                          <X size={11} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Quick 6-Second Last Fired Token Reprint & Cancel Bar */}
              {lastFiredTakeaway && (
                <div className="px-2.5 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-2 animate-in fade-in duration-150">
                  <span className="text-[11px] font-bold text-emerald-900 truncate">
                    ✓ Token #{lastFiredTakeaway.token} Completed (₹{lastFiredTakeaway.order.total})
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleReprintTakeawayOrder(lastFiredTakeaway.order)}
                      className="px-2 py-0.5 rounded-lg bg-white border border-emerald-200 text-emerald-800 hover:bg-emerald-100 text-[10.5px] font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <Printer size={11} />
                      <span>Reprint</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCancelTokenReason("Customer changed mind");
                        setCancelTokenModal({
                          order: lastFiredTakeaway.order,
                          token: lastFiredTakeaway.token,
                        });
                      }}
                      className="px-2 py-0.5 rounded-lg bg-white border border-rose-200 text-rose-700 hover:bg-rose-50 text-[10.5px] font-bold flex items-center gap-1 cursor-pointer"
                      title="Cancel & refund this token"
                    >
                      <X size={11} />
                      <span>Cancel</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {takeawayTab === "CURRENT_ORDER" || takeawayFlowMode !== "PICKUP_QUEUE" ? (
              <div className="flex-1 flex flex-col overflow-hidden">
                {/* Streamlined Customer Information Trigger + Returning Guest Lookup */}
                <div className="px-4 py-2 bg-[#FAF8F7] border-b border-zinc-200/80 shrink-0">
                  {!showGuestDetails && !takeawayCustomerName && !takeawayCustomerPhone ? (
                    <button
                      type="button"
                      onClick={() => setShowGuestDetails(true)}
                      className="text-xs text-zinc-500 hover:text-zinc-900 flex items-center gap-1.5 font-medium py-0.5 transition-colors cursor-pointer"
                    >
                      <span>+ Add Customer / Phone Lookup (Optional)</span>
                    </button>
                  ) : (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                          Guest Details
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowGuestDetails(false)}
                          className="text-[10.5px] font-semibold text-zinc-400 hover:text-zinc-700 cursor-pointer"
                        >
                          Hide
                        </button>
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="relative w-36">
                          <Phone className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-400" size={12} />
                          <input
                            type="tel"
                            placeholder="Phone (auto-lookup)"
                            value={takeawayCustomerPhone}
                            onChange={(e) => setTakeawayCustomerPhone(e.target.value)}
                            className="w-full pl-7 pr-2.5 py-1.5 bg-white border border-zinc-200/80 rounded-lg text-xs font-mono font-medium outline-none focus:border-[#E46254] placeholder:text-zinc-400"
                          />
                        </div>
                        <div className="relative flex-1">
                          <User className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-400" size={12} />
                          <input
                            type="text"
                            placeholder="Customer name"
                            value={takeawayCustomerName}
                            onChange={(e) => setTakeawayCustomerName(e.target.value)}
                            className="w-full pl-7 pr-2.5 py-1.5 bg-white border border-zinc-200/80 rounded-lg text-xs font-medium outline-none focus:border-[#E46254] placeholder:text-zinc-400"
                          />
                        </div>
                      </div>
                      {matchedTakeawayGuest && (
                        <div className="px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200/80 flex items-center justify-between gap-2">
                          <span className="text-[10.5px] font-semibold text-amber-900 truncate">
                            Returning: {matchedTakeawayGuest.name} · {matchedTakeawayGuest.visits} visit{matchedTakeawayGuest.visits === 1 ? "" : "s"}
                          </span>
                          {matchedTakeawayGuest.lastItems && matchedTakeawayGuest.lastItems.length > 0 && (
                            <button
                              type="button"
                              onClick={handleRepeatLastGuestOrder}
                              className="px-2 py-0.5 rounded-md bg-white border border-amber-300 text-amber-900 hover:bg-amber-100 text-[10px] font-bold shrink-0 cursor-pointer"
                            >
                              Repeat Last Order
                            </button>
                          )}
                        </div>
                      )}
                      {!showTakeawayB2b && !takeawayB2bGstin ? (
                        <button
                          type="button"
                          onClick={() => setShowTakeawayB2b(true)}
                          className="text-[11px] font-semibold text-[#E46254] hover:underline cursor-pointer"
                        >
                          + Add Corporate B2B GSTIN (Tax Invoice Input Credit)
                        </button>
                      ) : (
                        <div className="pt-1.5 border-t border-zinc-200/70 space-y-1.5">
                          <div className="flex items-center justify-between">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                              B2B Corporate GSTIN (Table 4A)
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setTakeawayB2bGstin("");
                                setTakeawayB2bCompany("");
                                setShowTakeawayB2b(false);
                              }}
                              className="text-[10px] font-semibold text-zinc-400 hover:text-red-600 cursor-pointer"
                            >
                              Clear
                            </button>
                          </div>
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              maxLength={15}
                              placeholder="Buyer GSTIN (15 chars)"
                              value={takeawayB2bGstin}
                              onChange={(e) => setTakeawayB2bGstin(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))}
                              className="w-44 px-2.5 py-1.5 bg-white border border-zinc-200/80 rounded-lg text-[11px] font-mono uppercase outline-none focus:border-[#E46254] placeholder:text-zinc-400"
                            />
                            <input
                              type="text"
                              placeholder="Company / Trade Name"
                              value={takeawayB2bCompany}
                              onChange={(e) => setTakeawayB2bCompany(e.target.value)}
                              className="flex-1 px-2.5 py-1.5 bg-white border border-zinc-200/80 rounded-lg text-xs font-medium outline-none focus:border-[#E46254] placeholder:text-zinc-400"
                            />
                          </div>
                          {(() => {
                            const check = validateGstin(takeawayB2bGstin);
                            if (check.isEmpty) return null;
                            if (!check.isFormatValid) {
                              return <p className="text-[10px] text-red-600 font-medium">{check.errorMessage}</p>;
                            }
                            if (!check.isChecksumValid) {
                              return <p className="text-[10px] text-amber-600 font-medium">{check.checksumWarning}</p>;
                            }
                            return <p className="text-[10px] text-emerald-600 font-medium">✓ Valid B2B GSTIN attached</p>;
                          })()}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Ticket Cart Items List */}
                <div className="flex-1 overflow-y-auto p-4 space-y-2 slim-scrollbar">
                  {takeawayCart.length === 0 ? (
                    <div className="h-full min-h-[160px] flex flex-col items-center justify-center text-center text-zinc-400 p-6">
                      <div className="w-12 h-12 rounded-2xl bg-[#FAF8F7] border border-zinc-200/80 flex items-center justify-center text-[#E46254] mb-3">
                        <ShoppingBag size={20} />
                      </div>
                      <h4 className="font-bold text-xs text-zinc-700">Ticket is empty</h4>
                      <p className="text-[11px] text-zinc-400 mt-1 max-w-[200px]">
                        Tap any dish from the catalog on the left or type &apos;2 MT&apos; + Enter.
                      </p>
                    </div>
                  ) : (
                    takeawayCart.map((item) => {
                      const isEditingNote = editingTakeawayNoteId === item.id;
                      return (
                        <div
                          key={item.id}
                          className="p-3 bg-white rounded-2xl border border-zinc-200/80 hover:border-zinc-300 transition-all space-y-2 group shadow-2xs"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex-1 min-w-0">
                              <span className="font-bold text-xs text-zinc-900 block truncate">
                                {item.name}
                              </span>
                              {item.notes && !isEditingNote && (
                                <span className="text-[10.5px] text-amber-800 bg-amber-50 border border-amber-200/70 px-1.5 py-0.5 rounded inline-block mt-0.5">
                                  Note: {item.notes}
                                </span>
                              )}
                              <div className="flex items-center gap-2 mt-1">
                                <span className="font-mono text-xs font-bold text-zinc-700">
                                  ₹{item.price * item.quantity}
                                </span>
                                <span className="text-[10.5px] text-zinc-400 font-mono">
                                  (₹{item.price} each)
                                </span>
                              </div>
                            </div>

                            {/* Note Toggle, Quantity Stepper & Remove */}
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => setEditingTakeawayNoteId(isEditingNote ? null : item.id)}
                                className={`w-6 h-6 flex items-center justify-center rounded border transition-colors cursor-pointer ${
                                  isEditingNote || item.notes
                                    ? "bg-amber-50 text-amber-700 border-amber-300"
                                    : "bg-white text-zinc-400 border-zinc-200/80 hover:text-zinc-800 hover:bg-zinc-50"
                                }`}
                                title="Edit cooking / packing note"
                              >
                                <Pencil size={11} />
                              </button>

                              <div className="flex items-center bg-white border border-zinc-200/80 rounded-lg p-0.5 shadow-2xs">
                                <button
                                  type="button"
                                  onClick={() => handleUpdateTakeawayQty(item.id, -1)}
                                  className="w-6 h-6 flex items-center justify-center text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100 rounded cursor-pointer"
                                >
                                  <Minus size={11} />
                                </button>
                                <span className="w-6 text-center font-mono font-bold text-xs text-zinc-900">
                                  {item.quantity}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleUpdateTakeawayQty(item.id, 1)}
                                  className="w-6 h-6 flex items-center justify-center text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100 rounded cursor-pointer"
                                >
                                  <Plus size={11} />
                                </button>
                              </div>

                              <button
                                type="button"
                                onClick={() => handleRemoveTakeawayItem(item.id)}
                                className="w-6 h-6 flex items-center justify-center text-zinc-400 hover:text-red-500 rounded hover:bg-red-50 transition-colors cursor-pointer"
                              >
                                <X size={13} />
                              </button>
                            </div>
                          </div>

                          {isEditingNote && (
                            <div className="pt-1.5 border-t border-zinc-100 space-y-1.5 animate-in fade-in duration-100">
                              <div className="flex items-center gap-1 flex-wrap">
                                {["Less spicy", "Extra spicy", "No onion/garlic", "Pack separate", "No ice"].map((chip) => (
                                  <button
                                    key={chip}
                                    type="button"
                                    onClick={() => {
                                      const existing = (item.notes || "").trim();
                                      const next = existing
                                        ? existing.toLowerCase().includes(chip.toLowerCase())
                                          ? existing
                                          : `${existing}, ${chip}`
                                        : chip;
                                      handleUpdateTakeawayItemNote(item.id, next);
                                    }}
                                    className="px-1.5 py-0.5 rounded bg-zinc-100 hover:bg-amber-50 hover:text-amber-900 text-zinc-600 text-[10px] font-semibold cursor-pointer"
                                  >
                                    + {chip}
                                  </button>
                                ))}
                              </div>
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="text"
                                  autoFocus
                                  placeholder="Type item note (e.g. less oil)..."
                                  value={item.notes || ""}
                                  onChange={(e) => handleUpdateTakeawayItemNote(item.id, e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                      e.preventDefault();
                                      setEditingTakeawayNoteId(null);
                                    }
                                  }}
                                  className="flex-1 px-2.5 py-1 bg-zinc-50 border border-zinc-200 rounded-lg text-[11px] outline-none focus:border-[#E46254]"
                                />
                                <button
                                  type="button"
                                  onClick={() => setEditingTakeawayNoteId(null)}
                                  className="px-2 py-1 rounded-lg bg-zinc-900 text-white text-[10px] font-bold cursor-pointer"
                                >
                                  Done
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Compact Luxury Takeaway Dock — Order Note + Dynamic Packaging + Payment Controls */}
                <div className="p-3.5 bg-white border-t border-zinc-100 space-y-2.5 shrink-0">
                  {/* Order-level Note Bar (Kitchen / Packing instructions) */}
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      placeholder="Order note (e.g. no cutlery, extra chutney, call on arrival)..."
                      value={takeawayBatchNote}
                      onChange={(e) => setTakeawayBatchNote(e.target.value)}
                      className="flex-1 px-2.5 py-1.5 bg-zinc-50 border border-zinc-200/80 rounded-xl text-[11px] font-medium outline-none focus:border-[#E46254] focus:bg-white placeholder:text-zinc-400"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setTakeawayBatchNote((prev) =>
                          prev.toLowerCase().includes("no cutlery")
                            ? prev
                            : prev
                              ? `${prev}, No cutlery`
                              : "No cutlery"
                        )
                      }
                      className="px-2 py-1.5 rounded-xl bg-zinc-50 hover:bg-zinc-100 border border-zinc-200/80 text-[10px] font-bold text-zinc-600 shrink-0 cursor-pointer"
                    >
                      No Cutlery
                    </button>
                  </div>

                  {/* Row 1: Configurable Packaging Capsule + Cash Change Calculator + Discount */}
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center bg-zinc-50 border border-zinc-200/70 p-0.5 rounded-xl">
                      {(
                        [
                          { id: "NONE", label: "No Bag", unitPrice: 0 },
                          { id: "BAG_5", label: "Paper Bag", unitPrice: takeawayBagPrice },
                          { id: "BOX_15", label: "Box", unitPrice: takeawayBoxPrice },
                        ] as const
                      ).map((pkg) => (
                        <button
                          key={pkg.id}
                          type="button"
                          onClick={() => setTakeawayPackagingTier(pkg.id)}
                          className={`px-2 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                            takeawayPackagingTier === pkg.id
                              ? "bg-white text-zinc-900 shadow-2xs border border-zinc-200/80"
                              : "text-zinc-500 hover:text-zinc-800"
                          }`}
                        >
                          {pkg.label}{" "}
                          {pkg.unitPrice > 0 && (
                            <span className="font-mono text-[10px] text-[#E46254]">
                              +₹{pkg.unitPrice}
                              {takeawayPackagingMode === "PER_ITEM" ? "/it" : ""}
                            </span>
                          )}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setTakeawayPaymentMethod("CASH");
                          setCashTenderContext("TAKEAWAY");
                          setShowCashTenderModal(true);
                        }}
                        disabled={takeawayCart.length === 0}
                        className="px-2 py-1 rounded-xl text-[11px] font-bold border border-zinc-200/80 bg-zinc-50 hover:bg-zinc-100 text-zinc-700 disabled:opacity-40 transition-colors cursor-pointer"
                        title="Calculate change for Cash tender"
                      >
                        ₹ Change
                      </button>

                      {/* Discount Button */}
                      <button
                        type="button"
                        onClick={() => setTakeawayShowDiscount((v) => !v)}
                        className={`px-2 py-1 rounded-xl text-[11px] font-bold flex items-center gap-1 transition-colors cursor-pointer ${
                          takeawayDiscountAmount > 0
                            ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                            : "text-zinc-400 hover:text-[#E46254]"
                        }`}
                      >
                        <Tag size={10} />
                        <span>{takeawayDiscountAmount > 0 ? `-₹${takeawayDiscountAmount.toFixed(0)}` : "+ Discount"}</span>
                      </button>
                    </div>
                  </div>

                  {/* Popdown Discount & Promo Code Drawer */}
                  {takeawayShowDiscount && (
                    <div className="p-2.5 bg-zinc-50/70 rounded-xl border border-zinc-100 space-y-2 animate-in fade-in duration-150">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1">
                          {[5, 10, 15, 20].map((pct) => (
                            <button
                              key={pct}
                              type="button"
                              onClick={() => {
                                setTakeawayAppliedPromo("");
                                setTakeawayDiscountPercent(takeawayDiscountPercent === pct ? 0 : pct);
                                setTakeawayDiscountRupees("");
                              }}
                              className={`px-2 py-0.5 rounded-lg text-xs font-bold border transition-all cursor-pointer ${
                                !takeawayAppliedPromo && takeawayDiscountPercent === pct && !takeawayDiscountRupees
                                  ? "bg-[#E46254] text-white border-[#E46254]"
                                  : "bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-100"
                              }`}
                            >
                              {pct}%
                            </button>
                          ))}
                        </div>
                        <input
                          type="number"
                          placeholder="₹ Flat"
                          value={takeawayDiscountRupees}
                          onChange={(e) => {
                            setTakeawayAppliedPromo("");
                            setTakeawayDiscountRupees(e.target.value);
                            setTakeawayDiscountPercent(0);
                          }}
                          className="w-20 px-2 py-0.5 bg-white border border-zinc-200 rounded-lg text-xs font-mono font-bold outline-none focus:border-[#E46254]"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            setTakeawayShowDiscount(false);
                            setTakeawayDiscountPercent(0);
                            setTakeawayDiscountRupees("");
                            setTakeawayAppliedPromo("");
                          }}
                          className="text-[10px] text-zinc-400 hover:text-zinc-700 cursor-pointer"
                        >
                          Reset
                        </button>
                      </div>

                      {promotionsConfig.couponsEnabled && promotionsConfig.coupons.some((c) => c.active) && (
                        <div className="pt-1.5 border-t border-zinc-200/60 flex items-center gap-1.5 flex-wrap">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">Codes:</span>
                          {promotionsConfig.coupons
                            .filter((c) => c.active)
                            .map((cp) => {
                              const evalRes = evaluateCouponDiscount(cp, takeawaySubtotal);
                              const isApplied = takeawayAppliedPromo === cp.code;
                              return (
                                <button
                                  key={cp.id}
                                  type="button"
                                  disabled={!evalRes.valid}
                                  onClick={() => {
                                    if (isApplied) {
                                      setTakeawayAppliedPromo("");
                                      setTakeawayDiscountRupees("");
                                    } else {
                                      setTakeawayAppliedPromo(cp.code);
                                      setTakeawayDiscountPercent(0);
                                      setTakeawayDiscountRupees(String(evalRes.discountAmount));
                                    }
                                  }}
                                  title={
                                    evalRes.valid
                                      ? `${cp.code}: -₹${evalRes.discountAmount}`
                                      : evalRes.reason
                                  }
                                  className={`px-2 py-0.5 rounded-lg text-[10.5px] font-mono font-bold border transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                                    isApplied
                                      ? "bg-zinc-900 text-white border-zinc-900"
                                      : "bg-white text-zinc-700 border-zinc-200 hover:border-[#E46254]/50"
                                  }`}
                                >
                                  {cp.code} · {cp.discountType === "PERCENT" ? `${cp.discountValue}%` : `₹${cp.discountValue}`}
                                </button>
                              );
                            })}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Row 2: Live Total & Breakdown Toggle Bar */}
                  <div className="px-3.5 py-2 rounded-xl bg-zinc-50/60 border border-zinc-100 flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => setShowTakeawayBreakdown((v) => !v)}
                      className="text-[11px] font-semibold text-zinc-500 hover:text-zinc-800 flex items-center gap-1 cursor-pointer"
                    >
                      <span>{showTakeawayBreakdown ? "Hide Taxes" : "Taxes & Breakdown"}</span>
                      <span className="text-[10px] text-zinc-400">({takeawayCart.reduce((s, it) => s + it.quantity, 0)} items)</span>
                    </button>

                    <div className="text-right">
                      <div className="flex items-baseline justify-end gap-1">
                        <span className="text-[11px] font-bold text-zinc-400">Total:</span>
                        <span className="font-mono font-black text-lg text-zinc-900 tracking-tight">₹{takeawayTotal}</span>
                      </div>
                      <span className="text-[9.5px] text-emerald-600 font-medium block -mt-0.5">Taxes included</span>
                    </div>
                  </div>

                  {/* Expandable Tax Breakdown */}
                  {showTakeawayBreakdown && (
                    <div className="p-3 bg-white rounded-xl border border-zinc-100 space-y-1.5 text-[11px] animate-in fade-in duration-150">
                      <div className="flex justify-between text-zinc-500">
                        <span>Items Subtotal:</span>
                        <span className="font-mono text-zinc-700">₹{takeawaySubtotal}</span>
                      </div>
                      {takeawayPackagingAmount > 0 && (
                        <div className="flex justify-between text-zinc-500">
                          <span>Packaging:</span>
                          <span className="font-mono text-zinc-700">+₹{takeawayPackagingAmount}</span>
                        </div>
                      )}
                      {takeawayDiscountAmount > 0 && (
                        <div className="flex justify-between text-emerald-600">
                          <span>Discount:</span>
                          <span className="font-mono">-₹{takeawayDiscountAmount.toFixed(0)}</span>
                        </div>
                      )}
                      {takeawayBillCalc.totalGst > 0 && (
                        <>
                          <div className="flex justify-between text-zinc-500">
                            <span>CGST ({takeawayBillCalc.effectiveCgstRate}%):</span>
                            <span className="font-mono text-zinc-700">₹{takeawayBillCalc.cgstAmount.toFixed(1)}</span>
                          </div>
                          <div className="flex justify-between text-zinc-500">
                            <span>SGST ({takeawayBillCalc.effectiveSgstRate}%):</span>
                            <span className="font-mono text-zinc-700">₹{takeawayBillCalc.sgstAmount.toFixed(1)}</span>
                          </div>
                        </>
                      )}
                      {takeawayBillCalc.roundOff !== 0 && (
                        <div className="flex justify-between text-zinc-400 text-[10px]">
                          <span>Round-off:</span>
                          <span className="font-mono">
                            {takeawayBillCalc.roundOff > 0 ? `+₹${takeawayBillCalc.roundOff}` : `-₹${Math.abs(takeawayBillCalc.roundOff)}`}
                          </span>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Cash Change Indicator if Tender entered */}
                  {takeawayPaymentMethod === "CASH" && cashTenderAmount && cashChangeDue !== null && (
                    <div
                      onClick={() => setShowCashTenderModal(true)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center justify-between cursor-pointer border ${
                        cashChangeDue >= 0
                          ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                          : "bg-red-50 text-red-700 border-red-200"
                      }`}
                    >
                      <span className="text-[11px] font-semibold">
                        Cash: ₹{cashTenderAmount} • {cashChangeDue >= 0 ? "Change to Return:" : "Short:"}
                      </span>
                      <span className="font-mono font-black text-sm">₹{Math.abs(cashChangeDue)}</span>
                    </div>
                  )}

                  {/* Petpooja-style Safe Payment Mode Selector + Pay Later Toggle + Save & Print */}
                  <div className="space-y-2 pt-0.5">
                    {takeawayFlowMode === "PICKUP_QUEUE" && (
                      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-zinc-50 border border-zinc-200/70">
                        <span className="text-[11px] font-bold text-zinc-700">Payment Timing</span>
                        <div className="inline-flex bg-white p-0.5 rounded-lg border border-zinc-200/80">
                          <button
                            type="button"
                            onClick={() => setTakeawayPayLater(false)}
                            className={`px-2.5 py-0.5 rounded-md text-[10.5px] font-bold transition-all cursor-pointer ${
                              !takeawayPayLater
                                ? "bg-zinc-900 text-white shadow-2xs"
                                : "text-zinc-500 hover:text-zinc-800"
                            }`}
                          >
                            Collect Now
                          </button>
                          <button
                            type="button"
                            onClick={() => setTakeawayPayLater(true)}
                            className={`px-2.5 py-0.5 rounded-md text-[10.5px] font-bold transition-all cursor-pointer ${
                              takeawayPayLater
                                ? "bg-amber-500 text-white shadow-2xs"
                                : "text-zinc-500 hover:text-zinc-800"
                            }`}
                          >
                            Pay on Pickup
                          </button>
                        </div>
                      </div>
                    )}

                    {!(takeawayFlowMode === "PICKUP_QUEUE" && takeawayPayLater) && (
                      <>
                        <div className="grid grid-cols-4 gap-1.5">
                          {(
                            [
                              { id: "UPI", label: "UPI" },
                              { id: "CASH", label: "Cash" },
                              { id: "CARD", label: "Card" },
                              { id: "SPLIT", label: "Split" },
                            ] as const
                          ).map((pm) => {
                            const isSelected = takeawayPaymentMethod === pm.id;
                            return (
                              <button
                                key={pm.id}
                                type="button"
                                onClick={() => {
                                  setTakeawayPaymentMethod(pm.id);
                                  if (pm.id !== "CASH") setCashTenderAmount("");
                                  if (pm.id === "SPLIT" && !splitCashAmount && takeawayTotal > 1) {
                                    setSplitCashAmount(String(Math.floor(takeawayTotal / 2)));
                                  }
                                }}
                                className={`py-2 px-2 rounded-xl text-xs font-bold border flex items-center justify-center gap-1 transition-all cursor-pointer ${
                                  isSelected
                                    ? "bg-zinc-900 text-white border-zinc-900 shadow-2xs"
                                    : "bg-zinc-50 text-zinc-600 border-zinc-200 hover:bg-zinc-100 hover:text-zinc-900"
                                }`}
                              >
                                {pm.id === "CARD" && <CreditCard size={12} />}
                                <span>{pm.label}</span>
                              </button>
                            );
                          })}
                        </div>

                        {takeawayPaymentMethod === "SPLIT" && takeawayCart.length > 0 && (
                          <div className="p-2.5 rounded-xl bg-zinc-50 border border-zinc-200/80 grid grid-cols-2 gap-2 animate-in fade-in duration-100">
                            <div>
                              <label className="text-[10px] font-bold text-zinc-500 block mb-0.5">Cash Part (₹)</label>
                              <input
                                type="number"
                                min={1}
                                max={Math.max(1, takeawayTotal - 1)}
                                placeholder="Cash ₹"
                                value={splitCashAmount}
                                onChange={(e) => setSplitCashAmount(e.target.value)}
                                className="w-full px-2.5 py-1.5 bg-white border border-zinc-200 rounded-lg text-xs font-mono font-bold outline-none focus:border-[#E46254]"
                              />
                            </div>
                            <div>
                              <label className="text-[10px] font-bold text-zinc-500 block mb-0.5">UPI Balance (₹)</label>
                              <div className="px-2.5 py-1.5 bg-white border border-zinc-200/70 rounded-lg text-xs font-mono font-black text-emerald-700">
                                ₹{Math.max(0, takeawayTotal - Math.round(Number(splitCashAmount) || 0))}
                              </div>
                            </div>
                          </div>
                        )}
                      </>
                    )}

                    <button
                      type="button"
                      disabled={takeawayCart.length === 0 || isSubmitting}
                      onClick={() => handleCollectAndFireTakeaway()}
                      className={`w-full py-3.5 rounded-2xl font-black text-xs sm:text-sm tracking-wide shadow-xs flex items-center justify-center gap-2 transition-all cursor-pointer ${
                        takeawayCart.length === 0 || isSubmitting
                          ? "bg-zinc-200 text-zinc-400 cursor-not-allowed"
                          : takeawayFlowMode === "PICKUP_QUEUE" && takeawayPayLater
                            ? "bg-amber-600 hover:bg-amber-700 text-white active:scale-[0.99]"
                            : "bg-[#E46254] hover:bg-[#d55345] text-white active:scale-[0.99]"
                      }`}
                    >
                      <Printer size={15} />
                      <span>
                        {takeawayFlowMode === "PICKUP_QUEUE" && takeawayPayLater
                          ? `Fire Token #${currentToken} (Pay on Pickup) · ₹${takeawayTotal}`
                          : `Save & Print Token #${currentToken} · ₹${takeawayTotal}`}
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              /* TAB 2: PICKUP QUEUE (Shown only in Queue Mode) */
              <div className="flex-1 overflow-y-auto p-3.5 space-y-3 slim-scrollbar bg-[#FAF8F7]">
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between px-0.5">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                      Active Pickup Queue ({activeTakeawayOrders.length})
                    </span>
                    {activeTakeawayOrders.length > 0 && (
                      <button
                        type="button"
                        onClick={handleClearOldTakeawayQueue}
                        className="text-[11px] font-bold text-[#E46254] hover:underline cursor-pointer"
                      >
                        Clear Served / Old
                      </button>
                    )}
                  </div>

                  {activeTakeawayOrders.length === 0 ? (
                    <div className="rounded-2xl bg-white border border-zinc-200/80 p-6 flex flex-col items-center justify-center text-center text-zinc-400">
                      <Clock size={18} className="mb-2 text-zinc-400" />
                      <h4 className="font-bold text-xs text-zinc-700">Pickup queue is clear</h4>
                      <p className="text-[11px] text-zinc-400 mt-1">
                        New tokens punched in Queue mode appear here until handed over.
                      </p>
                    </div>
                  ) : (
                    activeTakeawayOrders.map((order) => {
                      const elapsed = Math.max(
                        0,
                        Math.floor((Date.now() - new Date(order.created_at).getTime()) / 60000)
                      );
                      const isReady = ["READY", "SERVED"].includes(order.status as string);
                      const isUnpaid = order.payment_status !== "PAID";
                      const tokenNum = order.table_no.replace("Takeaway", "Token");
                      const parsedTokenInt = parseInt((order.table_no || "").match(/\d+/)?.[0] || "0", 10);
                      const itemsSummary = Array.isArray(order.items_json)
                        ? order.items_json.map((it: any) => `${it.quantity}x ${it.item?.name || it.name}`).join(", ")
                        : "";

                      return (
                        <div
                          key={order.id}
                          className={`p-3.5 rounded-2xl border transition-all space-y-2.5 ${
                            isReady
                              ? "bg-emerald-50/80 border-emerald-300 ring-1 ring-emerald-300/40"
                              : "bg-white border-zinc-200 shadow-2xs"
                          }`}
                        >
                          <div className="flex items-start justify-between">
                            <div>
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-mono font-black text-sm text-zinc-900">
                                  {tokenNum}
                                </span>
                                <span
                                  className={`px-2 py-0.5 rounded text-[10.5px] font-bold ${
                                    isReady
                                      ? "bg-emerald-100 text-emerald-800"
                                      : "bg-amber-100 text-amber-800"
                                  }`}
                                >
                                  {isReady ? "Ready for Pickup" : "Kitchen Preparing"}
                                </span>
                                {isUnpaid && (
                                  <span className="px-2 py-0.5 rounded text-[10px] font-black bg-rose-100 text-rose-800 border border-rose-200">
                                    UNPAID · DUE
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-zinc-500 mt-1 flex items-center gap-1.5">
                                <span>{elapsed}m ago</span>
                                {order.customer_name && <span>· {order.customer_name}</span>}
                                {order.customer_phone && <span className="font-mono text-zinc-400">({order.customer_phone})</span>}
                              </div>
                            </div>

                            <div className="text-right">
                              <span className="font-mono font-bold text-sm text-zinc-900 block">
                                ₹{order.total}
                              </span>
                              <span className={`text-[10px] font-semibold ${isUnpaid ? "text-rose-600" : "text-zinc-500"}`}>
                                {isUnpaid ? "Pay on Pickup" : order.payment_method || "Paid"}
                              </span>
                            </div>
                          </div>

                          {itemsSummary && (
                            <p className="text-[11px] text-zinc-600 line-clamp-2 bg-white/70 p-2 rounded-lg border border-zinc-200/60 font-medium">
                              {itemsSummary}
                            </p>
                          )}

                          <div className="flex items-center gap-2 pt-1 border-t border-zinc-200/60">
                            <button
                              type="button"
                              onClick={() => handleMarkTakeawayHandedOver(order.id, order.table_no)}
                              className={`flex-1 py-2 text-white rounded-xl text-xs font-bold transition-all shadow-2xs flex items-center justify-center gap-1.5 cursor-pointer ${
                                isUnpaid
                                  ? "bg-[#E46254] hover:bg-[#d55345]"
                                  : "bg-emerald-600 hover:bg-emerald-700"
                              }`}
                            >
                              <CheckCircle2 size={13} />
                              <span>{isUnpaid ? `Collect ₹${order.total} & Hand Over` : "Hand Over"}</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => handleReprintTakeawayOrder(order)}
                              className="px-2.5 py-2 bg-white hover:bg-zinc-100 text-zinc-700 border border-zinc-200 rounded-xl text-xs font-bold transition-all shadow-2xs flex items-center justify-center cursor-pointer"
                              title="Reprint Receipt"
                            >
                              <Printer size={13} />
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setCancelTokenReason("Customer changed mind");
                                setCancelTokenModal({ order, token: parsedTokenInt || 0 });
                              }}
                              className="px-2.5 py-2 bg-white hover:bg-rose-50 text-rose-600 border border-rose-200 rounded-xl text-xs font-bold transition-all shadow-2xs flex items-center justify-center cursor-pointer"
                              title="Cancel & Refund Token"
                            >
                              <X size={13} />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ═════════════════════════════════════════════════════════════════ */}
      {/* ── CANCEL / REFUND TAKEAWAY TOKEN MODAL ── */}
      {cancelTokenModal && (
        <div className="fixed inset-0 z-[85] bg-black/40 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-w-sm w-full border border-zinc-200/80 shadow-2xl overflow-hidden p-5 space-y-4 animate-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between pb-2 border-b border-zinc-100">
              <div>
                <h3 className="font-black text-base text-zinc-900 tracking-tight">
                  Cancel Token #{cancelTokenModal.token}
                </h3>
                <p className="text-[11px] text-zinc-500 font-mono">
                  {cancelTokenModal.order.payment_status === "PAID"
                    ? `Paid ₹${cancelTokenModal.order.total} (${cancelTokenModal.order.payment_method || "PAID"}) — Refund logged`
                    : `Unpaid Token · ₹${cancelTokenModal.order.total}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCancelTokenModal(null)}
                className="w-7 h-7 flex items-center justify-center rounded-full hover:bg-zinc-100 text-zinc-400 hover:text-zinc-700 cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>

            <div className="space-y-2">
              <span className="text-[10.5px] font-bold text-zinc-400 uppercase tracking-wider block">
                Select Reason (Recorded in Audit Log)
              </span>
              <div className="flex flex-wrap gap-1.5">
                {[
                  "Customer changed mind",
                  "Wrong item punched",
                  "Kitchen out of stock",
                  "Duplicate token",
                ].map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setCancelTokenReason(r)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${
                      cancelTokenReason === r
                        ? "bg-rose-600 text-white border-rose-600"
                        : "bg-zinc-50 text-zinc-700 border-zinc-200 hover:bg-zinc-100"
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
              <input
                type="text"
                placeholder="Or enter custom reason..."
                value={cancelTokenReason}
                onChange={(e) => setCancelTokenReason(e.target.value)}
                className="w-full px-3 py-2 bg-zinc-50 border border-zinc-200 rounded-xl text-xs font-medium outline-none focus:border-rose-500 focus:bg-white"
              />
            </div>

            <div className="pt-1 flex items-center gap-2">
              <button
                type="button"
                onClick={() => setCancelTokenModal(null)}
                className="flex-1 py-2.5 rounded-xl border border-zinc-200 text-zinc-600 font-bold text-xs hover:bg-zinc-50 cursor-pointer"
              >
                Keep Token
              </button>
              <button
                type="button"
                onClick={handleCancelTakeawayOrder}
                className="flex-2 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-black text-xs shadow-xs cursor-pointer active:scale-98 transition-all"
              >
                {cancelTokenModal.order.payment_status === "PAID"
                  ? `Confirm Cancel & Refund ₹${cancelTokenModal.order.total}`
                  : "Confirm Cancel Token"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── COLLECT PAYMENT ON PICKUP MODAL (PAY-LATER QUEUE TOKENS) ── */}
      {collectQueueModal && (
        <div className="fixed inset-0 z-[85] bg-black/40 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-w-sm w-full border border-zinc-200/80 shadow-2xl overflow-hidden p-5 space-y-4 animate-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between pb-2 border-b border-zinc-100">
              <div>
                <h3 className="font-black text-base text-zinc-900 tracking-tight">
                  Collect Payment & Hand Over
                </h3>
                <p className="text-[11px] text-zinc-500 font-mono">
                  {collectQueueModal.table_no.replace("Takeaway", "Token")} • Due: ₹{collectQueueModal.total}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCollectQueueModal(null)}
                className="w-7 h-7 flex items-center justify-center rounded-full hover:bg-zinc-100 text-zinc-400 hover:text-zinc-700 cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>

            <div className="grid grid-cols-4 gap-1.5">
              {(["UPI", "CASH", "CARD", "SPLIT"] as const).map((pm) => (
                <button
                  key={pm}
                  type="button"
                  onClick={() => {
                    setCollectQueuePayMode(pm);
                    if (pm === "SPLIT" && !collectQueueSplitCash && collectQueueModal.total > 1) {
                      setCollectQueueSplitCash(String(Math.floor(collectQueueModal.total / 2)));
                    }
                  }}
                  className={`py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                    collectQueuePayMode === pm
                      ? "bg-zinc-900 text-white border-zinc-900"
                      : "bg-zinc-50 text-zinc-600 border-zinc-200 hover:bg-zinc-100"
                  }`}
                >
                  {pm}
                </button>
              ))}
            </div>

            {collectQueuePayMode === "SPLIT" && (
              <div className="p-2.5 rounded-xl bg-zinc-50 border border-zinc-200/80 grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[10px] font-bold text-zinc-500 block mb-0.5">Cash Part (₹)</label>
                  <input
                    type="number"
                    min={1}
                    max={Math.max(1, collectQueueModal.total - 1)}
                    value={collectQueueSplitCash}
                    onChange={(e) => setCollectQueueSplitCash(e.target.value)}
                    className="w-full px-2.5 py-1.5 bg-white border border-zinc-200 rounded-lg text-xs font-mono font-bold outline-none focus:border-[#E46254]"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-zinc-500 block mb-0.5">UPI Balance (₹)</label>
                  <div className="px-2.5 py-1.5 bg-white border border-zinc-200/70 rounded-lg text-xs font-mono font-black text-emerald-700">
                    ₹{Math.max(0, collectQueueModal.total - Math.round(Number(collectQueueSplitCash) || 0))}
                  </div>
                </div>
              </div>
            )}

            <div className="pt-1 flex items-center gap-2">
              <button
                type="button"
                onClick={() => setCollectQueueModal(null)}
                className="flex-1 py-2.5 rounded-xl border border-zinc-200 text-zinc-600 font-bold text-xs hover:bg-zinc-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleCollectQueuePaymentAndHandOver}
                className="flex-2 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs shadow-xs cursor-pointer active:scale-98 transition-all"
              >
                Settle ₹{collectQueueModal.total} & Hand Over
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── ZERO-FRICTION CASH TENDER CALCULATOR MODAL (Takeaway & Dine-In) ── */}
      {showCashTenderModal && (() => {
        const isDineCtx = cashTenderContext === "DINE_IN";
        const ctxTotal = isDineCtx ? grandTotal : takeawayTotal;
        const ctxVal = isDineCtx ? dineInCashTender : cashTenderAmount;
        const setCtxVal = isDineCtx ? setDineInCashTender : setCashTenderAmount;
        const ctxParsed = parseFloat(ctxVal);
        const ctxChange = !isNaN(ctxParsed) && ctxParsed > 0 ? Math.round(ctxParsed - ctxTotal) : null;

        return (
          <div className="fixed inset-0 z-[80] bg-black/40 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150">
            <div className="bg-white rounded-3xl max-w-sm w-full border border-zinc-200/80 shadow-2xl overflow-hidden p-5 space-y-4 animate-in zoom-in-95 duration-150">
              {/* Modal Header */}
              <div className="flex items-center justify-between pb-2 border-b border-zinc-100">
                <div>
                  <h3 className="font-black text-base text-zinc-900 tracking-tight">Cash Payment Calculator</h3>
                  <p className="text-[11px] text-zinc-400 font-mono">
                    {isDineCtx ? `${activeTableModal || "Table"}` : `Token #${currentToken}`} • Total Due: ₹{ctxTotal}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCashTenderModal(false)}
                  className="w-7 h-7 flex items-center justify-center rounded-full hover:bg-zinc-100 text-zinc-400 hover:text-zinc-700 cursor-pointer"
                >
                  <X size={15} />
                </button>
              </div>

              {/* Quick Cash Presets */}
              <div className="space-y-1.5">
                <span className="text-[10.5px] font-bold text-zinc-400 uppercase tracking-wider block">
                  Quick Preset Notes
                </span>
                <div className="grid grid-cols-4 gap-1.5">
                  {[
                    ctxTotal,
                    Math.ceil(ctxTotal / 100) * 100,
                    500,
                    2000,
                  ]
                    .filter((v, i, a) => a.indexOf(v) === i && v >= ctxTotal)
                    .map((amount) => (
                      <button
                        key={amount}
                        type="button"
                        onClick={() => setCtxVal(String(amount))}
                        className={`py-2 px-1 rounded-xl text-xs font-mono font-bold border transition-all cursor-pointer text-center ${
                          ctxVal === String(amount)
                            ? "bg-[#E46254] text-white border-[#E46254] shadow-2xs"
                            : "bg-white text-zinc-800 border-zinc-200 hover:bg-zinc-50"
                        }`}
                      >
                        {amount === ctxTotal ? `Exact` : `₹${amount}`}
                      </button>
                    ))}
                </div>
              </div>

              {/* Cash Received Input */}
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-zinc-700">Cash Received from Customer</label>
                <div className="relative">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400 font-mono font-bold text-sm">₹</span>
                  <input
                    type="number"
                    autoFocus
                    placeholder="e.g. 500"
                    value={ctxVal}
                    onChange={(e) => setCtxVal(e.target.value)}
                    className="w-full pl-8 pr-3 py-2.5 bg-zinc-50 border border-zinc-200 rounded-xl text-base font-mono font-black outline-none focus:border-[#E46254] focus:bg-white"
                  />
                </div>
              </div>

              {/* Change to Return Banner */}
              {ctxChange !== null && (
                <div
                  className={`p-3 rounded-2xl text-xs font-bold flex items-center justify-between border ${
                    ctxChange >= 0
                      ? "bg-emerald-50 text-emerald-900 border-emerald-200"
                      : "bg-amber-50 text-amber-900 border-amber-200"
                  }`}
                >
                  <div>
                    <span className="text-[11px] uppercase tracking-wider block">
                      {ctxChange >= 0 ? "Change to Return" : "Short Amount"}
                    </span>
                    <span className="text-[10px] text-zinc-500 font-normal">
                      {ctxChange >= 0 ? "Return this exact balance" : "Customer still owes"}
                    </span>
                  </div>
                  <span className="font-mono text-xl font-black">
                    ₹{Math.abs(ctxChange)}
                  </span>
                </div>
              )}

              {/* Confirm */}
              <div className="pt-2 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowCashTenderModal(false)}
                  className="flex-1 py-2.5 rounded-xl border border-zinc-200 text-zinc-600 font-bold text-xs hover:bg-zinc-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={
                    (isDineCtx ? subtotal === 0 : takeawayCart.length === 0) ||
                    isSubmitting ||
                    (ctxChange !== null && ctxChange < 0)
                  }
                  onClick={() => {
                    setShowCashTenderModal(false);
                    if (!isDineCtx) {
                      handleCollectAndFireTakeaway("CASH");
                    }
                  }}
                  className="flex-2 py-2.5 rounded-xl bg-[#E46254] hover:bg-[#d55345] disabled:opacity-40 text-white font-black text-xs shadow-xs cursor-pointer active:scale-98 transition-all"
                >
                  {isDineCtx ? "Apply Cash Tender" : "Confirm & Fire Token"}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ── FULL-SCREEN TABLE COMMAND STATION MODAL ── */}
      {/* ═════════════════════════════════════════════════════════════════ */}
      {activeTableModal && (
        <div className="fixed inset-0 z-50 bg-white text-zinc-900 flex flex-col animate-in fade-in duration-100">
          
          {/* 1. Command Station Header Deck (Luxury Architectural Minimalist) */}
          <div className="h-16 bg-white backdrop-blur-2xl border-b border-zinc-100 px-4 sm:px-6 flex items-center justify-between shrink-0">
            
            {/* Left: Back button + Table identification with typography luxury */}
            <div className="flex items-center gap-3 sm:gap-4">
              <button
                type="button"
                onClick={() => setActiveTableModal(null)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-zinc-50 hover:bg-[#E46254]/10 text-zinc-600 hover:text-[#E46254] text-xs font-bold transition-all cursor-pointer border border-zinc-200/60 active:scale-95 shadow-2xs"
                title="Return to floor overview (Esc)"
              >
                <ChevronLeft size={15} />
                <span>Floor</span>
              </button>

              <div className="h-5 w-px bg-zinc-200/60" />

              <div className="flex items-center gap-2.5">
                <span className="text-lg sm:text-xl font-black text-zinc-900 tracking-tight">
                  {activeTableModal}
                </span>

                <div className="flex items-center gap-1.5">
                  {isTablePaid ? (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[11px] font-bold border border-emerald-200/70">
                      <CheckCircle2 size={11} />
                      <span>Paid · Still Seated</span>
                    </span>
                  ) : !isVacantTable ? (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#E46254]/10 text-[#E46254] text-[11px] font-bold border border-[#E46254]/20 shadow-2xs">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#E46254] animate-pulse" />
                      <span>Active • Round {activeSession?.rounds.length}</span>
                    </span>
                  ) : (
                    <span className="px-2.5 py-0.5 rounded-full bg-zinc-100 text-zinc-500 text-[11px] font-semibold border border-zinc-200/60">
                      Vacant Table
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Right: Operational Info (Clean Pills) */}
            <div className="flex items-center gap-2 sm:gap-3 text-xs font-medium">
              {!isVacantTable && activeSession?.firstOrderAt && (
                <div className="hidden sm:flex items-center gap-1.5 text-zinc-500 bg-zinc-50 px-3 py-1 rounded-full border border-zinc-200/60 font-mono text-[11.5px]">
                  <Clock size={12} className="text-[#E46254]" />
                  <span>{Math.max(0, Math.floor((Date.now() - new Date(activeSession.firstOrderAt).getTime()) / 60000))}m seated</span>
                </div>
              )}

              {/* Table PIN Badge */}
              <div className="flex items-center gap-1.5 bg-[#E46254]/5 border border-[#E46254]/15 px-3 py-1 rounded-full">
                <span className="text-[11px] text-[#E46254] font-semibold">PIN:</span>
                <span className="font-mono font-bold text-zinc-900 text-xs tracking-wider">{currentTablePin}</span>
                <button
                  type="button"
                  onClick={() => handleCopyPin(currentTablePin)}
                  className="p-0.5 text-zinc-400 hover:text-[#E46254] cursor-pointer transition-colors"
                  title="Copy Table PIN"
                >
                  <Copy size={11} />
                </button>
              </div>

              {/* Guest CRM + Pax Button */}
              <button
                type="button"
                onClick={() => setIsGuestInfoModalOpen(true)}
                className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-white hover:bg-zinc-50 text-zinc-600 hover:text-zinc-900 text-xs font-semibold border border-zinc-200/70 transition-all cursor-pointer shadow-2xs"
                title="Edit Guest Name / Phone / Pax"
              >
                <Users size={12} className="text-[#E46254]" />
                <span className="font-mono font-bold text-zinc-800">{dineInPax}P</span>
                <span className="text-zinc-300">·</span>
                <span className="truncate max-w-[110px]">{manualCustomerName || activeSession?.customerName || "Guest"}</span>
                {(manualB2bGstin || activeSession?.b2bGstin) && (
                  <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[9.5px] font-bold">
                    B2B
                  </span>
                )}
              </button>

              {!isVacantTable && (
                <button
                  type="button"
                  onClick={() => setIsTransferModalOpen(true)}
                  className="flex items-center gap-1 px-3 py-1 rounded-full bg-white hover:bg-[#E46254]/10 text-zinc-700 hover:text-[#E46254] text-xs font-semibold transition-all cursor-pointer border border-zinc-200/70 shadow-2xs"
                  title="Transfer orders to another table"
                >
                  <ArrowRightLeft size={12} className="text-[#E46254]" />
                  <span>Transfer</span>
                </button>
              )}
            </div>
          </div>

          {/* 2. Command Station Body: ITEMS/MENU ON LEFT (64%), TICKET ON RIGHT (36%) */}
          <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
            
            {/* ── LEFT PANEL (64%): High-Speed Menu Catalog ── */}
            <div className="w-full lg:w-[64%] flex flex-col border-r border-zinc-200/80 bg-[#FAF8F7] overflow-hidden">
              
              {/* Top Search Bar + Veg Toggle */}
              <div className="bg-white border-b border-zinc-200/80 shrink-0">
                {/* Search Row + Veg Filter Toggle */}
                <div className="px-4 py-3 flex items-center gap-2">
                  <div className="relative flex-1">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" size={13} />
                    <input
                      ref={dineInSearchInputRef}
                      type="text"
                      placeholder="Search dish, #12, or '2 MT' + Enter (Press '/' to focus)..."
                      value={dishSearchQuery}
                      onChange={(e) => setDishSearchQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleCatalogSearchEnter("DINE_IN");
                        }
                      }}
                      className="w-full pl-8 pr-16 py-1.5 bg-zinc-50 border border-zinc-200/70 rounded-xl text-xs font-medium outline-none focus:border-[#E46254]/60 focus:bg-white text-zinc-900 transition-all placeholder-zinc-400"
                    />
                    <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1">
                      {dishSearchQuery && (
                        <span className="hidden sm:inline text-[10px] font-mono text-zinc-400 bg-white px-1 py-0.2 rounded border border-zinc-200">
                          ↵ Add
                        </span>
                      )}
                      {dishSearchQuery && (
                        <button
                          type="button"
                          onClick={() => setDishSearchQuery("")}
                          className="text-zinc-400 hover:text-zinc-600 cursor-pointer"
                        >
                          <X size={11} />
                        </button>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setDineInVegOnly((v) => !v)}
                    className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border flex items-center gap-1.5 transition-all cursor-pointer shrink-0 ${
                      dineInVegOnly
                        ? "bg-emerald-50 text-emerald-700 border-emerald-300 shadow-2xs"
                        : "bg-zinc-50 text-zinc-600 border-zinc-200/80 hover:bg-zinc-100"
                    }`}
                    title="Filter Veg dishes only"
                  >
                    <span className={`w-2 h-2 rounded-sm border-[1.5px] ${dineInVegOnly ? "border-emerald-600 bg-emerald-500" : "border-emerald-500 bg-emerald-50"}`} />
                    <span>Veg Only</span>
                  </button>
                </div>
              </div>

              {/* Category Rail (Left) + High-Speed 3-Column Food Catalog Grid (Right) */}
              <div className="flex-1 flex flex-col md:flex-row min-h-0 overflow-hidden">
                {renderCatalogCategoryMobileStrip("dinein-category-scroll")}
                {renderCatalogCategorySidebar()}

                <div className="flex-1 overflow-y-auto p-3.5 sm:p-4 slim-scrollbar">
                  {filteredCatalog.length === 0 ? (
                    <div className="h-48 flex flex-col items-center justify-center text-zinc-400 text-center">
                      <UtensilsCrossed size={20} className="mb-2 opacity-50" />
                      <p className="text-xs font-medium">No dishes found matching search</p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {filteredCatalog.map((dish) => {
                      const hasPortions = Boolean(
                        dish.variantsConfig?.hasPortions &&
                        dish.variantsConfig.portions &&
                        dish.variantsConfig.portions.length > 0
                      );
                      const portions = hasPortions ? dish.variantsConfig!.portions : [];
                      const hasAddons = Boolean(dish.variantsConfig?.hasAddons);

                      const cartMatches = manualCart.filter((c) => c.dishId === dish.id || c.name === dish.name);
                      const totalSelectedQty = cartMatches.reduce((s, it) => s + it.quantity, 0);
                      const firstCartItem = cartMatches[0];
                      const shortMeta = menuShortCodes.get(dish.id);

                      return (
                        <div
                          key={dish.id}
                          onClick={() => {
                            if (!hasPortions) handleIncrementDish(dish);
                          }}
                          className={`rounded-2xl p-3.5 border transition-all flex flex-col justify-between group shadow-2xs ${
                            !hasPortions ? "cursor-pointer active:scale-[0.985]" : ""
                          } ${
                            totalSelectedQty > 0
                              ? "bg-white border-[#E46254]/50 shadow-sm shadow-[#E46254]/10 ring-1 ring-[#E46254]/25"
                              : "bg-white border-zinc-200/70 hover:border-[#E46254]/30 hover:shadow-md"
                          }`}
                        >
                          {/* Card Header: Veg dot + Clean Title & Optional Short Code */}
                          <div className="flex items-start gap-2 mb-2.5">
                            <span
                              className={`mt-1 w-2.5 h-2.5 rounded-sm border-[1.5px] shrink-0 ${
                                dish.is_veg
                                  ? "border-emerald-500 bg-emerald-50"
                                  : "border-rose-500 bg-rose-50"
                              }`}
                            />
                            <div className="flex-1 min-w-0">
                              <span
                                title={dish.name}
                                className="font-semibold text-[13px] text-zinc-900 group-hover:text-[#E46254] transition-colors leading-snug line-clamp-2 break-words block"
                              >
                                {dish.name}
                              </span>
                              {(selectedDrawerCat === "ALL" || shortMeta) && (
                                <div className="flex items-center gap-1.5 mt-1">
                                  {selectedDrawerCat === "ALL" && (
                                    <span className="text-[10.5px] text-zinc-400 font-medium truncate">
                                      {dish.category}
                                    </span>
                                  )}
                                  {shortMeta && (
                                    <span className="text-[10px] font-mono font-semibold text-zinc-400 bg-zinc-100 px-1.5 py-0.2 rounded shrink-0">
                                      #{shortMeta.indexNum}·{shortMeta.code}
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Bottom: Price + Stepper or Add Button */}
                          <div className="mt-auto pt-1">
                            {hasPortions ? (
                              <div className="space-y-1.5">
                                <div className="grid grid-cols-2 gap-1">
                                  {portions.map((portion, pIdx) => (
                                    <button
                                      key={portion.name || pIdx}
                                      type="button"
                                      onClick={() => handleQuickAddPortion(dish, portion)}
                                      className="py-1.5 px-2 rounded-xl bg-white hover:bg-[#E46254] hover:text-white text-zinc-800 text-[10.5px] font-bold border border-zinc-200/80 transition-colors flex items-center justify-between cursor-pointer shadow-2xs"
                                    >
                                      <span className="truncate">{portion.name}</span>
                                      <span className="font-mono text-[10.5px] ml-1">₹{portion.price}</span>
                                    </button>
                                  ))}
                                </div>

                                {hasAddons && (
                                  <button
                                    type="button"
                                    onClick={() => handleOpenCustomizer(dish)}
                                    className="w-full text-[10px] font-bold text-[#E46254] hover:underline text-center py-0.5 cursor-pointer block"
                                  >
                                    + Addons
                                  </button>
                                )}
                              </div>
                            ) : (
                              /* Standard Dish with Single Price */
                              <div className="flex items-center justify-between gap-1">
                                <span className="font-mono font-bold text-[14.5px] text-zinc-900 tracking-tight tabular-nums">
                                  ₹{dish.base_price}
                                </span>

                                <div className="flex items-center gap-1">
                                  {hasAddons && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleOpenCustomizer(dish);
                                      }}
                                      className="px-1.5 py-0.5 rounded-lg bg-zinc-100/80 hover:bg-zinc-200 text-zinc-600 text-[10px] font-bold cursor-pointer transition-colors"
                                      title="Customise addons"
                                    >
                                      Addons
                                    </button>
                                  )}

                                  {totalSelectedQty > 0 ? (
                                    /* Aesthetic - 1 + Stepper directly on card (Gradual 1 2 3 4 5...) */
                                    <div className="flex items-center bg-[#E46254] text-white rounded-xl shadow-xs p-0.5 animate-in zoom-in-95 duration-150">
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          handleDecrementDish(dish);
                                        }}
                                        className="w-5 h-5 flex items-center justify-center hover:bg-black/20 rounded-lg transition-colors cursor-pointer active:scale-90"
                                        title="Decrease"
                                      >
                                        <Minus size={11} strokeWidth={3} />
                                      </button>
                                      <span className="w-5 text-center font-mono font-black text-xs">
                                        {totalSelectedQty}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          handleIncrementDish(dish);
                                        }}
                                        className="w-5 h-5 flex items-center justify-center hover:bg-black/20 rounded-lg transition-colors cursor-pointer active:scale-90"
                                        title="Increase"
                                      >
                                        <Plus size={11} strokeWidth={3} />
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleIncrementDish(dish);
                                      }}
                                      className="h-7 px-2.5 rounded-xl bg-[#E46254]/10 hover:bg-[#E46254] text-[#E46254] hover:text-white border border-[#E46254]/25 hover:border-[#E46254] flex items-center justify-center gap-1 font-bold text-xs transition-all cursor-pointer shadow-2xs active:scale-95"
                                      title="Add to Ticket"
                                    >
                                      <Plus size={12} strokeWidth={3} />
                                      <span>Add</span>
                                    </button>
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
                </div>
              </div>
            </div>

            {/* ── RIGHT PANEL (36%): Table Ticket, Unfired Batch, Rounds & Payment / Settle Button ── */}
            <div className="w-full lg:w-[36%] flex flex-col bg-white border-l border-zinc-100 overflow-hidden">
              <div className="flex-1 overflow-y-auto p-4 space-y-3.5 slim-scrollbar">
                
                {/* Header status bar */}
                <div className="flex items-center justify-between pb-3">
                  <div>
                    <h3 className="text-sm font-black text-zinc-900 tracking-tight">Ticket</h3>
                    <p className="text-[11px] text-zinc-400 mt-0.5">
                      {!isVacantTable
                        ? `${activeSession?.rounds.length} ${activeSession?.rounds.length === 1 ? 'round' : 'rounds'} fired`
                        : "Vacant — add dishes to start"}
                    </p>
                  </div>
                  {!isVacantTable && (
                    <div className="text-right">
                      <span className="font-mono font-black text-base text-zinc-900">₹{grandTotal}</span>
                      <p className="text-[10px] text-zinc-400 mt-0.5">incl. taxes</p>
                    </div>
                  )}
                </div>

                {/* 1. CURRENT UNFIRED STAGED ITEMS (At the top of ticket) */}
                {manualCart.length > 0 && (
                  <div className="bg-[#FAF8F7] border-2 border-dashed border-[#E46254]/40 rounded-2xl p-3.5 space-y-2.5 animate-in fade-in zoom-in-95 duration-100">
                    <div className="flex items-center justify-between pb-1.5 border-b border-[#E46254]/15">
                      <div className="flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full bg-[#E46254]" />
                        <span className="font-bold text-xs text-[#C2410C] uppercase tracking-wide">
                          Unfired Round #{(activeSession?.rounds.length || 0) + 1}
                        </span>
                        <span className="text-[11px] text-zinc-400">({manualCart.reduce((s, it) => s + it.quantity, 0)} items)</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setManualCart([])}
                        className="text-[11px] text-zinc-400 hover:text-rose-600 font-medium cursor-pointer"
                      >
                        Clear
                      </button>
                    </div>

                    <div className="space-y-1.5">
                      {manualCart.map((it) => {
                        const isInlineNoteOpen = editingManualNoteId === it.id;
                        return (
                          <div key={it.id} className="py-1.5 px-2 rounded-xl bg-white/75 hover:bg-white transition-colors space-y-1.5">
                            <div className="flex items-center justify-between text-xs">
                              <div className="flex items-start gap-2 flex-1 pr-2 min-w-0">
                                <span className="font-mono font-bold text-[#E46254] w-5 shrink-0 mt-0.5">
                                  {it.quantity}×
                                </span>
                                <div className="min-w-0">
                                  <span className="font-semibold text-zinc-900 block leading-tight truncate">{it.name}</span>
                                  {it.notes && !isInlineNoteOpen && (
                                    <span className="text-[10px] text-[#C2410C] font-medium block mt-0.5 truncate max-w-[190px]">
                                      {it.notes}
                                    </span>
                                  )}
                                  <span className="text-[10px] text-zinc-400 font-mono">₹{it.price} each</span>
                                </div>
                              </div>

                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => setEditingManualNoteId(isInlineNoteOpen ? null : it.id)}
                                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold border transition-colors cursor-pointer ${
                                    isInlineNoteOpen || it.notes
                                      ? "bg-amber-50 text-amber-800 border-amber-300"
                                      : "bg-white text-zinc-500 border-zinc-200 hover:text-zinc-800"
                                  }`}
                                  title="Quick inline note (e.g. less spicy)"
                                >
                                  Note
                                </button>

                                <div className="flex items-center bg-white rounded-lg border border-zinc-200">
                                  <button
                                    type="button"
                                    onClick={() => updateManualQty(it.id, -1)}
                                    className="w-5 h-5 flex items-center justify-center text-zinc-600 hover:text-black cursor-pointer"
                                  >
                                    <Minus size={10} />
                                  </button>
                                  <span className="w-4 text-center font-mono font-bold text-xs">
                                    {it.quantity}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => updateManualQty(it.id, 1)}
                                    className="w-5 h-5 flex items-center justify-center text-zinc-600 hover:text-black cursor-pointer"
                                  >
                                    <Plus size={10} />
                                  </button>
                                </div>

                                <span className="w-11 text-right font-mono font-bold text-zinc-900 tabular-nums text-xs">
                                  ₹{it.price * it.quantity}
                                </span>

                                {/* Full customizer modal (portions/addons) */}
                                <button
                                  type="button"
                                  onClick={() => handleEditManualCartItem(it)}
                                  className="text-zinc-400 hover:text-zinc-700 p-1 cursor-pointer"
                                  title="Edit portion, addons, or notes"
                                >
                                  <Pencil size={11} />
                                </button>

                                <button
                                  type="button"
                                  onClick={() => setManualCart((prev) => prev.filter((i) => i.id !== it.id))}
                                  className="text-zinc-300 hover:text-rose-600 p-1 cursor-pointer"
                                  title="Remove item"
                                >
                                  <Trash2 size={11} />
                                </button>
                              </div>
                            </div>

                            {isInlineNoteOpen && (
                              <div className="pt-1 border-t border-zinc-100 space-y-1">
                                <div className="flex items-center gap-1 flex-wrap">
                                  {["Less spicy", "No onion/garlic", "Extra crispy", "Pack separate"].map((chip) => (
                                    <button
                                      key={chip}
                                      type="button"
                                      onClick={() => {
                                        const cur = (it.notes || "").trim();
                                        const next = cur
                                          ? cur.toLowerCase().includes(chip.toLowerCase())
                                            ? cur
                                            : `${cur}, ${chip}`
                                          : chip;
                                        handleUpdateManualItemNote(it.id, next);
                                      }}
                                      className="px-1.5 py-0.5 rounded bg-zinc-100 hover:bg-amber-50 hover:text-amber-900 text-zinc-600 text-[10px] font-semibold cursor-pointer"
                                    >
                                      + {chip}
                                    </button>
                                  ))}
                                </div>
                                <div className="flex items-center gap-1.5">
                                  <input
                                    type="text"
                                    autoFocus
                                    placeholder="Quick cooking note..."
                                    value={it.notes || ""}
                                    onChange={(e) => handleUpdateManualItemNote(it.id, e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter") {
                                        e.preventDefault();
                                        setEditingManualNoteId(null);
                                      }
                                    }}
                                    className="flex-1 px-2 py-1 bg-zinc-50 border border-zinc-200 rounded-lg text-[11px] outline-none focus:border-[#E46254]"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => setEditingManualNoteId(null)}
                                    className="px-2 py-1 rounded-lg bg-zinc-900 text-white text-[10px] font-bold cursor-pointer"
                                  >
                                    Done
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {/* Batch Instructions & Fire Button */}
                    <div className="pt-2 border-t border-[#E46254]/15 space-y-2">
                      <input
                        type="text"
                        placeholder="Kitchen notes (e.g. Serve starters first)..."
                        value={batchNote}
                        onChange={(e) => setBatchNote(e.target.value)}
                        className="w-full px-3 py-1.5 bg-white border border-zinc-200 rounded-xl text-xs font-medium outline-none focus:border-[#E46254]"
                      />

                      <button
                        type="button"
                        disabled={isSubmitting}
                        onClick={handleSendManualKOT}
                        className="w-full py-2.5 px-4 bg-[#E46254] hover:bg-[#d55345] disabled:opacity-40 text-white font-bold text-xs rounded-xl shadow-xs flex items-center justify-center gap-2 cursor-pointer transition-all"
                      >
                        <Send size={13} />
                        <span>
                          Fire Round #{(activeSession?.rounds.length || 0) + 1} to Kitchen (₹{manualCart.reduce((s, it) => s + it.price * it.quantity, 0)})
                        </span>
                      </button>
                    </div>
                  </div>
                )}

                {/* 2. CHRONOLOGICAL FIRED ROUNDS STREAM (Latest Round on Top) */}
                {activeSession && activeSession.rounds.length > 0 ? (
                  <div className="space-y-3">
                    {activeSession.rounds.map((round, roundIdx) => {
                    const isNewest = roundIdx === 0;
                    const isHighlighted = highlightRoundId === round.orderId;
                    return (
                      <div
                        key={round.orderId}
                        ref={isNewest ? newestRoundRef : undefined}
                        className={`rounded-2xl p-3.5 space-y-2.5 transition-all duration-500 relative ${
                          isHighlighted
                            ? "bg-gradient-to-br from-amber-50/70 via-white to-[#E46254]/5 border-2 border-[#E46254] shadow-lg shadow-[#E46254]/15 ring-4 ring-[#E46254]/20 scale-[1.01]"
                            : "bg-white border border-zinc-200/70 shadow-2xs hover:border-zinc-300"
                        }`}
                      >
                        {/* Round Header */}
                        <div className="flex items-center justify-between text-xs pb-1 gap-2">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-black text-zinc-900 font-mono text-xs">
                              Round #{round.roundNumber}
                            </span>
                            {round.status === "NEW" ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#E46254]/10 text-[#E46254] border border-[#E46254]/20 text-[10px] font-bold">
                                <span className="w-1.5 h-1.5 rounded-full bg-[#E46254] animate-pulse" />
                                <span>Pending</span>
                              </span>
                            ) : isHighlighted ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#E46254] text-white text-[10px] font-black tracking-wide animate-pulse shadow-xs">
                                <Sparkles size={10} />
                                <span>NEW ROUND</span>
                              </span>
                            ) : null}
                            {(() => {
                              const roundGeoBadge = formatGeoBadgeForStaff(round.note, geoFenceRadiusMeters);
                              if (!roundGeoBadge) return null;
                              return (
                                <span
                                  title={roundGeoBadge.detailText}
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-bold ${
                                    roundGeoBadge.tone === "rose"
                                      ? "bg-rose-50 text-rose-700 border-rose-200"
                                      : roundGeoBadge.tone === "amber"
                                      ? "bg-amber-50 text-amber-800 border-amber-200"
                                      : "bg-emerald-50 text-emerald-700 border-emerald-200"
                                  }`}
                                >
                                  <MapPin size={10} />
                                  <span>{roundGeoBadge.shortLabel}</span>
                                </span>
                              );
                            })()}
                            <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border flex items-center gap-1 ${
                              round.source === "STAFF"
                                ? "bg-blue-50 text-blue-700 border-blue-200"
                                : round.source === "CAPTAIN"
                                ? "bg-purple-50 text-purple-700 border-purple-200"
                                : "bg-orange-50 text-orange-700 border-orange-200"
                            }`}>
                              {round.source === "STAFF" ? (
                                <>
                                  <span className="w-1.5 h-1.5 rounded-full bg-blue-500 inline-block" />
                                  <span>POS Counter</span>
                                </>
                              ) : round.source === "CAPTAIN" ? (
                                <>
                                  <span className="w-1.5 h-1.5 rounded-full bg-purple-500 inline-block" />
                                  <span>Captain App</span>
                                </>
                              ) : (
                                <>
                                  <span className="w-1.5 h-1.5 rounded-full bg-orange-500 inline-block" />
                                  <span>Customer QR</span>
                                </>
                              )}
                            </span>
                            <span className="text-[10px] text-zinc-400">
                              {new Date(round.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                            </span>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {round.status === "NEW" ? (
                              <>
                                <button
                                  type="button"
                                  disabled={isSubmitting}
                                  onClick={() => handleApproveOrder(round.orderId, round.roundNumber)}
                                  className="px-3 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-all active:scale-95 shadow-2xs"
                                  title="Confirm order & print KOT"
                                >
                                  <Check size={11} strokeWidth={2.5} />
                                  <span>Confirm</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={isSubmitting}
                                  onClick={() => {
                                    const matchedOrd = activeOrders.find((o) => o.id === round.orderId);
                                    if (matchedOrd) {
                                      setRejectOrderReason("Wrong table / unverified");
                                      setRejectOrderModal(matchedOrd);
                                    }
                                  }}
                                  className="p-1 rounded-lg text-zinc-400 hover:text-rose-600 hover:bg-rose-50 border border-transparent hover:border-rose-200 transition-colors cursor-pointer"
                                  title="Decline unconfirmed order"
                                >
                                  <X size={12} />
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleReprintKOT(round)}
                                  className="px-2 py-1 rounded-lg text-[11px] font-semibold text-zinc-600 bg-white hover:bg-zinc-50 border border-zinc-200 flex items-center gap-1 cursor-pointer transition-colors shadow-2xs"
                                  title="Reprint KOT"
                                >
                                  <Printer size={11} />
                                  <span>KOT</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setVoidRoundReason("Wrong round punched");
                                    setVoidRoundModal(round);
                                  }}
                                  className="p-1 rounded-lg text-zinc-400 hover:text-rose-600 hover:bg-rose-50 border border-transparent hover:border-rose-200 transition-colors cursor-pointer"
                                  title="Void entire round (Audit logged)"
                                >
                                  <X size={12} />
                                </button>
                              </>
                            )}
                          </div>
                        </div>

                        {/* Round Items with Clean Edit & Remove controls */}
                        <div className="space-y-1.5">
                          {round.items.map((it) => (
                            <div
                              key={it.itemIndex}
                              className="py-2 px-3 rounded-xl bg-white hover:bg-zinc-50 border border-zinc-100 flex items-center justify-between text-xs transition-all shadow-2xs"
                            >
                              <div className="flex items-start gap-2.5 flex-1 pr-2 min-w-0">
                                <span className="font-mono font-black text-[#E46254] bg-[#E46254]/10 border border-[#E46254]/20 px-1.5 py-0.5 rounded-md text-[11px] shrink-0 mt-0.5">
                                  {it.quantity}×
                                </span>
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-bold text-zinc-900 leading-snug truncate" title={it.name}>{it.name}</span>
                                  </div>
                                  {it.notes && (
                                    <span className="text-[10.5px] text-[#C2410C] mt-0.5 block font-medium truncate max-w-[200px]">
                                      {it.notes}
                                    </span>
                                  )}
                                </div>
                              </div>

                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => handleRepeatFiredItem(it)}
                                  className="px-1.5 py-0.5 rounded-md bg-zinc-100 hover:bg-[#E46254] text-zinc-700 hover:text-white text-[10px] font-bold transition-colors cursor-pointer"
                                  title="Repeat +1 into Unfired Round"
                                >
                                  +1
                                </button>

                                <span className="font-bold font-mono tabular-nums text-zinc-900 text-xs mx-0.5">
                                  ₹{it.price * it.quantity}
                                </span>

                                {/* Clean Edit Button: Adjust quantity, portion, addons, or notes */}
                                <button
                                  type="button"
                                  onClick={() => handleOpenEditRoundItem(round, it)}
                                  className="p-1 rounded-lg text-zinc-400 hover:text-zinc-800 hover:bg-zinc-200/60 transition-colors cursor-pointer"
                                  title="Edit dish portion, addons, or notes"
                                >
                                  <Pencil size={11.5} />
                                </button>

                                {/* Clean Remove Button */}
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleRemoveRoundItem(round.orderId, it.itemIndex, it.name, round.roundNumber)
                                  }
                                  className="p-1 rounded-lg text-zinc-300 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                                  title="Remove dish from this round"
                                >
                                  <Trash2 size={11.5} />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                  </div>
                ) : manualCart.length === 0 ? (
                  <div className="p-8 bg-zinc-50/40 rounded-2xl border border-dashed border-zinc-200/70 text-center space-y-2">
                    <div className="w-10 h-10 rounded-2xl bg-[#E46254]/10 text-[#E46254] flex items-center justify-center mx-auto mb-1">
                      <UtensilsCrossed size={18} />
                    </div>
                    <p className="text-xs font-bold text-zinc-800">Table is vacant</p>
                    <p className="text-[11.5px] text-zinc-500 max-w-xs mx-auto leading-relaxed">
                      Select dishes from the menu on the left to start this table and fire Round #1.
                    </p>
                  </div>
                ) : null}
              </div>

              {/* ── DOCKED BILL SUMMARY, PAYMENT MODES & 2-STAGE SETTLE DOCK ── */}
              <div className="p-3.5 bg-white border-t border-zinc-200/80 space-y-2.5 shrink-0">
                {subtotal > 0 && (
                  <div className="rounded-2xl border border-zinc-200/80 bg-zinc-50/40 overflow-hidden text-xs">
                    {/* Compact Summary Bar — Always Visible Without Scrolling */}
                    <div className="px-3 py-2 flex items-center justify-between gap-2 bg-white">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <button
                          type="button"
                          onClick={() => setShowBillBreakdown((v) => !v)}
                          className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-zinc-50 hover:bg-[#E46254]/5 text-zinc-700 hover:text-[#E46254] text-[11px] font-bold border border-zinc-200/80 cursor-pointer transition-all"
                        >
                          <span>{showBillBreakdown ? "Hide Taxes" : "Taxes"}</span>
                          <span className="text-[10px] text-zinc-400 font-mono">({activeSession?.allItems?.length || 0})</span>
                        </button>

                        {effectiveDiscount > 0 || isComplimentaryNC ? (
                          <div className="flex items-center gap-1 text-emerald-700 font-bold text-[10.5px] bg-emerald-50 px-2 py-1 rounded-full border border-emerald-200/80">
                            <Tag size={10} />
                            <span>{isComplimentaryNC ? "NC (100%)" : `-₹${effectiveDiscount.toFixed(0)}`}</span>
                            <button
                              type="button"
                              onClick={() => {
                                setIsComplimentaryNC(false);
                                setDiscountPercent(0);
                                setCustomDiscountRupees("");
                                setDineInAppliedPromo("");
                                setShowDiscountControls(false);
                              }}
                              className="text-[10px] text-zinc-400 hover:text-rose-600 ml-0.5 cursor-pointer"
                            >
                              ✕
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setShowDiscountControls((v) => !v)}
                            className="text-[11px] text-zinc-500 hover:text-[#E46254] flex items-center gap-1 cursor-pointer font-bold px-2 py-1 rounded-full hover:bg-[#E46254]/5 transition-colors"
                          >
                            <Tag size={10} />
                            <span>+ Discount</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            setSplitBillMode("EQUAL");
                            setSplitBillWays(2);
                            setSplitSelectedItemKeys(new Set());
                            setIsSplitBillModalOpen(true);
                          }}
                          className="px-2 py-1 rounded-full bg-zinc-50 hover:bg-zinc-100 text-zinc-700 text-[10.5px] font-bold border border-zinc-200/80 cursor-pointer transition-colors"
                          title="Split bill equally or by items"
                        >
                          Split
                        </button>
                      </div>

                      <div className="text-right shrink-0">
                        <div className="flex items-baseline justify-end gap-1">
                          <span className="text-[10.5px] font-bold text-zinc-400 uppercase">Total</span>
                          <span className="font-mono font-black text-base text-zinc-900 tracking-tight">₹{grandTotal}</span>
                        </div>
                      </div>
                    </div>

                    {/* Discount & 100% NC Popdown */}
                    {showDiscountControls && (
                      <div className="px-3 py-2.5 bg-zinc-50/70 border-t border-zinc-100 space-y-2 animate-in fade-in duration-150">
                        <div className="flex items-center justify-between text-zinc-700 text-[11px]">
                          <span className="font-bold">Bill Discount / Complimentary</span>
                          <button
                            type="button"
                            onClick={() => setShowDiscountControls(false)}
                            className="text-zinc-400 hover:text-zinc-700 text-[10px] font-semibold cursor-pointer"
                          >
                            Close
                          </button>
                        </div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {[5, 10, 15, 20].map((pct) => (
                            <button
                              key={pct}
                              type="button"
                              onClick={() => {
                                setIsComplimentaryNC(false);
                                setDineInAppliedPromo("");
                                setDiscountPercent(pct);
                                setCustomDiscountRupees("");
                              }}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer transition-all ${
                                !isComplimentaryNC && !dineInAppliedPromo && discountPercent === pct && !customDiscountRupees
                                  ? "bg-[#E46254] text-white border-[#E46254]"
                                  : "bg-white text-zinc-700 border-zinc-200 hover:border-[#E46254]/40"
                              }`}
                            >
                              {pct}%
                            </button>
                          ))}
                          <input
                            type="number"
                            placeholder="Flat ₹"
                            value={customDiscountRupees}
                            onChange={(e) => {
                              setIsComplimentaryNC(false);
                              setDineInAppliedPromo("");
                              setCustomDiscountRupees(e.target.value);
                              setDiscountPercent(0);
                            }}
                            className="w-20 px-2 py-1 bg-white border border-zinc-200 rounded-lg text-xs font-mono font-bold outline-none focus:border-[#E46254]"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              setIsComplimentaryNC((v) => !v);
                              setDineInAppliedPromo("");
                              setDiscountPercent(0);
                              setCustomDiscountRupees("");
                            }}
                            className={`px-2 py-1 rounded-lg text-[10.5px] font-bold border cursor-pointer transition-all ${
                              isComplimentaryNC
                                ? "bg-emerald-600 text-white border-emerald-600"
                                : "bg-white text-zinc-600 border-zinc-200 hover:bg-emerald-50 hover:text-emerald-700"
                            }`}
                            title="Mark table 100% Complimentary / No Charge"
                          >
                            100% NC
                          </button>
                        </div>

                        {promotionsConfig.couponsEnabled && promotionsConfig.coupons.some((c) => c.active) && (
                          <div className="pt-1.5 border-t border-zinc-200/60 flex items-center gap-1.5 flex-wrap">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">Promo Codes:</span>
                            {promotionsConfig.coupons
                              .filter((c) => c.active)
                              .map((cp) => {
                                const evalRes = evaluateCouponDiscount(cp, subtotal);
                                const isApplied = dineInAppliedPromo === cp.code;
                                return (
                                  <button
                                    key={cp.id}
                                    type="button"
                                    disabled={!evalRes.valid}
                                    onClick={() => {
                                      setIsComplimentaryNC(false);
                                      if (isApplied) {
                                        setDineInAppliedPromo("");
                                        setCustomDiscountRupees("");
                                      } else {
                                        setDineInAppliedPromo(cp.code);
                                        setDiscountPercent(0);
                                        setCustomDiscountRupees(String(evalRes.discountAmount));
                                      }
                                    }}
                                    title={
                                      evalRes.valid
                                        ? `${cp.code}: -₹${evalRes.discountAmount}`
                                        : evalRes.reason
                                    }
                                    className={`px-2 py-0.5 rounded-lg text-[10.5px] font-mono font-bold border transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                                      isApplied
                                        ? "bg-zinc-900 text-white border-zinc-900"
                                        : "bg-white text-zinc-700 border-zinc-200 hover:border-[#E46254]/50"
                                    }`}
                                  >
                                    {cp.code} · {cp.discountType === "PERCENT" ? `${cp.discountValue}%` : `₹${cp.discountValue}`}
                                  </button>
                                );
                              })}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Expandable Tax Breakdown + Per-Table Service Charge Waive */}
                    {showBillBreakdown && (
                      <div className="px-3 py-2.5 bg-white border-t border-zinc-100 space-y-1.5 animate-in fade-in duration-150 text-[11px]">
                        <div className="flex justify-between text-zinc-600">
                          <span>Items Subtotal</span>
                          <span className="font-mono font-bold text-zinc-800">₹{subtotal}</span>
                        </div>

                        {taxSettings.serviceChargeEnabled && (
                          <div className="flex items-center justify-between text-zinc-500">
                            <div className="flex items-center gap-1.5">
                              <span>Service Charge ({taxSettings.serviceChargeRate}%)</span>
                              <button
                                type="button"
                                onClick={() => setWaiveServiceCharge((v) => !v)}
                                className={`px-1.5 py-0.2 rounded text-[9.5px] font-bold border cursor-pointer ${
                                  waiveServiceCharge
                                    ? "bg-amber-50 text-amber-800 border-amber-300"
                                    : "bg-zinc-50 text-zinc-500 border-zinc-200 hover:text-zinc-800"
                                }`}
                              >
                                {waiveServiceCharge ? "Waived (Restore)" : "Waive"}
                              </button>
                            </div>
                            <span className={`font-mono font-medium ${waiveServiceCharge ? "line-through text-zinc-300" : "text-zinc-700"}`}>
                              ₹{serviceChargeAmount.toFixed(1)}
                            </span>
                          </div>
                        )}

                        {dineInBillCalc.isComposition ? (
                          <div className="flex justify-between text-zinc-400 italic">
                            <span>GST (Composition — 0%)</span>
                            <span className="font-mono">₹0.00</span>
                          </div>
                        ) : dineInBillCalc.isInclusive ? (
                          <div className="flex justify-between text-zinc-500">
                            <span>GST ({dineInBillCalc.effectiveCgstRate + dineInBillCalc.effectiveSgstRate}%)</span>
                            <span className="font-mono text-zinc-700 font-semibold">Included</span>
                          </div>
                        ) : (
                          gstAmount > 0 && (
                            <>
                              <div className="flex justify-between text-zinc-500">
                                <span>CGST ({dineInBillCalc.effectiveCgstRate}%)</span>
                                <span className="font-mono text-zinc-700">₹{cgstAmount.toFixed(1)}</span>
                              </div>
                              <div className="flex justify-between text-zinc-500">
                                <span>SGST ({dineInBillCalc.effectiveSgstRate}%)</span>
                                <span className="font-mono text-zinc-700">₹{sgstAmount.toFixed(1)}</span>
                              </div>
                            </>
                          )
                        )}

                        {roundOff !== 0 && (
                          <div className="flex justify-between text-zinc-400 text-[10px]">
                            <span>Round-off</span>
                            <span className="font-mono">
                              {roundOff > 0 ? `+₹${roundOff}` : `-₹${Math.abs(roundOff)}`}
                            </span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Pending Guest UPI Verification Banner */}
                {!isTablePaid && activeSession?.hasUpiVerifyRequest && (
                  <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200/90 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse shrink-0" />
                        <span className="text-[11.5px] font-bold text-emerald-950 truncate">
                          Guest submitted UPI ₹{grandTotal.toFixed(0)}
                        </span>
                      </div>
                      {activeSession.guestUtr && (
                        <span className="font-mono text-[10.5px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 shrink-0">
                          UTR: {activeSession.guestUtr}
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleVerifyPendingUpi(activeSession.orders, activeTableModal || "")}
                        className="py-1.5 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer active:scale-95"
                      >
                        <Check size={12} strokeWidth={2.8} />
                        <span>Confirm UPI Paid</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRejectPendingUpi(activeSession.orders, activeTableModal || "")}
                        className="py-1.5 px-2.5 rounded-lg bg-white hover:bg-rose-50 border border-rose-200 text-rose-700 text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer active:scale-95"
                      >
                        <X size={12} strokeWidth={2.8} />
                        <span>Not Received</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Payment Mode Selector (Shown cleanly before Stage 1 Payment Collected) */}
                {!isTablePaid && subtotal > 0 && !isComplimentaryNC && (
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1.5">
                      <div className="grid grid-cols-4 gap-1 flex-1">
                        {(
                          [
                            { id: "UPI", label: "UPI" },
                            { id: "CASH", label: "Cash" },
                            { id: "CARD", label: "Card" },
                            { id: "SPLIT", label: "Split" },
                          ] as const
                        ).map((pm) => {
                          const isSelected = dineInPaymentMethod === pm.id;
                          return (
                            <button
                              key={pm.id}
                              type="button"
                              onClick={() => {
                                setDineInPaymentMethod(pm.id);
                                if (pm.id !== "CASH") setDineInCashTender("");
                                if (pm.id === "SPLIT" && !dineInSplitCash && grandTotal > 1) {
                                  setDineInSplitCash(String(Math.floor(grandTotal / 2)));
                                }
                              }}
                              className={`py-1.5 px-2 rounded-xl text-[11px] font-bold border flex items-center justify-center gap-1 transition-all cursor-pointer ${
                                isSelected
                                  ? "bg-zinc-900 text-white border-zinc-900 shadow-2xs"
                                  : "bg-zinc-50 text-zinc-600 border-zinc-200 hover:bg-zinc-100 hover:text-zinc-900"
                              }`}
                            >
                              {pm.id === "CARD" && <CreditCard size={11} />}
                              <span>{pm.label}</span>
                            </button>
                          );
                        })}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setDineInPaymentMethod("CASH");
                          setCashTenderContext("DINE_IN");
                          setShowCashTenderModal(true);
                        }}
                        className="px-2.5 py-1.5 rounded-xl text-[11px] font-bold border border-zinc-200/80 bg-zinc-50 hover:bg-zinc-100 text-zinc-700 transition-colors cursor-pointer shrink-0"
                        title="Calculate Cash change"
                      >
                        ₹ Change
                      </button>
                    </div>

                    {dineInPaymentMethod === "CASH" && dineInCashTender && dineInCashChangeDue !== null && (
                      <div
                        onClick={() => {
                          setCashTenderContext("DINE_IN");
                          setShowCashTenderModal(true);
                        }}
                        className={`px-3 py-1 rounded-xl text-[11px] font-bold flex items-center justify-between cursor-pointer border ${
                          dineInCashChangeDue >= 0
                            ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                            : "bg-red-50 text-red-700 border-red-200"
                        }`}
                      >
                        <span>Cash: ₹{dineInCashTender} · {dineInCashChangeDue >= 0 ? "Change:" : "Short:"}</span>
                        <span className="font-mono font-black">₹{Math.abs(dineInCashChangeDue)}</span>
                      </div>
                    )}

                    {dineInPaymentMethod === "SPLIT" && (
                      <div className="p-2 rounded-xl bg-zinc-50 border border-zinc-200/80 grid grid-cols-2 gap-2">
                        <div>
                          <label className="text-[10px] font-bold text-zinc-500 block mb-0.5">Cash Part (₹)</label>
                          <input
                            type="number"
                            min={1}
                            max={Math.max(1, grandTotal - 1)}
                            value={dineInSplitCash}
                            onChange={(e) => setDineInSplitCash(e.target.value)}
                            className="w-full px-2 py-1 bg-white border border-zinc-200 rounded-lg text-xs font-mono font-bold outline-none focus:border-[#E46254]"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] font-bold text-zinc-500 block mb-0.5">UPI Balance (₹)</label>
                          <div className="px-2 py-1 bg-white border border-zinc-200/70 rounded-lg text-xs font-mono font-black text-emerald-700">
                            ₹{Math.max(0, grandTotal - Math.round(Number(dineInSplitCash) || 0))}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Per-Table Override: 1-Click Free Table vs Guest Still Seated */}
                {!isTablePaid && subtotal > 0 && activeSession && activeSession.rounds.length > 0 && (
                  <label className="flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-[#FAF8F7] border border-zinc-200/70 cursor-pointer select-none hover:bg-zinc-100/70 transition-colors">
                    <span className="text-[11px] font-semibold text-zinc-600">
                      Guest still seated after paying <span className="text-zinc-400 font-normal">(keep Green Paid)</span>
                    </span>
                    <input
                      type="checkbox"
                      checked={keepTableSeatedAfterPay}
                      onChange={(e) => setKeepTableSeatedAfterPay(e.target.checked)}
                      className="h-3.5 w-3.5 accent-[#E46254] rounded cursor-pointer"
                    />
                  </label>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => handlePrintGuestBill()}
                    className="py-3 px-3 rounded-xl border border-zinc-200/80 bg-white hover:bg-zinc-50 text-zinc-800 font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors shadow-2xs"
                  >
                    <Printer size={14} />
                    <span>Print Bill</span>
                  </button>

                  {!isTablePaid ? (() => {
                    const hasUnfiredStaged = manualCart.length > 0;
                    const hasPendingRound = Boolean(activeSession?.rounds.some((r) => r.status === "NEW"));
                    const noFiredRounds = !activeSession || activeSession.rounds.length === 0;
                    return (
                    <button
                      type="button"
                      disabled={
                        subtotal === 0 ||
                        isSubmitting ||
                        noFiredRounds ||
                        hasUnfiredStaged ||
                        hasPendingRound
                      }
                      onClick={handlePaymentCollected}
                      className={`sm:col-span-2 py-3 px-4 rounded-xl disabled:opacity-30 disabled:cursor-not-allowed text-white font-bold text-xs flex items-center justify-center cursor-pointer transition-all shadow-xs ${
                        keepTableSeatedAfterPay
                          ? "bg-emerald-600 hover:bg-emerald-700"
                          : "bg-[#E46254] hover:bg-[#d55345]"
                      }`}
                      title={
                        hasUnfiredStaged
                          ? "Fire the unfired round to kitchen (KOT) before collecting payment"
                          : hasPendingRound
                            ? "Confirm or decline pending round before collecting payment"
                            : noFiredRounds
                              ? "Fire round to kitchen (KOT) before collecting payment"
                              : keepTableSeatedAfterPay
                                ? "Collect payment & keep table marked Paid until guests walk out"
                                : "Collect payment & free table immediately"
                      }
                    >
                      {hasUnfiredStaged
                        ? "Fire Unfired Round First"
                        : hasPendingRound
                          ? "Confirm Pending Round First"
                          : noFiredRounds
                            ? "Fire KOT First to Collect"
                            : keepTableSeatedAfterPay
                              ? `Collect & Hold Paid (${isComplimentaryNC ? "NC" : dineInPaymentMethod} ₹${grandTotal})`
                              : `Collect & Free Table (${isComplimentaryNC ? "NC" : dineInPaymentMethod} ₹${grandTotal})`}
                    </button>
                    );
                  })() : (
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={handleSettleAndFreeTable}
                      className="sm:col-span-2 py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-all shadow-xs"
                    >
                      <CheckCircle2 size={14} />
                      <span>Clear &amp; Free Table</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── EDIT DISH IN FIRED ROUND MODAL ── */}
      {editingRoundItem && (
        <div className="fixed inset-0 z-[70] bg-black/40 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-w-md w-full border border-zinc-200/80 shadow-2xl overflow-hidden flex flex-col max-h-[88vh] animate-in zoom-in-95 duration-150">
            {/* Header */}
            <div className="p-4 bg-[#FAF8F7] border-b border-zinc-200/80 flex items-center justify-between shrink-0">
              <div>
                <h3 className="font-bold text-sm text-zinc-900">{editingRoundItem.name}</h3>
                <span className="text-[11px] text-zinc-400 font-medium">
                  Round #{editingRoundItem.roundNumber} • Dish #{editingRoundItem.itemIndex + 1}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setEditingRoundItem(null)}
                className="text-zinc-400 hover:text-zinc-600 p-1 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 space-y-4 overflow-y-auto flex-1 slim-scrollbar">
              {/* Quantity Selector */}
              <div>
                <label className="text-xs font-bold text-zinc-700 uppercase tracking-wider block mb-2">
                  Quantity
                </label>
                <div className="flex items-center gap-3">
                  <div className="flex items-center bg-[#FAF8F7] rounded-xl border border-zinc-200 p-1">
                    <button
                      type="button"
                      disabled={editItemQty <= 1}
                      onClick={() => setEditItemQty((q) => Math.max(1, q - 1))}
                      className="w-8 h-8 rounded-lg bg-white border border-zinc-200/80 flex items-center justify-center text-zinc-700 disabled:opacity-40 cursor-pointer shadow-2xs"
                    >
                      <Minus size={13} />
                    </button>
                    <span className="w-12 text-center font-mono font-bold text-sm">
                      {editItemQty}
                    </span>
                    <button
                      type="button"
                      onClick={() => setEditItemQty((q) => q + 1)}
                      className="w-8 h-8 rounded-lg bg-white border border-zinc-200/80 flex items-center justify-center text-zinc-700 cursor-pointer shadow-2xs"
                    >
                      <Plus size={13} />
                    </button>
                  </div>
                  <span className="text-xs text-zinc-400">servings</span>
                </div>
              </div>

              {/* Portions (if configured on menu item) */}
              {editingRoundItem.matchedMenuItem?.variantsConfig?.portions &&
                editingRoundItem.matchedMenuItem.variantsConfig.portions.length > 0 && (
                  <div>
                    <label className="text-xs font-bold text-zinc-700 uppercase tracking-wider block mb-2">
                      Portion Size
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      {editingRoundItem.matchedMenuItem.variantsConfig.portions.map((portion, pIdx) => {
                        const isSelected = editItemPortion?.name === portion.name;
                        return (
                          <button
                            key={portion.name || pIdx}
                            type="button"
                            onClick={() => setEditItemPortion(portion)}
                            className={`p-2.5 rounded-xl border text-xs font-bold transition-all flex items-center justify-between cursor-pointer ${
                              isSelected
                                ? "bg-[#E46254]/10 border-[#E46254] text-[#C2410C]"
                                : "bg-[#FAF8F7] border-zinc-200 text-zinc-700 hover:bg-zinc-100"
                            }`}
                          >
                            <span>{portion.name}</span>
                            <span className="font-mono">₹{portion.price}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

              {/* Add-ons (if configured) */}
              {editingRoundItem.matchedMenuItem?.variantsConfig?.addons &&
                editingRoundItem.matchedMenuItem.variantsConfig.addons.length > 0 && (
                  <div>
                    <label className="text-xs font-bold text-zinc-700 uppercase tracking-wider block mb-2">
                      Add-ons
                    </label>
                    <div className="space-y-1.5">
                      {editingRoundItem.matchedMenuItem.variantsConfig.addons.map((addon) => {
                        const isChecked = editItemAddons.some((a) => a.id === addon.id || a.name === addon.name);
                        return (
                          <div
                            key={addon.id}
                            onClick={() => {
                              setEditItemAddons((prev) =>
                                isChecked
                                  ? prev.filter((a) => a.id !== addon.id && a.name !== addon.name)
                                  : [...prev, addon]
                              );
                            }}
                            className={`p-2.5 rounded-xl border text-xs font-medium flex items-center justify-between cursor-pointer transition-colors ${
                              isChecked
                                ? "bg-[#E46254]/10 border-[#E46254] text-[#C2410C]"
                                : "bg-[#FAF8F7] border-zinc-200 text-zinc-700 hover:bg-zinc-100"
                            }`}
                          >
                            <div className="flex items-center gap-2">
                              <span
                                className={`w-4 h-4 rounded flex items-center justify-center border text-[10px] font-bold ${
                                  isChecked ? "bg-[#E46254] border-[#E46254] text-white" : "border-zinc-300 bg-white"
                                }`}
                              >
                                {isChecked && <Check size={11} strokeWidth={3} />}
                              </span>
                              <span>{addon.name}</span>
                            </div>
                            <span className="font-mono font-bold">+₹{addon.price}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

              {/* Cooking Instructions / Notes */}
              <div>
                <label className="text-xs font-bold text-zinc-700 uppercase tracking-wider block mb-2">
                  Special Instructions
                </label>
                <input
                  type="text"
                  placeholder="e.g. Less spicy, no onion, extra crispy..."
                  value={editItemNotes}
                  onChange={(e) => setEditItemNotes(e.target.value)}
                  className="w-full px-3 py-2 bg-[#FAF8F7] border border-zinc-200 rounded-xl text-xs font-medium outline-none focus:border-[#E46254] focus:bg-white transition-all"
                />
              </div>
            </div>

            {/* Modal Footer */}
            <div className="p-4 bg-[#FAF8F7] border-t border-zinc-200/80 flex items-center justify-between shrink-0">
              <button
                type="button"
                onClick={() =>
                  handleRemoveRoundItem(
                    editingRoundItem.orderId,
                    editingRoundItem.itemIndex,
                    editingRoundItem.name,
                    editingRoundItem.roundNumber
                  )
                }
                className="px-3 py-2 text-rose-600 hover:text-white hover:bg-rose-600 bg-rose-50 border border-rose-200 hover:border-rose-600 rounded-xl text-xs font-bold transition-colors cursor-pointer flex items-center gap-1.5"
              >
                <Trash2 size={13} />
                <span>Remove Item</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditingRoundItem(null)}
                  className="px-4 py-2 bg-white hover:bg-zinc-100 text-zinc-700 border border-zinc-200 rounded-xl text-xs font-bold transition-all cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={handleSaveEditRoundItem}
                  className="px-4 py-2 bg-[#E46254] hover:bg-[#d55345] disabled:opacity-40 text-white rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer flex items-center gap-1.5"
                >
                  <Check size={13} strokeWidth={2.5} />
                  <span>Save Changes</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── GUEST INFO / CRM MODAL (With Pax & Phone Lookup) ── */}
      {isGuestInfoModalOpen && (
        <div className="fixed inset-0 z-[75] bg-black/40 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-w-sm w-full border border-zinc-200/80 shadow-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <User size={16} className="text-[#E46254]" />
                <h3 className="font-bold text-sm text-zinc-900">Guest Details & Pax</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsGuestInfoModalOpen(false)}
                className="text-zinc-400 hover:text-zinc-600 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="space-y-3">
              {/* Guest Count (Pax) Stepper */}
              <div className="flex items-center justify-between bg-[#FAF8F7] border border-zinc-200/80 rounded-xl px-3 py-2">
                <span className="text-xs font-bold text-zinc-700">Guest Count (Pax)</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setDineInPax((p) => Math.max(1, p - 1))}
                    className="w-7 h-7 rounded-lg bg-white border border-zinc-200 flex items-center justify-center text-zinc-700 hover:bg-zinc-100 cursor-pointer"
                  >
                    <Minus size={12} />
                  </button>
                  <span className="w-6 text-center font-mono font-black text-sm text-zinc-900">{dineInPax}</span>
                  <button
                    type="button"
                    onClick={() => setDineInPax((p) => Math.min(30, p + 1))}
                    className="w-7 h-7 rounded-lg bg-white border border-zinc-200 flex items-center justify-center text-zinc-700 hover:bg-zinc-100 cursor-pointer"
                  >
                    <Plus size={12} />
                  </button>
                </div>
              </div>

              <div>
                <label className="text-[11px] font-semibold text-zinc-700 block mb-1">Phone Number (Auto-Lookup)</label>
                <input
                  type="tel"
                  placeholder="e.g. 9876543210"
                  value={manualCustomerPhone}
                  onChange={(e) => setManualCustomerPhone(e.target.value)}
                  className="w-full px-3 py-2 bg-[#FAF8F7] border border-zinc-200 rounded-xl text-xs font-mono outline-none focus:border-[#E46254]"
                />
              </div>

              {matchedDineInGuest && (
                <div className="px-3 py-2 rounded-xl bg-amber-50 border border-amber-200/80 text-[11px] font-semibold text-amber-900">
                  Returning Guest: {matchedDineInGuest.name} · {matchedDineInGuest.visits} visit{matchedDineInGuest.visits === 1 ? "" : "s"}
                </div>
              )}

              <div>
                <label className="text-[11px] font-semibold text-zinc-700 block mb-1">Guest Name</label>
                <input
                  type="text"
                  placeholder="e.g. Rahul Sharma"
                  value={manualCustomerName}
                  onChange={(e) => setManualCustomerName(e.target.value)}
                  className="w-full px-3 py-2 bg-[#FAF8F7] border border-zinc-200 rounded-xl text-xs font-medium outline-none focus:border-[#E46254]"
                />
              </div>

              {/* Optional B2B Corporate GST Billing */}
              <div className="pt-2 border-t border-zinc-100 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-zinc-800">Corporate B2B GST Bill (Optional)</span>
                  {(manualB2bGstin || manualB2bCompany) && (
                    <button
                      type="button"
                      onClick={() => {
                        setManualB2bGstin("");
                        setManualB2bCompany("");
                      }}
                      className="text-[10.5px] font-semibold text-zinc-400 hover:text-red-600 cursor-pointer"
                    >
                      Clear B2B
                    </button>
                  )}
                </div>
                <div>
                  <label className="text-[10.5px] font-semibold text-zinc-500 block mb-1">Company / Trade Name</label>
                  <input
                    type="text"
                    placeholder="e.g. Acme Tech Pvt Ltd"
                    value={manualB2bCompany}
                    onChange={(e) => setManualB2bCompany(e.target.value)}
                    className="w-full px-3 py-1.5 bg-[#FAF8F7] border border-zinc-200 rounded-xl text-xs font-medium outline-none focus:border-[#E46254]"
                  />
                </div>
                <div>
                  <label className="text-[10.5px] font-semibold text-zinc-500 block mb-1">Buyer GSTIN (15 Digits — Table 4A)</label>
                  <input
                    type="text"
                    maxLength={15}
                    placeholder="e.g. 29AAACB1234C1Z9"
                    value={manualB2bGstin}
                    onChange={(e) => setManualB2bGstin(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))}
                    className="w-full px-3 py-1.5 bg-[#FAF8F7] border border-zinc-200 rounded-xl text-xs font-mono uppercase outline-none focus:border-[#E46254]"
                  />
                  {(() => {
                    const check = validateGstin(manualB2bGstin);
                    if (check.isEmpty) return null;
                    if (!check.isFormatValid) {
                      return <p className="text-[10.5px] text-red-600 font-medium mt-1">{check.errorMessage}</p>;
                    }
                    if (!check.isChecksumValid) {
                      return <p className="text-[10.5px] text-amber-600 font-medium mt-1">{check.checksumWarning}</p>;
                    }
                    return <p className="text-[10.5px] text-emerald-600 font-medium mt-1">✓ Valid B2B GSTIN (will appear in GSTR-1 Table 4A)</p>;
                  })()}
                </div>
              </div>
            </div>

            <div className="flex justify-end pt-2 border-t border-zinc-100">
              <button
                type="button"
                onClick={async () => {
                  const check = validateGstin(manualB2bGstin);
                  if (!check.isEmpty && !check.isFormatValid) {
                    showToast(check.errorMessage);
                    return;
                  }
                  const cleanGstin = check.isFormatValid ? check.normalized : "";
                  setManualB2bGstin(cleanGstin);

                  const leadOrd = activeSession?.orders?.[0];
                  if (leadOrd) {
                    const nextNote = upsertB2BInNote(leadOrd.note, cleanGstin, manualB2bCompany);
                    const nextName = manualCustomerName.trim() || leadOrd.customer_name || "Dine-in Guest";
                    const nextPhone = manualCustomerPhone.trim() || leadOrd.customer_phone || undefined;
                    setActiveOrders((prev) =>
                      prev.map((o) =>
                        o.id === leadOrd.id
                          ? { ...o, customer_name: nextName, customer_phone: nextPhone, note: nextNote }
                          : o
                      )
                    );
                    void LocalSqliteStore.saveOrderLocally({
                      ...leadOrd,
                      restaurant_id: restaurantId || leadOrd.restaurant_id || "",
                      customer_name: nextName,
                      customer_phone: nextPhone,
                      synced: 0,
                    }).catch(() => {});
                    if (typeof navigator === "undefined" || navigator.onLine) {
                      void supabase
                        .from("orders")
                        .update({
                          customer_name: nextName,
                          customer_phone: nextPhone || null,
                          note: nextNote,
                        })
                        .eq("id", leadOrd.id);
                    }
                  }
                  setIsGuestInfoModalOpen(false);
                }}
                className="px-4 py-2 bg-[#E46254] hover:bg-[#d55345] text-white rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer"
              >
                Save Details
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── TABLE TRANSFER MODAL (Full Table OR Move Specific Items) ── */}
      {isTransferModalOpen && (
        <div className="fixed inset-0 z-[75] bg-black/40 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-w-md w-full border border-zinc-200/80 shadow-2xl p-5 space-y-4 max-h-[88vh] flex flex-col">
            <div className="flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <ArrowRightLeft size={16} className="text-[#E46254]" />
                <h3 className="font-bold text-sm text-zinc-900">Transfer / Split {activeTableModal}</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsTransferModalOpen(false)}
                className="text-zinc-400 hover:text-zinc-600 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {/* Mode Switch */}
            <div className="grid grid-cols-2 gap-1 bg-zinc-100 p-1 rounded-xl shrink-0">
              <button
                type="button"
                onClick={() => setTransferMode("ALL")}
                className={`py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  transferMode === "ALL" ? "bg-white text-zinc-900 shadow-2xs" : "text-zinc-500"
                }`}
              >
                Move Whole Table
              </button>
              <button
                type="button"
                onClick={() => setTransferMode("ITEMS")}
                className={`py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  transferMode === "ITEMS" ? "bg-white text-[#E46254] shadow-2xs" : "text-zinc-500"
                }`}
              >
                Move Specific Items
              </button>
            </div>

            <div className="space-y-3 overflow-y-auto flex-1 slim-scrollbar pr-1">
              {transferMode === "ITEMS" && activeSession && (
                <div className="space-y-1.5">
                  <span className="text-[10.5px] font-bold uppercase tracking-wider text-zinc-400 block">
                    Select Dishes to Move
                  </span>
                  {activeSession.rounds.map((rnd) =>
                    rnd.items.map((it) => {
                      const isSel = Boolean(transferSelectedItems[rnd.orderId]?.has(it.itemIndex));
                      return (
                        <button
                          key={`${rnd.orderId}_${it.itemIndex}`}
                          type="button"
                          onClick={() => {
                            setTransferSelectedItems((prev) => {
                              const nextSet = new Set(prev[rnd.orderId] || []);
                              if (nextSet.has(it.itemIndex)) nextSet.delete(it.itemIndex);
                              else nextSet.add(it.itemIndex);
                              return { ...prev, [rnd.orderId]: nextSet };
                            });
                          }}
                          className={`w-full p-2.5 rounded-xl border text-xs flex items-center justify-between cursor-pointer transition-colors ${
                            isSel
                              ? "bg-[#E46254]/10 border-[#E46254] text-[#C2410C] font-bold"
                              : "bg-[#FAF8F7] border-zinc-200 text-zinc-700"
                          }`}
                        >
                          <span>{it.quantity}× {it.name}</span>
                          <span className="font-mono">₹{it.price * it.quantity}</span>
                        </button>
                      );
                    })
                  )}
                </div>
              )}

              <div className="space-y-1.5">
                <span className="text-[10.5px] font-bold uppercase tracking-wider text-zinc-400 block">
                  Destination Table
                </span>
                {locations
                  .filter((loc) => loc.name !== activeTableModal)
                  .map((loc) => {
                    const isTargetOccupied =
                      tableSessionMap.get(loc.name)?.status !== "VACANT";
                    const isSelected = transferTargetTable === loc.name;

                    return (
                      <div
                        key={loc.id}
                        onClick={() => setTransferTargetTable(loc.name)}
                        className={`p-3 rounded-xl border flex items-center justify-between cursor-pointer transition-colors ${
                          isSelected
                            ? "bg-[#E46254]/10 border-[#E46254] text-[#C2410C]"
                            : isTargetOccupied
                            ? "bg-amber-50/50 border-amber-200 text-zinc-700"
                            : "bg-[#FAF8F7] border-zinc-200/80 text-zinc-800 hover:bg-zinc-100"
                        }`}
                      >
                        <span className="font-bold text-xs">{loc.name}</span>
                        <span className="text-[10.5px] font-semibold text-zinc-400">
                          {isTargetOccupied ? "Occupied (Merge)" : "Vacant"}
                        </span>
                      </div>
                    );
                  })}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-zinc-100 shrink-0">
              <button
                type="button"
                onClick={() => setIsTransferModalOpen(false)}
                className="px-4 py-2 bg-white hover:bg-zinc-100 text-zinc-700 border border-zinc-200 rounded-xl text-xs font-bold transition-all cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!transferTargetTable || isSubmitting}
                onClick={handleExecuteTransfer}
                className="px-4 py-2 bg-[#E46254] hover:bg-[#d55345] disabled:opacity-40 text-white rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer"
              >
                {transferMode === "ITEMS" ? "Move Selected Items" : "Confirm Transfer"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── DECLINE PENDING QR ORDER MODAL ── */}
      {rejectOrderModal && (
        <div className="fixed inset-0 z-[85] bg-black/40 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-w-sm w-full border border-zinc-200/80 shadow-2xl p-5 space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-zinc-100">
              <div>
                <h3 className="font-black text-base text-zinc-900">
                  Decline QR Order · {rejectOrderModal.table_no}
                </h3>
                <p className="text-[11px] text-zinc-500">
                  Guest phone will be notified with this reason
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRejectOrderModal(null)}
                className="w-7 h-7 flex items-center justify-center rounded-full hover:bg-zinc-100 text-zinc-400 cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>

            <div className="space-y-2">
              <span className="text-[10.5px] font-bold text-zinc-400 uppercase tracking-wider block">
                Decline Reason (Audit Logged)
              </span>
              <div className="flex flex-wrap gap-1.5">
                {["Wrong table / unverified", "Item out of stock", "Duplicate order", "Kitchen closed"].map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setRejectOrderReason(r)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                      rejectOrderReason === r
                        ? "bg-rose-600 text-white border-rose-600"
                        : "bg-zinc-50 text-zinc-700 border-zinc-200"
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={rejectOrderReason}
                onChange={(e) => setRejectOrderReason(e.target.value)}
                placeholder="Custom reason for guest..."
                className="w-full px-3 py-2 bg-zinc-50 border border-zinc-200 rounded-xl text-xs font-medium outline-none focus:border-rose-500"
              />
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setRejectOrderModal(null)}
                className="flex-1 py-2.5 rounded-xl border border-zinc-200 text-zinc-600 font-bold text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleRejectOrder(rejectOrderModal.id, rejectOrderReason)}
                className="flex-2 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-black text-xs cursor-pointer"
              >
                Decline & Notify Guest
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── VOID WHOLE FIRED ROUND MODAL ── */}
      {voidRoundModal && (
        <div className="fixed inset-0 z-[85] bg-black/40 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-w-sm w-full border border-zinc-200/80 shadow-2xl p-5 space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-zinc-100">
              <div>
                <h3 className="font-black text-base text-zinc-900">
                  Void Round #{voidRoundModal.roundNumber}
                </h3>
                <p className="text-[11px] text-zinc-500">
                  {activeTableModal} · {voidRoundModal.items.length} dish line(s)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setVoidRoundModal(null)}
                className="w-7 h-7 flex items-center justify-center rounded-full hover:bg-zinc-100 text-zinc-400 cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>

            <div className="space-y-2">
              <span className="text-[10.5px] font-bold text-zinc-400 uppercase tracking-wider block">
                Void Reason (Audit Logged)
              </span>
              <div className="flex flex-wrap gap-1.5">
                {["Wrong round punched", "Guest cancelled", "Kitchen out of stock", "Duplicate KOT"].map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setVoidRoundReason(r)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                      voidRoundReason === r
                        ? "bg-rose-600 text-white border-rose-600"
                        : "bg-zinc-50 text-zinc-700 border-zinc-200"
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={voidRoundReason}
                onChange={(e) => setVoidRoundReason(e.target.value)}
                placeholder="Custom reason..."
                className="w-full px-3 py-2 bg-zinc-50 border border-zinc-200 rounded-xl text-xs font-medium outline-none focus:border-rose-500"
              />
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setVoidRoundModal(null)}
                className="flex-1 py-2.5 rounded-xl border border-zinc-200 text-zinc-600 font-bold text-xs cursor-pointer"
              >
                Keep Round
              </button>
              <button
                type="button"
                onClick={handleVoidFiredRound}
                className="flex-2 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-black text-xs cursor-pointer"
              >
                Void Round #{voidRoundModal.roundNumber}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── SPLIT BILL MODAL (Equal / Item-Wise + Print Split Slip) ── */}
      {isSplitBillModalOpen && (
        <div className="fixed inset-0 z-[85] bg-black/40 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-w-md w-full border border-zinc-200/80 shadow-2xl p-5 space-y-4 max-h-[88vh] flex flex-col">
            <div className="flex items-center justify-between pb-2 border-b border-zinc-100 shrink-0">
              <div>
                <h3 className="font-black text-base text-zinc-900">Split Bill · {activeTableModal}</h3>
                <p className="text-[11px] text-zinc-500 font-mono">Full Table Total: ₹{grandTotal}</p>
              </div>
              <button
                type="button"
                onClick={() => setIsSplitBillModalOpen(false)}
                className="w-7 h-7 flex items-center justify-center rounded-full hover:bg-zinc-100 text-zinc-400 cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1 bg-zinc-100 p-1 rounded-xl shrink-0">
              <button
                type="button"
                onClick={() => setSplitBillMode("EQUAL")}
                className={`py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                  splitBillMode === "EQUAL" ? "bg-white text-zinc-900 shadow-2xs" : "text-zinc-500"
                }`}
              >
                Split Equally
              </button>
              <button
                type="button"
                onClick={() => setSplitBillMode("ITEMS")}
                className={`py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                  splitBillMode === "ITEMS" ? "bg-white text-[#E46254] shadow-2xs" : "text-zinc-500"
                }`}
              >
                By Items
              </button>
            </div>

            {splitBillMode === "EQUAL" ? (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  {[2, 3, 4, 5, 6].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setSplitBillWays(n)}
                      className={`flex-1 py-2.5 rounded-xl font-mono text-xs font-black border cursor-pointer ${
                        splitBillWays === n
                          ? "bg-[#E46254] text-white border-[#E46254]"
                          : "bg-[#FAF8F7] text-zinc-700 border-zinc-200"
                      }`}
                    >
                      {n}×
                    </button>
                  ))}
                </div>

                <div className="p-4 rounded-2xl bg-[#FAF8F7] border border-zinc-200/80 text-center space-y-1">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400 block">
                    Per Person Share ({splitBillWays} Guests)
                  </span>
                  <span className="font-mono text-3xl font-black text-zinc-900 block">
                    ₹{(grandTotal / splitBillWays).toFixed(2)}
                  </span>
                </div>
              </div>
            ) : (
              (() => {
                const allTableItems = [
                  ...(activeSession?.allItems || []).map((it, idx) => ({
                    key: `f_${it.orderId}_${it.itemIndex}_${idx}`,
                    name: it.name,
                    quantity: it.quantity,
                    price: it.price,
                    notes: it.notes,
                  })),
                  ...manualCart.map((it, idx) => ({
                    key: `m_${it.id}_${idx}`,
                    name: it.name,
                    quantity: it.quantity,
                    price: it.price,
                    notes: it.notes,
                  })),
                ];
                const chosenItems = allTableItems.filter((it) => splitSelectedItemKeys.has(it.key));
                const chosenSub = chosenItems.reduce((s, it) => s + it.price * it.quantity, 0);
                const chosenCalc = computeTablePayableSummary([], effectiveDineInTaxSettings, 0, {
                  extraItems: chosenItems,
                  menuItems,
                  isDineIn: true,
                }).billCalc;

                return (
                  <div className="space-y-3 overflow-y-auto flex-1 slim-scrollbar pr-1">
                    <div className="space-y-1.5">
                      {allTableItems.map((it) => {
                        const checked = splitSelectedItemKeys.has(it.key);
                        return (
                          <button
                            key={it.key}
                            type="button"
                            onClick={() => {
                              setSplitSelectedItemKeys((prev) => {
                                const next = new Set(prev);
                                if (next.has(it.key)) next.delete(it.key);
                                else next.add(it.key);
                                return next;
                              });
                            }}
                            className={`w-full p-2.5 rounded-xl border text-xs flex items-center justify-between cursor-pointer ${
                              checked
                                ? "bg-[#E46254]/10 border-[#E46254] text-[#C2410C] font-bold"
                                : "bg-[#FAF8F7] border-zinc-200 text-zinc-700"
                            }`}
                          >
                            <span>{it.quantity}× {it.name}</span>
                            <span className="font-mono">₹{it.price * it.quantity}</span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="p-3 rounded-xl bg-zinc-50 border border-zinc-200/80 flex items-center justify-between">
                      <span className="text-xs font-bold text-zinc-600">Selected Split Total (incl. tax)</span>
                      <span className="font-mono text-lg font-black text-zinc-900">₹{chosenCalc.grandTotal}</span>
                    </div>

                    <div className="grid grid-cols-3 gap-1.5">
                      {(["UPI", "CASH", "CARD"] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setSplitSettleMethod(m)}
                          className={`py-1.5 rounded-xl text-[11px] font-bold border cursor-pointer transition-colors ${
                            splitSettleMethod === m
                              ? "bg-zinc-900 text-white border-zinc-900"
                              : "bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-50"
                          }`}
                        >
                          {m}
                        </button>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={chosenItems.length === 0}
                        onClick={() => {
                          handlePrintGuestBill({
                            tableName: `${activeTableModal} (Split)`,
                            items: chosenItems,
                            customSubtotal: chosenSub,
                            customDiscount: 0,
                            customCalc: chosenCalc,
                            paymentMode: splitSettleMethod,
                          });
                        }}
                        className="w-full py-2.5 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 disabled:opacity-40 text-zinc-800 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Printer size={13} />
                        <span>Print Slip Only</span>
                      </button>

                      <button
                        type="button"
                        disabled={
                          chosenItems.length === 0 ||
                          isSplittingSubCheck ||
                          chosenItems.some((it) => it.key.startsWith("m_"))
                        }
                        title={
                          chosenItems.some((it) => it.key.startsWith("m_"))
                            ? "Fire staged items first before splitting sub-check"
                            : "Settle selected items as an independent GST check"
                        }
                        onClick={async () => {
                          if (!activeTableModal || !restaurantId) return;
                          const firedSelectedKeys = new Set<string>();
                          (activeSession?.allItems || []).forEach((it, idx) => {
                            const uiKey = `f_${it.orderId}_${it.itemIndex}_${idx}`;
                            if (splitSelectedItemKeys.has(uiKey)) {
                              firedSelectedKeys.add(`${it.orderId}-${it.itemIndex}`);
                            }
                          });
                          if (firedSelectedKeys.size === 0) return;

                          const splitPlan = buildByItemSplitPlan({
                            orders: activeSession?.orders || [],
                            selectedKeys: firedSelectedKeys,
                            splitLabel: `SPLIT_PAID_${splitSettleMethod}`,
                          });
                          if (splitPlan.movedItems.length === 0) return;

                          setIsSplittingSubCheck(true);
                          try {
                            const splitOrderId = generateUUID();
                            const tableLabel = `${activeTableModal} (Split)`;
                            const splitB2bTag = activeSession?.b2bGstin
                              ? formatB2BNoteTag(activeSession.b2bGstin, activeSession.b2bCompany)
                              : "";
                            await supabase.from("orders").insert({
                              id: splitOrderId,
                              restaurant_id: restaurantId,
                              table_no: tableLabel,
                              total: chosenCalc.grandTotal,
                              status: "COMPLETED",
                              payment_status: "PAID",
                              payment_method: splitSettleMethod,
                              customer_name: activeSession?.customerName || "Split Check Guest",
                              customer_phone: activeSession?.customerPhone || null,
                              items_json: splitPlan.movedItems,
                              note: `[SPLIT_CHECK from ${activeTableModal}]${splitB2bTag ? ` ${splitB2bTag}` : ""}`,
                            });

                            for (const c of splitPlan.ordersToCancel) {
                              const transferredNote = c.nextNote.includes("[SPLIT_TRANSFERRED]")
                                ? c.nextNote
                                : `${c.nextNote} [SPLIT_TRANSFERRED]`.trim();
                              await supabase
                                .from("orders")
                                .update({ status: "CANCELLED", note: transferredNote })
                                .eq("id", c.id);
                            }
                            for (const s of splitPlan.ordersToShrink) {
                              const shrunkTotal = computeSingleRoundTotal(s.remainingItems, effectiveDineInTaxSettings, {
                                menuItems,
                                isDineIn: true,
                              });
                              await supabase
                                .from("orders")
                                .update({ items_json: s.remainingItems, total: shrunkTotal })
                                .eq("id", s.id);
                            }

                            void persistImmutableInvoice({
                              supabase,
                              restaurantId,
                              orderId: splitOrderId,
                              tableNo: tableLabel,
                              channel: "DINE_IN",
                              customerName: activeSession?.customerName || "Split Check Guest",
                              customerPhone: activeSession?.customerPhone || "",
                              buyerGstin: activeSession?.b2bGstin || undefined,
                              paymentMethod: splitSettleMethod,
                              items: chosenItems,
                              settings: effectiveDineInTaxSettings,
                            });

                            handlePrintGuestBill({
                              tableName: tableLabel,
                              items: chosenItems,
                              customSubtotal: chosenSub,
                              customDiscount: 0,
                              customCalc: chosenCalc,
                              paymentMode: splitSettleMethod,
                              b2bGstin: activeSession?.b2bGstin,
                              b2bCompany: activeSession?.b2bCompany,
                            });

                            setSplitSelectedItemKeys(new Set());
                            setIsSplitBillModalOpen(false);
                            showToast(`Split sub-check ₹${chosenCalc.grandTotal} settled via ${splitSettleMethod}`);
                            await fetchActiveOrders(restaurantId);
                          } catch (err: any) {
                            showToast("Split settlement failed: " + (err?.message || "Error"));
                          } finally {
                            setIsSplittingSubCheck(false);
                          }
                        }}
                        className="w-full py-2.5 rounded-xl bg-[#E46254] hover:bg-[#d55345] disabled:opacity-40 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <CheckCircle2 size={13} />
                        <span>{isSplittingSubCheck ? "Settling..." : `Settle Split (₹${chosenCalc.grandTotal})`}</span>
                      </button>
                    </div>
                  </div>
                );
              })()
            )}

            <div className="flex justify-end pt-1 shrink-0">
              <button
                type="button"
                onClick={() => setIsSplitBillModalOpen(false)}
                className="px-4 py-2 bg-zinc-900 text-white rounded-xl text-xs font-bold cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── DISH CUSTOMIZATION MODAL (PORTIONS, ADD-ONS, QUICK PREP TAGS) ── */}
      {customizingDish && (
        <div className="fixed inset-0 z-[60] bg-black/40 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-w-lg w-full border border-zinc-200/80 shadow-2xl overflow-hidden flex flex-col max-h-[88vh] animate-in zoom-in-95 duration-150">
            {/* Header */}
            <div className="p-4 bg-[#FAF8F7] border-b border-zinc-200/80 flex items-center justify-between shrink-0">
              <div>
                <h3 className="font-bold text-sm text-zinc-900">
                  {customizingDish.name}
                </h3>
                <div className="flex items-center gap-2 text-[11px] text-zinc-400 font-medium">
                  <span>{customizingDish.category}</span>
                  <span>•</span>
                  <span className="font-mono">
                    Base: ₹{customizingDish.base_price}
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setCustomizingDish(null)}
                className="w-8 h-8 rounded-full bg-white border border-zinc-200/80 flex items-center justify-center text-zinc-400 hover:text-zinc-600 transition-colors shadow-2xs cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>

            {/* Customization Options */}
            <div className="p-5 space-y-5 overflow-y-auto flex-1 slim-scrollbar">
              {/* 1. Portions */}
              {customizingDish.variantsConfig?.hasPortions &&
                customizingDish.variantsConfig.portions &&
                customizingDish.variantsConfig.portions.length > 0 && (
                  <div>
                    <label className="text-xs font-bold text-zinc-700 uppercase tracking-wider block mb-2">
                      Portion Size
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      {customizingDish.variantsConfig.portions.map((portion, pIdx) => {
                        const isSelected = selectedPortion?.name === portion.name;
                        return (
                          <div
                            key={portion.name || pIdx}
                            onClick={() => setSelectedPortion(portion)}
                            className={`p-3 rounded-2xl border transition-all cursor-pointer flex items-center justify-between ${
                              isSelected
                                ? "bg-[#E46254]/10 border-[#E46254] text-[#C2410C] font-bold shadow-2xs"
                                : "bg-[#FAF8F7] border-zinc-200/80 text-zinc-700 hover:bg-zinc-100"
                            }`}
                          >
                            <span className="text-xs">{portion.name}</span>
                            <span className="font-mono text-xs font-bold">
                              ₹{portion.price}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

              {/* 2. Add-ons */}
              {customizingDish.variantsConfig?.hasAddons &&
                customizingDish.variantsConfig.addons &&
                customizingDish.variantsConfig.addons.length > 0 && (
                  <div>
                    <label className="text-xs font-bold text-zinc-700 uppercase tracking-wider block mb-2">
                      Custom Add-ons
                    </label>
                    <div className="space-y-1.5">
                      {customizingDish.variantsConfig.addons.map((addon) => {
                        const isChecked = selectedAddons.some((a) => a.id === addon.id);
                        return (
                          <div
                            key={addon.id}
                            onClick={() => {
                              setSelectedAddons((prev) =>
                                isChecked
                                  ? prev.filter((a) => a.id !== addon.id)
                                  : [...prev, addon]
                              );
                            }}
                            className={`p-3 rounded-2xl border transition-all cursor-pointer flex items-center justify-between ${
                              isChecked
                                ? "bg-[#E46254]/10 border-[#E46254] text-[#C2410C] font-semibold"
                                : "bg-[#FAF8F7] border-zinc-200/80 text-zinc-700 hover:bg-zinc-100"
                            }`}
                          >
                            <div className="flex items-center gap-2.5">
                              <span
                                className={`w-4 h-4 rounded flex items-center justify-center border transition-colors ${
                                  isChecked
                                    ? "bg-[#E46254] border-[#E46254] text-white"
                                    : "border-zinc-300 bg-white"
                                }`}
                              >
                                {isChecked && <Check size={11} strokeWidth={3} />}
                              </span>
                              <span className="text-xs">{addon.name}</span>
                            </div>
                            <span className="font-mono text-xs font-bold text-zinc-900">
                              +₹{addon.price}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

              {/* 3. Prep Tags */}
              <div>
                <label className="text-xs font-bold text-zinc-700 uppercase tracking-wider block mb-2">
                  Kitchen Notes & Tags
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {(customizingDish.variantsConfig?.prepTags?.length
                    ? customizingDish.variantsConfig.prepTags
                    : COMMON_PREP_TAGS
                  ).map((tag) => {
                    const isSelected = selectedPrepTags.includes(tag);
                    return (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => {
                          setSelectedPrepTags((prev) =>
                            isSelected ? prev.filter((t) => t !== tag) : [...prev, tag]
                          );
                        }}
                        className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all cursor-pointer ${
                          isSelected
                            ? "bg-[#E46254] text-white border-[#E46254] shadow-2xs"
                            : "bg-[#FAF8F7] text-zinc-600 border-zinc-200/80 hover:bg-zinc-100"
                        }`}
                      >
                        {tag}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 4. Custom Chef Note */}
              <div>
                <label className="text-xs font-bold text-zinc-700 uppercase tracking-wider block mb-1.5">
                  Chef Instructions
                </label>
                <input
                  type="text"
                  placeholder="e.g. Extra hot, no garlic, serve with lime..."
                  value={customDishNote}
                  onChange={(e) => setCustomDishNote(e.target.value)}
                  className="w-full px-3 py-2 bg-[#FAF8F7] border border-zinc-200/80 rounded-xl text-xs font-medium outline-none focus:border-[#E46254] focus:bg-white transition-all"
                />
              </div>
            </div>

            {/* Footer Summary & Confirm */}
            <div className="p-4 bg-[#FAF8F7] border-t border-zinc-200/80 flex items-center justify-between shrink-0">
              <div>
                <span className="text-[10px] text-zinc-400 uppercase tracking-wider font-semibold block">
                  Unit Price
                </span>
                <span className="text-base font-black text-zinc-900 font-mono">
                  ₹
                  {(selectedPortion ? selectedPortion.price : customizingDish.base_price) +
                    selectedAddons.reduce((s, a) => s + (a.price || 0), 0)}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCustomizingDish(null)}
                  className="px-4 py-2 bg-white hover:bg-zinc-100 text-zinc-700 border border-zinc-200/80 rounded-xl text-xs font-bold transition-all shadow-2xs cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmCustomDish}
                  className="px-4 py-2 bg-[#E46254] hover:bg-[#d55345] text-white rounded-xl text-xs font-bold transition-all shadow-sm flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus size={13} strokeWidth={3} />
                  <span>Add to Ticket</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── THERMAL CHIT PRINT COMPONENT (Hidden from screen, visible during window.print()) ── */}
      {printChit && (
        <>
          <style jsx global>{`
            @media print {
              body * {
                visibility: hidden !important;
              }
              #thermal-chit,
              #thermal-chit * {
                visibility: visible !important;
              }
              #thermal-chit {
                position: fixed !important;
                left: 0 !important;
                top: 0 !important;
                width: ${paperWidth === '58MM' ? '58mm' : '80mm'} !important;
                max-width: ${paperWidth === '58MM' ? '58mm' : '80mm'} !important;
                margin: 0 !important;
                padding: 4mm !important;
                background: #ffffff !important;
              }
            }
          `}</style>
          <div id="thermal-chit" className="hidden print:block fixed inset-0 bg-white p-4 font-mono text-black text-xs">
          <div className={`${paperWidth === '58MM' ? 'max-w-[58mm] text-[10px]' : 'max-w-[80mm] text-xs'} mx-auto space-y-2`}>
            <div className="text-center border-b pb-2">
              <h2 className="text-base font-black uppercase tracking-tight">{restaurantName}</h2>
              {(taxSettings.receiptAddress || restaurantAddress) && (
                <p className="text-[10px] leading-tight whitespace-pre-line mt-0.5">
                  {taxSettings.receiptAddress || restaurantAddress}
                </p>
              )}
              {taxSettings.gstin && (
                <p className="text-[10px] font-bold mt-0.5 tracking-wider">GSTIN: {taxSettings.gstin}</p>
              )}
              {taxSettings.fssai && (
                <p className="text-[10px] text-zinc-600">FSSAI: {taxSettings.fssai}</p>
              )}
              <p className="font-bold mt-1 text-sm tracking-wider">
                {printChit.type === "KOT"
                  ? `*** KOT #${printChit.kotNumber || 1} ***`
                  : printChit.isComposition
                  ? "*** BILL OF SUPPLY ***"
                  : printCopies === 2
                  ? "*** GUEST TAX INVOICE ***"
                  : "*** TAX INVOICE ***"}
              </p>
              {printChit.type === "BILL" && printChit.isComposition && (
                <p className="text-[8.5px] leading-tight uppercase font-medium mt-0.5">
                  Composition Taxable Person, Not Eligible To Collect Tax On Supplies
                </p>
              )}
              <div className="flex justify-between text-[11px] mt-1 font-bold">
                <span>{printChit.tableOrToken}</span>
                <span>{printChit.time}</span>
              </div>
              {printChit.customerName && (
                <div className="text-left text-[10px] mt-0.5">
                  Guest: {printChit.customerName} {printChit.customerPhone ? `(${printChit.customerPhone})` : ""}
                </div>
              )}
              {printChit.type === "BILL" && printChit.b2bGstin && (
                <div className="text-left text-[10px] font-bold mt-0.5">
                  Buyer GSTIN: {printChit.b2bGstin}
                  {printChit.b2bCompany ? ` (${printChit.b2bCompany})` : ""}
                </div>
              )}
            </div>

            <table className="w-full text-left text-xs my-2">
              <thead>
                <tr className="border-b">
                  <th className="py-1">Qty</th>
                  <th className="py-1">Item</th>
                  {printChit.type === "BILL" && <th className="py-1 text-right">Amt</th>}
                </tr>
              </thead>
              <tbody>
                {printChit.items.map((it, idx) => (
                  <tr key={idx} className="border-b border-dashed border-zinc-300">
                    <td className="py-1 font-bold align-top">{it.quantity}×</td>
                    <td className="py-1 align-top">
                      <span className="font-bold">{it.name}</span>
                      {it.notes && <div className="text-[10px] italic">{it.notes}</div>}
                    </td>
                    {printChit.type === "BILL" && (
                      <td className="py-1 text-right font-bold align-top">
                        ₹{(it.price || 0) * it.quantity}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>

            {printChit.type === "BILL" && (
              <div className="border-t pt-1 space-y-1 text-xs">
                <div className="flex justify-between">
                  <span>Subtotal:</span>
                  <span>₹{printChit.subtotal}</span>
                </div>
                {printChit.packaging && printChit.packaging > 0 ? (
                  <div className="flex justify-between">
                    <span>Packaging:</span>
                    <span>₹{printChit.packaging}</span>
                  </div>
                ) : null}
                {printChit.discount && printChit.discount > 0 ? (
                  <div className="flex justify-between">
                    <span>Discount:</span>
                    <span>-₹{printChit.discount.toFixed(1)}</span>
                  </div>
                ) : null}
                {printChit.serviceCharge && printChit.serviceCharge > 0 ? (
                  <div className="flex justify-between">
                    <span>Service Charge ({printChit.serviceChargeRate || 5}%):</span>
                    <span>₹{printChit.serviceCharge.toFixed(2)}</span>
                  </div>
                ) : null}

                {/* Dynamic Tax Lines */}
                {printChit.isComposition ? (
                  <div className="flex justify-between text-[10px] italic text-zinc-600">
                    <span>GST (Composition):</span>
                    <span>₹0.00</span>
                  </div>
                ) : printChit.isInclusive ? (
                  <>
                    <div className="flex justify-between text-[10px] text-zinc-600">
                      <span>Taxes:</span>
                      <span>Included in Price</span>
                    </div>
                    <div className="text-[9.5px] text-zinc-500 pl-2">
                      (CGST {printChit.cgstRate}%: ₹{printChit.cgst?.toFixed(2)} + SGST {printChit.sgstRate}%: ₹{printChit.sgst?.toFixed(2)})
                    </div>
                  </>
                ) : (
                  (printChit.cgst !== undefined || printChit.sgst !== undefined) && (
                    <>
                      <div className="flex justify-between">
                        <span>CGST ({printChit.cgstRate || 2.5}%):</span>
                        <span>₹{printChit.cgst?.toFixed(2)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span>SGST ({printChit.sgstRate || 2.5}%):</span>
                        <span>₹{printChit.sgst?.toFixed(2)}</span>
                      </div>
                    </>
                  )
                )}

                {printChit.roundOff !== undefined && printChit.roundOff !== 0 && (
                  <div className="flex justify-between text-[10px]">
                    <span>Round-off:</span>
                    <span>{printChit.roundOff > 0 ? `+₹${printChit.roundOff}` : `-₹${Math.abs(printChit.roundOff)}`}</span>
                  </div>
                )}
                <div className="flex justify-between font-bold text-sm border-t pt-1">
                  <span>Grand Total:</span>
                  <span>₹{printChit.grandTotal}</span>
                </div>
              </div>
            )}

            <div className="text-center pt-3 text-[10px] border-t mt-3 whitespace-pre-line leading-tight">
              {printChit.type === "KOT"
                ? "KITCHEN PRODUCTION ORDER"
                : (taxSettings.receiptFooter || "Thank you for dining with us! Visit again.")}
            </div>

            {/* Merchant / Store Audit Copy (If 2 Copies Configured) */}
            {printCopies === 2 && printChit.type === "BILL" && (
              <div className="pt-6 border-t-2 border-dashed border-zinc-400 mt-6">
                <div className="text-center font-bold text-[11px] mb-2 tracking-wider">
                  *** MERCHANT AUDIT COPY ***
                </div>
                <div className="text-center pb-2 border-b">
                  <h2 className="text-sm font-black uppercase">{restaurantName}</h2>
                  <div className="flex justify-between text-[10px] mt-1 font-bold">
                    <span>{printChit.tableOrToken}</span>
                    <span>{printChit.time}</span>
                  </div>
                  {printChit.customerName && (
                    <div className="text-left text-[10px] mt-0.5">
                      Guest: {printChit.customerName} {printChit.customerPhone ? `(${printChit.customerPhone})` : ""}
                    </div>
                  )}
                  {printChit.b2bGstin && (
                    <div className="text-left text-[10px] font-bold mt-0.5">
                      Buyer GSTIN: {printChit.b2bGstin}
                    </div>
                  )}
                </div>
                <div className="py-2 space-y-1 text-[11px]">
                  <div className="flex justify-between">
                    <span>Items Total ({printChit.items.reduce((s, i) => s + i.quantity, 0)} items):</span>
                    <span>₹{printChit.subtotal}</span>
                  </div>
                  {printChit.discount && printChit.discount > 0 ? (
                    <div className="flex justify-between text-zinc-600">
                      <span>Discount:</span>
                      <span>-₹{printChit.discount.toFixed(1)}</span>
                    </div>
                  ) : null}
                  {printChit.tax && printChit.tax > 0 ? (
                    <div className="flex justify-between">
                      <span>GST:</span>
                      <span>₹{printChit.tax.toFixed(2)}</span>
                    </div>
                  ) : null}
                  <div className="flex justify-between font-bold text-xs border-t pt-1">
                    <span>Settled Total:</span>
                    <span>₹{printChit.grandTotal}</span>
                  </div>
                </div>
                <div className="text-center text-[9px] pt-1 text-zinc-500 uppercase tracking-widest">
                  --- STORE RETENTION COPY ---
                </div>
              </div>
            )}
          </div>
          </div>
        </>
      )}

      {isShiftModalOpen && restaurantId && (
        <ShiftCloseModal
          restaurantId={restaurantId}
          restaurantName={restaurantName}
          closedByName={
            typeof window !== "undefined"
              ? localStorage.getItem("tabletapy_staff_name") || "Cashier"
              : "Cashier"
          }
          variant="POS_DAY"
          blindClose={shiftBlindClose}
          defaultFloat={shiftDefaultFloat}
          openOrdersCount={openOrdersSummary.count}
          openOrdersTotal={openOrdersSummary.total}
          initialMode="CLOSE"
          onClose={() => setIsShiftModalOpen(false)}
          onShiftChanged={(next) => setActiveShift(next)}
          onSaved={(rec) => {
            setActiveShift(null);
            showToast(
              `Business day closed · ${rec.order_count ?? 0} bills (₹${Math.round(
                Number(rec.gross_sales ?? 0)
              ).toLocaleString("en-IN")})`
            );
          }}
        />
      )}
      {pendingPrintCount > 0 && (
        <button
          type="button"
          onClick={async () => {
            const res = await drainPendingPrintJobs(true);
            if (res.printed > 0) {
              showToast(`Printed ${res.printed} queued ${res.printed === 1 ? "chit" : "chits"}`);
            } else if (res.remaining > 0) {
              showToast(`Still waiting on printer (${res.remaining} queued)`);
            }
          }}
          className="fixed bottom-4 left-4 z-50 px-3.5 py-2 rounded-full bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold shadow-lg flex items-center gap-2 cursor-pointer transition-colors"
        >
          <Printer size={14} />
          <span>{pendingPrintCount} print {pendingPrintCount === 1 ? "job" : "jobs"} queued · Retry</span>
        </button>
      )}
    </div>
  );
}
