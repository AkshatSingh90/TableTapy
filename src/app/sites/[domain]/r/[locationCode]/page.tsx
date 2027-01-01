"use client";

import React, { useState, useEffect, use, useMemo } from 'react';

import { createClient } from '@/utils/supabase/client';

import { Loader2, Check, Flame, Clock, Star, Camera, Receipt, Utensils, CheckCircle2, ChevronUp, Users, Sparkles as SparklesIcon, AlertCircle, Coins, ArrowRight, Bell, X, MapPin, KeyRound, ShieldCheck } from 'lucide-react';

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
import { extractCatalogMeta, isItemActiveForDaypart } from "@/utils/menuCatalogMeta";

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

  calculateMixedBillTaxes,

} from "@/utils/tax";
import {
  computeTablePayableSummary,
  computeSingleRoundTotal,
  extractCoinsRedeemedFromNotes,
  resolveMerchantUpiId,
} from "@/utils/paymentHelpers";
import { SyncBus } from "@/utils/syncBus";
import {
  GeoVerifyStatus,
  captureBrowserLocation,
  evaluateGuestLocation,
  formatDistanceLabel,
  formatGeoNoteTag,
  normalizeGeoActionMode,
  normalizeGeoRadiusMeters,
  sanitizeCoordinate,
} from "@/utils/venueGeolocation";
import {
  PromotionsConfig,
  DEFAULT_PROMOTIONS_CONFIG,
  sanitizePromotionsConfig,
  parsePromotionsFromBgImage,
  evaluateCoinsEarned,
  isFreeRewardCartEntry,
  hasFreeRewardInOrders,
  extractSessionCouponCodes,
  computePaidItemsSubtotal,
} from "@/utils/promotionsEngine";
import { getOptimizedImageUrl } from "@/utils/imagekitUpload";
import {
  CollaborativeCartEntry,
  generateBatchUuid,
  getCartLineSignature,
  ensureCartLineIds,
  subtractWinningItemsFromCart,
  mergeIncomingAddedItems,
  applyIncomingRemovals,
  isDuplicateOrderKeyError,
} from "@/utils/cartBatchSync";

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

