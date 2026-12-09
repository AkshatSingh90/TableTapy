"use client";

import React, { useState, useEffect, use, useMemo } from 'react';

import { createClient } from '@/utils/supabase/client';

import { Loader2, Check, Flame, Clock, Star, Camera, Receipt, Utensils, CheckCircle2, ChevronUp, Users, Sparkles as SparklesIcon, AlertCircle, Coins, ArrowRight, Bell } from 'lucide-react';

import { 

  MenuItem,

  MenuTemplate,

  ModifiersSheet, 

  CartSheet

} from "@/components/MenuTemplates";

import { HotelPortal } from "@/components/HotelPortal";

import { DigitalBillModal, PaymentLock } from "@/components/DigitalBillModal";

import { ThankYouCelebrationView, SettlementData } from "@/components/ThankYouCelebrationView";

import { TableUnlockModal } from "@/components/TableUnlockModal";

import { generateSessionId, extractSessionId, attachSessionToNote } from "@/utils/orderSession";

import { generateTablePin, getTableSessionSeed, normalizeTableIdentifier, resolveTablePinAndSeed } from "@/utils/tableSessionPin";

import { extractDishImageUrl, extractVariantsFromDescription } from "@/utils/menuItemVariants";

import { evaluateRestaurantAccount } from "@/utils/accountGate";

import {

  RestaurantConfig,

  TaxSettings,

  DEFAULT_RESTAURANT_CONFIG,

  DEFAULT_TAX_SETTINGS,

  parseConfigFromRestaurant,

  getStoredRestaurantConfig,

  saveRestaurantConfig,

  calculateBillTaxes,

} from "@/utils/tax";
import { SyncBus } from "@/utils/syncBus";
import { getOptimizedImageUrl } from "@/utils/imagekitUpload";

function readCookieValue(name: string): string | null {
  if (typeof document === 'undefined') return null;
  try {
    const encodedName = encodeURIComponent(name) + '=';
    const parts = document.cookie.split('; ');
    for (const part of parts) {
      if (part.startsWith(encodedName)) {
        return decodeURIComponent(part.slice(encodedName.length));
      }
    }
  } catch {}
  return null;
}

function writeSessionCookie(name: string, value: string, maxAgeSeconds = 12 * 60 * 60) {
  if (typeof document === 'undefined') return;
  try {
    document.cookie = `${encodeURIComponent(name)}=${encodeURIComponent(value)}; path=/; max-age=${maxAgeSeconds}; SameSite=Lax`;
  } catch {}
}

function removeSessionCookie(name: string) {
  if (typeof document === 'undefined') return;
  try {
    document.cookie = `${encodeURIComponent(name)}=; path=/; max-age=0; SameSite=Lax`;
  } catch {}
}



interface LoyaltyMilestone {

  id: string;

  minSpend: number;

  coinsEarned: number;

}



interface PromotionsConfig {

  loyaltyEnabled: boolean;

  coinValueInRupees: number;

  milestones: LoyaltyMilestone[];

  minOrderToRedeem: number;

  maxCoinsPerOrder: number;

  happyHourEnabled: boolean;

  happyHourDiscountPct: number;

  happyHourStartTime: string;

  happyHourEndTime: string;

  happyHourDays: string[];

  cartBoosterEnabled: boolean;

  cartBoosterMinSpend: number;

  cartBoosterDiscount: number;

}



const DEFAULT_PROMOTIONS_CONFIG: PromotionsConfig = {

  loyaltyEnabled: true,

  coinValueInRupees: 1.0,

  milestones: [

    { id: "m-1", minSpend: 200, coinsEarned: 2 },

    { id: "m-2", minSpend: 400, coinsEarned: 6 },

    { id: "m-3", minSpend: 800, coinsEarned: 12 },

    { id: "m-4", minSpend: 1500, coinsEarned: 25 },

  ],

  minOrderToRedeem: 800,

  maxCoinsPerOrder: 100,

  happyHourEnabled: true,

  happyHourDiscountPct: 20,

  happyHourStartTime: "15:30",

  happyHourEndTime: "18:30",

  happyHourDays: ["Mon", "Tue", "Wed", "Thu", "Fri"],

  cartBoosterEnabled: true,

  cartBoosterMinSpend: 1000,

  cartBoosterDiscount: 100,

};



function formatTime12h(timeStr: string): string {

  if (!timeStr) return "";

  const parts = timeStr.split(":");

  const h = parseInt(parts[0] || "0", 10);

  const m = parseInt(parts[1] || "0", 10);

  const period = h >= 12 ? "PM" : "AM";

  const hours12 = h % 12 || 12;

  const minutes = m < 10 ? `0${m}` : `${m}`;

  return `${hours12}:${minutes} ${period}`;

}



function getHappyHourStatus(config: PromotionsConfig) {

  if (!config || !config.happyHourEnabled) {

    return {

      isEnabled: false,

      isActive: false,

      discountPct: 0,

      startTimeDisplay: "",

      endTimeDisplay: "",

      isTodayScheduled: false,

      days: [] as string[]

    };

  }



  const now = new Date();

  const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

  const currentDay = dayNames[now.getDay()];

  const isTodayScheduled = !config.happyHourDays || config.happyHourDays.length === 0 || config.happyHourDays.includes(currentDay);



  const [startH, startM] = (config.happyHourStartTime || "15:30").split(":").map(Number);

  const [endH, endM] = (config.happyHourEndTime || "18:30").split(":").map(Number);



  const currentMinutes = now.getHours() * 60 + now.getMinutes();

  const startMinutes = (startH || 0) * 60 + (startM || 0);

  const endMinutes = (endH || 0) * 60 + (endM || 0);



  const isActive = isTodayScheduled && currentMinutes >= startMinutes && currentMinutes <= endMinutes;



  return {

    isEnabled: true,

    isActive,

    discountPct: config.happyHourDiscountPct || 20,

    startTimeDisplay: formatTime12h(config.happyHourStartTime || "15:30"),

    endTimeDisplay: formatTime12h(config.happyHourEndTime || "18:30"),

    isTodayScheduled,

    days: config.happyHourDays || []

  };

}



function buildSettlementSnapshot(

  orders: any[], 

  rest: any, 

  tableNo: string, 

  promotions: any, 

  storedCoinsBalance: number = 0,

  isPayer: boolean = true,

  payerPhone?: string,

  payerName?: string,

  taxSettings?: TaxSettings

): SettlementData {

  let subtotal = 0;

  const itemsMap = new Map<string, { name: string; count: number; price: number }>();

  

  (orders || []).forEach(ord => {

    (ord.items_json || []).forEach((entry: any) => {

      const name = entry?.item?.name || entry?.name || 'Dish Item';

      const count = Number(entry?.quantity || 1);

      const price = Number(entry?.price || entry?.item?.basePrice || 0);

      subtotal += price * count;

      const existing = itemsMap.get(name);

      if (existing) {

        existing.count += count;

      } else {

        itemsMap.set(name, { name, count, price });

      }

    });

  });



  const ordersSumTotal = (orders || []).reduce((sum, o) => sum + (Number(o.total) || 0), 0);

  if (subtotal === 0 && ordersSumTotal > 0) {

    subtotal = Number(ordersSumTotal.toFixed(2));

  }



  const effectiveTax: TaxSettings = taxSettings || (rest ? parseConfigFromRestaurant(rest).taxSettings : DEFAULT_TAX_SETTINGS);

  const billCalc = calculateBillTaxes({

    subtotal,

    isDineIn: true,

    settings: effectiveTax,

  });



  const grandTotal = ordersSumTotal > 0 && billCalc.grandTotal === 0 ? Number(ordersSumTotal.toFixed(2)) : billCalc.grandTotal;

  

  let earnedCoins = 0;

  if (promotions?.loyaltyEnabled !== false) {

    const milestones = promotions?.milestones || [];

    const sorted = [...milestones].sort((a: any, b: any) => b.minSpend - a.minSpend);

    const m = sorted.find((ms: any) => grandTotal >= ms.minSpend);

    earnedCoins = m ? m.coinsEarned : Math.max(0, Math.floor(grandTotal * 0.1));

  }



  const effectivePayerPhone = (payerPhone || orders.map(o => o.customer_phone).find(Boolean) || '').replace(/\D/g, '');

  const effectivePayerName = payerName || orders.map(o => o.customer_name).find(Boolean) || 'Table Guest';



  return {

    settledAt: Date.now(),

    tableNo,

    restaurantId: rest?.id || '',

    restaurantName: rest?.name || 'Restaurant',

    logoUrl: rest?.logo_url,

    grandTotal,

    subtotal,

    discount: 0,

    taxAmount: billCalc.totalGst,

    serviceChargeAmount: billCalc.serviceChargeAmount,

    cgstAmount: billCalc.cgstAmount,

    sgstAmount: billCalc.sgstAmount,

    effectiveCgstRate: billCalc.effectiveCgstRate,

    effectiveSgstRate: billCalc.effectiveSgstRate,

    isComposition: billCalc.isComposition,

    isInclusive: billCalc.isInclusive,

    earnedCoins,

    totalCoins: isPayer ? (storedCoinsBalance + earnedCoins) : storedCoinsBalance,

    previousCoins: storedCoinsBalance,

    isPayer,

    payerName: effectivePayerName,

    payerPhone: effectivePayerPhone,

    customerPhone: effectivePayerPhone,

    customerName: effectivePayerName,

    items: Array.from(itemsMap.values()),

    invoiceNumber: `INV-${Date.now().toString().slice(-6)}`,

    upiId: rest?.upi_id || rest?.upi_vpa || effectiveTax.upiId

  };

}



