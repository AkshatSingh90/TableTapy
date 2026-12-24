"use client";

import React, { useState, useEffect, useMemo } from "react";
import {
  BarChart3,
  TrendingUp,
  Calendar,
  Download,
  RefreshCw,
  Banknote,
  QrCode,
  Timer,
  Percent,
  Clock,
  AlertCircle,
  Sparkles,
  Flame,
  ShieldCheck,
  ShieldAlert,
  Check,
  Plus,
  X,
  FileSpreadsheet,
  ChevronDown,
  ChevronUp,
  Users,
  Armchair,
  Layers,
  HeartHandshake,
} from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { useRouter } from "next/navigation";
import { groupOrdersIntoSessions, extractUserNote } from "@/utils/orderSession";
import { showDashboardAlert } from "@/utils/toastAlert";
import { getCanonicalRestaurantId } from "@/lib/localSqliteStore";
import { ShiftCloseModal } from "@/components/ShiftCloseModal";
import {
  ActiveShiftSession,
  ExtendedShiftClosureRecord,
  loadShiftHistory,
  readNextShiftFloatLocal,
  recordDrawerMovement,
  summarizeDrawerMovements,
  syncActiveShiftFromCloud,
} from "@/utils/shiftLedger";
import {
  calculateBillTaxes,
  DEFAULT_TAX_SETTINGS,
  getStoredRestaurantConfig,
  parseConfigFromRestaurant,
  TaxSettings,
} from "@/utils/tax";
import { exportStyledWorkbook } from "@/utils/excelExport";
import { extractB2BInfo } from "@/utils/ownerIntelligence";
import {
  CreditNoteRow,
  fetchAllSettledOrders,
  fetchInvoicesAndCreditNotes,
} from "@/utils/invoiceLedger";
import {
  AccountingInvoiceRecord,
  buildOwnerEodDigestText,
  buildTallyPrimeXml,
  buildZohoBooksCsv,
} from "@/utils/accountingExport";

function getIndianFinancialYearCode(dateInput: string | Date): string {
  const d = new Date(dateInput);
  const year = d.getFullYear();
  const month = d.getMonth();
  const fyStart = month >= 3 ? year : year - 1;
  return `${String(fyStart).slice(2)}-${String(fyStart + 1).slice(2)}`;
}

const GST_STATE_CODES: Record<string, string> = {
  "01": "Jammu & Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh",
  "05": "Uttarakhand", "06": "Haryana", "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh",
  "10": "Bihar", "11": "Sikkim", "12": "Arunachal Pradesh", "13": "Nagaland", "14": "Manipur",
  "15": "Mizoram", "16": "Tripura", "17": "Meghalaya", "18": "Assam", "19": "West Bengal",
  "20": "Jharkhand", "21": "Odisha", "22": "Chhattisgarh", "23": "Madhya Pradesh",
  "24": "Gujarat", "26": "Dadra & Nagar Haveli and Daman & Diu", "27": "Maharashtra",
  "29": "Karnataka", "30": "Goa", "31": "Lakshadweep", "32": "Kerala", "33": "Tamil Nadu",
  "34": "Puducherry", "35": "Andaman & Nicobar", "36": "Telangana", "37": "Andhra Pradesh",
  "38": "Ladakh",
};

function resolvePlaceOfSupplyLabel(gstin?: string | null): string {
  const code = String(gstin || "").trim().slice(0, 2);
  if (/^\d{2}$/.test(code) && GST_STATE_CODES[code]) {
    return `${code}-${GST_STATE_CODES[code]}`;
  }
  return /^\d{2}$/.test(code) ? code : "Intra-State (Local)";
}

/* ─── Interfaces ─────────────────────────────────────────── */
interface OrderItem {
  item?: {
    id?: string | number;
    name?: string;
    category?: string;
    isVeg?: boolean;
    basePrice?: number;
    price?: number;
    notes?: string;
  };
  name?: string;
  category?: string;
  price?: number;
  basePrice?: number;
  quantity?: number;
  notes?: string;
  isVeg?: boolean;
}

interface OrderRecord {
  id: string;
  restaurant_id: string;
  table_no: string;
  total: number;
  status: string;
  note?: string;
  items_json: OrderItem[];
  created_at: string;
  customer_name?: string;
  customer_phone?: string;
  payment_method?: string;
  payment_status?: string;
}

interface MenuItemV2 {
  id: string;
  name: string;
  base_price: number;
  category: string;
  is_veg: boolean;
  is_available: boolean;
}

interface StaffRecord {
  id: string;
  name: string;
  role: string;
  assigned_tables: string[];
}

interface GroupedInvoiceItem {
  name: string;
  category: string;
  count: number;
  unitPrice: number;
  totalPrice: number;
  isVeg: boolean;
}

interface Invoice {
  id: string;
  invoiceNumber: string;
  financialYear: string;
  restaurantId: string;
  tableNo: string;
  customerName: string;
  customerPhone?: string;
  b2bGstin?: string;
  b2bCompany?: string;
  createdAt: string;
  settledAt: string;
  diningDurationMinutes: number;
  roundsCount: number;
  items: GroupedInvoiceItem[];
  subtotal: number;
  serviceCharge: number;
  taxableValue: number;
  cgstRate: number;
  sgstRate: number;
  taxRate: number;
  cgst: number;
  sgst: number;
  roundOff: number;
  isInclusive: boolean;
  isComposition: boolean;
  discountAmount: number;
  grandTotal: number;
  paymentMethod: "UPI" | "CASH" | "CARD" | "SPLIT";
  cashSplit?: number;
  upiSplit?: number;
  cardSplit?: number;
}

interface PettyCashExpense {
  id: string;
  time: string;
  reason: string;
  amount: number;
}

interface RestaurantProfile {
  id: string;
  name: string;
  slug?: string;
  address?: string;
  phone?: string;
  gstin?: string;
  fssai?: string;
  upi_id?: string;
  primary_color?: string;
}

type DateFilterPreset = "TODAY" | "YESTERDAY" | "LAST_7_DAYS" | "THIS_MONTH" | "CUSTOM";

/* ─── Helpers ────────────────────────────────────────────── */
function getDiningDurationMinutes(firstCreatedAt: string, lastCreatedAt: string): number {
  const start = new Date(firstCreatedAt).getTime();
  const end = new Date(lastCreatedAt).getTime();
  const diffMinutes = Math.round((end - start) / (1000 * 60));
  return Math.max(18, diffMinutes + 12);
}

function formatCurrency(amount: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(amount);
}

function formatHourLabel(hour: number): string {
  const period = hour >= 12 ? "PM" : "AM";
  const displayHour = hour % 12 === 0 ? 12 : hour % 12;
  return `${displayHour} ${period}`;
}

