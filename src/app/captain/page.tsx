"use client";

import React, { useState, useEffect, useRef } from "react";
import QRCode from "react-qr-code";
import { 
  Users, KeyRound, ArrowRight, CheckCircle2, 
  UtensilsCrossed, Bell, Plus, Search, 
  Receipt, LogOut, Loader2, Sparkles, AlertCircle,
  Volume2, VolumeX, Clock, ChevronRight, Check,
  X, Coffee, Flame, ShieldAlert, Sparkle, Banknote, HandPlatter,
  User, Phone, Star, Heart, FileText, ChevronDown, ChevronUp, History,
  BellRing, Smartphone, Eye, AlertOctagon, Trash2, Octagon,
  CreditCard, QrCode, ArrowLeftRight, MapPin
} from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { 
  playNewOrderChime, 
  playFoodReadyBell, 
  playCashCallAlert, 
  playKitchenHoldUrgentAlert, 
  playUpiNotificationChime 
} from "@/utils/audioAlerts";
import { generateSessionId, extractSessionId, attachSessionToNote, extractUserNote } from "@/utils/orderSession";
import { generateTablePin, getTableSessionSeed, normalizeTableIdentifier, resolveTablePinAndSeed } from "@/utils/tableSessionPin";
import { generateBatchUuid, isDuplicateOrderKeyError } from "@/utils/cartBatchSync";
import { parseConfigFromRestaurant, calculateBillTaxes, RestaurantConfig, DEFAULT_RESTAURANT_CONFIG } from "@/utils/tax";
import { evaluateRestaurantAccount } from "@/utils/accountGate";
import { logOrderAuditEvent } from "@/utils/auditLogger";
import { persistImmutableInvoice } from "@/utils/invoiceLedger";
import { extractB2BFromOrder, formatB2BNoteTag } from "@/utils/gstCompliance";
import {
  allocateGrandTotalAcrossOrders,
  buildUpiLinks,
  computeSingleRoundTotal,
  computeTablePayableSummary,
  extractGuestUtrFromNotes,
  resolveMerchantUpiId,
  upsertDiscountTag,
  upsertGuestUtrTag,
} from "@/utils/paymentHelpers";
import {
  PromotionsConfig,
  DEFAULT_PROMOTIONS_CONFIG,
  parsePromotionsFromBgImage,
  isFreeRewardCartEntry,
} from "@/utils/promotionsEngine";
import { extractCatalogMeta, isItemActiveForDaypart } from "@/utils/menuCatalogMeta";
import { buildByItemSplitPlan, splitAmountEvenly } from "@/utils/posSplitCheck";
import { LocalSqliteStore } from "@/lib/localSqliteStore";
import { OfflineSyncEngine } from "@/lib/offlineSyncEngine";
import { pushOrdersToLanRelay, pullOrdersFromLanRelay } from "@/lib/lanSyncRelay";
import CaptainOrderModal, { CaptainCartEntry } from "@/components/captain/CaptainOrderModal";
import { formatGeoBadgeForStaff } from "@/utils/venueGeolocation";

interface StaffMember {
  id: string;
  name: string;
  role: 'CAPTAIN' | 'WAITER' | 'STEWARD' | 'CHEF' | 'MANAGER';
  phone?: string;
  assigned_tables?: string[]; // e.g. ['ALL'] or ['Table 01', 'Table 02']
}

const isMockStaffRecord = (s: any) =>
  s.id === 'stf_1' || s.id === 'stf_2' || s.id === 'stf_3' || s.id === 'stf_4' || s.id === 'stf_5' ||
  s.name === 'Rahul Sharma' || s.name === 'Vikram Singh' || s.name === 'Amit Patel' || s.name === 'Suresh Kumar' || s.name === 'Manager on Duty';

const extractConfiguredPin = (rest: { id?: string; bg_pattern?: string | null }): string => {
  if (rest?.bg_pattern) {
    const match = rest.bg_pattern.match(/(?:^|\|)PIN:([^|]+)/);
    if (match?.[1]?.trim()) return match[1].trim();
  }
  if (typeof window !== 'undefined' && rest?.id) {
    const localPin = localStorage.getItem(`tabletapy_staff_pin_${rest.id}`);
    if (localPin) return localPin.trim();
  }
  return '1234';
};

const extractTableIdMarker = (note?: string | null): string | null => {
  if (!note) return null;
  const match = note.match(/\[tid:([^\]]+)\]/i);
  return match ? match[1].trim() : null;
};

const matchesTableOrder = (order: { table_no?: string; note?: string | null }, tableName: string, tableId?: string): boolean => {
  if (tableId && order.note) {
    const tid = extractTableIdMarker(order.note);
    if (tid) return tid === tableId;
  }
  const orderNorm = normalizeTableIdentifier(order.table_no || '');
  const targetNorm = normalizeTableIdentifier(tableName);
  return Boolean(orderNorm && targetNorm && orderNorm === targetNorm);
};

const isTableAssignedToStaff = (staff: StaffMember | null, tableName: string): boolean => {
  const roleUpper = String(staff?.role || '').toUpperCase();
  if (!staff || roleUpper === 'CAPTAIN' || roleUpper === 'MANAGER' || !staff.assigned_tables || staff.assigned_tables.length === 0 || staff.assigned_tables.includes('ALL')) {
    return true;
  }
  const targetNorm = normalizeTableIdentifier(tableName);
  return staff.assigned_tables.some(assigned => normalizeTableIdentifier(assigned) === targetNorm);
};

const getCleanTableTopic = (tableName: string): string => {
  return (tableName || '').toLowerCase().trim().replace(/[^a-z0-9]/g, '');
};

const calculateOrdersItemsTotal = (items: any[], config: RestaurantConfig, menuItems?: any[]): number => {
  return computeSingleRoundTotal(items, config.taxSettings, {
    menuItems,
    isDineIn: true,
  });
};

interface OrderItem {
  item: { id?: string; name: string; basePrice?: number; category?: string };
  price: number;
  quantity?: number;
  isReady?: boolean;
  ready_at?: string;
  course?: 'STARTER' | 'MAIN' | 'BEVERAGE' | 'DESSERT';
}

interface TableOrder {
  id: string;
  table_no: string;
  status: 'NEW' | 'PREPARING' | 'SERVED' | 'COMPLETED' | 'CANCELLED';
  total: number;
  items_json: OrderItem[];
  created_at: string;
  customer_name?: string;
  customer_phone?: string;
  payment_status?: string;
  note?: string;
}

interface CustomerProfile {
  name: string;
  phone?: string;
  totalVisits: number;
  totalSpend: number;
}

interface LocationTable {
  id: string;
  name: string;
  capacity?: number;
}

