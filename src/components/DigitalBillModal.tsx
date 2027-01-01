"use client";

import React, { useState, useEffect, useRef, useMemo } from "react";
import QRCode from "react-qr-code";
import { 
  X, 
  Receipt, 
  Clock, 
  CheckCircle2, 
  Copy,
  Smartphone, 
  Banknote, 
  ArrowLeft, 
  ArrowRight,
  Printer, 
  Loader2, 
  UtensilsCrossed,
  Sparkles,
  ExternalLink,
  ChefHat,
  Coins,
  Star,
  Check,
  ChevronDown,
  ChevronUp,
  Bell,
  QrCode,
  ShieldCheck,
  CreditCard,
  RotateCcw,
  Plus,
  Minus,
  Users,
  Coffee,
  GlassWater,
  Heart,
  IceCreamCone
} from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { isDarkColor } from "@/utils/colorExtractor";
import { extractSessionId } from "@/utils/orderSession";
import { TaxSettings, DEFAULT_TAX_SETTINGS } from "@/utils/tax";
import {
  buildUpiLinks,
  computeTablePayableSummary,
  extractCoinsRedeemedFromNotes,
  resolveMerchantUpiId,
  upsertDiscountTag,
  upsertGuestUtrTag,
} from "@/utils/paymentHelpers";
import {
  sanitizePromotionsConfig,
  evaluateCoinsEarned,
  extractPromoTagFromNote,
  isFreeRewardCartEntry,
  resolveBeforeBillShowcaseItems,
  ResolvedBeforeBillItem,
  BeforeBillIconKey,
  formatCategoryTeaser,
} from "@/utils/promotionsEngine";
import { BeforeBillFinaleSheet, BeforeBillSelectedLine } from "@/components/BeforeBillFinaleSheet";

function renderInviteIcon(iconKey: BeforeBillIconKey | undefined, color: string, size = 15) {
  switch (iconKey) {
    case "heart":
      return <Heart size={size} strokeWidth={2.2} style={{ color }} />;
    case "dessert":
      return <IceCreamCone size={size} strokeWidth={2.1} style={{ color }} />;
    case "drink":
      return <GlassWater size={size} strokeWidth={2.1} style={{ color }} />;
    case "coffee":
      return <Coffee size={size} strokeWidth={2.1} style={{ color }} />;
    case "sparkle":
      return <Sparkles size={size} strokeWidth={2.1} style={{ color }} />;
    default:
      return null;
  }
}

interface OrderItem {
  item: {
    id?: string;
    name: string;
    basePrice?: number;
    category?: string;
    isVeg?: boolean;
  };
  price: number;
  quantity?: number;
}

interface OrderRound {
  id: string;
  created_at: string;
  status: 'NEW' | 'PREPARING' | 'SERVED' | 'COMPLETED' | 'CANCELLED';
  total: number;
  note?: string;
  items_json: OrderItem[];
  customer_name?: string;
  customer_phone?: string;
  payment_method?: string;
  payment_status?: string;
}

export interface PaymentLock {
  lockedByClientId: string;
  payerName: string;
  payerPhone: string;
  paymentMethod: 'UPI' | 'CASH';
  lockedAt: number;
}

interface DigitalBillModalProps {
  isOpen: boolean;
  onClose: () => void;
  restaurantId: string;
  restaurantName: string;
  tableNo: string;
  orders: OrderRound[];
  upiId?: string;
  taxSettings?: TaxSettings;
  taxRate?: number; // e.g. 5 for 5%
  serviceChargeRate?: number; // e.g. 0 or 5 or 10%
  promotionsConfig?: any;
  customerPhone?: string;
  customerName?: string;
  clientId?: string;
  activePaymentLock?: PaymentLock | null;
  onAcquireLock?: (method: 'UPI' | 'CASH') => Promise<boolean>;
  onReleaseLock?: () => Promise<void>;
  onPaymentSettled: (settlementSnapshot?: any) => void;
  billingMode?: 'STAFF_ASSISTED' | 'SELF_PAY';
  menuItems?: any[];
  bgColor?: string;
  font?: string;
  primaryColor?: string;
  radius?: string;
  cardStyle?: string;
  activeGuestsCount?: number;
  itemOrderCounts?: Record<string, number>;
  defaultView?: 'BILL' | 'FINALE_UPSELL';
  onAddBeforeBillItems?: (pickedLines: BeforeBillSelectedLine[]) => Promise<boolean>;
}