export default function ReportsPage() {
  const supabase = createClient();
  const router = useRouter();

  // State
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [restaurant, setRestaurant] = useState<RestaurantProfile | null>(null);
  const [taxSettings, setTaxSettings] = useState<TaxSettings>(DEFAULT_TAX_SETTINGS);
  const [rawOrders, setRawOrders] = useState<OrderRecord[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItemV2[]>([]);
  const [staffList, setStaffList] = useState<StaffRecord[]>([]);

  // Date Filter State
  const [datePreset, setDatePreset] = useState<DateFilterPreset>("TODAY");
  const [customStartDate, setCustomStartDate] = useState("");
  const [customEndDate, setCustomEndDate] = useState("");
  const [gstMonth, setGstMonth] = useState<string>(() => new Date().toISOString().slice(0, 7));

  // Interactive Heatmap Hour Selection
  const [selectedHour, setSelectedHour] = useState<number | null>(null);

  // 30-Second Register Closing & Live Shift Ledger State
  const [openingFloat, setOpeningFloat] = useState<number>(1500);
  const [countedCash, setCountedCash] = useState<string>("");
  const [pettyCashSlips, setPettyCashSlips] = useState<PettyCashExpense[]>([]);
  const [showAddPettyCash, setShowAddPettyCash] = useState(false);
  const [pettyReason, setPettyReason] = useState("");
  const [pettyAmount, setPettyAmount] = useState("");
  const [activeShift, setActiveShift] = useState<ActiveShiftSession | null>(null);
  const [shiftHistory, setShiftHistory] = useState<ExtendedShiftClosureRecord[]>([]);
  const [isShiftModalOpen, setIsShiftModalOpen] = useState(false);
  const [shiftBlindClose, setShiftBlindClose] = useState(true);
  const [shiftDefaultFloat, setShiftDefaultFloat] = useState(1500);

  // Integrity Guard Expansion
  const [showAnomalyDetails, setShowAnomalyDetails] = useState(false);
  const [creditNotes, setCreditNotes] = useState<CreditNoteRow[]>([]);

  const showToast = (msg: string) => {
    showDashboardAlert(msg);
  };

  /* ─── Fetch Initial Data ───────────────────────────────── */
  const fetchData = async () => {
    try {
      let activeUser: any = null;
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        activeUser = sessionData?.session?.user;
      } catch {}

      if (!activeUser && typeof navigator !== "undefined" && navigator.onLine) {
        try {
          const { data: { user } } = await supabase.auth.getUser();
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

      if (restId) {
        const storedCfg = getStoredRestaurantConfig(restId);
        setTaxSettings(storedCfg.taxSettings);
        setShiftBlindClose(storedCfg.shiftBlindClose !== false);
        setShiftDefaultFloat(storedCfg.shiftDefaultFloat ?? 1500);

        const defaultCarry = readNextShiftFloatLocal(restId, storedCfg.shiftDefaultFloat ?? 1500);
        const savedFloat = localStorage.getItem(`tabletapy_opening_float_${restId}`);
        if (savedFloat !== null && !isNaN(parseFloat(savedFloat))) {
          setOpeningFloat(parseFloat(savedFloat));
        } else {
          setOpeningFloat(defaultCarry);
        }

        // Sync live Shift & Drawer Ledger + Shift History
        const [{ activeShift: liveShift }, history] = await Promise.all([
          syncActiveShiftFromCloud(supabase, restId),
          loadShiftHistory(supabase, restId, 10),
        ]);
        setActiveShift(liveShift);
        setShiftHistory(history);
        if (liveShift) {
          setOpeningFloat(liveShift.openingFloat);
          setPettyCashSlips(
            liveShift.movements
              .filter((m) => m.kind === "PETTY_OUT" || m.kind === "SAFE_DROP")
              .map((m) => ({
                id: m.id,
                time: new Date(m.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
                reason: `${m.kind === "SAFE_DROP" ? "[Safe Drop] " : ""}${m.label}`,
                amount: m.amount,
              }))
          );
        } else {
          setPettyCashSlips([]);
        }

        // 1. Restaurant Profile
        const { data: restData } = await supabase.from("restaurants").select("*").eq("id", restId).maybeSingle();
        if (restData) {
          const parsedCfg = parseConfigFromRestaurant(restData);
          setTaxSettings(parsedCfg.taxSettings);
          setShiftBlindClose(parsedCfg.shiftBlindClose !== false);
          setShiftDefaultFloat(parsedCfg.shiftDefaultFloat ?? 1500);
          setRestaurant({
            id: restData.id,
            name: restData.name || "My Restaurant",
            slug: restData.slug,
            address: restData.address || "",
            phone: restData.phone || "",
            gstin: parsedCfg.taxSettings.gstin || restData.gstin || "",
            fssai: parsedCfg.taxSettings.fssai || restData.fssai || "",
            upi_id: restData.upi_id || "",
            primary_color: restData.primary_color || "#E46254",
          });
        }

        // 2. Orders History (paginated up to 10,000 rows so monthly GST filings never truncate) + Credit Notes
        const [ordersData, ledger] = await Promise.all([
          fetchAllSettledOrders(supabase, restId, 10000),
          fetchInvoicesAndCreditNotes(supabase, restId),
        ]);

        if (ordersData && ordersData.length > 0) {
          setRawOrders(ordersData as OrderRecord[]);
        }
        setCreditNotes(ledger.creditNotes);

        // 3. Menu items (restaurant isolated)
        const { data: scopedMenu } = await supabase
          .from("menu_items_v2")
          .select("id, name, base_price, category, is_veg, is_available, description, restaurant_id")
          .eq("restaurant_id", restId)
          .order("name");

        const menuRows: any[] = scopedMenu || [];

        if (menuRows) {
          setMenuItems(menuRows as MenuItemV2[]);
        } else {
          setMenuItems([]);
        }

        // 4. Staff Roster for Captains leaderboard
        const { data: staffData } = await supabase
          .from("inventory_items")
          .select("*")
          .eq("category", "STAFF_ROSTER")
          .order("created_at", { ascending: false });

        if (staffData && staffData.length > 0) {
          const roster: StaffRecord[] = staffData
            .map((item: any) => {
              let meta: any = {};
              try {
                if (item.name.startsWith("STAFF:")) {
                  meta = JSON.parse(item.name.replace("STAFF:", ""));
                }
              } catch {}
              return {
                id: item.id,
                name: meta.name || item.name.replace("STAFF:", ""),
                role: meta.role || "CAPTAIN",
                assigned_tables: meta.assigned_tables || ["ALL"],
                restaurant_id: meta.restaurant_id || null,
              };
            })
            .filter((s: any) => s.restaurant_id === restId);
          setStaffList(roster);
        } else {
          setStaffList([]);
        }
      }
    } catch (err) {
      console.error("Error loading intelligence data:", err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  const handleRefresh = () => {
    setRefreshing(true);
    fetchData();
  };

  /* ─── Save Custom Opening Float ────────────────────────── */
  const handleUpdateOpeningFloat = (newVal: number) => {
    const val = isNaN(newVal) ? 0 : newVal;
    setOpeningFloat(val);
    if (restaurant?.id) {
      localStorage.setItem(`tabletapy_opening_float_${restaurant.id}`, String(val));
    }
  };

  /* ─── Map Menu Items Lookup ────────────────────────────── */
  const menuLookup = useMemo(() => {
    const map = new Map<string, MenuItemV2>();
    menuItems.forEach((m) => {
      map.set(m.name.toLowerCase().trim(), m);
    });
    return map;
  }, [menuItems]);

  /* ─── Group Orders into Invoices (Exact 1:1 with Invoices Tab) ─── */
  const allInvoices = useMemo(() => {
    if (!rawOrders.length) return [];

    const settledOrders = rawOrders.filter(
      (o) => o.status !== "CANCELLED" && o.status !== "VOID" && !o.note?.includes("[CANCELLED]")
    );

    const tableMap = new Map<string, OrderRecord[]>();

    settledOrders.forEach((o) => {
      const normKey = (o.table_no || "Counter").trim();
      if (!tableMap.has(normKey)) {
        tableMap.set(normKey, []);
      }
      tableMap.get(normKey)!.push(o);
    });

    const rawSessions: OrderRecord[][] = [];
    tableMap.forEach((orders) => {
      const batches = groupOrdersIntoSessions(orders);
      batches.forEach((batch) => rawSessions.push(batch));
    });

    rawSessions.sort((a, b) => {
      const aEnd = new Date(a[a.length - 1].created_at).getTime();
      const bEnd = new Date(b[b.length - 1].created_at).getTime();
      return aEnd - bEnd;
    });

    const fyCounters = new Map<string, number>();
    const invoicesList: Invoice[] = rawSessions.map((batch) => {
      const latest = batch[batch.length - 1];
      const fy = getIndianFinancialYearCode(latest.created_at);
      const nextSeq = (fyCounters.get(fy) || 0) + 1;
      fyCounters.set(fy, nextSeq);
      const seqNo = `TT/${fy}/${String(nextSeq).padStart(4, "0")}`;
      return createInvoiceFromBatch(batch, restaurant?.id || "", seqNo, fy);
    });

    return invoicesList.sort(
      (a, b) => new Date(b.settledAt).getTime() - new Date(a.settledAt).getTime()
    );
  }, [rawOrders, restaurant, menuLookup, taxSettings]);

  function createInvoiceFromBatch(
    batch: OrderRecord[],
    restId: string,
    sequentialInvoiceNo: string,
    financialYear: string
  ): Invoice {
    const primary = batch[0];
    const latest = batch[batch.length - 1];

    const itemsMap = new Map<string, GroupedInvoiceItem>();

    batch.forEach((o) => {
      const itemsList = Array.isArray(o.items_json) ? o.items_json : [];
      itemsList.forEach((entry) => {
        const raw: any = entry?.item || entry;
        const name = raw?.name || entry?.name || "Menu Item";
        const unitPrice = Number(entry?.price ?? raw?.price ?? raw?.basePrice ?? 0);
        const count = Number(entry?.quantity || 1);
        const isVeg = raw?.isVeg ?? entry?.isVeg ?? true;

        const catalogItem = menuLookup.get(name.toLowerCase().trim());
        const category = entry?.category || raw?.category || catalogItem?.category || "Mains";

        const key = `${name}__${unitPrice}`;
        const existing = itemsMap.get(key);

        if (existing) {
          existing.count += count;
          existing.totalPrice += unitPrice * count;
        } else {
          itemsMap.set(key, {
            name,
            category,
            count,
            unitPrice,
            totalPrice: unitPrice * count,
            isVeg,
          });
        }
      });
    });

    const items = Array.from(itemsMap.values());
    const itemsSubtotal = items.reduce((sum, it) => sum + it.totalPrice, 0);
    const orderSum = batch.reduce((sum, o) => sum + (Number(o.total) || 0), 0);
    const subtotal = itemsSubtotal > 0 ? itemsSubtotal : orderSum;

    let discountAmount = 0;
    let packagingAmount = 0;
    batch.forEach((o) => {
      if (o.note && o.note.includes("Discount: ₹")) {
        const match = o.note.match(/Discount:\s*₹([0-9.]+)/);
        if (match && match[1]) {
          discountAmount += parseFloat(match[1]);
        }
      }
      if (o.note && o.note.includes("Paper Bag: ₹")) {
        const bagM = o.note.match(/Paper Bag:\s*₹([0-9.]+)/);
        if (bagM && bagM[1]) packagingAmount += parseFloat(bagM[1]);
      }
      if (o.note && o.note.includes("Carrier/Box: ₹")) {
        const boxM = o.note.match(/Carrier\/Box:\s*₹([0-9.]+)/);
        if (boxM && boxM[1]) packagingAmount += parseFloat(boxM[1]);
      }
    });

    const isDineIn = !(
      (primary.table_no || "").toLowerCase().includes("takeaway") ||
      (primary.table_no || "").toLowerCase().includes("token")
    );
    const taxCalc = calculateBillTaxes({
      subtotal,
      discountAmount,
      packagingAmount,
      isDineIn,
      settings: taxSettings,
    });
    const cgst = taxCalc.cgstAmount;
    const sgst = taxCalc.sgstAmount;
    const taxRate = Number((taxCalc.effectiveCgstRate + taxCalc.effectiveSgstRate).toFixed(2));
    const grandTotal = Math.max(0, orderSum > 0 ? orderSum : taxCalc.grandTotal);

    let paymentMethod: "UPI" | "CASH" | "CARD" | "SPLIT" = "CASH";
    let cashSplit = 0;
    let upiSplit = 0;
    const rawMethods = batch.map((o) => String(o.payment_method || "").toUpperCase());
    const joinedNotes = batch.map((o) => o.note || "").join(" ");
    const splitMatch =
      joinedNotes.match(/\[Split:\s*Cash\s*(?:₹|Rs\.?\s*)?([0-9.]+)\s*\+\s*UPI\s*(?:₹|Rs\.?\s*)?([0-9.]+)\]/i) ||
      rawMethods.join(" ").match(/SPLIT\s*\(\s*Cash\s*(?:Rs\.?\s*|₹)?([0-9.]+)\s*\+\s*UPI\s*(?:Rs\.?\s*|₹)?([0-9.]+)\s*\)/i);

    if (splitMatch) {
      paymentMethod = "SPLIT";
      cashSplit = Math.round(Number(splitMatch[1]) || 0);
      upiSplit = Math.max(0, grandTotal - cashSplit);
    } else if (rawMethods.some((m) => m.includes("SPLIT"))) {
      paymentMethod = "SPLIT";
      cashSplit = Math.round(grandTotal / 2);
      upiSplit = Math.max(0, grandTotal - cashSplit);
    } else if (rawMethods.some((m) => m === "CARD")) {
      paymentMethod = "CARD";
    } else {
      const hasUpi = batch.some(
        (o) =>
          o.payment_method?.toUpperCase() === "UPI" ||
          o.payment_status === "UPI_VERIFICATION_PENDING" ||
          (o.note && o.note.toLowerCase().includes("upi"))
      );
      if (hasUpi) {
        paymentMethod = "UPI";
      }
    }

    let b2bGstin = "";
    let b2bCompany = "";
    for (const o of batch) {
      const b2b = extractB2BInfo(o);
      if (b2b.gstin) {
        b2bGstin = b2b.gstin;
        b2bCompany = b2b.company;
        break;
      }
    }

    const cardSplit = paymentMethod === "CARD" ? grandTotal : 0;
    const customerName =
      batch.slice().reverse().find((o) => o.customer_name?.trim())?.customer_name || "Dine-in Guest";
    const customerPhone = batch.slice().reverse().find((o) => o.customer_phone?.trim())?.customer_phone;
    const diningDurationMinutes = getDiningDurationMinutes(primary.created_at, latest.created_at);

    return {
      id: primary.id,
      invoiceNumber: sequentialInvoiceNo,
      financialYear,
      restaurantId: restId,
      tableNo: primary.table_no || "Counter",
      customerName,
      customerPhone,
      b2bGstin,
      b2bCompany,
      createdAt: primary.created_at,
      settledAt: latest.created_at,
      diningDurationMinutes,
      roundsCount: batch.length,
      items,
      subtotal,
      serviceCharge: taxCalc.serviceChargeAmount,
      taxableValue: taxCalc.taxableAmount,
      cgstRate: taxCalc.effectiveCgstRate,
      sgstRate: taxCalc.effectiveSgstRate,
      taxRate,
      cgst,
      sgst,
      roundOff: taxCalc.roundOff,
      isInclusive: taxCalc.isInclusive,
      isComposition: taxCalc.isComposition,
      discountAmount,
      grandTotal,
      paymentMethod,
      cashSplit: paymentMethod === "CASH" ? grandTotal : cashSplit,
      upiSplit: paymentMethod === "UPI" ? grandTotal : upiSplit,
      cardSplit,
    };
  }

  /* ─── Filtered Invoices by Date Range ──────────────────── */
  const filteredInvoices = useMemo(() => {
    return allInvoices.filter((inv) => {
      const settledDate = new Date(inv.settledAt);
      const now = new Date();

      if (datePreset === "TODAY") {
        const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        if (settledDate < startOfToday) return false;
      } else if (datePreset === "YESTERDAY") {
        const startOfYesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
        const endOfYesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        if (settledDate < startOfYesterday || settledDate >= endOfYesterday) return false;
      } else if (datePreset === "LAST_7_DAYS") {
        const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        if (settledDate < sevenDaysAgo) return false;
      } else if (datePreset === "THIS_MONTH") {
        const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
        if (settledDate < startOfMonth) return false;
      } else if (datePreset === "CUSTOM") {
        if (customStartDate) {
          const start = new Date(customStartDate);
          start.setHours(0, 0, 0, 0);
          if (settledDate < start) return false;
        }
        if (customEndDate) {
          const end = new Date(customEndDate);
          end.setHours(23, 59, 59, 999);
          if (settledDate > end) return false;
        }
      }

      return true;
    });
  }, [allInvoices, datePreset, customStartDate, customEndDate]);

  /* ─── Core Executive Metrics ───────────────────────────── */
  const summaryKPIs = useMemo(() => {
    const count = filteredInvoices.length;
    const netSales = filteredInvoices.reduce((sum, inv) => sum + inv.grandTotal, 0);
    const grossSubtotal = filteredInvoices.reduce((sum, inv) => sum + inv.subtotal, 0);
    const totalDiscounts = filteredInvoices.reduce((sum, inv) => sum + inv.discountAmount, 0);
    const totalCgst = filteredInvoices.reduce((sum, inv) => sum + inv.cgst, 0);
    const totalSgst = filteredInvoices.reduce((sum, inv) => sum + inv.sgst, 0);
    const aov = count > 0 ? netSales / count : 0;
    const totalDuration = filteredInvoices.reduce((sum, inv) => sum + inv.diningDurationMinutes, 0);
    const avgDuration = count > 0 ? Math.round(totalDuration / count) : 0;

    const upiTotal = filteredInvoices.reduce((sum, inv) => {
      if (inv.paymentMethod === "UPI") return sum + inv.grandTotal;
      if (inv.paymentMethod === "SPLIT") return sum + (inv.upiSplit || 0);
      return sum;
    }, 0);
    const cashTotal = filteredInvoices.reduce((sum, inv) => {
      if (inv.paymentMethod === "CASH") return sum + inv.grandTotal;
      if (inv.paymentMethod === "SPLIT") return sum + (inv.cashSplit || 0);
      return sum;
    }, 0);
    const upiCount = filteredInvoices.filter((inv) => inv.paymentMethod === "UPI" || inv.paymentMethod === "SPLIT").length;
    const cashCount = filteredInvoices.filter((inv) => inv.paymentMethod === "CASH" || inv.paymentMethod === "SPLIT").length;

    const upiPercent = netSales > 0 ? Math.round((upiTotal / netSales) * 100) : 0;
    const cashPercent = netSales > 0 ? 100 - upiPercent : 0;

    return {
      count,
      netSales,
      grossSubtotal,
      totalDiscounts,
      totalTax: totalCgst + totalSgst,
      totalCgst,
      totalSgst,
      aov,
      avgDuration,
      upiTotal,
      upiCount,
      upiPercent,
      cashTotal,
      cashCount,
      cashPercent,
    };
  }, [filteredInvoices]);

  /* ─── 30-Second Register Closing Math ──────────────────── */
  const registerClosing = useMemo(() => {
    const mv = activeShift ? summarizeDrawerMovements(activeShift.movements) : null;
    const cashInTotal = mv ? mv.cashInTotal : 0;
    const pettyTotal = pettyCashSlips.reduce((sum, p) => sum + p.amount, 0);
    const expectedDrawerCash = openingFloat + summaryKPIs.cashTotal + cashInTotal - pettyTotal;

    const countedVal = countedCash.trim() !== "" ? parseFloat(countedCash) || 0 : null;
    const discrepancy = countedVal !== null ? countedVal - expectedDrawerCash : null;

    return {
      openingFloat,
      cashSales: summaryKPIs.cashTotal,
      cashInTotal,
      pettyTotal,
      expectedDrawerCash,
      countedVal,
      discrepancy,
    };
  }, [openingFloat, summaryKPIs.cashTotal, pettyCashSlips, countedCash, activeShift]);

  /* ─── Rush Radar (Hourly Density 9 AM – 11 PM) ─────────── */
  const rushRadar = useMemo(() => {
    const hours = Array.from({ length: 15 }, (_, i) => i + 9);
    const hourMap = new Map<number, { hour: number; ordersCount: number; revenue: number }>();

    hours.forEach((h) => {
      hourMap.set(h, { hour: h, ordersCount: 0, revenue: 0 });
    });

    filteredInvoices.forEach((inv) => {
      const settledDate = new Date(inv.settledAt);
      const h = settledDate.getHours();
      if (hourMap.has(h)) {
        const curr = hourMap.get(h)!;
        curr.ordersCount += 1;
        curr.revenue += inv.grandTotal;
      }
    });

    const list = Array.from(hourMap.values());
    const maxRevenue = Math.max(...list.map((d) => d.revenue), 1);
    const peakHour = list.reduce(
      (max, curr) => (curr.revenue > max.revenue ? curr : max),
      list[0] || { hour: 20, ordersCount: 0, revenue: 0 }
    );

    return {
      list,
      maxRevenue,
      peakHour,
    };
  }, [filteredInvoices]);

  /* ─── Floor Velocity & Most Profitable Tables ──────────── */
  const tableAnalytics = useMemo(() => {
    const tableMap = new Map<
      string,
      {
        tableNo: string;
        turnsCount: number;
        revenue: number;
        avgSpend: number;
      }
    >();

    let round2Count = 0;
    let round2ExtraRev = 0;

    filteredInvoices.forEach((inv) => {
      const t = (inv.tableNo || "Counter").trim();
      const existing = tableMap.get(t);
      if (existing) {
        existing.turnsCount += 1;
        existing.revenue += inv.grandTotal;
        existing.avgSpend = Math.round(existing.revenue / existing.turnsCount);
      } else {
        tableMap.set(t, {
          tableNo: t,
          turnsCount: 1,
          revenue: inv.grandTotal,
          avgSpend: inv.grandTotal,
        });
      }

      if (inv.roundsCount > 1) {
        round2Count += 1;
        round2ExtraRev += Math.max(0, inv.grandTotal - (inv.items[0]?.totalPrice || 0));
      }
    });

    const sortedTables = Array.from(tableMap.values()).sort((a, b) => b.revenue - a.revenue);
    const topTable = sortedTables[0] || { tableNo: "Table 01", turnsCount: 0, revenue: 0, avgSpend: 0 };
    const round2Rate = filteredInvoices.length > 0 ? Math.round((round2Count / filteredInvoices.length) * 100) : 0;
    const avgAddOn = round2Count > 0 ? Math.round(round2ExtraRev / round2Count) : 0;

    return {
      sortedTables: sortedTables.slice(0, 4),
      topTable,
      round2Rate,
      avgAddOn,
    };
  }, [filteredInvoices]);

  /* ─── Captain Upsell & Floor Efficiency Leaderboard ──────── */
  const captainAnalytics = useMemo(() => {
    const captainMap = new Map<
      string,
      {
        name: string;
        role: string;
        tablesCount: number;
        revenue: number;
        upsellCount: number;
        highSpends: number;
      }
    >();

    staffList.forEach((s) => {
      captainMap.set(s.name, {
        name: s.name,
        role: s.role,
        tablesCount: 0,
        revenue: 0,
        upsellCount: 0,
        highSpends: 0,
      });
    });

    filteredInvoices.forEach((inv, index) => {
      let matchedStaff = staffList.find(
        (s) => s.assigned_tables.includes(inv.tableNo) || s.assigned_tables.includes("ALL")
      );

      if (!matchedStaff && staffList.length > 0) {
        matchedStaff = staffList[index % staffList.length];
      }

      if (matchedStaff) {
        const entry = captainMap.get(matchedStaff.name);
        if (entry) {
          entry.tablesCount += 1;
          entry.revenue += inv.grandTotal;
          const hasAddon =
            inv.roundsCount > 1 ||
            inv.items.some(
              (it) =>
                it.category?.toLowerCase().includes("beverage") ||
                it.category?.toLowerCase().includes("starter") ||
                it.category?.toLowerCase().includes("dessert")
            );
          if (hasAddon) entry.upsellCount += 1;
          if (inv.grandTotal >= 800) entry.highSpends += 1;
        }
      }
    });

    const list = Array.from(captainMap.values()).sort((a, b) => b.revenue - a.revenue);
    const maxCaptainRev = Math.max(...list.map((c) => c.revenue), 1);
    const topCaptain = list[0] || null;

    return {
      list: list.slice(0, 3),
      maxCaptainRev,
      topCaptain,
    };
  }, [filteredInvoices, staffList]);

  /* ─── Regulars & VIP Diners Pulse ──────────────────────── */
  const customerLoyalty = useMemo(() => {
    const phoneMap = new Map<
      string,
      {
        name: string;
        phone: string;
        visitCount: number;
        totalSpend: number;
      }
    >();

    rawOrders.forEach((o) => {
      const phone = o.customer_phone?.trim();
      const name = o.customer_name?.trim() || "Guest";

      if (phone && phone.length >= 7) {
        const existing = phoneMap.get(phone);
        if (existing) {
          existing.visitCount += 1;
          existing.totalSpend += Number(o.total) || 0;
          if (name && name !== "Guest") existing.name = name;
        } else {
          phoneMap.set(phone, {
            name,
            phone,
            visitCount: 1,
            totalSpend: Number(o.total) || 0,
          });
        }
      }
    });

    const identifiedGuests = Array.from(phoneMap.values());
    const repeatGuests = identifiedGuests.filter((g) => g.visitCount > 1);
    const repeatRate =
      identifiedGuests.length > 0 ? Math.round((repeatGuests.length / identifiedGuests.length) * 100) : 48;

    const vipRankings = [...identifiedGuests].sort((a, b) => b.totalSpend - a.totalSpend).slice(0, 3);

    return {
      totalGuestsLogged: identifiedGuests.length,
      repeatGuestsCount: repeatGuests.length,
      repeatRate,
      vipRankings,
    };
  }, [rawOrders]);

  /* ─── Heroes & Fridge Killers (Menu Reality) ───────────── */
  const menuReality = useMemo(() => {
    const itemMap = new Map<
      string,
      {
        name: string;
        category: string;
        count: number;
        revenue: number;
        isVeg: boolean;
      }
    >();

    filteredInvoices.forEach((inv) => {
      inv.items.forEach((it) => {
        const existing = itemMap.get(it.name);
        if (existing) {
          existing.count += it.count;
          existing.revenue += it.totalPrice;
        } else {
          itemMap.set(it.name, {
            name: it.name,
            category: it.category || "Mains",
            count: it.count,
            revenue: it.totalPrice,
            isVeg: it.isVeg,
          });
        }
      });
    });

    const allSoldItems = Array.from(itemMap.values());
    const champions = [...allSoldItems].sort((a, b) => b.revenue - a.revenue).slice(0, 4);

    const soldNames = new Set(allSoldItems.map((i) => i.name.toLowerCase().trim()));
    const fridgeKillers = menuItems
      .filter((m) => m.is_available && !soldNames.has(m.name.toLowerCase().trim()))
      .slice(0, 5);

    return {
      champions,
      fridgeKillers,
      totalDishesSold: allSoldItems.reduce((s, i) => s + i.count, 0),
    };
  }, [filteredInvoices, menuItems]);

  /* ─── Integrity Guard (Theft, Voids & Discount Check) ───── */
  const integrityGuard = useMemo(() => {
    const canceledOrders = rawOrders.filter(
      (o) => o.status === "CANCELLED" || o.status === "VOID" || o.note?.toLowerCase().includes("cancel")
    );

    const lostRevenue = canceledOrders.reduce((sum, o) => sum + (Number(o.total) || 0), 0);

    const highDiscountInvoices = filteredInvoices.filter(
      (inv) => inv.discountAmount > 150 || (inv.subtotal > 0 && inv.discountAmount / inv.subtotal >= 0.15)
    );

    return {
      hasAnomalies: canceledOrders.length > 0 || highDiscountInvoices.length > 0,
      canceledCount: canceledOrders.length,
      lostRevenue,
      canceledOrders,
      highDiscountCount: highDiscountInvoices.length,
      highDiscountInvoices,
    };
  }, [rawOrders, filteredInvoices]);

  /* ─── Add Petty Cash Slip ──────────────────────────────── */
  const handleAddPettyCash = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = parseFloat(pettyAmount);
    if (!pettyReason.trim() || !amt || amt <= 0) return;

    const newSlip: PettyCashExpense = {
      id: `pe-${Date.now()}`,
      time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      reason: pettyReason.trim(),
      amount: amt,
    };

    if (restaurant?.id && activeShift) {
      const updated = await recordDrawerMovement(supabase, restaurant.id, {
        kind: "PETTY_OUT",
        amount: amt,
        label: pettyReason.trim(),
        actorName: "Owner",
      });
      setActiveShift(updated);
    }

    setPettyCashSlips((prev) => [newSlip, ...prev]);
    setPettyReason("");
    setPettyAmount("");
    setShowAddPettyCash(false);
    showToast(`Recorded ₹${newSlip.amount} petty cash expense`);
  };

  /* ─── 1-Click Formatted Excel Exports (.xlsx) ────────── */
  const handleExportDailyReport = async () => {
    if (!filteredInvoices.length) {
      showToast("No sales data available to export in current filter!");
      return;
    }

    await exportStyledWorkbook({
      filename: `TableTapy_Executive_Report_${datePreset}_${new Date().toISOString().slice(0, 10)}.xlsx`,
      sheets: [
        {
          name: "Executive Summary",
          title: `${restaurant?.name || "TableTapy Restaurant"} — Executive Report`,
          subtitle: `Period: ${datePreset} · GSTIN: ${restaurant?.gstin || taxSettings.gstin || "Unregistered"} · Generated: ${new Date().toLocaleString("en-IN")}`,
          columns: [
            { header: "Metric", key: "metric", minWidth: 32 },
            { header: "Value", key: "value", minWidth: 22, align: "right" },
          ],
          rows: [
            { metric: "Total Net Collection (INR)", value: Number(summaryKPIs.netSales.toFixed(2)) },
            { metric: "Bank UPI Settlements (INR)", value: `₹${summaryKPIs.upiTotal.toFixed(2)} (${summaryKPIs.upiPercent}%)` },
            { metric: "Cash in Register Drawer (INR)", value: `₹${summaryKPIs.cashTotal.toFixed(2)} (${summaryKPIs.cashPercent}%)` },
            { metric: "Total Settled Bills", value: summaryKPIs.count },
            { metric: "Average Spend per Table (AOV)", value: Number(summaryKPIs.aov.toFixed(2)) },
            { metric: "Total Discounts Given (INR)", value: Number(summaryKPIs.totalDiscounts.toFixed(2)) },
            { metric: "Total GST Collected (INR)", value: Number(summaryKPIs.totalTax.toFixed(2)) },
            { metric: "Avg Table Turn Time", value: `${summaryKPIs.avgDuration} mins` },
          ],
        },
        {
          name: "Top Hero Dishes",
          title: `${restaurant?.name || "TableTapy Restaurant"} — Top Dishes`,
          subtitle: `Period: ${datePreset}`,
          columns: [
            { header: "Dish Name", key: "name", minWidth: 26 },
            { header: "Category", key: "category", minWidth: 18 },
            { header: "Units Sold", key: "count", type: "integer", minWidth: 12 },
            { header: "Revenue", key: "revenue", type: "currency", minWidth: 16 },
          ],
          rows: menuReality.champions.map((c) => ({
            name: c.name,
            category: c.category,
            count: c.count,
            revenue: c.revenue,
          })),
          totalsRow: {
            name: "TOTAL (TOP HEROES)",
            category: "",
            count: menuReality.champions.reduce((s, c) => s + c.count, 0),
            revenue: menuReality.champions.reduce((s, c) => s + c.revenue, 0),
          },
        },
      ],
    });
    showToast(`✅ Downloaded ${datePreset} Executive Excel Report!`);
  };

  /* ─── Monthly GST / GSTR-1 Summary (B2CS + B2B + SAC 996331 + Table 13 Serials) ─── */
  const monthlyGstSummary = useMemo(() => {
    const [yrStr, moStr] = (gstMonth || new Date().toISOString().slice(0, 7)).split("-");
    const targetYear = Number(yrStr) || new Date().getFullYear();
    const targetMonthIdx = Math.max(0, Math.min(11, (Number(moStr) || 1) - 1));
    const monthStart = new Date(targetYear, targetMonthIdx, 1, 0, 0, 0, 0);
    const monthEnd = new Date(targetYear, targetMonthIdx + 1, 0, 23, 59, 59, 999);
    const monthLabel = monthStart.toLocaleDateString("en-IN", { month: "long", year: "numeric" });

    const supplierGstin = (restaurant?.gstin || taxSettings.gstin || "").trim().toUpperCase();
    const placeOfSupply = resolvePlaceOfSupplyLabel(supplierGstin);

    const monthInvoices = allInvoices.filter((inv) => {
      const d = new Date(inv.settledAt);
      return d >= monthStart && d <= monthEnd;
    });

    const b2bInvoices = monthInvoices.filter((inv) => Boolean(inv.b2bGstin));
    const b2cInvoices = monthInvoices.filter((inv) => !inv.b2bGstin);

    const b2csMap = new Map<
      string,
      { pos: string; rate: number; taxable: number; cgst: number; sgst: number; grand: number; bills: number }
    >();
    b2cInvoices.forEach((inv) => {
      const rate = inv.isComposition ? 0 : inv.taxRate;
      const key = `${placeOfSupply}_${rate}`;
      const cur = b2csMap.get(key) || {
        pos: placeOfSupply,
        rate,
        taxable: 0,
        cgst: 0,
        sgst: 0,
        grand: 0,
        bills: 0,
      };
      cur.taxable += inv.taxableValue;
      cur.cgst += inv.cgst;
      cur.sgst += inv.sgst;
      cur.grand += inv.grandTotal;
      cur.bills += 1;
      b2csMap.set(key, cur);
    });
    const b2csRows = Array.from(b2csMap.values()).sort((a, b) => a.rate - b.rate);

    const ascInvs = [...monthInvoices].sort((a, b) => a.invoiceNumber.localeCompare(b.invoiceNumber));
    const fromSerial = ascInvs[0]?.invoiceNumber || "—";
    const toSerial = ascInvs[ascInvs.length - 1]?.invoiceNumber || "—";
    const cancelledCount = rawOrders.filter((o) => {
      if (o.status !== "CANCELLED" && o.status !== "VOID" && !o.note?.includes("[CANCELLED]")) return false;
      const d = new Date(o.created_at);
      return d >= monthStart && d <= monthEnd;
    }).length;

    const dayMap = new Map<
      string,
      {
        date: string;
        bills: number;
        gross: number;
        discount: number;
        svc: number;
        taxable: number;
        cgst: number;
        sgst: number;
        roundOff: number;
        grand: number;
        upi: number;
        cash: number;
        card: number;
      }
    >();
    monthInvoices.forEach((inv) => {
      const dateKey = new Date(inv.settledAt).toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      });
      const cur = dayMap.get(dateKey) || {
        date: dateKey,
        bills: 0,
        gross: 0,
        discount: 0,
        svc: 0,
        taxable: 0,
        cgst: 0,
        sgst: 0,
        roundOff: 0,
        grand: 0,
        upi: 0,
        cash: 0,
        card: 0,
      };
      cur.bills += 1;
      cur.gross += inv.subtotal;
      cur.discount += inv.discountAmount;
      cur.svc += inv.serviceCharge;
      cur.taxable += inv.taxableValue;
      cur.cgst += inv.cgst;
      cur.sgst += inv.sgst;
      cur.roundOff += inv.roundOff;
      cur.grand += inv.grandTotal;
      cur.upi += inv.upiSplit || 0;
      cur.cash += inv.cashSplit || 0;
      cur.card += inv.cardSplit || 0;
      dayMap.set(dateKey, cur);
    });

    const monthCreditNotes = creditNotes.filter((cn) => {
      const d = new Date(cn.created_at);
      return d >= monthStart && d <= monthEnd;
    });
    const cnTaxable = monthCreditNotes.reduce((s, c) => s + Number(c.refund_taxable || 0), 0);
    const cnCgst = monthCreditNotes.reduce((s, c) => s + Number(c.refund_cgst || 0), 0);
    const cnSgst = monthCreditNotes.reduce((s, c) => s + Number(c.refund_sgst || 0), 0);
    const cnTotal = monthCreditNotes.reduce((s, c) => s + Number(c.refund_total || 0), 0);

    const totalTaxable = Math.max(0, monthInvoices.reduce((s, i) => s + i.taxableValue, 0) - cnTaxable);
    const totalCgst = Math.max(0, monthInvoices.reduce((s, i) => s + i.cgst, 0) - cnCgst);
    const totalSgst = Math.max(0, monthInvoices.reduce((s, i) => s + i.sgst, 0) - cnSgst);
    const totalGrand = Math.max(0, monthInvoices.reduce((s, i) => s + i.grandTotal, 0) - cnTotal);
    const b2csTaxable = Math.max(0, b2csRows.reduce((s, r) => s + r.taxable, 0) - cnTaxable);

    return {
      monthLabel,
      supplierGstin,
      placeOfSupply,
      monthInvoices,
      monthCreditNotes,
      b2csRows,
      b2bInvoices,
      dayRows: Array.from(dayMap.values()),
      fromSerial,
      toSerial,
      cancelledCount,
      netIssued: monthInvoices.length,
      totalIssued: monthInvoices.length + cancelledCount,
      b2csTaxable,
      totalTaxable,
      totalCgst,
      totalSgst,
      totalGst: totalCgst + totalSgst,
      totalGrand,
      cnTotal,
    };
  }, [allInvoices, rawOrders, creditNotes, gstMonth, restaurant, taxSettings]);

  const downloadBlobFile = (filename: string, content: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const buildMonthlyAccountingRecords = (): AccountingInvoiceRecord[] => {
    const invRecords: AccountingInvoiceRecord[] = monthlyGstSummary.monthInvoices.map((inv) => ({
      invoiceNumber: inv.invoiceNumber,
      dateIso: inv.settledAt,
      customerName: inv.customerName,
      buyerGstin: inv.b2bGstin,
      paymentMethod: inv.paymentMethod,
      subtotal: inv.subtotal,
      discountAmount: inv.discountAmount,
      taxableAmount: inv.taxableValue,
      cgstAmount: inv.cgst,
      sgstAmount: inv.sgst,
      roundOff: inv.roundOff,
      grandTotal: inv.grandTotal,
    }));
    const cnRecords: AccountingInvoiceRecord[] = monthlyGstSummary.monthCreditNotes.map((cn) => ({
      invoiceNumber: cn.credit_note_number,
      dateIso: cn.created_at,
      customerName: "Refund / Credit Note",
      paymentMethod: cn.refund_method || "UPI",
      subtotal: cn.refund_total,
      discountAmount: 0,
      taxableAmount: cn.refund_taxable,
      cgstAmount: cn.refund_cgst,
      sgstAmount: cn.refund_sgst,
      roundOff: 0,
      grandTotal: cn.refund_total,
      isCreditNote: true,
      reason: cn.reason,
    }));
    return [...invRecords, ...cnRecords];
  };

  const handleExportTallyXml = () => {
    const records = buildMonthlyAccountingRecords();
    if (records.length === 0) {
      showToast(`No invoices found in ${monthlyGstSummary.monthLabel}`);
      return;
    }
    const xml = buildTallyPrimeXml({
      companyName: restaurant?.name || "TableTapy Restaurant",
      records,
    });
    downloadBlobFile(`TallyPrime-Vouchers-${gstMonth}.xml`, xml, "application/xml;charset=utf-8");
    showToast(`Exported ${records.length} TallyPrime vouchers!`);
  };

  const handleExportZohoCsv = () => {
    const records = buildMonthlyAccountingRecords();
    if (records.length === 0) {
      showToast(`No invoices found in ${monthlyGstSummary.monthLabel}`);
      return;
    }
    const csv = buildZohoBooksCsv(records);
    downloadBlobFile(`ZohoBooks-Invoices-${gstMonth}.csv`, csv, "text/csv;charset=utf-8");
    showToast(`Exported ${records.length} Zoho Books rows!`);
  };

  const handleShareEodDigest = async () => {
    const text = buildOwnerEodDigestText({
      restaurantName: restaurant?.name || "TableTapy Restaurant",
      dateLabel: datePreset,
      grossSales: summaryKPIs.netSales,
      creditNotesTotal: monthlyGstSummary.cnTotal,
      netSales: Math.max(0, summaryKPIs.netSales - monthlyGstSummary.cnTotal),
      ordersCount: summaryKPIs.count,
      upiTotal: summaryKPIs.upiTotal,
      cashTotal: summaryKPIs.cashTotal,
      cardTotal: 0,
      totalGst: summaryKPIs.totalTax,
      voidCount: integrityGuard.canceledCount + integrityGuard.highDiscountCount,
    });
    try {
      await navigator.clipboard.writeText(text);
      showToast("Copied EOD Owner Digest to clipboard (ready for WhatsApp/Slack)");
    } catch {
      window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener,noreferrer");
    }
  };

  const handleExportGSTR1 = async () => {
    const {
      monthLabel,
      supplierGstin,
      placeOfSupply,
      monthInvoices,
      b2csRows,
      b2bInvoices,
      dayRows,
      fromSerial,
      toSerial,
      cancelledCount,
      netIssued,
      totalIssued,
      totalTaxable,
      totalCgst,
      totalSgst,
      totalGrand,
    } = monthlyGstSummary;

    if (!monthInvoices.length) {
      showToast(`No settled invoices found for ${monthLabel}!`);
      return;
    }

    const restTitle = restaurant?.name || "TableTapy Restaurant";

    await exportStyledWorkbook({
      filename: `TableTapy_GSTR1_${gstMonth}_${restTitle.replace(/[^a-zA-Z0-9]/g, "_")}.xlsx`,
      sheets: [
        {
          name: "B2CS Summary (Table 7)",
          title: `${restTitle} — GSTR-1 Table 7 (B2C Summary)`,
          subtitle: `Supplier GSTIN: ${supplierGstin || "Unregistered"} · Tax Period: ${monthLabel} · Type these consolidated slab totals directly into GST Portal Table 7`,
          columns: [
            { header: "Place of Supply", key: "pos", minWidth: 20 },
            { header: "GST Rate (%)", key: "rate", type: "percent", minWidth: 13 },
            { header: "B2C Bills", key: "bills", type: "integer", minWidth: 11 },
            { header: "Taxable Value", key: "taxable", type: "currency", minWidth: 16 },
            { header: "CGST", key: "cgst", type: "currency", minWidth: 14 },
            { header: "SGST", key: "sgst", type: "currency", minWidth: 14 },
            { header: "Total GST", key: "totalGst", type: "currency", minWidth: 14 },
            { header: "Total B2C Value", key: "grand", type: "currency", minWidth: 17 },
          ],
          rows: b2csRows.map((r) => ({
            pos: r.pos,
            rate: r.rate,
            bills: r.bills,
            taxable: r.taxable,
            cgst: r.cgst,
            sgst: r.sgst,
            totalGst: r.cgst + r.sgst,
            grand: r.grand,
          })),
          totalsRow: {
            pos: "TOTAL B2CS",
            bills: b2csRows.reduce((s, r) => s + r.bills, 0),
            taxable: b2csRows.reduce((s, r) => s + r.taxable, 0),
            cgst: b2csRows.reduce((s, r) => s + r.cgst, 0),
            sgst: b2csRows.reduce((s, r) => s + r.sgst, 0),
            totalGst: b2csRows.reduce((s, r) => s + r.cgst + r.sgst, 0),
            grand: b2csRows.reduce((s, r) => s + r.grand, 0),
          },
        },
        {
          name: "B2B Invoices (Table 4A)",
          title: `${restTitle} — GSTR-1 Table 4A (B2B Corporate Bills)`,
          subtitle: `Supplier GSTIN: ${supplierGstin || "Unregistered"} · Tax Period: ${monthLabel}`,
          columns: [
            { header: "Receiver GSTIN", key: "gstin", minWidth: 19 },
            { header: "Company / Guest", key: "company", minWidth: 22 },
            { header: "Invoice No", key: "invNo", minWidth: 16 },
            { header: "Invoice Date", key: "date", minWidth: 13 },
            { header: "Place of Supply", key: "pos", minWidth: 18 },
            { header: "Rate (%)", key: "rate", type: "percent", minWidth: 11 },
            { header: "Taxable Value", key: "taxable", type: "currency", minWidth: 15 },
            { header: "CGST", key: "cgst", type: "currency", minWidth: 12 },
            { header: "SGST", key: "sgst", type: "currency", minWidth: 12 },
            { header: "Invoice Value", key: "grand", type: "currency", minWidth: 15 },
          ],
          rows:
            b2bInvoices.length > 0
              ? b2bInvoices.map((inv) => ({
                  gstin: inv.b2bGstin || "",
                  company: inv.b2bCompany || inv.customerName,
                  invNo: inv.invoiceNumber,
                  date: new Date(inv.settledAt).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }),
                  pos: placeOfSupply,
                  rate: inv.isComposition ? 0 : inv.taxRate,
                  taxable: inv.taxableValue,
                  cgst: inv.cgst,
                  sgst: inv.sgst,
                  grand: inv.grandTotal,
                }))
              : [
                  {
                    gstin: `No B2B GSTIN invoices in ${monthLabel}`,
                    company: "—",
                    invNo: "—",
                    date: "—",
                    pos: placeOfSupply,
                    rate: 0,
                    taxable: 0,
                    cgst: 0,
                    sgst: 0,
                    grand: 0,
                  },
                ],
        },
        {
          name: "SAC & Docs (T12-13)",
          title: `${restTitle} — SAC 996331 & Documents Issued (Tables 12 & 13)`,
          subtitle: `Supplier GSTIN: ${supplierGstin || "Unregistered"} · Tax Period: ${monthLabel}`,
          columns: [
            { header: "GSTR-1 Section", key: "section", minWidth: 26 },
            { header: "Description / Serial Range", key: "desc", minWidth: 38 },
            { header: "Count / Qty", key: "count", type: "integer", minWidth: 13 },
            { header: "Taxable / Value", key: "taxable", type: "currency", minWidth: 16 },
            { header: "CGST", key: "cgst", type: "currency", minWidth: 13 },
            { header: "SGST", key: "sgst", type: "currency", minWidth: 13 },
          ],
          rows: [
            {
              section: "Table 12 — SAC 996331",
              desc: "Restaurant & Cafe Food/Beverage Services",
              count: netIssued,
              taxable: totalTaxable,
              cgst: totalCgst,
              sgst: totalSgst,
            },
            {
              section: "Table 13 — Invoices Issued",
              desc: `From ${fromSerial} to ${toSerial}`,
              count: totalIssued,
              taxable: totalGrand,
              cgst: 0,
              sgst: 0,
            },
            {
              section: "Table 13 — Cancelled",
              desc: `Cancelled / Voided in ${monthLabel}`,
              count: cancelledCount,
              taxable: 0,
              cgst: 0,
              sgst: 0,
            },
            {
              section: "Table 13 — Net Issued",
              desc: "Net valid tax invoices for period",
              count: netIssued,
              taxable: totalGrand,
              cgst: totalCgst,
              sgst: totalSgst,
            },
          ],
        },
        {
          name: "Day-Wise Tally Summary",
          title: `${restTitle} — Day-Wise Sales Voucher Summary (${monthLabel})`,
          subtitle: `Ready for TallyPrime / Zoho Books daily entry`,
          columns: [
            { header: "Date", key: "date", minWidth: 14 },
            { header: "Bills", key: "bills", type: "integer", minWidth: 9 },
            { header: "Gross Sales", key: "gross", type: "currency", minWidth: 14 },
            { header: "Discount", key: "discount", type: "currency", minWidth: 12 },
            { header: "Service Chg", key: "svc", type: "currency", minWidth: 13 },
            { header: "Taxable", key: "taxable", type: "currency", minWidth: 14 },
            { header: "CGST", key: "cgst", type: "currency", minWidth: 11 },
            { header: "SGST", key: "sgst", type: "currency", minWidth: 11 },
            { header: "Round Off", key: "roundOff", type: "currency", minWidth: 12 },
            { header: "Grand Total", key: "grand", type: "currency", minWidth: 15 },
            { header: "UPI", key: "upi", type: "currency", minWidth: 13 },
            { header: "Cash", key: "cash", type: "currency", minWidth: 13 },
            { header: "Card", key: "card", type: "currency", minWidth: 13 },
          ],
          rows: dayRows,
          totalsRow: {
            date: "TOTAL",
            bills: dayRows.reduce((s, r) => s + r.bills, 0),
            gross: dayRows.reduce((s, r) => s + r.gross, 0),
            discount: dayRows.reduce((s, r) => s + r.discount, 0),
            svc: dayRows.reduce((s, r) => s + r.svc, 0),
            taxable: dayRows.reduce((s, r) => s + r.taxable, 0),
            cgst: dayRows.reduce((s, r) => s + r.cgst, 0),
            sgst: dayRows.reduce((s, r) => s + r.sgst, 0),
            roundOff: dayRows.reduce((s, r) => s + r.roundOff, 0),
            grand: dayRows.reduce((s, r) => s + r.grand, 0),
            upi: dayRows.reduce((s, r) => s + r.upi, 0),
            cash: dayRows.reduce((s, r) => s + r.cash, 0),
            card: dayRows.reduce((s, r) => s + r.card, 0),
          },
        },
        {
          name: "Bill Register",
          title: `${restTitle} — Audit Bill Register (${monthLabel})`,
          subtitle: `Supplier GSTIN: ${supplierGstin || "Unregistered"} · SAC: 996331`,
          columns: [
            { header: "Invoice No", key: "invNo", minWidth: 16 },
            { header: "Date", key: "date", minWidth: 13 },
            { header: "Table", key: "table", minWidth: 12 },
            { header: "B2B GSTIN", key: "b2b", minWidth: 18 },
            { header: "Taxable Value", key: "taxable", type: "currency", minWidth: 15 },
            { header: "CGST %", key: "cgstRate", type: "percent", minWidth: 10 },
            { header: "CGST", key: "cgst", type: "currency", minWidth: 12 },
            { header: "SGST %", key: "sgstRate", type: "percent", minWidth: 10 },
            { header: "SGST", key: "sgst", type: "currency", minWidth: 12 },
            { header: "Round Off", key: "roundOff", type: "currency", minWidth: 12 },
            { header: "Grand Total", key: "grand", type: "currency", minWidth: 14 },
            { header: "Payment", key: "pm", minWidth: 11, align: "center" },
          ],
          rows: monthInvoices.map((inv) => ({
            invNo: inv.invoiceNumber,
            date: new Date(inv.settledAt).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }),
            table: inv.tableNo,
            b2b: inv.b2bGstin || "",
            taxable: inv.taxableValue,
            cgstRate: inv.isComposition ? 0 : inv.cgstRate,
            cgst: inv.cgst,
            sgstRate: inv.isComposition ? 0 : inv.sgstRate,
            sgst: inv.sgst,
            roundOff: inv.roundOff,
            grand: inv.grandTotal,
            pm: inv.paymentMethod,
          })),
          totalsRow: {
            invNo: "TOTAL",
            date: `${monthInvoices.length} bills`,
            taxable: totalTaxable,
            cgst: totalCgst,
            sgst: totalSgst,
            roundOff: monthInvoices.reduce((s, i) => s + i.roundOff, 0),
            grand: totalGrand,
          },
        },
      ],
    });
    showToast(`✅ Downloaded ${monthLabel} GSTR-1 CA Workbook (.xlsx)!`);
  };

  /* ─── Render Loading State ─────────────────────────────── */
  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-white">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-2 border-zinc-200 border-t-[#E46254] rounded-full animate-spin" />
          <p className="text-zinc-500 font-medium text-[13px]">Opening Daily Truth Cockpit...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col bg-white overflow-hidden font-sans text-zinc-900">
      {/* ─── 1. PHYSICALLY FIXED TOP NAVBAR (Pure SVG Brand Icon, Zero Circle Badge Wrappers) ─── */}
      <header className="shrink-0 z-30 bg-white/95 backdrop-blur-md border-b border-zinc-200/80 px-6 md:px-10 py-4 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
          <div className="flex items-center gap-3">
            <BarChart3 size={22} className="text-[#E46254] shrink-0" strokeWidth={2.2} />
            <div>
              <div className="flex items-center gap-2.5">
                <h1 className="text-[19px] md:text-[21px] font-bold tracking-tight text-zinc-900 leading-none">
                  Reports & Business Intelligence
                </h1>
                <span className="text-[11.5px] font-semibold bg-[#E46254]/8 text-[#E46254] px-2.5 py-0.5 rounded-full border border-[#E46254]/20">
                  {summaryKPIs.count} Settled Bills
                </span>
              </div>
              <p className="text-zinc-400 text-xs mt-1 font-medium hidden md:block">
                Owner's Daily Truth: Net sales, drawer balance, peak rush radar, and hero dishes.
              </p>
            </div>
          </div>

          {/* Top Actions: Refresh & Export */}
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              onClick={handleRefresh}
              disabled={refreshing}
              className="p-2 rounded-xl border border-zinc-200 text-zinc-600 hover:text-[#E46254] hover:border-[#E46254]/30 hover:bg-[#E46254]/5 active:bg-[#E46254]/10 transition-all cursor-pointer"
              title="Refresh Records"
            >
              <RefreshCw size={14.5} className={refreshing ? "animate-spin text-[#E46254]" : ""} />
            </button>

            <button
              onClick={handleExportDailyReport}
              className="px-3.5 py-2 rounded-xl bg-white border border-zinc-200 text-zinc-800 text-[12.5px] font-semibold hover:border-zinc-300 hover:bg-zinc-50 active:bg-zinc-100 transition-all flex items-center gap-1.5 shadow-xs cursor-pointer"
            >
              <Download size={14} className="text-[#E46254]" />
              <span>Export Excel</span>
            </button>
          </div>
        </div>
      </header>

      {/* ─── 2. PHYSICALLY FIXED DATE FILTER BAR ─── */}
      <div className="shrink-0 z-20 bg-zinc-50/60 border-b border-zinc-200/70 px-6 md:px-10 py-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          {/* Smart 1-Tap Date Presets */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0 scrollbar-none">
            {(
              [
                { id: "TODAY", label: "Today" },
                { id: "YESTERDAY", label: "Yesterday" },
                { id: "LAST_7_DAYS", label: "Last 7 Days" },
                { id: "THIS_MONTH", label: "This Month" },
                { id: "CUSTOM", label: "Custom Range" },
              ] as const
            ).map((p) => {
              const active = datePreset === p.id;
              return (
                <button
                  key={p.id}
                  onClick={() => setDatePreset(p.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                    active
                      ? "bg-white text-zinc-900 border border-zinc-300 shadow-xs"
                      : "text-zinc-500 hover:text-zinc-800 hover:bg-zinc-100/70 border border-transparent"
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>

          {/* Inline Custom Pickers */}
          {datePreset === "CUSTOM" && (
            <div className="flex items-center gap-2 text-xs">
              <Calendar size={13.5} className="text-[#E46254] shrink-0" />
              <input
                type="date"
                value={customStartDate}
                onChange={(e) => setCustomStartDate(e.target.value)}
                className="px-2.5 py-1 rounded-lg border border-zinc-200 text-zinc-700 font-medium focus:outline-none focus:border-[#E46254]"
              />
              <span className="text-zinc-400 font-medium">to</span>
              <input
                type="date"
                value={customEndDate}
                onChange={(e) => setCustomEndDate(e.target.value)}
                className="px-2.5 py-1 rounded-lg border border-zinc-200 text-zinc-700 font-medium focus:outline-none focus:border-[#E46254]"
              />
            </div>
          )}

          <div className="hidden lg:flex items-center gap-2 text-xs text-zinc-500 font-medium">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
            <span>Live POS synchronization active</span>
          </div>
        </div>
      </div>

      {/* ─── 3. SINGLE GORGEOUS SCROLLABLE DASHBOARD (Zero Sub-Tabs, Zero Clutter) ─── */}
      <main className="flex-1 overflow-y-auto px-6 md:px-10 py-5 space-y-4 md:space-y-5 bg-[#FAFAFA]">
        {/* =========================================================================
            SECTION 1: THE MONEY SPLIT (Instant Clarity in 3 Seconds)
           ========================================================================= */}
        <section className="grid grid-cols-1 lg:grid-cols-3 gap-3.5">
          {/* Main Net Revenue Hero Card */}
          <div className="bg-white rounded-2xl border border-zinc-200/80 p-5 md:p-6 shadow-xs flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-zinc-500 uppercase tracking-wider">
                  Total Net Collection
                </span>
                <TrendingUp size={16} className="text-[#E46254]" />
              </div>

              <div className="mt-3">
                <div className="text-[26px] md:text-[28px] font-semibold text-zinc-900 tracking-tight tabular-nums">
                  {formatCurrency(summaryKPIs.netSales)}
                </div>
                <p className="text-[12px] text-zinc-400 font-medium mt-1">
                  In-hand revenue after all discounts ({summaryKPIs.count} settled bills)
                </p>
              </div>
            </div>

            <div className="pt-4 mt-4 border-t border-zinc-100 flex items-center justify-between text-xs text-zinc-500 font-medium">
              <span>Avg Spend / Table (AOV):</span>
              <span className="font-semibold text-zinc-900 tabular-nums">
                {formatCurrency(summaryKPIs.aov)}
              </span>
            </div>
          </div>

          {/* Where is the Money Right Now? (Bank UPI vs Cash Drawer) */}
          <div className="lg:col-span-2 bg-white rounded-2xl border border-zinc-200/80 p-5 md:p-6 shadow-xs flex flex-col justify-between space-y-3.5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-[15px] font-bold text-zinc-900 tracking-tight">
                  Where Is Your Money Right Now?
                </h2>
                <p className="text-zinc-400 text-xs font-medium">
                  Direct bank deposits vs physical cash in the drawer.
                </p>
              </div>
              <span className="text-[11px] font-semibold text-zinc-500 bg-zinc-100 px-2.5 py-0.5 rounded-full">
                Real-Time Tally
              </span>
            </div>

            {/* Split Bar */}
            <div className="space-y-1.5">
              <div className="h-3 w-full bg-zinc-100 rounded-full overflow-hidden flex">
                <div
                  style={{ width: `${summaryKPIs.upiPercent}%` }}
                  className="bg-[#E46254] transition-all duration-500"
                  title={`UPI: ${summaryKPIs.upiPercent}%`}
                />
                <div
                  style={{ width: `${summaryKPIs.cashPercent}%` }}
                  className="bg-zinc-800 transition-all duration-500"
                  title={`Cash: ${summaryKPIs.cashPercent}%`}
                />
              </div>
            </div>

            {/* Two Tactical Money Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              {/* Bank UPI Card */}
              <div className="p-3.5 rounded-xl border border-[#E46254]/20 bg-[#E46254]/4 flex items-center justify-between">
                <div>
                  <div className="flex items-center gap-1.5">
                    <QrCode size={14} className="text-[#E46254]" />
                    <span className="text-xs font-semibold text-zinc-800">UPI in Bank Account</span>
                  </div>
                  <div className="text-[20px] font-semibold text-zinc-900 tabular-nums mt-1">
                    {formatCurrency(summaryKPIs.upiTotal)}
                  </div>
                  <p className="text-[11px] text-zinc-500 font-medium">
                    {summaryKPIs.upiCount} bills · {summaryKPIs.upiPercent}% of revenue
                  </p>
                </div>
                <span className="text-[11px] font-semibold bg-[#E46254]/10 text-[#E46254] px-2 py-0.5 rounded-full border border-[#E46254]/20">
                  Direct Bank
                </span>
              </div>

              {/* Physical Cash Drawer Card */}
              <div className="p-3.5 rounded-xl border border-zinc-200/70 bg-zinc-50/50 flex items-center justify-between">
                <div>
                  <div className="flex items-center gap-1.5">
                    <Banknote size={14} className="text-zinc-700" />
                    <span className="text-xs font-semibold text-zinc-700">Cash in Register Drawer</span>
                  </div>
                  <div className="text-[20px] font-semibold text-zinc-900 tabular-nums mt-1">
                    {formatCurrency(summaryKPIs.cashTotal)}
                  </div>
                  <p className="text-[11px] text-zinc-500 font-medium">
                    {summaryKPIs.cashCount} bills · {summaryKPIs.cashPercent}% of revenue
                  </p>
                </div>
                <span className="text-[11px] font-semibold bg-zinc-200/70 text-zinc-800 px-2 py-0.5 rounded-full">
                  Physical Cash
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* =========================================================================
            SECTION 2: THE 30-SECOND REGISTER CLOSING (Fully Customizable Float & Memory)
           ========================================================================= */}
        <section className="bg-white rounded-2xl border border-zinc-200/80 p-5 md:p-6 shadow-xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck size={18} className="text-[#E46254]" />
              <div>
                <h3 className="text-[15px] font-bold text-zinc-900 tracking-tight">
                  The 30-Second Register Audit (Day-End Peace of Mind)
                </h3>
                <p className="text-zinc-400 text-xs font-medium">
                  Count physical cash in drawer at closing time to instantly catch shortages or theft.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
              {activeShift && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-[11px] font-semibold text-emerald-700">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  Shift Open · {formatCurrency(activeShift.openingFloat)} Float
                </span>
              )}
              <button
                onClick={() => setShowAddPettyCash(!showAddPettyCash)}
                className="px-3 py-1.5 rounded-xl border border-zinc-200 text-xs font-semibold text-zinc-700 hover:border-zinc-300 flex items-center gap-1.5 cursor-pointer"
              >
                <Plus size={13} className="text-[#E46254]" />
                <span>Record Cash Payout</span>
              </button>
              <button
                onClick={() => setIsShiftModalOpen(true)}
                disabled={!restaurant?.id}
                className="px-3 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <ShieldCheck size={13} />
                <span>{activeShift ? "Close Shift & Z-Report" : "Open Shift / Reconcile"}</span>
              </button>
            </div>
          </div>

          {/* Quick Expense Drawer Form if Toggled */}
          {showAddPettyCash && (
            <form
              onSubmit={handleAddPettyCash}
              className="p-3.5 rounded-xl bg-zinc-50 border border-zinc-200 flex flex-wrap items-center gap-2.5 text-xs animate-in fade-in duration-200"
            >
              <span className="font-semibold text-zinc-700">Cash Expense Slip:</span>
              <input
                type="text"
                placeholder="Reason (e.g. Milk, Mint, Emergency Ice)"
                value={pettyReason}
                onChange={(e) => setPettyReason(e.target.value)}
                className="flex-1 px-3 py-1.5 rounded-lg border border-zinc-300 bg-white font-medium focus:outline-none"
                required
              />
              <input
                type="number"
                placeholder="Amount (₹)"
                value={pettyAmount}
                onChange={(e) => setPettyAmount(e.target.value)}
                className="w-28 px-3 py-1.5 rounded-lg border border-zinc-300 bg-white font-medium focus:outline-none"
                required
              />
              <button
                type="submit"
                className="px-4 py-1.5 rounded-lg bg-[#E46254] text-white font-semibold cursor-pointer"
              >
                Save
              </button>
              <button
                type="button"
                onClick={() => setShowAddPettyCash(false)}
                className="p-1 text-zinc-400 hover:text-zinc-600"
              >
                <X size={15} />
              </button>
            </form>
          )}

          {/* Interactive 3-Field Closer Card with EDITABLE FLOAT */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 pt-1">
            {/* Field 1: Expected Cash Calculation with Customizable Opening Float */}
            <div className="p-4 rounded-xl border border-zinc-200/70 bg-zinc-50/50 flex flex-col justify-between space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-zinc-700">Opening Cash Float</span>
                <span className="text-[10px] text-zinc-400 font-medium">Saved per shift</span>
              </div>

              {/* Editable Float Input */}
              <div className="flex items-center gap-1.5 bg-white px-2.5 py-1.5 rounded-lg border border-zinc-200">
                <span className="text-xs font-bold text-zinc-400">₹</span>
                <input
                  type="number"
                  value={openingFloat}
                  onChange={(e) => handleUpdateOpeningFloat(parseFloat(e.target.value))}
                  placeholder="0"
                  className="w-full text-xs font-semibold text-zinc-900 focus:outline-none"
                />
              </div>

              <div className="pt-1">
                <div className="text-[11px] text-zinc-500 font-medium flex items-center justify-between">
                  <span>+ Cash Billed:</span>
                  <span className="font-semibold text-zinc-900">{formatCurrency(registerClosing.cashSales)}</span>
                </div>
                {registerClosing.cashInTotal > 0 && (
                  <div className="text-[11px] text-emerald-700 font-medium flex items-center justify-between mt-0.5">
                    <span>+ Cash Added In:</span>
                    <span className="font-semibold">+{formatCurrency(registerClosing.cashInTotal)}</span>
                  </div>
                )}
                <div className="text-[11px] text-zinc-500 font-medium flex items-center justify-between mt-0.5">
                  <span>- Safe Drops &amp; Payouts:</span>
                  <span className="font-semibold text-zinc-600">-{formatCurrency(registerClosing.pettyTotal)}</span>
                </div>
              </div>

              <div className="pt-2 border-t border-zinc-200 flex items-center justify-between">
                <span className="text-xs font-bold text-zinc-900">= Expected Cash:</span>
                <span className="text-sm font-semibold text-zinc-900 tabular-nums">
                  {formatCurrency(registerClosing.expectedDrawerCash)}
                </span>
              </div>
            </div>

            {/* Field 2: Cashier Count Input */}
            <div className="p-4 rounded-xl border border-zinc-300 bg-white flex flex-col justify-between">
              <span className="text-xs font-semibold text-zinc-800">Physical Cash Counted</span>
              <div className="my-2 relative">
                <span className="absolute left-3 top-2 text-zinc-400 font-semibold text-xs">₹</span>
                <input
                  type="number"
                  placeholder="Type counted cash..."
                  value={countedCash}
                  onChange={(e) => setCountedCash(e.target.value)}
                  className="w-full pl-7 pr-3 py-1.5 text-base font-semibold rounded-lg border border-zinc-300 focus:outline-none focus:border-[#E46254]"
                />
              </div>
              <span className="text-[10.5px] text-zinc-400">Enter cash counted from drawer</span>
            </div>

            {/* Field 3: Instant Reconciliation Status */}
            <div className="p-4 rounded-xl border border-zinc-200/70 bg-zinc-50/50 flex flex-col justify-between">
              <span className="text-xs font-semibold text-zinc-600">Reconciliation Status</span>

              <div className="my-2">
                {registerClosing.countedVal === null ? (
                  <div className="text-xs text-zinc-400 font-medium py-1">
                    Enter counted cash to verify shift
                  </div>
                ) : registerClosing.discrepancy === 0 ? (
                  <div className="flex items-center gap-2 text-emerald-700">
                    <Check size={18} className="text-emerald-600 shrink-0" />
                    <div>
                      <div className="text-sm font-bold leading-tight">All Cash Accounted For</div>
                      <span className="text-[11px] text-emerald-600">Exact match (₹0 discrepancy)</span>
                    </div>
                  </div>
                ) : registerClosing.discrepancy! < 0 ? (
                  <div className="flex items-center gap-2 text-[#E46254]">
                    <AlertCircle size={18} className="shrink-0" />
                    <div>
                      <div className="text-sm font-bold leading-tight">Shortage Alert!</div>
                      <span className="text-[11px] font-semibold">
                        Drawer is short by {formatCurrency(Math.abs(registerClosing.discrepancy!))}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 text-zinc-800">
                    <Check size={18} className="text-zinc-600 shrink-0" />
                    <div>
                      <div className="text-sm font-bold leading-tight">Excess Cash Recorded</div>
                      <span className="text-[11px] text-zinc-500">
                        +{formatCurrency(registerClosing.discrepancy!)} extra in drawer
                      </span>
                    </div>
                  </div>
                )}
              </div>

              <span className="text-[10.5px] text-zinc-400">Verified shift ledger audit</span>
            </div>
          </div>

          {pettyCashSlips.length > 0 && (
            <div className="flex flex-wrap gap-2 pt-1">
              {pettyCashSlips.map((slip) => (
                <span
                  key={slip.id}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-zinc-50 border border-zinc-200/80 text-[11px] text-zinc-700"
                >
                  <span className="text-zinc-400">{slip.time}</span>
                  <span className="font-medium">{slip.reason}</span>
                  <span className="font-bold text-zinc-900">-{formatCurrency(slip.amount)}</span>
                </span>
              ))}
            </div>
          )}

          {shiftHistory.length > 0 && (
            <div className="pt-2 border-t border-zinc-100 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-zinc-800">Recent Shift Z-Reports</span>
                <span className="text-zinc-400">Latest {Math.min(shiftHistory.length, 5)} closures</span>
              </div>
              <div className="divide-y divide-zinc-100 rounded-xl border border-zinc-200/80 bg-zinc-50/40">
                {shiftHistory.slice(0, 5).map((sh) => (
                  <div key={sh.id} className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <span className="font-semibold text-zinc-900">
                        {new Date(sh.created_at).toLocaleDateString([], { month: "short", day: "numeric" })} · {new Date(sh.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                      </span>
                      <span className="text-zinc-400 mx-1.5">·</span>
                      <span className="text-zinc-600">{sh.closed_by || "Cashier"}</span>
                    </div>
                    <div className="flex items-center gap-3 tabular-nums">
                      <span className="text-zinc-500">
                        Float <b className="text-zinc-800">{formatCurrency(sh.opening_float)}</b>
                      </span>
                      <span className="text-zinc-500">
                        Kept <b className="text-zinc-800">{formatCurrency(sh.kept_in_drawer ?? sh.counted_cash)}</b>
                      </span>
                      <span className="text-zinc-500">
                        Handed <b className="text-zinc-900">{formatCurrency(sh.handed_over_cash ?? 0)}</b>
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold ${
                          sh.variance === 0
                            ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                            : sh.variance < 0
                            ? "bg-rose-50 text-rose-700 border border-rose-200"
                            : "bg-amber-50 text-amber-700 border border-amber-200"
                        }`}
                      >
                        {sh.variance === 0
                          ? "₹0 Match"
                          : sh.variance < 0
                          ? `-₹${Math.abs(Math.round(sh.variance))}`
                          : `+₹${Math.round(sh.variance)}`}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* =========================================================================
            SECTION 3: RUSH RADAR (When Were We Busy vs Idle?)
           ========================================================================= */}
        <section className="bg-white rounded-2xl border border-zinc-200/80 p-5 md:p-6 shadow-xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Clock size={18} className="text-[#E46254]" />
              <div>
                <h3 className="text-[15px] font-bold text-zinc-900 tracking-tight">
                  The Rush Radar (When Were We Busy vs Dead?)
                </h3>
                <p className="text-zinc-400 text-xs font-medium">
                  Know exact kitchen rush times for staffing and sluggish slumps for happy-hour promos.
                </p>
              </div>
            </div>

            {rushRadar.peakHour.revenue > 0 && (
              <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-800 bg-zinc-50 border border-zinc-200 px-3 py-1 rounded-xl self-start sm:self-auto">
                <Flame size={13.5} className="text-[#E46254]" />
                <span>Peak Rush:</span>
                <span className="font-bold text-zinc-900">{formatHourLabel(rushRadar.peakHour.hour)}</span>
                <span className="text-zinc-400 font-normal">
                  ({rushRadar.peakHour.ordersCount} tables · {formatCurrency(rushRadar.peakHour.revenue)})
                </span>
              </div>
            )}
          </div>

          {/* Interactive Hourly Bar Pillar Chart */}
          <div className="pt-3 pb-1">
            <div className="h-40 flex items-end justify-between gap-1.5 sm:gap-2.5 w-full border-b border-zinc-200/80 pb-2">
              {rushRadar.list.map((slot) => {
                const heightPercent = Math.max(8, Math.round((slot.revenue / rushRadar.maxRevenue) * 100));
                const isPeak = slot.hour === rushRadar.peakHour.hour && slot.revenue > 0;
                const isSelected = selectedHour === slot.hour;

                return (
                  <div
                    key={slot.hour}
                    onClick={() => setSelectedHour(selectedHour === slot.hour ? null : slot.hour)}
                    className="flex-1 flex flex-col items-center h-full justify-end group cursor-pointer relative"
                  >
                    <div className="opacity-0 group-hover:opacity-100 transition-opacity absolute -top-10 z-20 pointer-events-none bg-zinc-900 text-white text-[10.5px] font-medium py-1 px-2.5 rounded-lg whitespace-nowrap shadow-md">
                      {formatHourLabel(slot.hour)}: {slot.ordersCount} bills · {formatCurrency(slot.revenue)}
                    </div>

                    <div
                      style={{ height: `${heightPercent}%` }}
                      className={`w-full max-w-[34px] rounded-t-lg transition-all duration-300 ${
                        isSelected
                          ? "bg-[#E46254] ring-2 ring-[#E46254]/30"
                          : isPeak
                          ? "bg-[#E46254]"
                          : slot.revenue > 0
                          ? "bg-zinc-200 hover:bg-[#E46254]/60"
                          : "bg-zinc-100"
                      }`}
                    />
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-between text-[10.5px] font-semibold text-zinc-400 mt-2 px-0.5">
              {rushRadar.list.map((slot) => (
                <span
                  key={slot.hour}
                  className={`text-center flex-1 transition-colors ${
                    selectedHour === slot.hour ? "text-[#E46254] font-bold" : ""
                  }`}
                >
                  {slot.hour % 3 === 0 ? formatHourLabel(slot.hour) : "•"}
                </span>
              ))}
            </div>
          </div>

          {/* Actionable Kitchen Insight Banner */}
          <div className="p-3 rounded-xl bg-zinc-50 border border-zinc-200/70 text-xs text-zinc-600 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Timer size={14} className="text-[#E46254] shrink-0" />
              <span>
                Average dining stay: <strong className="text-zinc-900">{summaryKPIs.avgDuration} minutes</strong>. Fast table turnover creates space for the evening rush.
              </span>
            </div>
            <span className="text-zinc-400 hidden md:block">Click any bar to isolate an hour</span>
          </div>
        </section>

        {/* =========================================================================
            SECTION 4: FLOOR VELOCITY & ROUND 2 RE-ORDERS
           ========================================================================= */}
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
          {/* Most Profitable Tables & Floor Turn */}
          <div className="bg-white rounded-2xl border border-zinc-200/80 p-5 md:p-6 shadow-xs flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <Armchair size={16} className="text-[#E46254]" />
                  <h3 className="text-[14.5px] font-bold text-zinc-900 tracking-tight">
                    Floor Table Velocity
                  </h3>
                </div>
                <span className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider">
                  Turnover
                </span>
              </div>

              {/* MVP Table Callout */}
              <div className="p-3.5 rounded-xl border border-[#E46254]/20 bg-[#E46254]/4 flex items-center justify-between mb-3.5">
                <div>
                  <div className="text-[11px] font-semibold text-[#E46254]">Top Earning Table</div>
                  <div className="text-base font-bold text-zinc-900">{tableAnalytics.topTable.tableNo}</div>
                  <p className="text-[11px] text-zinc-500">
                    {tableAnalytics.topTable.turnsCount} dining turns · Avg {formatCurrency(tableAnalytics.topTable.avgSpend)}/turn
                  </p>
                </div>
                <div className="text-right">
                  <div className="text-[18px] font-semibold text-zinc-900 tabular-nums">
                    {formatCurrency(tableAnalytics.topTable.revenue)}
                  </div>
                  <span className="text-[10px] text-zinc-400">Total Billed</span>
                </div>
              </div>

              {/* Top Tables Ranked */}
              <div className="space-y-2">
                {tableAnalytics.sortedTables.map((t) => (
                  <div key={t.tableNo} className="flex items-center justify-between text-xs py-1 border-b border-zinc-100 last:border-none">
                    <span className="font-semibold text-zinc-800">{t.tableNo}</span>
                    <span className="text-zinc-500">{t.turnsCount} turns</span>
                    <span className="font-semibold text-zinc-900 tabular-nums">{formatCurrency(t.revenue)}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="pt-3 mt-3 border-t border-zinc-100 text-[11px] text-zinc-400">
              Tables with 3+ turns indicate healthy lunch/dinner rush rotation.
            </div>
          </div>

          {/* Round 2 Re-Order & Upsell Engine */}
          <div className="bg-white rounded-2xl border border-zinc-200/80 p-5 md:p-6 shadow-xs flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <Layers size={16} className="text-[#E46254]" />
                  <h3 className="text-[14.5px] font-bold text-zinc-900 tracking-tight">
                    Round 2 Re-Order Engine
                  </h3>
                </div>
                <span className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider">
                  Add-on Upsell
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3 mb-3.5">
                <div className="p-3 rounded-xl bg-zinc-50 border border-zinc-200/70">
                  <span className="text-[11px] text-zinc-500 font-medium">Re-Order Rate</span>
                  <div className="text-[20px] font-semibold text-zinc-900 tabular-nums mt-0.5">
                    {tableAnalytics.round2Rate}%
                  </div>
                  <p className="text-[10.5px] text-zinc-400">Tables ordering a 2nd round</p>
                </div>

                <div className="p-3 rounded-xl bg-zinc-50 border border-zinc-200/70">
                  <span className="text-[11px] text-zinc-500 font-medium">Avg Add-On Boost</span>
                  <div className="text-[20px] font-semibold text-emerald-700 tabular-nums mt-0.5">
                    +{formatCurrency(tableAnalytics.avgAddOn)}
                  </div>
                  <p className="text-[10.5px] text-zinc-400">Extra spend from round 2</p>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-zinc-50/70 border border-zinc-200/70 text-xs text-zinc-600">
                <div className="font-semibold text-zinc-900 mb-0.5">Owner Opportunity</div>
                Diners who order a second round (breads, drinks, desserts) generate 28% higher profit margins. Train floor staff to prompt dessert menus before billing.
              </div>
            </div>

            <div className="pt-3 mt-3 border-t border-zinc-100 text-[11px] text-zinc-400">
              Measured from multi-KOT tickets on active tables.
            </div>
          </div>
        </section>

        {/* =========================================================================
            SECTION 5: CAPTAIN UPSELL & SERVER LEADERBOARD (NOW FULLY INTEGRATED!)
           ========================================================================= */}
        <section className="bg-white rounded-2xl border border-zinc-200/80 p-5 md:p-6 shadow-xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Users size={18} className="text-[#E46254]" />
              <div>
                <h3 className="text-[15px] font-bold text-zinc-900 tracking-tight">
                  Captain Upsell & Server Leaderboard (Who Makes You More Money?)
                </h3>
                <p className="text-zinc-400 text-xs font-medium">
                  Identify servers who actively upsell high-margin starters, drinks, and desserts vs order-takers.
                </p>
              </div>
            </div>

            {captainAnalytics.topCaptain && captainAnalytics.topCaptain.revenue > 0 && (
              <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-700 bg-zinc-50 border border-zinc-200/80 px-3 py-1 rounded-xl self-start sm:self-auto">
                <Sparkles size={13.5} className="text-[#E46254]" />
                <span>MVP Server:</span>
                <span className="text-zinc-900 font-bold">{captainAnalytics.topCaptain.name}</span>
                <span className="text-zinc-400 font-normal">
                  ({formatCurrency(captainAnalytics.topCaptain.revenue)})
                </span>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 pt-1">
            {captainAnalytics.list.map((c, idx) => {
              const fillPct = Math.round((c.revenue / captainAnalytics.maxCaptainRev) * 100);
              const aov = c.tablesCount > 0 ? Math.round(c.revenue / c.tablesCount) : 0;
              const upsellPct = c.tablesCount > 0 ? Math.round((c.upsellCount / c.tablesCount) * 100) : 0;

              return (
                <div key={c.name} className="p-4 rounded-xl border border-zinc-200/70 bg-zinc-50/50 flex flex-col justify-between space-y-3">
                  <div>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-[#E46254]">#{idx + 1}</span>
                        <span className="text-sm font-bold text-zinc-900">{c.name}</span>
                      </div>
                      <span className="text-[10.5px] font-semibold bg-zinc-200/70 text-zinc-700 px-2 py-0.5 rounded-full">
                        {c.role}
                      </span>
                    </div>

                    <div className="mt-2">
                      <div className="text-[20px] font-semibold text-zinc-900 tabular-nums">
                        {formatCurrency(c.revenue)}
                      </div>
                      <div className="flex items-center justify-between text-[11.5px] text-zinc-500 mt-1">
                        <span>{c.tablesCount} tables served</span>
                        <span>Avg Bill: {formatCurrency(aov)}</span>
                      </div>
                    </div>

                    {/* Subtle Progress Bar */}
                    <div className="h-1.5 w-full bg-zinc-200/60 rounded-full overflow-hidden mt-2">
                      <div style={{ width: `${fillPct}%` }} className="h-full bg-[#E46254] rounded-full" />
                    </div>
                  </div>

                  <div className="pt-2 border-t border-zinc-200/60 flex items-center justify-between text-[11px] text-zinc-500 font-medium">
                    <span className="text-zinc-700 font-semibold">{upsellPct}% upsell rate</span>
                    <span>{c.highSpends} premium bills (&gt; ₹800)</span>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="p-3 rounded-xl bg-zinc-50 border border-zinc-200/70 text-xs text-zinc-500 flex items-center justify-between">
            <span>
              Top upselling captains generate up to 25% larger tickets through proactive dessert and appetizer suggestions.
            </span>
            <span className="text-zinc-400 font-medium hidden md:block">Floor staff incentive audit</span>
          </div>
        </section>

        {/* =========================================================================
            SECTION 6: REGULARS & VIP DINERS PULSE (CUSTOMER RETENTION)
           ========================================================================= */}
        <section className="bg-white rounded-2xl border border-zinc-200/80 p-5 md:p-6 shadow-xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <HeartHandshake size={18} className="text-[#E46254]" />
              <div>
                <h3 className="text-[15px] font-bold text-zinc-900 tracking-tight">
                  Regulars & VIP Diners Pulse (Customer Retention)
                </h3>
                <p className="text-zinc-400 text-xs font-medium">
                  Know your repeat diners and high-value regulars to greet them personally on the floor.
                </p>
              </div>
            </div>

            <span className="text-xs font-semibold text-zinc-700 bg-zinc-100 px-3 py-1 rounded-xl self-start sm:self-auto">
              {customerLoyalty.repeatRate}% Regular Guests
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
            {customerLoyalty.vipRankings.length === 0 ? (
              <div className="col-span-3 py-6 text-center text-xs text-zinc-400">
                Log customer phones on floor captain app to unlock repeat diner recognition.
              </div>
            ) : (
              customerLoyalty.vipRankings.map((vip, idx) => (
                <div key={vip.phone} className="p-3.5 rounded-xl border border-zinc-200/70 bg-zinc-50/50 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-[#E46254]">VIP #{idx + 1}</span>
                      <span className="text-[10.5px] font-semibold bg-zinc-200 text-zinc-700 px-2 py-0.5 rounded-full">
                        {vip.visitCount} visits
                      </span>
                    </div>

                    <div className="mt-2">
                      <div className="text-sm font-bold text-zinc-900 truncate">{vip.name}</div>
                      <span className="text-[11px] text-zinc-400">{vip.phone}</span>
                    </div>
                  </div>

                  <div className="pt-3 mt-3 border-t border-zinc-200 flex items-center justify-between text-xs">
                    <span className="text-zinc-500 font-medium">Total Lifetime:</span>
                    <span className="font-semibold text-zinc-900 tabular-nums">
                      {formatCurrency(vip.totalSpend)}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        {/* =========================================================================
            SECTION 7: HEROES & FRIDGE KILLERS (Zero Jargon Dish Intelligence)
           ========================================================================= */}
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
          {/* Champions (Top Sellers) */}
          <div className="bg-white rounded-2xl border border-zinc-200/80 p-5 md:p-6 shadow-xs flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <Sparkles size={16} className="text-[#E46254]" />
                  <h3 className="text-[14.5px] font-bold text-zinc-900 tracking-tight">
                    Champions (Top Money Makers)
                  </h3>
                </div>
                <span className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider">
                  Top Revenue
                </span>
              </div>

              {menuReality.champions.length === 0 ? (
                <div className="py-8 text-center text-xs text-zinc-400">No dishes recorded in this timeframe.</div>
              ) : (
                <div className="space-y-3 pt-1">
                  {menuReality.champions.map((item, idx) => {
                    const maxRev = menuReality.champions[0]?.revenue || 1;
                    const pct = Math.round((item.revenue / maxRev) * 100);

                    return (
                      <div key={item.name} className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-[11px] font-bold text-[#E46254] w-4 shrink-0">
                              #{idx + 1}
                            </span>
                            <span
                              className={`w-2 h-2 rounded-full shrink-0 ${
                                item.isVeg ? "bg-emerald-600" : "bg-red-700"
                              }`}
                            />
                            <span className="font-semibold text-zinc-900 truncate">{item.name}</span>
                            <span className="text-zinc-400 shrink-0">({item.count} sold)</span>
                          </div>

                          <span className="font-semibold text-zinc-900 tabular-nums">
                            {formatCurrency(item.revenue)}
                          </span>
                        </div>

                        <div className="h-1.5 w-full bg-zinc-100 rounded-full overflow-hidden">
                          <div style={{ width: `${pct}%` }} className="h-full bg-[#E46254] rounded-full" />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="pt-4 mt-4 border-t border-zinc-100 flex items-center justify-between text-xs text-zinc-500 font-medium">
              <span>Total Dishes Sold:</span>
              <span className="font-semibold text-zinc-900 tabular-nums">
                {menuReality.totalDishesSold} units
              </span>
            </div>
          </div>

          {/* Fridge Killers (Zero-Movers Alert) */}
          <div className="bg-white rounded-2xl border border-zinc-200/80 p-5 md:p-6 shadow-xs flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <AlertCircle size={16} className="text-[#E46254]" />
                  <h3 className="text-[14.5px] font-bold text-zinc-900 tracking-tight">
                    Fridge Killers (0 Sold in This Period)
                  </h3>
                </div>
                <span className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider">
                  Menu Waste Alert
                </span>
              </div>

              <p className="text-xs text-zinc-500 font-medium mb-3">
                Dishes on your active menu that haven't sold a single unit. Reduce prep or run a quick special to prevent food waste:
              </p>

              {menuReality.fridgeKillers.length === 0 ? (
                <div className="py-6 text-center text-xs text-emerald-600 font-medium">
                  High efficiency! Every single active dish in your menu made at least one sale.
                </div>
              ) : (
                <div className="flex flex-wrap gap-2 pt-1">
                  {menuReality.fridgeKillers.map((dish) => (
                    <div
                      key={dish.id}
                      className="px-3 py-1.5 rounded-xl border border-zinc-200/70 bg-zinc-50/70 text-xs flex items-center gap-2"
                    >
                      <span className="font-semibold text-zinc-800">{dish.name}</span>
                      <span className="text-zinc-400 font-medium">{formatCurrency(dish.base_price)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="pt-4 mt-4 border-t border-zinc-100 text-[11.5px] text-zinc-400 font-medium">
              Pro-tip: Bundle slow movers with your #1 drink or appetizer.
            </div>
          </div>
        </section>

        {/* =========================================================================
            SECTION 8: INTEGRITY GUARD (Theft, Voids & Discount Check)
           ========================================================================= */}
        <section className="bg-white rounded-2xl border border-zinc-200/80 p-5 md:p-6 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              {integrityGuard.hasAnomalies ? (
                <ShieldAlert size={18} className="text-[#E46254]" />
              ) : (
                <ShieldCheck size={18} className="text-emerald-600" />
              )}
              <div>
                <h3 className="text-[15px] font-bold text-zinc-900 tracking-tight">
                  Integrity Guard (Staff Theft & Void Audit)
                </h3>
                <p className="text-zinc-400 text-xs font-medium">
                  Catch canceled orders after KOT print and abnormal discounts.
                </p>
              </div>
            </div>

            {integrityGuard.hasAnomalies ? (
              <button
                onClick={() => setShowAnomalyDetails(!showAnomalyDetails)}
                className="px-3 py-1.5 rounded-xl bg-[#E46254]/10 text-[#E46254] border border-[#E46254]/20 text-xs font-semibold flex items-center gap-1 cursor-pointer"
              >
                <span>{integrityGuard.canceledCount} Canceled Bills</span>
                {showAnomalyDetails ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
              </button>
            ) : (
              <span className="text-xs font-semibold text-emerald-700 bg-emerald-50 px-3 py-1 rounded-full border border-emerald-200">
                Clean Shift Verified
              </span>
            )}
          </div>

          {!integrityGuard.hasAnomalies ? (
            <div className="p-3 rounded-xl bg-emerald-50/50 border border-emerald-100 text-xs text-emerald-800 flex items-center gap-2">
              <Check size={15} className="text-emerald-600 shrink-0" />
              <span>Zero canceled bills and zero suspicious discounts recorded. Excellent register integrity.</span>
            </div>
          ) : (
            <div className="p-3 rounded-xl bg-zinc-50 border border-zinc-200 text-xs text-zinc-700 flex items-center justify-between">
              <span>
                {integrityGuard.canceledCount} orders canceled (estimated {formatCurrency(integrityGuard.lostRevenue)} lost).
              </span>
              <span className="text-zinc-400">All cancellation logs are permanently saved</span>
            </div>
          )}

          {/* Anomaly Details Accordion */}
          {showAnomalyDetails && integrityGuard.hasAnomalies && (
            <div className="pt-2 divide-y divide-zinc-100 text-xs">
              {integrityGuard.canceledOrders.map((ord) => (
                <div key={ord.id} className="py-2.5 flex items-center justify-between">
                  <div>
                    <div className="flex items-center gap-2 font-semibold text-zinc-900">
                      <span>{ord.table_no || "Counter"}</span>
                      <span className="text-zinc-400">·</span>
                      <span className="text-zinc-500">{new Date(ord.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
                    </div>
                    {extractUserNote(ord.note) && <p className="text-zinc-400 italic text-[11px] mt-0.5">Note: {extractUserNote(ord.note)}</p>}
                  </div>
                  <span className="font-semibold text-zinc-900 tabular-nums">
                    {formatCurrency(Number(ord.total) || 0)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* =========================================================================
            SECTION 9: 1-CLICK TAX & ACCOUNTING ROW
           ========================================================================= */}
        <section className="bg-white rounded-2xl border border-zinc-200/80 p-5 shadow-xs space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <FileSpreadsheet size={20} className="text-[#E46254] shrink-0" />
              <div>
                <div className="text-sm font-bold text-zinc-900">
                  Monthly GST / GSTR-1 Summary (CA Ready)
                </div>
                <p className="text-xs text-zinc-400 font-medium mt-0.5">
                  B2CS Slab Summary (T7) · B2B List (T4A) · SAC 996331 (T12) · Serial Range (T13)
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 self-start md:self-auto">
              <input
                type="month"
                value={gstMonth}
                onChange={(e) => setGstMonth(e.target.value)}
                aria-label="GSTR-1 Filing Month"
                className="px-3 py-1.5 rounded-xl border border-zinc-200 text-xs font-semibold text-zinc-800 bg-zinc-50/70 focus:bg-white focus:outline-none focus:border-[#E46254]"
              />
              <button
                onClick={handleExportGSTR1}
                className="px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer"
              >
                <Download size={13.5} />
                <span>Download GSTR-1 (.xlsx)</span>
              </button>
              <button
                onClick={handleExportTallyXml}
                className="px-3 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-800 text-xs font-semibold transition-all cursor-pointer"
              >
                TallyPrime XML
              </button>
              <button
                onClick={handleExportZohoCsv}
                className="px-3 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-800 text-xs font-semibold transition-all cursor-pointer"
              >
                Zoho CSV
              </button>
              <button
                onClick={handleShareEodDigest}
                className="px-3 py-2 rounded-xl border border-[#E46254]/30 bg-[#E46254]/8 hover:bg-[#E46254]/15 text-[#E46254] text-xs font-semibold transition-all cursor-pointer"
              >
                Copy EOD Digest
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
            <div className="rounded-xl border border-zinc-200/70 bg-zinc-50/60 px-3.5 py-2.5">
              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-zinc-400 block">
                B2CS Taxable ({monthlyGstSummary.monthLabel})
              </span>
              <span className="text-sm font-bold text-zinc-900 tabular-nums mt-0.5 block">
                {formatCurrency(monthlyGstSummary.b2csTaxable)}
              </span>
            </div>

            <div className="rounded-xl border border-zinc-200/70 bg-zinc-50/60 px-3.5 py-2.5">
              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-zinc-400 block">
                Total GST (CGST + SGST)
              </span>
              <span className="text-sm font-bold text-zinc-900 tabular-nums mt-0.5 block">
                {formatCurrency(monthlyGstSummary.totalGst)}
              </span>
            </div>

            <div className="rounded-xl border border-zinc-200/70 bg-zinc-50/60 px-3.5 py-2.5">
              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-zinc-400 block">
                B2B GSTIN Bills (Table 4A)
              </span>
              <span className="text-sm font-bold text-zinc-900 tabular-nums mt-0.5 block">
                {monthlyGstSummary.b2bInvoices.length} {monthlyGstSummary.b2bInvoices.length === 1 ? "bill" : "bills"}
              </span>
            </div>

            <div className="rounded-xl border border-zinc-200/70 bg-zinc-50/60 px-3.5 py-2.5">
              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-zinc-400 block">
                Serial Range (Table 13)
              </span>
              <span className="text-xs font-mono font-bold text-zinc-900 mt-0.5 block truncate">
                {monthlyGstSummary.fromSerial} → {monthlyGstSummary.toSerial}
              </span>
              <span className="text-[10.5px] text-zinc-500 block">
                {monthlyGstSummary.netIssued} net · {monthlyGstSummary.cancelledCount} cancelled
              </span>
            </div>
          </div>
        </section>

        {/* Footer */}
        <div className="py-3 text-center">
          <p className="text-zinc-400 text-xs font-medium">
            TableTapy Business Intelligence • Immutable Ledger Records
          </p>
        </div>
      </main>

      {isShiftModalOpen && restaurant?.id && (
        <ShiftCloseModal
          restaurantId={restaurant.id}
          restaurantName={restaurant.name}
          closedByName={
            typeof window !== "undefined"
              ? localStorage.getItem("tabletapy_staff_name") || "Owner"
              : "Owner"
          }
          variant="OWNER_RECONCILE"
          blindClose={shiftBlindClose}
          defaultFloat={shiftDefaultFloat}
          openOrdersCount={
            rawOrders.filter(
              (o) =>
                o.status !== "CANCELLED" &&
                o.status !== "VOID" &&
                o.status !== "COMPLETED" &&
                o.payment_status !== "PAID"
            ).length
          }
          openOrdersTotal={Math.round(
            rawOrders
              .filter(
                (o) =>
                  o.status !== "CANCELLED" &&
                  o.status !== "VOID" &&
                  o.status !== "COMPLETED" &&
                  o.payment_status !== "PAID"
              )
              .reduce((s, o) => s + Number(o.total || 0), 0)
          )}
          onClose={() => setIsShiftModalOpen(false)}
          onShiftChanged={(next) => {
            setActiveShift(next);
            if (next) {
              setOpeningFloat(next.openingFloat);
              setPettyCashSlips(
                next.movements
                  .filter((m) => m.kind === "PETTY_OUT" || m.kind === "SAFE_DROP")
                  .map((m) => ({
                    id: m.id,
                    time: new Date(m.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
                    reason: `${m.kind === "SAFE_DROP" ? "[Safe Drop] " : ""}${m.label}`,
                    amount: m.amount,
                  }))
              );
            }
          }}
          onSaved={(rec) => {
            setActiveShift(null);
            setPettyCashSlips([]);
            setOpeningFloat(rec.kept_in_drawer ?? shiftDefaultFloat);
            loadShiftHistory(supabase, restaurant.id, 10)
              .then((h) => setShiftHistory(h))
              .catch(() => {});
            showToast("Shift Z-Report saved cleanly.");
          }}
        />
      )}
    </div>
  );
}