export default function CustomerMenuPage({ params }: { params: Promise<{ domain: string, locationCode: string }> }) {

  const resolvedParams = use(params);

  const domain = resolvedParams.domain;

  const locationCode = resolvedParams.locationCode;

  

  const supabase = createClient();

  const [loading, setLoading] = useState(true);

  const [businessType, setBusinessType] = useState('RESTAURANT');

  const [error, setError] = useState<string | null>(null);



  // Shared data

  const [restData, setRestData] = useState<any>(null);

  const [locationName, setLocationName] = useState<string>('');

  const [locationId, setLocationId] = useState<string>('');

  const locationIdRef = React.useRef<string>('');

  const [allItems, setAllItems] = useState<any[]>([]);



  // Restaurant-only state

  const [theme, setTheme] = useState<any>({});

  const [items, setItems] = useState<MenuItem[]>([]);

  const [categories, setCategories] = useState<string[]>(['ALL']);



  // Promotions and Badges State

  const [promotionsConfig, setPromotionsConfig] = useState<PromotionsConfig>(DEFAULT_PROMOTIONS_CONFIG);

  const [dishBadges, setDishBadges] = useState<Record<string, string>>({});

  const [customerCoinsBalance, setCustomerCoinsBalance] = useState<number>(0);



  const happyHourInfo = useMemo(() => {

    return getHappyHourStatus(promotionsConfig);

  }, [promotionsConfig]);

  

  // Real-time Collaborative Cart State

  const [selectedItem, setSelectedItem] = useState<MenuItem | null>(null);

  const [isCartOpen, setIsCartOpen] = useState(false);

  const [cart, setCart] = useState<{ item: MenuItem; price: number }[]>([]);



  // Persistent Shared Running Table Orders (Synced via Supabase)

  const [tableOrders, setTableOrders] = useState<any[]>([]);

  const [isBillModalOpen, setIsBillModalOpen] = useState(false);

  const [orderToast, setOrderToast] = useState<string | null>(null);

  const [syncToast, setSyncToast] = useState<string | null>(null);

  const [activeGuestsCount, setActiveGuestsCount] = useState<number>(1);

  const [guestAlertModal, setGuestAlertModal] = useState<{ title: string; message: string } | null>(null);

  const [settlementSnapshot, setSettlementSnapshot] = useState<SettlementData | null>(null);



  // Restaurant Full Configuration (Synced from Supabase)

  const [restaurantConfig, setRestaurantConfig] = useState<RestaurantConfig>(DEFAULT_RESTAURANT_CONFIG);

  const restaurantConfigRef = React.useRef<RestaurantConfig>(DEFAULT_RESTAURANT_CONFIG);

  useEffect(() => {

    restaurantConfigRef.current = restaurantConfig;

  }, [restaurantConfig]);



  // Table 4-Digit Safety PIN and Customer Identity

  const [customerName, setCustomerName] = useState<string>('');

  const [customerPhone, setCustomerPhone] = useState<string>('');

  const [isTableUnlocked, setIsTableUnlocked] = useState<boolean>(true);

  const [tableSessionPin, setTableSessionPin] = useState<string>('');



  // Concurrency Payment Lock for Multi-Guest Tables

  const [activePaymentLock, setActivePaymentLock] = useState<PaymentLock | null>(null);

  const activePaymentLockRef = React.useRef<PaymentLock | null>(null);

  useEffect(() => {

    activePaymentLockRef.current = activePaymentLock;

  }, [activePaymentLock]);



  // Restaurant Billing Mode: 'STAFF_ASSISTED' (Koi Resto-Bar flow) or 'SELF_PAY' (Guest In-App)

  const [billingMode, setBillingMode] = useState<'STAFF_ASSISTED' | 'SELF_PAY'>('STAFF_ASSISTED');

  const [isWaiterCalled, setIsWaiterCalled] = useState(false);



  const handleCallWaiter = async () => {

    if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate([40, 60, 40]);

    setIsWaiterCalled(true);



    const targetRestId = restDataRef.current?.id;

    const payload = {

      tableNo: locationName,

      tableName: locationName,

      locationId: locationIdRef.current || locationId || '',

      customerName: customerName || 'Table Guest',

      customerPhone: customerPhone || '',

      timestamp: Date.now()

    };



    let delivered = false;



    // 1. Broadcast on per-table channel (if connected)

    if (channelRef.current) {

      try {

        const res = await channelRef.current.send({

          type: 'broadcast',

          event: 'call_waiter',

          payload

        });

        if (res === 'ok') delivered = true;

      } catch {}

    }



    // 2. Broadcast directly to restaurant-wide Captain stream

    if (targetRestId) {

      try {

        const capStreamTopic = `captain_stream_${targetRestId}`;

        const capCh = supabase.channel(capStreamTopic, {

          config: { broadcast: { ack: true, self: false } }

        });

        const capSent = await new Promise<boolean>((resolve) => {

          const timeout = setTimeout(() => {

            try { supabase.removeChannel(capCh); } catch {}

            resolve(false);

          }, 4000);

          capCh.subscribe(async (status: string) => {

            if (status === 'SUBSCRIBED') {

              try {

                const sendRes = await capCh.send({

                  type: 'broadcast',

                  event: 'call_waiter',

                  payload

                });

                clearTimeout(timeout);

                setTimeout(() => {

                  try { supabase.removeChannel(capCh); } catch {}

                }, 600);

                resolve(sendRes === 'ok');

              } catch {

                clearTimeout(timeout);

                try { supabase.removeChannel(capCh); } catch {}

                resolve(false);

              }

            } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {

              clearTimeout(timeout);

              try { supabase.removeChannel(capCh); } catch {}

              resolve(false);

            }

          });

        });

        if (capSent) delivered = true;

      } catch {}

    }



    if (delivered) {

      setOrderToast(`🛎️ Staff notified! A captain is heading to Table ${locationName}.`);

    } else {

      setIsWaiterCalled(false);

      setOrderToast(`⚠️ Could not reach staff terminal. Please check your connection or signal a nearby captain.`);

    }

    setTimeout(() => setOrderToast(null), 5000);



    if (delivered) {

      setTimeout(() => {

        setIsWaiterCalled(false);

      }, 30000);

    }

  };



  useEffect(() => {

    if (typeof window === 'undefined') return;

    const restId = restData?.id || theme?.id;

    const savedMode = (restId ? localStorage.getItem(`tabletapy_billing_mode_${restId}`) : null) || localStorage.getItem('tabletapy_billing_mode_default');

    if (savedMode === 'SELF_PAY' || savedMode === 'STAFF_ASSISTED') {

      setBillingMode(savedMode);

    }

  }, [restData?.id, theme?.id]);



  // Sync customer coins balance with identified table phone number

  useEffect(() => {

    const phone = tableOrders[0]?.customer_phone;

    if (phone && restData?.id) {

      const cleanPhone = phone.replace(/\D/g, '');

      const stored = localStorage.getItem(`tabletapy_customer_coins_${restData.id}_${cleanPhone}`);

      setCustomerCoinsBalance(stored ? Number(stored) || 0 : 0);

    } else {

      setCustomerCoinsBalance(0);

    }

  }, [tableOrders, restData?.id]);



  // When table is settling (cash requested or UPI verification pending), lock to full-screen Thank You / Settlement

  useEffect(() => {

    const isSettling = tableOrders.some(

      o => o.payment_status === 'CASH_REQUESTED' || o.payment_status === 'UPI_VERIFICATION_PENDING'

    );

    if (isSettling) {

      setIsBillModalOpen(true);

    }

  }, [tableOrders]);



  // Real-time channel and client identity refs

  const channelRef = React.useRef<any>(null);

  const localBcRef = React.useRef<BroadcastChannel | null>(null);

  const cartRef = React.useRef<{ item: MenuItem; price: number }[]>([]);

  const clientIdRef = React.useRef<string>('');

  const restDataRef = React.useRef<any>(null);

  const locationNameRef = React.useRef<string>('');



  // Keep cartRef in sync with cart state

  useEffect(() => {

    cartRef.current = cart;

  }, [cart]);



  const tableOrdersRef = React.useRef<any[]>([]);

  const lastActiveOrdersRef = React.useRef<any[]>([]);

  const promotionsConfigRef = React.useRef<any>(promotionsConfig);

  const customerCoinsBalanceRef = React.useRef<number>(customerCoinsBalance);



  useEffect(() => {

    restDataRef.current = restData;

  }, [restData]);



  useEffect(() => {

    locationNameRef.current = locationName;

  }, [locationName]);



  useEffect(() => {

    tableOrdersRef.current = tableOrders;

    if (tableOrders.length > 0) {

      lastActiveOrdersRef.current = tableOrders;

    }

  }, [tableOrders]);



  useEffect(() => {

    promotionsConfigRef.current = promotionsConfig;

  }, [promotionsConfig]);



  useEffect(() => {

    customerCoinsBalanceRef.current = customerCoinsBalance;

  }, [customerCoinsBalance]);



  // Dismiss sync toast automatically

  useEffect(() => {

    if (!syncToast) return;

    const t = setTimeout(() => setSyncToast(null), 3200);

    return () => clearTimeout(t);

  }, [syncToast]);



  // Strip one-time QR query params (?scan=true, ?s=...) so in-browser refreshes stay clean

  useEffect(() => {

    if (typeof window !== 'undefined' && window.history?.replaceState) {

      try {

        const currentUrl = new URL(window.location.href);

        if (currentUrl.searchParams.has('scan') || currentUrl.searchParams.has('s')) {

          currentUrl.searchParams.delete('scan');

          currentUrl.searchParams.delete('s');

          const newSearch = currentUrl.searchParams.toString();

          const cleanUrl = currentUrl.pathname + (newSearch ? `?${newSearch}` : '');

          window.history.replaceState({}, '', cleanUrl);

        }

      } catch {}

    }

  }, []);



  // Real-time collaborative cart receiver (shared across BroadcastChannel, storage events, and Supabase Realtime)

  const applyIncomingCart = React.useCallback((payload: any) => {

    if (!payload || payload.senderId === clientIdRef.current) return;

    

    if (payload.action === 'order_placed') {

      setCart([]);

      cartRef.current = [];

      setIsCartOpen(false);

      setSyncToast(`Table guest sent order to kitchen!`);

      try {

        const rId = restDataRef.current?.id;

        const lName = locationNameRef.current;

        if (rId && lName) {

          localStorage.removeItem(`tabletapy_cart_${rId}_${lName}`);

        }

      } catch {}

      return;

    }



    const incomingCart = Array.isArray(payload.cart) ? payload.cart : [];

    

    // Fast check: if cart is already identical, do not trigger re-render

    const curCart = cartRef.current;

    if (

      incomingCart.length === curCart.length &&

      JSON.stringify(incomingCart) === JSON.stringify(curCart)

    ) {

      return;

    }



    setCart(incomingCart);

    cartRef.current = incomingCart;



    // Cache to local storage

    try {

      const rId = restDataRef.current?.id;

      const lName = locationNameRef.current;

      if (rId && lName) {

        if (incomingCart.length === 0) {

          localStorage.removeItem(`tabletapy_cart_${rId}_${lName}`);

        } else {

          localStorage.setItem(`tabletapy_cart_${rId}_${lName}`, JSON.stringify(incomingCart));

        }

      }

    } catch {}



    // Immediate user-friendly toast notification

    if (payload.action === 'guest_joined' && payload.senderName) {

      setSyncToast(`${payload.senderName} connected to Table ${locationNameRef.current || 'your table'}!`);

      return;

    }



    if (payload.action === 'add' && payload.itemName) {

      setSyncToast(`${payload.senderName || 'Table guest'} added ${payload.itemName}`);

    } else if (payload.action === 'remove' && payload.itemName) {

      setSyncToast(`${payload.senderName || 'Table guest'} removed ${payload.itemName}`);

    } else if (payload.action === 'clear') {

      setSyncToast(`Table cart cleared`);

    }

  }, []);



  // Synchronize cart and config across browser tabs via storage & window events

  useEffect(() => {

    if (!restData?.id || !locationName) return;

    const cartKey = `tabletapy_cart_${restData.id}_${locationName}`;



    const handleStorageChange = (e: StorageEvent) => {

      if (e.key === cartKey) {

        try {

          const incoming = e.newValue ? JSON.parse(e.newValue) : [];

          if (Array.isArray(incoming)) {

            const curCart = cartRef.current;

            if (incoming.length !== curCart.length || JSON.stringify(incoming) !== JSON.stringify(curCart)) {

              setCart(incoming);

              cartRef.current = incoming;

            }

          }

        } catch {}

      }

      if (e.key && (e.key.includes('tabletapy_full_config') || e.key.includes('tabletapy_tax_settings'))) {

        const stored = getStoredRestaurantConfig(restData?.id);

        setRestaurantConfig(stored);

        restaurantConfigRef.current = stored;

        if (stored.billingMode) setBillingMode(stored.billingMode);

      }

    };



    const handleConfigEvent = (e: any) => {

      if (e.detail?.config) {

        const cfg = e.detail.config;

        setRestaurantConfig(cfg);

        restaurantConfigRef.current = cfg;

        if (cfg.billingMode) setBillingMode(cfg.billingMode);

      }

    };



    window.addEventListener('storage', handleStorageChange);

    window.addEventListener('tabletapy_config_updated', handleConfigEvent);

    return () => {

      window.removeEventListener('storage', handleStorageChange);

      window.removeEventListener('tabletapy_config_updated', handleConfigEvent);

    };

  }, [restData?.id, locationName]);



  // Load initial restaurant, table, and active running table orders

  useEffect(() => {

    // Generate or retrieve persistent unique client session ID for this device (survives refresh, tab close, and QR rescan)

    let clientSessionId = '';

    if (typeof window !== 'undefined') {

      try {

        clientSessionId =

          localStorage.getItem('tabletapy_client_session_id') ||

          sessionStorage.getItem('tabletapy_client_session_id') ||

          readCookieValue('tabletapy_client_session_id') ||

          '';

        if (!clientSessionId) {

          clientSessionId = 'cli_' + Math.random().toString(36).substring(2, 9) + '_' + Date.now().toString(36);

        }

        localStorage.setItem('tabletapy_client_session_id', clientSessionId);

        writeSessionCookie('tabletapy_client_session_id', clientSessionId, 30 * 24 * 60 * 60);

      } catch {

        clientSessionId = 'cli_' + Math.random().toString(36).substring(2, 9) + '_' + Date.now().toString(36);

      }

    }

    clientIdRef.current = clientSessionId;



    let activeChannel: any = null;

    let configGlobalChannel: any = null;

    let configScopedChannel: any = null;



    async function loadData() {

      try {

        let rest: any = null;

        let loc: any = null;

        let cachedMenuRows: any[] | null = null;



        const cleanDomain = (domain || '')
          .replace('.localhost:3000', '')
          .replace('.tabletapy.in', '')
          .replace('.tabletapy.online', '')
          .replace('.tabletapy.com', '')
          .trim();

        // 0. Fast edge-cached single fetch for restaurant theme + location + active menu
        if (locationCode && typeof navigator !== 'undefined' && navigator.onLine) {
          try {
            const cacheRes = await fetch(
              `/api/public/menu?domain=${encodeURIComponent(cleanDomain || 'direct')}&locationCode=${encodeURIComponent(locationCode)}`
            );
            if (cacheRes.ok) {
              const cachedPayload = await cacheRes.json();
              if (cachedPayload?.restaurant && cachedPayload?.location) {
                rest = cachedPayload.restaurant;
                loc = cachedPayload.location;
                cachedMenuRows = Array.isArray(cachedPayload.menuItems)
                  ? cachedPayload.menuItems
                  : [];
              }
            }
          } catch {
            // Silently fall back to direct Supabase fetch below
          }
        }

        // 1. Direct fallback: fetch restaurant by domain slug if cleanDomain is valid
        if ((!rest || !loc) && cleanDomain && cleanDomain !== 'localhost' && cleanDomain !== 'direct') {

          const { data: r } = await supabase.from('restaurants').select('*').eq('slug', cleanDomain).maybeSingle();

          if (r) {

            rest = r;

            const { data: l } = await supabase.from('locations').select('*').eq('restaurant_id', rest.id).eq('secure_code', locationCode).maybeSingle();

            if (l) loc = l;

          }

        }



        // 2. Direct fallback: look up location by secure_code directly

        if (!loc) {

          const { data: l } = await supabase.from('locations').select('*').eq('secure_code', locationCode).maybeSingle();

          if (l) {

            loc = l;

            const { data: r } = await supabase.from('restaurants').select('*').eq('id', l.restaurant_id).maybeSingle();

            if (r) rest = r;

          }

        }



        if (!rest || !loc) {

          setError("Invalid QR Code: Table or Menu not found.");

          setLoading(false);

          return;

        }



        const acctGate = evaluateRestaurantAccount(rest);

        if (acctGate.isLocked) {

          setError("Online ordering is temporarily paused for this restaurant. Please order directly with a staff member.");

          setLoading(false);

          return;

        }

        

        setLocationName(loc.name);

        setLocationId(loc.id);

        locationIdRef.current = loc.id;



        const bType = rest.business_type || 'RESTAURANT';

        setBusinessType(bType);

        setRestData(rest);



        // Parse full restaurant configuration from Supabase + Local storage sync

        const storedCfg = getStoredRestaurantConfig(rest.id);

        let parsedCfg: RestaurantConfig;

        if (rest?.bg_image) {

          const cloudCfg = parseConfigFromRestaurant(rest);

          parsedCfg = {

            ...DEFAULT_RESTAURANT_CONFIG,

            ...storedCfg,

            ...cloudCfg,

            taxSettings: {

              ...DEFAULT_TAX_SETTINGS,

              ...cloudCfg.taxSettings,

              upiId: cloudCfg.upiId || rest.upi_id || rest.upi_vpa || ''

            },

            upiId: cloudCfg.upiId || rest.upi_id || rest.upi_vpa || ''

          };

          saveRestaurantConfig(parsedCfg, rest.id);

        } else {

          parsedCfg = storedCfg;

        }



        setRestaurantConfig(parsedCfg);

        restaurantConfigRef.current = parsedCfg;

        if (parsedCfg.billingMode) {

          setBillingMode(parsedCfg.billingMode);

        }



        // Load local cart cache if present

        try {

          const cached = localStorage.getItem(`tabletapy_cart_${rest.id}_${loc.name}`);

          if (cached) {

            const parsed = JSON.parse(cached);

            if (Array.isArray(parsed) && parsed.length > 0) {

              setCart(parsed);

              cartRef.current = parsed;

            }

          }

        } catch {}



        // 3. Check for active running table orders (Shared Table State)

        const { data: activeOrders } = await supabase

          .from('orders')

          .select('id, restaurant_id, table_no, items_json, total, status, payment_status, payment_method, customer_name, customer_phone, note, discount_amount, created_at')

          .eq('restaurant_id', rest.id)

          .ilike('table_no', loc.name)

          .neq('status', 'CANCELLED')

          .or('payment_status.is.null,payment_status.neq.PAID')

          .order('created_at', { ascending: true });



        const validActive = activeOrders ? activeOrders.filter(o => o.payment_status !== 'PAID' && o.status !== 'CANCELLED') : [];

        if (validActive.length > 0) {

          // Live active dining session in progress: clear old settlement snapshot!

          setSettlementSnapshot(null);

          try {

            localStorage.removeItem(`tabletapy_settlement_${rest.id}_${loc.name}`);

          } catch {}

          setTableOrders(validActive);

        } else {

          setTableOrders([]);

        }



        // 3b. Fetch latest settled order specifically for this table & compute active Table PIN

        const { data: settledOrders } = await supabase

          .from('orders')

          .select('id, table_no, created_at, payment_status')

          .eq('restaurant_id', rest.id)

          .eq('payment_status', 'PAID')

          .ilike('table_no', loc.name)

          .order('created_at', { ascending: false })

          .limit(5);



        const normLoc = normalizeTableIdentifier(loc.name);

        const tableSettled = (settledOrders || []).filter((o: any) => normalizeTableIdentifier(o.table_no) === normLoc);

        const { pin: expectedPin, seed: sessionSeed } = resolveTablePinAndSeed(loc.name, validActive, tableSettled);

        setTableSessionPin(expectedPin);

        console.log(`[Table Security] Table: "${loc.name}" (${normLoc}) -> Active PIN: ${expectedPin} (Seed: ${sessionSeed})`);



        const cleanTable = (loc.name || '').toLowerCase().trim().replace(/[^a-z0-9]/g, '');

        const unlockStorageKey = `tabletapy_unlock_${rest.id}_${cleanTable}`;

        const settlementStorageKey = `tabletapy_settlement_${rest.id}_${cleanTable}`;

        const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours



        const readPersistedUnlock = (): { name: string; phone: string; pin: string; unlockedAt?: number } | null => {

          try {

            const raw =

              localStorage.getItem(unlockStorageKey) ||

              sessionStorage.getItem(unlockStorageKey) ||

              readCookieValue(unlockStorageKey);

            if (!raw) return null;

            const parsed = JSON.parse(raw);

            if (!parsed || typeof parsed !== 'object') return null;

            const ageOk = !parsed.unlockedAt || (Date.now() - Number(parsed.unlockedAt)) < SESSION_TTL_MS;

            if (!ageOk || String(parsed.pin) !== String(expectedPin)) {

              return null;

            }

            // Refresh localStorage + cookie copy cleanly across browser contexts

            const refreshed = JSON.stringify({ ...parsed, unlockedAt: parsed.unlockedAt || Date.now() });

            localStorage.setItem(unlockStorageKey, refreshed);

            writeSessionCookie(unlockStorageKey, refreshed);

            return parsed;

          } catch {

            return null;

          }

        };



        const clearStaleTableSession = () => {

          try {

            localStorage.removeItem(unlockStorageKey);

            sessionStorage.removeItem(unlockStorageKey);

            removeSessionCookie(unlockStorageKey);

            localStorage.removeItem(settlementStorageKey);

            sessionStorage.removeItem(settlementStorageKey);

            localStorage.removeItem(`tabletapy_cart_${rest.id}_${loc.name}`);

          } catch {}

          setCart([]);

          cartRef.current = [];

        };



        if (validActive.length > 0) {

          // ─── CASE A: TABLE IS ACTIVELY RUNNING ───

          // Clear any old settlement receipt view

          setSettlementSnapshot(null);

          try {

            localStorage.removeItem(settlementStorageKey);

            sessionStorage.removeItem(settlementStorageKey);

          } catch {}



          // Check if guest on this device already unlocked this active table session (survives refresh, tab close & QR rescan)

          const validUnlock = readPersistedUnlock();

          if (validUnlock) {

            if (validUnlock.name) setCustomerName(validUnlock.name);

            if (validUnlock.phone) setCustomerPhone(validUnlock.phone);

            setIsTableUnlocked(true);

          } else {

            clearStaleTableSession();

            setIsTableUnlocked(false);

          }

        } else {

          // ─── CASE B: TABLE IS SETTLED / VACANT ───

          // Refreshing or re-scanning after settlement always starts fresh on the menu

          setSettlementSnapshot(null);

          try {

            localStorage.removeItem(settlementStorageKey);

            sessionStorage.removeItem(settlementStorageKey);

          } catch {}



          const validUnlock = readPersistedUnlock();

          if (validUnlock) {

            if (validUnlock.name) setCustomerName(validUnlock.name);

            if (validUnlock.phone) setCustomerPhone(validUnlock.phone);

            setIsTableUnlocked(true);

          } else {

            clearStaleTableSession();

            setIsTableUnlocked(false);

          }

        }



        // If Open Menu mode is active, bypass PIN lock completely!

        if (parsedCfg.qrOrderMode === 'OPEN_STAFF_APPROVAL') {

          setIsTableUnlocked(true);

        }



        // 4. Setup SHARED Realtime Channel for this Table (Collaborative Cart + Orders + Presence)

        try {

          const cleanTable = (loc.name || '').toLowerCase().trim().replace(/[^a-z0-9]/g, '');

          const sharedChannelName = `table_session_${rest.id}_${cleanTable}`;



          // Local 0ms cross-tab broadcast bus

          const bcChannelName = `tabletapy_bc_${rest.id}_${cleanTable}`;

          if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {

            try {

              if (localBcRef.current) {

                localBcRef.current.close();

              }

              const bc = new BroadcastChannel(bcChannelName);

              localBcRef.current = bc;

              bc.onmessage = (event) => {

                if (!event.data) return;

                if (event.data.action === 'table_unlocked') {

                  if (event.data.name) setCustomerName(event.data.name);

                  if (event.data.phone) setCustomerPhone(event.data.phone);

                  setIsTableUnlocked(true);

                  return;

                }

                applyIncomingCart(event.data);

              };

            } catch (bcErr) {

              console.warn("BroadcastChannel initialization notice:", bcErr);

            }

          }



          const existingCh = supabase.getChannels().find(c => c.topic === `realtime:${sharedChannelName}` || c.topic === sharedChannelName);

          if (existingCh) {

            try {

              existingCh.untrack();

            } catch {}

            await supabase.removeChannel(existingCh);

          }



          activeChannel = supabase.channel(sharedChannelName, {

            config: {

              broadcast: { ack: false, self: false },

              presence: { key: clientIdRef.current || 'guest' }

            }

          });

          channelRef.current = activeChannel;



          activeChannel

            // Listen for DB order state changes

            .on(

              'postgres_changes',

              {

                event: '*',

                schema: 'public',

                table: 'orders',

                filter: `restaurant_id=eq.${rest.id}`

              },

              (payload: any) => {

                const record = (payload.new || payload.old) as any;

                const normalize = (s: string) => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

                if (record && normalize(record.table_no) === normalize(loc.name)) {

                  // If order was marked PAID, immediately build settlement snapshot and transition to thank you!

                  if (payload.new && payload.new.payment_status === 'PAID') {

                    const candidateOrders = tableOrdersRef.current.length > 0 

                      ? tableOrdersRef.current 

                      : lastActiveOrdersRef.current;

                    if (candidateOrders && candidateOrders.length > 0) {

                      const cleanMyPhone = customerPhone ? customerPhone.replace(/\D/g, '') : '';

                      const recordPayerPhone = (payload.new?.customer_phone || '').replace(/\D/g, '');

                      const isPayer = Boolean(

                        (activePaymentLockRef.current && activePaymentLockRef.current.lockedByClientId === clientIdRef.current) ||

                        (cleanMyPhone && recordPayerPhone && cleanMyPhone === recordPayerPhone)

                      );

                      const resolvedPayerPhone = recordPayerPhone || (activePaymentLockRef.current?.payerPhone || '').replace(/\D/g, '') || cleanMyPhone;

                      const resolvedPayerName = payload.new?.customer_name || activePaymentLockRef.current?.payerName || candidateOrders[0]?.customer_name || 'Table Guest';



                      const snapshot = buildSettlementSnapshot(

                        candidateOrders, 

                        rest, 

                        loc.name, 

                        promotionsConfigRef.current, 

                        customerCoinsBalanceRef.current,

                        isPayer,

                        resolvedPayerPhone,

                        resolvedPayerName,

                        restaurantConfigRef.current?.taxSettings

                      );



                      if (isPayer && cleanMyPhone.length === 10 && rest?.id) {

                        const newTotal = customerCoinsBalanceRef.current + (snapshot.earnedCoins || 0);

                        localStorage.setItem(`tabletapy_customer_coins_${rest.id}_${cleanMyPhone}`, newTotal.toString());

                        setCustomerCoinsBalance(newTotal);

                      }



                      setSettlementSnapshot(snapshot);

                    }

                    try {

                      const cleanTable = (loc.name || '').toLowerCase().trim().replace(/[^a-z0-9]/g, '');

                      const key = `tabletapy_unlock_${rest.id}_${cleanTable}`;

                      localStorage.removeItem(key);

                      sessionStorage.removeItem(key);

                      removeSessionCookie(key);

                      localStorage.removeItem(`tabletapy_cart_${rest.id}_${loc.name}`);

                    } catch {}

                    setActivePaymentLock(null);

                    activePaymentLockRef.current = null;

                    setTableOrders([]);

                    setCart([]);

                    cartRef.current = [];

                    setIsBillModalOpen(false);

                    setIsTableUnlocked(false);

                    return;

                  }



                  if (payload.eventType === 'DELETE' || (payload.new && payload.new.status === 'CANCELLED')) {

                    const removedId = payload.new?.id || payload.old?.id;

                    if (removedId) {

                      setTableOrders(prev => prev.filter(o => o.id !== removedId));

                    }

                    return;

                  }

                  // Patch active table orders directly from Realtime payload (avoids full table re-query on every phone)
                  if (payload.new && payload.new.payment_status !== 'PAID' && payload.new.status !== 'CANCELLED') {

                    setTableOrders(prev => {

                      const nextMap = new Map(prev.map(o => [o.id, o]));

                      nextMap.set(payload.new.id, payload.new);

                      return Array.from(nextMap.values()).sort(

                        (a: any, b: any) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()

                      );

                    });

                  }

                }

              }

            )

            // Listen for Food Ready broadcast from kitchen

            .on('broadcast', { event: 'food_ready' }, () => {

              const sinceIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

              supabase

                .from('orders')

                .select('id, restaurant_id, table_no, items_json, total, status, payment_status, payment_method, customer_name, customer_phone, note, discount_amount, created_at')

                .eq('restaurant_id', rest.id)

                .ilike('table_no', loc.name)

                .neq('status', 'CANCELLED')

                .neq('payment_status', 'PAID')

                .gte('created_at', sinceIso)

                .order('created_at', { ascending: true })

                .limit(20)

                .then(({ data }) => {

                  const valid = (data || []).filter(o => o.payment_status !== 'PAID' && o.status !== 'CANCELLED');

                  setTableOrders(valid);

                });

              setSyncToast('Your order has been plated and will be served shortly!');

            })

            // Concurrency: Table payment lock acquired by a guest

            .on('broadcast', { event: 'payment_lock_acquired' }, ({ payload }: any) => {

              if (!payload) return;

              if (payload.lockedByClientId !== clientIdRef.current) {

                setActivePaymentLock(payload);

                setSyncToast(`${payload.payerName || 'Table guest'} is currently paying the bill`);

              }

            })

            // Concurrency: Table payment lock released (user backed out or cancelled)

            .on('broadcast', { event: 'payment_lock_released' }, ({ payload }: any) => {

              setActivePaymentLock(null);

              activePaymentLockRef.current = null;

              setSyncToast('Payment hold released. You can now settle the bill.');

            })

            // Listen for Payment Confirmed broadcast from staff / captain

            .on('broadcast', { event: 'payment_confirmed' }, async ({ payload }: any) => {

              let candidateOrders = tableOrdersRef.current.length > 0 

                ? tableOrdersRef.current 

                : lastActiveOrdersRef.current;



              if (!candidateOrders || candidateOrders.length === 0) {

                try {

                  const { data: recent } = await supabase

                    .from('orders')

                    .select('*')

                    .eq('restaurant_id', rest.id)

                    .ilike('table_no', loc.name)

                    .neq('status', 'CANCELLED')

                    .order('created_at', { ascending: false })

                    .limit(10);

                  candidateOrders = recent || [];

                } catch {}

              }



              const cleanMyPhone = customerPhone ? customerPhone.replace(/\D/g, '') : '';

              const payloadPayerPhone = (payload?.payerPhone || '').replace(/\D/g, '');

              const lockPayerPhone = (activePaymentLockRef.current?.payerPhone || '').replace(/\D/g, '');

              const orderPayerPhone = (candidateOrders[0]?.customer_phone || '').replace(/\D/g, '');



              const isPayer = Boolean(

                (activePaymentLockRef.current && activePaymentLockRef.current.lockedByClientId === clientIdRef.current) ||

                (cleanMyPhone && payloadPayerPhone && cleanMyPhone === payloadPayerPhone) ||

                (cleanMyPhone && lockPayerPhone && cleanMyPhone === lockPayerPhone) ||

                (cleanMyPhone && orderPayerPhone && cleanMyPhone === orderPayerPhone)

              );



              const resolvedPayerPhone = payloadPayerPhone || lockPayerPhone || orderPayerPhone || cleanMyPhone;

              const resolvedPayerName = payload?.payerName || activePaymentLockRef.current?.payerName || candidateOrders[0]?.customer_name || 'Table Guest';



              if (candidateOrders && candidateOrders.length > 0) {

                const snapshot = buildSettlementSnapshot(

                  candidateOrders, 

                  rest, 

                  loc.name, 

                  promotionsConfigRef.current, 

                  customerCoinsBalanceRef.current,

                  isPayer,

                  resolvedPayerPhone,

                  resolvedPayerName,

                  restaurantConfigRef.current?.taxSettings

                );



                // ONLY credit loyalty stars in localStorage if THIS device was the payer!

                if (isPayer && cleanMyPhone.length === 10 && rest?.id) {

                  const newTotal = customerCoinsBalanceRef.current + (snapshot.earnedCoins || 0);

                  localStorage.setItem(`tabletapy_customer_coins_${rest.id}_${cleanMyPhone}`, newTotal.toString());

                  setCustomerCoinsBalance(newTotal);

                }



                setSettlementSnapshot(snapshot);

                try {

                  const cleanTable = (loc.name || '').toLowerCase().trim().replace(/[^a-z0-9]/g, '');

                  const key = `tabletapy_unlock_${rest.id}_${cleanTable}`;

                  localStorage.removeItem(key);

                  sessionStorage.removeItem(key);

                  removeSessionCookie(key);

                  localStorage.removeItem(`tabletapy_cart_${rest.id}_${loc.name}`);

                } catch {}

              }

              setActivePaymentLock(null);

              activePaymentLockRef.current = null;

              setIsBillModalOpen(false);

              setIsCartOpen(false);

            })

            // Listen for Table Cleared broadcast from staff / captain

            .on('broadcast', { event: 'table_cleared' }, async ({ payload }: any) => {

              let candidateOrders = tableOrdersRef.current.length > 0 

                ? tableOrdersRef.current 

                : lastActiveOrdersRef.current;



              if (!candidateOrders || candidateOrders.length === 0) {

                try {

                  const { data: recent } = await supabase

                    .from('orders')

                    .select('*')

                    .eq('restaurant_id', rest.id)

                    .ilike('table_no', loc.name)

                    .neq('status', 'CANCELLED')

                    .order('created_at', { ascending: false })

                    .limit(10);

                  candidateOrders = recent || [];

                } catch {}

              }



              const cleanMyPhone = customerPhone ? customerPhone.replace(/\D/g, '') : '';

              const payloadPayerPhone = (payload?.payerPhone || '').replace(/\D/g, '');

              const lockPayerPhone = (activePaymentLockRef.current?.payerPhone || '').replace(/\D/g, '');

              const orderPayerPhone = (candidateOrders[0]?.customer_phone || '').replace(/\D/g, '');



              const isPayer = Boolean(

                (activePaymentLockRef.current && activePaymentLockRef.current.lockedByClientId === clientIdRef.current) ||

                (cleanMyPhone && payloadPayerPhone && cleanMyPhone === payloadPayerPhone) ||

                (cleanMyPhone && lockPayerPhone && cleanMyPhone === lockPayerPhone) ||

                (cleanMyPhone && orderPayerPhone && cleanMyPhone === orderPayerPhone)

              );



              const resolvedPayerPhone = payloadPayerPhone || lockPayerPhone || orderPayerPhone || cleanMyPhone;

              const resolvedPayerName = payload?.payerName || activePaymentLockRef.current?.payerName || candidateOrders[0]?.customer_name || 'Table Guest';



              if (candidateOrders && candidateOrders.length > 0) {

                const snapshot = buildSettlementSnapshot(

                  candidateOrders, 

                  rest, 

                  loc.name, 

                  promotionsConfigRef.current, 

                  customerCoinsBalanceRef.current,

                  isPayer,

                  resolvedPayerPhone,

                  resolvedPayerName,

                  restaurantConfigRef.current?.taxSettings

                );



                // ONLY credit loyalty stars in localStorage if THIS device was the payer!

                if (isPayer && cleanMyPhone.length === 10 && rest?.id) {

                  const newTotal = customerCoinsBalanceRef.current + (snapshot.earnedCoins || 0);

                  localStorage.setItem(`tabletapy_customer_coins_${rest.id}_${cleanMyPhone}`, newTotal.toString());

                  setCustomerCoinsBalance(newTotal);

                }



                setSettlementSnapshot(snapshot);

                try {

                  const cleanTable = (loc.name || '').toLowerCase().trim().replace(/[^a-z0-9]/g, '');

                  const key = `tabletapy_unlock_${rest.id}_${cleanTable}`;

                  localStorage.removeItem(key);

                  sessionStorage.removeItem(key);

                  removeSessionCookie(key);

                  localStorage.removeItem(`tabletapy_cart_${rest.id}_${loc.name}`);

                } catch {}

              }

              setActivePaymentLock(null);

              activePaymentLockRef.current = null;

              setTableOrders([]);

              setCart([]);

              cartRef.current = [];

              setIsCartOpen(false);

              setIsBillModalOpen(false);



              // Wipe table unlock from storage immediately so next party must enter the new PIN
              const cleanTable = (loc.name || '').toLowerCase().trim().replace(/[^a-z0-9]/g, '');
              try {
                const unlockKey = `tabletapy_unlock_${rest.id}_${cleanTable}`;
                localStorage.removeItem(unlockKey);
                sessionStorage.removeItem(unlockKey);
                removeSessionCookie(unlockKey);
                localStorage.removeItem(`tabletapy_cart_${rest.id}_${loc.name}`);
              } catch {}
              setIsTableUnlocked(false);



              setSyncToast('Payment verified & table settled! Thank you for dining with us.');

            })

            // Real-time collaborative cart changes broadcast from table guests

            .on('broadcast', { event: 'cart_change' }, ({ payload }: any) => {

              applyIncomingCart(payload);

            })

            // Reply to newcomer requesting table's active cart

            .on('broadcast', { event: 'request_cart_state' }, ({ payload }: any) => {

              if (payload && payload.requesterId !== clientIdRef.current && cartRef.current.length > 0) {

                const syncPayload = {

                  cart: cartRef.current,

                  senderId: clientIdRef.current,

                  action: 'initial_sync',

                  timestamp: Date.now()

                };

                try {

                  localBcRef.current?.postMessage(syncPayload);

                } catch {}

                activeChannel.send({

                  type: 'broadcast',

                  event: 'cart_change',

                  payload: syncPayload

                }).catch(() => {});

              }

            })

            // Real-time restaurant config updates from DB (e.g. settings saved in dashboard)

            .on(

              'postgres_changes',

              {

                event: 'UPDATE',

                schema: 'public',

                table: 'restaurants',

                filter: `id=eq.${rest.id}`

              },

              (payload: any) => {

                if (payload.new?.bg_image) {

                  const cloudCfg = parseConfigFromRestaurant(payload.new);

                  setRestaurantConfig(cloudCfg);

                  restaurantConfigRef.current = cloudCfg;

                  if (cloudCfg.billingMode) setBillingMode(cloudCfg.billingMode);

                  if (payload.new.name) setRestData((prev: any) => ({ ...prev, name: payload.new.name }));

                  saveRestaurantConfig(cloudCfg, rest.id);

                }

                if (payload.new) {

                  setTheme((prev: any) => ({

                    ...prev,

                    ...(payload.new.card_style ? { card_style: payload.new.card_style } : {}),

                    ...(payload.new.menu_layout ? { menu_layout: payload.new.menu_layout } : {}),

                    ...(payload.new.primary_color ? { primary_color: payload.new.primary_color } : {}),

                  }));

                }

              }

            )

            .on(

              'postgres_changes',

              {

                event: '*',

                schema: 'public',

                table: 'menu_items_v2',

                filter: `restaurant_id=eq.${rest.id}`

              },

              (payload: any) => {

                const mapCloudDish = (d: any): MenuItem => {

                  const { cleanDescription, config } = extractVariantsFromDescription(d.description, Number(d.base_price || 0));

                  return {

                    id: d.id,

                    name: d.name,

                    desc: cleanDescription,

                    description: cleanDescription,

                    basePrice: Number(d.base_price || 0),

                    img: getOptimizedImageUrl(d.img_url || d.image_url || extractDishImageUrl(d.description), 300),

                    category: d.category,

                    badge: d.badge || null,

                    dietary: d.dietary,

                    isVeg: d.is_veg,

                    variantsConfig: config,

                  };

                };

                if (payload.eventType === 'DELETE') {

                  const deletedId = payload.old?.id;

                  if (!deletedId) return;

                  setItems((prev) => prev.filter((it) => it.id !== deletedId));

                  setAllItems((prev) => prev.filter((it) => it.id !== deletedId));

                  return;

                }

                const row = payload.new;

                if (!row) return;

                if (row.is_available === false) {

                  setItems((prev) => prev.filter((it) => it.id !== row.id));

                  setAllItems((prev) => prev.filter((it) => it.id !== row.id));

                  return;

                }

                const mappedDish = mapCloudDish(row);

                setItems((prev) => {

                  const exists = prev.some((it) => it.id === mappedDish.id);

                  const next = exists

                    ? prev.map((it) => (it.id === mappedDish.id ? { ...mappedDish, badge: it.badge || mappedDish.badge } : it))

                    : [...prev, mappedDish];

                  setCategories(['ALL', ...Array.from(new Set(next.map((m) => m.category)))]);

                  return next;

                });

                setAllItems((prev) => {

                  if (prev.length === 0) return prev;

                  const exists = prev.some((it) => it.id === mappedDish.id);

                  return exists

                    ? prev.map((it) => (it.id === mappedDish.id ? mappedDish : it))

                    : [...prev, mappedDish];

                });

              }

            )

            .on('broadcast', { event: 'config_updated' }, ({ payload }: any) => {

              if (payload?.config) {

                const cfg = payload.config;

                setRestaurantConfig(cfg);

                restaurantConfigRef.current = cfg;

                if (cfg.billingMode) setBillingMode(cfg.billingMode);

                saveRestaurantConfig(cfg, rest.id);

              }

            })

            // Live Presence tracking for diners at this table

            .on('presence', { event: 'sync' }, () => {

              const state = activeChannel.presenceState();

              const now = Date.now();

              const activeDeviceKeys = new Set<string>();

              let latestPeerCart: any[] | null = null;

              let latestPeerCartTime = 0;



              for (const key of Object.keys(state)) {

                const entries = (state[key] as any[]) || [];

                for (const e of entries) {

                  const onlineAt = Number(e?.onlineAt) || 0;

                  const isLive = onlineAt === 0 || (now - onlineAt < 30000);

                  if (isLive) {

                    activeDeviceKeys.add(key);

                    // Check if peer has cart

                    if (key !== clientIdRef.current && Array.isArray(e?.cart) && e.cart.length > 0) {

                      if (onlineAt >= latestPeerCartTime) {

                        latestPeerCartTime = onlineAt;

                        latestPeerCart = e.cart;

                      }

                    }

                  }

                }

              }



              // Hydrate empty cart from active peer if present

              if (cartRef.current.length === 0 && latestPeerCart && latestPeerCart.length > 0) {

                setCart(latestPeerCart);

                cartRef.current = latestPeerCart;

                try {

                  const rId = restDataRef.current?.id || rest?.id;

                  const lName = locationNameRef.current || loc?.name;

                  if (rId && lName) {

                    localStorage.setItem(`tabletapy_cart_${rId}_${lName}`, JSON.stringify(latestPeerCart));

                  }

                } catch {}

              }



              // Always at least 1 (current diner), deduplicated by stable device key

              const count = Math.max(1, activeDeviceKeys.size);

              setActiveGuestsCount(count);

            })

            .subscribe((status: string) => {

              if (status === 'SUBSCRIBED') {

                // Track this device's presence

                activeChannel.track({

                  clientId: clientIdRef.current,

                  deviceId: clientIdRef.current,

                  onlineAt: Date.now(),

                  cart: cartRef.current,

                }).catch(() => {});



                // Ask peers if there's already an active cart

                activeChannel.send({

                  type: 'broadcast',

                  event: 'request_cart_state',

                  payload: { requesterId: clientIdRef.current }

                }).catch(() => {});

              }

            });



          configGlobalChannel = supabase

            .channel(`restaurant_config_global_${clientIdRef.current}`)

            .on('broadcast', { event: 'config_updated' }, ({ payload }: any) => {

              if (payload?.config && (!payload.restaurantId || payload.restaurantId === rest.id)) {

                const cfg = payload.config;

                setRestaurantConfig(cfg);

                restaurantConfigRef.current = cfg;

                if (cfg.billingMode) setBillingMode(cfg.billingMode);

                saveRestaurantConfig(cfg, rest.id);

              }

            })

            .subscribe();



          configScopedChannel = supabase

            .channel(`restaurant_config_${rest.id}_${clientIdRef.current}`)

            .on('broadcast', { event: 'config_updated' }, ({ payload }: any) => {

              if (payload?.config) {

                const cfg = payload.config;

                setRestaurantConfig(cfg);

                restaurantConfigRef.current = cfg;

                if (cfg.billingMode) setBillingMode(cfg.billingMode);

                saveRestaurantConfig(cfg, rest.id);

              }

            })

            .subscribe();

        } catch (channelErr) {

          console.warn("Realtime channel notice:", channelErr);

        }



        // 5. Fetch Menu Items strictly for this restaurant (use edge-cached payload if already fetched)
        let menuData = cachedMenuRows;
        if (!menuData) {
          const { data: menuRows } = await supabase
            .from('menu_items_v2')
            .select('id, restaurant_id, name, category, subcategory, base_price, description, is_veg, is_available, created_at')
            .eq('restaurant_id', rest.id)
            .eq('is_available', true)
            .order('created_at', { ascending: true });
          menuData = menuRows || [];
        }



        if (bType === 'HOTEL') {

          const mapped = (menuData || []).map((d: any) => {

            const { cleanDescription, config } = extractVariantsFromDescription(d.description, Number(d.base_price || 0));

            return {

              id: d.id,

              name: d.name,

              desc: cleanDescription,

              description: cleanDescription,

              basePrice: Number(d.base_price || 0),

              category: d.category,

              isVeg: d.is_veg,

              img: getOptimizedImageUrl(d.img_url || d.image_url || extractDishImageUrl(d.description), 300),

              variantsConfig: config,

            };

          });

          setAllItems(mapped);

        } else {

          let finalTheme = { ...rest };

          if (['brutalist', 'cafe', 'qsr'].includes(finalTheme.card_style)) {

            finalTheme.card_style = 'solid';

          }

          setTheme(finalTheme);



          // Load Saved Promotions Config

          let loadedConfig = DEFAULT_PROMOTIONS_CONFIG;

          try {

            const savedPromo = localStorage.getItem(`tabletapy_promotions_config_${rest.id}`);

            if (savedPromo) {

              loadedConfig = { ...DEFAULT_PROMOTIONS_CONFIG, ...JSON.parse(savedPromo) };

            }

          } catch {}

          setPromotionsConfig(loadedConfig);



          // Load Saved Dish Badges

          let loadedBadges: Record<string, string> = {};

          try {

            const savedBadges = localStorage.getItem(`tabletapy_dish_badges_${rest.id}`);

            if (savedBadges) {

              loadedBadges = JSON.parse(savedBadges);

            }

          } catch {}

          setDishBadges(loadedBadges);



          if (menuData) {

            const mappedItems = menuData.map((d: any) => {

              const { cleanDescription, config } = extractVariantsFromDescription(d.description, Number(d.base_price || 0));

              return {

                id: d.id,

                name: d.name,

                desc: cleanDescription,

                description: cleanDescription,

                basePrice: Number(d.base_price || 0),

                img: getOptimizedImageUrl(d.img_url || d.image_url || extractDishImageUrl(d.description), 300),

                category: d.category,

                badge: loadedBadges[d.id] || d.badge || null,

                dietary: d.dietary,

                isVeg: d.is_veg,

                variantsConfig: config,

              };

            });

            setItems(mappedItems);

            const cats = ['ALL', ...Array.from(new Set(mappedItems.map((m: any) => m.category)))];

            setCategories(cats as string[]);

          }

        }

      } catch (err: any) {

        setError(err.message);

      } finally {

        setLoading(false);

      }

    }



    loadData();



    const heartbeatInterval = setInterval(() => {

      if (activeChannel && typeof document !== 'undefined' && document.visibilityState === 'visible') {

        activeChannel.track({

          clientId: clientIdRef.current,

          deviceId: clientIdRef.current,

          onlineAt: Date.now(),

          cart: cartRef.current,

        }).catch(() => {});

      }

    }, 45000);



    const handleBeforeUnload = () => {

      try {

        activeChannel?.untrack();

      } catch {}

    };

    window.addEventListener('beforeunload', handleBeforeUnload);



    return () => {

      window.removeEventListener('beforeunload', handleBeforeUnload);

      clearInterval(heartbeatInterval);

      if (localBcRef.current) {

        try {

          localBcRef.current.close();

        } catch {}

        localBcRef.current = null;

      }

      if (activeChannel) {

        try {

          activeChannel.untrack();

        } catch {}

        supabase.removeChannel(activeChannel);

      }

      if (configGlobalChannel) {

        supabase.removeChannel(configGlobalChannel);

      }

      if (configScopedChannel) {

        supabase.removeChannel(configScopedChannel);

      }

    };

  }, [domain, locationCode]);



  // Synchronize promotions & dish badges in real-time when updated in owner dashboard

  useEffect(() => {

    if (!restData?.id) return;

    const handleStorageChange = (e: StorageEvent) => {

      if (e.key === `tabletapy_promotions_config_${restData.id}` && e.newValue) {

        try {

          setPromotionsConfig({ ...DEFAULT_PROMOTIONS_CONFIG, ...JSON.parse(e.newValue) });

        } catch {}

      }

      if (e.key === `tabletapy_dish_badges_${restData.id}` && e.newValue) {

        try {

          const updatedBadges = JSON.parse(e.newValue);

          setDishBadges(updatedBadges);

          setItems(prev => prev.map(item => ({

            ...item,

            badge: updatedBadges[item.id] || null

          })));

        } catch {}

      }

    };



    window.addEventListener('storage', handleStorageChange);

    return () => window.removeEventListener('storage', handleStorageChange);

  }, [restData?.id]);



  // Real-time polling fallback: ensures customer device immediately clears settled bill if websocket dropped

  useEffect(() => {

    if (!restData?.id || !locationName) return;



    const syncOrders = async () => {

      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;

      if (typeof navigator !== 'undefined' && !navigator.onLine) return;

      try {

        const hasActiveRunning = tableOrdersRef.current.length > 0;

        const lookbackIso = new Date(Date.now() - (hasActiveRunning ? 18 : 24) * 60 * 60 * 1000).toISOString();

        let query = supabase

          .from('orders')

          .select('id, restaurant_id, table_no, items_json, total, status, payment_status, payment_method, customer_name, customer_phone, note, discount_amount, created_at')

          .eq('restaurant_id', restData.id)

          .ilike('table_no', locationName)

          .gte('created_at', lookbackIso)

          .order('created_at', { ascending: true })

          .limit(25);

        if (!hasActiveRunning) {

          query = query

            .neq('status', 'CANCELLED')

            .or('payment_status.is.null,payment_status.neq.PAID');

        }

        const { data: latest } = await query;



        if (latest) {

          const activeOnly = latest.filter(o => o.payment_status !== 'PAID' && o.status !== 'CANCELLED');

          setTableOrders(prev => {

            const prevActive = prev.filter(o => o.payment_status !== 'PAID' && o.status !== 'CANCELLED');

            const prevSig = prevActive.map(o => `${o.id}_${o.payment_status}_${o.status}`).join(',');

            const nextSig = activeOnly.map(o => `${o.id}_${o.payment_status}_${o.status}`).join(',');

            if (prevSig !== nextSig) {

              const wasLegitimatelyPaid = latest.some(o => o.payment_status === 'PAID');

              if (activeOnly.length === 0 && prevActive.length > 0 && wasLegitimatelyPaid) {

                // Table was settled by cashier/owner: build settlement snapshot and transition to thank you

                const candidateOrders = prevActive.length > 0 ? prevActive : (lastActiveOrdersRef.current || []);

                if (candidateOrders.length > 0) {

                  const snapshot = buildSettlementSnapshot(

                    candidateOrders, 

                    restData, 

                    locationName, 

                    promotionsConfigRef.current, 

                    customerCoinsBalanceRef.current,

                    true,

                    undefined,

                    undefined,

                    restaurantConfigRef.current?.taxSettings

                  );

                  setSettlementSnapshot(snapshot);

                }

                try {

                  const cleanTable = (locationName || '').toLowerCase().trim().replace(/[^a-z0-9]/g, '');

                  const unlockKey = `tabletapy_unlock_${restData.id}_${cleanTable}`;

                  localStorage.removeItem(unlockKey);

                  sessionStorage.removeItem(unlockKey);

                  removeSessionCookie(unlockKey);

                  localStorage.removeItem(`tabletapy_cart_${restData.id}_${locationName}`);

                } catch {}

                setCart([]);

                cartRef.current = [];

                setIsBillModalOpen(false);

                setIsCartOpen(false);

                setIsTableUnlocked(false);

                setSyncToast('Payment verified & settled! Thank you for dining with us.');

                setTimeout(() => setSyncToast(null), 4500);

              }

              return activeOnly;

            }

            return prev;

          });

        }

      } catch (err) {

        // silent polling catch

      }

    };



    // Realtime handles sub-second updates; 30s poll acts strictly as a safety net + visibility catch-up
    const interval = setInterval(syncOrders, 30000);
    const handleVisibilitySync = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        syncOrders();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilitySync);
    }

    return () => {
      clearInterval(interval);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilitySync);
      }
    };

  }, [restData?.id, locationName]);



  if (loading) {

    return (

      <div className="min-h-screen flex items-center justify-center bg-zinc-950">

        <Loader2 className="animate-spin text-zinc-500" size={32} />

      </div>

    );

  }



  if (error) {

    return (

      <div className="min-h-screen flex flex-col items-center justify-center bg-gray-50 text-gray-900 p-8 text-center">

        <div className="w-20 h-20 bg-red-100 text-red-500 rounded-full flex items-center justify-center mb-6 shadow-sm">

          <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>

        </div>

        <h1 className="text-3xl font-black mb-2 tracking-tight">Access Denied</h1>

        <p className="text-gray-500 font-medium mb-8 max-w-sm">{error}</p>

        <p className="text-xs text-gray-400">Please scan the correct QR code provided by the front desk or your server.</p>

      </div>

    );

  }



  // ─── HOTEL PORTAL ──────────────────────────────────────────────────────────

  if (businessType === 'HOTEL') {

    return (

      <HotelPortal

        restaurantId={restData?.id}

        hotelName={restData?.name || 'Hotel'}

        logoUrl={restData?.logo_url}

        items={allItems}

        theme={restData}

        roomNo={locationName}

      />

    );

  }



  // ─── FULL-SCREEN THANK YOU CELEBRATION (POST-SETTLEMENT VIEW) ───

  if (settlementSnapshot) {

    return (

      <ThankYouCelebrationView

        settlement={settlementSnapshot}

        primaryColor={theme.primary_color || '#E46254'}

        onClose={() => {

          setSettlementSnapshot(null);

          try {

            const cleanTable = (locationName || '').toLowerCase().trim().replace(/[^a-z0-9]/g, '');

            if (restData?.id && cleanTable) {

              localStorage.removeItem(`tabletapy_settlement_${restData.id}_${cleanTable}`);

              sessionStorage.removeItem(`tabletapy_settlement_${restData.id}_${cleanTable}`);

            }

          } catch {}

        }}

      />

    );

  }



  // ─── RESTAURANT RUNNING TAB CALCULATIONS ──────────────────────────────────

  const cartTotal = cart.reduce((acc, curr) => acc + curr.price, 0);



  // Calculate live running table bill total across all active rounds

  // An order remains on the table bill until paid (payment_status === 'PAID') or cancelled

  const activeRunningOrders = tableOrders.filter(

    o => o.status !== 'CANCELLED' && o.payment_status !== 'PAID'

  );



  const runningTableSubtotal = activeRunningOrders.reduce((sum, o) => {

    const itemsTotal = (o.items_json || []).reduce((acc: number, curr: any) => acc + (curr.price || curr.item?.basePrice || 0) * (curr.quantity || 1), 0);

    return sum + (itemsTotal > 0 ? itemsTotal : Number(o.total) || 0);

  }, 0);

  const runningBillCalc = calculateBillTaxes({

    subtotal: runningTableSubtotal,

    isDineIn: true,

    settings: restaurantConfig.taxSettings,

  });

  const runningTableGST = runningBillCalc.totalGst;

  const runningGrandTotal = runningBillCalc.grandTotal;



  const totalOrderedDishesCount = activeRunningOrders.reduce((sum, o) => {

    return sum + (o.items_json || []).reduce((acc: number, curr: any) => acc + (curr.quantity || 1), 0);

  }, 0);



  const updateCartAndBroadcast = (

    updater: (prev: { item: MenuItem; price: number }[]) => { item: MenuItem; price: number }[],

    meta?: { action: 'add' | 'remove' | 'clear' | 'order_placed'; itemName?: string }

  ) => {

    const nextCart = updater(cartRef.current);

    cartRef.current = nextCart;

    setCart(nextCart);



    const rId = restDataRef.current?.id || restData?.id || theme?.id;

    const lName = locationNameRef.current || locationName;



    // 1. Immediately persist locally to localStorage

    try {

      if (typeof window !== 'undefined' && rId && lName) {

        if (nextCart.length === 0) {

          localStorage.removeItem(`tabletapy_cart_${rId}_${lName}`);

        } else {

          localStorage.setItem(`tabletapy_cart_${rId}_${lName}`, JSON.stringify(nextCart));

        }

      }

    } catch {}



    const payload = {

      cart: nextCart,

      senderId: clientIdRef.current,

      senderName: customerName || 'Table guest',

      action: meta?.action || 'update',

      itemName: meta?.itemName,

      timestamp: Date.now()

    };



    // 2. Instant 0ms broadcast to tabs in the same browser via BroadcastChannel

    try {

      localBcRef.current?.postMessage(payload);

    } catch {}



    // 3. Supabase Realtime WebSocket broadcast to remote phones (<50ms)

    if (channelRef.current) {

      try {

        channelRef.current.send({

          type: 'broadcast',

          event: 'cart_change',

          payload

        }).catch((err: any) => console.warn('Realtime cart send:', err));



        // Track presence with latest cart

        channelRef.current.track({

          clientId: clientIdRef.current,

          deviceId: clientIdRef.current,

          onlineAt: Date.now(),

          cart: nextCart,

        }).catch(() => {});

      } catch (err) {

        console.warn('Realtime channel dispatch exception:', err);

      }

    }

  };



  const handleUpdateQuantity = (item: MenuItem, delta: number) => {

    updateCartAndBroadcast(prev => {

      if (delta > 0) {

        return [...prev, { item, price: item.basePrice }];

      }

      const idx = prev.findIndex(c => c.item.id === item.id);

      if (idx !== -1) {

        const next = [...prev];

        next.splice(idx, 1);

        return next;

      }

      return prev;

    }, { action: delta > 0 ? 'add' : 'remove', itemName: item.name });

  };