export function DigitalBillModal({
  isOpen,
  onClose,
  restaurantId,
  restaurantName,
  tableNo,
  orders,
  upiId,
  taxSettings,
  taxRate = 5,
  serviceChargeRate = 0,
  promotionsConfig,
  customerPhone,
  customerName,
  clientId,
  activePaymentLock,
  onAcquireLock,
  onReleaseLock,
  onPaymentSettled,
  billingMode = 'STAFF_ASSISTED',
  menuItems = [],
  bgColor = '#f9fafb',
  font,
  primaryColor = '#E46254',
  radius = 'rounded',
  cardStyle = 'solid',
  activeGuestsCount = 1,
  itemOrderCounts = {},
  defaultView = 'BILL',
  onAddBeforeBillItems,
}: DigitalBillModalProps) {
  const supabase = createClient();
  const isAlreadyCash = orders.some(o => o.payment_status === 'CASH_REQUESTED');
  const isAlreadyUpi = orders.some(o => o.payment_status === 'UPI_VERIFICATION_PENDING');
  const hasUnpaid = orders.some(o => o.payment_status === 'PENDING');
  const initialView = isAlreadyCash
    ? 'CASH'
    : isAlreadyUpi
    ? 'UPI'
    : defaultView === 'FINALE_UPSELL'
    ? 'FINALE_UPSELL'
    : 'BILL';

  const [view, setView] = useState<'BILL' | 'UPI' | 'CONFIRMED' | 'CASH' | 'FINALE_UPSELL'>(initialView);
  const [pendingBillAction, setPendingBillAction] = useState<'REQUEST_BILL' | 'UPI' | 'CASH' | null>(null);
  const [activeUpsellCategory, setActiveUpsellCategory] = useState<string>('ALL');
  const [showAllUpsells, setShowAllUpsells] = useState(false);
  const [selectedLines, setSelectedLines] = useState<BeforeBillSelectedLine[]>([]);
  const [isSubmittingAddons, setIsSubmittingAddons] = useState(false);
  const [addonsConfirmedToast, setAddonsConfirmedToast] = useState<string | null>(null);
  const [splitWays, setSplitWays] = useState<number>(1);

  // Synchronous render-phase adjustment:
  // If diner has active unpaid dishes (PENDING) and view is CONFIRMED, reset immediately during render BEFORE any frame paints!
  if (hasUnpaid && view === 'CONFIRMED') {
    setView('BILL');
  }

  const isHeldByOtherGuest = Boolean(
    activePaymentLock &&
    clientId &&
    activePaymentLock.lockedByClientId !== clientId &&
    (Date.now() - activePaymentLock.lockedAt < 75000)
  );

  const [isProcessing, setIsProcessing] = useState(false);
  const [cashCalled, setCashCalled] = useState(isAlreadyCash);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showDetailedReceipt, setShowDetailedReceipt] = useState(false);

  // Group items by name for an individual order (skipping voided items)
  const getGroupedItems = (items: OrderItem[]) => {
    const map = new Map<string, { name: string; count: number; price: number }>();
    (items || []).forEach(entry => {
      if ((entry as any)?.isVoided || (entry as any)?.is_voided || (entry as any)?.voided) return;
      const name = entry?.item?.name || 'Dish Item';
      const unitPrice = isFreeRewardCartEntry(entry) ? 0 : (entry.price || entry.item?.basePrice || 0);
      const mapKey = `${name}::${unitPrice}`;
      const existing = map.get(mapKey);
      if (existing) {
        existing.count += (entry.quantity || 1);
      } else {
        map.set(mapKey, {
          name,
          count: entry.quantity || 1,
          price: unitPrice
        });
      }
    });
    return Array.from(map.values());
  };

  // Non-cancelled active orders in this check
  const activeOrders = useMemo(
    () => (orders || []).filter((o) => String(o?.status || "").toUpperCase() !== "CANCELLED"),
    [orders]
  );

  // Flatten all items across all active rounds for the final receipt (skipping voided items)
  const getAllGroupedItems = () => {
    const map = new Map<string, { name: string; count: number; price: number }>();
    activeOrders.forEach(order => {
      (order.items_json || []).forEach(entry => {
        if ((entry as any)?.isVoided || (entry as any)?.is_voided || (entry as any)?.voided) return;
        const name = entry?.item?.name || 'Dish Item';
        const unitPrice = isFreeRewardCartEntry(entry) ? 0 : (entry.price || entry.item?.basePrice || 0);
        const mapKey = `${name}::${unitPrice}`;
        const existing = map.get(mapKey);
        if (existing) {
          existing.count += (entry.quantity || 1);
        } else {
          map.set(mapKey, {
            name,
            count: entry.quantity || 1,
            price: unitPrice
          });
        }
      });
    });
    return Array.from(map.values());
  };

  // Phone number for loyalty matching
  const effectivePhone = (customerPhone || orders[0]?.customer_phone || '').trim();
  const cleanPhone = effectivePhone.replace(/\D/g, '');

  // TableTapy Loyalty Coins State
  const [userCoinsBalance, setUserCoinsBalance] = useState<number>(0);
  const [redeemCoins, setRedeemCoins] = useState<boolean>(false);
  const [isRecentComebackGuest, setIsRecentComebackGuest] = useState<boolean>(false);
  const [guestUtrInput, setGuestUtrInput] = useState<string>("");
  const [utrSubmitted, setUtrSubmitted] = useState<boolean>(false);
  const [copiedVpa, setCopiedVpa] = useState<boolean>(false);

  const promoCfg = sanitizePromotionsConfig(promotionsConfig);

  // Check comeback repeat visit eligibility when comebackBonusEnabled is active
  useEffect(() => {
    if (!promoCfg.comebackBonusEnabled || !restaurantId || !cleanPhone || cleanPhone.length !== 10) {
      setIsRecentComebackGuest(false);
      return;
    }
    let mounted = true;
    const cutoffIso = new Date(
      Date.now() - (promoCfg.comebackDaysWindow || 7) * 24 * 60 * 60 * 1000
    ).toISOString();
    (async () => {
      try {
        const { data } = await supabase
          .from('orders')
          .select('id')
          .eq('restaurant_id', restaurantId)
          .eq('customer_phone', cleanPhone)
          .eq('payment_status', 'PAID')
          .gte('created_at', cutoffIso)
          .limit(1);
        if (mounted) setIsRecentComebackGuest(Boolean(data && data.length > 0));
      } catch {
        if (mounted) setIsRecentComebackGuest(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [promoCfg.comebackBonusEnabled, promoCfg.comebackDaysWindow, restaurantId, cleanPhone, supabase]);

  // Synchronize customer coins balance strictly when 10 digits and loyalty campaign is active
  useEffect(() => {
    if (typeof window === 'undefined' || !restaurantId || !cleanPhone || cleanPhone.length !== 10) {
      setUserCoinsBalance(0);
      setRedeemCoins(false);
      return;
    }

    if (!promotionsConfig?.loyaltyEnabled) {
      setUserCoinsBalance(0);
      setRedeemCoins(false);
      return;
    }

    let isMounted = true;
    const key = `tabletapy_customer_coins_${restaurantId}_${cleanPhone}`;
    const stored = localStorage.getItem(key);
    if (stored !== null && stored !== undefined) {
      const parsed = parseInt(stored, 10);
      setUserCoinsBalance(isNaN(parsed) || parsed < 0 ? 0 : parsed);
      return;
    }

    // Fallback: If not in localStorage, calculate net balance from paid orders minus already-redeemed coins
    async function loadCoinsFromDb() {
      try {
        const { data: pastOrders } = await supabase
          .from('orders')
          .select('total, note, items_json, status, created_at')
          .eq('restaurant_id', restaurantId)
          .eq('customer_phone', cleanPhone)
          .eq('payment_status', 'PAID')
          .neq('status', 'CANCELLED');

        if (pastOrders && pastOrders.length > 0 && promotionsConfig?.milestones) {
          const milestones = [...promotionsConfig.milestones].sort((a: any, b: any) => b.minSpend - a.minSpend);
          let totalEarned = 0;
          for (const ord of pastOrders) {
            const ordTotal = Number(ord.total) || 0;
            const match = milestones.find((m: any) => ordTotal >= m.minSpend);
            if (match) totalEarned += (match.coinsEarned || 0);
          }
          const totalRedeemed = extractCoinsRedeemedFromNotes(pastOrders);
          const netBalance = Math.max(0, totalEarned - totalRedeemed);
          if (isMounted) {
            setUserCoinsBalance(netBalance);
            localStorage.setItem(key, netBalance.toString());
          }
        } else {
          if (isMounted) setUserCoinsBalance(0);
        }
      } catch {
        if (isMounted) setUserCoinsBalance(0);
      }
    }

    loadCoinsFromDb();

    return () => {
      isMounted = false;
    };
  }, [cleanPhone, restaurantId, promotionsConfig?.loyaltyEnabled, promotionsConfig?.milestones, supabase]);

  // Dynamic GST & Service Charge Configuration
  const effectiveTaxSettings: TaxSettings = taxSettings || {
    ...DEFAULT_TAX_SETTINGS,
    gstType: (taxRate === 0 ? "COMPOSITION" : "REGULAR") as any,
    cgstRate: (taxRate || 5) / 2,
    sgstRate: (taxRate || 5) / 2,
    serviceChargeEnabled: (serviceChargeRate || 0) > 0,
    serviceChargeRate: serviceChargeRate || 0,
    pricingType: "EXCLUSIVE",
  };

  // Evaluate shared food subtotal, unique promo & booster via canonical payable engine (skipping CANCELLED & voided items)
  const basePayable = computeTablePayableSummary(activeOrders, effectiveTaxSettings, 0, {
    promotionsConfig: promoCfg,
    menuItems,
    isDineIn: true,
  });
  const rawSubtotal = basePayable.subtotal;
  const boosterDiscount = basePayable.boosterDiscount;
  const roundPromoDiscount = basePayable.promoDiscount;
  const roundPromoInfo = { amount: roundPromoDiscount, code: basePayable.promoCode };

  // TableTapy Coins Calculation: Respects owner's minOrderToRedeem + maxCoinsPerOrder + coinValueInRupees
  const loyaltyActive = promoCfg.loyaltyEnabled === true;
  const maxCap = promoCfg.maxCoinsPerOrder ?? 100;
  const meetsMinRedeemOrder = rawSubtotal >= (promoCfg.minOrderToRedeem || 0);
  const coinValue = promoCfg.coinValueInRupees || 1.0;
  const netSpendBeforeCoins = Math.max(0, rawSubtotal - boosterDiscount - roundPromoDiscount);
  const maxCoinsRedeemable = meetsMinRedeemOrder
    ? Math.min(userCoinsBalance, maxCap, Math.floor(netSpendBeforeCoins / coinValue))
    : 0;
  const coinsDiscount =
    redeemCoins && maxCoinsRedeemable > 0 ? Number((maxCoinsRedeemable * coinValue).toFixed(2)) : 0;

  // Total discounts applied on food subtotal
  const totalDiscount = boosterDiscount + roundPromoDiscount + coinsDiscount;

  const billSummary = computeTablePayableSummary(activeOrders, effectiveTaxSettings, totalDiscount, {
    promotionsConfig: promoCfg,
    menuItems,
    isDineIn: true,
  });
  const billTaxCalc = billSummary.billCalc;

  const calcService = billTaxCalc.serviceChargeAmount;
  const calcGst = billTaxCalc.totalGst;
  const calculatedGrandTotal = billTaxCalc.grandTotal;
  const isComposition = billTaxCalc.isComposition;
  const isInclusive = billTaxCalc.isInclusive;

  // TableTapy Coins Earned on this dining session (includes weekday multiplier & comeback bonus)
  const coinsEval = evaluateCoinsEarned(rawSubtotal, promoCfg, { isRecentComebackGuest });
  const coinsEarned = coinsEval.totalCoins;

  // Remaining coins after redemption + newly earned coins
  const totalCoinsLeft = Math.max(0, userCoinsBalance - ((redeemCoins && maxCoinsRedeemable > 0) ? maxCoinsRedeemable : 0)) + (loyaltyActive ? coinsEarned : 0);

  // Cache the last bill details so when table is settled by staff and orders list clears,
  // the Thank You / Payment Confirmed screen still renders the exact amount, items, and table name!
  const [lastBillSnapshot, setLastBillSnapshot] = useState<{
    subtotal: number;
    coinsDiscount: number;
    boosterDiscount: number;
    coinsRedeemed: number;
    gstAmount: number;
    serviceChargeAmount: number;
    grandTotal: number;
    groupedItems: { name: string; count: number; price: number }[];
    coinsEarned: number;
    totalCoinsLeft: number;
    previousCoins: number;
    phone: string;
    isComposition: boolean;
    isInclusive: boolean;
    cgstAmount: number;
    sgstAmount: number;
  } | null>(null);

  useEffect(() => {
    if (orders.length > 0) {
      setLastBillSnapshot({
        subtotal: rawSubtotal,
        coinsDiscount,
        boosterDiscount,
        coinsRedeemed: (redeemCoins && maxCoinsRedeemable > 0) ? maxCoinsRedeemable : 0,
        gstAmount: calcGst,
        serviceChargeAmount: calcService,
        grandTotal: calculatedGrandTotal,
        groupedItems: getAllGroupedItems(),
        coinsEarned,
        totalCoinsLeft,
        previousCoins: userCoinsBalance,
        phone: cleanPhone,
        isComposition,
        isInclusive,
        cgstAmount: billTaxCalc.cgstAmount,
        sgstAmount: billTaxCalc.sgstAmount
      });
    }
  }, [orders, serviceChargeRate, taxRate, rawSubtotal, coinsDiscount, boosterDiscount, calcGst, calcService, calculatedGrandTotal, coinsEarned, totalCoinsLeft, cleanPhone, redeemCoins, maxCoinsRedeemable, userCoinsBalance, isComposition, isInclusive]);

  const lastBillSnapshotRef = useRef<any>(null);
  useEffect(() => {
    if (lastBillSnapshot) {
      lastBillSnapshotRef.current = lastBillSnapshot;
    }
  }, [lastBillSnapshot]);

  // If another guest acquires the payment lock while this modal is open, immediately revert this guest to BILL view with the hold card
  useEffect(() => {
    if (isHeldByOtherGuest && (view === 'UPI' || view === 'CASH')) {
      setView('BILL');
    }
  }, [isHeldByOtherGuest, view]);

  const buildAndEmitSettlement = () => {
    const snap = lastBillSnapshot || lastBillSnapshotRef.current;
    const finalItems = (snap?.groupedItems && snap.groupedItems.length > 0) ? snap.groupedItems : getAllGroupedItems();
    const finalGrandTotal = snap ? snap.grandTotal : calculatedGrandTotal;
    const finalSubtotal = snap ? snap.subtotal : rawSubtotal;
    const finalDiscount = snap ? snap.coinsDiscount : coinsDiscount;
    const finalGst = snap ? snap.gstAmount : calcGst;
    const finalService = snap ? snap.serviceChargeAmount : calcService;
    const finalEarnedCoins = snap ? snap.coinsEarned : coinsEarned;
    const finalTotalCoins = snap ? snap.totalCoinsLeft : totalCoinsLeft;
    const finalPreviousCoins = snap?.previousCoins !== undefined 
      ? snap.previousCoins 
      : userCoinsBalance;
    const finalPhone = snap?.phone || cleanPhone;

    const isThisDevicePayer = Boolean(
      !activePaymentLock || 
      (clientId && activePaymentLock.lockedByClientId === clientId) ||
      (cleanPhone && activePaymentLock.payerPhone && cleanPhone === activePaymentLock.payerPhone.replace(/\D/g, ''))
    );

    const settlementData = {
      settledAt: Date.now(),
      tableNo,
      restaurantId,
      restaurantName: restaurantName || 'Restaurant',
      grandTotal: finalGrandTotal,
      subtotal: finalSubtotal,
      discount: finalDiscount,
      taxAmount: finalGst,
      serviceChargeAmount: finalService,
      cgstAmount: snap ? snap.cgstAmount : billTaxCalc.cgstAmount,
      sgstAmount: snap ? snap.sgstAmount : billTaxCalc.sgstAmount,
      effectiveCgstRate: billTaxCalc.effectiveCgstRate,
      effectiveSgstRate: billTaxCalc.effectiveSgstRate,
      isComposition: snap ? snap.isComposition : isComposition,
      isInclusive: snap ? snap.isInclusive : isInclusive,
      earnedCoins: finalEarnedCoins,
      totalCoins: isThisDevicePayer ? finalTotalCoins : userCoinsBalance,
      previousCoins: finalPreviousCoins,
      isPayer: isThisDevicePayer,
      payerName: isThisDevicePayer ? (customerName || 'You') : (activePaymentLock?.payerName || orders[0]?.customer_name || 'Table Guest'),
      payerPhone: isThisDevicePayer ? finalPhone : (activePaymentLock?.payerPhone || orders[0]?.customer_phone || ''),
      customerPhone: finalPhone,
      customerName: customerName || '',
      items: finalItems,
      invoiceNumber: `TT-${orders[0]?.id ? orders[0].id.slice(0, 6).toUpperCase() : Date.now().toString().slice(-6)}`,
      upiId: resolveMerchantUpiId({ taxUpiId: taxSettings?.upiId, rowVpa: upiId }),
    };

    // ONLY credit loyalty stars to this device's localStorage if THIS device was the payer!
    if (isThisDevicePayer && finalPhone.length === 10 && restaurantId && loyaltyActive) {
      const key = `tabletapy_customer_coins_${restaurantId}_${finalPhone}`;
      localStorage.setItem(key, finalTotalCoins.toString());
    }

    onPaymentSettled(settlementData);
    onClose();
  };

  // Sync view when orders change or auto-close when table is settled by owner
  useEffect(() => {
    if (!isOpen) return;

    const hasUnpaidOrders = orders.some(o => o.payment_status === 'PENDING');
    const hasCash = orders.some(o => o.payment_status === 'CASH_REQUESTED');
    const hasUpi = orders.some(o => o.payment_status === 'UPI_VERIFICATION_PENDING');
    const isPaid = orders.length > 0 && orders.every(o => o.payment_status === 'PAID' || o.status === 'CANCELLED');

    if (hasCash) {
      setView('CASH');
      setCashCalled(true);
    } else if (hasUpi) {
      if (view !== 'CONFIRMED') {
        setView('UPI');
      }
    } else if (hasUnpaidOrders) {
      if (view === 'CONFIRMED') {
        setView('BILL');
      }
    } else if (isPaid || orders.length === 0) {
      buildAndEmitSettlement();
      return;
    }
  }, [orders, isOpen, view, onPaymentSettled, onClose]);

  // Listen directly for payment confirmation / table settlement broadcast on Realtime
  useEffect(() => {
    if (!isOpen || !restaurantId || !tableNo) return;

    const cleanTable = (tableNo || '').toLowerCase().trim().replace(/[^a-z0-9]/g, '');
    const normTable = cleanTable.replace(/^table0*([0-9]+)$/, 'table$1');

    const channelTargets = Array.from(new Set([
      `table_session_${restaurantId}_${cleanTable}`,
      `table_session_${restaurantId}_${normTable}`,
      `table_session_${restaurantId}_${encodeURIComponent(tableNo)}`
    ]));

    const channels = channelTargets.map(chName => {
      const ch = supabase.channel(`bill_modal_${chName}_${Date.now()}`)
        .on('broadcast', { event: 'payment_confirmed' }, () => {
          buildAndEmitSettlement();
        })
        .on('broadcast', { event: 'table_cleared' }, () => {
          buildAndEmitSettlement();
        })
        .subscribe();
      return ch;
    });

    return () => {
      channels.forEach(ch => supabase.removeChannel(ch));
    };
  }, [isOpen, restaurantId, tableNo, view, onPaymentSettled, onClose, supabase]);



  if (!isOpen) return null;

  // Use cached values ONLY if active orders cleared upon cashier settlement
  const isSettledAndCleared = orders.length === 0 && lastBillSnapshot !== null;
  const subtotal = isSettledAndCleared ? lastBillSnapshot.subtotal : rawSubtotal;
  const activeBoosterDiscount = isSettledAndCleared ? (lastBillSnapshot.boosterDiscount || 0) : boosterDiscount;
  const activeCoinsDiscount = isSettledAndCleared ? lastBillSnapshot.coinsDiscount : coinsDiscount;
  const activeCoinsEarned = isSettledAndCleared ? lastBillSnapshot.coinsEarned : coinsEarned;
  const activeCoinsLeft = isSettledAndCleared ? lastBillSnapshot.totalCoinsLeft : totalCoinsLeft;
  const serviceChargeAmount = isSettledAndCleared ? lastBillSnapshot.serviceChargeAmount : calcService;
  const gstAmount = isSettledAndCleared ? lastBillSnapshot.gstAmount : calcGst;
  const grandTotal = isSettledAndCleared ? lastBillSnapshot.grandTotal : calculatedGrandTotal;
  const displayedItems = isSettledAndCleared ? lastBillSnapshot.groupedItems : getAllGroupedItems();

  const formatCurrency = (val: number) => {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(val);
  };

  // UPI deep link (no fake fallback VPA — requires restaurant's real VPA in Settings)
  const merchantVpa = resolveMerchantUpiId({
    taxUpiId: taxSettings?.upiId,
    rowVpa: upiId,
  });
  const hasValidUpiId = Boolean(merchantVpa);
  const upiLinks = buildUpiLinks({
    vpa: merchantVpa || "unconfigured@upi",
    merchantName: restaurantName || "Restaurant",
    amount: grandTotal,
    tableNo,
    txRef: orders[0]?.id ? orders[0].id.slice(0, 8).toUpperCase() : `TT${Date.now().toString().slice(-6)}`,
    fallbackUrl: typeof window !== "undefined" ? window.location.href : undefined,
  });
  const upiDeepLink = upiLinks.standardUri;

  const persistGuestDiscountsAndNote = async (
    statusTag: string,
    targetMethod: "UPI" | "CASH" | "STAFF_ASSISTED",
    targetStatus: "UPI_VERIFICATION_PENDING" | "CASH_REQUESTED",
    utrOverride?: string
  ) => {
    if (orders.length === 0) return;
    const existingSessionId = orders.map((o) => extractSessionId(o.note)).find(Boolean) || `sess_${orders[0].id}`;
    const coinsSpent = redeemCoins && maxCoinsRedeemable > 0 ? maxCoinsRedeemable : 0;
    const guestAndRoundDiscount = Number((boosterDiscount + coinsDiscount + roundPromoDiscount).toFixed(2));
    const cleanUtr = (utrOverride ?? guestUtrInput).replace(/[^A-Za-z0-9]/g, "").toUpperCase();

    for (let idx = 0; idx < activeOrders.length; idx++) {
      const order = activeOrders[idx];
      let cleaned = (order.note || "")
        .replace(/\[SESSION:[^\]]+\]/gi, "")
        .replace(/\[(UPI VERIFICATION REQUESTED|CASH REQUESTED|BILL REQUESTED)[^\]]*\]/gi, "")
        .trim();

      cleaned = upsertDiscountTag(cleaned, idx === 0 ? guestAndRoundDiscount : 0, idx === 0 ? coinsSpent : 0);
      cleaned = upsertGuestUtrTag(cleaned, idx === 0 ? cleanUtr : "");

      const updatedNote = [
        `[SESSION:${existingSessionId}]`,
        statusTag,
        cleaned,
      ]
        .filter(Boolean)
        .join(" ");

      const updatePayload: any = {
        payment_status: targetStatus,
        payment_method: targetMethod,
        note: updatedNote,
      };
      if (cleanPhone) updatePayload.customer_phone = cleanPhone;
      if (customerName) updatePayload.customer_name = customerName;

      const { error } = await supabase
        .from("orders")
        .update(updatePayload)
        .eq("id", order.id);

      if (error) {
        setErrorMessage("Failed to sync payment request: " + error.message);
      }
    }
  };

  // Handle UPI Confirmation: alert staff to verify
  const handleConfirmUPI = async (utrOverride?: string) => {
    setIsProcessing(true);
    try {
      await persistGuestDiscountsAndNote(
        `[UPI VERIFICATION REQUESTED - ₹${grandTotal} - TABLE ${tableNo}]`,
        "UPI",
        "UPI_VERIFICATION_PENDING",
        utrOverride
      );
      const savedUtr = (utrOverride ?? guestUtrInput).replace(/[^A-Za-z0-9]/g, "").toUpperCase();
      if (savedUtr.length >= 4) {
        setUtrSubmitted(true);
      }

      // Broadcast to floor terminals & captain app with payer details
      if (restaurantId && tableNo) {
        try {
          const cleanUtr = (utrOverride ?? guestUtrInput).replace(/[^A-Za-z0-9]/g, "").toUpperCase();
          const payload = {
            tableNo,
            amount: grandTotal,
            payerPhone: cleanPhone,
            payerName: customerName || "Table Guest",
            utrLast4: cleanUtr || undefined,
            alertStaffToTable: true,
            timestamp: Date.now(),
          };
          const cleanTable = (tableNo || "").toLowerCase().trim().replace(/[^a-z0-9]/g, "");
          const normTable = cleanTable.replace(/^table0*([0-9]+)$/, "table$1");
          const targets = Array.from(
            new Set([
              `table_session_${restaurantId}_${encodeURIComponent(tableNo)}`,
              `table_session_${restaurantId}_${cleanTable}`,
              `table_session_${restaurantId}_${normTable}`,
              `captain_stream_${restaurantId}`,
              `pos_live_orders_${restaurantId}`,
            ])
          );
          targets.forEach((chName) => {
            const ch = supabase.channel(`upi_alert_${chName}_${Date.now()}`);
            ch.subscribe((status: string) => {
              if (status === "SUBSCRIBED") {
                ch.send({ type: "broadcast", event: "upi_payment_submitted", payload });
                setTimeout(() => supabase.removeChannel(ch), 1500);
              }
            });
          });
        } catch {}
      }
    } catch (e: any) {
      setErrorMessage("Error: " + e.message);
    } finally {
      setIsProcessing(false);
    }
  };

  // Handle UPI Selection: require valid merchant VPA, acquire table payment lock & switch to QR view
  const handleSelectPayViaUpi = async () => {
    if (isHeldByOtherGuest) return;
    if (!hasValidUpiId) {
      setErrorMessage("Restaurant UPI ID is not configured in Settings yet. Please request bill from captain.");
      return;
    }
    if (onAcquireLock) {
      const acquired = await onAcquireLock('UPI');
      if (!acquired) {
        setErrorMessage(`${activePaymentLock?.payerName || 'Another diner'} is currently paying. Please wait.`);
        return;
      }
    }
    setUtrSubmitted(false);
    setView('UPI');
    await handleConfirmUPI();
  };

  // 1-Tap Pay Direct via UPI App with fixed amount pre-filled (No scanning needed)
  const handlePayDirectlyViaUpiApp = async (e: React.MouseEvent, customUri?: string) => {
    e.preventDefault();
    if (isHeldByOtherGuest) return;
    if (!hasValidUpiId) {
      setErrorMessage("Restaurant UPI ID is not configured in Settings yet. Please request bill from captain.");
      return;
    }
    if (onAcquireLock) {
      const acquired = await onAcquireLock('UPI');
      if (!acquired) {
        setErrorMessage(`${activePaymentLock?.payerName || 'Another diner'} is currently paying. Please wait.`);
        return;
      }
    }
    await handleConfirmUPI();
    const targetUri = customUri || upiDeepLink;
    if (typeof window !== 'undefined' && targetUri) {
      window.location.href = targetUri;
    }
  };

  // Handle Call Waiter for Cash: acquire table payment lock & notify staff
  const handleCallWaiterCash = async () => {
    if (isHeldByOtherGuest) return;
    if (onAcquireLock) {
      const acquired = await onAcquireLock('CASH');
      if (!acquired) {
        setErrorMessage(`${activePaymentLock?.payerName || 'Another diner'} is currently paying. Please wait.`);
        return;
      }
    }
    setIsProcessing(true);
    try {
      if (orders.length > 0) {
        await persistGuestDiscountsAndNote(
          `[CASH REQUESTED - ₹${grandTotal} - TABLE ${tableNo}]`,
          "CASH",
          "CASH_REQUESTED"
        );

        // Broadcast cash alert to floor terminals & captain app with payer details
        if (restaurantId && tableNo) {
          try {
            const tableChannel = supabase.channel(`table_session_${restaurantId}_${encodeURIComponent(tableNo)}`);
            tableChannel.subscribe((status: string) => {
              if (status === 'SUBSCRIBED') {
                tableChannel.send({
                  type: 'broadcast',
                  event: 'cash_payment_submitted',
                  payload: {
                    tableNo,
                    amount: grandTotal,
                    payerPhone: cleanPhone,
                    payerName: customerName || 'Table Guest',
                    alertStaffToTable: true,
                    timestamp: Date.now()
                  }
                });
                setTimeout(() => supabase.removeChannel(tableChannel), 1500);
              }
            });
          } catch {}
        }

        setView('CASH');
        setCashCalled(true);
      }
    } catch (e: any) {
      setErrorMessage("Error: " + e.message);
    } finally {
      setIsProcessing(false);
    }
  };

  // Staff-Assisted Tabletop Settle (Koi Resto-Bar flow): Request physical bill & EDC terminal to table
  const handleRequestBillToTable = async () => {
    if (isHeldByOtherGuest) return;
    if (onAcquireLock) {
      const acquired = await onAcquireLock('CASH');
      if (!acquired) {
        setErrorMessage(`${activePaymentLock?.payerName || 'Another diner'} is currently paying. Please wait.`);
        return;
      }
    }
    setIsProcessing(true);
    try {
      if (orders.length > 0) {
        await persistGuestDiscountsAndNote(
          `[BILL REQUESTED - ₹${grandTotal} - TABLE ${tableNo}]`,
          "STAFF_ASSISTED",
          "CASH_REQUESTED"
        );

        // Broadcast alert to floor captain & table channel
        if (restaurantId && tableNo) {
          try {
            const cleanTable = (tableNo || '').toLowerCase().trim().replace(/[^a-z0-9]/g, '');
            const normTable = cleanTable.replace(/^table0*([0-9]+)$/, 'table$1');
            const channelTargets = Array.from(new Set([
              `table_session_${restaurantId}_${cleanTable}`,
              `table_session_${restaurantId}_${normTable}`,
              `table_session_${restaurantId}_${encodeURIComponent(tableNo)}`,
              `captain_stream_${restaurantId}`
            ]));

            channelTargets.forEach(chName => {
              const tableChannel = supabase.channel(`bill_req_${chName}_${Date.now()}`);
              tableChannel.subscribe((status: string) => {
                if (status === 'SUBSCRIBED') {
                  tableChannel.send({
                    type: 'broadcast',
                    event: 'cash_payment_submitted',
                    payload: {
                      tableNo,
                      amount: grandTotal,
                      payerPhone: cleanPhone,
                      payerName: customerName || 'Table Guest',
                      billingMode: 'STAFF_ASSISTED',
                      alertStaffToTable: true,
                      timestamp: Date.now()
                    }
                  });
                  setTimeout(() => supabase.removeChannel(tableChannel), 1500);
                }
              });
            });
          } catch {}
        }

        setView('CASH');
        setCashCalled(true);
      }
    } catch (e: any) {
      setErrorMessage("Error: " + e.message);
    } finally {
      setIsProcessing(false);
    }
  };

  // Cancel bill request and resume dining / ordering
  const handleCancelBillRequest = async () => {
    setIsProcessing(true);
    try {
      if (orders.length > 0) {
        for (const order of orders) {
          let cleanExistingNote = (order.note || '')
            .replace(/\[SESSION:[^\]]+\]/gi, '')
            .replace(/\[(UPI VERIFICATION REQUESTED|CASH REQUESTED|BILL REQUESTED)[^\]]*\]/gi, '')
            .trim();
          cleanExistingNote = upsertGuestUtrTag(cleanExistingNote, "");
          cleanExistingNote = upsertDiscountTag(cleanExistingNote, 0, 0);
          const existingSessionId = extractSessionId(order.note) || `sess_${order.id}`;
          const updatedNote = [
            `[SESSION:${existingSessionId}]`,
            cleanExistingNote
          ].filter(Boolean).join(' ');

          await supabase
            .from('orders')
            .update({
              payment_status: 'PENDING',
              payment_method: 'PAY_LATER',
              note: updatedNote
            })
            .eq('id', order.id);
        }
      }
      if (onReleaseLock) {
        await onReleaseLock();
      }
      seenFinaleRoundsRef.current.clear();
      setGuestUtrInput("");
      setUtrSubmitted(false);
      setCashCalled(false);
      setView('BILL');
    } catch (err: any) {
      setErrorMessage("Failed to cancel bill request: " + err.message);
    } finally {
      setIsProcessing(false);
    }
  };

  const [staffPinged, setStaffPinged] = useState(false);
  const handlePingStaff = async () => {
    setStaffPinged(true);
    if (restaurantId && tableNo) {
      try {
        const tableChannel = supabase.channel(`table_session_${restaurantId}_${encodeURIComponent(tableNo)}`);
        tableChannel.subscribe((status: string) => {
          if (status === 'SUBSCRIBED') {
            tableChannel.send({
              type: 'broadcast',
              event: view === 'CASH' ? 'cash_payment_submitted' : 'upi_payment_submitted',
              payload: {
                tableNo,
                amount: grandTotal,
                alertStaffToTable: true,
                timestamp: Date.now()
              }
            });
            setTimeout(() => supabase.removeChannel(tableChannel), 1500);
          }
        });
      } catch {}
    }
    setTimeout(() => setStaffPinged(false), 5000);
  };

  const coinBrandName = `${(restaurantName || '').trim() || 'Restaurant'} Coins`;

  const showcaseItems = useMemo(
    () => resolveBeforeBillShowcaseItems(promoCfg, menuItems || []),
    [promoCfg, menuItems]
  );
  const showcaseCategories = useMemo(
    () => Array.from(new Set(showcaseItems.map((i) => i.category))),
    [showcaseItems]
  );

  const selectedAddonsQty = selectedLines.reduce((acc, l) => acc + l.qty, 0);

  const seenFinaleRoundsRef = useRef<Set<string>>(new Set());
  const roundSignatureKey = `${restaurantId || ''}_${(tableNo || '').toLowerCase().trim().replace(/[^a-z0-9]/g, '')}_${orders.length}`;

  const hasSeenBeforeBillForRound = () => {
    return seenFinaleRoundsRef.current.has(roundSignatureKey);
  };

  const markBeforeBillSeen = (roundCountOffset = 0) => {
    const cleanTbl = (tableNo || '').toLowerCase().trim().replace(/[^a-z0-9]/g, '');
    seenFinaleRoundsRef.current.add(`${restaurantId || ''}_${cleanTbl}_${orders.length + roundCountOffset}`);
  };

  const executePendingBillAction = async (action: 'REQUEST_BILL' | 'UPI' | 'CASH' | null) => {
    if (action === 'UPI') {
      await handleSelectPayViaUpi();
    } else if (action === 'CASH') {
      await handleCallWaiterCash();
    } else {
      await handleRequestBillToTable();
    }
  };

  const triggerBeforeBillOrProceed = async (
    action: 'REQUEST_BILL' | 'UPI' | 'CASH',
    proceedFn: () => Promise<void>
  ) => {
    if (
      !isHeldByOtherGuest &&
      showcaseItems.length > 0 &&
      onAddBeforeBillItems &&
      !hasSeenBeforeBillForRound()
    ) {
      setPendingBillAction(action);
      setActiveUpsellCategory('ALL');
      setShowAllUpsells(false);
      setSelectedLines([]);
      setView('FINALE_UPSELL');
      return;
    }
    await proceedFn();
  };

  const handleSkipShowcase = async () => {
    const action = pendingBillAction;
    setSelectedLines([]);
    setPendingBillAction(null);
    if (action === null) {
      setView('BILL');
      return;
    }
    markBeforeBillSeen(0);
    await executePendingBillAction(action);
  };

  const handleConfirmShowcaseAddons = async () => {
    if (!onAddBeforeBillItems || selectedLines.length === 0 || isSubmittingAddons) return;
    setIsSubmittingAddons(true);
    setErrorMessage(null);
    try {
      const ok = await onAddBeforeBillItems(selectedLines);
      if (ok) {
        markBeforeBillSeen(1);
        setSelectedLines([]);
        setPendingBillAction(null);
        setAddonsConfirmedToast(
          `${selectedAddonsQty} ${selectedAddonsQty === 1 ? 'item' : 'items'} added · Sent to kitchen`
        );
        setView('BILL');
        setTimeout(() => setAddonsConfirmedToast(null), 5000);
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Could not add items to table order. Please try again.');
    } finally {
      setIsSubmittingAddons(false);
    }
  };

  const handleAddSimpleShowcaseItem = (item: ResolvedBeforeBillItem) => {
    setSelectedLines((prev) => {
      const key = `simple_${item.menuItemId}`;
      const existingIdx = prev.findIndex((l) => l.lineKey === key);
      if (existingIdx !== -1) {
        return prev.map((l, idx) =>
          idx === existingIdx ? { ...l, qty: l.qty + 1 } : l
        );
      }
      return [
        ...prev,
        {
          lineKey: key,
          item,
          customizedDish: {
            ...(item.rawDish || {}),
            id: item.menuItemId,
            name: item.name,
            basePrice: item.offerPrice,
            category: item.category,
            isVeg: item.isVeg,
            img: item.img,
            _isUpsell: true,
          },
          unitPrice: item.offerPrice,
          qty: 1,
        },
      ];
    });
  };

  const handleDecrementShowcaseItem = (menuItemId: string) => {
    setSelectedLines((prev) => {
      let targetIdx = -1;
      for (let i = prev.length - 1; i >= 0; i--) {
        if (prev[i].item.menuItemId === menuItemId) {
          targetIdx = i;
          break;
        }
      }
      if (targetIdx === -1) return prev;
      const target = prev[targetIdx];
      if (target.qty > 1) {
        return prev.map((l, idx) =>
          idx === targetIdx ? { ...l, qty: l.qty - 1 } : l
        );
      }
      return prev.filter((_, idx) => idx !== targetIdx);
    });
  };

  const handleAddCustomizedShowcaseLine = (
    item: ResolvedBeforeBillItem,
    customizedDish: any,
    finalPrice: number
  ) => {
    const key = `custom_${item.menuItemId}_${customizedDish?.name || ''}_${customizedDish?.notes || ''}_${finalPrice}`;
    setSelectedLines((prev) => {
      const existingIdx = prev.findIndex((l) => l.lineKey === key);
      if (existingIdx !== -1) {
        return prev.map((l, idx) =>
          idx === existingIdx ? { ...l, qty: l.qty + 1 } : l
        );
      }
      return [
        ...prev,
        {
          lineKey: key,
          item,
          customizedDish: {
            ...customizedDish,
            id: item.menuItemId,
            _isUpsell: true,
          },
          unitPrice: finalPrice,
          qty: 1,
        },
      ];
    });
  };

  const displayTableLabel = /^table\b/i.test((tableNo || '').trim())
    ? (tableNo || '').trim()
    : `Table ${tableNo || '1'}`;
  const isDarkBg = isDarkColor(bgColor || '#f9fafb');
  const effectiveCardStyle = (cardStyle || 'solid').split(':')[0];
  const isBrutalist = effectiveCardStyle === 'brutalist';
  const radSheetClass = isBrutalist
    ? 'rounded-none'
    : radius === 'sharp'
    ? 'rounded-none'
    : radius === 'pill'
    ? 'rounded-t-[3rem]'
    : 'rounded-t-3xl';

  if (view === 'FINALE_UPSELL' && showcaseItems.length > 0 && onAddBeforeBillItems) {
    return (
      <BeforeBillFinaleSheet
        restaurantName={restaurantName}
        tableNo={tableNo}
        bgColor={bgColor}
        font={font}
        primaryColor={primaryColor}
        radius={radius}
        cardStyle={cardStyle}
        promoCfg={promoCfg}
        showcaseItems={showcaseItems}
        showcaseCategories={showcaseCategories}
        activeCategory={activeUpsellCategory}
        onSelectCategory={(cat) => {
          setActiveUpsellCategory(cat);
          setShowAllUpsells(false);
        }}
        showAll={showAllUpsells}
        onToggleShowAll={() => setShowAllUpsells(true)}
        selectedLines={selectedLines}
        onAddSimpleItem={handleAddSimpleShowcaseItem}
        onDecrementItem={handleDecrementShowcaseItem}
        onAddCustomizedLine={handleAddCustomizedShowcaseLine}
        currentSubtotal={subtotal}
        discountAmount={totalDiscount}
        taxSettings={effectiveTaxSettings}
        grandTotal={grandTotal}
        itemOrderCounts={itemOrderCounts}
        pendingBillAction={pendingBillAction}
        isProcessing={isProcessing}
        isSubmittingAddons={isSubmittingAddons}
        errorMessage={errorMessage}
        onDismissError={() => setErrorMessage(null)}
        onBackToBill={() => {
          setSelectedLines([]);
          setPendingBillAction(null);
          setView('BILL');
        }}
        onClose={() => {
          setSelectedLines([]);
          setPendingBillAction(null);
          setView('BILL');
          onClose();
        }}
        onSkip={handleSkipShowcase}
        onConfirmAddons={handleConfirmShowcaseAddons}
      />
    );
  }

  // ─── CLEAN RESTAURANT CHECK MODAL (MATCHES CARTSHEET & MENU THEME) ───
  return (
    <div
      className="fixed inset-0 z-[110] flex flex-col justify-end items-center animate-in fade-in duration-200 pointer-events-auto"
      style={{ fontFamily: font || undefined }}
    >
      <div
        className="absolute inset-0 bg-gray-900/40 backdrop-blur-sm"
        onClick={async () => {
          if (onReleaseLock && (view === 'UPI' || view === 'CASH')) {
            await onReleaseLock();
          }
          setSelectedLines([]);
          setPendingBillAction(null);
          setView('BILL');
          onClose();
        }}
      />
      <div
        className={`relative w-full max-w-md flex flex-col max-h-[88dvh] overflow-hidden animate-in slide-in-from-bottom-full duration-300 shadow-2xl ${
          isBrutalist
            ? 'bg-white border-t-4 border-l-4 border-r-4 border-black text-black'
            : isDarkBg
            ? 'bg-zinc-900 border-t border-white/10 text-zinc-100'
            : 'bg-white text-gray-900'
        } ${radSheetClass}`}
      >
        
        {/* MODAL HEADER */}
        <div
          className={`p-4 px-5 flex items-center justify-between shrink-0 sticky top-0 z-10 ${
            isBrutalist
              ? 'border-b-4 border-black bg-white'
              : isDarkBg
              ? 'border-b border-zinc-800 bg-zinc-900'
              : 'border-b border-gray-100 bg-white'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            {view !== 'BILL' && (
              <button 
                onClick={async () => {
                  if (onReleaseLock && (view === 'UPI' || view === 'CASH')) {
                    await onReleaseLock();
                  }
                  setView('BILL');
                }} 
                className={`w-8 h-8 flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                  isBrutalist
                    ? 'bg-white border-2 border-black text-black'
                    : isDarkBg
                    ? 'rounded-full bg-zinc-800 text-zinc-300 hover:bg-zinc-700'
                    : 'rounded-full bg-gray-100 text-gray-500 hover:bg-gray-200'
                }`}
                title="Back to Table Check"
              >
                <ArrowLeft size={15} />
              </button>
            )}
            <div className="min-w-0">
              <h3 className={`text-[17px] font-extrabold tracking-tight flex items-center gap-2 truncate ${isDarkBg && !isBrutalist ? 'text-zinc-50' : 'text-zinc-900'}`}>
                <Receipt size={16} className="text-zinc-500 shrink-0" />
                <span className="truncate">
                  {view === 'UPI' ? `UPI Payment · ${displayTableLabel}` : view === 'CASH' ? (billingMode === 'STAFF_ASSISTED' ? `Bill Requested · ${displayTableLabel}` : `Cash Payment · ${displayTableLabel}`) : `${restaurantName || 'Restaurant'} · Check`}
                </span>
              </h3>
              <p className={`text-[11.5px] font-medium ${isDarkBg && !isBrutalist ? 'text-zinc-400' : 'text-zinc-500'}`}>
                {displayTableLabel} · {activeOrders.length} {activeOrders.length === 1 ? 'order' : 'orders'} placed
              </p>
            </div>
          </div>

          <button 
            onClick={async () => {
              if (onReleaseLock && (view === 'UPI' || view === 'CASH')) {
                await onReleaseLock();
              }
              setSelectedLines([]);
              setPendingBillAction(null);
              setView('BILL');
              onClose();
            }} 
            className={`w-8 h-8 flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
              isBrutalist
                ? 'bg-white border-2 border-black text-black'
                : isDarkBg
                ? 'rounded-full bg-zinc-800 text-zinc-300 hover:bg-zinc-700'
                : 'rounded-full bg-gray-100 text-gray-500 hover:bg-gray-200'
            }`}
          >
            <X size={16} />
          </button>
        </div>

        {/* In-Modal Error Banner */}
        {errorMessage && (
          <div className="mx-5 mt-3 p-3 bg-rose-50 border border-rose-200 text-rose-800 text-[12px] rounded-xl flex items-center justify-between shrink-0 animate-in fade-in">
            <span>{errorMessage}</span>
            <button onClick={() => setErrorMessage(null)} className="text-rose-500 font-bold ml-2 text-sm cursor-pointer">×</button>
          </div>
        )}

        {/* Confirmation Pill after adding from Before-Bill Showcase */}
        {addonsConfirmedToast && view === 'BILL' && (
          <div className="mx-5 mt-3 p-3 bg-emerald-50 border border-emerald-200/80 text-emerald-900 text-[12px] font-semibold rounded-xl flex items-center justify-between shrink-0 animate-in fade-in">
            <span className="flex items-center gap-2">
              <CheckCircle2 size={15} className="text-emerald-600 shrink-0" />
              {addonsConfirmedToast}
            </span>
            <button onClick={() => setAddonsConfirmedToast(null)} className="text-emerald-600 font-bold ml-2 text-sm cursor-pointer">×</button>
          </div>
        )}

        {/* BODY CONTENT */}
        <div className="p-5 overflow-y-auto space-y-4 text-zinc-900 flex-1 [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
          
          {/* VIEW: RUNNING CHECK BREAKDOWN */}
          {view === 'BILL' && (
            <>
              {/* Crisp Paper-Style Itemized Check */}
              <div className="bg-white rounded-2xl border border-zinc-200/90 shadow-2xs overflow-hidden divide-y divide-dashed divide-zinc-200">
                {activeOrders.map((order, orderIdx) => {
                  const groupedItems = getGroupedItems(order.items_json);
                  const orderTime = new Date(order.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                  const isPendingApproval = order.status === 'NEW';
                  const isServed = order.status === 'SERVED' || order.status === 'COMPLETED';
                  const kotLabel = isPendingApproval
                    ? 'Awaiting Confirmation'
                    : isServed
                    ? 'Served'
                    : 'Sent to Kitchen';

                  return (
                    <div key={order.id} className="p-4 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-[11.5px] font-bold uppercase tracking-wider text-zinc-900">
                            Order #{orderIdx + 1}
                          </span>
                          <span className="text-[11px] text-zinc-400 tabular-nums">
                            {orderTime}
                          </span>
                        </div>
                        <span
                          className={`text-[11px] font-medium ${
                            isPendingApproval
                              ? 'text-amber-600'
                              : isServed
                              ? 'text-emerald-700'
                              : 'text-zinc-400'
                          }`}
                        >
                          {kotLabel}
                        </span>
                      </div>

                      <div className="space-y-1.5">
                        {groupedItems.map((item, idx) => (
                          <div key={idx} className="flex items-baseline justify-between gap-3 text-[13px]">
                            <div className="flex items-baseline gap-2 min-w-0">
                              <span className="text-[11.5px] font-mono font-bold text-zinc-500 tabular-nums shrink-0">
                                {item.count}×
                              </span>
                              <span className="text-zinc-900 font-medium leading-snug break-words">
                                {item.name}
                              </span>
                            </div>
                            <span className="text-zinc-800 font-mono font-medium tabular-nums text-[12.5px] shrink-0">
                              {formatCurrency(item.price * item.count)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}

                {/* Unified Bill Summary Inside Same Check */}
                <div className="p-4 bg-zinc-50/60 space-y-2 text-[12.5px]">
                  <div className="flex justify-between text-zinc-500">
                    <span>Items Subtotal</span>
                    <span className="tabular-nums font-mono font-medium text-zinc-800">{formatCurrency(subtotal)}</span>
                  </div>

                  {activeBoosterDiscount > 0 && (
                    <div className="flex justify-between items-center text-emerald-700 font-semibold">
                      <span>Privilege Discount (₹{promoCfg.cartBoosterMinSpend || 1000}+)</span>
                      <span className="tabular-nums font-mono">-₹{activeBoosterDiscount.toFixed(2)}</span>
                    </div>
                  )}

                  {roundPromoDiscount > 0 && (
                    <div className="flex justify-between items-center text-emerald-700 font-semibold">
                      <span>Promo Code{roundPromoInfo.code ? ` (${roundPromoInfo.code})` : ''}</span>
                      <span className="tabular-nums font-mono">-₹{roundPromoDiscount.toFixed(2)}</span>
                    </div>
                  )}

                  {activeCoinsDiscount > 0 && (
                    <div className="flex justify-between text-emerald-700 font-semibold">
                      <span>{coinBrandName} Redeemed ({maxCoinsRedeemable})</span>
                      <span className="tabular-nums font-mono">-₹{activeCoinsDiscount.toFixed(2)}</span>
                    </div>
                  )}

                  {serviceChargeAmount > 0 && (
                    <div className="flex justify-between text-zinc-500">
                      <span>Service Charge ({effectiveTaxSettings.serviceChargeRate}%)</span>
                      <span className="tabular-nums font-mono font-medium text-zinc-800">{formatCurrency(serviceChargeAmount)}</span>
                    </div>
                  )}

                  {isComposition ? (
                    <div className="flex justify-between text-zinc-500 text-[12px]">
                      <span>Tax (Composition Scheme)</span>
                      <span className="font-medium text-zinc-600">₹0.00</span>
                    </div>
                  ) : isInclusive ? (
                    <div className="flex justify-between text-zinc-500 text-[12px]">
                      <span>
                        Taxes Included (
                        {effectiveTaxSettings.gstType === 'CUSTOM'
                          ? effectiveTaxSettings.customGstRate
                          : effectiveTaxSettings.cgstRate + effectiveTaxSettings.sgstRate}
                        % GST)
                      </span>
                      <span className="tabular-nums font-mono text-zinc-600">{formatCurrency(gstAmount)} incl.</span>
                    </div>
                  ) : (
                    <>
                      <div className="flex justify-between text-zinc-500">
                        <span>CGST ({billTaxCalc.effectiveCgstRate}%)</span>
                        <span className="tabular-nums font-mono font-medium text-zinc-800">{formatCurrency(isSettledAndCleared ? (lastBillSnapshot?.cgstAmount || 0) : billTaxCalc.cgstAmount)}</span>
                      </div>
                      <div className="flex justify-between text-zinc-500">
                        <span>SGST ({billTaxCalc.effectiveSgstRate}%)</span>
                        <span className="tabular-nums font-mono font-medium text-zinc-800">{formatCurrency(isSettledAndCleared ? (lastBillSnapshot?.sgstAmount || 0) : billTaxCalc.sgstAmount)}</span>
                      </div>
                    </>
                  )}

                  {Math.abs(billTaxCalc.roundOff || 0) >= 0.005 && (
                    <div className="flex justify-between text-zinc-500 text-[12px]">
                      <span>Round Off</span>
                      <span className="tabular-nums font-mono text-zinc-700">
                        {billTaxCalc.roundOff >= 0 ? '+' : '-'}
                        {formatCurrency(Math.abs(billTaxCalc.roundOff))}
                      </span>
                    </div>
                  )}

                  <div className="flex justify-between items-baseline pt-2.5 border-t border-dashed border-zinc-300 text-[16px] font-black text-zinc-950">
                    <span>Total Payable</span>
                    <span className="tabular-nums font-mono text-[19px] text-zinc-950">{formatCurrency(grandTotal)}</span>
                  </div>

                  {/* Interactive Group Bill Split Helper */}
                  <div className="pt-2.5 border-t border-zinc-100 flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-zinc-500 flex items-center gap-1.5">
                      <Users size={12.5} className="text-zinc-400" />
                      <span>Split check</span>
                    </span>
                    <div className="flex items-center gap-1">
                      {[1, 2, 3, 4, 5].map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => setSplitWays(n)}
                          className={`px-2 py-0.5 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                            splitWays === n
                              ? 'text-white shadow-2xs'
                              : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200'
                          }`}
                          style={splitWays === n ? { backgroundColor: primaryColor || '#E46254' } : undefined}
                        >
                          {n === 1 ? '1' : `÷${n}`}
                        </button>
                      ))}
                    </div>
                  </div>
                  {splitWays > 1 && (
                    <div className="px-3 py-2 rounded-xl bg-zinc-50 border border-zinc-200/75 flex items-center justify-between text-[12px]">
                      <span className="text-zinc-600 font-medium">Per guest ({splitWays} ways)</span>
                      <span className="font-mono font-bold text-zinc-950">
                        {formatCurrency(grandTotal / splitWays)}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* RESTAURANT-BRANDED COINS REDEMPTION */}
              {loyaltyActive && cleanPhone.length === 10 && (
                <div>
                  {userCoinsBalance > 0 ? (
                    <label className="flex items-center justify-between p-3.5 bg-white border border-amber-300/80 rounded-2xl cursor-pointer hover:bg-amber-50/40 transition-colors shadow-2xs">
                      <div className="flex items-center gap-3">
                        <input
                          type="checkbox"
                          checked={redeemCoins}
                          onChange={e => setRedeemCoins(e.target.checked)}
                          className="w-4 h-4 rounded accent-amber-600 border-zinc-300 cursor-pointer"
                        />
                        <div>
                          <p className="text-xs font-bold text-zinc-900 flex items-center gap-1.5">
                            <Coins size={14} className="text-amber-600" />
                            Redeem {maxCoinsRedeemable} {coinBrandName}
                          </p>
                          <p className="text-[11px] text-zinc-500">
                            Balance: {userCoinsBalance} · 1 Coin = ₹1 (Max {maxCap}/bill)
                          </p>
                        </div>
                      </div>
                      <span className="text-xs font-black text-emerald-700 tabular-nums font-mono">
                        -₹{maxCoinsRedeemable.toFixed(2)}
                      </span>
                    </label>
                  ) : (
                    coinsEarned > 0 ? (
                      <div className="px-3.5 py-2.5 bg-white border border-zinc-200 rounded-2xl flex items-center justify-between text-xs text-zinc-800">
                        <div className="flex items-center gap-2">
                          <Coins size={14} className="text-amber-500 shrink-0" />
                          <span className="font-semibold">{coinBrandName}</span>
                        </div>
                        <span className="font-bold text-emerald-700">+{coinsEarned} earned on this check</span>
                      </div>
                    ) : null
                  )}
                </div>
              )}

              {/* Calm Hospitality Invitation Card (always lets guests browse curated picks on demand) */}
              {!isHeldByOtherGuest && showcaseItems.length > 0 && onAddBeforeBillItems && (() => {
                const inviteAccent = primaryColor || '#E46254';
                const inviteIcon = renderInviteIcon(promoCfg.beforeBillIcon, inviteAccent, 15);
                const inviteHeadline = (promoCfg.beforeBillHeadline || '').trim() || 'Anything else for the table?';
                const inviteSubtitle = (promoCfg.beforeBillSubtitle || '').trim();
                const categorySummary = formatCategoryTeaser(showcaseCategories);

                return (
                  <button
                    type="button"
                    onClick={() => {
                      setPendingBillAction(null);
                      setActiveUpsellCategory('ALL');
                      setShowAllUpsells(false);
                      setSelectedLines([]);
                      setView('FINALE_UPSELL');
                    }}
                    className="w-full p-3.5 rounded-2xl border text-left flex items-center justify-between gap-3 transition-all active:scale-[0.99] cursor-pointer group"
                    style={{
                      background: isBrutalist
                        ? '#ffffff'
                        : `linear-gradient(135deg, ${inviteAccent}14 0%, ${inviteAccent}06 100%)`,
                      borderColor: isBrutalist ? '#000000' : `${inviteAccent}28`,
                      borderWidth: isBrutalist ? 2 : 1,
                    }}
                  >
                    <div className="flex items-start gap-2.5 min-w-0 flex-1">
                      {inviteIcon && (
                        <span
                          className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 border mt-0.5"
                          style={{
                            backgroundColor: `${inviteAccent}16`,
                            borderColor: `${inviteAccent}26`,
                          }}
                        >
                          {inviteIcon}
                        </span>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="text-[13.5px] font-bold text-zinc-900 leading-snug">
                          {inviteHeadline}
                        </p>
                        <p className="text-[11.5px] text-zinc-600 leading-snug line-clamp-2 mt-0.5">
                          {inviteSubtitle || `${showcaseItems.length} ${showcaseItems.length === 1 ? 'pick' : 'picks'}${categorySummary ? ` · ${categorySummary}` : ''}`}
                        </p>
                      </div>
                    </div>

                    <span
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[11.5px] font-bold text-white shrink-0 shadow-2xs group-hover:brightness-105 transition-all"
                      style={{ backgroundColor: inviteAccent }}
                    >
                      <span>View</span>
                      <ArrowRight size={12.5} />
                    </span>
                  </button>
                );
              })()}

              {/* Settlement Options */}
              {isHeldByOtherGuest ? (
                <div className="pt-2">
                  <div className="p-4 rounded-2xl bg-amber-50/80 border border-amber-200/80 text-left space-y-2.5 animate-in fade-in">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-amber-500 animate-pulse shrink-0" />
                        <span className="text-[13px] font-bold text-amber-950">
                          Payment in Progress • Table {tableNo}
                        </span>
                      </div>
                      <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-md bg-amber-200/80 text-amber-800">
                        On Hold
                      </span>
                    </div>

                    <p className="text-[12.5px] text-amber-900/90 leading-relaxed">
                      <strong className="font-semibold text-amber-950">{activePaymentLock?.payerName || 'Another diner'}</strong> is currently paying the bill via <strong className="font-semibold text-amber-950">{activePaymentLock?.paymentMethod === 'CASH' ? 'Cash / Staff' : 'UPI'}</strong>.
                    </p>

                    <div className="pt-1 flex items-center gap-1.5 text-[11px] text-amber-800/80 font-medium">
                      <Clock size={13} className="shrink-0" />
                      <span>If they go back or cancel, the bill will unlock for you instantly.</span>
                    </div>
                  </div>
                </div>
              ) : billingMode === 'STAFF_ASSISTED' ? (
                <div className="pt-2 space-y-2">
                  <button
                    type="button"
                    onClick={() => triggerBeforeBillOrProceed('REQUEST_BILL', handleRequestBillToTable)}
                    disabled={isProcessing}
                    className="w-full py-4 px-4 hover:brightness-105 text-white rounded-2xl text-[14.5px] font-bold transition-all flex flex-col items-center justify-center gap-0.5 shadow-md cursor-pointer active:scale-[0.99] disabled:opacity-70"
                    style={{
                      backgroundColor: primaryColor || '#E46254',
                      boxShadow: `0 8px 24px -4px ${(primaryColor || '#E46254')}45`,
                    }}
                  >
                    <div className="flex items-center gap-2">
                      {isProcessing ? (
                        <Loader2 size={17} className="animate-spin" />
                      ) : (
                        <Receipt size={17} />
                      )}
                      <span>Request Bill to Table • {formatCurrency(grandTotal)}</span>
                    </div>
                    <span className="text-[11.5px] font-medium text-white/90">
                      Pay via UPI QR, Card Machine, or Cash with your captain
                    </span>
                  </button>
                </div>
              ) : (
                <div className="pt-2 space-y-2.5">
                  {hasValidUpiId ? (
                    <>
                      <button
                        type="button"
                        onClick={() => triggerBeforeBillOrProceed('UPI', handleSelectPayViaUpi)}
                        disabled={isProcessing}
                        className="w-full py-3.5 px-4 bg-zinc-900 hover:bg-black text-white rounded-2xl text-[13.5px] font-bold transition-all flex items-center justify-center gap-2 shadow-sm cursor-pointer active:scale-[0.99] disabled:opacity-70"
                      >
                        {isProcessing ? (
                          <Loader2 size={16} className="animate-spin" />
                        ) : (
                          <Smartphone size={16} />
                        )}
                        Pay Online via UPI • {formatCurrency(grandTotal)}
                      </button>

                      <button
                        type="button"
                        onClick={() => triggerBeforeBillOrProceed('CASH', handleCallWaiterCash)}
                        disabled={isProcessing}
                        className="w-full py-3 px-4 bg-zinc-50 hover:bg-zinc-100 border border-zinc-200/80 text-zinc-700 rounded-2xl text-[13px] font-semibold transition-all flex items-center justify-center gap-2 cursor-pointer active:scale-[0.99] disabled:opacity-70"
                      >
                        <Banknote size={16} className="text-zinc-500" />
                        Pay by Cash • Call Waiter to Table
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => triggerBeforeBillOrProceed('CASH', handleCallWaiterCash)}
                        disabled={isProcessing}
                        className="w-full py-3.5 px-4 bg-zinc-900 hover:bg-black text-white rounded-2xl text-[13.5px] font-bold transition-all flex items-center justify-center gap-2 shadow-sm cursor-pointer active:scale-[0.99] disabled:opacity-70"
                      >
                        {isProcessing ? (
                          <Loader2 size={16} className="animate-spin" />
                        ) : (
                          <Receipt size={16} />
                        )}
                        Call Waiter to Pay • {formatCurrency(grandTotal)}
                      </button>
                      <p className="text-[11px] text-zinc-400 text-center">
                        Direct online UPI ID is not configured yet — pay via Captain QR, Card, or Cash at table.
                      </p>
                    </>
                  )}
                </div>
              )}
            </>
          )}

          {/* VIEW: UPI CHECKOUT & LIVE VERIFICATION */}
          {view === 'UPI' && (
            <div className="flex flex-col items-center text-center space-y-4 py-1 animate-in fade-in duration-200">
              <div className="p-3.5 bg-white rounded-2xl border border-zinc-200 shadow-xs inline-block">
                <QRCode 
                  value={upiDeepLink} 
                  size={185} 
                  level="M"
                />
              </div>

              <div>
                <p className="text-[11.5px] font-bold text-zinc-400 uppercase tracking-wider">Scan QR or Pay Directly</p>
                <h4 className="text-[24px] font-black text-zinc-950 tabular-nums mt-0.5">
                  {formatCurrency(grandTotal)}
                </h4>
                {merchantVpa && (
                  <button
                    type="button"
                    onClick={() => {
                      if (typeof navigator !== "undefined" && navigator.clipboard) {
                        navigator.clipboard.writeText(merchantVpa).catch(() => {});
                        setCopiedVpa(true);
                        setTimeout(() => setCopiedVpa(false), 2000);
                      }
                    }}
                    className="mt-1.5 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-zinc-100 hover:bg-zinc-200 border border-zinc-200 text-[11px] font-mono text-zinc-700 transition-colors cursor-pointer"
                  >
                    <span>{merchantVpa}</span>
                    {copiedVpa ? (
                      <Check size={12} className="text-emerald-600" />
                    ) : (
                      <Copy size={12} className="text-zinc-500" />
                    )}
                  </button>
                )}
                <p className="text-[12px] text-zinc-500 mt-1">
                  Google Pay • PhonePe • Paytm • BHIM • Any Bank UPI
                </p>
              </div>

              {/* 1-Tap Pay Direct in UPI App with fixed bill amount pre-filled */}
              <div className="w-full space-y-1.5 pt-0.5">
                <button
                  type="button"
                  onClick={(e) => handlePayDirectlyViaUpiApp(e, upiLinks.standardUri)}
                  disabled={isProcessing}
                  className="w-full py-3.5 px-4 bg-[#E46254] hover:bg-[#c84d40] text-white rounded-2xl text-[14px] font-bold transition-all flex items-center justify-center gap-2 shadow-sm cursor-pointer active:scale-[0.99] disabled:opacity-70"
                >
                  <Smartphone size={16} />
                  <span>Pay {formatCurrency(grandTotal)} on UPI App</span>
                </button>
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { label: "GPay", uri: upiLinks.gpayIntentUri },
                    { label: "PhonePe", uri: upiLinks.phonepeIntentUri },
                    { label: "Paytm", uri: upiLinks.paytmIntentUri },
                  ].map((appBtn) => (
                    <button
                      key={appBtn.label}
                      type="button"
                      disabled={isProcessing}
                      onClick={(e) => handlePayDirectlyViaUpiApp(e, appBtn.uri)}
                      className="py-2 px-2 rounded-xl bg-white hover:bg-zinc-50 border border-zinc-200 text-zinc-800 text-[11.5px] font-bold transition-colors cursor-pointer disabled:opacity-60"
                    >
                      {appBtn.label}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-zinc-400 font-medium">
                  Pre-filled bill • After paying in UPI app, switch back to Chrome
                </p>
              </div>

              {/* Optional Last-4 UTR Reference Helper */}
              <div className="w-full p-3 rounded-2xl bg-zinc-50 border border-zinc-200/80 text-left space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-zinc-700">
                    Already paid? Enter last 4–6 digits of UPI Ref / UTR
                  </span>
                  {utrSubmitted && (
                    <span className="text-[10px] font-bold text-emerald-700 bg-emerald-100 px-1.5 py-0.5 rounded shrink-0">
                      Sent
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={guestUtrInput}
                    onChange={(e) => {
                      setGuestUtrInput(e.target.value.replace(/[^A-Za-z0-9]/g, "").toUpperCase());
                      if (utrSubmitted) setUtrSubmitted(false);
                    }}
                    placeholder="e.g. 4829"
                    maxLength={12}
                    className="flex-1 min-w-0 px-3 py-2 rounded-xl border border-zinc-200 bg-white text-[12.5px] font-mono uppercase tracking-wider text-zinc-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
                  />
                  <button
                    type="button"
                    disabled={isProcessing || guestUtrInput.trim().length < 4}
                    onClick={() => handleConfirmUPI(guestUtrInput)}
                    className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[12px] font-bold cursor-pointer disabled:opacity-50 shrink-0"
                  >
                    Notify Staff
                  </button>
                </div>
              </div>

              {/* Live Staff Alert & Verification Banner */}
              <div className="w-full p-4 rounded-2xl bg-emerald-50/80 border border-emerald-200/80 text-left space-y-1.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse shrink-0" />
                    <span className="text-[12.5px] font-bold text-emerald-950">
                      Floor Captain Alerted to Table {tableNo}
                    </span>
                  </div>
                  <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800">
                    Live
                  </span>
                </div>
                <p className="text-[12px] text-emerald-900/80 leading-relaxed">
                  We've alerted floor staff to verify your payment at Table {tableNo}. Once paid on your UPI app, our captain will confirm and your receipt will appear immediately.
                </p>
              </div>

              {/* Action Controls */}
              <div className="w-full pt-1 space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={handlePingStaff}
                    disabled={staffPinged}
                    className="py-2.5 px-3 rounded-xl bg-zinc-100 hover:bg-zinc-200 active:scale-98 text-zinc-800 border border-zinc-200 font-bold text-[12px] flex items-center justify-center gap-1.5 transition-all cursor-pointer disabled:opacity-60"
                  >
                    <Bell size={14} className={staffPinged ? 'text-emerald-600' : 'text-zinc-500'} />
                    <span>{staffPinged ? 'Captain Reminded!' : 'Remind Captain'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleCallWaiterCash}
                    disabled={isProcessing}
                    className="py-2.5 px-3 rounded-xl bg-zinc-100 hover:bg-zinc-200 active:scale-98 text-zinc-800 border border-zinc-200 font-bold text-[12px] flex items-center justify-center gap-1.5 transition-all cursor-pointer disabled:opacity-60"
                  >
                    <Banknote size={14} className="text-zinc-500" />
                    <span>Switch to Cash</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleCancelBillRequest}
                  disabled={isProcessing}
                  className="w-full py-2.5 px-3 rounded-xl bg-white hover:bg-zinc-50 text-zinc-600 border border-zinc-200/80 font-semibold text-[12px] flex items-center justify-center gap-1.5 transition-all cursor-pointer disabled:opacity-60"
                >
                  <RotateCcw size={13} className="text-zinc-400" />
                  <span>Cancel / Back to Bill & Order More</span>
                </button>
              </div>

              <p className="text-[11.5px] text-zinc-400 font-medium flex items-center justify-center gap-1.5 pt-1">
                <ShieldCheck size={14} className="text-emerald-600 shrink-0" />
                <span>Keep this screen open · Receipt and stars unlock automatically</span>
              </p>
            </div>
          )}

          {/* VIEW: CASH CHECKOUT & WAITING / STAFF ASSISTED */}
          {view === 'CASH' && (
            <div className="flex flex-col items-center text-center space-y-4 py-2 animate-in fade-in duration-200">
              <div className="w-16 h-16 rounded-2xl bg-amber-50 text-amber-600 border border-amber-200/80 flex items-center justify-center shadow-xs">
                {billingMode === 'STAFF_ASSISTED' ? (
                  <Receipt size={30} />
                ) : (
                  <Banknote size={30} />
                )}
              </div>

              <div>
                <h4 className="text-[17px] font-bold text-zinc-900 tracking-tight">
                  {billingMode === 'STAFF_ASSISTED' ? 'Bill Requested to Table' : 'Floor Captain Alerted for Cash Bill'}
                </h4>
                <h3 className="text-[26px] font-black text-zinc-950 tabular-nums mt-1">
                  {formatCurrency(grandTotal)}
                </h3>
                <p className="text-[12px] text-zinc-500 mt-1">
                  Total Payable at Table {tableNo}
                </p>
              </div>

              {/* Live Status Card */}
              <div className="w-full p-4 rounded-2xl bg-amber-50/80 border border-amber-200/80 text-left space-y-1.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-amber-500 animate-pulse shrink-0" />
                    <span className="text-[12.5px] font-bold text-amber-950">
                      {billingMode === 'STAFF_ASSISTED'
                        ? 'Captain en route with bill & terminal'
                        : 'Captain en route with physical bill folder'}
                    </span>
                  </div>
                  <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-md bg-amber-100 text-amber-800">
                    Live
                  </span>
                </div>
                <p className="text-[12px] text-amber-900/80 leading-relaxed">
                  {billingMode === 'STAFF_ASSISTED'
                    ? `Our floor captain is heading to Table ${tableNo} with your bill folder and Paytm / EDC machine. You can pay via UPI QR, Card, or Cash.`
                    : `Our floor captain has been notified for Table ${tableNo}. We are arriving with your bill folder to collect ${formatCurrency(grandTotal)} in cash.`}
                </p>
              </div>

              {/* Action Controls */}
              <div className="w-full pt-1 space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={handlePingStaff}
                    disabled={staffPinged}
                    className="py-2.5 px-3 rounded-xl bg-zinc-100 hover:bg-zinc-200 active:scale-98 text-zinc-800 border border-zinc-200 font-bold text-[12px] flex items-center justify-center gap-1.5 transition-all cursor-pointer disabled:opacity-60"
                  >
                    <Bell size={14} className={staffPinged ? 'text-emerald-600' : 'text-zinc-500'} />
                    <span>{staffPinged ? 'Captain Reminded!' : 'Remind Captain'}</span>
                  </button>

                  {billingMode === 'STAFF_ASSISTED' || !hasValidUpiId ? (
                    <button
                      type="button"
                      onClick={handleCancelBillRequest}
                      disabled={isProcessing}
                      className="py-2.5 px-3 rounded-xl bg-zinc-100 hover:bg-zinc-200 active:scale-98 text-zinc-800 border border-zinc-200 font-bold text-[12px] flex items-center justify-center gap-1.5 transition-all cursor-pointer disabled:opacity-60"
                    >
                      <RotateCcw size={14} className="text-zinc-500" />
                      <span>Order More</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleSelectPayViaUpi}
                      disabled={isProcessing}
                      className="py-2.5 px-3 rounded-xl bg-zinc-100 hover:bg-zinc-200 active:scale-98 text-zinc-800 border border-zinc-200 font-bold text-[12px] flex items-center justify-center gap-1.5 transition-all cursor-pointer disabled:opacity-60"
                    >
                      <Smartphone size={14} className="text-zinc-500" />
                      <span>Switch to UPI</span>
                    </button>
                  )}
                </div>
              </div>

              <p className="text-[11.5px] text-zinc-400 font-medium flex items-center justify-center gap-1.5 pt-1">
                <ShieldCheck size={14} className="text-emerald-600 shrink-0" />
                <span>Keep this screen open · Your digital receipt unlocks once settled</span>
              </p>
            </div>
          )}

        </div>
      </div>
    </div>
  );
}