function buildSettlementSnapshot(

  orders: any[], 

  rest: any, 

  tableNo: string, 

  promotions: any, 

  storedCoinsBalance: number = 0,

  isPayer: boolean = true,

  payerPhone?: string,

  payerName?: string,

  taxSettings?: TaxSettings,

  menuItems?: any[]

): SettlementData {

  const activeOrders = (orders || []).filter((o) => String(o?.status || '').toUpperCase() !== 'CANCELLED');

  const itemsMap = new Map<string, { name: string; count: number; price: number }>();

  activeOrders.forEach(ord => {

    (ord.items_json || []).forEach((entry: any) => {

      if (entry?.isVoided || entry?.is_voided || entry?.voided) return;

      const name = entry?.item?.name || entry?.name || 'Dish Item';

      const count = Number(entry?.quantity || 1);

      const price = isFreeRewardCartEntry(entry) ? 0 : Number(entry?.price || entry?.item?.basePrice || 0);

      const key = `${name}::${price}`;

      const existing = itemsMap.get(key);

      if (existing) {

        existing.count += count;

      } else {

        itemsMap.set(key, { name, count, price });

      }

    });

  });

  const effectiveTax: TaxSettings = taxSettings || (rest ? parseConfigFromRestaurant(rest).taxSettings : DEFAULT_TAX_SETTINGS);

  const promoCfg = sanitizePromotionsConfig(promotions);

  const payableSummary = computeTablePayableSummary(activeOrders, effectiveTax, undefined, {
    promotionsConfig: promoCfg,
    menuItems,
    isDineIn: true,
  });

  const subtotal = payableSummary.subtotal;
  const discount = payableSummary.discountAmount;
  const billCalc = payableSummary.billCalc;
  const grandTotal = payableSummary.grandTotal;

  const coinsRedeemed = extractCoinsRedeemedFromNotes(activeOrders);
  const earnedCoins = promoCfg.loyaltyEnabled
    ? evaluateCoinsEarned(subtotal, promoCfg).totalCoins
    : 0;

  const isValidReceiptGuestName = (raw?: string | null): boolean => {
    const trimmed = (raw || '').trim();
    if (!trimmed) return false;
    return !/^(captain:|table\s+|dine-in guest|takeaway guest|table guest|guest$)/i.test(trimmed);
  };

  const effectivePayerPhone = (payerPhone || activeOrders.map(o => o.customer_phone).find(Boolean) || '').replace(/\D/g, '');

  const rawGuestName = [payerName, ...activeOrders.map(o => o.customer_name)].find(isValidReceiptGuestName) || '';
  const effectivePayerName = rawGuestName || 'Table Guest';

  const netCoinsAfterSettle = Math.max(0, storedCoinsBalance - coinsRedeemed) + earnedCoins;

  return {

    settledAt: Date.now(),

    tableNo,

    restaurantId: rest?.id || '',

    restaurantName: rest?.name || 'Restaurant',

    logoUrl: rest?.logo_url,

    grandTotal,

    subtotal,

    discount,

    taxAmount: billCalc.totalGst,

    serviceChargeAmount: billCalc.serviceChargeAmount,

    cgstAmount: billCalc.cgstAmount,

    sgstAmount: billCalc.sgstAmount,

    effectiveCgstRate: billCalc.effectiveCgstRate,

    effectiveSgstRate: billCalc.effectiveSgstRate,

    isComposition: billCalc.isComposition,

    isInclusive: billCalc.isInclusive,

    earnedCoins,

    totalCoins: isPayer ? netCoinsAfterSettle : storedCoinsBalance,

    previousCoins: storedCoinsBalance,

    isPayer,

    payerName: effectivePayerName,

    payerPhone: effectivePayerPhone,

    customerPhone: effectivePayerPhone,

    customerName: rawGuestName || undefined,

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

  

  // Real-time Collaborative Cart State

  const [selectedItem, setSelectedItem] = useState<MenuItem | null>(null);

  const [isCartOpen, setIsCartOpen] = useState(false);

  const [cart, setCart] = useState<CollaborativeCartEntry[]>([]);

  const [partnerSubmittingBy, setPartnerSubmittingBy] = useState<string | null>(null);



  // Persistent Shared Running Table Orders (Synced via Supabase)

  const [tableOrders, setTableOrders] = useState<any[]>([]);

  const [isBillModalOpen, setIsBillModalOpen] = useState(false);
  const [billModalInitialView, setBillModalInitialView] = useState<'BILL' | 'FINALE_UPSELL'>('BILL');

  const [orderToast, setOrderToast] = useState<string | null>(null);

  const [syncToast, setSyncToast] = useState<string | null>(null);

  const [activeGuestsCount, setActiveGuestsCount] = useState<number>(1);
  const [itemOrderCounts, setItemOrderCounts] = useState<Record<string, number>>({});

  const [guestAlertModal, setGuestAlertModal] = useState<{ title: string; message: string } | null>(null);

  const [settlementSnapshot, setSettlementSnapshot] = useState<SettlementData | null>(null);
  const isReceiptOpenRef = React.useRef<boolean>(false);
  isReceiptOpenRef.current = Boolean(settlementSnapshot);

  useEffect(() => {
    if (settlementSnapshot) {
      try {
        channelRef.current?.untrack();
      } catch {}
    }
  }, [settlementSnapshot]);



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



  const handleCallWaiter = async (reason?: string) => {

    if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate([40, 60, 40]);

    setIsWaiterCalled(true);

    const requestLabel = (reason || '').trim() || 'Captain Requested';

    const targetRestId = restDataRef.current?.id;

    const payload = {

      tableNo: locationName,

      tableName: locationName,

      locationId: locationIdRef.current || locationId || '',

      customerName: customerName || 'Table Guest',

      customerPhone: customerPhone || '',

      requestType: requestLabel,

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

      setOrderToast(`${requestLabel} sent for Table ${locationName}. Captain notified!`);
      setTimeout(() => setIsWaiterCalled(false), 8000);

    } else {

      setIsWaiterCalled(false);

      setOrderToast(`Could not reach staff terminal. Please signal a nearby captain.`);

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

  const cartRef = React.useRef<CollaborativeCartEntry[]>([]);

  const cartBatchIdRef = React.useRef<string>(generateBatchUuid());

  const completedBatchIdsRef = React.useRef<Set<string>>(new Set());

  const lastClearedAtRef = React.useRef<number>(0);

  const placingOrderLockRef = React.useRef<boolean>(false);

  const partnerSubmitTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const clientIdRef = React.useRef<string>('');

  const restDataRef = React.useRef<any>(null);

  const locationNameRef = React.useRef<string>('');



  // Keep cartRef in sync with cart state

  useEffect(() => {

    cartRef.current = cart;

  }, [cart]);



  const tableOrdersRef = React.useRef<any[]>([]);

  const lastActiveOrdersRef = React.useRef<any[]>([]);

  const shownRejectedOrderIdsRef = React.useRef<Set<string>>(new Set());

  const extractRejectionReason = (note?: string | null): string => {
    if (!note) return '';
    const match = note.match(/\[REJECT_REASON:\s*([^\]]+)\]/i);
    return match?.[1]?.trim() || '';
  };

  type GeoModalStep = 'PRE_PROMPT' | 'LOCATING' | 'PIN_FALLBACK' | 'BLOCKED';
  interface GeoOrderResolution {
    geoTag: string;
    status: GeoVerifyStatus;
    requiresStaffApproval: boolean;
    distanceMeters?: number | null;
    reasonText?: string;
  }
  interface GeoVerifyModalState {
    step: GeoModalStep;
    pendingCheckout: any;
    statusReason?: GeoVerifyStatus;
    distanceMeters?: number | null;
    accuracyMeters?: number | null;
    message?: string;
  }
  const [geoVerifyModal, setGeoVerifyModal] = useState<GeoVerifyModalState | null>(null);
  const [geoPinInput, setGeoPinInput] = useState('');
  const [geoPinError, setGeoPinError] = useState('');
  const [geoModalBusy, setGeoModalBusy] = useState(false);
  const geoVerifiedSessionRef = React.useRef<boolean>(false);

  const getGeoVerifiedStorageKey = (restId?: string, table?: string) => {
    const cleanTbl = (table || locationNameRef.current || '').toLowerCase().trim().replace(/[^a-z0-9]/g, '');
    return restId && cleanTbl ? `tabletapy_geo_verified_${restId}_${cleanTbl}` : '';
  };

  const hasGeoSessionVerified = (restId?: string): boolean => {
    if (geoVerifiedSessionRef.current) return true;
    const key = getGeoVerifiedStorageKey(restId);
    if (!key || typeof window === 'undefined') return false;
    try {
      return sessionStorage.getItem(key) === '1';
    } catch {
      return false;
    }
  };

  const markGeoSessionVerified = (restId?: string) => {
    geoVerifiedSessionRef.current = true;
    const key = getGeoVerifiedStorageKey(restId);
    if (!key || typeof window === 'undefined') return;
    try {
      sessionStorage.setItem(key, '1');
    } catch {}
  };

  const clearGeoSessionVerified = (restId?: string, table?: string) => {
    geoVerifiedSessionRef.current = false;
    const key = getGeoVerifiedStorageKey(restId, table);
    if (!key || typeof window === 'undefined') return;
    try {
      sessionStorage.removeItem(key);
    } catch {}
  };

  const runSmartVenueGeoCheck = async (
    venueLat: number,
    venueLng: number,
    radiusMeters: number
  ): Promise<{
    verified: boolean;
    status: GeoVerifyStatus;
    distanceMeters: number | null;
    accuracyMeters: number | null;
  }> => {
    const first = await captureBrowserLocation({
      enableHighAccuracy: false,
      timeoutMs: 5000,
      maximumAgeMs: 60000,
    });
    if (!first.ok || first.lat === undefined || first.lng === undefined) {
      return {
        verified: false,
        status: first.errorStatus || 'UNAVAILABLE',
        distanceMeters: null,
        accuracyMeters: null,
      };
    }

    const firstEval = evaluateGuestLocation({
      guestLat: first.lat,
      guestLng: first.lng,
      accuracyMeters: first.accuracyMeters,
      venueLat,
      venueLng,
      radiusMeters,
    });
    if (firstEval.withinFence) {
      return {
        verified: true,
        status: 'VERIFIED',
        distanceMeters: firstEval.distanceMeters,
        accuracyMeters: firstEval.accuracyMeters,
      };
    }

    // Only do one bounded high-accuracy retry if the initial coarse reading had wide drift
    if (
      firstEval.status === 'LOW_ACCURACY' ||
      (firstEval.accuracyMeters !== null && firstEval.accuracyMeters > 90)
    ) {
      const retry = await captureBrowserLocation({
        enableHighAccuracy: true,
        timeoutMs: 4500,
        maximumAgeMs: 0,
      });
      if (retry.ok && retry.lat !== undefined && retry.lng !== undefined) {
        const retryEval = evaluateGuestLocation({
          guestLat: retry.lat,
          guestLng: retry.lng,
          accuracyMeters: retry.accuracyMeters,
          venueLat,
          venueLng,
          radiusMeters,
        });
        if (
          retryEval.withinFence ||
          (retryEval.accuracyMeters ?? 9999) <= (firstEval.accuracyMeters ?? 9999)
        ) {
          return {
            verified: retryEval.withinFence,
            status: retryEval.status,
            distanceMeters: retryEval.distanceMeters,
            accuracyMeters: retryEval.accuracyMeters,
          };
        }
      }
    }

    return {
      verified: false,
      status: firstEval.status,
      distanceMeters: firstEval.distanceMeters,
      accuracyMeters: firstEval.accuracyMeters,
    };
  };

  const describeGeoIssueForGuest = (
    status: GeoVerifyStatus,
    distanceMeters: number | null | undefined,
    restTitle: string
  ): string => {
    if (status === 'OUT_OF_RANGE') {
      const distText = distanceMeters !== null && distanceMeters !== undefined ? formatDistanceLabel(distanceMeters) : 'outside';
      return `Your device shows ~${distText} away from ${restTitle}. Please confirm you're seated inside the dining area.`;
    }
    if (status === 'LOW_ACCURACY') {
      return `Indoor GPS signal is too weak to pinpoint your table inside ${restTitle}.`;
    }
    if (status === 'DENIED') {
      return `Location permission is blocked in your browser or QR scanner app.`;
    }
    if (status === 'TIMEOUT') {
      return `Indoor GPS took too long to respond.`;
    }
    return `Location services appear turned off on your phone.`;
  };

  const promotionsConfigRef = React.useRef<any>(promotionsConfig);

  const customerCoinsBalanceRef = React.useRef<number>(customerCoinsBalance);
  const syncedCoinSessionsRef = React.useRef<Set<string>>(new Set());

  const applySettledCoinsOnce = (
    restId: string | undefined,
    phoneDigits: string,
    snapshot: SettlementData,
    candidateOrders: any[]
  ) => {
    if (!restId || phoneDigits.length !== 10) return;
    const sessionKey = candidateOrders.map((o: any) => o?.id).filter(Boolean).sort().join(',') || String(snapshot.settledAt);
    if (syncedCoinSessionsRef.current.has(sessionKey)) return;
    syncedCoinSessionsRef.current.add(sessionKey);
    const nextBalance = Math.max(0, Number(snapshot.totalCoins ?? customerCoinsBalanceRef.current));
    try {
      localStorage.setItem(`tabletapy_customer_coins_${restId}_${phoneDigits}`, nextBalance.toString());
    } catch {}
    customerCoinsBalanceRef.current = nextBalance;
    setCustomerCoinsBalance(nextBalance);
  };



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

          try {
            sessionStorage.setItem('tabletapy_pending_qr_source', 'QR');
          } catch {}

          currentUrl.searchParams.delete('scan');

          currentUrl.searchParams.delete('s');

          const newSearch = currentUrl.searchParams.toString();

          const cleanUrl = currentUrl.pathname + (newSearch ? `?${newSearch}` : '');

          window.history.replaceState({}, '', cleanUrl);

        }

      } catch {}

    }

  }, []);



  const persistCompletedBatch = React.useCallback((batchId: string | null | undefined, rId?: string, lName?: string) => {
    if (!batchId) return;
    completedBatchIdsRef.current.add(batchId);
    try {
      const targetRestId = rId || restDataRef.current?.id;
      const targetLoc = lName || locationNameRef.current;
      if (typeof window !== 'undefined' && targetRestId && targetLoc) {
        const cleanTbl = targetLoc.toLowerCase().trim().replace(/[^a-z0-9]/g, '');
        const key = `tabletapy_completed_batches_${targetRestId}_${cleanTbl}`;
        const existing = Array.from(completedBatchIdsRef.current).slice(-25);
        localStorage.setItem(key, JSON.stringify(existing));
      }
    } catch {}
  }, []);

  const clearPartnerSubmitBanner = React.useCallback(() => {
    if (partnerSubmitTimerRef.current) {
      clearTimeout(partnerSubmitTimerRef.current);
      partnerSubmitTimerRef.current = null;
    }
    setPartnerSubmittingBy(null);
  }, []);

  // Real-time collaborative cart receiver (shared across BroadcastChannel, storage events, and Supabase Realtime)

  const applyIncomingCart = React.useCallback((payload: any) => {

    if (!payload || payload.senderId === clientIdRef.current) return;

    const rId = restDataRef.current?.id;
    const lName = locationNameRef.current;

    if (payload.action === 'submitting') {
      if (payload.batchId && completedBatchIdsRef.current.has(payload.batchId)) return;
      if (!payload.batchId || payload.batchId === cartBatchIdRef.current) {
        if (partnerSubmitTimerRef.current) clearTimeout(partnerSubmitTimerRef.current);
        setPartnerSubmittingBy(payload.senderName || 'Table partner');
        partnerSubmitTimerRef.current = setTimeout(() => {
          setPartnerSubmittingBy(null);
          partnerSubmitTimerRef.current = null;
        }, 8000);
      }
      return;
    }

    if (payload.action === 'submit_failed') {
      clearPartnerSubmitBanner();
      return;
    }

    if (payload.action === 'order_placed') {
      clearPartnerSubmitBanner();
      const completedId = payload.completedBatchId || payload.batchId;
      persistCompletedBatch(completedId, rId, lName);
      lastClearedAtRef.current = Date.now();
      const nextBatchId = payload.nextBatchId || generateBatchUuid();
      cartBatchIdRef.current = nextBatchId;

      setCart([]);
      cartRef.current = [];
      setIsCartOpen(false);
      setSyncToast(`Table guest sent order to kitchen!`);

      try {
        if (rId && lName) {
          localStorage.removeItem(`tabletapy_cart_${rId}_${lName}`);
          localStorage.setItem(`tabletapy_cart_batch_${rId}_${lName}`, nextBatchId);
        }
      } catch {}

      channelRef.current?.track({
        clientId: clientIdRef.current,
        deviceId: clientIdRef.current,
        onlineAt: Date.now(),
        cart: [],
        cartBatchId: null,
        isSubmitting: false,
      }).catch(() => {});

      return;
    }

    if (payload.action === 'clear') {
      clearPartnerSubmitBanner();
      const clearedId = payload.clearedBatchId || payload.batchId;
      if (clearedId) persistCompletedBatch(clearedId, rId, lName);
      lastClearedAtRef.current = Date.now();
      const nextBatchId = payload.nextBatchId || generateBatchUuid();
      cartBatchIdRef.current = nextBatchId;

      setCart([]);
      cartRef.current = [];
      try {
        if (rId && lName) {
          localStorage.removeItem(`tabletapy_cart_${rId}_${lName}`);
          localStorage.setItem(`tabletapy_cart_batch_${rId}_${lName}`, nextBatchId);
        }
      } catch {}
      setSyncToast(`Table cart cleared`);
      return;
    }

    if (payload.action === 'guest_joined' && payload.senderName) {
      setSyncToast(`${payload.senderName} connected to Table ${locationNameRef.current || 'your table'}!`);
      return;
    }

    // Ignore stale cart packets belonging to an already-ordered batch or predating our last clear
    if (payload.batchId && completedBatchIdsRef.current.has(payload.batchId)) {
      return;
    }
    if (payload.action === 'initial_sync' && payload.timestamp && payload.timestamp <= lastClearedAtRef.current) {
      return;
    }

    const curCart = cartRef.current;
    let nextCart: CollaborativeCartEntry[] = curCart;

    if (payload.action === 'add' && Array.isArray(payload.addedItems) && payload.addedItems.length > 0) {
      nextCart = mergeIncomingAddedItems(curCart, payload.addedItems);
      if (payload.batchId) {
        cartBatchIdRef.current = curCart.length === 0
          ? payload.batchId
          : (payload.batchId < cartBatchIdRef.current ? payload.batchId : cartBatchIdRef.current);
      }
    } else if (payload.action === 'remove') {
      nextCart = applyIncomingRemovals(
        curCart,
        Array.isArray(payload.removedLineIds) ? payload.removedLineIds : [],
        Array.isArray(payload.removedSignatures) ? payload.removedSignatures : []
      );
    } else {
      const incomingCart = ensureCartLineIds(Array.isArray(payload.cart) ? payload.cart : []);
      if (curCart.length === 0) {
        nextCart = incomingCart;
        if (payload.batchId && incomingCart.length > 0) {
          cartBatchIdRef.current = payload.batchId;
        }
      } else if (payload.action === 'initial_sync') {
        nextCart = mergeIncomingAddedItems(curCart, incomingCart);
        if (payload.batchId && payload.batchId < cartBatchIdRef.current) {
          cartBatchIdRef.current = payload.batchId;
        }
      } else {
        if (incomingCart.length === curCart.length && JSON.stringify(incomingCart) === JSON.stringify(curCart)) {
          return;
        }
        nextCart = incomingCart;
      }
    }

    if (nextCart.length === curCart.length && JSON.stringify(nextCart) === JSON.stringify(curCart)) {
      return;
    }

    setCart(nextCart);
    cartRef.current = nextCart;

    // Cache to local storage
    try {
      if (rId && lName) {
        if (nextCart.length === 0) {
          localStorage.removeItem(`tabletapy_cart_${rId}_${lName}`);
        } else {
          localStorage.setItem(`tabletapy_cart_${rId}_${lName}`, JSON.stringify(nextCart));
          localStorage.setItem(`tabletapy_cart_batch_${rId}_${lName}`, cartBatchIdRef.current);
        }
      }
    } catch {}

    // Immediate user-friendly toast notification
    if (payload.action === 'add' && payload.itemName) {
      setSyncToast(`${payload.senderName || 'Table guest'} added ${payload.itemName}`);
    } else if (payload.action === 'remove' && payload.itemName) {
      setSyncToast(`${payload.senderName || 'Table guest'} removed ${payload.itemName}`);
    }

  }, [clearPartnerSubmitBanner, persistCompletedBatch]);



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
                if (cachedPayload.itemOrderCounts && typeof cachedPayload.itemOrderCounts === 'object') {
                  setItemOrderCounts(cachedPayload.itemOrderCounts);
                }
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

        if (typeof window !== 'undefined' && typeof navigator !== 'undefined' && navigator.onLine) {
          try {
            const scanKey = `tabletapy_scan_logged_${rest.id}_${loc.id}`;
            if (!sessionStorage.getItem(scanKey)) {
              sessionStorage.setItem(scanKey, '1');
              const scanSource = sessionStorage.getItem('tabletapy_pending_qr_source') || 'QR';
              sessionStorage.removeItem('tabletapy_pending_qr_source');
              void fetch('/api/public/scan', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                keepalive: true,
                body: JSON.stringify({
                  restaurantId: rest.id,
                  locationId: loc.id,
                  secureCode: loc.secure_code || locationCode,
                  tableName: loc.name,
                  source: scanSource,
                }),
              }).catch(() => {});
            }
          } catch {}
        }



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



        // Load completed batch IDs + active cart batch ID & local cart cache if present
        const cleanTblForBatch = (loc.name || '').toLowerCase().trim().replace(/[^a-z0-9]/g, '');
        try {
          const completedRaw = localStorage.getItem(`tabletapy_completed_batches_${rest.id}_${cleanTblForBatch}`);
          if (completedRaw) {
            const parsedIds = JSON.parse(completedRaw);
            if (Array.isArray(parsedIds)) {
              parsedIds.forEach((bid: string) => {
                if (typeof bid === 'string' && bid) completedBatchIdsRef.current.add(bid);
              });
            }
          }
          const savedBatchId = localStorage.getItem(`tabletapy_cart_batch_${rest.id}_${loc.name}`);
          if (savedBatchId && !completedBatchIdsRef.current.has(savedBatchId)) {
            cartBatchIdRef.current = savedBatchId;
          }
          const cached = localStorage.getItem(`tabletapy_cart_${rest.id}_${loc.name}`);
          if (cached) {
            const parsed = JSON.parse(cached);
            if (Array.isArray(parsed) && parsed.length > 0 && !completedBatchIdsRef.current.has(cartBatchIdRef.current)) {
              const hydrated = ensureCartLineIds(parsed, clientIdRef.current);
              setCart(hydrated);
              cartRef.current = hydrated;
            }
          }
        } catch {}

        // 3. Check for active running table orders (Shared Table State)
        const normLoc = normalizeTableIdentifier(loc.name);

        const { data: activeOrders } = await supabase
          .from('orders')
          .select('id, restaurant_id, table_no, items_json, total, status, payment_status, payment_method, customer_name, customer_phone, note, discount_amount, created_at')
          .eq('restaurant_id', rest.id)
          .neq('status', 'CANCELLED')
          .or('payment_status.is.null,payment_status.neq.PAID')
          .order('created_at', { ascending: true });

        const validActive = activeOrders
          ? activeOrders.filter((o: any) => normalizeTableIdentifier(o.table_no) === normLoc && o.payment_status !== 'PAID' && o.status !== 'CANCELLED')
          : [];

        // If the cached cartBatchId already exists in Postgres activeOrders, it was placed while offline -> clear & rotate
        if (validActive.some((o: any) => o.id === cartBatchIdRef.current)) {
          persistCompletedBatch(cartBatchIdRef.current, rest.id, loc.name);
          const freshBatch = generateBatchUuid();
          cartBatchIdRef.current = freshBatch;
          setCart([]);
          cartRef.current = [];
          try {
            localStorage.removeItem(`tabletapy_cart_${rest.id}_${loc.name}`);
            localStorage.setItem(`tabletapy_cart_batch_${rest.id}_${loc.name}`, freshBatch);
          } catch {}
        }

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
          .order('created_at', { ascending: false })
          .limit(150);

        const tableSettled = (settledOrders || [])
          .filter((o: any) => normalizeTableIdentifier(o.table_no) === normLoc)
          .sort((a: any, b: any) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());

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

                        restaurantConfigRef.current?.taxSettings,

                        items

                      );



                      if (isPayer && cleanMyPhone.length === 10 && rest?.id) {

                        applySettledCoinsOnce(rest.id, cleanMyPhone, snapshot, candidateOrders);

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

                    clearGeoSessionVerified(rest.id, loc.name);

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

                      const wasTrackedActive = tableOrdersRef.current.some(o => o.id === removedId);

                      setTableOrders(prev => prev.filter(o => o.id !== removedId));

                      if (wasTrackedActive && !shownRejectedOrderIdsRef.current.has(removedId)) {
                        shownRejectedOrderIdsRef.current.add(removedId);
                        const reasonText = extractRejectionReason(payload.new?.note);
                        setGuestAlertModal({
                          title: 'Order Not Confirmed',
                          message: reasonText
                            ? `Floor staff could not confirm this order: ${reasonText}. Please call your server or place a new order.`
                            : 'Floor staff declined this order. Please check with your server or place a new order.',
                        });
                      }

                    }

                    return;

                  }

                  // Patch active table orders directly from Realtime payload (avoids full table re-query on every phone)
                  if (payload.new && payload.new.payment_status !== 'PAID' && payload.new.status !== 'CANCELLED') {

                    const prevTracked = tableOrdersRef.current.find(o => o.id === payload.new.id);
                    if (prevTracked && prevTracked.status === 'NEW' && payload.new.status === 'PREPARING') {
                      setSyncToast('Order confirmed! Sent to the kitchen.');
                      setTimeout(() => setSyncToast(null), 4000);
                    }

                    if (payload.new.id && payload.new.id === cartBatchIdRef.current && cartRef.current.length > 0) {
                      clearPartnerSubmitBanner();
                      persistCompletedBatch(payload.new.id, rest.id, loc.name);
                      lastClearedAtRef.current = Date.now();
                      const leftover = subtractWinningItemsFromCart(cartRef.current, payload.new.items_json || []);
                      const nextBatchId = generateBatchUuid();
                      cartBatchIdRef.current = nextBatchId;
                      setCart(leftover);
                      cartRef.current = leftover;
                      if (leftover.length === 0) setIsCartOpen(false);
                      try {
                        if (leftover.length === 0) localStorage.removeItem(`tabletapy_cart_${rest.id}_${loc.name}`);
                        else localStorage.setItem(`tabletapy_cart_${rest.id}_${loc.name}`, JSON.stringify(leftover));
                        localStorage.setItem(`tabletapy_cart_batch_${rest.id}_${loc.name}`, nextBatchId);
                      } catch {}
                    }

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

            .on('broadcast', { event: 'payment_rejected' }, ({ payload }: any) => {

              setActivePaymentLock(null);

              activePaymentLockRef.current = null;

              setSyncToast(payload?.reason || 'Counter has not received payment yet. Please retry or pay Cash.');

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

                  restaurantConfigRef.current?.taxSettings,

                  items

                );



                // ONLY credit loyalty stars in localStorage if THIS device was the payer!

                if (isPayer && cleanMyPhone.length === 10 && rest?.id) {

                  applySettledCoinsOnce(rest.id, cleanMyPhone, snapshot, candidateOrders);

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

                  restaurantConfigRef.current?.taxSettings,

                  items

                );



                // ONLY credit loyalty stars in localStorage if THIS device was the payer!

                if (isPayer && cleanMyPhone.length === 10 && rest?.id) {

                  applySettledCoinsOnce(rest.id, cleanMyPhone, snapshot, candidateOrders);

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

              if (payload && payload.requesterId !== clientIdRef.current && cartRef.current.length > 0 && !completedBatchIdsRef.current.has(cartBatchIdRef.current)) {

                const syncPayload = {

                  cart: cartRef.current,

                  batchId: cartBatchIdRef.current,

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

                const mapCloudDish = (d: any): MenuItem & { gstRate?: number | null; hsnCode?: string | null } => {

                  const { cleanDescription, config } = extractVariantsFromDescription(d.description, Number(d.base_price || 0));
                  const catalogMeta = extractCatalogMeta(d).meta;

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
                    gstRate: catalogMeta.gstRate ?? null,
                    hsnCode: catalogMeta.hsnCode ?? "996331",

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

              let latestPeerCart: CollaborativeCartEntry[] | null = null;

              let latestPeerCartTime = 0;

              let latestPeerBatchId: string | null = null;



              for (const key of Object.keys(state)) {

                const entries = (state[key] as any[]) || [];

                for (const e of entries) {

                  const onlineAt = Number(e?.onlineAt) || 0;

                  const isLive = onlineAt === 0 || (now - onlineAt < 30000);

                  if (isLive) {

                    activeDeviceKeys.add(key);

                    // Only hydrate from peers with a live, uncompleted batch (prevents ghost-resurrection after order_placed)

                    const peerBatchId = typeof e?.cartBatchId === 'string' ? e.cartBatchId : null;

                    const isPeerBatchValid =
                      Boolean(peerBatchId) &&
                      !completedBatchIdsRef.current.has(peerBatchId!) &&
                      onlineAt > lastClearedAtRef.current &&
                      !e?.isSubmitting;

                    if (key !== clientIdRef.current && isPeerBatchValid && Array.isArray(e?.cart) && e.cart.length > 0) {

                      if (onlineAt >= latestPeerCartTime) {

                        latestPeerCartTime = onlineAt;

                        latestPeerCart = e.cart;

                        latestPeerBatchId = peerBatchId;

                      }

                    }

                  }

                }

              }



              // Hydrate empty cart from active peer if present

              if (cartRef.current.length === 0 && latestPeerCart && latestPeerCart.length > 0 && latestPeerBatchId) {

                const hydrated = ensureCartLineIds(latestPeerCart, clientIdRef.current);

                cartBatchIdRef.current = latestPeerBatchId;

                setCart(hydrated);

                cartRef.current = hydrated;

                try {

                  const rId = restDataRef.current?.id || rest?.id;

                  const lName = locationNameRef.current || loc?.name;

                  if (rId && lName) {

                    localStorage.setItem(`tabletapy_cart_${rId}_${lName}`, JSON.stringify(hydrated));

                    localStorage.setItem(`tabletapy_cart_batch_${rId}_${lName}`, latestPeerBatchId);

                  }

                } catch {}

              }



              // Always at least 1 (current diner), deduplicated by stable device key

              const count = Math.max(1, activeDeviceKeys.size);

              setActiveGuestsCount(count);

            })

            .subscribe((status: string) => {

              if (status === 'SUBSCRIBED') {

                // Track this device's presence only when actively browsing menu (never when viewing post-payment receipt)

                if (!isReceiptOpenRef.current) {
                  activeChannel.track({

                    clientId: clientIdRef.current,

                    deviceId: clientIdRef.current,

                    viewMode: 'MENU',

                    onlineAt: Date.now(),

                    cart: cartRef.current,

                    cartBatchId: cartRef.current.length > 0 ? cartBatchIdRef.current : null,

                    isSubmitting: placingOrderLockRef.current,

                  }).catch(() => {});
                }



                // Ask peers if there's already an active cart

                activeChannel.send({

                  type: 'broadcast',

                  event: 'request_cart_state',

                  payload: { requesterId: clientIdRef.current }

                }).catch(() => {});

              }

            });



          configGlobalChannel = supabase

            .channel('restaurant_config_global')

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

            .channel(`restaurant_config_${rest.id}`)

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



          // Load Saved Promotions Config (cloud bg_image first so customer phones receive owner rules)

          let loadedConfig = parsePromotionsFromBgImage(rest.bg_image);

          try {

            if (!rest.bg_image || !String(rest.bg_image).includes("promotionsConfig")) {

              const savedPromo = localStorage.getItem(`tabletapy_promotions_config_${rest.id}`);

              if (savedPromo) {

                loadedConfig = sanitizePromotionsConfig(JSON.parse(savedPromo));

              }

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

            const activeNow = menuData.filter((d: any) =>
              isItemActiveForDaypart(extractCatalogMeta(d).meta.dayparts)
            );

            const mappedItems = activeNow.map((d: any) => {

              const { cleanDescription, config } = extractVariantsFromDescription(d.description, Number(d.base_price || 0));
              const catalogMeta = extractCatalogMeta(d).meta;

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
                gstRate: catalogMeta.gstRate ?? null,
                hsnCode: catalogMeta.hsnCode ?? "996331",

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

      if (activeChannel && !isReceiptOpenRef.current && typeof document !== 'undefined' && document.visibilityState === 'visible') {

        activeChannel.track({

          clientId: clientIdRef.current,

          deviceId: clientIdRef.current,

          viewMode: 'MENU',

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

          setPromotionsConfig(sanitizePromotionsConfig(JSON.parse(e.newValue)));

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

          const newlyCancelled = latest.filter(
            (o: any) =>
              o.status === 'CANCELLED' &&
              !shownRejectedOrderIdsRef.current.has(o.id) &&
              tableOrdersRef.current.some(prevOrd => prevOrd.id === o.id)
          );
          if (newlyCancelled.length > 0) {
            const latestCancelled = newlyCancelled[newlyCancelled.length - 1];
            shownRejectedOrderIdsRef.current.add(latestCancelled.id);
            const reasonText = extractRejectionReason(latestCancelled.note);
            setGuestAlertModal({
              title: 'Order Not Confirmed',
              message: reasonText
                ? `Floor staff could not confirm this order: ${reasonText}. Please call your server or place a new order.`
                : 'Floor staff declined this order. Please check with your server or place a new order.',
            });
          }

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

                    restaurantConfigRef.current?.taxSettings,

                    items

                  );

                  const cleanMyPhone = (customerPhone || '').replace(/\D/g, '');
                  if (cleanMyPhone.length === 10 && restData?.id) {
                    applySettledCoinsOnce(restData.id, cleanMyPhone, snapshot, candidateOrders);
                  }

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

                clearGeoSessionVerified(restData.id, locationName);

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

  // Keep Table Unlock Modal PIN synced live with POS & Captain whenever table is locked/cleared
  useEffect(() => {
    if (!restData?.id || !locationName || isTableUnlocked) return;
    let cancelled = false;
    const normLoc = normalizeTableIdentifier(locationName);

    const refreshPinForLockedTable = async () => {
      try {
        const [{ data: activeOrd }, { data: paidOrd }] = await Promise.all([
          supabase
            .from('orders')
            .select('id, table_no, note, status, payment_status, created_at')
            .eq('restaurant_id', restData.id)
            .neq('status', 'CANCELLED')
            .or('payment_status.is.null,payment_status.neq.PAID')
            .order('created_at', { ascending: true }),
          supabase
            .from('orders')
            .select('id, table_no, created_at, payment_status')
            .eq('restaurant_id', restData.id)
            .eq('payment_status', 'PAID')
            .order('created_at', { ascending: false })
            .limit(150),
        ]);

        if (cancelled) return;
        const tActive = (activeOrd || []).filter(
          (o: any) => normalizeTableIdentifier(o.table_no) === normLoc && o.payment_status !== 'PAID' && o.status !== 'CANCELLED'
        );
        const tSettled = (paidOrd || [])
          .filter((o: any) => normalizeTableIdentifier(o.table_no) === normLoc)
          .sort((a: any, b: any) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());

        const { pin: freshPin } = resolveTablePinAndSeed(locationName, tActive, tSettled);
        setTableSessionPin(freshPin);
      } catch {
        // Keep current expected PIN on transient offline error
      }
    };

    void refreshPinForLockedTable();
    const onFocusOrVisible = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void refreshPinForLockedTable();
      }
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', onFocusOrVisible);
    }
    return () => {
      cancelled = true;
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', onFocusOrVisible);
      }
    };
  }, [isTableUnlocked, restData?.id, locationName, tableOrders]);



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

  const runningPayableSummary = computeTablePayableSummary(
    activeRunningOrders,
    restaurantConfig.taxSettings,
    undefined,
    { promotionsConfig, menuItems: items, isDineIn: true }
  );

  const runningTableSubtotal = runningPayableSummary.subtotal;

  const runningBillCalc = runningPayableSummary.billCalc;

  const runningTableGST = runningBillCalc.totalGst;

  const runningGrandTotal = runningPayableSummary.grandTotal;

  const totalOrderedDishesCount = activeRunningOrders.reduce((sum, o) => {

    return sum + (o.items_json || []).reduce((acc: number, curr: any) => (
      curr?.isVoided || curr?.is_voided || curr?.voided ? acc : acc + (curr.quantity || 1)
    ), 0);

  }, 0);



  const updateCartAndBroadcast = (

    updater: (prev: CollaborativeCartEntry[]) => CollaborativeCartEntry[],

    meta?: {
      action: 'add' | 'remove' | 'clear' | 'order_placed';
      itemName?: string;
      completedBatchId?: string;
      nextBatchId?: string;
    }

  ) => {

    const prevCart = cartRef.current;

    const rawNextCart = updater(prevCart);

    const nextCart = ensureCartLineIds(rawNextCart, clientIdRef.current);

    cartRef.current = nextCart;

    setCart(nextCart);



    const rId = restDataRef.current?.id || restData?.id || theme?.id;

    const lName = locationNameRef.current || locationName;

    const action = meta?.action || 'update';



    const currentBatchId = cartBatchIdRef.current || generateBatchUuid();

    if (action === 'order_placed' || action === 'clear') {

      const finishedBatchId = meta?.completedBatchId || currentBatchId;

      persistCompletedBatch(finishedBatchId, rId, lName);

      lastClearedAtRef.current = Date.now();

      const freshBatchId = meta?.nextBatchId || generateBatchUuid();

      cartBatchIdRef.current = freshBatchId;

    } else if (nextCart.length > 0 && (!cartBatchIdRef.current || completedBatchIdsRef.current.has(cartBatchIdRef.current))) {

      cartBatchIdRef.current = generateBatchUuid();

    }



    const activeBatchId = cartBatchIdRef.current;

    const prevIds = new Set(prevCart.map((c) => c._lineId).filter(Boolean));

    const nextIds = new Set(nextCart.map((c) => c._lineId).filter(Boolean));

    const addedItems = nextCart.filter((c) => !c._lineId || !prevIds.has(c._lineId));

    const removedItems = prevCart.filter((c) => c._lineId && !nextIds.has(c._lineId));

    const removedLineIds = removedItems.map((c) => c._lineId!).filter(Boolean);

    const removedSignatures = removedItems.map((c) => getCartLineSignature(c));



    // 1. Immediately persist locally to localStorage

    try {

      if (typeof window !== 'undefined' && rId && lName) {

        if (nextCart.length === 0) {

          localStorage.removeItem(`tabletapy_cart_${rId}_${lName}`);

        } else {

          localStorage.setItem(`tabletapy_cart_${rId}_${lName}`, JSON.stringify(nextCart));

        }

        localStorage.setItem(`tabletapy_cart_batch_${rId}_${lName}`, activeBatchId);

      }

    } catch {}



    const payload = {

      cart: nextCart,

      batchId: action === 'order_placed' || action === 'clear' ? (meta?.completedBatchId || currentBatchId) : activeBatchId,

      completedBatchId: action === 'order_placed' ? (meta?.completedBatchId || currentBatchId) : undefined,

      clearedBatchId: action === 'clear' ? currentBatchId : undefined,

      nextBatchId: action === 'order_placed' || action === 'clear' ? activeBatchId : undefined,

      addedItems: action === 'add' ? addedItems : undefined,

      removedLineIds: action === 'remove' ? removedLineIds : undefined,

      removedSignatures: action === 'remove' ? removedSignatures : undefined,

      senderId: clientIdRef.current,

      senderName: customerName || 'Table guest',

      action,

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



        // Track presence with latest cart + batchId

        channelRef.current.track({

          clientId: clientIdRef.current,

          deviceId: clientIdRef.current,

          onlineAt: Date.now(),

          cart: nextCart,

          cartBatchId: nextCart.length > 0 ? activeBatchId : null,

          isSubmitting: placingOrderLockRef.current,

        }).catch(() => {});

      } catch (err) {

        console.warn('Realtime channel dispatch exception:', err);

      }

    }

  };



  const handleUpdateQuantity = (item: MenuItem, delta: number) => {

    const isRewardItem = isFreeRewardCartEntry(item);

    updateCartAndBroadcast(prev => {

      if (delta > 0) {

        if (isRewardItem && prev.some(c => isFreeRewardCartEntry(c))) {
          return prev;
        }

        const matchedExisting = prev.find(
          c => c.item.id === item.id && (c.item.notes || '') === (item.notes || '') && (c.item.portionName || '') === (item.portionName || '')
        );

        const resolvedUnitPrice = isRewardItem
          ? 0
          : Number(matchedExisting?.price ?? item.basePrice ?? 0);

        return [...prev, { item, price: resolvedUnitPrice, _lineId: generateBatchUuid(), _addedBy: clientIdRef.current }];

      }

      const idx = isRewardItem
        ? prev.findIndex(c => isFreeRewardCartEntry(c))
        : prev.findIndex(c => c.item.id === item.id && (c.item.notes || '') === (item.notes || '') && (c.item.portionName || '') === (item.portionName || ''));

      const fallbackIdx = idx !== -1 ? idx : prev.findIndex(c => c.item.id === item.id);

      if (fallbackIdx !== -1) {

        const next = [...prev];

        next.splice(fallbackIdx, 1);

        return next;

      }

      return prev;

    }, { action: delta > 0 ? 'add' : 'remove', itemName: item.name });

  };



  // Place order round to the active table session (Idempotent per cartBatchId in Postgres)

  const handlePlaceOrder = async (checkoutData: any) => {

    const targetRestId = restData?.id || theme?.id;

    if (!targetRestId) {

      setGuestAlertModal({ title: "Configuration Error", message: "Restaurant configuration is missing or unavailable." });

      return false;

    }

    if (placingOrderLockRef.current) {

      return false;

    }

    const isDirectRound = Array.isArray(checkoutData?.directItems) && checkoutData.directItems.length > 0;
    const currentCart: any[] = isDirectRound
      ? checkoutData.directItems
      : cartRef.current && cartRef.current.length > 0
      ? cartRef.current
      : cart;

    if (!currentCart || currentCart.length === 0) {

      setGuestAlertModal({ title: "Cart Empty", message: "Your cart is empty or was already submitted by your table partner!" });

      setIsCartOpen(false);

      return false;

    }

    // Anti-Fraud check: Ensure active celebration modal is not currently open

    if (settlementSnapshot) {

      setGuestAlertModal({

        title: "Dining Session Closed",

        message: "This dining session was settled. Please close the receipt view to place a new order."

      });

      return false;

    }

    const activeBatchId = isDirectRound
      ? generateBatchUuid()
      : cartBatchIdRef.current || generateBatchUuid();

    if (!isDirectRound) {
      cartBatchIdRef.current = activeBatchId;
    }

    // If this exact batch was already submitted locally or via peer broadcast, don't double-insert

    if (!isDirectRound && completedBatchIdsRef.current.has(activeBatchId)) {

      const nextBatchId = generateBatchUuid();

      cartBatchIdRef.current = nextBatchId;

      setCart([]);

      cartRef.current = [];

      setIsCartOpen(false);

      return true;

    }

    // ─── VENUE GEOLOCATION GUARD (ROUND 1 ONLY; REPEAT ROUNDS FIRE IMMEDIATELY) ───
    const liveGeoCfg = restaurantConfigRef.current || restaurantConfig;
    const venueLat = sanitizeCoordinate(liveGeoCfg.geoFenceLat, 'lat');
    const venueLng = sanitizeCoordinate(liveGeoCfg.geoFenceLng, 'lng');
    const venueRadius = normalizeGeoRadiusMeters(liveGeoCfg.geoFenceRadiusMeters);
    const geoActionMode = normalizeGeoActionMode(liveGeoCfg.geoFenceAction);
    const hasConfirmedActiveSessionNow = tableOrdersRef.current.some(
      (o: any) => o.status !== 'NEW' && o.status !== 'CANCELLED' && o.payment_status !== 'PAID'
    );

    let resolvedGeoForOrder: GeoOrderResolution | undefined = checkoutData?.geoResolution;

    if (
      liveGeoCfg.geoFenceEnabled &&
      venueLat !== null &&
      venueLng !== null &&
      !hasConfirmedActiveSessionNow &&
      !hasGeoSessionVerified(targetRestId) &&
      !resolvedGeoForOrder
    ) {
      let permState: string = 'prompt';
      try {
        if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
          const perm = await navigator.permissions.query({ name: 'geolocation' as PermissionName });
          permState = perm?.state || 'prompt';
        }
      } catch {}

      const restDisplay = restData?.name || theme?.name || 'this restaurant';

      if (permState === 'granted') {
        const probe = await runSmartVenueGeoCheck(venueLat, venueLng, venueRadius);
        if (probe.verified) {
          markGeoSessionVerified(targetRestId);
          resolvedGeoForOrder = {
            status: 'VERIFIED',
            geoTag: formatGeoNoteTag({
              status: 'VERIFIED',
              distanceMeters: probe.distanceMeters,
              accuracyMeters: probe.accuracyMeters,
            }),
            requiresStaffApproval: false,
            distanceMeters: probe.distanceMeters,
          };
        } else if (geoActionMode === 'SMART_CONFIRM') {
          resolvedGeoForOrder = {
            status: probe.status,
            geoTag: formatGeoNoteTag({
              status: probe.status,
              distanceMeters: probe.distanceMeters,
              accuracyMeters: probe.accuracyMeters,
            }),
            requiresStaffApproval: true,
            distanceMeters: probe.distanceMeters,
            reasonText: describeGeoIssueForGuest(probe.status, probe.distanceMeters, restDisplay),
          };
        } else {
          setGeoPinInput('');
          setGeoPinError('');
          setGeoVerifyModal({
            step: geoActionMode === 'PIN_OR_CONFIRM' ? 'PIN_FALLBACK' : 'BLOCKED',
            pendingCheckout: checkoutData,
            statusReason: probe.status,
            distanceMeters: probe.distanceMeters,
            accuracyMeters: probe.accuracyMeters,
            message: describeGeoIssueForGuest(probe.status, probe.distanceMeters, restDisplay),
          });
          return false;
        }
      } else if (permState === 'denied') {
        if (geoActionMode === 'SMART_CONFIRM') {
          resolvedGeoForOrder = {
            status: 'DENIED',
            geoTag: formatGeoNoteTag({ status: 'DENIED' }),
            requiresStaffApproval: true,
            reasonText: describeGeoIssueForGuest('DENIED', null, restDisplay),
          };
        } else {
          setGeoPinInput('');
          setGeoPinError('');
          setGeoVerifyModal({
            step: geoActionMode === 'PIN_OR_CONFIRM' ? 'PIN_FALLBACK' : 'BLOCKED',
            pendingCheckout: checkoutData,
            statusReason: 'DENIED',
            message: describeGeoIssueForGuest('DENIED', null, restDisplay),
          });
          return false;
        }
      } else {
        setGeoPinInput('');
        setGeoPinError('');
        setGeoVerifyModal({
          step: 'PRE_PROMPT',
          pendingCheckout: checkoutData,
          message: `Quick 1-time check so ${restDisplay} confirms your order is for ${locationName || 'your table'}.`,
        });
        return false;
      }
    }

    placingOrderLockRef.current = true;

    const senderDisplay = checkoutData?.name || customerName || 'Table partner';

    // Notify table partners immediately (<50ms) so their submit button shows in-flight status

    if (!isDirectRound) {
      try {

        const submitSignal = {

          action: 'submitting',

          batchId: activeBatchId,

          senderId: clientIdRef.current,

          senderName: senderDisplay,

          timestamp: Date.now(),

        };

        localBcRef.current?.postMessage(submitSignal);

        channelRef.current?.send({

          type: 'broadcast',

          event: 'cart_change',

          payload: submitSignal,

        }).catch(() => {});

        channelRef.current?.track({

          clientId: clientIdRef.current,

          deviceId: clientIdRef.current,

          onlineAt: Date.now(),

          cart: currentCart,

          cartBatchId: activeBatchId,

          isSubmitting: true,

        }).catch(() => {});

      } catch {}
    }

    const emitSubmitFailed = () => {
      if (isDirectRound) return;
      try {

        const failSignal = {

          action: 'submit_failed',

          batchId: activeBatchId,

          senderId: clientIdRef.current,

          timestamp: Date.now(),

        };

        localBcRef.current?.postMessage(failSignal);

        channelRef.current?.send({ type: 'broadcast', event: 'cart_change', payload: failSignal }).catch(() => {});

        channelRef.current?.track({

          clientId: clientIdRef.current,

          deviceId: clientIdRef.current,

          onlineAt: Date.now(),

          cart: cartRef.current,

          cartBatchId: activeBatchId,

          isSubmitting: false,

        }).catch(() => {});

      } catch {}

    };

    try {

      // 0. Pre-flight check: Verify items in cart are not sold out (86'd)

      const cartItemIds = Array.from(new Set(currentCart.map(c => c.item.id).filter(Boolean)));

      if (cartItemIds.length > 0) {

        const { data: stockCheck } = await supabase

          .from('menu_items_v2')

          .select('id, name, is_available')

          .in('id', cartItemIds);

        const soldOutItems = (stockCheck || []).filter(item => !item.is_available);

        if (soldOutItems.length > 0) {

          const soldOutNames = soldOutItems.map(i => i.name).join(', ');

          emitSubmitFailed();

          setGuestAlertModal({ title: "Item Sold Out", message: `${soldOutNames} just sold out and cannot be prepared. We have removed it from your cart.` });

          const soldOutIds = new Set(soldOutItems.map(i => i.id));

          updateCartAndBroadcast(prev => prev.filter(c => !soldOutIds.has(c.item.id)), { action: 'remove' });

          return false;

        }

      }

      // 1. Determine active unpaid dining session ID (using normalized table filter if local state is empty)

      let activeExistingOrders = tableOrdersRef.current.filter(o => o.payment_status !== 'PAID' && o.status !== 'CANCELLED');

      if (activeExistingOrders.length === 0) {

        const normLoc = normalizeTableIdentifier(locationName);

        const { data: openOrders } = await supabase

          .from('orders')

          .select('*')

          .eq('restaurant_id', targetRestId)

          .neq('status', 'CANCELLED')

          .or('payment_status.is.null,payment_status.neq.PAID')

          .order('created_at', { ascending: true });

        activeExistingOrders = (openOrders || []).filter(
          (o: any) => normalizeTableIdentifier(o.table_no) === normLoc && o.payment_status !== 'PAID' && o.status !== 'CANCELLED'
        );

      }

      let currentSessionId: string;

      if (activeExistingOrders.length > 0) {

        const existingSessionId = extractSessionId(activeExistingOrders[0].note);

        currentSessionId = existingSessionId || `sess_${activeExistingOrders[0].id}`;

      } else {

        currentSessionId = generateSessionId();

      }

      const noteWithSession = attachSessionToNote(checkoutData.note, currentSessionId);

      const finalNoteWithPin = tableSessionPin 

        ? `${noteWithSession} [PIN:${tableSessionPin}]`.trim() 

        : noteWithSession;

      const promoCfgLive = sanitizePromotionsConfig(promotionsConfigRef.current || promotionsConfig);
      const alreadyClaimedRewardOnTable = hasFreeRewardInOrders(activeExistingOrders);
      const paidTableSpendBeforeRound = computePaidItemsSubtotal(activeExistingOrders);
      const paidCartSpendNow = computePaidItemsSubtotal([], currentCart);
      const totalPaidTableSpend = paidTableSpendBeforeRound + paidCartSpendNow;
      const freeItemBoosterActive =
        promoCfgLive.cartBoosterEnabled &&
        promoCfgLive.cartBoosterType === 'FREE_ITEM' &&
        Boolean(promoCfgLive.cartBoosterFreeItemName);
      const qualifiesForFreeReward =
        freeItemBoosterActive && totalPaidTableSpend >= (promoCfgLive.cartBoosterMinSpend || 0);

      let seenRewardInThisCart = false;
      let strippedRewardReason: 'ALREADY_CLAIMED' | 'MIN_SPEND' | null = null;
      const validatedCart: any[] = [];

      for (const entry of currentCart) {
        if (isFreeRewardCartEntry(entry)) {
          if (alreadyClaimedRewardOnTable || seenRewardInThisCart) {
            strippedRewardReason = strippedRewardReason || 'ALREADY_CLAIMED';
            continue;
          }
          if (!qualifiesForFreeReward) {
            strippedRewardReason = 'MIN_SPEND';
            continue;
          }
          seenRewardInThisCart = true;
          validatedCart.push({
            ...entry,
            price: 0,
            isFreeReward: true,
            item: { ...(entry.item || {}), basePrice: 0, isFreeReward: true },
          });
        } else {
          const matchedDish = items.find(
            (m: any) => m.id === entry?.item?.id || m.name === (entry?.item?.name || entry?.name)
          ) as any;
          validatedCart.push({
            ...entry,
            gstRate: entry?.gstRate ?? entry?.item?.gstRate ?? matchedDish?.gstRate ?? null,
            hsnCode: entry?.hsnCode ?? entry?.item?.hsnCode ?? matchedDish?.hsnCode ?? '996331',
          });
        }
      }

      if (strippedRewardReason) {
        updateCartAndBroadcast(() => validatedCart, { action: 'remove' });
      }

      if (validatedCart.length === 0) {
        emitSubmitFailed();
        setGuestAlertModal({
          title: strippedRewardReason === 'ALREADY_CLAIMED' ? 'Reward Already Claimed' : 'Minimum Spend Required',
          message:
            strippedRewardReason === 'ALREADY_CLAIMED'
              ? 'Complimentary Cart Privilege rewards can only be claimed once per table session.'
              : `Please spend at least ₹${Math.round(promoCfgLive.cartBoosterMinSpend || 0)} on paid dishes to claim your free item.`,
        });
        return false;
      }

      const existingSessionCoupons = extractSessionCouponCodes(activeExistingOrders);
      const canApplyRoundPromo = existingSessionCoupons.length === 0;
      const promoDiscount = canApplyRoundPromo ? Math.max(0, Number(checkoutData?.promoDiscount || 0)) : 0;

      const roundTotal = computeSingleRoundTotal(validatedCart, restaurantConfig.taxSettings, {
        discountAmount: promoDiscount,
        menuItems: items,
        isDineIn: true,
      });

      const approvalScope = restaurantConfig.qrApprovalScope || 'FIRST_ORDER_ONLY';

      const hasVerifiedActiveSession = activeExistingOrders.some(
        (o: any) => o.status !== 'NEW' && o.status !== 'CANCELLED' && o.payment_status !== 'PAID'
      );

      const geoForcesApproval = Boolean(resolvedGeoForOrder?.requiresStaffApproval);

      const isApprovalMode =
        (restaurantConfig.qrOrderMode === 'OPEN_STAFF_APPROVAL' &&
          (approvalScope === 'EVERY_ORDER' || !hasVerifiedActiveSession)) ||
        geoForcesApproval;

      const finalNote = isApprovalMode

        ? `${finalNoteWithPin} [QR_PENDING_APPROVAL]`.trim()

        : finalNoteWithPin;

      const upsellNames = Array.from(
        new Set<string>(
          validatedCart
            .filter((c: any) => Boolean(c?._isUpsell || c?.item?._isUpsell))
            .map((c: any) => String(c?.item?.name || '').trim())
            .filter(Boolean)
        )
      );
      const freeRewardItems = validatedCart
        .filter((c: any) => isFreeRewardCartEntry(c))
        .map((c: any) => String(c?.item?.name || '').trim())
        .filter(Boolean);

      const alreadyHasBoosterTag = activeExistingOrders.some(
        (o: any) => String(o?.status || '').toUpperCase() !== 'CANCELLED' && /\[BOOSTER:/i.test(String(o?.note || ''))
      );

      const extraPromoParts = [
        resolvedGeoForOrder?.geoTag || '',
        canApplyRoundPromo && checkoutData?.promoTag ? String(checkoutData.promoTag) : '',
        !alreadyHasBoosterTag && checkoutData?.boosterTag ? String(checkoutData.boosterTag) : '',
        ...upsellNames.map((n: string) => `[UPSELL:${n}]`),
        ...freeRewardItems.map((n: string) => `[FREE_REWARD:${n}]`),
      ].filter(Boolean);

      const noteWithPromos = [finalNote, ...extraPromoParts].filter(Boolean).join(' ').trim();

      const orderStatus = isApprovalMode ? 'NEW' : 'PREPARING';

      const locId = locationIdRef.current || locationId;

      const finalNoteWithTid = locId

        ? `${noteWithPromos} [tid:${locId}]`.trim()

        : noteWithPromos;

      // Primary-key idempotency (`id = activeBatchId`): concurrent clicks on 2 devices collide atomically in Postgres (23505)

      const payload = {

        id: activeBatchId,

        restaurant_id: targetRestId,

        total: roundTotal,

        status: orderStatus,

        note: finalNoteWithTid,

        items_json: validatedCart,

        table_no: locationName,

        customer_name: checkoutData.name || customerName || 'Table Guest',

        customer_phone: checkoutData.phone || customerPhone || '',

        payment_method: checkoutData.payMethod || 'PAY_AT_END',

        payment_status: 'PENDING'

      };

      const response = await supabase.from('orders').insert(payload).select();

      if (response.error) {

        // 2. Concurrent collision on the SAME batchId (23505 / HTTP 409): Partner already inserted it atomically!

        if (isDuplicateOrderKeyError(response.error)) {

          const { data: winningOrder } = await supabase

            .from('orders')

            .select('*')

            .eq('id', activeBatchId)

            .maybeSingle();

          persistCompletedBatch(activeBatchId, targetRestId, locationName);

          lastClearedAtRef.current = Date.now();

          if (winningOrder && winningOrder.status !== 'CANCELLED' && winningOrder.payment_status !== 'PAID') {

            setTableOrders(prev => {

              const map = new Map(prev.map(o => [o.id, o]));

              map.set(winningOrder.id, winningOrder);

              return Array.from(map.values()).sort(

                (a: any, b: any) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()

              );

            });

          }

          const leftoverItems = winningOrder

            ? subtractWinningItemsFromCart(cartRef.current, winningOrder.items_json || [])

            : [];

          const freshBatchId = generateBatchUuid();

          cartBatchIdRef.current = freshBatchId;

          if (leftoverItems.length === 0) {

            updateCartAndBroadcast(() => [], {

              action: 'order_placed',

              completedBatchId: activeBatchId,

              nextBatchId: freshBatchId,

            });

            setIsCartOpen(false);

            setGuestAlertModal({

              title: "Order Sent by Table Partner",

              message: "Your table partner submitted this tray just ahead of you! Only 1 KOT was created to prevent double ordering."

            });

            return winningOrder?.id || activeBatchId;

          } else {

            // Preserve items added locally on this phone right before partner hit fire

            emitSubmitFailed();

            setCart(leftoverItems);

            cartRef.current = leftoverItems;

            try {

              localStorage.setItem(`tabletapy_cart_${targetRestId}_${locationName}`, JSON.stringify(leftoverItems));

              localStorage.setItem(`tabletapy_cart_batch_${targetRestId}_${locationName}`, freshBatchId);

            } catch {}

            setGuestAlertModal({

              title: "Partner's Items Fired — Extra Items Kept",

              message: "Your table partner's items were already sent to the kitchen. Your extra items are still in the tray if you want to fire them separately."

            });

            return false;

          }

        }

        emitSubmitFailed();

        console.error("Order Insert Error:", response.error);

        setGuestAlertModal({ title: "Order Failed", message: `Failed to place order! Error: ${response.error.message}` });

        return false;

      } else {

        const insertedOrder = response.data[0];

        setTableOrders(prev => {

          const map = new Map(prev.map(o => [o.id, o]));

          map.set(insertedOrder.id, insertedOrder);

          return Array.from(map.values()).sort(

            (a: any, b: any) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()

          );

        });

        // Clear local cart only for normal cart checkout (keep draft cart untouched for Before-Bill direct round)

        if (!isDirectRound) {
          const freshBatchId = generateBatchUuid();

          setIsCartOpen(false);

          updateCartAndBroadcast(() => [], {

            action: 'order_placed',

            completedBatchId: activeBatchId,

            nextBatchId: freshBatchId,

          });
        }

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

        // Clear geo modal & show confirmation toast
        setGeoVerifyModal(null);

        if (geoForcesApproval) {

          setOrderToast(`Sent for quick Captain confirmation! Kitchen starts once confirmed.`);

        } else if (isApprovalMode) {

          setOrderToast(`Order placed! Floor captain will confirm & send to kitchen.`);

        } else {

          setOrderToast(`Order sent to the kitchen! Preparation started.`);

        }

        setTimeout(() => setOrderToast(null), 4500);

        return insertedOrder.id;

      }

    } catch (err: any) {

      emitSubmitFailed();

      console.error("System Error:", err);

      setGuestAlertModal({ title: "System Exception", message: err.message });

      return false;

    } finally {

      placingOrderLockRef.current = false;

    }

  };

  const handleGeoModalVerifyLocation = async () => {
    if (!geoVerifyModal) return;
    const pendingCheckout = geoVerifyModal.pendingCheckout;
    const targetRestId = restData?.id || theme?.id;
    const cfg = restaurantConfigRef.current || restaurantConfig;
    const venueLat = sanitizeCoordinate(cfg.geoFenceLat, 'lat');
    const venueLng = sanitizeCoordinate(cfg.geoFenceLng, 'lng');
    const venueRadius = normalizeGeoRadiusMeters(cfg.geoFenceRadiusMeters);
    const geoActionMode = normalizeGeoActionMode(cfg.geoFenceAction);
    const restDisplay = restData?.name || theme?.name || 'this restaurant';

    if (venueLat === null || venueLng === null) {
      setGeoVerifyModal(null);
      await handlePlaceOrder(pendingCheckout);
      return;
    }

    setGeoVerifyModal(prev => (prev ? { ...prev, step: 'LOCATING' } : null));
    const probe = await runSmartVenueGeoCheck(venueLat, venueLng, venueRadius);

    if (probe.verified) {
      markGeoSessionVerified(targetRestId);
      const okRes = await handlePlaceOrder({
        ...pendingCheckout,
        geoResolution: {
          status: 'VERIFIED',
          geoTag: formatGeoNoteTag({
            status: 'VERIFIED',
            distanceMeters: probe.distanceMeters,
            accuracyMeters: probe.accuracyMeters,
          }),
          requiresStaffApproval: false,
          distanceMeters: probe.distanceMeters,
        },
      });
      if (!okRes) setGeoVerifyModal(null);
      return;
    }

    if (geoActionMode === 'SMART_CONFIRM') {
      const staffRes = await handlePlaceOrder({
        ...pendingCheckout,
        geoResolution: {
          status: probe.status,
          geoTag: formatGeoNoteTag({
            status: probe.status,
            distanceMeters: probe.distanceMeters,
            accuracyMeters: probe.accuracyMeters,
          }),
          requiresStaffApproval: true,
          distanceMeters: probe.distanceMeters,
          reasonText: describeGeoIssueForGuest(probe.status, probe.distanceMeters, restDisplay),
        },
      });
      if (!staffRes) setGeoVerifyModal(null);
      return;
    }

    setGeoPinInput('');
    setGeoPinError('');
    setGeoVerifyModal({
      step: geoActionMode === 'PIN_OR_CONFIRM' ? 'PIN_FALLBACK' : 'BLOCKED',
      pendingCheckout,
      statusReason: probe.status,
      distanceMeters: probe.distanceMeters,
      accuracyMeters: probe.accuracyMeters,
      message: describeGeoIssueForGuest(probe.status, probe.distanceMeters, restDisplay),
    });
  };

  const handleGeoModalSubmitPin = async () => {
    if (!geoVerifyModal || geoModalBusy) return;
    const cleaned = geoPinInput.replace(/\D/g, '');
    if (cleaned.length !== 4 || cleaned !== tableSessionPin) {
      setGeoPinError('Incorrect 4-digit table code. Please check the table standee or ask your Captain.');
      return;
    }
    setGeoModalBusy(true);
    try {
      const targetRestId = restData?.id || theme?.id;
      markGeoSessionVerified(targetRestId);
      const pendingCheckout = geoVerifyModal.pendingCheckout;
      const dist = geoVerifyModal.distanceMeters;
      const okRes = await handlePlaceOrder({
        ...pendingCheckout,
        geoResolution: {
          status: 'PIN_VERIFIED',
          geoTag: formatGeoNoteTag({
            status: 'PIN_VERIFIED',
            distanceMeters: dist,
          }),
          requiresStaffApproval: false,
          distanceMeters: dist,
        },
      });
      if (!okRes) setGeoVerifyModal(null);
    } finally {
      setGeoModalBusy(false);
    }
  };

  const handleGeoModalRequestStaffConfirm = async () => {
    if (!geoVerifyModal || geoModalBusy) return;
    setGeoModalBusy(true);
    try {
      const pendingCheckout = geoVerifyModal.pendingCheckout;
      const reasonStatus: GeoVerifyStatus = geoVerifyModal.statusReason || 'STAFF_REQUESTED';
      const okRes = await handlePlaceOrder({
        ...pendingCheckout,
        geoResolution: {
          status: reasonStatus,
          geoTag: formatGeoNoteTag({
            status: reasonStatus,
            distanceMeters: geoVerifyModal.distanceMeters,
            accuracyMeters: geoVerifyModal.accuracyMeters,
          }),
          requiresStaffApproval: true,
          distanceMeters: geoVerifyModal.distanceMeters,
        },
      });
      if (!okRes) setGeoVerifyModal(null);
    } finally {
      setGeoModalBusy(false);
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

      <div className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-0 right-0 px-4 z-40 flex justify-center pointer-events-none">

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

                          Adding to {/^table\b/i.test((locationName || '').trim()) ? locationName.trim() : `Table ${locationName}`} Tab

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



              const preparingCount = activeTableOrders.filter((o) => o.status === 'PREPARING').length;
              const servedCount = activeTableOrders.filter((o) => o.status === 'SERVED' || o.status === 'COMPLETED').length;
              const awaitingCount = activeTableOrders.filter((o) => o.status === 'NEW').length;

              const coursePulseText = awaitingCount > 0
                ? `${awaitingCount} ${awaitingCount === 1 ? 'round' : 'rounds'} awaiting server`
                : preparingCount > 0
                ? `${preparingCount} ${preparingCount === 1 ? 'round' : 'rounds'} firing in kitchen`
                : servedCount > 0
                ? 'Served · Enjoy your meal'
                : `${activeTableOrders.length} active ${activeTableOrders.length === 1 ? 'round' : 'rounds'}`;

              return (
                <div className="space-y-1.5 animate-in slide-in-from-bottom-3 duration-200">
                  <div className="flex items-center justify-between gap-2 px-3.5 py-1.5 rounded-full bg-white/88 backdrop-blur-md border border-zinc-200/80 shadow-xs text-[11px] font-semibold text-zinc-700 mx-auto w-fit max-w-full">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        preparingCount > 0
                          ? 'bg-amber-500 animate-pulse'
                          : awaitingCount > 0
                          ? 'bg-sky-500 animate-pulse'
                          : 'bg-emerald-500'
                      }`}
                    />
                    <span className="truncate">{coursePulseText}</span>
                    <button
                      type="button"
                      onClick={() => handleCallWaiter('Captain Requested')}
                      className="pl-2 ml-1 border-l border-zinc-200 text-zinc-900 font-bold hover:underline cursor-pointer shrink-0"
                    >
                      {isWaiterCalled ? 'Captain Notified' : 'Call Captain'}
                    </button>
                  </div>

                  <button

                    type="button"

                    onClick={() => {

                      if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate(30);

                      setBillModalInitialView('BILL');
                      setIsBillModalOpen(true);

                    }}

                    className="w-full py-3.5 px-5 bg-zinc-950 hover:bg-black active:scale-[0.99] text-white rounded-2xl shadow-2xl border border-zinc-800/90 flex items-center justify-between gap-3.5 transition-all cursor-pointer group"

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

                            : awaitingCount > 0

                            ? 'Awaiting Server Confirmation'

                            : 'View Table Bill'}

                        </h4>

                        <p className="text-[11.5px] text-zinc-400 font-medium truncate mt-0.5">

                          {awaitingCount > 0
                            ? `${/^table\b/i.test((locationName || '').trim()) ? locationName.trim() : `Table ${locationName}`} • ${totalOrderedDishesCount} ${totalOrderedDishesCount === 1 ? 'dish' : 'dishes'} • Kitchen starts once confirmed`
                            : `${/^table\b/i.test((locationName || '').trim()) ? locationName.trim() : `Table ${locationName}`} • ${totalOrderedDishesCount} ${totalOrderedDishesCount === 1 ? 'dish' : 'dishes'} ordered • Tap to settle`}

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
                </div>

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

          updateCartAndBroadcast(prev => [...prev, { item, price, _lineId: generateBatchUuid(), _addedBy: clientIdRef.current }], { action: 'add', itemName: item.name }); 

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

        menuItems={items}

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

        activeTableOrders={activeRunningOrders}

        activeRoundsCount={activeRunningOrders.length}

        taxSettings={restaurantConfig.taxSettings}

        partnerSubmittingBy={partnerSubmittingBy}

        skipClearOnPlaceSuccess={true}

      />



      {isBillModalOpen && (

        <DigitalBillModal 

          key="bill_modal"

          isOpen={isBillModalOpen} 

          defaultView={billModalInitialView}

          onClose={() => {
            setIsBillModalOpen(false);
            setBillModalInitialView('BILL');
          }} 

          restaurantId={restData?.id} 

          restaurantName={restData?.name} 

          tableNo={locationName} 

          orders={tableOrders} 

          upiId={resolveMerchantUpiId({
            taxUpiId: restaurantConfig.taxSettings.upiId,
            configUpiId: restaurantConfig.upiId,
            rowUpiId: restData?.upi_id,
            rowVpa: restData?.upi_vpa,
          })}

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

          menuItems={items}

          bgColor={theme?.bg_color || '#f9fafb'}

          font={theme?.font}

          primaryColor={theme?.primary_color || '#E46254'}

          radius={theme?.radius || 'rounded'}

          cardStyle={theme?.card_style || 'solid'}

          activeGuestsCount={activeGuestsCount}

          itemOrderCounts={itemOrderCounts}

          onAddBeforeBillItems={async (pickedLines) => {
            const expandedEntries: any[] = [];
            for (const line of pickedLines) {
              const count = Math.max(1, line.qty || 1);
              for (let k = 0; k < count; k++) {
                expandedEntries.push({
                  item: {
                    ...(line.customizedDish || {}),
                    id: line.item.menuItemId,
                    name: line.customizedDish?.name || line.item.name,
                    basePrice: line.unitPrice,
                    category: line.item.category,
                    isVeg: line.item.isVeg,
                    img: line.item.img,
                    _isUpsell: true,
                  },
                  price: line.unitPrice,
                  _isUpsell: true,
                  _lineId: generateBatchUuid(),
                  _addedBy: clientIdRef.current,
                });
              }
            }
            if (expandedEntries.length === 0) return false;
            const res = await handlePlaceOrder({
              directItems: expandedEntries,
              name: customerName || tableOrders[0]?.customer_name || 'Table Guest',
              phone: customerPhone || tableOrders[0]?.customer_phone || '',
              note: '',
            });
            return Boolean(res);
          }}

          onPaymentSettled={(snapshot) => {

            const targetRestId = restData?.id || theme?.id;

            const cleanTable = (locationName || '').toLowerCase().trim().replace(/[^a-z0-9]/g, '');

            if (snapshot) {

              setSettlementSnapshot(snapshot);

              const activePhone = (customerPhone || tableOrders[0]?.customer_phone || '').replace(/\D/g, '');
              if (snapshot.isPayer && activePhone.length === 10 && targetRestId) {
                applySettledCoinsOnce(targetRestId, activePhone, snapshot, tableOrdersRef.current);
              }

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

            clearGeoSessionVerified(targetRestId, locationName);

            setIsBillModalOpen(false);

            setTableOrders([]);

            setCart([]);

            cartRef.current = [];

            setIsTableUnlocked(false);

          }} 

        />

      )}



      {/* Venue Geolocation Verification & Friendly Fallback Modal */}
      {geoVerifyModal && (() => {
        const geoActionMode = normalizeGeoActionMode(
          (restaurantConfigRef.current || restaurantConfig)?.geoFenceAction
        );
        const accentHex = templateProps.primaryColor || '#E46254';
        const restTitle = restData?.name || theme?.name || 'Restaurant';
        const cleanTableTitle = /^table\b/i.test((locationName || '').trim())
          ? locationName.trim()
          : `Table ${locationName || '1'}`;

        return (
          <div className="fixed inset-0 z-[115] bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-150">
            <div className="bg-white w-full sm:max-w-sm rounded-t-3xl sm:rounded-3xl p-6 shadow-2xl border border-zinc-200 relative animate-in slide-in-from-bottom-4 sm:zoom-in-95 duration-200">
              {geoVerifyModal.step !== 'LOCATING' && (
                <button
                  type="button"
                  onClick={() => setGeoVerifyModal(null)}
                  aria-label="Close location check"
                  className="absolute right-4 top-4 w-8 h-8 rounded-full bg-zinc-100 hover:bg-zinc-200 text-zinc-500 flex items-center justify-center cursor-pointer transition-colors"
                >
                  <X size={15} />
                </button>
              )}

              {geoVerifyModal.step === 'PRE_PROMPT' && (
                <div className="text-center space-y-4">
                  <div
                    className="w-12 h-12 rounded-2xl mx-auto flex items-center justify-center"
                    style={{ backgroundColor: `${accentHex}15`, color: accentHex }}
                  >
                    <MapPin size={22} />
                  </div>
                  <div>
                    <h4 className="text-[17px] font-bold text-zinc-900 tracking-tight">
                      Quick Dine-In Check
                    </h4>
                    <p className="text-[13px] text-zinc-500 mt-1.5 leading-relaxed">
                      Confirm you&apos;re dining at <span className="font-semibold text-zinc-800">{restTitle}</span> ({cleanTableTitle}) so your tray fires straight to the kitchen. Checked only once.
                    </p>
                  </div>

                  <div className="space-y-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() => void handleGeoModalVerifyLocation()}
                      className="w-full py-3.5 px-4 rounded-2xl text-white font-bold text-[14px] shadow-md flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-[0.98] hover:brightness-105"
                      style={{ backgroundColor: accentHex }}
                    >
                      <MapPin size={16} />
                      <span>Verify Location &amp; Send Order</span>
                    </button>

                    {geoActionMode === 'PIN_OR_CONFIRM' && (
                      <button
                        type="button"
                        onClick={() => {
                          setGeoPinInput('');
                          setGeoPinError('');
                          setGeoVerifyModal((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  step: 'PIN_FALLBACK',
                                  statusReason: 'STAFF_REQUESTED',
                                  message: `Enter the 4-digit table code shown on ${cleanTableTitle} to send directly.`,
                                }
                              : null
                          );
                        }}
                        className="w-full py-2.5 px-4 rounded-xl bg-zinc-100 hover:bg-zinc-200/80 text-zinc-800 font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <KeyRound size={13} />
                        <span>Use 4-Digit Table Code instead</span>
                      </button>
                    )}

                    {geoActionMode === 'SMART_CONFIRM' && (
                      <button
                        type="button"
                        disabled={geoModalBusy}
                        onClick={() => void handleGeoModalRequestStaffConfirm()}
                        className="w-full py-2.5 px-4 rounded-xl bg-zinc-100 hover:bg-zinc-200/80 disabled:opacity-60 text-zinc-700 font-semibold text-xs cursor-pointer transition-colors flex items-center justify-center gap-1.5"
                      >
                        {geoModalBusy && <Loader2 size={13} className="animate-spin" />}
                        <span>Having GPS trouble? Ask Captain to confirm</span>
                      </button>
                    )}
                  </div>
                </div>
              )}

              {geoVerifyModal.step === 'LOCATING' && (
                <div className="py-6 text-center space-y-3">
                  <div
                    className="w-12 h-12 rounded-2xl mx-auto flex items-center justify-center"
                    style={{ backgroundColor: `${accentHex}15`, color: accentHex }}
                  >
                    <Loader2 size={22} className="animate-spin" />
                  </div>
                  <div>
                    <h4 className="text-[16px] font-bold text-zinc-900">
                      Checking Venue Proximity...
                    </h4>
                    <p className="text-[12.5px] text-zinc-500 mt-1">
                      Confirming you&apos;re at {restTitle}. Only takes a moment.
                    </p>
                  </div>
                </div>
              )}

              {geoVerifyModal.step === 'PIN_FALLBACK' && (
                <div className="text-center space-y-4">
                  <div className="w-12 h-12 rounded-2xl bg-amber-50 text-amber-600 mx-auto flex items-center justify-center border border-amber-200/70">
                    <KeyRound size={22} />
                  </div>
                  <div>
                    <h4 className="text-[17px] font-bold text-zinc-900 tracking-tight">
                      Verify {cleanTableTitle}
                    </h4>
                    <p className="text-[12.5px] text-zinc-500 mt-1 leading-relaxed">
                      {geoVerifyModal.message}
                    </p>
                  </div>

                  <div className="space-y-2 text-left">
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-zinc-500 text-center">
                      4-Digit Table Security Code
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={4}
                      value={geoPinInput}
                      onChange={(e) => {
                        setGeoPinError('');
                        setGeoPinInput(e.target.value.replace(/\D/g, '').slice(0, 4));
                      }}
                      placeholder="••••"
                      className="w-full py-3 px-4 text-center text-2xl font-black font-mono tracking-[0.4em] bg-zinc-50 border border-zinc-200 rounded-2xl focus:outline-none focus:ring-2 focus:ring-zinc-900 text-zinc-900"
                    />
                    {geoPinError && (
                      <p className="text-[11.5px] text-rose-600 font-semibold text-center">
                        {geoPinError}
                      </p>
                    )}
                  </div>

                  <div className="space-y-2">
                    <button
                      type="button"
                      disabled={geoPinInput.length !== 4 || geoModalBusy}
                      onClick={() => void handleGeoModalSubmitPin()}
                      className="w-full py-3.5 px-4 rounded-2xl text-white font-bold text-[14px] shadow-md disabled:opacity-45 cursor-pointer transition-all active:scale-[0.98] flex items-center justify-center gap-2"
                      style={{ backgroundColor: accentHex }}
                    >
                      {geoModalBusy && <Loader2 size={15} className="animate-spin" />}
                      <span>Confirm Code &amp; Send Order</span>
                    </button>
                    <button
                      type="button"
                      disabled={geoModalBusy}
                      onClick={() => void handleGeoModalRequestStaffConfirm()}
                      className="w-full py-2.5 px-4 rounded-xl bg-zinc-100 hover:bg-zinc-200/80 disabled:opacity-60 text-zinc-700 font-semibold text-xs cursor-pointer transition-colors"
                    >
                      Don&apos;t see code? Ask Captain to confirm
                    </button>
                  </div>
                </div>
              )}

              {geoVerifyModal.step === 'BLOCKED' && (
                <div className="text-center space-y-4">
                  <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 mx-auto flex items-center justify-center border border-rose-200/70">
                    <ShieldCheck size={22} />
                  </div>
                  <div>
                    <h4 className="text-[17px] font-bold text-zinc-900 tracking-tight">
                      Dine-In Location Required
                    </h4>
                    <p className="text-[13px] text-zinc-600 mt-1.5 leading-relaxed">
                      {geoVerifyModal.message}
                    </p>
                  </div>

                  <div className="space-y-2 pt-1">
                    <button
                      type="button"
                      onClick={() => void handleGeoModalVerifyLocation()}
                      className="w-full py-3 px-4 rounded-2xl bg-zinc-900 hover:bg-black text-white font-bold text-[13.5px] cursor-pointer transition-all active:scale-[0.98]"
                    >
                      Try Location Check Again
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        handleCallWaiter('Location Verification Help');
                        setGeoVerifyModal(null);
                      }}
                      className="w-full py-2.5 px-4 rounded-xl bg-zinc-100 hover:bg-zinc-200/80 text-zinc-800 font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Bell size={13} />
                      <span>Call Captain to Order</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        );
      })()}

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