function areItemListsIdentical(listA: any[], listB: any[]): boolean {

  if (!Array.isArray(listA) || !Array.isArray(listB)) return false;

  if (listA.length === 0 || listB.length === 0) return false;



  const countA = new Map<string, number>();

  const countB = new Map<string, number>();



  listA.forEach(entry => {

    const key = entry?.item?.id || entry?.item?.name || 'item';

    countA.set(key, (countA.get(key) || 0) + (entry.quantity || 1));

  });



  listB.forEach(entry => {

    const key = entry?.item?.id || entry?.item?.name || 'item';

    countB.set(key, (countB.get(key) || 0) + (entry.quantity || 1));

  });



  if (countA.size !== countB.size) return false;

  for (const [key, val] of countA.entries()) {

    if (countB.get(key) !== val) return false;

  }

  return true;

}



  // Place order round to the active table session

  const handlePlaceOrder = async (checkoutData: any) => {

    const targetRestId = restData?.id || theme?.id;

    if (!targetRestId) {

      setGuestAlertModal({ title: "Configuration Error", message: "Restaurant configuration is missing or unavailable." });

      return false;

    }



    if (!cart || cart.length === 0) {

      setGuestAlertModal({ title: "Cart Empty", message: "Your cart is empty or was already submitted by your table partner!" });

      setIsCartOpen(false);

      return false;

    }



    // Anti-Fraud check: Ensure table session is not already settled

    // Anti-Fraud check: Ensure active celebration modal is not currently open

    if (settlementSnapshot) {

      setGuestAlertModal({

        title: "Dining Session Closed",

        message: "This dining session was settled. Please close the receipt view to place a new order."

      });

      return false;

    }

    

    try {

      // 0. Pre-flight check: Verify items in cart are not sold out (86'd)

      const cartItemIds = Array.from(new Set(cart.map(c => c.item.id).filter(Boolean)));

      if (cartItemIds.length > 0) {

        const { data: stockCheck } = await supabase

          .from('menu_items_v2')

          .select('id, name, is_available')

          .in('id', cartItemIds);



        const soldOutItems = (stockCheck || []).filter(item => !item.is_available);

        if (soldOutItems.length > 0) {

          const soldOutNames = soldOutItems.map(i => i.name).join(', ');

          setGuestAlertModal({ title: "Item Sold Out", message: `${soldOutNames} just sold out and cannot be prepared. We have removed it from your cart.` });

          // Remove sold out items from cart

          const soldOutIds = new Set(soldOutItems.map(i => i.id));

          updateCartAndBroadcast(prev => prev.filter(c => !soldOutIds.has(c.item.id)), { action: 'remove' });

          return false;

        }

      }



      // 1. Table Concurrency Guard: If multiple table guests click "Fire to Kitchen" at once

      const { data: recentOrders } = await supabase

        .from('orders')

        .select('*')

        .eq('restaurant_id', targetRestId)

        .eq('table_no', locationName)

        .neq('status', 'CANCELLED')

        .order('created_at', { ascending: false })

        .limit(4);



      if (recentOrders && recentOrders.length > 0) {

        const latestOrder = recentOrders[0];

        const ageSecs = (Date.now() - new Date(latestOrder.created_at).getTime()) / 1000;



        // If an order was placed for this table within 6 seconds, or identical items within 120s:

        const isRapidDuplicate = ageSecs < 6;

        const isIdenticalItems = ageSecs < 120 && areItemListsIdentical(latestOrder.items_json, cart);



        if (isRapidDuplicate || isIdenticalItems) {

          // Clear duplicate local cart and attach to latest table orders

          setCart([]);

          cartRef.current = [];

          setIsCartOpen(false);

          try {

            if (restData?.id) localStorage.removeItem(`tabletapy_cart_${restData.id}_${locationName}`);

            if (theme?.id) localStorage.removeItem(`tabletapy_cart_${theme.id}_${locationName}`);

          } catch {}

          setTableOrders(recentOrders.filter(o => o.status !== 'CANCELLED'));

          setGuestAlertModal({ 

            title: "Order Already Fired", 

            message: "Your table partner just sent this order to the kitchen! Only 1 KOT was printed to prevent double ordering." 

          });

          return latestOrder.id;

        }

      }



      // Determine session ID:

      // If table already has active, unpaid orders, this order is Round 2+ of the ongoing dining session!

      const activeExistingOrders = tableOrders.filter(o => o.payment_status !== 'PAID' && o.status !== 'CANCELLED');

      let currentSessionId: string;

      if (activeExistingOrders.length > 0) {

        const existingSessionId = extractSessionId(activeExistingOrders[0].note);

        currentSessionId = existingSessionId || `sess_${activeExistingOrders[0].id}`;

      } else {

        // Table is empty or previous visit was settled: generate a fresh unique session ID!

        currentSessionId = generateSessionId();

      }



      const noteWithSession = attachSessionToNote(checkoutData.note, currentSessionId);

      const finalNoteWithPin = tableSessionPin 

        ? `${noteWithSession} [PIN:${tableSessionPin}]`.trim() 

        : noteWithSession;



      const cartBillCalc = calculateBillTaxes({

        subtotal: cartTotal,

        isDineIn: true,

        settings: restaurantConfig.taxSettings,

      });

      const roundTotal = cartBillCalc.grandTotal;



      const isApprovalMode = restaurantConfig.qrOrderMode === 'OPEN_STAFF_APPROVAL';

      const orderStatus = isApprovalMode ? 'NEW' : 'PREPARING';

      const finalNote = isApprovalMode

        ? `${finalNoteWithPin} [QR_PENDING_APPROVAL]`.trim()

        : finalNoteWithPin;



      const locId = locationIdRef.current || locationId;

      const finalNoteWithTid = locId

        ? `${finalNote} [tid:${locId}]`.trim()

        : finalNote;



      const payload = {

        restaurant_id: targetRestId,

        total: roundTotal,

        status: orderStatus,

        note: finalNoteWithTid,

        items_json: cart,

        table_no: locationName,

        customer_name: checkoutData.name || customerName || 'Table Guest',

        customer_phone: checkoutData.phone || customerPhone || '',

        payment_method: checkoutData.payMethod || 'PAY_AT_END',

        payment_status: 'PENDING'

      };

      

      const response = await supabase.from('orders').insert(payload).select();

      

      if (response.error) {

        console.error("Order Insert Error:", response.error);

        setGuestAlertModal({ title: "Order Failed", message: `Failed to place order! Error: ${response.error.message}` });

        return false;

      } else {

        const insertedOrder = response.data[0];

        setTableOrders(prev => [...prev, insertedOrder]);

        

        // Explicitly clear local cart state, storage, and broadcast

        setCart([]);

        cartRef.current = [];

        setIsCartOpen(false);

        try {

          if (typeof window !== 'undefined' && locationName) {

            if (restData?.id) localStorage.removeItem(`tabletapy_cart_${restData.id}_${locationName}`);

            if (theme?.id) localStorage.removeItem(`tabletapy_cart_${theme.id}_${locationName}`);

          }

        } catch {}

        updateCartAndBroadcast(() => [], { action: 'order_placed' });

        channelRef.current?.track({

          clientId: clientIdRef.current,

          onlineAt: Date.now(),

          cart: []

        }).catch(() => {});

        // Notify live POS terminal immediately via broadcast + cross-tab SyncBus
        try {
          SyncBus.emit("ORDERS_UPDATED", targetRestId, { orderId: insertedOrder.id, tableNo: locationName });
          const posNotifyCh = supabase.channel(`pos_live_orders_${targetRestId}`);
          posNotifyCh.subscribe((status: string) => {
            if (status === 'SUBSCRIBED') {
              posNotifyCh
                .send({
                  type: 'broadcast',
                  event: 'new_qr_order',
                  payload: { orderId: insertedOrder.id, tableNo: locationName },
                })
                .catch(() => {})
                .finally(() => {
                  setTimeout(() => supabase.removeChannel(posNotifyCh).catch(() => {}), 800);
                });
            }
          });
        } catch {}

        

        // Show confirmation toast

        if (isApprovalMode) {

          setOrderToast(`Order placed! Floor captain will confirm & send to kitchen.`);

        } else {

          setOrderToast(`Order sent to the kitchen! Preparation started.`);

        }

        setTimeout(() => setOrderToast(null), 4500);



        return insertedOrder.id;

      }

    } catch (err: any) {

      console.error("System Error:", err);

      setGuestAlertModal({ title: "System Exception", message: err.message });

      return false;

    }

  };



  // Concurrency Payment Lock Handlers

  const handleAcquirePaymentLock = async (method: 'UPI' | 'CASH'): Promise<boolean> => {

    const currentLock = activePaymentLockRef.current;

    const now = Date.now();

    // Check if another guest holds an active (non-expired) lock

    if (currentLock && currentLock.lockedByClientId !== clientIdRef.current && (now - currentLock.lockedAt < 75000)) {

      return false;

    }



    const lockPayload: PaymentLock = {

      lockedByClientId: clientIdRef.current,

      payerName: customerName || 'Table Guest',

      payerPhone: customerPhone || '',

      paymentMethod: method,

      lockedAt: now

    };



    setActivePaymentLock(lockPayload);

    activePaymentLockRef.current = lockPayload;



    if (channelRef.current) {

      channelRef.current.send({

        type: 'broadcast',

        event: 'payment_lock_acquired',

        payload: lockPayload

      });

    }



    // Persist payer phone and name to active orders in Supabase

    try {

      if (tableOrdersRef.current.length > 0 && customerPhone) {

        const cleanPhone = customerPhone.replace(/\D/g, '');

        const orderIds = tableOrdersRef.current.map(o => o.id);

        await supabase

          .from('orders')

          .update({

            customer_phone: cleanPhone,

            customer_name: customerName || 'Table Guest'

          })

          .in('id', orderIds);

      }

    } catch (err) {

      console.warn("Error persisting payer phone to orders:", err);

    }



    return true;

  };



  const handleReleasePaymentLock = async (): Promise<void> => {

    const currentLock = activePaymentLockRef.current;

    if (!currentLock || currentLock.lockedByClientId !== clientIdRef.current) {

      return;

    }



    setActivePaymentLock(null);

    activePaymentLockRef.current = null;



    if (channelRef.current) {

      channelRef.current.send({

        type: 'broadcast',

        event: 'payment_lock_released',

        payload: { releasedByClientId: clientIdRef.current }

      });

    }

  };



  const templateProps = {

    items,

    categories,

    primaryColor: theme.primary_color || '#111827',

    font: theme.font || 'Inter, sans-serif',

    radius: theme.radius || 'rounded',

    layoutMode: theme.menu_layout || 'list',

    restaurantName: theme.name || 'Menu',

    logoUrl: theme.logo_url,

    tableNo: locationName,

    bgColor: theme.bg_color || '#f9fafb',

    bgPattern: theme.bg_pattern || 'none',

    bgImage: theme.bg_image,

    cardStyle: theme.card_style || 'solid',

    cart,

    onUpdateQuantity: handleUpdateQuantity,

    onSelectItem: setSelectedItem,

    promotionsConfig,

    happyHourInfo,

    customerCoins: { balance: customerCoinsBalance },

    taxSettings: restaurantConfig.taxSettings,

    onCallWaiter: handleCallWaiter,

    isWaiterCalled,

    activeGuestsCount,

    showDishImages: !((theme.card_style || '').includes('no-image')),
    onOpenCart: () => setIsCartOpen(true)

  };



  return (

    <div 

      className="relative w-full min-h-[100dvh] h-[100dvh] overflow-y-auto no-scrollbar transition-colors flex justify-center"

      style={{ backgroundColor: theme.bg_color || '#f9fafb' }}

    >

      <div className="w-full max-w-md min-h-full relative flex flex-col transition-colors" style={{ backgroundColor: theme.bg_color || '#f9fafb' }}>

        <MenuTemplate {...templateProps} />

      </div>



      {/* 4-DIGIT TABLE SAFETY PIN UNLOCK MODAL */}

      <TableUnlockModal

        isOpen={!isTableUnlocked}

        tableNo={locationName}

        expectedPin={tableSessionPin}

        restaurantName={restData?.name || theme.name || 'Restaurant'}

        primaryColor={templateProps.primaryColor}

        initialName={customerName}

        initialPhone={customerPhone}

        onUnlock={(details) => {

          setCustomerName(details.name);

          setCustomerPhone(details.phone);

          setIsTableUnlocked(true);



          try {

            const targetRestId = restData?.id || theme.id;

            const cleanTable = (locationName || '').toLowerCase().trim().replace(/[^a-z0-9]/g, '');

            const unlockKey = `tabletapy_unlock_${targetRestId}_${cleanTable}`;

            const unlockPayload = JSON.stringify({

              ...details,

              unlockedAt: Date.now(),

            });

            localStorage.setItem(unlockKey, unlockPayload);

            writeSessionCookie(unlockKey, unlockPayload);

            localStorage.removeItem(`tabletapy_settlement_${targetRestId}_${cleanTable}`);

            sessionStorage.removeItem(`tabletapy_settlement_${targetRestId}_${cleanTable}`);

            localStorage.setItem(

              'tabletapy_guest_profile',

              JSON.stringify({ name: details.name, phone: details.phone })

            );

            localBcRef.current?.postMessage({
              action: 'table_unlocked',
              name: details.name,
              phone: details.phone,
            });

          } catch {}



          if ((restData?.id || theme.id) && details.phone) {

            const cleanPhone = details.phone.replace(/\D/g, '');

            const stored = localStorage.getItem(`tabletapy_customer_coins_${restData?.id || theme.id}_${cleanPhone}`);

            setCustomerCoinsBalance(stored ? Number(stored) || 0 : 0);

          }



          if (channelRef.current) {

            channelRef.current.send({

              type: 'broadcast',

              event: 'cart_change',

              payload: {

                action: 'guest_joined',

                senderName: details.name,

                senderId: clientIdRef.current,

                timestamp: Date.now()

              }

            });

          }

        }}

      />







      {/* REAL-TIME COLLABORATIVE CART UPDATE TOAST */}

      {syncToast && (

        <div className="fixed top-5 left-0 right-0 px-4 z-50 flex justify-center pointer-events-none animate-in slide-in-from-top-3 fade-in duration-200">

          <div className="bg-zinc-900/95 backdrop-blur-md text-white text-[12.5px] font-semibold px-4 py-2 rounded-2xl shadow-2xl flex items-center gap-2 border border-white/10">

            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />

            <span>{syncToast}</span>

          </div>

        </div>

      )}



      {/* ORDER PLACED CONFIRMATION TOAST */}

      {orderToast && (

        <div className="fixed top-5 left-0 right-0 px-4 z-50 flex justify-center animate-in slide-in-from-top-3 duration-200">

          <div className="bg-zinc-900/95 backdrop-blur-md text-white text-[13px] font-medium px-4 py-2.5 rounded-2xl shadow-xl flex items-center gap-2 border border-white/10 max-w-sm">

            <CheckCircle2 size={16} className="text-emerald-400 shrink-0" />

            <span>{orderToast}</span>

          </div>

        </div>

      )}



      {/* PERSISTENT RUNNING TAB / CART FLOATING DOCK */}

      <div className="fixed bottom-5 left-0 right-0 px-4 z-40 flex justify-center pointer-events-none">

        <div className="w-full max-w-md pointer-events-auto flex flex-col gap-2">

          

          {/* Real-time sync hint when multiple guests are ordering together */}

          {activeGuestsCount > 1 && (

            <div className="flex items-center justify-center gap-1.5 py-0.5 text-[10.5px] font-medium text-zinc-500 bg-white/70 backdrop-blur-xs rounded-full border border-zinc-200/50 shadow-xs mx-auto px-3">

              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />

              <span>Shared table order · {activeGuestsCount} guests connected</span>

            </div>

          )}



          {/* Unified Intelligent Bottom Command Bar */}

          {(() => {

            const activeTableOrders = tableOrders.filter(

              o => o.status !== 'CANCELLED' && o.payment_status !== 'PAID'

            );

            const hasActive = activeTableOrders.length > 0;

            const hasCart = cart.length > 0;



            if (!hasActive && !hasCart) return null;



            const isCashRequested = activeTableOrders.some(o => o.payment_status === 'CASH_REQUESTED');

            const isUpiPending = activeTableOrders.some(o => o.payment_status === 'UPI_VERIFICATION_PENDING');



            // Scenario 1: Diner has items in cart -> The primary action is ALWAYS their Cart / Order!

            // Clean, single high-impact bar with no conflicting buttons nested inside it.

            if (hasCart) {

              return (

                <button

                  type="button"

                  onClick={() => {

                    if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate(30);

                    setIsCartOpen(true);

                  }}

                  className="group w-full py-3.5 px-5 flex justify-between items-center text-white font-bold transition-all rounded-2xl active:scale-[0.99] cursor-pointer hover:brightness-105 animate-in slide-in-from-bottom-3 duration-200"

                  style={{ 

                    backgroundColor: templateProps.primaryColor,

                    boxShadow: `0 14px 36px -4px ${templateProps.primaryColor}55`

                  }}

                >

                  <div className="flex items-center gap-3">

                    <div className="w-7 h-7 flex items-center justify-center text-xs font-black rounded-full bg-white/20 shrink-0">

                      {cart.length}

                    </div>

                    <div className="text-left">

                      <span className="text-[14px] font-black tracking-tight block leading-tight">

                        {hasActive ? 'View Tray & Add to Order' : `Review Order (${cart.length} ${cart.length === 1 ? 'item' : 'items'})`}

                      </span>

                      {hasActive && (

                        <span className="text-[11px] opacity-85 font-medium block mt-0.5">

                          Adding to Table {locationName} Tab

                        </span>

                      )}

                    </div>

                  </div>

                  <div className="flex items-center gap-2">

                    <span className="text-[15px] font-extrabold tabular-nums">

                      ₹{cartTotal.toFixed(2)}

                    </span>

                    <ArrowRight size={17} className="opacity-80" />

                  </div>

                </button>

              );

            }



            // Scenario 2: Active dining session, cart is empty -> Full-width prominent black checkout & pay button

            if (hasActive && !hasCart) {

              const isHeldByOtherGuest = Boolean(

                activePaymentLock &&

                clientIdRef.current &&

                activePaymentLock.lockedByClientId !== clientIdRef.current &&

                (Date.now() - activePaymentLock.lockedAt < 75000)

              );



              if (isHeldByOtherGuest && activePaymentLock) {

                return (

                  <button

                    type="button"

                    onClick={() => {

                      if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate(30);

                      setIsBillModalOpen(true);

                    }}

                    className="w-full py-3.5 px-5 bg-amber-500 hover:bg-amber-600 active:scale-[0.99] text-white rounded-2xl shadow-xl flex items-center justify-between gap-3.5 transition-all cursor-pointer animate-in slide-in-from-bottom-3 duration-200"

                  >

                    <div className="flex items-center gap-3.5 min-w-0 text-left">

                      <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center text-white shrink-0 shadow-xs">

                        <Clock size={18} className="animate-pulse" />

                      </div>

                      <div className="min-w-0">

                        <h4 className="text-[14px] font-black tracking-tight text-white truncate">

                          Payment in Progress by {activePaymentLock.payerName}

                        </h4>

                        <p className="text-[11.5px] text-amber-100 font-medium truncate mt-0.5">

                          Settle via {activePaymentLock.paymentMethod === 'CASH' ? 'Cash' : 'UPI'} • Tap to view bill

                        </p>

                      </div>

                    </div>



                    <div className="flex items-center gap-2.5 shrink-0">

                      <span className="text-[16px] font-black tabular-nums text-white bg-white/20 px-2.5 py-1 rounded-xl">

                        ₹{runningGrandTotal.toFixed(2)}

                      </span>

                      <ArrowRight size={18} className="text-white/80" />

                    </div>

                  </button>

                );

              }



              return (

                <button

                  type="button"

                  onClick={() => {

                    if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate(30);

                    setIsBillModalOpen(true);

                  }}

                  className="w-full py-3.5 px-5 bg-zinc-950 hover:bg-black active:scale-[0.99] text-white rounded-2xl shadow-2xl border border-zinc-800/90 flex items-center justify-between gap-3.5 transition-all cursor-pointer group animate-in slide-in-from-bottom-3 duration-200"

                >

                  <div className="flex items-center gap-3.5 min-w-0 text-left">

                    <div className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center text-white shrink-0 border border-white/10 shadow-xs group-hover:scale-105 transition-transform">

                      <Receipt size={18} className="text-emerald-400" />

                    </div>

                    <div className="min-w-0">

                      <h4 className="text-[14px] font-black tracking-tight text-white truncate">

                        {isCashRequested

                          ? (billingMode === 'STAFF_ASSISTED' ? 'Bill Requested • Captain En Route' : 'Cash Waiter Called')

                          : isUpiPending

                          ? 'Verifying UPI Payment'

                          : 'View Table Bill'}

                      </h4>

                      <p className="text-[11.5px] text-zinc-400 font-medium truncate mt-0.5">

                        Table {locationName} • {totalOrderedDishesCount} {totalOrderedDishesCount === 1 ? 'dish' : 'dishes'} ordered • Tap to settle

                      </p>

                    </div>

                  </div>



                  <div className="flex items-center gap-2.5 shrink-0">

                    <span className="text-[16px] font-black tabular-nums text-emerald-400">

                      ₹{runningGrandTotal.toFixed(2)}

                    </span>

                    <ArrowRight size={18} className="text-zinc-400 group-hover:translate-x-1 group-hover:text-white transition-all" />

                  </div>

                </button>

              );

            }



            return null;

          })()}



        </div>

      </div>



      {/* MODALS */}

      <ModifiersSheet 

        item={selectedItem} 

        primaryColor={templateProps.primaryColor} 

        radius={templateProps.radius} 

        cardStyle={theme.card_style} 

        onClose={() => setSelectedItem(null)} 

        onAddToCart={(item: MenuItem, price: number) => { 

          updateCartAndBroadcast(prev => [...prev, { item, price }], { action: 'add', itemName: item.name }); 

          setSelectedItem(null); 

        }} 

      />



      <CartSheet 

        businessType={businessType} 

        isOpen={isCartOpen} 

        orderStatus="NEW" 

        cart={cart} 

        primaryColor={templateProps.primaryColor} 

        radius={templateProps.radius} 

        cardStyle={theme.card_style} 

        hasActiveSession={tableOrders.length > 0}

        roundNumber={tableOrders.length + 1}

        savedCustomerName={customerName || tableOrders[0]?.customer_name || ''}

        savedCustomerPhone={customerPhone || tableOrders[0]?.customer_phone || ''}

        promotionsConfig={promotionsConfig}

        restaurantId={restData?.id}

        restaurantName={restData?.name || theme?.name || 'Restaurant'}

        tableNo={locationName}

        onClose={() => setIsCartOpen(false)} 

        onClearCart={() => updateCartAndBroadcast(() => [], { action: 'clear' })} 

        onPlaceOrder={handlePlaceOrder}

        onOpenBill={() => setIsBillModalOpen(true)}

        onUpdateQuantity={handleUpdateQuantity}

        runningGrandTotal={runningGrandTotal}

        runningTableSubtotal={runningTableSubtotal}

        activeRoundsCount={tableOrders.length}

        taxSettings={restaurantConfig.taxSettings}

      />



      {isBillModalOpen && (

        <DigitalBillModal 

          key={tableOrders.map(o => o.id).join('_') || 'bill_modal'}

          isOpen={isBillModalOpen} 

          onClose={() => setIsBillModalOpen(false)} 

          restaurantId={restData?.id} 

          restaurantName={restData?.name} 

          tableNo={locationName} 

          orders={tableOrders} 

          upiId={restData?.upi_id || restData?.upi_vpa}

          promotionsConfig={promotionsConfig}

          customerPhone={customerPhone || tableOrders[0]?.customer_phone || ''}

          customerName={customerName || tableOrders[0]?.customer_name || ''}

          clientId={clientIdRef.current}

          activePaymentLock={activePaymentLock}

          onAcquireLock={handleAcquirePaymentLock}

          onReleaseLock={handleReleasePaymentLock}

          taxSettings={restaurantConfig.taxSettings}

          taxRate={restaurantConfig.taxSettings.gstType === 'COMPOSITION' ? 0 : (restaurantConfig.taxSettings.cgstRate + restaurantConfig.taxSettings.sgstRate)}

          serviceChargeRate={restaurantConfig.taxSettings.serviceChargeEnabled ? restaurantConfig.taxSettings.serviceChargeRate : 0}

          billingMode={billingMode}

          onPaymentSettled={(snapshot) => {

            const targetRestId = restData?.id || theme?.id;

            const cleanTable = (locationName || '').toLowerCase().trim().replace(/[^a-z0-9]/g, '');

            if (snapshot) {

              setSettlementSnapshot(snapshot);

            }

            try {

              if (targetRestId && cleanTable) {

                const unlockKey = `tabletapy_unlock_${targetRestId}_${cleanTable}`;

                localStorage.removeItem(unlockKey);

                sessionStorage.removeItem(unlockKey);

                removeSessionCookie(unlockKey);

                localStorage.removeItem(`tabletapy_cart_${targetRestId}_${locationName}`);

              }

            } catch {}

            setIsBillModalOpen(false);

            setTableOrders([]);

            setCart([]);

            cartRef.current = [];

            setIsTableUnlocked(false);

          }} 

        />

      )}



      {/* Guest Alert Popup Dialog */}

      {guestAlertModal && (

        <div className="fixed inset-0 z-[120] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150">

          <div className="bg-white rounded-3xl w-full max-w-sm p-6 shadow-2xl border border-zinc-200 text-center animate-in zoom-in-95 duration-150">

            <div className="w-12 h-12 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center mx-auto mb-3 shadow-inner">

              <AlertCircle size={24} />

            </div>

            <h4 className="text-[17px] font-bold text-zinc-900 tracking-tight">{guestAlertModal.title}</h4>

            <p className="text-[13px] text-zinc-600 mt-2 leading-relaxed">

              {guestAlertModal.message}

            </p>

            <button

              onClick={() => setGuestAlertModal(null)}

              className="mt-5 w-full py-3 bg-zinc-900 hover:bg-black text-white font-bold rounded-2xl text-[13px] shadow-sm transition-all cursor-pointer active:scale-95"

            >

              OK, Got it

            </button>

          </div>

        </div>

      )}

    </div>

  );

}