export default function CaptainAppPage() {
  const supabase = createClient();

  // Authentication State
  const [step, setStep] = useState<'LOGIN' | 'SELECT_STAFF' | 'APP'>('LOGIN');
  const [restCodeInput, setRestCodeInput] = useState('');
  const [pinInput, setPinInput] = useState('');
  const [loginError, setLoginError] = useState('');
  const [authLoading, setAuthLoading] = useState(false);

  // Active Session State
  const [restaurant, setRestaurant] = useState<{ id: string; name: string; slug: string; bg_pattern?: string | null; bg_image?: any } | null>(null);
  const [restaurantConfig, setRestaurantConfig] = useState<RestaurantConfig>(DEFAULT_RESTAURANT_CONFIG);
  const restaurantConfigRef = React.useRef<RestaurantConfig>(restaurantConfig);
  restaurantConfigRef.current = restaurantConfig;
  const [promotionsConfig, setPromotionsConfig] = useState<PromotionsConfig>(DEFAULT_PROMOTIONS_CONFIG);
  const [staffList, setStaffList] = useState<StaffMember[]>([]);
  const [activeStaff, setActiveStaff] = useState<StaffMember | null>(null);
  const recentWaiterCallRef = React.useRef<Record<string, number>>({});

  // Operations Data
  const [tables, setTables] = useState<LocationTable[]>([]);
  const [activeOrders, setActiveOrders] = useState<TableOrder[]>([]);
  const activeOrdersRef = React.useRef<TableOrder[]>([]);
  activeOrdersRef.current = activeOrders;
  const [menuItems, setMenuItems] = useState<any[]>([]);
  const [selectedTable, setSelectedTable] = useState<string | null>(null);

  // Floor Filter Tab: Clean & Consolidated (ALL, ATTENTION for alerts/calls/ready food, VACANT for available tables)
  const [floorFilter, setFloorFilter] = useState<'ALL' | 'ATTENTION' | 'VACANT'>('ALL');
  const [floorSearch, setFloorSearch] = useState('');
  const [isOnline, setIsOnline] = useState<boolean>(typeof navigator !== 'undefined' ? navigator.onLine : true);

  // Interactive Table Details Drawer
  const [detailTable, setDetailTable] = useState<LocationTable | null>(null);
  const [detailActionLoading, setDetailActionLoading] = useState(false);
  const [isViewingBill, setIsViewingBill] = useState(false);

  // Quick Walk-In Order Modal & Guest Profile Form
  const [isOrderModalOpen, setIsOrderModalOpen] = useState(false);
  const [submittingOrder, setSubmittingOrder] = useState(false);
  
  // Guest details state for order placement
  const [guestNameInput, setGuestNameInput] = useState('');
  const [guestPhoneInput, setGuestPhoneInput] = useState('');
  const [guestSpecialNoteInput, setGuestSpecialNoteInput] = useState('');
  const [guestPaxInput, setGuestPaxInput] = useState('2');

  // Restaurant-wide customer intelligence history
  const [pastOrdersHistory, setPastOrdersHistory] = useState<any[]>([]);

  // Live Table Browsing Presence Tracker (which tables currently have menu open on guest phones)
  const [activeBrowsingTables, setActiveBrowsingTables] = useState<Record<string, { count: number; lastActive: number }>>({});

  const submittingOrderRef = useRef<boolean>(false);
  const captainOrderIdRef = useRef<string | null>(null);
  const acceptingKotIdsRef = useRef<Set<string>>(new Set());
  const [rejectRoundModal, setRejectRoundModal] = useState<TableOrder | null>(null);
  const [rejectRoundReason, setRejectRoundReason] = useState<string>('Wrong table / unverified');
  const [settleSheetTable, setSettleSheetTable] = useState<{
    tableName: string;
    tableBill: number;
    orders: TableOrder[];
  } | null>(null);
  const [moveTableModal, setMoveTableModal] = useState<{
    fromTable: LocationTable;
    orders: TableOrder[];
  } | null>(null);
  const [splitBillModal, setSplitBillModal] = useState<{
    table: LocationTable;
    orders: TableOrder[];
  } | null>(null);
  const [splitMode, setSplitMode] = useState<'ITEM' | 'EQUAL'>('ITEM');
  const [splitSelectedKeys, setSplitSelectedKeys] = useState<Set<string>>(new Set());
  const [splitWays, setSplitWays] = useState<number>(2);

  // Bell Alert Toast & Sound State
  const [bellNotice, setBellNotice] = useState<string | null>(null);
  const [activeIncomingAlert, setActiveIncomingAlert] = useState<{
    id: string;
    type: 'CASH_CALL' | 'FOOD_READY' | 'NEW_ORDER' | 'WAITER_CALL' | 'UPI_VERIFY' | 'ORDER_MODIFIED';
    tableName: string;
    message: string;
    subtext?: string;
    timestamp: Date;
  } | null>(null);
  const [soundEnabled, setSoundEnabled] = useState(true);

  // In-app confirmation dialog states (eliminating window.confirm and alert)
  const [captainCancelConfirm, setCaptainCancelConfirm] = useState<{
    round: TableOrder;
    itemName: string;
    itemIndex?: number;
    currentCount: number;
    isCooking: boolean;
  } | null>(null);

  const [clearTableConfirm, setClearTableConfirm] = useState<{
    order: TableOrder;
    tableName: string;
    isUnpaid: boolean;
    tableBill: number;
    tenderMethod?: 'CASH' | 'EDC' | 'UPI_QR';
  } | null>(null);

  const [verifyUpiConfirm, setVerifyUpiConfirm] = useState<{
    order: TableOrder;
    tableName: string;
    tableBill: number;
    utrLast4?: string;
    orders?: TableOrder[];
  } | null>(null);

  // Dynamic Virtual Terminal QR modal state for captain phone
  const [dynamicQrTable, setDynamicQrTable] = useState<{
    tableName: string;
    tableBill: number;
    orders: TableOrder[];
  } | null>(null);

  // Trigger tactile mobile vibration pattern
  const triggerHaptic = (pattern = [150, 80, 150]) => {
    try {
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        navigator.vibrate(pattern);
      }
    } catch {}
  };

  const fetchScopedStaffRoster = async (restId: string): Promise<StaffMember[]> => {
    const { data: staffData } = await supabase
      .from('inventory_items')
      .select('id, name, restaurant_id')
      .eq('category', 'STAFF_ROSTER')
      .or(`restaurant_id.eq.${restId},and(restaurant_id.is.null,name.ilike.%${restId}%)`);

    let dynamicRoster: StaffMember[] = [];
    if (staffData && staffData.length > 0) {
      dynamicRoster = staffData
        .map((item: any) => {
          let metadata: any = {};
          try {
            if (item.name && item.name.startsWith('STAFF:')) {
              metadata = JSON.parse(item.name.replace('STAFF:', ''));
            }
          } catch {}
          return {
            id: item.id,
            name: metadata.name || (item.name || '').replace('STAFF:', ''),
            role: (metadata.role || 'CAPTAIN') as StaffMember['role'],
            phone: metadata.phone || '',
            assigned_tables: metadata.assigned_tables || ['ALL'],
            restaurant_id: item.restaurant_id || metadata.restaurant_id || null,
          };
        })
        .filter((s: any) => s.restaurant_id === restId && !isMockStaffRecord(s));
    }

    return dynamicRoster;
  };

  // Restore saved session ONLY after verifying PIN & active staff status against Supabase
  useEffect(() => {
    let cancelled = false;

    const restoreAndVerifySession = async () => {
      try {
        const savedRest = localStorage.getItem('tabletapy_captain_restaurant');
        const savedStaff = localStorage.getItem('tabletapy_captain_staff');
        const savedPin = localStorage.getItem('tabletapy_captain_pin');

        if (!savedRest || !savedPin) {
          localStorage.removeItem('tabletapy_captain_staff');
          localStorage.removeItem('tabletapy_captain_restaurant');
          localStorage.removeItem('tabletapy_captain_pin');
          return;
        }

        const parsedRest = JSON.parse(savedRest);
        if (!parsedRest?.id) {
          localStorage.removeItem('tabletapy_captain_staff');
          localStorage.removeItem('tabletapy_captain_restaurant');
          localStorage.removeItem('tabletapy_captain_pin');
          return;
        }

        const { data: liveRest, error: restErr } = await supabase
          .from('restaurants')
          .select('*')
          .eq('id', parsedRest.id)
          .maybeSingle();

        if (cancelled) return;

        if (restErr || !liveRest) {
          localStorage.removeItem('tabletapy_captain_staff');
          localStorage.removeItem('tabletapy_captain_restaurant');
          localStorage.removeItem('tabletapy_captain_pin');
          setStep('LOGIN');
          return;
        }

        const acctGate = evaluateRestaurantAccount(liveRest);
        if (acctGate.isLocked) {
          localStorage.removeItem('tabletapy_captain_staff');
          localStorage.removeItem('tabletapy_captain_restaurant');
          localStorage.removeItem('tabletapy_captain_pin');
          setLoginError(acctGate.reason);
          setStep('LOGIN');
          return;
        }

        const configuredPin = extractConfiguredPin(liveRest);
        if (savedPin.trim() !== configuredPin) {
          localStorage.removeItem('tabletapy_captain_staff');
          localStorage.removeItem('tabletapy_captain_restaurant');
          localStorage.removeItem('tabletapy_captain_pin');
          setLoginError('Captain PIN was changed by the manager. Please sign in with the new PIN.');
          setStep('LOGIN');
          return;
        }

        setRestaurant(liveRest);
        setRestaurantConfig(parseConfigFromRestaurant(liveRest));
        setPromotionsConfig(parsePromotionsFromBgImage(liveRest.bg_image));
        localStorage.setItem('tabletapy_captain_restaurant', JSON.stringify(liveRest));

        let roster = await fetchScopedStaffRoster(liveRest.id);
        if (cancelled) return;

        if (roster.length === 0) {
          roster = [{ id: 'shift_lead', name: 'Shift Lead / Floor Staff', role: 'CAPTAIN', assigned_tables: ['ALL'] }];
        }
        setStaffList(roster);

        if (savedStaff) {
          const parsedStaff: StaffMember = JSON.parse(savedStaff);
          const matchedLiveStaff = roster.find(s => s.id === parsedStaff.id);
          if (matchedLiveStaff) {
            setActiveStaff(matchedLiveStaff);
            localStorage.setItem('tabletapy_captain_staff', JSON.stringify(matchedLiveStaff));
            setStep('APP');
          } else {
            localStorage.removeItem('tabletapy_captain_staff');
            setActiveStaff(null);
            setStep('SELECT_STAFF');
          }
        } else {
          setStep('SELECT_STAFF');
        }
      } catch {
        localStorage.removeItem('tabletapy_captain_staff');
        localStorage.removeItem('tabletapy_captain_restaurant');
        localStorage.removeItem('tabletapy_captain_pin');
        if (!cancelled) setStep('LOGIN');
      }
    };

    restoreAndVerifySession();
    return () => {
      cancelled = true;
    };
  }, []);

  // When restaurant is authenticated, load tables, active orders, and menu items
  useEffect(() => {
    if (!restaurant?.id) return;

    let orderChannel: any = null;
    let presenceChannels: any[] = [];
    let cleanupWindowListeners: (() => void) | null = null;
    let isUnmounted = false;

    const handleIncomingWaiterCall = (payload: any) => {
      if (!payload?.tableNo) return;
      const tableNo = String(payload.tableNo);
      const callerName = (payload.customerName || '').trim();
      const callerPhone = (payload.customerPhone || '').trim();
      const dedupeKey = `${getCleanTableTopic(tableNo)}_${callerPhone || callerName || 'guest'}`;
      const now = Date.now();
      if (recentWaiterCallRef.current[dedupeKey] && now - recentWaiterCallRef.current[dedupeKey] < 2500) {
        return;
      }
      recentWaiterCallRef.current[dedupeKey] = now;

      const callerLabel = callerName && callerName !== 'Table Guest'
        ? `${callerName}${callerPhone ? ` (${callerPhone})` : ''}`
        : callerPhone
        ? `Guest (${callerPhone})`
        : 'Guest';

      const msg = `🔔 Table ${tableNo}: ${callerLabel} called for waiter assistance!`;
      setBellNotice(msg);
      setActiveIncomingAlert({
        id: `waiter_${tableNo}_${now}`,
        type: 'WAITER_CALL',
        tableName: tableNo,
        message: `Waiter Called to Table ${tableNo}${callerName && callerName !== 'Table Guest' ? ` · ${callerName}` : ''}!`,
        subtext: `${callerLabel} is requesting staff assistance at Table ${tableNo}. Please attend promptly.`,
        timestamp: new Date()
      });
      playFoodReadyBell(soundEnabled);
      triggerHaptic([300, 100, 300]);
      setTimeout(() => setBellNotice(null), 8000);
    };

    // Helper to monitor guest presence and table-scoped waiter calls
    const setupTablePresenceListeners = (tblList: LocationTable[]) => {
      tblList.forEach(tbl => {
        try {
          const cleanTable = getCleanTableTopic(tbl.name);
          const chName = `table_session_${restaurant.id}_${cleanTable}`;
          const ch = supabase.channel(chName, {
            config: {
              broadcast: { ack: false, self: false },
              presence: { key: `captain_${tbl.id || cleanTable}` }
            }
          });

          ch.on('presence', { event: 'sync' }, () => {
            const state = ch.presenceState() as Record<string, any[]>;
            const guestKeys = Object.keys(state).filter(k => {
              if (k.startsWith('captain_')) return false;
              const entries = Array.isArray(state[k]) ? state[k] : [];
              // Never treat a guest phone left open on the paid Receipt / Thank You screen as "Menu Open"
              return entries.length === 0 || entries.some((p: any) => p?.viewMode !== 'RECEIPT');
            });
            setActiveBrowsingTables(prev => {
              if (guestKeys.length > 0) {
                return { ...prev, [tbl.name]: { count: guestKeys.length, lastActive: Date.now() } };
              } else {
                const updated = { ...prev };
                delete updated[tbl.name];
                return updated;
              }
            });
          })
          .on('broadcast', { event: 'call_waiter' }, ({ payload }: any) => {
            handleIncomingWaiterCall({
              ...(payload || {}),
              tableNo: payload?.tableNo || tbl.name
            });
          })
          .subscribe();

          presenceChannels.push(ch);
        } catch {}
      });
    };

    OfflineSyncEngine.start();

    const loadAppData = async () => {
      const currentlyOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
      setIsOnline(currentlyOnline);

      // Hydrate instant offline cache first so UI paints immediately even on weak Wi-Fi
      try {
        const [cachedTables, cachedOrders, cachedMenu] = await Promise.all([
          LocalSqliteStore.getTables(restaurant.id),
          LocalSqliteStore.getLocalOrders(restaurant.id),
          LocalSqliteStore.getMenuItems(restaurant.id),
        ]);
        if (!isUnmounted && cachedTables.length > 0) {
          setTables(cachedTables as LocationTable[]);
        }
        if (!isUnmounted && cachedOrders.length > 0) {
          const activeLocal = cachedOrders.filter(
            (o: any) => o.status !== 'CANCELLED' && o.payment_status !== 'PAID'
          );
          if (activeLocal.length > 0) {
            setActiveOrders(activeLocal as TableOrder[]);
          }
        }
        if (!isUnmounted && cachedMenu.length > 0) {
          setMenuItems(
            cachedMenu.filter((d: any) => d.is_available !== false && isItemActiveForDaypart(extractCatalogMeta(d).meta.dayparts))
          );
        }
      } catch {}

      // 0. Ensure latest tax & QR config is loaded from restaurants
      try {
        const { data: liveRestCfg } = await supabase
          .from('restaurants')
          .select('*')
          .eq('id', restaurant.id)
          .maybeSingle();
        if (liveRestCfg && !isUnmounted) {
          setRestaurantConfig(parseConfigFromRestaurant(liveRestCfg));
          setPromotionsConfig(parsePromotionsFromBgImage(liveRestCfg.bg_image));
        }
      } catch {}

      // 1. Load Tables for this restaurant
      let foundTables: LocationTable[] = [];

      try {
        const { data: locData } = await supabase
          .from('locations')
          .select('id, name')
          .eq('restaurant_id', restaurant.id)
          .order('name', { ascending: true });

        if (locData && locData.length > 0) {
          foundTables = locData;
          void LocalSqliteStore.saveTables(
            restaurant.id,
            locData.map((t: any) => ({ id: t.id, restaurant_id: restaurant.id, name: t.name })),
            true
          );
        }
      } catch (err) {
        console.error("Error fetching locations:", err);
      }

      if (foundTables.length > 0) {
        setTables(foundTables);
        setupTablePresenceListeners(foundTables);
      }

      // 2. Load Active Orders strictly for this restaurant (merging any unsynced local/LAN orders)
      const [{ data: ordData, error: ordErr }, localOrders, lanOrders] = await Promise.all([
        supabase
          .from('orders')
          .select('*')
          .eq('restaurant_id', restaurant.id)
          .neq('payment_status', 'PAID')
          .neq('status', 'CANCELLED')
          .order('created_at', { ascending: false }),
        LocalSqliteStore.getLocalOrders(restaurant.id),
        pullOrdersFromLanRelay(restaurant.id),
      ]);

      if (!isUnmounted) {
        const cloudList = (!ordErr && ordData) ? (ordData as TableOrder[]) : [];
        const unsyncedLocals = (localOrders || []).filter(
          (o: any) =>
            o.synced === 0 &&
            o.status !== 'CANCELLED' &&
            o.payment_status !== 'PAID' &&
            !cloudList.some((c) => c.id === o.id)
        );
        const mergedBase = cloudList.length > 0 ? [...unsyncedLocals, ...cloudList] : [...unsyncedLocals, ...(lanOrders || [])];
        if (mergedBase.length > 0 || !ordErr) {
          setActiveOrders(mergedBase as TableOrder[]);
          void pushOrdersToLanRelay(restaurant.id, mergedBase);
        }
        if (!ordErr && ordData) {
          void LocalSqliteStore.syncActiveOrders(
            restaurant.id,
            ordData.map((ord: any) => ({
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
              note: ord.note,
              created_at: ord.created_at,
              synced: 1,
            })),
            true
          );
        }
      }

      // 2b. Load Past Orders for Guest Insights (VIP status, visit counts, favorite dishes, and Table PIN sync)
      const { data: pastData } = await supabase
        .from('orders')
        .select('id, table_no, customer_name, customer_phone, total, items_json, note, created_at, status, payment_status')
        .eq('restaurant_id', restaurant.id)
        .eq('payment_status', 'PAID')
        .order('created_at', { ascending: false })
        .limit(250);

      if (pastData && !isUnmounted) {
        setPastOrdersHistory(pastData);
      }

      // 3. Load Menu Items strictly for this restaurant
      const { data: scopedMenu } = await supabase
        .from('menu_items_v2')
        .select('id, name, base_price, category, is_veg, is_available, description, restaurant_id')
        .eq('restaurant_id', restaurant.id)
        .eq('is_available', true)
        .order('name');

      if (scopedMenu && !isUnmounted) {
        void LocalSqliteStore.saveMenuItems(
          restaurant.id,
          scopedMenu.map((m: any) => ({
            id: m.id,
            restaurant_id: m.restaurant_id || restaurant.id,
            name: m.name,
            category: m.category || 'Mains',
            base_price: Number(m.base_price || 0),
            is_veg: m.is_veg !== false,
            is_available: m.is_available !== false,
            description: m.description || '',
          })),
          true
        );
        setMenuItems(
          scopedMenu.filter((d: any) => isItemActiveForDaypart(extractCatalogMeta(d).meta.dayparts))
        );
      }

      // 4. Real-time Subscription for Kitchen, Tables, Menu & Locations status updates
      orderChannel = supabase
        .channel(`captain_stream_${restaurant.id}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'menu_items_v2', filter: `restaurant_id=eq.${restaurant.id}` }, (payload: any) => {
          if (payload.eventType === 'INSERT') {
            const newItem = payload.new;
            if (newItem && newItem.is_available !== false && isItemActiveForDaypart(extractCatalogMeta(newItem).meta.dayparts)) {
              setMenuItems(prev => {
                if (prev.some(m => m.id === newItem.id)) return prev;
                return [...prev, newItem].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
              });
            }
          } else if (payload.eventType === 'UPDATE') {
            const updatedItem = payload.new;
            if (!updatedItem) return;
            const visibleNow = updatedItem.is_available !== false && isItemActiveForDaypart(extractCatalogMeta(updatedItem).meta.dayparts);
            setMenuItems(prev => {
              if (!visibleNow) {
                return prev.filter(m => m.id !== updatedItem.id);
              }
              const exists = prev.some(m => m.id === updatedItem.id);
              const next = exists
                ? prev.map(m => (m.id === updatedItem.id ? updatedItem : m))
                : [...prev, updatedItem];
              return next.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
            });
          } else if (payload.eventType === 'DELETE') {
            setMenuItems(prev => prev.filter(m => m.id !== payload.old?.id));
          }
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'locations', filter: `restaurant_id=eq.${restaurant.id}` }, payload => {
          if (payload.eventType === 'INSERT') {
            const newLoc = payload.new as LocationTable;
            setTables(prev => {
              if (prev.some(t => t.id === newLoc.id || t.name.toLowerCase() === newLoc.name.toLowerCase())) return prev;
              const next = [...prev, newLoc].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
              setupTablePresenceListeners([newLoc]);
              return next;
            });
            setBellNotice(`Table ${newLoc.name} added to floor!`);
            setTimeout(() => setBellNotice(null), 4000);
          } else if (payload.eventType === 'DELETE') {
            setTables(prev => prev.filter(t => t.id !== payload.old.id));
          } else if (payload.eventType === 'UPDATE') {
            const updatedLoc = payload.new as LocationTable;
            setTables(prev => prev.map(t => t.id === updatedLoc.id ? updatedLoc : t));
          }
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'orders', filter: `restaurant_id=eq.${restaurant.id}` }, payload => {
          if (payload.eventType === 'INSERT') {
            const newOrd = payload.new as TableOrder;
            setActiveOrders(prev => {
              const next = [newOrd, ...prev.filter(o => o.id !== newOrd.id)];
              activeOrdersRef.current = next;
              return next;
            });

            // Prominent Alert for Floor Staff on New Order
            const itemCount = (newOrd.items_json || []).reduce((acc, curr) => acc + (curr.quantity || 1), 0);
            const geoBadge = formatGeoBadgeForStaff(
              newOrd.note,
              restaurantConfigRef.current?.geoFenceRadiusMeters
            );
            const needsStaffConfirm = newOrd.status === 'NEW';
            if (needsStaffConfirm && geoBadge?.needsCaution) {
              setBellNotice(`⚠️ Confirm ${newOrd.table_no} · ${geoBadge.shortLabel}`);
              setActiveIncomingAlert({
                id: `new_${newOrd.id}_${Date.now()}`,
                type: 'NEW_ORDER',
                tableName: newOrd.table_no,
                message: `Location Check · ${newOrd.table_no} (${geoBadge.shortLabel})`,
                subtext: `${geoBadge.detailText} (${itemCount} item${itemCount === 1 ? '' : 's'})`,
                timestamp: new Date()
              });
              playKitchenHoldUrgentAlert(soundEnabled);
            } else if (needsStaffConfirm) {
              setBellNotice(`Confirm Table ${newOrd.table_no} (${itemCount} items)`);
              setActiveIncomingAlert({
                id: `new_${newOrd.id}_${Date.now()}`,
                type: 'NEW_ORDER',
                tableName: newOrd.table_no,
                message: `Confirm Order · ${newOrd.table_no}`,
                subtext: `${itemCount} item(s) awaiting your 1-tap Confirm before cooking starts.`,
                timestamp: new Date()
              });
              playNewOrderChime(soundEnabled);
            } else {
              setBellNotice(`New Order placed for ${newOrd.table_no} (${itemCount} items)`);
              setActiveIncomingAlert({
                id: `new_${newOrd.id}_${Date.now()}`,
                type: 'NEW_ORDER',
                tableName: newOrd.table_no,
                message: "New Order Placed!",
                subtext: `${itemCount} item(s) ordered. Kitchen KOT fired and active on table.`,
                timestamp: new Date()
              });
              playNewOrderChime(soundEnabled);
            }
            triggerHaptic([200, 100, 200]);
            setTimeout(() => setBellNotice(null), 6000);
          } else if (payload.eventType === 'UPDATE') {
            const updated = payload.new as TableOrder;
            const prevOrd = activeOrdersRef.current.find(o => o.id === updated.id);

            if (updated.payment_status === 'PAID' || updated.status === 'CANCELLED') {
              setActiveOrders(prev => {
                const next = prev.filter(o => o.id !== updated.id);
                activeOrdersRef.current = next;
                return next;
              });
              if (updated.payment_status === 'PAID') {
                setPastOrdersHistory(prev => [updated, ...prev.filter(p => p.id !== updated.id)]);
              }
            } else {
              // 1. When kitchen marks food ready/served or partial dishes are plated
              if (prevOrd && prevOrd.status !== 'SERVED' && updated.status === 'SERVED') {
                const msg = `${updated.table_no} Plated & Ready for Server Pickup!`;
                setBellNotice(msg);
                setActiveIncomingAlert({
                  id: `${updated.id}_ready`,
                  type: 'FOOD_READY',
                  tableName: updated.table_no,
                  message: "Food Ready at Kitchen Pass!",
                  subtext: "Chefs have plated order. Please pick up immediately and serve hot to guests.",
                  timestamp: new Date()
                });
                playFoodReadyBell(soundEnabled);
                triggerHaptic([200, 100, 200, 100, 300]);
                setTimeout(() => setBellNotice(null), 7000);
              } else if (prevOrd && (prevOrd.items_json?.length || 0) > (updated.items_json?.length || 0)) {
                if (updated.status === 'PREPARING' || updated.status === 'NEW') {
                  // Items cancelled or modified mid-prep by Manager/Kitchen!
                  const msg = `⚠️ ${updated.table_no}: Item(s) modified or cancelled mid-prep!`;
                  setBellNotice(msg);
                  setActiveIncomingAlert({
                    id: `${updated.id}_mod`,
                    type: 'ORDER_MODIFIED',
                    tableName: updated.table_no,
                    message: "Order Modified Mid-Prep!",
                    subtext: "Items were removed or updated on this active table. Check updated bill.",
                    timestamp: new Date()
                  });
                  playKitchenHoldUrgentAlert(soundEnabled);
                  triggerHaptic([300, 150, 300]);
                  setTimeout(() => setBellNotice(null), 8000);
                } else {
                  // Kitchen bumped specific ready dish(es)
                  const msg = `${updated.table_no}: Dishes Plated & Waiting at Pass!`;
                  setBellNotice(msg);
                  setActiveIncomingAlert({
                    id: `${updated.id}_partial`,
                    type: 'FOOD_READY',
                    tableName: updated.table_no,
                    message: "Courses Ready for Pickup!",
                    subtext: "Items marked ready by kitchen. Deliver to table.",
                    timestamp: new Date()
                  });
                  playFoodReadyBell(soundEnabled);
                  triggerHaptic([150, 80, 150]);
                  setTimeout(() => setBellNotice(null), 7000);
                }
              }

              // 2. When guest calls staff to collect cash / request bill
              if (prevOrd && prevOrd.payment_status !== 'CASH_REQUESTED' && updated.payment_status === 'CASH_REQUESTED') {
                const msg = `${updated.table_no}: Guest called to Collect Cash!`;
                setBellNotice(msg);
                setActiveIncomingAlert({
                  id: `${updated.id}_cash`,
                  type: 'CASH_CALL',
                  tableName: updated.table_no,
                  message: "Guest Called for Cash Payment!",
                  subtext: "Guests requested physical cash settlement or waiter at table.",
                  timestamp: new Date()
                });
                playCashCallAlert(soundEnabled);
                triggerHaptic([400, 150, 400, 150, 400]);
                setTimeout(() => setBellNotice(null), 9000);
              }

              // 3. When guest submits UPI payment and alerts staff to go verify at table
              if (prevOrd && prevOrd.payment_status !== 'UPI_VERIFICATION_PENDING' && updated.payment_status === 'UPI_VERIFICATION_PENDING') {
                const msg = `🔔 ${updated.table_no}: Guest submitted UPI payment (₹${Number(updated.total).toFixed(0)})! Please verify at table!`;
                setBellNotice(msg);
                setActiveIncomingAlert({
                  id: `${updated.id}_upi`,
                  type: 'UPI_VERIFY',
                  tableName: updated.table_no,
                  message: `Verify UPI at ${updated.table_no} (₹${Number(updated.total).toFixed(0)})!`,
                  subtext: "Guest submitted UPI payment. Please go to the table to verify the transaction on the guest's phone or soundbox, then confirm.",
                  timestamp: new Date()
                });
                playUpiNotificationChime(soundEnabled);
                triggerHaptic([300, 100, 300, 100, 500]);
                setTimeout(() => setBellNotice(null), 10000);
              }

              setActiveOrders(prev => {
                const next = prev.map(o => o.id === updated.id ? updated : o);
                activeOrdersRef.current = next;
                return next;
              });
            }
          } else if (payload.eventType === 'DELETE') {
            setActiveOrders(prev => {
              const next = prev.filter(o => o.id !== payload.old.id);
              activeOrdersRef.current = next;
              return next;
            });
          }
        })
        .on('broadcast', { event: 'upi_payment_submitted' }, ({ payload }: any) => {
          if (payload?.tableNo) {
            const utrSuffix = payload.utrLast4 ? ` · UTR ${payload.utrLast4}` : "";
            const msg = `🔔 Table ${payload.tableNo}: Guest submitted UPI payment (₹${Number(payload.amount || 0).toFixed(0)}${utrSuffix})! Please verify at table!`;
            setBellNotice(msg);
            setActiveIncomingAlert({
              id: `upi_${payload.tableNo}_${Date.now()}`,
              type: 'UPI_VERIFY',
              tableName: payload.tableNo,
              message: `Verify UPI at Table ${payload.tableNo} (₹${Number(payload.amount || 0).toFixed(0)}${utrSuffix})!`,
              subtext: payload.utrLast4
                ? `Guest submitted UPI payment with Ref/UTR ${payload.utrLast4}. Please verify on your soundbox or UPI app, then confirm.`
                : "Guest submitted UPI payment. Please go to the table to verify the transaction on the guest's phone or soundbox, then confirm.",
              timestamp: new Date()
            });
            playUpiNotificationChime(soundEnabled);
            triggerHaptic([300, 100, 300, 100, 500]);
            setTimeout(() => setBellNotice(null), 10000);
          }
        })
        .on('broadcast', { event: 'cash_payment_submitted' }, ({ payload }: any) => {
          if (payload?.tableNo) {
            const isStaffBill = payload.billingMode === 'STAFF_ASSISTED';
            const msg = isStaffBill
              ? `💳 Table ${payload.tableNo}: Bill requested (₹${Number(payload.amount || 0).toFixed(0)})! Bring EDC / Cash folder!`
              : `💵 Table ${payload.tableNo}: Guest called for Cash payment (₹${Number(payload.amount || 0).toFixed(0)})!`;
            setBellNotice(msg);
            setActiveIncomingAlert({
              id: `cash_${payload.tableNo}_${Date.now()}`,
              type: 'CASH_CALL',
              tableName: payload.tableNo,
              message: isStaffBill ? `Bill Requested at Table ${payload.tableNo} (₹${Number(payload.amount || 0).toFixed(0)})!` : `Guest Called for Cash at Table ${payload.tableNo}!`,
              subtext: isStaffBill
                ? "Guest requested bill. Bring Paytm/Pine Labs EDC machine, Cash folder, or scan via Captain QR."
                : "Guests requested physical cash settlement or waiter at table.",
              timestamp: new Date()
            });
            playCashCallAlert(soundEnabled);
            triggerHaptic([400, 150, 400, 150, 400]);
            setTimeout(() => setBellNotice(null), 10000);
          }
        })
        .on('broadcast', { event: 'call_waiter' }, ({ payload }: any) => {
          handleIncomingWaiterCall(payload);
        })
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'restaurants', filter: `id=eq.${restaurant.id}` }, payload => {
          const updatedRest = payload.new as any;
          if (!updatedRest) return;
          setRestaurantConfig(parseConfigFromRestaurant(updatedRest));
          setPromotionsConfig(parsePromotionsFromBgImage(updatedRest.bg_image));
          const acctGate = evaluateRestaurantAccount(updatedRest);
          if (acctGate.isLocked) {
            localStorage.removeItem('tabletapy_captain_staff');
            localStorage.removeItem('tabletapy_captain_restaurant');
            localStorage.removeItem('tabletapy_captain_pin');
            setActiveStaff(null);
            setRestaurant(null);
            setLoginError(acctGate.reason);
            setStep('LOGIN');
            return;
          }
          const savedPin = localStorage.getItem('tabletapy_captain_pin');
          const nextPin = extractConfiguredPin(updatedRest);
          if (savedPin && savedPin !== nextPin) {
            localStorage.removeItem('tabletapy_captain_staff');
            localStorage.removeItem('tabletapy_captain_restaurant');
            localStorage.removeItem('tabletapy_captain_pin');
            setActiveStaff(null);
            setRestaurant(null);
            setLoginError('Restaurant PIN was updated by manager. Please sign in again.');
            setStep('LOGIN');
          }
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'inventory_items', filter: `restaurant_id=eq.${restaurant.id}` }, async (payload: any) => {
          const row = payload.new || payload.old;
          if (row && row.category && row.category !== 'STAFF_ROSTER') return;
          let updatedRoster = await fetchScopedStaffRoster(restaurant.id);
          if (updatedRoster.length === 0) {
            updatedRoster = [{ id: 'shift_lead', name: 'Shift Lead / Floor Staff', role: 'CAPTAIN', assigned_tables: ['ALL'] }];
          }
          setStaffList(updatedRoster);
          setActiveStaff(curr => {
            if (!curr) return curr;
            const liveMember = updatedRoster.find(m => m.id === curr.id);
            if (!liveMember) {
              localStorage.removeItem('tabletapy_captain_staff');
              setStep('SELECT_STAFF');
              return null;
            }
            localStorage.setItem('tabletapy_captain_staff', JSON.stringify(liveMember));
            return liveMember;
          });
        })
        .subscribe();

      // Auto-reconnect / sync when screen wakes up, tab regains focus, or offline LAN relay updates
      const syncCaptainOrders = async () => {
        if (isUnmounted) return;
        const currentlyOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
        setIsOnline(currentlyOnline);

        if (!currentlyOnline) {
          const [localOrds, lanOrds] = await Promise.all([
            LocalSqliteStore.getLocalOrders(restaurant.id),
            pullOrdersFromLanRelay(restaurant.id),
          ]);
          const mergedOffline = new Map<string, any>();
          for (const o of [...(localOrds || []), ...(lanOrds || [])]) {
            if (!o?.id) continue;
            if (o.status === 'CANCELLED' || o.payment_status === 'PAID') continue;
            mergedOffline.set(o.id, o);
          }
          const nextOffline = Array.from(mergedOffline.values());
          if (!isUnmounted && nextOffline.length > 0) {
            setActiveOrders(nextOffline as TableOrder[]);
            activeOrdersRef.current = nextOffline as TableOrder[];
          }
          return;
        }

        const [{ data: ordData, error: ordErr }, { data: freshMenu }, localOrds] = await Promise.all([
          supabase
            .from('orders')
            .select('*')
            .eq('restaurant_id', restaurant.id)
            .neq('payment_status', 'PAID')
            .neq('status', 'CANCELLED')
            .order('created_at', { ascending: false }),
          supabase
            .from('menu_items_v2')
            .select('id, name, base_price, category, is_veg, is_available, description, restaurant_id')
            .eq('restaurant_id', restaurant.id)
            .eq('is_available', true)
            .order('name'),
          LocalSqliteStore.getLocalOrders(restaurant.id),
        ]);

        if (!isUnmounted && !ordErr && ordData) {
          const unsyncedLocals = (localOrds || []).filter(
            (o: any) =>
              o.synced === 0 &&
              o.status !== 'CANCELLED' &&
              o.payment_status !== 'PAID' &&
              !ordData.some((c: any) => c.id === o.id)
          );
          const merged = [...unsyncedLocals, ...ordData];
          setActiveOrders(merged as TableOrder[]);
          activeOrdersRef.current = merged as TableOrder[];
          void pushOrdersToLanRelay(restaurant.id, merged);
        }
        if (!isUnmounted && freshMenu) {
          setMenuItems(
            freshMenu.filter((d: any) => isItemActiveForDaypart(extractCatalogMeta(d).meta.dayparts))
          );
        }
      };

      const handleVisibilityChange = () => {
        if (document.visibilityState === 'visible') {
          syncCaptainOrders();
        }
      };
      const handleOnlineEvent = () => {
        setIsOnline(true);
        OfflineSyncEngine.triggerSync();
        void syncCaptainOrders();
      };
      const handleOfflineEvent = () => {
        setIsOnline(false);
        void syncCaptainOrders();
      };

      const lanSyncInterval = setInterval(() => {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          void syncCaptainOrders();
        }
      }, 6000);

      document.addEventListener('visibilitychange', handleVisibilityChange);
      window.addEventListener('focus', handleVisibilityChange);
      window.addEventListener('online', handleOnlineEvent);
      window.addEventListener('offline', handleOfflineEvent);

      cleanupWindowListeners = () => {
        clearInterval(lanSyncInterval);
        document.removeEventListener('visibilitychange', handleVisibilityChange);
        window.removeEventListener('focus', handleVisibilityChange);
        window.removeEventListener('online', handleOnlineEvent);
        window.removeEventListener('offline', handleOfflineEvent);
      };
    };

    loadAppData();

    return () => {
      isUnmounted = true;
      if (cleanupWindowListeners) cleanupWindowListeners();
      if (orderChannel) supabase.removeChannel(orderChannel);
      presenceChannels.forEach(ch => {
        try { supabase.removeChannel(ch); } catch {}
      });
    };
  }, [restaurant?.id, soundEnabled]);

  // Handle Restaurant ID & PIN Login
  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');
    setAuthLoading(true);

    const code = restCodeInput.trim().toLowerCase();
    const pin = pinInput.trim();

    if (!code || !pin) {
      setLoginError('Please enter both Restaurant ID and PIN.');
      setAuthLoading(false);
      return;
    }

    try {
      // Find restaurant by 5-char code, slug, id, or name (safe check without Postgres UUID casting errors)
      const codeUpper = code.toUpperCase();
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(code);
      let foundRest: any = null;

      if (isUuid) {
        const { data } = await supabase
          .from('restaurants')
          .select('*')
          .eq('id', code)
          .maybeSingle();
        foundRest = data;
      } else {
        // 1. Try matching unique 5-char code in bg_pattern (e.g. CODE:C7YLP)
        const { data: byCode } = await supabase
          .from('restaurants')
          .select('*')
          .ilike('bg_pattern', `%CODE:${codeUpper}%`)
          .limit(1)
          .maybeSingle();
        foundRest = byCode;

        // 2. Try matching by deterministic hash code across all restaurants if bg_pattern didn't have CODE:
        if (!foundRest && code.length === 5) {
          const { data: allRests } = await supabase
            .from('restaurants')
            .select('*');
          if (allRests) {
            const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
            for (const r of allRests) {
              let hash = 0;
              for (let i = 0; i < r.id.length; i++) {
                hash = (hash * 31 + r.id.charCodeAt(i)) >>> 0;
              }
              let comp = '';
              for (let i = 0; i < 5; i++) {
                comp += chars[hash % chars.length];
                hash = Math.floor(hash / chars.length) ^ (i * 7);
              }
              if (comp === codeUpper) {
                foundRest = r;
                break;
              }
            }
          }
        }

        // 3. Try matching slug exactly
        if (!foundRest) {
          const { data: bySlug } = await supabase
            .from('restaurants')
            .select('*')
            .eq('slug', code)
            .maybeSingle();
          foundRest = bySlug;
        }

        // 4. Try matching name exact
        if (!foundRest) {
          const { data: byName } = await supabase
            .from('restaurants')
            .select('*')
            .ilike('name', code)
            .maybeSingle();
          foundRest = byName;
        }

        // 5. Try matching name substring
        if (!foundRest) {
          const { data: bySub } = await supabase
            .from('restaurants')
            .select('*')
            .ilike('name', `%${code}%`)
            .limit(1)
            .maybeSingle();
          foundRest = bySub;
        }
      }

      if (!foundRest) {
        setLoginError('Restaurant not found. Please check your 5-character Restaurant ID.');
        setAuthLoading(false);
        return;
      }

      const acctGate = evaluateRestaurantAccount(foundRest);
      if (acctGate.isLocked) {
        setLoginError(acctGate.reason);
        setAuthLoading(false);
        return;
      }

      // Check configured PIN from CODE:...|PIN:... or PIN:... in bg_pattern, defaulting to '1234' only if none set
      const configuredPin = extractConfiguredPin(foundRest);

      if (pin !== configuredPin) {
        setLoginError('Invalid PIN code. Please ask the manager for the 4-digit Captain PIN.');
        setAuthLoading(false);
        return;
      }

      // Success: Save restaurant, config, and verified PIN token
      setRestaurant(foundRest);
      setRestaurantConfig(parseConfigFromRestaurant(foundRest));
      setPromotionsConfig(parsePromotionsFromBgImage(foundRest.bg_image));
      localStorage.setItem('tabletapy_captain_restaurant', JSON.stringify(foundRest));
      localStorage.setItem('tabletapy_captain_pin', pin);

      // Fetch dynamic staff roster strictly scoped to this restaurant
      let dynamicRoster = await fetchScopedStaffRoster(foundRest.id);

      // If no custom staff added yet, provide a single generic Shift Staff fallback
      if (dynamicRoster.length === 0) {
        dynamicRoster = [
          { id: 'shift_lead', name: 'Shift Lead / Floor Staff', role: 'CAPTAIN', assigned_tables: ['ALL'] }
        ];
      }

      setStaffList(dynamicRoster);
      setStep('SELECT_STAFF');
    } catch (err: any) {
      setLoginError(err.message || 'Authentication error.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleSelectStaff = (member: StaffMember) => {
    setActiveStaff(member);
    localStorage.setItem('tabletapy_captain_staff', JSON.stringify(member));
    setStep('APP');
  };

  const handleLogout = () => {
    localStorage.removeItem('tabletapy_captain_staff');
    localStorage.removeItem('tabletapy_captain_restaurant');
    localStorage.removeItem('tabletapy_captain_pin');
    setActiveStaff(null);
    setRestaurant(null);
    setStep('LOGIN');
    setRestCodeInput('');
    setPinInput('');
  };

  // Quick Walk-In Order Placement
  const handleOpenOrderModal = (tableNo: string) => {
    setSelectedTable(tableNo);

    const targetTableObj = tables.find(t => normalizeTableIdentifier(t.name) === normalizeTableIdentifier(tableNo));
    // If table already has an active order, prefill existing guest name/phone
    const existingOrder = activeOrders.find(o => matchesTableOrder(o, tableNo, targetTableObj?.id));
    if (existingOrder && existingOrder.customer_name && !existingOrder.customer_name.startsWith('Captain:')) {
      setGuestNameInput(existingOrder.customer_name);
      setGuestPhoneInput(existingOrder.customer_phone || '');
    } else {
      setGuestNameInput('');
      setGuestPhoneInput('');
    }
    setGuestSpecialNoteInput('');
    setIsOrderModalOpen(true);
  };

  const handleSubmitCaptainOrder = async (cartEntries: CaptainCartEntry[]) => {
    if (submittingOrderRef.current) return;
    if (!restaurant || !selectedTable || cartEntries.length === 0) return;
    submittingOrderRef.current = true;
    setSubmittingOrder(true);

    const idempotencyOrderId = captainOrderIdRef.current || generateBatchUuid();
    captainOrderIdRef.current = idempotencyOrderId;

    const itemsPayload: any[] = [];
    cartEntries.forEach(entry => {
      const portionLabel =
        entry.portionName && entry.portionName.toLowerCase() !== 'full'
          ? ` (${entry.portionName})`
          : '';
      const displayName = `${entry.item.name}${portionLabel}`;
      const noteParts: string[] = [];
      if (entry.prepTags.length > 0) noteParts.push(entry.prepTags.join(', '));
      if (entry.addons.length > 0) noteParts.push(`Addons: ${entry.addons.map(a => a.name).join(', ')}`);
      if (entry.note.trim()) noteParts.push(entry.note.trim());

      const catMeta = extractCatalogMeta(entry.item as any).meta;
      itemsPayload.push({
        item: {
          id: entry.item.id,
          name: displayName,
          basePrice: entry.unitPrice,
          category: entry.item.category,
          hsnCode: catMeta.hsnCode || '996331',
          gstRate: catMeta.gstRate ?? null,
        },
        price: entry.unitPrice,
        quantity: entry.count,
        hsnCode: catMeta.hsnCode || '996331',
        gstRate: catMeta.gstRate ?? null,
        course: entry.course || 'MAIN',
        note: noteParts.join(' • '),
        portionName: entry.portionName,
        addons: entry.addons,
        prepTags: entry.prepTags,
      });
    });

    const grandTotal = calculateOrdersItemsTotal(itemsPayload, restaurantConfig, menuItems);
    const formattedCustomerName = guestNameInput.trim() || 'Dine-in Guest';

    const compositeNote = [
      guestSpecialNoteInput.trim() ? `Note: ${guestSpecialNoteInput.trim()}` : null,
      guestPaxInput ? `[PAX:${guestPaxInput}]` : null,
      `[Server:${activeStaff?.name || 'Floor Staff'}]`
    ].filter(Boolean).join(' ');

    const targetTableObj = tables.find(t => normalizeTableIdentifier(t.name) === normalizeTableIdentifier(selectedTable));
    const activeTableOrders = activeOrders.filter(o =>
      matchesTableOrder(o, selectedTable, targetTableObj?.id) &&
      o.payment_status !== 'PAID' &&
      o.status !== 'CANCELLED'
    );
    const sessionId = activeTableOrders.length > 0
      ? (extractSessionId(activeTableOrders[0].note) || `sess_${activeTableOrders[0].id}`)
      : generateSessionId();

    const noteWithSession = attachSessionToNote(compositeNote, sessionId);
    const taggedWithTable = targetTableObj?.id
      ? `${noteWithSession} [tid:${targetTableObj.id}]`.trim()
      : noteWithSession;
    const finalNote = restaurantConfig.kitchenRoutingMode === 'KOT_ONLY'
      ? `${taggedWithTable} [KDS_SKIP]`.trim()
      : taggedWithTable;

    const newOrderRecord: TableOrder = {
      id: idempotencyOrderId,
      table_no: selectedTable,
      total: grandTotal,
      status: 'PREPARING',
      items_json: itemsPayload,
      created_at: new Date().toISOString(),
      customer_name: formattedCustomerName,
      customer_phone: guestPhoneInput.trim() || undefined,
      payment_status: 'PENDING',
      note: finalNote,
    };

    const queueOfflineCaptainOrder = async (offlineReason?: string) => {
      await LocalSqliteStore.saveOrderLocally({
        id: idempotencyOrderId,
        restaurant_id: restaurant.id,
        table_no: selectedTable,
        customer_name: formattedCustomerName,
        customer_phone: guestPhoneInput.trim() || undefined,
        total: grandTotal,
        items_json: itemsPayload,
        status: 'PREPARING',
        payment_status: 'PENDING',
        note: finalNote,
        created_at: newOrderRecord.created_at,
        synced: 0,
      });

      const nextOrders = [newOrderRecord, ...activeOrdersRef.current.filter(o => o.id !== idempotencyOrderId)];
      setActiveOrders(nextOrders);
      activeOrdersRef.current = nextOrders;
      void pushOrdersToLanRelay(restaurant.id, nextOrders);
      OfflineSyncEngine.triggerSync();

      captainOrderIdRef.current = null;
      setIsOrderModalOpen(false);
      setGuestNameInput('');
      setGuestPhoneInput('');
      setGuestSpecialNoteInput('');
      setBellNotice(
        offlineReason
          ? `Offline Mode · Saved ${selectedTable} KOT locally (${offlineReason}). Auto-syncs when Wi-Fi returns.`
          : `Offline Mode · KOT saved locally for ${selectedTable} & pushed to LAN.`
      );
      setTimeout(() => setBellNotice(null), 5000);
    };

    try {
      const onlineNow = typeof navigator === 'undefined' ? true : navigator.onLine;
      if (!onlineNow) {
        await queueOfflineCaptainOrder();
        return;
      }

      const { error } = await supabase.from('orders').insert({
        id: idempotencyOrderId,
        restaurant_id: restaurant.id,
        table_no: selectedTable,
        total: grandTotal,
        status: 'PREPARING',
        items_json: itemsPayload,
        customer_name: formattedCustomerName,
        customer_phone: guestPhoneInput.trim() || null,
        payment_status: 'PENDING',
        note: finalNote
      }).select().single();

      if (error && !isDuplicateOrderKeyError(error)) {
        const msg = String(error.message || '').toLowerCase();
        if (msg.includes('failed to fetch') || msg.includes('network') || msg.includes('fetch')) {
          await queueOfflineCaptainOrder('network blip');
          return;
        }
        throw error;
      }

      const nextOrders = [newOrderRecord, ...activeOrdersRef.current.filter(o => o.id !== idempotencyOrderId)];
      setActiveOrders(nextOrders);
      activeOrdersRef.current = nextOrders;
      void pushOrdersToLanRelay(restaurant.id, nextOrders);

      // Fast broadcast to Counter POS so direct Captain KOT auto-prints in <200ms
      try {
        const posCh = supabase.channel(`pos_live_orders_${restaurant.id}`);
        posCh.subscribe((status: string) => {
          if (status === 'SUBSCRIBED') {
            posCh.send({
              type: 'broadcast',
              event: 'new_captain_order',
              payload: { order: newOrderRecord, restaurantId: restaurant.id },
            });
            setTimeout(() => supabase.removeChannel(posCh), 1200);
          }
        });
      } catch {}

      captainOrderIdRef.current = null;
      setIsOrderModalOpen(false);
      setGuestNameInput('');
      setGuestPhoneInput('');
      setGuestSpecialNoteInput('');
      setBellNotice(
        error && isDuplicateOrderKeyError(error)
          ? `Order already synced for ${selectedTable}!`
          : `KOT fired to kitchen for ${selectedTable}!`
      );
      setTimeout(() => setBellNotice(null), 4000);
    } catch (err: any) {
      const errMsg = String(err?.message || '');
      if (/fetch|network|timeout|offline/i.test(errMsg)) {
        await queueOfflineCaptainOrder('offline');
      } else {
        setBellNotice("❌ Order error: " + (errMsg || 'Could not send KOT'));
        setTimeout(() => setBellNotice(null), 5000);
      }
    } finally {
      submittingOrderRef.current = false;
      setSubmittingOrder(false);
    }
  };

  // Transfer or Merge all active rounds from one table into a vacant or occupied target table
  const handleMoveTable = async (fromTable: LocationTable, toTable: LocationTable, ordersToMove: TableOrder[], isMerge: boolean = false) => {
    if (!restaurant?.id || ordersToMove.length === 0) return;
    setDetailActionLoading(true);
    try {
      const targetExistingOrders = activeOrders.filter(o => matchesTableOrder(o, toTable.name, toTable.id));
      const targetSessionId = targetExistingOrders.length > 0
        ? (extractSessionId(targetExistingOrders[0].note) || `sess_${targetExistingOrders[0].id}`)
        : null;

      for (const ord of ordersToMove) {
        let nextNote = String(ord.note || '').replace(/\[tid:[^\]]+\]/gi, '').trim();
        if (isMerge && targetSessionId) {
          nextNote = attachSessionToNote(nextNote, targetSessionId);
        }
        nextNote = [nextNote, `[tid:${toTable.id}]`].filter(Boolean).join(' ').trim();
        const { error } = await supabase
          .from('orders')
          .update({ table_no: toTable.name, note: nextNote })
          .eq('id', ord.id);
        if (error) throw error;
      }

      const movedIds = new Set(ordersToMove.map(o => o.id));
      setActiveOrders(prev => {
        const next = prev.map(o => {
          if (!movedIds.has(o.id)) return o;
          let nextNote = String(o.note || '').replace(/\[tid:[^\]]+\]/gi, '').trim();
          if (isMerge && targetSessionId) {
            nextNote = attachSessionToNote(nextNote, targetSessionId);
          }
          return {
            ...o,
            table_no: toTable.name,
            note: [nextNote, `[tid:${toTable.id}]`].filter(Boolean).join(' ').trim(),
          };
        });
        activeOrdersRef.current = next;
        void pushOrdersToLanRelay(restaurant.id, next);
        return next;
      });

      setMoveTableModal(null);
      setDetailTable(toTable);
      setBellNotice(isMerge ? `Merged ${fromTable.name} into ${toTable.name}` : `Moved ${fromTable.name} → ${toTable.name}`);
      setTimeout(() => setBellNotice(null), 4000);
      triggerHaptic([60, 40, 60]);
    } catch (err: any) {
      setBellNotice(`❌ Could not ${isMerge ? 'merge' : 'move'} table: ${err?.message || 'Unknown error'}`);
      setTimeout(() => setBellNotice(null), 5000);
    } finally {
      setDetailActionLoading(false);
    }
  };

  // Settle a partial By-Item Split Check while keeping remaining items active on the table
  const handleSettleSplitItems = async (
    table: LocationTable,
    orders: TableOrder[],
    paymentMethodVal: 'CASH' | 'EDC' | 'UPI_QR'
  ) => {
    if (!restaurant?.id || splitSelectedKeys.size === 0) return;
    setDetailActionLoading(true);
    try {
      const plan = buildByItemSplitPlan({
        orders: orders.map(o => ({
          id: o.id,
          table_no: o.table_no,
          items_json: o.items_json || [],
          total: Number(o.total || 0),
          note: o.note,
          status: o.status,
        })),
        selectedKeys: splitSelectedKeys,
        splitLabel: 'SPLIT_PAID',
      });

      if (plan.movedItems.length === 0) return;

      // If user selected ALL items on the table, just settle the full table cleanly
      const totalItemsCount = orders.reduce((s, o) => s + (o.items_json?.length || 0), 0);
      if (plan.movedItems.length >= totalItemsCount) {
        setSplitBillModal(null);
        await executeTableSettlement({
          order: orders[0],
          tableName: table.name,
          paymentMethodVal,
          successMessage: `✅ ${table.name} settled via ${paymentMethodVal}!`,
        });
        return;
      }

      const splitGrandTotal = calculateOrdersItemsTotal(plan.movedItems, restaurantConfig, menuItems);
      const splitOrderId = generateBatchUuid();
      const leadOrder = orders[0];
      const splitB2b = orders.map(extractB2BFromOrder).find((b) => Boolean(b.gstin)) || { gstin: "", company: "" };
      const splitB2bTag = splitB2b.gstin ? formatB2BNoteTag(splitB2b.gstin, splitB2b.company) : "";

      // 1. Insert settled child sub-check order
      const { error: insErr } = await supabase.from('orders').insert({
        id: splitOrderId,
        restaurant_id: restaurant.id,
        table_no: table.name,
        total: splitGrandTotal,
        status: 'COMPLETED',
        payment_status: 'PAID',
        payment_method: paymentMethodVal,
        items_json: plan.movedItems,
        customer_name: leadOrder?.customer_name || 'Dine-in Guest',
        customer_phone: leadOrder?.customer_phone || null,
        note: `[SPLIT_CHECK] [tid:${table.id}] [SettledBy:${activeStaff?.name || 'Captain'}]${splitB2bTag ? ` ${splitB2bTag}` : ''}`,
      });
      if (insErr) throw insErr;

      // 2. Shrink or close source orders
      for (const cancelItem of plan.ordersToCancel) {
        const nextCancelNote = cancelItem.nextNote.includes('[SPLIT_TRANSFERRED]')
          ? cancelItem.nextNote
          : `${cancelItem.nextNote} [SPLIT_TRANSFERRED]`.trim();
        await supabase.from('orders').update({ status: 'CANCELLED', note: nextCancelNote }).eq('id', cancelItem.id);
      }
      for (const shrink of plan.ordersToShrink) {
        const taxedRemainTotal = calculateOrdersItemsTotal(shrink.remainingItems, restaurantConfig, menuItems);
        await supabase.from('orders').update({ items_json: shrink.remainingItems, total: taxedRemainTotal }).eq('id', shrink.id);
      }

      void persistImmutableInvoice({
        supabase,
        restaurantId: restaurant.id,
        orderId: splitOrderId,
        tableNo: table.name,
        channel: 'DINE_IN',
        customerName: leadOrder?.customer_name || 'Dine-in Guest',
        customerPhone: leadOrder?.customer_phone || '',
        buyerGstin: splitB2b.gstin || undefined,
        paymentMethod: paymentMethodVal,
        items: plan.movedItems,
        settings: restaurantConfig.taxSettings,
      });

      const cancelIds = new Set(plan.ordersToCancel.map(c => c.id));
      const shrinkMap = new Map(plan.ordersToShrink.map(s => [s.id, s]));
      setActiveOrders(prev => {
        const next = prev
          .filter(o => !cancelIds.has(o.id))
          .map(o => {
            const sh = shrinkMap.get(o.id);
            if (!sh) return o;
            return {
              ...o,
              items_json: sh.remainingItems,
              total: calculateOrdersItemsTotal(sh.remainingItems, restaurantConfig, menuItems),
            };
          });
        activeOrdersRef.current = next;
        void pushOrdersToLanRelay(restaurant.id, next);
        return next;
      });

      setSplitSelectedKeys(new Set());
      setSplitBillModal(null);
      setBellNotice(`✅ Split check ₹${splitGrandTotal.toFixed(0)} (${paymentMethodVal}) settled on ${table.name}!`);
      setTimeout(() => setBellNotice(null), 5000);
      triggerHaptic([80, 40, 80]);
    } catch (err: any) {
      setBellNotice(`❌ Split settlement failed: ${err?.message || 'Unknown error'}`);
      setTimeout(() => setBellNotice(null), 5000);
    } finally {
      setDetailActionLoading(false);
    }
  };

  // Direct Floor Action: Mark all ready food as Delivered to guests
  const handleMarkDelivered = async (order: TableOrder, tableName?: string) => {
    setDetailActionLoading(true);
    try {
      const targetTable = tableName || order.table_no;
      const targetTableObj = tables.find(t => normalizeTableIdentifier(t.name) === normalizeTableIdentifier(targetTable));

      const readyOrders = activeOrders.filter(o => {
        return matchesTableOrder(o, targetTable, targetTableObj?.id) && (o.status === 'SERVED' || o.id === order.id);
      });

      const readyIds = readyOrders.length > 0 ? readyOrders.map(o => o.id) : [order.id];

      const { error } = await supabase
        .from('orders')
        .update({ status: 'COMPLETED' })
        .in('id', readyIds);

      if (error) {
        setBellNotice("❌ Failed to mark served: " + error.message);
        setTimeout(() => setBellNotice(null), 5000);
        return;
      }

      // Keep order in active orders with status: 'COMPLETED' (Served to Table / Dining)
      // Table remains occupied with its full bill, rounds, and items until guests pay / table is cleared!
      setActiveOrders(prev => prev.map(o => readyIds.includes(o.id) ? { ...o, status: 'COMPLETED' } : o));
      setBellNotice(`Food delivered to ${targetTable}! Table is happily dining.`);
      setTimeout(() => setBellNotice(null), 4000);
    } catch (err: any) {
      console.error(err);
      setBellNotice("❌ Error marking delivered: " + (err?.message || 'Unknown error'));
      setTimeout(() => setBellNotice(null), 5000);
    } finally {
      setDetailActionLoading(false);
    }
  };

  // Direct Floor Action: Captain accepts new table order request and fires KOT to kitchen
  const handleAcceptAndFireKot = async (round: TableOrder) => {
    if (acceptingKotIdsRef.current.has(round.id)) return;
    acceptingKotIdsRef.current.add(round.id);
    setDetailActionLoading(true);
    try {
      const cleanedBaseNote = (round.note || '').replace(/\[QR_PENDING_APPROVAL\]/gi, '').trim();
      const nextNote =
        restaurantConfig.kitchenRoutingMode === 'KOT_ONLY' && !cleanedBaseNote.includes('[KDS_SKIP]')
          ? `${cleanedBaseNote} [KDS_SKIP]`.trim()
          : cleanedBaseNote;

      const { data: claimed, error } = await supabase
        .from('orders')
        .update({
          status: 'PREPARING',
          ...(nextNote !== (round.note || '') ? { note: nextNote } : {}),
        })
        .eq('id', round.id)
        .eq('status', 'NEW')
        .select('id');

      if (!error) {
        setActiveOrders(prev =>
          prev.map(o => o.id === round.id ? { ...o, status: 'PREPARING', note: nextNote } : o)
        );
        if (claimed && claimed.length > 0) {
          setBellNotice(`✅ KOT Fired! Order for Table ${round.table_no} sent to Kitchen.`);
          playNewOrderChime(soundEnabled);
        } else {
          setBellNotice(`ℹ️ Order for Table ${round.table_no} was already fired by POS.`);
        }
        setTimeout(() => setBellNotice(null), 4000);
      } else {
        setBellNotice(`❌ Failed to fire KOT: ${error.message}`);
        setTimeout(() => setBellNotice(null), 5000);
      }
    } catch (err: any) {
      console.error(err);
    } finally {
      acceptingKotIdsRef.current.delete(round.id);
      setDetailActionLoading(false);
    }
  };

  // Direct Floor Action: Captain declines an unverified or out-of-stock table order request with reason
  const handleConfirmRejectRound = async (round: TableOrder, reasonInput?: string) => {
    const cleanReason = (reasonInput || rejectRoundReason || 'Declined by floor captain').trim();
    setRejectRoundModal(null);
    setDetailActionLoading(true);
    try {
      const captainName = activeStaff?.name || 'Captain';
      const captainRole = activeStaff?.role || 'CAPTAIN';
      const totalPortions = (round.items_json || []).reduce((s, it) => s + Math.max(1, Number(it.quantity || 1)), 0);
      const cleanedBaseNote = (round.note || '').replace(/\[QR_PENDING_APPROVAL\]/gi, '').trim();
      const voidNoteTag = `[VOID_ROUND:${totalPortions}items|₹${Math.round(Number(round.total || 0))}|${captainName}|${round.status}] [REJECT_REASON: ${cleanReason}]`;
      const nextNote = [cleanedBaseNote, voidNoteTag].filter(Boolean).join(' ').trim();

      const { error } = await supabase
        .from('orders')
        .update({ status: 'CANCELLED', note: nextNote })
        .eq('id', round.id);

      if (!error) {
        if (restaurant?.id) {
          logOrderAuditEvent(supabase, {
            restaurantId: restaurant.id,
            orderId: round.id,
            tableNo: round.table_no,
            eventType: 'ORDER_CANCELLED',
            itemName: `Whole Round (${totalPortions} dishes)`,
            quantity: totalPortions,
            amount: Number(round.total || 0),
            actorName: captainName,
            actorRole: captainRole,
            reason: cleanReason,
            metadata: {
              source: 'CAPTAIN_TERMINAL',
              captainName,
              captainRole,
              orderStatus: round.status,
              wasRunningTable: round.payment_status !== 'PAID',
              items: (round.items_json || []).map((it) => ({
                name: it.item?.name || 'Dish',
                qty: it.quantity || 1,
                price: Number(it.price ?? it.item?.basePrice ?? 0),
              })),
            },
          });
        }
        setActiveOrders(prev => prev.filter(o => o.id !== round.id));
        setBellNotice(`🚫 Order for Table ${round.table_no} declined (${cleanReason}).`);
        setTimeout(() => setBellNotice(null), 4000);
      } else {
        setBellNotice(`❌ Failed to decline order: ${error.message}`);
        setTimeout(() => setBellNotice(null), 5000);
      }
    } catch (err: any) {
      console.error(err);
    } finally {
      setDetailActionLoading(false);
    }
  };

  const [cancellingItemId, setCancellingItemId] = useState<string | null>(null);

  // Direct Floor Action: Cancel individual item mid-prep and alert Kitchen KDS
  const handleCancelItemFromCaptain = (round: TableOrder, itemName: string, currentCount: number, itemIndex?: number) => {
    const isCooking = round.status === 'PREPARING' || round.status === 'NEW';
    setCaptainCancelConfirm({
      round,
      itemName,
      itemIndex,
      currentCount,
      isCooking
    });
  };

  const handleExecuteCaptainCancelItem = async () => {
    if (!captainCancelConfirm) return;
    const { round, itemName, itemIndex } = captainCancelConfirm;
    setCaptainCancelConfirm(null);
    setCancellingItemId(`${round.id}_${itemIndex ?? itemName}`);
    try {
      const items = Array.isArray(round.items_json) ? [...round.items_json] : [];
      let removed = false;
      let cancelledUnitPrice = 0;
      const updatedItems: OrderItem[] = [];

      items.forEach((entry, idx) => {
        const name = entry.item?.name || 'Dish';
        const isExactTarget = itemIndex !== undefined ? idx === itemIndex : (!removed && name === itemName);
        if (!removed && isExactTarget) {
          cancelledUnitPrice = Number(entry.price ?? entry.item?.basePrice ?? 0);
          const qty = entry.quantity || 1;
          if (qty > 1) {
            updatedItems.push({ ...entry, quantity: qty - 1 });
          }
          removed = true;
        } else {
          updatedItems.push(entry);
        }
      });

      const newTotal = calculateOrdersItemsTotal(updatedItems, restaurantConfig, menuItems);
      const isCompletelyEmpty = updatedItems.length === 0;
      const captainName = activeStaff?.name || 'Captain';
      const captainRole = activeStaff?.role || 'CAPTAIN';
      const safeDishTag = itemName.replace(/[|\[\]]/g, '').slice(0, 40);
      const voidItemTag = `[VOID_ITEM:${safeDishTag}|₹${Math.round(cancelledUnitPrice)}|${captainName}|${round.status}]`;
      const nextNote = [round.note, voidItemTag].filter(Boolean).join(' ').trim();

      const updatePayload: any = {
        items_json: updatedItems,
        total: newTotal,
        note: nextNote,
        ...(isCompletelyEmpty ? { status: 'CANCELLED' } : {})
      };

      const { error } = await supabase
        .from('orders')
        .update(updatePayload)
        .eq('id', round.id);

      if (error) {
        setBellNotice("❌ Failed to cancel item: " + error.message);
        setTimeout(() => setBellNotice(null), 5000);
        return;
      }

      if (restaurant?.id) {
        logOrderAuditEvent(supabase, {
          restaurantId: restaurant.id,
          orderId: round.id,
          tableNo: round.table_no,
          eventType: 'ITEM_CANCELLED',
          itemName,
          quantity: 1,
          amount: cancelledUnitPrice,
          actorName: captainName,
          actorRole: captainRole,
          reason: round.status === 'PREPARING' || round.status === 'SERVED'
            ? `Cancelled mid-service (${round.status})`
            : 'Removed from round',
          metadata: {
            source: 'CAPTAIN_TERMINAL',
            captainName,
            captainRole,
            orderStatus: round.status,
            wasRunningTable: round.payment_status !== 'PAID',
          },
        });
      }

      // Update local state
      setActiveOrders(prev => {
        const next = prev
          .map(o => o.id === round.id ? { ...o, ...updatePayload } : o)
          .filter(o => o.status !== 'CANCELLED');
        activeOrdersRef.current = next;
        return next;
      });

      // Broadcast urgent cancellation alert directly to KDS (KDS deduplicates against DB UPDATE alerts)
      if (restaurant?.id) {
        try {
          const kdsChannel = supabase.channel(`kds_stream_${restaurant.id}`);
          kdsChannel.subscribe((status: string) => {
            if (status === 'SUBSCRIBED') {
              kdsChannel.send({
                type: 'broadcast',
                event: 'item_cancelled',
                payload: {
                  tableName: round.table_no,
                  itemName,
                  quantity: 1,
                  cancelledAt: Date.now()
                }
              });
              setTimeout(() => supabase.removeChannel(kdsChannel), 1500);
            }
          });
        } catch {}
      }

      setBellNotice(`🛑 Cancelled 1× "${itemName}" on ${round.table_no}. Kitchen KDS Hold Siren triggered!`);
      playKitchenHoldUrgentAlert(soundEnabled);
      setTimeout(() => setBellNotice(null), 6000);
    } catch (e: any) {
      setBellNotice("❌ Error cancelling item: " + e.message);
      setTimeout(() => setBellNotice(null), 5000);
    } finally {
      setCancellingItemId(null);
    }
  };

  // Direct Floor Action: Request Bill from Cashier (calls cashier / updates payment_status to CASH_REQUESTED)
  const handleRequestBill = async (order: TableOrder) => {
    setDetailActionLoading(true);
    try {
      const { error } = await supabase
        .from('orders')
        .update({ payment_status: 'CASH_REQUESTED' })
        .eq('id', order.id);

      if (!error) {
        setActiveOrders(prev => prev.map(o => o.id === order.id ? { ...o, payment_status: 'CASH_REQUESTED' } : o));
        setBellNotice(`Bill requested for ${order.table_no}. Cashier notified!`);
        setTimeout(() => setBellNotice(null), 5000);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setDetailActionLoading(false);
    }
  };

  const getExactTableOrders = (tableName: string, explicitTableId?: string): TableOrder[] => {
    const resolvedTableId = explicitTableId || tables.find(t => normalizeTableIdentifier(t.name) === normalizeTableIdentifier(tableName))?.id;
    return activeOrders.filter(o => matchesTableOrder(o, tableName, resolvedTableId));
  };

  // Shared settlement path for Cash, EDC, QR, and UPI verification
  const executeTableSettlement = async (params: {
    order: TableOrder;
    tableName: string;
    paymentMethodVal: 'CASH' | 'EDC' | 'UPI_QR' | 'UPI';
    successMessage: string;
  }) => {
    const { order, tableName, paymentMethodVal, successMessage } = params;
    setDetailActionLoading(true);

    const targetTableObj = tables.find(t => normalizeTableIdentifier(t.name) === normalizeTableIdentifier(tableName)) || detailTable;
    const localMatched = getExactTableOrders(tableName, targetTableObj?.id);

    try {
      let matchedOrders: TableOrder[] = localMatched;

      // Re-fetch unpaid non-cancelled orders for this restaurant and match strictly to catch any missed rounds
      if (restaurant?.id) {
        const { data: liveUnpaid, error: fetchErr } = await supabase
          .from('orders')
          .select('id, table_no, note, customer_name, customer_phone, payment_status, status, total, items_json, created_at')
          .eq('restaurant_id', restaurant.id)
          .neq('payment_status', 'PAID')
          .neq('status', 'CANCELLED');

        if (fetchErr) throw fetchErr;

        if (liveUnpaid && liveUnpaid.length > 0) {
          const liveMatched = (liveUnpaid as TableOrder[]).filter(o =>
            matchesTableOrder(o, tableName, targetTableObj?.id) || o.id === order.id
          );
          if (liveMatched.length > 0) {
            matchedOrders = liveMatched;
          }
        }
      }

      const targetIds = Array.from(new Set([
        ...matchedOrders.map(o => o.id),
        ...(order.id ? [order.id] : [])
      ]));

      if (targetIds.length === 0) {
        throw new Error(`No settleable order records found for ${tableName}.`);
      }

      const captainSettler = activeStaff?.name || 'Captain';
      const { error: updateErr } = await supabase
        .from('orders')
        .update({
          status: 'COMPLETED',
          payment_status: 'PAID',
          payment_method: paymentMethodVal,
        })
        .in('id', targetIds);

      if (updateErr) {
        throw updateErr;
      }

      if (restaurant?.id) {
        const allTargetOrders = matchedOrders.length > 0 ? matchedOrders : [order];
        const allSettledItems = allTargetOrders.flatMap((o: any) =>
          Array.isArray(o.items_json) ? o.items_json : []
        );
        const payableSummary = computeTablePayableSummary(allTargetOrders, restaurantConfig.taxSettings, undefined, {
          promotionsConfig,
          menuItems,
          isDineIn: true,
        });
        const b2bInfo = allTargetOrders.map(extractB2BFromOrder).find((b) => Boolean(b.gstin)) || { gstin: "", company: "" };
        void persistImmutableInvoice({
          supabase,
          restaurantId: restaurant.id,
          orderId: targetIds[0],
          tableNo: tableName,
          channel: "DINE_IN",
          customerName: order.customer_name || "Dine-in Guest",
          customerPhone: order.customer_phone || "",
          buyerGstin: b2bInfo.gstin || undefined,
          discountAmount: payableSummary.discountAmount > 0 ? payableSummary.discountAmount : undefined,
          paymentMethod: paymentMethodVal,
          items: allSettledItems,
          settings: restaurantConfig.taxSettings,
        });
      }

      // Attach non-blocking internal settlement attribution & align multi-round totals cleanly
      try {
        const allTargetOrders = matchedOrders.length > 0 ? matchedOrders : [order];
        const settledSummary = computeTablePayableSummary(allTargetOrders, restaurantConfig.taxSettings, undefined, {
          promotionsConfig,
          menuItems,
          isDineIn: true,
        });
        const allocated = allocateGrandTotalAcrossOrders(allTargetOrders, settledSummary.grandTotal);
        const allocatedMap = new Map(allocated.map((a) => [a.id, a.nextTotal]));
        const leadOrder = allTargetOrders[0];
        if (leadOrder?.id) {
          const nextSettledNote = !String(leadOrder.note || '').includes('[SettledBy:')
            ? [leadOrder.note, `[SettledBy:${captainSettler}]`].filter(Boolean).join(' ').trim()
            : leadOrder.note;
          const nextLeadTotal = allocatedMap.get(leadOrder.id) ?? Number(leadOrder.total || 0);
          if (nextSettledNote !== leadOrder.note || Math.abs(nextLeadTotal - Number(leadOrder.total || 0)) >= 1) {
            await supabase.from('orders').update({ note: nextSettledNote, total: nextLeadTotal }).eq('id', leadOrder.id);
          }
          for (const sib of allTargetOrders.slice(1)) {
            const sibNext = allocatedMap.get(sib.id);
            if (sibNext !== undefined && Math.abs(sibNext - Number(sib.total || 0)) >= 1) {
              await supabase.from('orders').update({ total: sibNext }).eq('id', sib.id);
            }
          }
        }
      } catch {}

      const payerOrder =
        matchedOrders.find(o => o.payment_status === 'UPI_VERIFICATION_PENDING' && o.customer_phone) ||
        matchedOrders.find(o => o.payment_status === 'CASH_REQUESTED' && o.customer_phone) ||
        matchedOrders.find(o => o.id === order.id && o.customer_phone) ||
        matchedOrders.find(o => o.customer_phone) ||
        order;
      const isValidPayerName = (raw?: string | null) => {
        const trimmed = (raw || '').trim();
        return Boolean(trimmed) && !/^(captain:|table\s+|dine-in guest|takeaway guest|table guest|guest$)/i.test(trimmed);
      };
      const payerPhone = payerOrder?.customer_phone || '';
      const rawPayerName = [
        payerOrder?.customer_name,
        ...matchedOrders.map(o => o.customer_name),
        order.customer_name,
      ].find(isValidPayerName);
      const payerName = rawPayerName || '';

      if (restaurant?.id && tableName) {
        try {
          const cleanTable = getCleanTableTopic(tableName);
          const normTable = normalizeTableIdentifier(tableName);
          const channelTargets = Array.from(new Set([
            `table_session_${restaurant.id}_${cleanTable}`,
            `table_session_${restaurant.id}_${normTable}`,
            `table_session_${restaurant.id}_${encodeURIComponent(tableName)}`
          ]));

          channelTargets.forEach(chName => {
            const tableChannel = supabase.channel(chName);
            tableChannel.subscribe((status: string) => {
              if (status === 'SUBSCRIBED') {
                tableChannel.send({
                  type: 'broadcast',
                  event: 'payment_confirmed',
                  payload: {
                    tableName,
                    action: 'payment_confirmed',
                    payerPhone,
                    payerName,
                    tenderMethod: paymentMethodVal,
                    settledAt: Date.now()
                  }
                });
                tableChannel.send({
                  type: 'broadcast',
                  event: 'table_cleared',
                  payload: {
                    tableName,
                    action: 'settled',
                    payerPhone,
                    payerName,
                    tenderMethod: paymentMethodVal,
                    clearedAt: Date.now()
                  }
                });
                tableChannel.send({
                  type: 'broadcast',
                  event: 'pin_changed',
                  payload: {
                    tableName,
                    action: 'table_cleared',
                    timestamp: Date.now()
                  }
                });
                setTimeout(() => supabase.removeChannel(tableChannel), 1500);
              }
            });
          });
        } catch (bErr) {
          console.warn("Table clear broadcast notice:", bErr);
        }
      }

      // Update local state strictly AFTER confirmed DB success, preserving real DB created_at order for PIN sync
      const settledRecords = (matchedOrders.length > 0 ? matchedOrders : [order])
        .map(o => ({
          ...o,
          status: 'COMPLETED',
          payment_status: 'PAID',
          payment_method: paymentMethodVal,
          created_at: o.created_at || new Date().toISOString(),
        }))
        .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
      setPastOrdersHistory(prev => {
        const settledIds = new Set(settledRecords.map(r => r.id));
        return [...settledRecords, ...prev.filter(p => !settledIds.has(p.id))]
          .sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
      });

      const settledIdSet = new Set(targetIds);
      setActiveOrders(prev => prev.filter(o => !settledIdSet.has(o.id) && !matchesTableOrder(o, tableName, targetTableObj?.id)));

      setActiveBrowsingTables(prev => {
        const updated = { ...prev };
        delete updated[tableName];
        if (detailTable) delete updated[detailTable.name];
        return updated;
      });

      setBellNotice(successMessage);
      setTimeout(() => setBellNotice(null), 5000);
      setDetailTable(null);
      triggerHaptic([100, 50, 100, 50, 200]);
    } catch (err: any) {
      console.error("Settlement failed:", err);
      setBellNotice(`❌ Settlement failed for ${tableName}: ${err?.message || 'Database update failed. Orders kept active.'}`);
      setTimeout(() => setBellNotice(null), 6000);
    } finally {
      setDetailActionLoading(false);
    }
  };

  // Direct Floor Action: Clear/Reset table when guests leave (Triggers custom modal)
  const handleClearTable = (order: TableOrder, tenderMethod?: 'CASH' | 'EDC' | 'UPI_QR') => {
    const tableName = order.table_no || detailTable?.name || '';
    const tableOrders = getExactTableOrders(tableName, detailTable?.id);
    const resolvedOrders = tableOrders.length > 0 ? tableOrders : [order];
    const isUnpaid = resolvedOrders.some(o => o.payment_status !== 'PAID');
    const tableBill = computeTablePayableSummary(resolvedOrders, restaurantConfig.taxSettings, undefined, {
      promotionsConfig,
      menuItems,
      isDineIn: true,
    }).grandTotal;

    setClearTableConfirm({
      order,
      tableName,
      isUnpaid,
      tableBill,
      tenderMethod
    });
  };

  const handleExecuteClearTable = async () => {
    if (!clearTableConfirm) return;
    const { order, tableName, tenderMethod } = clearTableConfirm;
    setClearTableConfirm(null);
    await executeTableSettlement({
      order,
      tableName,
      paymentMethodVal: tenderMethod || 'CASH',
      successMessage: `✅ ${tableName} is now cleared & vacant.`,
    });
  };

  // Direct Floor Action: Verify UPI payment and confirm settlement at table (Triggers custom modal)
  const handleVerifyUpiAndSettle = (order: TableOrder) => {
    const tableName = order.table_no || detailTable?.name || '';
    const tableOrders = getExactTableOrders(tableName, detailTable?.id);
    const resolvedOrders = tableOrders.length > 0 ? tableOrders : [order];
    const tableBill = computeTablePayableSummary(resolvedOrders, restaurantConfig.taxSettings, undefined, {
      promotionsConfig,
      menuItems,
      isDineIn: true,
    }).grandTotal;
    const utrLast4 = extractGuestUtrFromNotes(resolvedOrders);

    setVerifyUpiConfirm({
      order,
      tableName,
      tableBill,
      utrLast4: utrLast4 || undefined,
      orders: resolvedOrders,
    });
  };

  const handleExecuteVerifyUpi = async () => {
    if (!verifyUpiConfirm) return;
    const { order, tableName } = verifyUpiConfirm;
    setVerifyUpiConfirm(null);
    await executeTableSettlement({
      order,
      tableName,
      paymentMethodVal: 'UPI',
      successMessage: `✅ Table ${tableName} UPI payment verified & confirmed!`,
    });
  };

  const handleRejectPendingUpi = async () => {
    if (!verifyUpiConfirm) return;
    const { order, tableName, orders: confirmOrders } = verifyUpiConfirm;
    setVerifyUpiConfirm(null);
    setDetailActionLoading(true);
    try {
      const targetOrders = confirmOrders && confirmOrders.length > 0 ? confirmOrders : [order];
      for (const ord of targetOrders) {
        let nextNote = (ord.note || "")
          .replace(/\[(UPI VERIFICATION REQUESTED|CASH REQUESTED|BILL REQUESTED)[^\]]*\]/gi, "")
          .trim();
        nextNote = upsertGuestUtrTag(nextNote, "");
        nextNote = upsertDiscountTag(nextNote, 0, 0);
        await supabase
          .from("orders")
          .update({
            payment_status: "PENDING",
            payment_method: "PAY_LATER",
            note: nextNote,
          })
          .eq("id", ord.id);
      }
      if (restaurant?.id && tableName) {
        const ch = supabase.channel(`table_session_${restaurant.id}_${encodeURIComponent(tableName)}`);
        ch.subscribe((status: string) => {
          if (status === "SUBSCRIBED") {
            ch.send({
              type: "broadcast",
              event: "payment_rejected",
              payload: { tableNo: tableName, reason: "Payment not received yet on merchant UPI" },
            });
            setTimeout(() => supabase.removeChannel(ch), 1500);
          }
        });
      }
      setBellNotice(`⚠️ Reset UPI request for ${tableName} — guest phone unlocked to retry.`);
      setTimeout(() => setBellNotice(null), 5000);
    } catch (err: any) {
      setBellNotice(`❌ Could not reset UPI request: ${err?.message || "Try again"}`);
      setTimeout(() => setBellNotice(null), 5000);
    } finally {
      setDetailActionLoading(false);
    }
  };

  // ──────────────────────────────────────────────────────────
  // SCREEN 1: RESTAURANT CODE & PIN LOGIN
  // ──────────────────────────────────────────────────────────
  if (step === 'LOGIN') {
    return (
      <div className="min-h-screen bg-white text-zinc-900 flex flex-col justify-center items-center p-6 font-sans">
        <div className="w-full max-w-sm flex flex-col items-center">
          {/* Brand mark */}
          <div className="w-14 h-14 rounded-2xl bg-[#E46254]/10 border border-[#E46254]/20 flex items-center justify-center text-[#E46254] mb-5">
            <UtensilsCrossed size={26} strokeWidth={2.2} />
          </div>

          <h1 className="text-[22px] font-black text-zinc-900 tracking-tight text-center">
            Captain App
          </h1>
          <p className="text-[12.5px] text-zinc-400 mt-1 text-center">
            Floor Staff & Waiter Terminal
          </p>

          <form onSubmit={handleLogin} className="w-full mt-7 space-y-4">
            <div>
              <label className="block text-[11px] font-bold text-zinc-500 uppercase tracking-wider mb-1.5">
                5-Character Restaurant ID
              </label>
              <input
                type="text"
                value={restCodeInput}
                onChange={e => setRestCodeInput(e.target.value.toUpperCase())}
                placeholder="e.g. C7YLP"
                maxLength={10}
                required
                className="w-full px-4 py-3 rounded-xl border border-zinc-200 focus:outline-none focus:border-[#E46254] focus:ring-2 focus:ring-[#E46254]/10 text-[16px] font-mono font-bold tracking-widest text-center uppercase transition-all bg-zinc-50/50"
              />
              <p className="text-[11px] text-zinc-400 mt-1 text-center">Found on your Owner Dashboard &rarr; Staffs</p>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-zinc-500 uppercase tracking-wider mb-1.5">
                4-Digit Staff PIN
              </label>
              <input
                type="password"
                maxLength={4}
                value={pinInput}
                onChange={e => setPinInput(e.target.value)}
                placeholder="••••"
                required
                className="w-full px-4 py-3 rounded-xl border border-zinc-200 focus:outline-none focus:border-[#E46254] focus:ring-2 focus:ring-[#E46254]/10 text-[18px] tracking-widest text-center transition-all bg-zinc-50/50 font-mono"
              />
            </div>

            {loginError && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-[12px] flex items-center gap-2">
                <AlertCircle size={14} className="shrink-0" />
                <span>{loginError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={authLoading}
              className="w-full py-3.5 px-4 rounded-xl bg-[#E46254] hover:bg-[#d04e41] active:bg-[#bd3f33] text-white font-bold text-[13.5px] flex items-center justify-center gap-2 transition-all cursor-pointer shadow-xs disabled:opacity-60"
            >
              {authLoading ? <Loader2 size={16} className="animate-spin" /> : <span>Sign In to Terminal</span>}
              {!authLoading && <ArrowRight size={15} />}
            </button>
          </form>
        </div>
      </div>
    );
  }

  // ──────────────────────────────────────────────────────────
  // SCREEN 2: SELECT YOUR NAME (STAFF SELECTION)
  // ──────────────────────────────────────────────────────────
  if (step === 'SELECT_STAFF') {
    return (
      <div className="min-h-screen bg-white text-zinc-900 flex flex-col justify-center items-center p-6 font-sans">
        <div className="w-full max-w-sm flex flex-col">
          <div className="text-center mb-6">
            <span className="text-[11px] font-extrabold text-[#E46254] bg-[#E46254]/8 px-2.5 py-1 rounded-full uppercase tracking-wider">
              {restaurant?.name || 'Restaurant'}
            </span>
            <h2 className="text-[20px] font-bold text-zinc-900 mt-3 tracking-tight">
              Who is on duty?
            </h2>
            <p className="text-[12px] text-zinc-400 mt-0.5">
              Select your name to start taking orders
            </p>
          </div>

          <div className="space-y-2">
            {staffList.map(member => (
              <button
                key={member.id}
                onClick={() => handleSelectStaff(member)}
                className="w-full p-3.5 rounded-2xl border border-zinc-200/90 hover:border-[#E46254]/40 hover:bg-[#E46254]/5 bg-white text-left flex items-center justify-between transition-all cursor-pointer shadow-2xs group"
              >
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-zinc-100 group-hover:bg-[#E46254]/10 text-zinc-600 group-hover:text-[#E46254] flex items-center justify-center font-bold text-[13px] transition-colors">
                    {member.name.slice(0, 1)}
                  </div>
                  <div>
                    <h4 className="text-[14px] font-bold text-zinc-900 group-hover:text-[#E46254] transition-colors">
                      {member.name}
                    </h4>
                    <span className="text-[10.5px] font-semibold text-zinc-400 uppercase tracking-wider">
                      {member.role}
                    </span>
                  </div>
                </div>

                <ArrowRight size={15} className="text-zinc-300 group-hover:text-[#E46254] transition-colors" />
              </button>
            ))}
          </div>

          <button
            onClick={() => setStep('LOGIN')}
            className="mt-6 text-center text-[12px] text-zinc-400 hover:text-zinc-700 transition-colors cursor-pointer"
          >
            ← Switch Restaurant
          </button>
        </div>
      </div>
    );
  }

  // ──────────────────────────────────────────────────────────
  // SCREEN 3: CAPTAIN FLOOR APP (UNIFIED ALERTS, 3 SIMPLE TABS, FULLY RESPONSIVE)
  // ──────────────────────────────────────────────────────────
  
  // Calculate unified attention alerts: Cash Calls + Waiter Service Calls + Food Ready at Pass
  const isCallWaiterOrder = (o: TableOrder) => {
    return o.payment_status === 'CASH_REQUESTED' || 
      o.payment_status === 'UPI_VERIFICATION_PENDING' ||
      o.payment_status === 'WAITER_CALLED' ||
      (o.note && (o.note.toUpperCase().includes('CALL') || o.note.toUpperCase().includes('WAITER') || o.note.toUpperCase().includes('SERVICE')));
  };

  const showTablePin =
    restaurantConfig.qrOrderMode === 'PIN_DIRECT_FIRE' ||
    Boolean(restaurantConfig.geoFenceEnabled && restaurantConfig.geoFenceAction === 'PIN_OR_CONFIRM');
  const hasKds = restaurantConfig.kitchenRoutingMode !== 'KOT_ONLY';
  const assignedTables = tables.filter(t => isTableAssignedToStaff(activeStaff, t.name));

  const isTableOccupiedOrBrowsing = (table: LocationTable) => {
    const hasOrder = activeOrders.some(o => matchesTableOrder(o, table.name, table.id));
    const isBrowsing = !!activeBrowsingTables[table.name] && activeBrowsingTables[table.name].count > 0;
    return hasOrder || isBrowsing;
  };

  const seatedTablesCount = assignedTables.filter(t =>
    activeOrders.some(o => matchesTableOrder(o, t.name, t.id))
  ).length;
  const totalAttentionCount = assignedTables.filter(t => {
    const tableOrds = activeOrders.filter(o => matchesTableOrder(o, t.name, t.id));
    return tableOrds.some(o => isCallWaiterOrder(o) || (hasKds && o.status === 'SERVED') || o.status === 'NEW');
  }).length;
  const vacantTablesCount = assignedTables.filter(t => !isTableOccupiedOrBrowsing(t)).length;

  // Helper: compute rich guest intelligence from past orders
  const getCustomerProfile = (order?: TableOrder | null): CustomerProfile | null => {
    if (!order) return null;
    const name = order.customer_name?.trim() || '';
    const phone = order.customer_phone?.trim() || '';
    
    // Ignore internal placeholder names
    if (!name && !phone) return null;
    const isInternalPlaceholder = name.toLowerCase().startsWith('captain:') || name.toLowerCase().startsWith('table ');
    
    // Find all matching orders in past history
    const matching = pastOrdersHistory.filter(h => {
      if (phone && h.customer_phone && h.customer_phone === phone) return true;
      if (name && !isInternalPlaceholder && h.customer_name && h.customer_name.toLowerCase() === name.toLowerCase()) return true;
      return false;
    });

    const totalVisits = Math.max(1, matching.length);
    const totalSpend = matching.reduce((sum, h) => sum + (Number(h.total) || 0), 0) + (matching.length === 0 ? Number(order.total) || 0 : 0);

    return {
      name: isInternalPlaceholder ? 'Dine-in Guest' : name || 'Dine-in Guest',
      phone: phone || undefined,
      totalVisits,
      totalSpend
    };
  };

  return (
    <div className="min-h-screen bg-[#F8F9FA] text-zinc-900 flex flex-col font-sans select-none pb-24 w-full overflow-x-hidden">
      <div className="w-full max-w-7xl mx-auto px-2.5 sm:px-6 lg:px-8 flex-1 flex flex-col">
        
        {/* ── EXPEDITED URGENT ALERT MODAL ── */}
        {activeIncomingAlert && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
            <div className={`w-full max-w-sm sm:max-w-md rounded-3xl p-5 sm:p-7 shadow-2xl border flex flex-col items-center text-center animate-in zoom-in-95 duration-200 ${
              activeIncomingAlert.type === 'CASH_CALL' || activeIncomingAlert.type === 'WAITER_CALL'
                ? 'bg-amber-500 border-amber-600 text-white'
                : activeIncomingAlert.type === 'UPI_VERIFY'
                ? 'bg-emerald-600 border-emerald-700 text-white'
                : activeIncomingAlert.type === 'FOOD_READY'
                ? 'bg-emerald-600 border-emerald-700 text-white'
                : activeIncomingAlert.type === 'NEW_ORDER'
                ? 'bg-indigo-600 border-indigo-700 text-white'
                : activeIncomingAlert.type === 'ORDER_MODIFIED'
                ? 'bg-rose-600 border-rose-700 text-white'
                : 'bg-zinc-900 border-zinc-800 text-white'
            }`}>
              <div className="w-14 h-14 sm:w-18 sm:h-18 rounded-2xl bg-white/20 backdrop-blur-md flex items-center justify-center mb-3 shadow-inner">
                {activeIncomingAlert.type === 'CASH_CALL' ? (
                  <Banknote size={32} strokeWidth={2.5} className="animate-bounce" />
                ) : activeIncomingAlert.type === 'UPI_VERIFY' ? (
                  <Smartphone size={32} strokeWidth={2.5} className="animate-bounce" />
                ) : activeIncomingAlert.type === 'WAITER_CALL' ? (
                  <BellRing size={32} strokeWidth={2.5} className="animate-bounce" />
                ) : activeIncomingAlert.type === 'FOOD_READY' ? (
                  <HandPlatter size={32} strokeWidth={2.5} className="animate-pulse" />
                ) : activeIncomingAlert.type === 'NEW_ORDER' ? (
                  <UtensilsCrossed size={32} strokeWidth={2.5} className="animate-bounce" />
                ) : activeIncomingAlert.type === 'ORDER_MODIFIED' ? (
                  <AlertOctagon size={32} strokeWidth={2.5} className="animate-pulse" />
                ) : (
                  <Bell size={32} strokeWidth={2.5} />
                )}
              </div>

              <span className="text-[10.5px] font-bold tracking-wider uppercase bg-black/20 px-3 py-0.5 rounded-full mb-1.5">
                Floor Action Required
              </span>

              <h2 className="text-[26px] sm:text-[32px] font-bold tracking-tight leading-none mb-1">
                {activeIncomingAlert.tableName}
              </h2>

              <p className="text-[15px] sm:text-[18px] font-semibold mb-1">
                {activeIncomingAlert.message}
              </p>

              <p className="text-[12.5px] opacity-90 leading-relaxed mb-5 font-normal max-w-xs">
                {activeIncomingAlert.subtext}
              </p>

              <div className="w-full flex flex-col gap-2">
                <button
                  onClick={() => {
                    const targetTbl = tables.find(t => t.name.toLowerCase() === activeIncomingAlert.tableName.toLowerCase());
                    if (targetTbl) setDetailTable(targetTbl);
                    setActiveIncomingAlert(null);
                  }}
                  className="w-full py-3 rounded-xl bg-white text-zinc-900 font-bold text-[14px] shadow-sm cursor-pointer hover:bg-zinc-100 active:scale-95 transition-all"
                >
                  Open Table Details
                </button>
                <button
                  onClick={() => setActiveIncomingAlert(null)}
                  className="w-full py-2 rounded-xl bg-black/20 hover:bg-black/30 text-white font-medium text-[12px] cursor-pointer active:scale-95 transition-colors"
                >
                  Acknowledge & Dismiss
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ── UNIFIED RESPONSIVE TOP BAR (Zero horizontal overflow, perfectly flush) ── */}
        <header className="py-2.5 sm:py-3.5 bg-white/95 backdrop-blur-md border-b border-zinc-200/80 sticky top-0 z-30 flex items-center justify-between shadow-2xs">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 pr-1">
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl bg-[#E46254]/10 text-[#E46254] border border-[#E46254]/20 flex items-center justify-center font-bold text-[13px] sm:text-[15px] shrink-0">
              {activeStaff?.name.slice(0, 1) || 'C'}
            </div>
            <div className="min-w-0">
              <h1 className="text-[13.5px] sm:text-[16px] font-bold text-zinc-900 tracking-tight leading-tight truncate">
                {activeStaff?.name}
              </h1>
              <p className="text-[10.5px] sm:text-[11.5px] text-zinc-400 truncate font-medium flex items-center gap-1">
                <span>{restaurant?.name}</span>
                <span className="text-zinc-300">·</span>
                <span className="text-[#E46254] font-semibold">{activeStaff?.role}</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <span
              className={`px-2 py-1 rounded-lg text-[10.5px] font-bold border hidden sm:inline-flex items-center gap-1.5 ${
                isOnline
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-amber-50 text-amber-800 border-amber-200 animate-pulse'
              }`}
              title={isOnline ? 'Connected to cloud & kitchen realtime' : 'Offline — queueing KOTs locally & syncing via LAN'}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${isOnline ? 'bg-emerald-500' : 'bg-amber-500'}`} />
              <span>{isOnline ? 'Live' : 'Offline'}</span>
            </span>

            {/* Quick Switch Restaurant / Staff button */}
            <button
              onClick={() => {
                localStorage.removeItem('tabletapy_captain_staff');
                setStep('SELECT_STAFF');
              }}
              title="Change Staff or Switch Restaurant"
              className="text-[11px] font-semibold text-zinc-500 hover:text-zinc-900 px-2 py-1 rounded-lg hover:bg-zinc-100 transition-colors cursor-pointer border border-zinc-200/60 hidden xs:inline-flex"
            >
              Staff
            </button>
            {/* Unified Urgent Floor Badge: Lights up if any guest wants cash or food is at pass */}
            {totalAttentionCount > 0 && (
              <button
                onClick={() => setFloorFilter('ATTENTION')}
                className="px-2.5 py-1.5 sm:px-3 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-[11px] sm:text-[12px] font-bold flex items-center gap-1 animate-pulse shadow-2xs cursor-pointer transition-all active:scale-95"
              >
                <Bell size={13} strokeWidth={2.2} />
                <span>{totalAttentionCount} Action</span>
              </button>
            )}

            <button
              onClick={() => setSoundEnabled(v => !v)}
              title={soundEnabled ? "Mute Bell Alerts" : "Enable Bell Alerts"}
              className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100 flex items-center justify-center transition-colors cursor-pointer active:scale-95 border border-zinc-200/60"
            >
              {soundEnabled ? <Volume2 size={15} /> : <VolumeX size={15} className="text-zinc-400" />}
            </button>
            <button
              onClick={handleLogout}
              title="Log out"
              className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100 flex items-center justify-center transition-colors cursor-pointer active:scale-95 border border-zinc-200/60"
            >
              <LogOut size={15} />
            </button>
          </div>
        </header>

        {/* ── EXPEDITER / BELL PING BANNER ── */}
        {bellNotice && (
          <div className="mt-2.5 p-3 rounded-xl bg-zinc-900 text-white text-[12px] font-medium flex items-center justify-between shadow-md animate-in slide-in-from-top-2 z-20 border border-zinc-800">
            <div className="flex items-center gap-2 min-w-0 pr-2">
              <span className="w-2 h-2 rounded-full bg-[#E46254] animate-ping shrink-0" />
              <span className="truncate">{bellNotice}</span>
            </div>
            <button
              onClick={() => setBellNotice(null)}
              className="text-[10.5px] bg-white/20 hover:bg-white/30 text-white px-2 py-0.5 rounded-lg transition-colors cursor-pointer shrink-0 font-semibold"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* ── 3 CLEAN SEGMENTED CONTROLLER TABS ── */}
        <main className="py-5 sm:py-7 flex-1 flex flex-col">
          <div className="mb-5 sm:mb-7 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            {/* The 3 Segmented Tabs */}
            <div className="flex items-center p-1 bg-zinc-100/90 rounded-2xl max-w-sm w-full border border-zinc-200/50">
              <button
                onClick={() => setFloorFilter('ALL')}
                className={`flex-1 py-2 rounded-xl text-[13px] font-semibold transition-all cursor-pointer flex items-center justify-center gap-2 ${
                  floorFilter === 'ALL'
                    ? 'bg-white text-zinc-900 shadow-xs'
                    : 'text-zinc-500 hover:text-zinc-800'
                }`}
              >
                <span>All</span>
                <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium tabular-nums ${
                  floorFilter === 'ALL' ? 'bg-zinc-100 text-zinc-800' : 'bg-zinc-200/50 text-zinc-400'
                }`}>
                  {assignedTables.length}
                </span>
              </button>

              <button
                onClick={() => setFloorFilter('ATTENTION')}
                className={`flex-1 py-2 rounded-xl text-[13px] font-semibold transition-all cursor-pointer flex items-center justify-center gap-2 ${
                  floorFilter === 'ATTENTION'
                    ? 'bg-white text-amber-600 shadow-xs'
                    : totalAttentionCount > 0
                    ? 'text-amber-700 bg-amber-50 font-bold'
                    : 'text-zinc-500 hover:text-zinc-800'
                }`}
              >
                <span>Attention</span>
                <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold tabular-nums ${
                  floorFilter === 'ATTENTION'
                    ? 'bg-amber-100 text-amber-800'
                    : totalAttentionCount > 0
                    ? 'bg-amber-500 text-white'
                    : 'bg-zinc-200/50 text-zinc-400'
                }`}>
                  {totalAttentionCount}
                </span>
              </button>

              <button
                onClick={() => setFloorFilter('VACANT')}
                className={`flex-1 py-2 rounded-xl text-[13px] font-semibold transition-all cursor-pointer flex items-center justify-center gap-2 ${
                  floorFilter === 'VACANT'
                    ? 'bg-white text-zinc-900 shadow-xs'
                    : 'text-zinc-500 hover:text-zinc-800'
                }`}
              >
                <span>Vacant</span>
                <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium tabular-nums ${
                  floorFilter === 'VACANT' ? 'bg-zinc-100 text-zinc-800' : 'bg-zinc-200/50 text-zinc-400'
                }`}>
                  {vacantTablesCount}
                </span>
              </button>
            </div>

            {/* Quick Floor Status Summary Text + Quick Table Finder */}
            <div className="flex items-center justify-between sm:justify-end gap-3 flex-wrap">
              {assignedTables.length > 6 && (
                <div className="relative w-36 sm:w-44">
                  <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-400" />
                  <input
                    type="text"
                    value={floorSearch}
                    onChange={(e) => setFloorSearch(e.target.value)}
                    placeholder="Find table..."
                    className="w-full pl-8 pr-6 py-1.5 rounded-xl bg-white border border-zinc-200 text-[12px] font-medium focus:outline-none focus:border-[#E46254]"
                  />
                  {floorSearch && (
                    <button
                      type="button"
                      onClick={() => setFloorSearch('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700 cursor-pointer"
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
              )}

              <div className="text-[12.5px] font-medium text-zinc-500 flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                <span>{seatedTablesCount} Seated</span>
                <span className="text-zinc-300">·</span>
                <span className="text-zinc-400">{vacantTablesCount} Available</span>
              </div>
            </div>
          </div>

          {/* ── RESPONSIVE ADAPTIVE GRID OR EMPTY STATE ── */}
          {tables.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center py-16 text-center px-4">
              <div className="w-12 h-12 rounded-2xl bg-zinc-100 flex items-center justify-center text-zinc-400 mb-3 border border-zinc-200/60">
                <UtensilsCrossed size={22} strokeWidth={1.75} />
              </div>
              <h3 className="text-[16px] font-bold text-zinc-800 tracking-tight">No Tables Configured</h3>
              <p className="text-[12.5px] text-zinc-400 mt-1 max-w-xs">
                Go to your Owner Dashboard &rarr; <strong>Tables</strong> to create and manage dining tables for {restaurant?.name}.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-2.5 sm:gap-4 flex-1 content-start">
              {assignedTables
                .filter(table => {
                  if (floorSearch.trim() && !table.name.toLowerCase().includes(floorSearch.trim().toLowerCase())) {
                    return false;
                  }
                  const tableOrders = activeOrders.filter(o => matchesTableOrder(o, table.name, table.id));
                  const hasTableOrders = tableOrders.length > 0;
                  if (floorFilter === 'ALL') return true;
                  if (floorFilter === 'ATTENTION') return tableOrders.some(o => isCallWaiterOrder(o) || (hasKds && o.status === 'SERVED') || o.status === 'NEW');
                  if (floorFilter === 'VACANT') return !hasTableOrders;
                  return true;
                })
                .sort((a, b) => {
                  const rank = (tbl: typeof a) => {
                    const ords = activeOrders.filter(o => matchesTableOrder(o, tbl.name, tbl.id));
                    if (ords.some(o => o.status === 'NEW')) return 4;
                    if (ords.some(o => isCallWaiterOrder(o) || o.payment_status === 'CASH_REQUESTED')) return 3;
                    if (ords.some(o => o.status === 'SERVED')) return 2;
                    if (ords.length > 0) return 1;
                    return 0;
                  };
                  return rank(b) - rank(a);
                })
                .map(table => {
                  const tableOrders = activeOrders.filter(o => matchesTableOrder(o, table.name, table.id));
                  const tableOrder = tableOrders[0];
                  const isOccupied = tableOrders.length > 0;
                  const isCashCall = tableOrders.some(o => o.payment_status === 'CASH_REQUESTED');
                  const isFoodReady = hasKds && tableOrders.some(o => o.status === 'SERVED');
                  const pendingNewOrder = tableOrders.find(o => o.status === 'NEW');
                  const hasNewRequest = Boolean(pendingNewOrder);
                  const servedCount = tableOrders.filter(o => o.status === 'COMPLETED').length;
                  const cookingCount = tableOrders.filter(o => o.status === 'PREPARING').length;
                  const isMultiRoundMixed = hasKds && isOccupied && servedCount > 0 && cookingCount > 0 && !isFoodReady && !isCashCall && !hasNewRequest;
                  const isCooking = hasKds && !isFoodReady && !isMultiRoundMixed && !hasNewRequest && cookingCount > 0;
                  const isAllFoodServed = hasKds && isOccupied && !isFoodReady && !hasNewRequest && cookingCount === 0 && tableOrders.every(o => o.status === 'COMPLETED');
                  const elapsedMins = tableOrder ? Math.max(0, Math.floor((Date.now() - new Date(tableOrder.created_at).getTime()) / 60000)) : 0;
                  const itemCount = tableOrders.reduce((sum, ord) => sum + (ord.items_json?.reduce((s, i) => s + (i.quantity || 1), 0) || 0), 0);
                  const browsingInfo = activeBrowsingTables[table.name];
                  const isBrowsing = !!browsingInfo && browsingInfo.count > 0;
                  const browsingCount = browsingInfo?.count || 0;
                  const normTbl = normalizeTableIdentifier(table.name);
                  const tablePastOrders = pastOrdersHistory.filter(o => normalizeTableIdentifier(o.table_no) === normTbl && o.payment_status === 'PAID');
                  const { pin: tablePin } = resolveTablePinAndSeed(table.name, tableOrders, tablePastOrders);

                  return (
                    <div
                      key={table.id}
                      onClick={() => {
                        if (isOccupied || isBrowsing) {
                          setDetailTable(table);
                        }
                      }}
                      className={`p-3 sm:p-4 rounded-2xl border transition-all flex flex-col justify-between min-h-[155px] sm:min-h-[170px] relative bg-white shadow-2xs ${
                        isOccupied || isBrowsing ? 'cursor-pointer active:scale-[0.99] hover:shadow-md' : 'cursor-default'
                      } ${
                        isCashCall
                          ? 'border-amber-300 ring-2 ring-amber-400/20 bg-amber-50/40'
                          : isFoodReady
                          ? 'border-emerald-300 ring-2 ring-emerald-400/20 bg-emerald-50/40'
                          : hasNewRequest
                          ? 'border-[#E46254]/80 ring-1 ring-[#E46254]/20'
                          : isMultiRoundMixed
                          ? 'border-amber-200/90 bg-amber-50/15'
                          : isCooking
                          ? 'border-[#E46254]/30'
                          : isOccupied
                          ? 'border-zinc-200/90'
                          : 'border-zinc-200/60 bg-white/70'
                      }`}
                    >
                      <div>
                        {/* Top Header in Card: Table name + Status indicator */}
                        <div className="flex flex-wrap items-start justify-between gap-1.5">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <h3
                                title={table.name}
                                className="text-[16px] font-bold text-zinc-900 tracking-tight leading-snug break-words"
                              >
                                {table.name}
                              </h3>
                              {showTablePin && (
                                <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded-md bg-zinc-100 text-zinc-700 border border-zinc-200 flex items-center gap-1 shadow-2xs" title="Table Session PIN">
                                  <KeyRound size={9} className="text-[#E46254]" />
                                  <span>{tablePin}</span>
                                </span>
                              )}
                            </div>
                            {table.capacity && (
                              <span className="text-[11px] text-zinc-400 font-medium block mt-0.5">
                                {table.capacity} Seats
                              </span>
                            )}
                          </div>

                          {/* Status Label */}
                          <span className={`text-[10px] font-semibold px-2.5 py-0.5 rounded-full uppercase tracking-wider shrink-0 flex items-center gap-1 ${
                            isCashCall
                              ? 'bg-amber-100 text-amber-800'
                              : isFoodReady
                              ? 'bg-emerald-100 text-emerald-800'
                              : hasNewRequest
                              ? 'bg-[#E46254]/10 text-[#E46254] border border-[#E46254]/25 font-bold'
                              : isMultiRoundMixed
                              ? 'bg-amber-50 text-amber-900 border border-amber-300'
                              : isCooking
                              ? 'bg-rose-50 text-[#E46254]'
                              : isAllFoodServed
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/60'
                              : isOccupied
                              ? 'bg-zinc-100 text-zinc-700'
                              : isBrowsing
                              ? 'bg-sky-100 text-sky-800 border border-sky-300 ring-2 ring-sky-400/20'
                              : 'bg-zinc-100 text-zinc-400'
                          }`}>
                            {hasNewRequest && <span className="w-1.5 h-1.5 rounded-full bg-[#E46254] animate-pulse" />}
                            {isBrowsing && !isOccupied && !hasNewRequest && <span className="w-1.5 h-1.5 rounded-full bg-sky-500 animate-ping" />}
                            <span>
                              {isCashCall 
                                ? 'Cash Call' 
                                : isFoodReady 
                                ? 'Ready' 
                                : hasNewRequest
                                ? 'Verify'
                                : isMultiRoundMixed 
                                ? `R${servedCount} Served · R${tableOrders.length} Cooking` 
                                : isCooking 
                                ? 'Cooking' 
                                : isAllFoodServed 
                                ? 'Dining' 
                                : isOccupied 
                                ? (!hasKds && cookingCount > 0 ? 'KOT Sent' : 'Seated')
                                : isBrowsing 
                                ? 'Menu Open' 
                                : 'Available'}
                            </span>
                          </span>
                        </div>

                        {/* Middle Body: Seated Dining Details vs Live Browsing vs Clean Empty State */}
                        {isOccupied ? (() => {
                          const tableOrders = activeOrders.filter(o => matchesTableOrder(o, table.name, table.id));
                          const roundsCount = tableOrders.length;
                          const guestProfile = getCustomerProfile(tableOrder);
                          const guestDisplayName = guestProfile?.name !== 'Dine-in Guest' 
                            ? guestProfile?.name 
                            : tableOrder.customer_name && !tableOrder.customer_name.startsWith('Captain:')
                            ? tableOrder.customer_name
                            : null;
                          const isWaiterCalled = tableOrders.some(o => isCallWaiterOrder(o));
                          const pendingGeoBadge = pendingNewOrder
                            ? formatGeoBadgeForStaff(pendingNewOrder.note, restaurantConfig.geoFenceRadiusMeters)
                            : null;

                          return (
                            <div className="mt-2.5 space-y-1.5">
                              {/* Geolocation / Pending Table Verification Pill */}
                              {pendingGeoBadge && (
                                <div
                                  title={pendingGeoBadge.detailText}
                                  className={`px-2 py-0.5 rounded-lg text-[10px] font-bold flex items-center gap-1 border ${
                                    pendingGeoBadge.tone === 'rose'
                                      ? 'bg-rose-50 text-rose-700 border-rose-200'
                                      : pendingGeoBadge.tone === 'amber'
                                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                                      : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  }`}
                                >
                                  <MapPin size={10} className="shrink-0" />
                                  <span className="truncate">{pendingGeoBadge.shortLabel}</span>
                                </div>
                              )}

                              {/* Urgent Waiter Call Alert Badge */}
                              {isWaiterCalled && (
                                <div className="px-2 py-0.5 rounded-lg bg-amber-500 text-white text-[10px] font-black flex items-center justify-between animate-pulse">
                                  <span className="flex items-center gap-1">
                                    <BellRing size={10} className="stroke-[2.5]" />
                                    <span>Guest Calling Staff</span>
                                  </span>
                                  <span className="text-[9px] uppercase tracking-wider bg-black/20 px-1 rounded">Alert</span>
                                </div>
                              )}

                              {/* Guest Name */}
                              {guestDisplayName ? (
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span className="text-[12px] font-bold text-zinc-800 truncate">
                                    {guestDisplayName}
                                  </span>
                                </div>
                              ) : null}

                              {/* Rounds Indicator */}
                              <div className="flex items-center gap-1.5 flex-wrap text-[10.5px]">
                                {roundsCount > 1 ? (
                                  <span className="px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-700 font-bold tabular-nums">
                                    Round {roundsCount}
                                  </span>
                                ) : (
                                  <span className="px-1.5 py-0.5 rounded bg-zinc-100/70 text-zinc-500 font-medium tabular-nums">
                                    Round 1
                                  </span>
                                )}
                              </div>

                              <div className="flex items-center justify-between text-zinc-400 text-[11px] font-medium pt-0.5">
                                <span className="flex items-center gap-1 text-zinc-500">
                                  <Clock size={11} className="text-zinc-400" /> {elapsedMins}m
                                </span>
                                <span>{itemCount} dishes</span>
                              </div>
                              <div className="text-[16px] font-bold text-zinc-900 tabular-nums">
                                ₹{computeTablePayableSummary(tableOrders, restaurantConfig.taxSettings, undefined, { promotionsConfig, menuItems, isDineIn: true }).grandTotal.toFixed(0)}
                              </div>
                            </div>
                          );
                        })() : isBrowsing ? (
                          <div className="mt-3 flex flex-col items-center justify-center py-2 px-2 text-center bg-sky-50/60 rounded-xl border border-sky-200/60">
                            <span className="w-8 h-8 rounded-full bg-white text-sky-600 flex items-center justify-center mb-1 shadow-2xs">
                              <Smartphone size={15} className="animate-pulse text-sky-600" />
                            </span>
                            <span className="text-[12px] font-bold text-sky-950 flex items-center gap-1">
                              <span>Viewing Menu</span>
                              <span className="text-[10px] bg-sky-200 text-sky-800 px-1 rounded-full font-extrabold">{browsingCount}</span>
                            </span>
                            <span className="text-[10.5px] text-sky-600/80 mt-0.5 font-medium">Guest scanned QR · Active</span>
                          </div>
                        ) : (
                          <div className="mt-4 flex flex-col items-center justify-center py-2 text-zinc-400">
                            <span className="w-8 h-8 rounded-full bg-zinc-50 flex items-center justify-center text-zinc-400 mb-1 border border-zinc-100">
                              <UtensilsCrossed size={14} strokeWidth={1.75} />
                            </span>
                            <span className="text-[11.5px] font-medium text-zinc-500">Available</span>
                          </div>
                        )}
                      </div>

                      {/* Bottom Action: 1-tap Confirm/Decline for pending QR orders, otherwise standard seat/add */}
                      <div className="pt-2 sm:pt-2.5 border-t border-zinc-100 flex items-center gap-1.5" onClick={e => e.stopPropagation()}>
                        {pendingNewOrder ? (
                          <>
                            <button
                              type="button"
                              disabled={detailActionLoading}
                              onClick={() => handleAcceptAndFireKot(pendingNewOrder)}
                              className="flex-1 min-w-0 py-2 px-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white font-semibold text-[11.5px] transition-all flex items-center justify-center gap-1 cursor-pointer active:scale-95"
                            >
                              <Check size={12} strokeWidth={2.5} className="shrink-0" />
                              <span>Confirm</span>
                            </button>
                            <button
                              type="button"
                              disabled={detailActionLoading}
                              onClick={() => {
                                setRejectRoundReason('Wrong table / unverified');
                                setRejectRoundModal(pendingNewOrder);
                              }}
                              title="Decline order"
                              className="w-8 h-8 rounded-xl bg-zinc-50 hover:bg-rose-50 text-zinc-400 hover:text-rose-600 transition-colors cursor-pointer active:scale-95 shrink-0 flex items-center justify-center border border-zinc-200/80 hover:border-rose-200"
                            >
                              <X size={13} strokeWidth={2.25} />
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              onClick={() => handleOpenOrderModal(table.name)}
                              className={`flex-1 min-w-0 py-2 px-2 sm:px-3 rounded-xl font-semibold text-[11.5px] sm:text-[12px] transition-all flex items-center justify-center gap-1 cursor-pointer active:scale-95 truncate ${
                                isOccupied
                                  ? 'bg-zinc-50 hover:bg-zinc-100 text-zinc-700 border border-zinc-200/80'
                                  : 'bg-[#E46254] text-white hover:bg-[#d04e41] shadow-2xs'
                              }`}
                            >
                              <Plus size={12} strokeWidth={2.2} className="shrink-0" />
                              <span className="truncate">{isOccupied ? 'Add' : 'Seat & Order'}</span>
                            </button>

                            {(isOccupied || isBrowsing) && (
                              <button
                                onClick={() => setDetailTable(table)}
                                title="View Details"
                                className="w-8 h-8 rounded-xl bg-zinc-50 text-zinc-500 hover:text-zinc-800 hover:bg-zinc-100 transition-colors cursor-pointer active:scale-95 shrink-0 flex items-center justify-center border border-zinc-200/80"
                              >
                                <ChevronRight size={13} strokeWidth={2} />
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
            </div>
          )}
        </main>
      </div>

      {/* ── MOBILE BOTTOM SHEET: INTERACTIVE TABLE DETAILS ── */}
      {detailTable && (() => {
        const tableOrders = activeOrders
          .filter(o => matchesTableOrder(o, detailTable.name, detailTable.id))
          .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
        
        // Find ready order first (to mark served), or latest active order
        const readyOrder = tableOrders.find(o => o.status === 'SERVED');
        const order = readyOrder || tableOrders[0];
        const isOccupied = tableOrders.length > 0;
        const isCashCall = tableOrders.some(o => o.payment_status === 'CASH_REQUESTED');
        const isFoodReady = hasKds && tableOrders.some(o => o.status === 'SERVED');
        const servedCount = tableOrders.filter(o => o.status === 'COMPLETED').length;
        const cookingCount = tableOrders.filter(o => o.status === 'PREPARING' || o.status === 'NEW').length;
        const isMultiRoundMixed = hasKds && isOccupied && servedCount > 0 && cookingCount > 0 && !isFoodReady && !isCashCall;
        const isCooking = hasKds && !isFoodReady && !isMultiRoundMixed && cookingCount > 0;
        const isAllFoodServed = hasKds && isOccupied && !isFoodReady && cookingCount === 0 && tableOrders.every(o => o.status === 'COMPLETED');
        const elapsedMins = order ? Math.max(0, Math.floor((Date.now() - new Date(order.created_at).getTime()) / 60000)) : 0;
        const isBillRequested = tableOrders.some(o => o.payment_status === 'CASH_REQUESTED');
        const detailGuestDisplayName =
          order?.customer_name && !/^(captain:|table\s+)/i.test(order.customer_name.trim())
            ? order.customer_name
            : 'Dine-in Guest';

        return (
          <div 
            onClick={() => setDetailTable(null)}
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200"
          >
            <div 
              onClick={e => e.stopPropagation()}
              className="w-full max-w-lg bg-white rounded-t-3xl sm:rounded-3xl max-h-[90vh] sm:max-h-[85vh] flex flex-col shadow-2xl animate-in slide-in-from-bottom sm:zoom-in-95 duration-250 overflow-hidden pb-safe"
            >
              {/* Drag Handle Bar for Mobile */}
              <div className="w-full flex justify-center pt-3 pb-1 sm:hidden">
                <div className="w-10 h-1.5 rounded-full bg-zinc-300" />
              </div>

              {/* Sheet Header */}
              <div className="px-5 py-3 border-b border-zinc-100 flex items-start justify-between">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-[20px] font-black text-zinc-900 tracking-tight">
                      {detailTable.name}
                    </h2>
                    {showTablePin && (() => {
                      const normDetail = normalizeTableIdentifier(detailTable.name);
                      const detailPast = pastOrdersHistory.filter(o => normalizeTableIdentifier(o.table_no) === normDetail && o.payment_status === 'PAID');
                      const detailActive = activeOrders.filter(o => normalizeTableIdentifier(o.table_no) === normDetail);
                      const { pin: detailPin } = resolveTablePinAndSeed(detailTable.name, detailActive, detailPast);
                      return (
                        <span className="px-2 py-0.5 rounded-lg bg-zinc-900 text-white font-mono text-[11px] font-bold flex items-center gap-1 shadow-xs" title="Give this PIN to seated guests (shared with POS)">
                          <KeyRound size={11} className="text-amber-400" />
                          <span>PIN: {detailPin}</span>
                        </span>
                      );
                    })()}
                    {(() => {
                      const browsingInfo = activeBrowsingTables[detailTable.name];
                      const isBrowsing = !!browsingInfo && browsingInfo.count > 0;
                      return (
                        <span className={`text-[10px] font-black px-2 py-0.5 rounded-full flex items-center gap-1 ${
                          isCashCall
                            ? 'bg-amber-500 text-white'
                            : isFoodReady 
                            ? 'bg-emerald-600 text-white' 
                            : isMultiRoundMixed
                            ? 'bg-amber-100 text-amber-900 border border-amber-300'
                            : isCooking 
                            ? 'bg-[#E46254]/10 text-[#E46254]' 
                            : isAllFoodServed
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200/70'
                            : isOccupied 
                            ? 'bg-amber-100 text-amber-800' 
                            : isBrowsing 
                            ? 'bg-sky-100 text-sky-800 border border-sky-300' 
                            : 'bg-zinc-100 text-zinc-500'
                        }`}>
                          {isBrowsing && !isOccupied && <span className="w-1.5 h-1.5 rounded-full bg-sky-500 animate-ping" />}
                          {isCashCall 
                            ? 'Cash Requested' 
                            : isFoodReady 
                            ? 'Ready at Pass' 
                            : isMultiRoundMixed 
                            ? `Round ${servedCount} Served · Round ${tableOrders.length} Cooking` 
                            : isCooking 
                            ? 'Cooking in Kitchen' 
                            : isAllFoodServed 
                            ? 'Dining' 
                            : isOccupied 
                            ? (!hasKds ? 'Active · KOT Sent' : 'Occupied')
                            : isBrowsing 
                            ? 'Viewing Menu' 
                            : 'Available'}
                        </span>
                      );
                    })()}
                  </div>
                  {isOccupied && order ? (
                    <p className="text-[11.5px] text-zinc-400 mt-0.5 flex items-center gap-1 font-medium">
                      <Clock size={11} /> Seated {elapsedMins} mins ago · #{order.id.slice(0, 4).toUpperCase()}
                    </p>
                  ) : activeBrowsingTables[detailTable.name]?.count > 0 ? (
                    <p className="text-[11.5px] text-sky-600 mt-0.5 flex items-center gap-1 font-medium">
                      <Smartphone size={12} className="animate-pulse" /> {activeBrowsingTables[detailTable.name].count} device(s) connected · Browsing menu
                    </p>
                  ) : null}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {isOccupied && (
                    <button
                      type="button"
                      onClick={() => setMoveTableModal({ fromTable: detailTable, orders: tableOrders })}
                      title="Move / Transfer Table"
                      className="px-2.5 py-1.5 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-zinc-700 text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors"
                    >
                      <ArrowLeftRight size={12} />
                      <span>Move</span>
                    </button>
                  )}
                  <button
                    onClick={() => setDetailTable(null)}
                    className="w-8 h-8 rounded-full bg-zinc-100 text-zinc-400 hover:text-zinc-700 flex items-center justify-center transition-colors cursor-pointer active:scale-95"
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>

              {/* Sheet Body */}
              <div className="flex-1 overflow-y-auto p-4 space-y-3.5 slim-scrollbar">
                {isOccupied ? (
                  <>
                    {/* 1. Urgency & Service Call Banner */}
                    {(() => {
                      const tableOrders = activeOrders.filter(o => matchesTableOrder(o, detailTable.name, detailTable.id));
                      const callingOrders = tableOrders.filter(o => isCallWaiterOrder(o));
                      const isCalling = callingOrders.length > 0;

                      if (!isCalling) return null;

                      return (
                        <div className="p-3.5 rounded-2xl bg-amber-500 text-white flex items-center justify-between shadow-md animate-pulse">
                          <div className="flex items-center gap-2.5 min-w-0 pr-2">
                            <div className="w-8 h-8 rounded-xl bg-white/20 flex items-center justify-center shrink-0">
                              <BellRing size={17} className="stroke-[2.5]" />
                            </div>
                            <div className="min-w-0">
                              <h4 className="text-[13px] font-bold leading-tight">
                                Guest Called for Waiter / Assistance!
                              </h4>
                              <p className="text-[11px] opacity-90 truncate mt-0.5">
                                {callingOrders.some(o => o.payment_status === 'CASH_REQUESTED') 
                                  ? 'Guest requested cash settlement at table'
                                  : 'Guest pressed Call Staff button on mobile'}
                              </p>
                            </div>
                          </div>
                          <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-black/20 shrink-0">
                            Action Needed
                          </span>
                        </div>
                      );
                    })()}

                    {/* 2. Simplified Clean Table Header */}
                    <div className="p-3.5 rounded-2xl bg-zinc-50 border border-zinc-200/80 flex items-center justify-between">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-9 h-9 rounded-xl bg-white border border-zinc-200 flex items-center justify-center text-zinc-700 shrink-0 font-bold text-[14px] shadow-2xs">
                          {detailGuestDisplayName !== 'Dine-in Guest' ? detailGuestDisplayName.slice(0, 1).toUpperCase() : <User size={16} />}
                        </div>
                        <div className="min-w-0">
                          <h3 className="text-[14px] font-bold text-zinc-900 truncate">
                            {detailGuestDisplayName}
                          </h3>
                          <p className="text-[11px] text-zinc-400 mt-0.5 font-medium flex items-center gap-1.5">
                            {order.customer_phone ? (
                              <span><Phone size={10} className="inline mr-1 text-zinc-400" />{order.customer_phone}</span>
                            ) : (
                              <span>{detailTable.name} · Seated</span>
                            )}
                          </p>
                        </div>
                      </div>

                      {/* Total Running Bill */}
                      {(() => {
                        const tableOrders = activeOrders.filter(o => matchesTableOrder(o, detailTable.name, detailTable.id));
                        const grandTotal = computeTablePayableSummary(tableOrders, restaurantConfig.taxSettings, undefined, {
                          promotionsConfig,
                          menuItems,
                          isDineIn: true,
                        }).grandTotal;
                        return (
                          <div className="text-right shrink-0">
                            <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider block">
                              Bill
                            </span>
                            <span className="text-[16px] font-black text-zinc-900 tabular-nums">
                              ₹{grandTotal.toFixed(0)}
                            </span>
                          </div>
                        );
                      })()}
                    </div>

                    {/* 3. Dish Status Board (KDS-aware: avoids fake "Cooking in Kitchen" when KOT_ONLY / No KDS) */}
                    {(() => {
                      const tableOrders = activeOrders
                        .filter(o => matchesTableOrder(o, detailTable.name, detailTable.id))
                        .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());

                      // Extract dishes into Served to Table vs Ready at Pass vs Still Cooking
                      const servedDishes: Array<{ name: string; qty: number; roundIdx: number; price: number; orderId: string }> = [];
                      const readyDishes: Array<{ name: string; qty: number; roundIdx: number; price: number; orderId: string }> = [];
                      const cookingDishes: Array<{ name: string; qty: number; roundIdx: number; price: number; orderId: string }> = [];

                      tableOrders.forEach((rnd, rIdx) => {
                        const isRndCompleted = rnd.status === 'COMPLETED';
                        const isRndReadyAtPass = rnd.status === 'SERVED';

                        (rnd.items_json || []).forEach(it => {
                          const itemObj = {
                            name: it.item?.name || 'Dish Item',
                            qty: it.quantity || 1,
                            roundIdx: rIdx + 1,
                            price: it.price || 0,
                            orderId: rnd.id
                          };

                          if (isRndCompleted || (it as any).isDelivered === true) {
                            servedDishes.push(itemObj);
                          } else if (hasKds && (isRndReadyAtPass || (it as any).isReady === true)) {
                            readyDishes.push(itemObj);
                          } else {
                            cookingDishes.push(itemObj);
                          }
                        });
                      });

                      const allOrderedDishes = [...readyDishes, ...cookingDishes, ...servedDishes];
                      const totalItemsCount = allOrderedDishes.reduce((s, d) => s + d.qty, 0);

                      return (
                        <div className="space-y-3 pt-1">
                          {/* Dish summary headline */}
                          <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                            <span>{hasKds ? 'Live Kitchen & Pass Status' : 'Table Order Summary'}</span>
                            <span>{totalItemsCount} Total Items ({tableOrders.length} {tableOrders.length === 1 ? 'Round' : 'Rounds'})</span>
                          </div>

                          {!hasKds ? (
                            allOrderedDishes.length > 0 && (
                              <div className="p-3 rounded-2xl bg-zinc-50 border border-zinc-200/80 space-y-2">
                                <div className="flex items-center justify-between pb-1.5 border-b border-zinc-200/60">
                                  <div className="flex items-center gap-1.5">
                                    <CheckCircle2 size={13} className="text-emerald-600" />
                                    <h4 className="text-[12px] font-bold text-zinc-800 uppercase tracking-wide">
                                      Ordered Dishes ({totalItemsCount})
                                    </h4>
                                  </div>
                                  <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-zinc-200 text-zinc-700">
                                    KOT Sent
                                  </span>
                                </div>
                                <div className="space-y-1.5">
                                  {allOrderedDishes.map((dish, i) => (
                                    <div key={i} className="flex items-center justify-between text-[12.5px] bg-white p-2 rounded-xl border border-zinc-100">
                                      <div className="flex items-center gap-2 min-w-0 pr-2">
                                        <span className="w-5 h-5 rounded-md bg-zinc-100 text-zinc-800 flex items-center justify-center text-[11px] font-bold shrink-0">
                                          {dish.qty}×
                                        </span>
                                        <span className="font-semibold text-zinc-800 truncate">
                                          {dish.name}
                                        </span>
                                      </div>
                                      <span className="text-[10.5px] font-semibold text-zinc-500 bg-zinc-100 px-1.5 py-0.5 rounded shrink-0">
                                        Round {dish.roundIdx}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )
                          ) : (
                            <>
                              {/* 🟢 Ready at Kitchen Pass */}
                              {readyDishes.length > 0 && (
                                <div className="p-3 rounded-2xl bg-emerald-50/80 border border-emerald-200/90 space-y-2">
                                  <div className="flex items-center justify-between pb-1.5 border-b border-emerald-200/60">
                                    <div className="flex items-center gap-1.5">
                                      <span className="w-2 h-2 rounded-full bg-emerald-600 animate-pulse" />
                                      <h4 className="text-[12px] font-black text-emerald-950 uppercase tracking-wide">
                                        Ready at Pass · Pick Up Now ({readyDishes.reduce((s, d) => s + d.qty, 0)})
                                      </h4>
                                    </div>
                                    <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-emerald-200 text-emerald-900">
                                      Plated
                                    </span>
                                  </div>

                                  <div className="space-y-1.5">
                                    {readyDishes.map((dish, i) => (
                                      <div key={i} className="flex items-center justify-between text-[12.5px] bg-white/80 p-2 rounded-xl border border-emerald-100">
                                        <div className="flex items-center gap-2 min-w-0 pr-2">
                                          <span className="w-5 h-5 rounded-md bg-emerald-600 text-white flex items-center justify-center text-[11px] font-extrabold shrink-0">
                                            {dish.qty}×
                                          </span>
                                          <span className="font-bold text-zinc-900 truncate">
                                            {dish.name}
                                          </span>
                                        </div>
                                        <span className="text-[10.5px] font-semibold text-emerald-700 bg-emerald-100/80 px-1.5 py-0.5 rounded shrink-0">
                                          Round {dish.roundIdx}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              )}

                              {/* 🟡 Actively Cooking in Kitchen */}
                              {cookingDishes.length > 0 && (
                                <div className="p-3 rounded-2xl bg-amber-50/70 border border-amber-200/80 space-y-2">
                                  <div className="flex items-center justify-between pb-1.5 border-b border-amber-200/50">
                                    <div className="flex items-center gap-1.5">
                                      <Flame size={13} className="text-amber-600 animate-pulse" />
                                      <h4 className="text-[12px] font-black text-amber-950 uppercase tracking-wide">
                                        Still Cooking in Kitchen ({cookingDishes.reduce((s, d) => s + d.qty, 0)})
                                      </h4>
                                    </div>
                                    <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-amber-200 text-amber-900">
                                      Cooking
                                    </span>
                                  </div>

                                  <div className="space-y-1.5">
                                    {cookingDishes.map((dish, i) => (
                                      <div key={i} className="flex items-center justify-between text-[12.5px] bg-white/80 p-2 rounded-xl border border-amber-100">
                                        <div className="flex items-center gap-2 min-w-0 pr-2">
                                          <span className="w-5 h-5 rounded-md bg-amber-100 text-amber-900 flex items-center justify-center text-[11px] font-extrabold shrink-0">
                                            {dish.qty}×
                                          </span>
                                          <span className="font-semibold text-zinc-800 truncate">
                                            {dish.name}
                                          </span>
                                        </div>
                                        <span className="text-[10.5px] font-semibold text-amber-700 bg-amber-100/80 px-1.5 py-0.5 rounded shrink-0">
                                          Round {dish.roundIdx}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              )}

                              {/* 🍽️ Served to Table */}
                              {servedDishes.length > 0 && (
                                <div className="p-3 rounded-2xl bg-zinc-50 border border-zinc-200/80 space-y-2">
                                  <div className="flex items-center justify-between pb-1.5 border-b border-zinc-200/60">
                                    <div className="flex items-center gap-1.5">
                                      <CheckCircle2 size={13} className="text-emerald-600" />
                                      <h4 className="text-[12px] font-bold text-zinc-800 uppercase tracking-wide">
                                        Served to Table ({servedDishes.reduce((s, d) => s + d.qty, 0)})
                                      </h4>
                                    </div>
                                    <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-zinc-200 text-zinc-700">
                                      Dining
                                    </span>
                                  </div>

                                  <div className="space-y-1.5">
                                    {servedDishes.map((dish, i) => (
                                      <div key={i} className="flex items-center justify-between text-[12.5px] bg-white p-2 rounded-xl border border-zinc-100">
                                        <div className="flex items-center gap-2 min-w-0 pr-2">
                                          <span className="w-5 h-5 rounded-md bg-zinc-100 text-zinc-700 flex items-center justify-center text-[11px] font-bold shrink-0">
                                            {dish.qty}×
                                          </span>
                                          <span className="font-medium text-zinc-700 truncate">
                                            {dish.name}
                                          </span>
                                        </div>
                                        <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded shrink-0 border border-emerald-100">
                                          Served ✓
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              )}

                              {cookingDishes.length === 0 && readyDishes.length === 0 && servedDishes.length > 0 && (
                                <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200/80 text-emerald-900 text-xs font-semibold flex items-center gap-2 justify-center text-center">
                                  <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
                                  <span>All dishes served! Guests are happily dining.</span>
                                </div>
                              )}
                            </>
                          )}

                          {/* Guest Cooking Instructions Note */}
                          {(() => {
                            const cleanNote = extractUserNote(order.note);
                            if (!cleanNote) return null;
                            return (
                              <div className="p-2.5 rounded-xl bg-[#E46254]/8 border border-[#E46254]/20 text-[#E46254] text-[11.5px] font-semibold">
                                <strong>Note:</strong> {cleanNote}
                              </div>
                            );
                          })()}

                          {/* Detailed Ordered Rounds Accordion */}
                          <div className="space-y-2 pt-1">
                            <h4 className="text-[11px] font-bold text-zinc-400 uppercase tracking-wider">
                              All Ordered Rounds ({tableOrders.length})
                            </h4>

                            {tableOrders.map((rnd, rIdx) => {
                              const roundTime = new Date(rnd.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                              const roundElapsed = Math.max(0, Math.floor((Date.now() - new Date(rnd.created_at).getTime()) / 60000));
                              const isCurrentRound = rIdx === tableOrders.length - 1;
                              const isRndReady = rnd.status === 'SERVED';

                              return (
                                <div key={rnd.id} className="p-3 rounded-2xl border border-zinc-200/90 bg-white shadow-2xs space-y-2">
                                  <div className="flex items-center justify-between pb-1.5 border-b border-zinc-100 text-[11.5px]">
                                    <div className="flex items-center gap-1.5">
                                      <span className={`font-extrabold px-2 py-0.5 rounded-md ${
                                        isCurrentRound ? 'bg-[#E46254]/10 text-[#E46254]' : 'bg-zinc-100 text-zinc-800'
                                      }`}>
                                        Round {rIdx + 1} {isCurrentRound ? '· Current' : '· Past'}
                                      </span>
                                      <span className="text-zinc-400 font-medium">
                                        {roundTime} ({roundElapsed}m ago)
                                      </span>
                                    </div>
                                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase ${
                                      isRndReady 
                                        ? 'bg-emerald-100 text-emerald-800' 
                                        : rnd.status === 'COMPLETED'
                                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/80'
                                        : rnd.status === 'PREPARING'
                                        ? 'bg-amber-100 text-amber-800' 
                                        : rnd.status === 'NEW'
                                        ? 'bg-[#E46254]/10 text-[#E46254] border border-[#E46254]/20'
                                        : 'bg-zinc-100 text-zinc-600'
                                    }`}>
                                      {isRndReady && hasKds ? 'Ready' : rnd.status === 'COMPLETED' ? 'Served ✓' : rnd.status === 'PREPARING' ? (hasKds ? 'Cooking' : 'KOT Sent') : rnd.status === 'NEW' ? 'Verify' : rnd.status}
                                    </span>
                                  </div>

                                    <div className="space-y-1.5">
                                      {(rnd.items_json || []).map((it, idx) => {
                                        if ((it as any)?.isVoided || (it as any)?.is_voided || (it as any)?.voided) return null;
                                        const dName = it.item?.name || 'Dish';
                                        const isReward = isFreeRewardCartEntry(it);
                                        const linePrice = isReward ? 0 : (it.price || it.item?.basePrice || 0);
                                        const isItemCancelling = cancellingItemId === `${rnd.id}_${idx}` || cancellingItemId === `${rnd.id}_${dName}`;
                                        return (
                                          <div key={idx} className="flex items-center justify-between text-[12px] py-1.5 px-2 rounded-xl border border-zinc-100 hover:border-zinc-200 bg-white transition-colors">
                                            <div className="flex items-center gap-2 min-w-0">
                                              <span className="font-bold text-zinc-800 bg-zinc-100 px-1.5 py-0.5 rounded text-[11px] tabular-nums shrink-0">
                                                {it.quantity || 1}×
                                              </span>
                                              <span className="text-zinc-900 font-semibold truncate">{dName}</span>
                                            </div>
                                            <div className="flex items-center gap-2.5 shrink-0">
                                              <span className="font-bold text-zinc-700 tabular-nums text-[12.5px]">
                                                ₹{(linePrice * (it.quantity || 1)).toFixed(0)}
                                              </span>
                                              {rnd.payment_status !== 'PAID' && rnd.status !== 'COMPLETED' && (
                                                <button
                                                  type="button"
                                                  disabled={isItemCancelling}
                                                  onClick={() => handleCancelItemFromCaptain(rnd, dName, it.quantity || 1, idx)}
                                                title={rnd.status === 'PREPARING' ? "Cancel item & sound Kitchen Hold Siren" : "Remove item from table"}
                                                className="w-6 h-6 rounded-lg bg-zinc-50 hover:bg-red-50 text-zinc-400 hover:text-red-600 border border-zinc-200/80 flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50"
                                              >
                                                {isItemCancelling ? (
                                                  <Loader2 size={11} className="animate-spin text-red-500" />
                                                ) : (
                                                  <Trash2 size={11} />
                                                )}
                                              </button>
                                            )}
                                          </div>
                                        </div>
                                      );
                                    })}
                                  </div>

                                  {/* NEW TABLE REQUEST: Clean monochrome confirmation bar */}
                                  {rnd.status === 'NEW' && (() => {
                                    const rndGeo = formatGeoBadgeForStaff(rnd.note, restaurantConfig.geoFenceRadiusMeters);
                                    return (
                                      <div className="pt-2.5 border-t border-zinc-100 bg-zinc-50/70 -mx-3 -mb-3 px-3 py-2.5 rounded-b-2xl space-y-2">
                                        {rndGeo && (
                                          <div
                                            className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-medium flex items-start gap-1.5 ${
                                              rndGeo.tone === 'rose'
                                                ? 'bg-rose-50 text-rose-800 border-rose-200'
                                                : rndGeo.tone === 'amber'
                                                ? 'bg-amber-50 text-amber-900 border-amber-200'
                                                : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                            }`}
                                          >
                                            <MapPin size={12} className="shrink-0 mt-0.5" />
                                            <span>{rndGeo.detailText}</span>
                                          </div>
                                        )}
                                        <div className="flex items-center justify-between gap-2">
                                          <div className="flex items-center gap-1.5 text-zinc-700 text-[11px] font-semibold">
                                            <span className="w-2 h-2 rounded-full bg-[#E46254] animate-pulse" />
                                            <span>{rndGeo ? rndGeo.shortLabel : 'Awaiting confirmation'}</span>
                                          </div>
                                          <div className="flex items-center gap-1.5">
                                            <button
                                              type="button"
                                              disabled={detailActionLoading}
                                              onClick={() => handleAcceptAndFireKot(rnd)}
                                              className="py-1.5 px-3 bg-zinc-900 hover:bg-zinc-800 active:scale-[0.98] text-white font-semibold text-[11.5px] rounded-lg flex items-center gap-1 transition-all cursor-pointer"
                                            >
                                              <Check size={12} strokeWidth={2.5} />
                                              <span>Confirm</span>
                                            </button>
                                            <button
                                              type="button"
                                              disabled={detailActionLoading}
                                              onClick={() => {
                                                setRejectRoundReason('Wrong table / unverified');
                                                setRejectRoundModal(rnd);
                                              }}
                                              className="py-1.5 px-2.5 text-zinc-500 hover:text-rose-600 hover:bg-rose-50 font-medium text-[11.5px] rounded-lg transition-all cursor-pointer"
                                            >
                                              Decline
                                            </button>
                                          </div>
                                        </div>
                                      </div>
                                    );
                                  })()}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })()}
                  </>
                ) : (
                  <div className="text-center py-10 text-zinc-400">
                    <UtensilsCrossed size={32} className="mx-auto mb-2.5 text-zinc-300 stroke-[1.5]" />
                    <h3 className="text-[14px] font-bold text-zinc-700">Table is Available</h3>
                    <p className="text-[11.5px] text-zinc-400 mt-1 max-w-xs mx-auto">
                      No active orders on {detailTable.name}. Tap below to seat guests and take an order.
                    </p>
                  </div>
                )}
              </div>

              {/* Sheet Mobile Thumb Actions */}
              <div className="p-4 border-t border-zinc-100 bg-white space-y-2">
                {isOccupied ? (
                  <>
                    {/* Verify UPI & Settle Table button (When guest submits UPI payment) */}
                    {tableOrders.some(o => o.payment_status === 'UPI_VERIFICATION_PENDING') && (
                      <button
                        disabled={detailActionLoading}
                        onClick={() => handleVerifyUpiAndSettle(order)}
                        className="w-full py-3.5 px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white font-extrabold text-[13.5px] flex items-center justify-center gap-2 transition-all cursor-pointer shadow-md active:scale-95 animate-pulse"
                      >
                        <CheckCircle2 size={18} strokeWidth={2.5} />
                        <span>Verify UPI Payment & Confirm Settlement</span>
                      </button>
                    )}

                    {/* Mark as Delivered (when food is ready at pass) */}
                    {isFoodReady && (
                      <button
                        disabled={detailActionLoading}
                        onClick={() => handleMarkDelivered(order, detailTable.name)}
                        className="w-full py-3.5 px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white font-extrabold text-[13.5px] flex items-center justify-center gap-2 transition-all cursor-pointer shadow-md active:scale-95"
                      >
                        <Check size={18} strokeWidth={3} />
                        <span>Mark Served to Guests</span>
                      </button>
                    )}

                    {/* Bill Requested: Tabletop Settle Action Panel (Koi Resto-Bar flow) */}
                    {isBillRequested && (
                      <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/30 space-y-2">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-full bg-amber-500 animate-pulse" />
                            <h4 className="text-[12.5px] font-bold text-amber-950">
                              Bill Requested · ₹{computeTablePayableSummary(tableOrders, restaurantConfig.taxSettings, undefined, { promotionsConfig, menuItems, isDineIn: true }).grandTotal.toFixed(0)}
                            </h4>
                          </div>
                          <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-amber-200 text-amber-900">
                            Collect Bill
                          </span>
                        </div>

                        <div className="grid grid-cols-3 gap-1.5 pt-0.5">
                          <button
                            type="button"
                            disabled={detailActionLoading}
                            onClick={() => handleClearTable(order, 'CASH')}
                            className="py-2.5 px-2 rounded-xl bg-white hover:bg-zinc-50 border border-amber-300 text-amber-950 font-bold text-[11.5px] flex flex-col items-center justify-center gap-1 cursor-pointer active:scale-95 shadow-2xs"
                          >
                            <Banknote size={16} className="text-amber-600" />
                            <span>Cash</span>
                          </button>

                          <button
                            type="button"
                            disabled={detailActionLoading}
                            onClick={() => handleClearTable(order, 'EDC')}
                            className="py-2.5 px-2 rounded-xl bg-white hover:bg-zinc-50 border border-amber-300 text-amber-950 font-bold text-[11.5px] flex flex-col items-center justify-center gap-1 cursor-pointer active:scale-95 shadow-2xs"
                          >
                            <CreditCard size={16} className="text-amber-600" />
                            <span>Paytm EDC</span>
                          </button>

                          <button
                            type="button"
                            disabled={detailActionLoading}
                            onClick={() => {
                              const totalBill = computeTablePayableSummary(tableOrders, restaurantConfig.taxSettings, undefined, { promotionsConfig, menuItems, isDineIn: true }).grandTotal;
                              setDynamicQrTable({
                                tableName: detailTable.name,
                                tableBill: totalBill,
                                orders: tableOrders
                              });
                            }}
                            className="py-2.5 px-2 rounded-xl bg-[#E46254] hover:bg-[#c95346] text-white font-bold text-[11.5px] flex flex-col items-center justify-center gap-1 cursor-pointer active:scale-95 shadow-2xs"
                          >
                            <QrCode size={16} className="text-white" />
                            <span>Show QR</span>
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Smart 2x2 Floor Control Dock: Useful Actions Only (Add Items, Full Bill, Request Bill, Settle & Close) */}
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setDetailTable(null);
                          handleOpenOrderModal(detailTable.name);
                        }}
                        className="py-3 px-3 rounded-2xl bg-[#E46254] hover:bg-[#d04e41] active:scale-95 text-white font-bold text-[12.5px] flex items-center justify-center gap-1.5 transition-all cursor-pointer shadow-xs"
                      >
                        <Plus size={15} strokeWidth={2.5} />
                        <span>Add Items</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setIsViewingBill(true)}
                        className="py-3 px-3 rounded-2xl bg-zinc-900 hover:bg-black active:scale-95 text-white font-bold text-[12.5px] flex items-center justify-center gap-1.5 transition-all cursor-pointer shadow-xs"
                      >
                        <Receipt size={15} />
                        <span>Full Bill</span>
                      </button>

                      <button
                        type="button"
                        disabled={detailActionLoading || isBillRequested}
                        onClick={() => handleRequestBill(order)}
                        className={`py-2.5 px-3 rounded-xl border text-[12px] font-bold flex items-center justify-center gap-1.5 transition-colors active:scale-95 ${
                          isBillRequested
                            ? 'bg-amber-50 border-amber-200 text-amber-800 cursor-default'
                            : 'bg-zinc-50 hover:bg-zinc-100 border-zinc-200 text-zinc-700 cursor-pointer'
                        }`}
                      >
                        <BellRing size={13} />
                        <span>{isBillRequested ? 'Bill Requested ✓' : 'Request Bill'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={detailActionLoading}
                        onClick={() => {
                          const tableBill = computeTablePayableSummary(tableOrders, restaurantConfig.taxSettings, undefined, { promotionsConfig, menuItems, isDineIn: true }).grandTotal;
                          setSettleSheetTable({
                            tableName: detailTable.name,
                            tableBill,
                            orders: tableOrders,
                          });
                        }}
                        className="py-2.5 px-3 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-[12px] font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer active:scale-95"
                      >
                        <CheckCircle2 size={14} className="text-emerald-600" />
                        <span>Settle & Close</span>
                      </button>
                    </div>
                  </>
                ) : (
                  <button
                    onClick={() => {
                      setDetailTable(null);
                      handleOpenOrderModal(detailTable.name);
                    }}
                    className="w-full py-3.5 px-4 rounded-2xl bg-[#E46254] hover:bg-[#d04e41] active:bg-[#c23b2e] text-white font-extrabold text-[13.5px] flex items-center justify-center gap-2 transition-all cursor-pointer shadow-md active:scale-95"
                  >
                    <Plus size={16} strokeWidth={2.5} />
                    <span>Take Walk-in Order</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* ── WAITER BILL / RECEIPT BREAKDOWN MODAL ── */}
      {isViewingBill && detailTable && (() => {
        const tableOrders = activeOrders
          .filter(o => matchesTableOrder(o, detailTable.name, detailTable.id) && o.status !== 'CANCELLED')
          .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());

        const billSummary = computeTablePayableSummary(tableOrders, restaurantConfig.taxSettings, undefined, {
          promotionsConfig,
          menuItems,
          isDineIn: true,
        });
        const subtotal = billSummary.subtotal;
        const billDiscount = billSummary.discountAmount;
        const billCalc = billSummary.billCalc;
        const totalTaxes = billCalc.totalGst + billCalc.serviceChargeAmount;
        const grandTotal = billSummary.grandTotal;

        return (
          <div 
            onClick={() => setIsViewingBill(false)}
            className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200"
          >
            <div 
              onClick={e => e.stopPropagation()}
              className="w-full max-w-sm bg-white rounded-3xl shadow-2xl border border-zinc-200 overflow-hidden flex flex-col max-h-[85vh] animate-in zoom-in-95 duration-200"
            >
              {/* Receipt Header */}
              <div className="p-4 border-b border-zinc-100 flex items-center justify-between bg-zinc-50/80">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-xl bg-zinc-900 text-white flex items-center justify-center">
                    <Receipt size={16} />
                  </div>
                  <div>
                    <h3 className="text-[14.5px] font-black text-zinc-900">
                      Table Bill · {detailTable.name}
                    </h3>
                    <p className="text-[11px] text-zinc-400 font-medium">
                      {tableOrders.length} {tableOrders.length === 1 ? 'Round' : 'Rounds'} · Detailed Receipt
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setIsViewingBill(false)}
                  className="w-8 h-8 rounded-full bg-white border border-zinc-200 text-zinc-400 hover:text-zinc-700 flex items-center justify-center cursor-pointer transition-colors"
                >
                  <X size={15} />
                </button>
              </div>

              {/* Receipt Body */}
              <div className="p-4 overflow-y-auto slim-scrollbar space-y-4 flex-1">
                {tableOrders.map((rnd, rIdx) => {
                  const activeRndItems = (rnd.items_json || []).filter(
                    (it: any) => !(it?.isVoided || it?.is_voided || it?.voided)
                  );
                  const roundItemsSubtotal = activeRndItems.reduce((s, it: any) => {
                    const price = isFreeRewardCartEntry(it) ? 0 : Number(it?.price ?? it?.item?.basePrice ?? 0);
                    return s + price * Number(it?.quantity ?? 1);
                  }, 0);
                  return (
                    <div key={rnd.id} className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] font-bold text-zinc-400 uppercase tracking-wider pb-1 border-b border-zinc-100">
                        <span>Round {rIdx + 1} ({new Date(rnd.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})</span>
                        <span className="text-zinc-700">₹{roundItemsSubtotal.toFixed(0)}</span>
                      </div>

                      <div className="space-y-1">
                        {activeRndItems.map((it, idx) => {
                          const unitPrice = isFreeRewardCartEntry(it) ? 0 : Number(it?.price ?? it?.item?.basePrice ?? 0);
                          return (
                            <div key={idx} className="flex items-center justify-between text-[12.5px]">
                              <div className="flex items-center gap-1.5 min-w-0 pr-2">
                                <span className="text-zinc-400 font-bold">{it.quantity || 1}×</span>
                                <span className="text-zinc-800 truncate font-medium">{it.item?.name || 'Dish'}</span>
                              </div>
                              <span className="text-zinc-700 font-bold tabular-nums shrink-0">
                                ₹{(unitPrice * (it.quantity || 1)).toFixed(0)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}

                {/* Calculation summary */}
                <div className="pt-3 border-t border-dashed border-zinc-200 space-y-1.5 text-[12px] text-zinc-500">
                  <div className="flex justify-between">
                    <span>Items Subtotal</span>
                    <span className="tabular-nums font-bold text-zinc-800">₹{subtotal.toFixed(2)}</span>
                  </div>
                  {billDiscount > 0 && (
                    <div className="flex justify-between text-emerald-700 font-semibold">
                      <span>Discount / Promo</span>
                      <span className="tabular-nums">-₹{billDiscount.toFixed(2)}</span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span>{billCalc.isInclusive ? 'Incl. Tax & Charges' : 'Tax & Service Charges'}</span>
                    <span className="tabular-nums font-bold text-zinc-800">₹{totalTaxes.toFixed(2)}</span>
                  </div>
                  {Math.abs(billCalc.roundOff || 0) >= 0.01 && (
                    <div className="flex justify-between">
                      <span>Round Off</span>
                      <span className="tabular-nums font-bold text-zinc-800">
                        {billCalc.roundOff >= 0 ? `+₹${billCalc.roundOff.toFixed(2)}` : `-₹${Math.abs(billCalc.roundOff).toFixed(2)}`}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between pt-2 border-t border-zinc-200 text-[15px] font-black text-zinc-950">
                    <span>Total Bill</span>
                    <span className="tabular-nums">₹{grandTotal.toFixed(0)}</span>
                  </div>
                </div>
              </div>

              {/* Receipt Footer Action */}
              <div className="p-3.5 border-t border-zinc-100 bg-zinc-50 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsViewingBill(false);
                    setSplitMode('ITEM');
                    setSplitSelectedKeys(new Set());
                    setSplitWays(2);
                    setSplitBillModal({
                      table: detailTable,
                      orders: tableOrders,
                    });
                  }}
                  className="py-2.5 px-3 rounded-xl bg-white border border-zinc-200 text-zinc-800 text-[12px] font-bold hover:bg-zinc-100 transition-colors cursor-pointer flex items-center gap-1.5"
                >
                  <Users size={14} />
                  <span>Split</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsViewingBill(false);
                    setDynamicQrTable({
                      tableName: detailTable.name,
                      tableBill: grandTotal,
                      orders: tableOrders,
                    });
                  }}
                  className="py-2.5 px-3 rounded-xl bg-white border border-zinc-200 text-zinc-800 text-[12px] font-bold hover:bg-zinc-100 transition-colors cursor-pointer flex items-center gap-1.5"
                >
                  <QrCode size={14} />
                  <span>Pay QR</span>
                </button>
                <button
                  onClick={() => setIsViewingBill(false)}
                  className="flex-1 py-2.5 rounded-xl bg-zinc-900 text-white text-[12.5px] font-bold hover:bg-black transition-colors cursor-pointer text-center"
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ── MOBILE-FIRST QUICK WALK-IN ORDER PAD (With Portions, Add-ons, Prep Tags & Review Drawer) ── */}
      {isOrderModalOpen && selectedTable && (
        <CaptainOrderModal
          isOpen={isOrderModalOpen}
          onClose={() => setIsOrderModalOpen(false)}
          tableName={selectedTable}
          isOccupied={activeOrders.some(o => matchesTableOrder(o, selectedTable))}
          menuItems={menuItems}
          taxSettings={restaurantConfig.taxSettings}
          guestName={guestNameInput}
          setGuestName={setGuestNameInput}
          guestPhone={guestPhoneInput}
          setGuestPhone={setGuestPhoneInput}
          guestNote={guestSpecialNoteInput}
          setGuestNote={setGuestSpecialNoteInput}
          guestPax={guestPaxInput}
          setGuestPax={setGuestPaxInput}
          submitting={submittingOrder}
          onSubmitOrder={handleSubmitCaptainOrder}
        />
      )}

      {/* ── MODAL 1: Captain Item Cancellation & Kitchen Hold Alert ── */}
      {captainCancelConfirm && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-[130] p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl w-full max-w-sm p-6 shadow-2xl border border-zinc-200 text-center animate-in zoom-in-95 duration-150">
            <div className={`w-12 h-12 rounded-2xl flex items-center justify-center mx-auto mb-3 shadow-inner ${
              captainCancelConfirm.isCooking ? 'bg-rose-100 text-rose-700 animate-pulse' : 'bg-zinc-100 text-zinc-700'
            }`}>
              {captainCancelConfirm.isCooking ? <Flame size={24} /> : <Trash2 size={22} />}
            </div>

            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold mb-2 uppercase tracking-wider"
              style={{
                backgroundColor: captainCancelConfirm.isCooking ? '#FEE2E2' : '#F4F4F5',
                color: captainCancelConfirm.isCooking ? '#DC2626' : '#52525B'
              }}
            >
              {captainCancelConfirm.isCooking ? (
                <>
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-600 animate-ping" />
                  <span>Kitchen Cooking ({captainCancelConfirm.round.status})</span>
                </>
              ) : (
                <span>Round (Unfired)</span>
              )}
            </div>

            <h4 className="text-[17px] font-bold text-zinc-900 tracking-tight">
              {captainCancelConfirm.isCooking ? "Halt Kitchen & Cancel Item?" : "Remove Item from Order?"}
            </h4>

            <p className="text-[14px] font-bold text-zinc-800 mt-2">
              Cancel 1× &ldquo;{captainCancelConfirm.itemName}&rdquo; on {captainCancelConfirm.round.table_no}
            </p>

            {captainCancelConfirm.isCooking ? (
              <div className="mt-3 p-3 rounded-2xl bg-rose-50 border border-rose-200/90 text-[12px] text-rose-900 text-left leading-relaxed">
                <p className="font-bold flex items-center gap-1.5 text-rose-950 mb-1">
                  <AlertOctagon size={14} className="shrink-0 text-rose-600" />
                  Kitchen Siren & Hold Card will trigger!
                </p>
                Confirming immediately sounds the urgent Hold Siren on the Kitchen KDS terminal to stop chefs from preparing this dish.
              </div>
            ) : (
              <p className="text-[12px] text-zinc-500 mt-1 leading-relaxed">
                This item has not yet been prepared. It will be removed cleanly from {captainCancelConfirm.round.table_no}.
              </p>
            )}

            <div className="mt-5 flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setCaptainCancelConfirm(null)}
                className="flex-1 py-3 bg-zinc-100 hover:bg-zinc-200 text-zinc-700 font-semibold rounded-2xl text-[12.5px] transition-colors cursor-pointer"
              >
                Keep Item
              </button>
              <button
                type="button"
                onClick={handleExecuteCaptainCancelItem}
                className={`flex-1 py-3 font-bold rounded-2xl text-[12.5px] shadow-sm transition-all cursor-pointer active:scale-95 flex items-center justify-center gap-1.5 text-white ${
                  captainCancelConfirm.isCooking
                    ? 'bg-rose-600 hover:bg-rose-700 shadow-rose-200'
                    : 'bg-zinc-900 hover:bg-black'
                }`}
              >
                {captainCancelConfirm.isCooking ? (
                  <>
                    <Octagon size={14} />
                    <span>Halt & Cancel</span>
                  </>
                ) : (
                  <>
                    <Trash2 size={14} />
                    <span>Remove</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── MODAL 2: Clear & Release Table Confirmation ── */}
      {clearTableConfirm && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-[130] p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl w-full max-w-sm p-6 shadow-2xl border border-zinc-200 text-center animate-in zoom-in-95 duration-150">
            <div className={`w-12 h-12 rounded-2xl flex items-center justify-center mx-auto mb-3 shadow-inner ${
              clearTableConfirm.tenderMethod ? 'bg-emerald-100 text-emerald-700' : clearTableConfirm.isUnpaid ? 'bg-amber-100 text-amber-700' : 'bg-emerald-100 text-emerald-700'
            }`}>
              {clearTableConfirm.tenderMethod === 'CASH' ? (
                <Banknote size={24} />
              ) : clearTableConfirm.tenderMethod === 'EDC' ? (
                <CreditCard size={24} />
              ) : clearTableConfirm.tenderMethod === 'UPI_QR' ? (
                <QrCode size={24} />
              ) : clearTableConfirm.isUnpaid ? (
                <AlertCircle size={24} />
              ) : (
                <CheckCircle2 size={24} />
              )}
            </div>

            <h4 className="text-[17px] font-bold text-zinc-900 tracking-tight">
              {clearTableConfirm.tenderMethod === 'CASH'
                ? `Confirm Cash Settle · Table ${clearTableConfirm.tableName}`
                : clearTableConfirm.tenderMethod === 'EDC'
                ? `Confirm Paytm EDC · Table ${clearTableConfirm.tableName}`
                : clearTableConfirm.tenderMethod === 'UPI_QR'
                ? `Confirm UPI QR Settle · Table ${clearTableConfirm.tableName}`
                : `Release Table ${clearTableConfirm.tableName}?`}
            </h4>

            {clearTableConfirm.tenderMethod ? (
              <div className="mt-3 p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200/90 text-[12.5px] text-emerald-950 text-left leading-relaxed">
                <p className="font-extrabold text-[13px] text-emerald-950 mb-1 flex items-center justify-between">
                  <span>Bill Total</span>
                  <span className="tabular-nums">₹{clearTableConfirm.tableBill.toFixed(0)}</span>
                </p>
                Settle payment via <strong>{clearTableConfirm.tenderMethod === 'CASH' ? 'Cash' : clearTableConfirm.tenderMethod === 'EDC' ? 'Paytm / Card Machine' : 'Dynamic UPI QR'}</strong>. Customer phones will immediately receive the digital Thank You invoice.
              </div>
            ) : clearTableConfirm.isUnpaid ? (
              <div className="mt-3 p-3 rounded-2xl bg-amber-50 border border-amber-200/90 text-[12px] text-amber-900 text-left leading-relaxed">
                <p className="font-bold flex items-center gap-1 text-amber-950 mb-1">
                  Outstanding Bill: ₹{clearTableConfirm.tableBill.toFixed(0)}
                </p>
                Clearing will mark all rounds as settled and free Table {clearTableConfirm.tableName} for new arriving guests.
              </div>
            ) : (
              <p className="text-[13px] text-zinc-600 mt-2 leading-relaxed">
                All rounds are settled. Clearing will reset guest menus and mark Table {clearTableConfirm.tableName} vacant.
              </p>
            )}

            <div className="mt-5 flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setClearTableConfirm(null)}
                className="flex-1 py-3 bg-zinc-100 hover:bg-zinc-200 text-zinc-700 font-semibold rounded-2xl text-[12.5px] transition-colors cursor-pointer"
              >
                Keep Open
              </button>
              <button
                type="button"
                disabled={detailActionLoading}
                onClick={handleExecuteClearTable}
                className="flex-1 py-3 bg-zinc-900 hover:bg-black text-white font-bold rounded-2xl text-[12.5px] shadow-sm transition-all cursor-pointer active:scale-95 flex items-center justify-center gap-1.5"
              >
                {detailActionLoading ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />}
                <span>{clearTableConfirm.tenderMethod ? 'Confirm & Settle' : 'Clear Table'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── MODAL 3: Verify UPI Payment Confirmation ── */}
      {verifyUpiConfirm && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-[130] p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl w-full max-w-sm p-6 shadow-2xl border border-zinc-200 text-center animate-in zoom-in-95 duration-150">
            <div className="w-12 h-12 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto mb-3 shadow-inner">
              <Smartphone size={24} />
            </div>

            <h4 className="text-[17px] font-bold text-zinc-900 tracking-tight">Confirm UPI Payment?</h4>
            <p className="text-[13.5px] text-zinc-600 mt-2 leading-relaxed">
              Verify receipt of <strong className="text-zinc-900 text-[15px]">₹{verifyUpiConfirm.tableBill.toFixed(0)}</strong> for Table {verifyUpiConfirm.tableName}.
            </p>
            {verifyUpiConfirm.utrLast4 && (
              <div className="mt-2 inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-emerald-50 border border-emerald-200 text-[12px] font-bold text-emerald-800">
                <span>Guest Ref / UTR:</span>
                <span className="font-mono tracking-wider">{verifyUpiConfirm.utrLast4}</span>
              </div>
            )}
            <p className="text-[11.5px] text-zinc-400 mt-1.5">
              This confirms the guest&apos;s digital bill and marks the table settled.
            </p>

            <div className="mt-5 flex items-center gap-2">
              <button
                type="button"
                onClick={() => setVerifyUpiConfirm(null)}
                className="py-3 px-3.5 bg-zinc-100 hover:bg-zinc-200 text-zinc-700 font-semibold rounded-2xl text-[12px] transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={detailActionLoading}
                onClick={handleRejectPendingUpi}
                className="py-3 px-3.5 bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 font-bold rounded-2xl text-[12px] transition-colors cursor-pointer"
              >
                Not Received
              </button>
              <button
                type="button"
                disabled={detailActionLoading}
                onClick={handleExecuteVerifyUpi}
                className="flex-1 py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-2xl text-[12.5px] shadow-sm transition-all cursor-pointer active:scale-95 flex items-center justify-center gap-1.5"
              >
                {detailActionLoading ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />}
                <span>Verify & Settle</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── MODAL 4: TableTapy Virtual Terminal Dynamic Table QR ── */}
      {dynamicQrTable && (() => {
        const merchantVpa = resolveMerchantUpiId({
          taxUpiId: restaurantConfig.taxSettings.upiId,
          rowUpiId: (restaurant as any)?.upi_id,
          rowVpa: (restaurant as any)?.upi_vpa,
        });
        const upiDeepLink = merchantVpa
          ? buildUpiLinks({
              vpa: merchantVpa,
              merchantName: restaurant?.name || 'Restaurant',
              amount: dynamicQrTable.tableBill,
              tableNo: dynamicQrTable.tableName,
              txRef: dynamicQrTable.orders[0]?.id
                ? dynamicQrTable.orders[0].id.slice(0, 8).toUpperCase()
                : `VT${Date.now().toString().slice(-6)}`,
            }).standardUri
          : '';

        return (
          <div 
            onClick={() => setDynamicQrTable(null)}
            className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-[130] p-4 animate-in fade-in duration-150"
          >
            <div 
              onClick={e => e.stopPropagation()}
              className="bg-white rounded-3xl w-full max-w-sm p-6 shadow-2xl border border-zinc-200 text-center animate-in zoom-in-95 duration-150 flex flex-col items-center"
            >
              <div className="flex items-center justify-between w-full pb-3 border-b border-zinc-100">
                <div className="text-left">
                  <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded bg-[#E46254]/10 text-[#E46254]">
                    Virtual Terminal
                  </span>
                  <h3 className="text-[17px] font-black text-zinc-900 mt-1">
                    Table {dynamicQrTable.tableName}
                  </h3>
                </div>
                <button
                  onClick={() => setDynamicQrTable(null)}
                  className="w-8 h-8 rounded-full bg-zinc-100 text-zinc-400 hover:text-zinc-700 flex items-center justify-center cursor-pointer transition-colors"
                >
                  <X size={16} />
                </button>
              </div>

              {merchantVpa ? (
                <div className="p-4 bg-white rounded-2xl border border-zinc-200 shadow-sm mt-4">
                  <QRCode 
                    value={upiDeepLink} 
                    size={190} 
                    level="M"
                  />
                </div>
              ) : (
                <div className="mt-4 p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-left space-y-1.5 w-full">
                  <p className="text-[12.5px] font-bold">Merchant UPI ID not configured</p>
                  <p className="text-[11.5px] text-amber-800 leading-relaxed">
                    Add your UPI ID (VPA) in POS Settings → Tax & Billing Rules to generate live table UPI QRs.
                  </p>
                </div>
              )}

              <div className="mt-3">
                <span className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider">
                  Total Bill Amount
                </span>
                <h2 className="text-[28px] font-black text-zinc-950 tabular-nums">
                  ₹{dynamicQrTable.tableBill.toFixed(0)}
                </h2>
                <p className="text-[11.5px] text-zinc-500 mt-0.5">
                  {merchantVpa ? `Pay to ${merchantVpa} · GPay, PhonePe, Paytm, BHIM` : 'Settle below via Card, Cash, or External Counter QR'}
                </p>
              </div>

              <p className="text-[11.5px] text-zinc-500 mt-3 bg-zinc-50 border border-zinc-200/70 p-2.5 rounded-xl w-full text-center">
                {merchantVpa
                  ? 'Guest scans directly from your phone screen. Once soundbox chimes or payment is verified, tap below.'
                  : 'Collect ₹' + dynamicQrTable.tableBill.toFixed(0) + ' via counter QR or Cash/EDC, then tap Confirm & Settle.'}
              </p>

              <div className="mt-4 w-full flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setDynamicQrTable(null)}
                  className="py-3 px-4 bg-zinc-100 hover:bg-zinc-200 text-zinc-700 font-semibold rounded-2xl text-[12.5px] transition-colors cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const targetOrder = dynamicQrTable.orders[0];
                    setDynamicQrTable(null);
                    handleClearTable(targetOrder, 'UPI_QR');
                  }}
                  className="flex-1 py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-2xl text-[12.5px] shadow-sm transition-all cursor-pointer active:scale-95 flex items-center justify-center gap-1.5"
                >
                  <CheckCircle2 size={16} />
                  <span>Confirm & Settle</span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ── DECLINE PENDING QR ORDER MODAL (Mobile-first 1-tap reasons) ── */}
      {rejectRoundModal && (
        <div className="fixed inset-0 z-[90] bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-t-3xl sm:rounded-3xl max-w-sm w-full border border-zinc-200/80 shadow-2xl p-5 space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-zinc-100">
              <div>
                <h3 className="font-black text-[15px] text-zinc-900">
                  Decline Request · {rejectRoundModal.table_no}
                </h3>
                <p className="text-[11px] text-zinc-500">
                  Guest phone will be notified with this reason
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRejectRoundModal(null)}
                className="w-8 h-8 flex items-center justify-center rounded-full bg-zinc-100 hover:bg-zinc-200 text-zinc-500 cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>

            <div className="space-y-2">
              <span className="text-[10.5px] font-bold text-zinc-400 uppercase tracking-wider block">
                Select Reason (Audit Logged)
              </span>
              <div className="flex flex-wrap gap-1.5">
                {['Wrong table / unverified', 'Item out of stock', 'Duplicate order', 'Kitchen closed'].map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setRejectRoundReason(r)}
                    className={`px-3 py-1.5 rounded-xl text-[11.5px] font-bold border cursor-pointer transition-colors ${
                      rejectRoundReason === r
                        ? 'bg-rose-600 text-white border-rose-600'
                        : 'bg-zinc-50 text-zinc-700 border-zinc-200'
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={rejectRoundReason}
                onChange={(e) => setRejectRoundReason(e.target.value)}
                placeholder="Custom reason for guest..."
                className="w-full px-3 py-2.5 bg-zinc-50 border border-zinc-200 rounded-xl text-xs font-medium outline-none focus:border-rose-500"
              />
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setRejectRoundModal(null)}
                className="flex-1 py-2.5 rounded-xl border border-zinc-200 text-zinc-600 font-bold text-xs cursor-pointer"
              >
                Keep Order
              </button>
              <button
                type="button"
                disabled={detailActionLoading}
                onClick={() => handleConfirmRejectRound(rejectRoundModal, rejectRoundReason)}
                className="flex-2 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-black text-xs cursor-pointer"
              >
                Decline & Notify Guest
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── SETTLE & CLOSE TABLE PICKER MODAL ── */}
      {settleSheetTable && (
        <div
          onClick={() => setSettleSheetTable(null)}
          className="fixed inset-0 z-[125] bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-150"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-t-3xl sm:rounded-3xl max-w-sm w-full border border-zinc-200 shadow-2xl p-5 space-y-4 animate-in slide-in-from-bottom sm:zoom-in-95 duration-200"
          >
            <div className="flex items-center justify-between pb-2.5 border-b border-zinc-100">
              <div>
                <h3 className="font-black text-[16px] text-zinc-900">
                  Settle · {settleSheetTable.tableName}
                </h3>
                <p className="text-[11.5px] text-zinc-500 font-medium">
                  Collect <strong className="text-zinc-900">₹{settleSheetTable.tableBill.toFixed(0)}</strong> &amp; close table
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSettleSheetTable(null)}
                className="w-8 h-8 flex items-center justify-center rounded-full bg-zinc-100 hover:bg-zinc-200 text-zinc-500 cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => {
                  const lead = settleSheetTable.orders[0];
                  setSettleSheetTable(null);
                  if (lead) handleClearTable(lead, 'CASH');
                }}
                className="p-3 rounded-2xl border border-zinc-200 hover:border-emerald-400 hover:bg-emerald-50/60 flex flex-col items-center gap-1.5 cursor-pointer transition-colors"
              >
                <Banknote size={20} className="text-emerald-600" />
                <span className="text-[12px] font-bold text-zinc-900">Cash</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const lead = settleSheetTable.orders[0];
                  setSettleSheetTable(null);
                  if (lead) handleClearTable(lead, 'EDC');
                }}
                className="p-3 rounded-2xl border border-zinc-200 hover:border-sky-400 hover:bg-sky-50/60 flex flex-col items-center gap-1.5 cursor-pointer transition-colors"
              >
                <CreditCard size={20} className="text-sky-600" />
                <span className="text-[12px] font-bold text-zinc-900">Card / EDC</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const snap = settleSheetTable;
                  setSettleSheetTable(null);
                  setDynamicQrTable({
                    tableName: snap.tableName,
                    tableBill: snap.tableBill,
                    orders: snap.orders,
                  });
                }}
                className="p-3 rounded-2xl border border-[#E46254]/30 bg-[#E46254]/5 hover:bg-[#E46254]/10 flex flex-col items-center gap-1.5 cursor-pointer transition-colors"
              >
                <QrCode size={20} className="text-[#E46254]" />
                <span className="text-[12px] font-bold text-[#E46254]">UPI QR</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                const lead = settleSheetTable.orders[0];
                setSettleSheetTable(null);
                if (lead) handleClearTable(lead);
              }}
              className="w-full py-2.5 rounded-xl border border-zinc-200 hover:bg-zinc-50 text-zinc-500 text-[11.5px] font-semibold cursor-pointer"
            >
              Force Clear Table Without Tender
            </button>
          </div>
        </div>
      )}

      {/* ── MOVE OR MERGE TABLE MODAL ── */}
      {moveTableModal && (() => {
        const otherTables = assignedTables.filter((t) => t.id !== moveTableModal.fromTable.id);
        const vacantTargets = otherTables.filter((t) => !activeOrders.some((o) => matchesTableOrder(o, t.name, t.id)));
        const occupiedTargets = otherTables.filter((t) => activeOrders.some((o) => matchesTableOrder(o, t.name, t.id)));

        return (
          <div
            onClick={() => setMoveTableModal(null)}
            className="fixed inset-0 z-[125] bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-150"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-t-3xl sm:rounded-3xl max-w-sm w-full border border-zinc-200 shadow-2xl p-5 space-y-4 max-h-[82vh] flex flex-col animate-in slide-in-from-bottom sm:zoom-in-95 duration-200"
            >
              <div className="flex items-center justify-between pb-2.5 border-b border-zinc-100 shrink-0">
                <div>
                  <h3 className="font-black text-[16px] text-zinc-900">
                    Move or Merge · {moveTableModal.fromTable.name}
                  </h3>
                  <p className="text-[11.5px] text-zinc-500 font-medium">
                    Transfer to a vacant table or combine bills with another
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setMoveTableModal(null)}
                  className="w-8 h-8 flex items-center justify-center rounded-full bg-zinc-100 hover:bg-zinc-200 text-zinc-500 cursor-pointer"
                >
                  <X size={15} />
                </button>
              </div>

              <div className="overflow-y-auto slim-scrollbar space-y-4 flex-1">
                {vacantTargets.length > 0 && (
                  <div className="space-y-2">
                    <span className="text-[10.5px] font-bold uppercase tracking-wider text-zinc-400 block">
                      Move to Available Table
                    </span>
                    <div className="grid grid-cols-2 gap-2">
                      {vacantTargets.map((targetTbl) => (
                        <button
                          key={targetTbl.id}
                          type="button"
                          disabled={detailActionLoading}
                          onClick={() => handleMoveTable(moveTableModal.fromTable, targetTbl, moveTableModal.orders, false)}
                          className="p-3 rounded-xl border border-zinc-200 hover:border-[#E46254] hover:bg-[#E46254]/5 text-left transition-colors cursor-pointer"
                        >
                          <span className="text-[13.5px] font-bold text-zinc-900 block">
                            {targetTbl.name}
                          </span>
                          <span className="text-[10.5px] text-emerald-600 font-semibold">
                            Available →
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {occupiedTargets.length > 0 && (
                  <div className="space-y-2">
                    <span className="text-[10.5px] font-bold uppercase tracking-wider text-zinc-400 block">
                      Merge Into Occupied Table (Combine Bill)
                    </span>
                    <div className="grid grid-cols-2 gap-2">
                      {occupiedTargets.map((targetTbl) => {
                        const tBill = activeOrders
                          .filter((o) => matchesTableOrder(o, targetTbl.name, targetTbl.id))
                          .reduce((s, o) => s + (Number(o.total) || 0), 0);
                        return (
                          <button
                            key={targetTbl.id}
                            type="button"
                            disabled={detailActionLoading}
                            onClick={() => handleMoveTable(moveTableModal.fromTable, targetTbl, moveTableModal.orders, true)}
                            className="p-3 rounded-xl border border-amber-200 bg-amber-50/40 hover:bg-amber-50 text-left transition-colors cursor-pointer"
                          >
                            <span className="text-[13.5px] font-bold text-zinc-900 block">
                              {targetTbl.name}
                            </span>
                            <span className="text-[10.5px] text-amber-700 font-semibold">
                              Merge (₹{tBill.toFixed(0)}) →
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {vacantTargets.length === 0 && occupiedTargets.length === 0 && (
                  <p className="text-center py-8 text-[12.5px] text-zinc-400">
                    No other tables available on your floor.
                  </p>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* ── SPLIT BILL MODAL (BY ITEM SETTLEMENT & EQUAL SPLIT) ── */}
      {splitBillModal && (() => {
        const tableBillTotal = computeTablePayableSummary(splitBillModal.orders, restaurantConfig.taxSettings, undefined, {
          promotionsConfig,
          menuItems,
          isDineIn: true,
        }).grandTotal;
        const flatItems: Array<{ key: string; name: string; qty: number; price: number }> = [];
        splitBillModal.orders.forEach((ord) => {
          (ord.items_json || []).forEach((it: any, idx: number) => {
            if (it?.isVoided || it?.is_voided || it?.voided) return;
            const qty = Number(it?.quantity || 1);
            const price = isFreeRewardCartEntry(it) ? 0 : Number(it?.price ?? it?.item?.basePrice ?? 0);
            flatItems.push({
              key: `${ord.id}-${idx}`,
              name: it?.item?.name || 'Dish Item',
              qty,
              price,
            });
          });
        });

        const selectedPlan = buildByItemSplitPlan({
          orders: splitBillModal.orders.map(o => ({
            id: o.id,
            table_no: o.table_no,
            items_json: o.items_json || [],
            total: Number(o.total || 0),
            note: o.note,
            status: o.status,
          })),
          selectedKeys: splitSelectedKeys,
        });
        const selectedGrandTotal =
          selectedPlan.movedItems.length > 0
            ? calculateOrdersItemsTotal(selectedPlan.movedItems, restaurantConfig, menuItems)
            : 0;
        const evenShares = splitAmountEvenly(tableBillTotal, splitWays);

        return (
          <div
            onClick={() => setSplitBillModal(null)}
            className="fixed inset-0 z-[125] bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-150"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-t-3xl sm:rounded-3xl max-w-sm w-full border border-zinc-200 shadow-2xl p-5 space-y-4 max-h-[86vh] flex flex-col animate-in slide-in-from-bottom sm:zoom-in-95 duration-200"
            >
              <div className="flex items-center justify-between pb-2.5 border-b border-zinc-100 shrink-0">
                <div>
                  <h3 className="font-black text-[16px] text-zinc-900">
                    Split Bill · {splitBillModal.table.name}
                  </h3>
                  <p className="text-[11.5px] text-zinc-500 font-medium">
                    Table Total: <strong className="text-zinc-900">₹{tableBillTotal.toFixed(0)}</strong>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSplitBillModal(null)}
                  className="w-8 h-8 flex items-center justify-center rounded-full bg-zinc-100 hover:bg-zinc-200 text-zinc-500 cursor-pointer"
                >
                  <X size={15} />
                </button>
              </div>

              <div className="grid grid-cols-2 p-1 bg-zinc-100 rounded-xl shrink-0">
                <button
                  type="button"
                  onClick={() => setSplitMode('ITEM')}
                  className={`py-1.5 rounded-lg text-[12px] font-bold cursor-pointer transition-all ${
                    splitMode === 'ITEM' ? 'bg-white text-zinc-900 shadow-2xs' : 'text-zinc-500'
                  }`}
                >
                  By Item
                </button>
                <button
                  type="button"
                  onClick={() => setSplitMode('EQUAL')}
                  className={`py-1.5 rounded-lg text-[12px] font-bold cursor-pointer transition-all ${
                    splitMode === 'EQUAL' ? 'bg-white text-zinc-900 shadow-2xs' : 'text-zinc-500'
                  }`}
                >
                  Split Equally
                </button>
              </div>

              {splitMode === 'ITEM' ? (
                <>
                  <div className="overflow-y-auto slim-scrollbar space-y-1.5 flex-1">
                    {flatItems.map((fi) => {
                      const checked = splitSelectedKeys.has(fi.key);
                      return (
                        <button
                          key={fi.key}
                          type="button"
                          onClick={() => {
                            setSplitSelectedKeys((prev) => {
                              const next = new Set(prev);
                              if (next.has(fi.key)) next.delete(fi.key);
                              else next.add(fi.key);
                              return next;
                            });
                          }}
                          className={`w-full p-2.5 rounded-xl border flex items-center justify-between text-left cursor-pointer transition-colors ${
                            checked
                              ? 'border-[#E46254] bg-[#E46254]/5'
                              : 'border-zinc-200 bg-white hover:bg-zinc-50'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0 pr-2">
                            <span
                              className={`w-4 h-4 rounded-md border flex items-center justify-center shrink-0 ${
                                checked ? 'bg-[#E46254] border-[#E46254] text-white' : 'border-zinc-300 bg-white'
                              }`}
                            >
                              {checked && <Check size={11} strokeWidth={3} />}
                            </span>
                            <span className="text-[12.5px] font-semibold text-zinc-900 truncate">
                              {fi.qty}× {fi.name}
                            </span>
                          </div>
                          <span className="text-[12.5px] font-bold text-zinc-800 tabular-nums shrink-0">
                            ₹{(fi.price * fi.qty).toFixed(0)}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="pt-2 border-t border-zinc-100 space-y-2.5 shrink-0">
                    <div className="flex items-center justify-between text-[13px]">
                      <span className="text-zinc-500 font-medium">
                        Selected Share ({splitSelectedKeys.size} {splitSelectedKeys.size === 1 ? 'row' : 'rows'})
                      </span>
                      <span className="text-[17px] font-black text-zinc-950 tabular-nums">
                        ₹{selectedGrandTotal.toFixed(0)}
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-1.5">
                      <button
                        type="button"
                        disabled={detailActionLoading || selectedGrandTotal <= 0}
                        onClick={() => handleSettleSplitItems(splitBillModal.table, splitBillModal.orders, 'CASH')}
                        className="py-2.5 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-zinc-900 text-[11.5px] font-bold cursor-pointer disabled:opacity-40"
                      >
                        Settle Cash
                      </button>
                      <button
                        type="button"
                        disabled={detailActionLoading || selectedGrandTotal <= 0}
                        onClick={() => handleSettleSplitItems(splitBillModal.table, splitBillModal.orders, 'EDC')}
                        className="py-2.5 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-zinc-900 text-[11.5px] font-bold cursor-pointer disabled:opacity-40"
                      >
                        Card / EDC
                      </button>
                      <button
                        type="button"
                        disabled={detailActionLoading || selectedGrandTotal <= 0}
                        onClick={() => handleSettleSplitItems(splitBillModal.table, splitBillModal.orders, 'UPI_QR')}
                        className="py-2.5 rounded-xl bg-[#E46254] hover:bg-[#d04e41] text-white text-[11.5px] font-bold cursor-pointer disabled:opacity-40"
                      >
                        UPI Settled
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <div className="space-y-4 py-1">
                  <div className="flex items-center justify-between gap-2">
                    {[2, 3, 4, 5].map((w) => (
                      <button
                        key={w}
                        type="button"
                        onClick={() => setSplitWays(w)}
                        className={`flex-1 py-2.5 rounded-xl text-[13px] font-black border cursor-pointer transition-all ${
                          splitWays === w
                            ? 'bg-zinc-900 text-white border-zinc-900'
                            : 'bg-zinc-50 text-zinc-700 border-zinc-200'
                        }`}
                      >
                        ÷ {w}
                      </button>
                    ))}
                  </div>

                  <div className="p-4 rounded-2xl bg-zinc-50 border border-zinc-200 text-center space-y-1">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400 block">
                      Per Guest Share
                    </span>
                    <p className="text-[28px] font-black text-zinc-950 tabular-nums">
                      ₹{evenShares[0]?.toFixed(0)}
                    </p>
                    <p className="text-[11px] text-zinc-500">
                      {evenShares.map((amt, i) => `G${i + 1}: ₹${amt.toFixed(0)}`).join(' · ')}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      const shareAmt = evenShares[0] || tableBillTotal;
                      const ordersSnap = splitBillModal.orders;
                      const tName = splitBillModal.table.name;
                      setSplitBillModal(null);
                      setDynamicQrTable({
                        tableName: `${tName} (1/${splitWays} Share)`,
                        tableBill: shareAmt,
                        orders: ordersSnap,
                      });
                    }}
                    className="w-full py-3 rounded-2xl bg-[#E46254] hover:bg-[#d04e41] text-white font-bold text-[13px] flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <QrCode size={15} />
                    <span>Show ₹{evenShares[0]?.toFixed(0)} Split UPI QR</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        );
      })()}
    </div>
  );
}
