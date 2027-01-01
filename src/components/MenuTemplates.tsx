"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import { 
  UtensilsCrossed,
  MessageSquarePlus,
  SlidersHorizontal,
  X, 
  Check, 
  LayoutList, 
  Grid2X2, 
  Search, 
  Flame, 
  Clock, 
  Star, 
  Camera,
  Coins,
  Sparkles,
  ChefHat,
  Percent,
  Tag,
  ShieldCheck,
  ArrowRight,
  Utensils,
  Bell,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Users,
  Gift
} from "lucide-react";

import { 
  ItemVariantsConfig, 
  extractVariantsFromDescription, 
  PortionOption, 
  AddonOption 
} from "@/utils/menuItemVariants";
import { TaxSettings, DEFAULT_TAX_SETTINGS, calculateBillTaxes } from "@/utils/tax";
import { computeSingleRoundTotal } from "@/utils/paymentHelpers";
import { isDarkColor, getAdaptiveThemeTokens } from "@/utils/colorExtractor";
import { extractBackgroundImageUrl, getOptimizedImageUrl } from "@/utils/imagekitUpload";
import {
  sanitizePromotionsConfig,
  evaluateCouponDiscount,
  formatPromoTag,
  isFreeRewardCartEntry,
  hasFreeRewardInOrders,
  extractSessionCouponCodes,
  computePaidItemsSubtotal,
} from "@/utils/promotionsEngine";

export function DishBadgePill({ 
  badge, 
  mode = 'glass' 
}: { 
  badge: string; 
  mode?: 'glass' | 'inline' 
}) {
  if (!badge) return null;
  const normalized = badge.toUpperCase().replace(/['\s_]/g, '');

  let label = badge;
  let Icon = Sparkles;
  let iconColor = 'text-amber-400';

  if (normalized.includes('CHEF')) {
    label = "Chef's Signature";
    Icon = ChefHat;
    iconColor = 'text-amber-300';
  } else if (normalized.includes('BESTSELLER')) {
    label = "Bestseller";
    Icon = Sparkles;
    iconColor = 'text-amber-300';
  } else if (normalized.includes('MUST')) {
    label = "Must Try";
    Icon = Flame;
    iconColor = 'text-orange-400';
  } else if (normalized.includes('SPECIAL')) {
    label = "House Special";
    Icon = Star;
    iconColor = 'text-amber-300';
  }

  if (mode === 'inline') {
    return (
      <span className="inline-flex items-center gap-1.5 text-[9.5px] font-semibold tracking-[0.2em] uppercase text-stone-600 dark:text-stone-300">
        <Icon size={10} className={iconColor} />
        <span>{label}</span>
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-zinc-950/75 backdrop-blur-md text-white/95 border border-white/15 text-[9px] font-semibold tracking-[0.14em] uppercase shadow-md pointer-events-none">
      <Icon size={10} className={iconColor} />
      <span>{label}</span>
    </span>
  );
}

export const triggerHaptic = (pattern: number | number[] = 30) => {
  if (typeof navigator !== 'undefined' && navigator.vibrate) {
    navigator.vibrate(pattern);
  }
};

export const NEO_PALETTES: any = {
  '#CC3333': { name: 'Kuch Bhi', bg: '#FDFBF7', card: '#ffffff', accent: '#CC3333', alt: '#F2C94C', text: '#0B0C10', border: '#0B0C10' },
  '#FF007F': { name: 'Gumroad', bg: '#E0FF31', card: '#ffffff', accent: '#FF007F', alt: '#00F0FF', text: '#000000', border: '#000000' },
  '#0033FF': { name: 'Retro Tech', bg: '#E5E5F7', card: '#ffffff', accent: '#0033FF', alt: '#FF6600', text: '#111111', border: '#111111' },
  '#84A98C': { name: 'Matcha', bg: '#F2E9E4', card: '#ffffff', accent: '#84A98C', alt: '#E07A5F', text: '#22223B', border: '#22223B' },
  '#219EBC': { name: 'Loud Pink', bg: '#FFB3C6', card: '#ffffff', accent: '#219EBC', alt: '#FFB703', text: '#023047', border: '#023047' }
};

export const CAFE_PALETTES: any = {
  '#4A3B32': { name: 'Espresso', bg: '#FDFBF7', card: '#F5F2EB', accent: '#8B5A2B', text: '#3E2F25', border: '#E8DED1', line: '#D4C4B7' },
  '#2C3625': { name: 'Matcha Luxe', bg: '#F8FAF6', card: '#EDF2E8', accent: '#708861', text: '#2C3625', border: '#DCE6D5', line: '#C9D3C0' },
  '#1F2937': { name: 'Monochrome', bg: '#F8F9FA', card: '#FFFFFF', accent: '#4B5563', text: '#1F2937', border: '#E5E7EB', line: '#D1D5DB' },
  '#5C2C35': { name: 'Velvet', bg: '#FCF9FC', card: '#FDF7F8', accent: '#8E4A59', text: '#5C2C35', border: '#EBDDE0', line: '#DAB8C1' },
  '#0F172A': { name: 'Midnight', bg: '#0F172A', card: '#1E293B', accent: '#94A3B8', text: '#F8FAFC', border: '#334155', line: '#475569' }
};

export const QSR_PALETTES: any = {
  '#E53935': { name: 'Tandoori Red', bg: '#FFF8F6', card: '#FFFFFF', accent: '#E53935', alt: '#FFC107', text: '#111111', border: '#FEE2E2', badge: '#D97706' },
  '#D97706': { name: 'Turmeric Gold', bg: '#FFFDF5', card: '#FFFFFF', accent: '#D97706', alt: '#EF4444', text: '#1C1917', border: '#FEF3C7', badge: '#DC2626' },
  '#16A34A': { name: 'Chutney Green', bg: '#F0FDF4', card: '#FFFFFF', accent: '#16A34A', alt: '#EAB308', text: '#052E16', border: '#DCFCE7', badge: '#16A34A' },
  '#F97316': { name: 'Biryani Saffron', bg: '#18181B', card: '#27272A', accent: '#F97316', alt: '#F59E0B', text: '#FAFAFA', border: '#3F3F46', badge: '#F97316' },
  '#FF5200': { name: 'Fast Casual', bg: '#FAFAFA', card: '#FFFFFF', accent: '#FF5200', alt: '#22C55E', text: '#09090B', border: '#F4F4F5', badge: '#FF5200' }
};



export const findPalette = (palettes: any, colorKey: string, fallbackKey: string) => {
  if (!palettes) return null;
  if (colorKey && palettes[colorKey]) return palettes[colorKey];
  if (colorKey) {
    const match = Object.keys(palettes).find(k => k.toLowerCase() === colorKey.toLowerCase());
    if (match) return palettes[match];
  }
  return palettes[fallbackKey];
};

export function VegSymbol({ isVeg, className = "" }: { isVeg?: boolean; className?: string }) {
  if (isVeg === undefined) return null;
  return isVeg ? (
    <span 
      title="Vegetarian" 
      aria-label="Vegetarian"
      className={`inline-flex items-center justify-center w-[15px] h-[15px] border-[1.5px] border-emerald-600 dark:border-emerald-500 bg-emerald-50/80 dark:bg-emerald-950/40 p-[1.5px] shrink-0 rounded-[3.5px] shadow-[0_1px_2px_rgba(0,0,0,0.04)] ${className}`}
    >
      <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 dark:bg-emerald-400 shadow-2xs" />
    </span>
  ) : (
    <span 
      title="Non-Vegetarian" 
      aria-label="Non-Vegetarian"
      className={`inline-flex items-center justify-center w-[15px] h-[15px] border-[1.5px] border-rose-600 dark:border-rose-500 bg-rose-50/80 dark:bg-rose-950/40 p-[1.5px] shrink-0 rounded-[3.5px] shadow-[0_1px_2px_rgba(0,0,0,0.04)] ${className}`}
    >
      <span className="w-0 h-0 border-x-[3px] border-x-transparent border-b-[5.5px] border-b-rose-600 dark:border-b-rose-400" />
    </span>
  );
}

/**
 * Tactile swipe-to-confirm bar for sending an order round to the kitchen.
 * Prevents accidental taps while snapping back automatically if validation blocks submission.
 */
function SlideToSendBar({
  total,
  hasActiveSession,
  isSubmitting,
  partnerSubmittingBy,
  primaryColor,
  cardStyle,
  activePalette,
  radBtnClass,
  onSlideComplete,
}: {
  total: number;
  hasActiveSession?: boolean;
  isSubmitting: boolean;
  partnerSubmittingBy?: string | null;
  primaryColor?: string;
  cardStyle?: string;
  activePalette?: any;
  radBtnClass?: string;
  onSlideComplete: () => Promise<void> | void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLButtonElement>(null);
  const [dragX, setDragX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [isCompleting, setIsCompleting] = useState(false);
  const dragStateRef = useRef({
    active: false,
    pointerId: -1,
    startX: 0,
    maxTravel: 0,
    moved: false,
  });
  const nudgeTimerRef = useRef<number | null>(null);

  const disabled = Boolean(isSubmitting || partnerSubmittingBy || isCompleting);
  const isBrutalist = cardStyle === 'brutalist';
  const accentColor = isBrutalist
    ? activePalette?.accent || '#E46254'
    : primaryColor || '#18181b';

  useEffect(() => {
    if (!isSubmitting && !partnerSubmittingBy && !isCompleting && !dragStateRef.current.active) {
      setDragX(0);
    }
  }, [isSubmitting, partnerSubmittingBy, isCompleting]);

  useEffect(() => {
    return () => {
      if (nudgeTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(nudgeTimerRef.current);
      }
    };
  }, []);

  const triggerNudge = () => {
    if (disabled || dragStateRef.current.active) return;
    if (nudgeTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(nudgeTimerRef.current);
    }
    setDragX(18);
    if (typeof window !== 'undefined') {
      nudgeTimerRef.current = window.setTimeout(() => {
        if (!dragStateRef.current.active) setDragX(0);
        nudgeTimerRef.current = null;
      }, 200);
    }
  };

  const executeSlideConfirm = async () => {
    triggerHaptic([25, 30, 45]);
    setIsCompleting(true);
    try {
      await onSlideComplete();
    } finally {
      setIsCompleting(false);
      setDragX(0);
    }
  };

  const maxTravelEstimate = dragStateRef.current.maxTravel || 200;
  const progress = Math.min(1, Math.max(0, dragX / maxTravelEstimate));
  const pillRadiusClass = isBrutalist ? 'rounded-full border-[3px]' : radBtnClass === 'rounded-none' ? 'rounded-none' : 'rounded-full';

  if (isSubmitting || partnerSubmittingBy) {
    return (
      <div
        className={`w-full h-14 px-5 font-bold flex items-center justify-center gap-2 select-none opacity-85 ${pillRadiusClass}`}
        style={
          isBrutalist
            ? {
                backgroundColor: activePalette?.accent,
                color: activePalette?.text,
                borderColor: activePalette?.border,
                boxShadow: `4px 4px 0 0 ${activePalette?.border}`,
              }
            : { backgroundColor: accentColor, color: '#fff' }
        }
      >
        <Loader2 size={18} className="animate-spin shrink-0" />
        <span className="truncate text-sm">
          {partnerSubmittingBy ? `${partnerSubmittingBy} is sending order...` : 'Sending to Kitchen...'}
        </span>
      </div>
    );
  }

  return (
    <div
      ref={trackRef}
      role="slider"
      tabIndex={0}
      aria-label={hasActiveSession ? 'Slide to send round to kitchen' : 'Slide to send order to kitchen'}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(progress * 100)}
      onClick={() => triggerNudge()}
      onKeyDown={(e) => {
        if (disabled) return;
        if (e.key === 'Enter' || e.key === 'ArrowRight') {
          e.preventDefault();
          void executeSlideConfirm();
        }
      }}
      className={`relative w-full h-14 p-1.5 overflow-hidden select-none flex items-center ${pillRadiusClass} shadow-md`}
      style={
        isBrutalist
          ? {
              backgroundColor: activePalette?.accent,
              color: activePalette?.text,
              borderColor: activePalette?.border,
              boxShadow: `4px 4px 0 0 ${activePalette?.border}`,
            }
          : { backgroundColor: accentColor, color: '#fff' }
      }
    >
      {/* Active swipe fill wash */}
      <div
        className="absolute inset-y-0 left-0 bg-white/15 pointer-events-none"
        style={{
          width: dragX > 0 ? `${dragX + 44}px` : '0px',
          transition: isDragging ? 'none' : 'width 200ms ease-out',
        }}
      />

      {/* Instruction label & total (keeps clear of resting thumb) */}
      <div
        className="relative z-10 w-full flex items-center justify-between gap-2 pl-[58px] pr-2.5 pointer-events-none"
        style={{ opacity: Math.max(0.15, 1 - progress * 1.35) }}
      >
        <span className="font-bold text-[13.5px] sm:text-sm tracking-tight truncate">
          Slide to Send to Kitchen
        </span>
        <span className="font-mono text-xs sm:text-sm font-extrabold px-2.5 py-1 rounded-full bg-black/15 shrink-0">
          ₹{total.toFixed(2)}
        </span>
      </div>

      {/* Draggable kitchen-fire handle */}
      <button
        ref={thumbRef}
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        disabled={disabled}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => {
          if (disabled) return;
          e.preventDefault();
          e.stopPropagation();
          if (nudgeTimerRef.current !== null && typeof window !== 'undefined') {
            window.clearTimeout(nudgeTimerRef.current);
            nudgeTimerRef.current = null;
          }
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // Pointer capture may fail in synthetic test environments
          }
          const trackWidth = trackRef.current?.getBoundingClientRect().width || 280;
          const thumbWidth = thumbRef.current?.getBoundingClientRect().width || 50;
          const maxTravel = Math.max(1, trackWidth - thumbWidth - 12);
          dragStateRef.current = {
            active: true,
            pointerId: e.pointerId,
            startX: e.clientX,
            maxTravel,
            moved: false,
          };
          setIsDragging(true);
        }}
        onPointerMove={(e) => {
          if (!dragStateRef.current.active || e.pointerId !== dragStateRef.current.pointerId) return;
          const delta = e.clientX - dragStateRef.current.startX;
          if (Math.abs(delta) > 4) dragStateRef.current.moved = true;
          const nextX = Math.max(0, Math.min(dragStateRef.current.maxTravel, delta));
          setDragX(nextX);
        }}
        onPointerUp={(e) => {
          if (!dragStateRef.current.active || e.pointerId !== dragStateRef.current.pointerId) return;
          try {
            e.currentTarget.releasePointerCapture(e.pointerId);
          } catch {
            // Safe cleanup when capture was not active
          }
          const { maxTravel, moved, startX } = dragStateRef.current;
          const finalX = Math.max(0, Math.min(maxTravel, e.clientX - startX));
          dragStateRef.current.active = false;
          setIsDragging(false);

          if (maxTravel > 0 && finalX / maxTravel >= 0.78) {
            setDragX(maxTravel);
            void executeSlideConfirm();
          } else if (!moved) {
            triggerNudge();
          } else {
            setDragX(0);
          }
        }}
        onPointerCancel={(e) => {
          if (!dragStateRef.current.active || e.pointerId !== dragStateRef.current.pointerId) return;
          dragStateRef.current.active = false;
          setIsDragging(false);
          setDragX(0);
        }}
        className={`absolute left-1.5 top-1.5 z-20 w-[50px] h-11 flex items-center justify-center gap-0.5 shadow-md cursor-grab active:cursor-grabbing ${
          isBrutalist ? 'rounded-full border-2 border-black bg-white' : radBtnClass === 'rounded-none' ? 'rounded-none bg-white' : 'rounded-full bg-white'
        }`}
        style={{
          color: isBrutalist ? activePalette?.border || '#000' : accentColor,
          transform: `translateX(${dragX}px)`,
          touchAction: 'none',
          transition: isDragging ? 'none' : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
      >
        <Flame size={15} className="shrink-0" />
        <ArrowRight size={13} strokeWidth={2.5} className="shrink-0" />
      </button>
    </div>
  );
}

export interface MenuItem {
  id: string;
  name: string;
  desc: string;
  description?: string;
  basePrice: number;
  img?: string;
  category: string;
  badge?: string;
  dietary?: string[];
  isVeg?: boolean;
  variantsConfig?: ItemVariantsConfig;
  portionName?: string;
  notes?: string;
}

export const MOCK_ITEMS: MenuItem[] = [
  { 
    id: '1', 
    category: 'BURGERS', 
    name: 'Classic Burger', 
    desc: 'Crispy veggie patty, cheddar, lettuce, tomato, house sauce.', 
    basePrice: 249.00, 
    img: 'https://images.unsplash.com/photo-1568901346375-23c9450c58cd?w=600&q=80',
    badge: 'POPULAR',
    isVeg: true
  },
  { 
    id: '2', 
    category: 'BURGERS', 
    name: 'Double Smash', 
    desc: 'Two smashed beef patties, double cheese, caramelized onions.', 
    basePrice: 349.00, 
    img: 'https://images.unsplash.com/photo-1594212848116-b8db20577184?w=600&q=80',
    badge: 'CHEF\'S SIGNATURE',
    dietary: ['GF'],
    isVeg: false
  },
  { 
    id: '3', 
    category: 'SNACKS', 
    name: 'Loaded Fries', 
    desc: 'Crispy fries topped with melted cheese, jalapeno, and herbs.', 
    basePrice: 199.00, 
    img: 'https://images.unsplash.com/photo-1541592106381-b31e9677c0e5?w=600&q=80',
    badge: 'BESTSELLER',
    isVeg: true
  },
  { 
    id: '4', 
    category: 'DRINKS', 
    name: 'Artisanal Craft Soda', 
    desc: 'Refreshing chilled botanical beverage infused with fresh lime.', 
    basePrice: 149.00,
    img: 'https://images.unsplash.com/photo-1622483767028-3f66f32aef97?w=600&q=80',
    isVeg: true
  },
  {
    id: '5',
    category: 'MAINS',
    name: 'Truffle Mushroom Risotto',
    desc: 'Arborio rice in rich broth with shaved black truffles & parmesan.',
    basePrice: 499.00,
    img: 'https://images.unsplash.com/photo-1633964913295-ceb43826e7c9?w=600&q=80',
    badge: 'MUST TRY',
    isVeg: true
  }
];


export function MenuTemplate({ 
  items, 
  categories = ['ALL', 'BURGERS', 'SNACKS', 'DRINKS'], 
  primaryColor, 
  font, 
  restaurantName, 
  logoUrl, 
  tableNo, 
  onSelectItem, 
  bgColor = '#f9fafb', 
  bgPattern = 'none', 
  bgImage = null, 
  cardStyle = 'solid', 
  radius = 'rounded', 
  layoutMode = 'list', 
  marqueeText = '', 
  cart = [], 
  onUpdateQuantity,
  promotionsConfig,
  happyHourInfo,
  customerCoins,
  onCallWaiter,
  isWaiterCalled,
  activeGuestsCount,
  showDishImages = true,
  onOpenCart
}: any) {
  const [activeCategory, setActiveCategory] = useState('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [dietFilter, setDietFilter] = useState('ALL');
  const [showFilterModal, setShowFilterModal] = useState(false);

  const [showHospitalityMenu, setShowHospitalityMenu] = useState(false);

  const hasBadgedItems = useMemo(() => items.some((i: any) => i.badge), [items]);
  const spotlightItems = useMemo(
    () => (items || []).filter((i: any) => Boolean(i.badge) && !String(i.category || '').toLowerCase().includes('service')).slice(0, 6),
    [items]
  );
  const displayCategories = useMemo(() => {
    if (hasBadgedItems && !categories.includes('HIGHLIGHTS')) {
      const remaining = categories.filter((c: string) => c !== 'ALL');
      return ['ALL', 'HIGHLIGHTS', ...remaining];
    }
    return categories;
  }, [categories, hasBadgedItems]);

  const filteredItems = items
    .filter((item: MenuItem) => {
      if (activeCategory === 'ALL') return true;
      if (activeCategory === 'HIGHLIGHTS') return !!item.badge;
      return item.category === activeCategory;
    })
    .filter((item: MenuItem) => item.name.toLowerCase().includes(searchTerm.toLowerCase()) || (item.desc && item.desc.toLowerCase().includes(searchTerm.toLowerCase())))
    .filter((item: MenuItem) => {
      if (dietFilter === 'VEG') return item.isVeg === true;
      if (dietFilter === 'NON-VEG') return item.isVeg === false;
      return true;
    })
    .sort((a: MenuItem, b: MenuItem) => {
      if (a.badge && !b.badge) return -1;
      if (!a.badge && b.badge) return 1;
      return 0;
    });

  const cartSubtotal = cart.reduce((acc: number, curr: any) => acc + curr.price, 0);

  const { coinRewardText, currentTierCoins, nextMilestone } = useMemo(() => {
    if (!promotionsConfig?.loyaltyEnabled || !promotionsConfig?.milestones || promotionsConfig.milestones.length === 0) {
      return { coinRewardText: '', currentTierCoins: 0, nextMilestone: null };
    }

    const loyaltyBrandName = `${(restaurantName || '').trim() || 'House'} Coins`;
    const milestones = [...promotionsConfig.milestones].sort((a: any, b: any) => a.minSpend - b.minSpend);
    const earned = milestones.filter((m: any) => cartSubtotal >= m.minSpend).sort((a: any, b: any) => b.coinsEarned - a.coinsEarned)[0]?.coinsEarned || 0;
    const next = milestones.find((m: any) => m.minSpend > cartSubtotal);

    let text = '';
    if (cartSubtotal === 0) {
      const summary = milestones.map((m: any) => `₹${m.minSpend} → ${m.coinsEarned}c`).join(' · ');
      text = `${loyaltyBrandName}: ${summary} (1 Coin = ₹1)`;
    } else if (earned === 0 && next) {
      text = `Add ₹${(next.minSpend - cartSubtotal).toFixed(0)} more to earn ${next.coinsEarned} ${loyaltyBrandName}!`;
    } else if (earned > 0 && next) {
      text = `${earned} Coins unlocked! Add ₹${(next.minSpend - cartSubtotal).toFixed(0)} to unlock ${next.coinsEarned} Coins`;
    } else if (earned > 0 && !next) {
      text = `Top tier unlocked! You earn ${earned} ${loyaltyBrandName} on this order`;
    }

    return { coinRewardText: text, currentTierCoins: earned, nextMilestone: next };
  }, [cartSubtotal, promotionsConfig, restaurantName]);

  const resolveDishVariantsConfig = (targetItem: any) => {
    if (targetItem?.variantsConfig) return targetItem.variantsConfig;
    const rawDesc = targetItem?.desc || targetItem?.description || '';
    return rawDesc
      ? extractVariantsFromDescription(rawDesc, Number(targetItem?.basePrice || 0)).config
      : null;
  };

  const hasDishCustomizationOptions = (targetItem: any) => {
    const cfg = resolveDishVariantsConfig(targetItem);
    if (!cfg) return false;
    const hasPortions = Boolean(cfg.hasPortions && Array.isArray(cfg.portions) && cfg.portions.length > 0);
    const hasAddons = Boolean(cfg.hasAddons && Array.isArray(cfg.addons) && cfg.addons.length > 0);
    return hasPortions || hasAddons;
  };

  const handleQuickAddAction = (targetItem: any) => {
    if (hasDishCustomizationOptions(targetItem) || !onUpdateQuantity) {
      onSelectItem?.(targetItem);
      return;
    }
    onUpdateQuantity(targetItem, 1);
  };

  const serviceCategories = ['Amenities', 'Services'];
  const serviceItems = filteredItems.filter((i: any) => serviceCategories.includes(i.category));
  const foodItems = filteredItems.filter((i: any) => !serviceCategories.includes(i.category));

  const getServiceIcon = (name: string) => {
    return <Sparkles size={20} className="text-zinc-600 mb-1" />;
  };


  const getItemQuantity = (itemId: string) => {
    if (!cart || !Array.isArray(cart)) return 0;
    return cart.filter((c: any) => (c.item?.id ? c.item.id === itemId : c.item === itemId)).length;
  };

  // Background Theme Logic
  const resolvedBgImage = extractBackgroundImageUrl(bgImage, 1200);
  const rootStyle: any = { fontFamily: font, backgroundColor: bgColor, minHeight: '100%', display: 'flex', flexDirection: 'column' };
  if (resolvedBgImage) {
    rootStyle.backgroundImage = `url(${resolvedBgImage})`;
    rootStyle.backgroundSize = 'cover';
    rootStyle.backgroundPosition = 'center';
    rootStyle.backgroundAttachment = 'fixed';
  }

  // Corner Radius Logic
  const radClass = cardStyle === 'brutalist' ? 'rounded-none' : radius === 'sharp' ? 'rounded-none' : radius === 'pill' ? 'rounded-full' : 'rounded-2xl';
  const radSmClass = cardStyle === 'brutalist' ? 'rounded-none' : radius === 'sharp' ? 'rounded-none' : radius === 'pill' ? 'rounded-full' : 'rounded-lg';
  const radBtnClass = cardStyle === 'brutalist' ? 'rounded-none' : radius === 'sharp' ? 'rounded-none' : radius === 'pill' ? 'rounded-full' : 'rounded-xl';

  const isDarkBg = isDarkColor(bgColor);
  const adaptiveTokens = getAdaptiveThemeTokens(bgColor);
  const textColor = isDarkBg ? 'text-zinc-50' : 'text-zinc-900';
  const subTextColor = isDarkBg ? 'text-zinc-400' : 'text-zinc-500';
  const cleanTableDisplay = (tableNo || '').toString().toLowerCase().startsWith('table')
    ? tableNo
    : `Table ${tableNo || '1'}`;

  // Normalized Card Style & Photo Display
  const rawCardStyle = cardStyle || 'solid';
  const effectiveCardStyle = rawCardStyle.split(':')[0];
  const shouldShowImages = showDishImages !== undefined 
    ? showDishImages 
    : !rawCardStyle.includes('no-image');

  // Card Theme Logic
  const getCardClasses = () => {
    let base = '';
    if (effectiveCardStyle === 'glass') {
      base = isDarkBg 
        ? 'bg-zinc-900/60 backdrop-blur-xl border border-white/10 shadow-xl text-zinc-100 '
        : 'bg-white/60 backdrop-blur-md border border-white/70 shadow-md text-zinc-900 ';
    } else if (effectiveCardStyle === 'minimal') {
      base = isDarkBg
        ? 'bg-transparent border-b border-zinc-800 shadow-none rounded-none pb-4 text-zinc-100 '
        : 'bg-transparent border-b border-zinc-200 shadow-none rounded-none pb-4 text-zinc-900 ';
    } else if (effectiveCardStyle === 'brutalist') {
      base = 'bg-white border-4 border-black shadow-[6px_6px_0_0_rgba(0,0,0,1)] text-black ';
    } else {
      // Solid / Default: Clean crisp hospitality card without gradient seams
      base = isDarkBg 
        ? 'bg-zinc-900 border border-white/10 shadow-[0_6px_20px_rgba(0,0,0,0.35)] text-zinc-100 ' 
        : 'bg-white border border-black/[0.06] shadow-[0_2px_10px_-3px_rgba(0,0,0,0.05)] hover:shadow-[0_8px_22px_-6px_rgba(0,0,0,0.09)] text-zinc-900 ';
    }
    
    if (effectiveCardStyle !== 'minimal' && effectiveCardStyle !== 'brutalist') {
      base += (radius === 'sharp' ? 'rounded-none' : radius === 'pill' ? 'rounded-[2rem]' : 'rounded-2xl');
    }
    return base;
  };

  const getImgClasses = () => {
    if (effectiveCardStyle === 'minimal') return radClass;
    return 'rounded-none'; // takes parent's overflow-hidden
  };

  const activePalette = effectiveCardStyle === 'brutalist' 
    ? findPalette(NEO_PALETTES, primaryColor, '#CC3333')
    : effectiveCardStyle === 'cafe'
    ? findPalette(CAFE_PALETTES, primaryColor, '#4A3B32')
    : effectiveCardStyle === 'qsr'
    ? findPalette(QSR_PALETTES, primaryColor, '#E53935')
    : null;

  if (effectiveCardStyle === 'brutalist' && bgPattern !== 'brutalist-grid' && !resolvedBgImage) {
    rootStyle.backgroundColor = activePalette.bg;
  } else if (effectiveCardStyle === 'cafe' && !resolvedBgImage) {
    rootStyle.backgroundColor = activePalette.bg;
  } else if (effectiveCardStyle === 'qsr' && !resolvedBgImage) {
    rootStyle.backgroundColor = activePalette.bg;
  }

  return (
    <div className={`flex-1 w-full p-5 pb-12 transition-colors duration-300 relative ${textColor}`} style={rootStyle}>

      {/* Paper Texture Overlay */}
      {cardStyle === 'cafe' && !resolvedBgImage && (
        <div 
          className="absolute inset-0 pointer-events-none z-0 opacity-[0.4] mix-blend-multiply"
          style={{ backgroundImage: `url("data:image/svg+xml,%3Csvg viewBox='0 0 200 200' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='noiseFilter'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.8' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23noiseFilter)'/%3E%3C/svg%3E")` }}
        ></div>
      )}

      {/* Subtle Ambient Brand Aura at Top */}
      {!resolvedBgImage && (
        <div
          className="pointer-events-none absolute top-0 left-0 right-0 h-56 z-0 opacity-60"
          style={{
            background: `radial-gradient(ellipse 85% 65% at 50% 0%, ${(primaryColor || '#E46254')}18 0%, transparent 100%)`,
          }}
        />
      )}

      {/* ── LEVEL 2: BOUTIQUE HOSPITALITY HERO HEADER ── */}
      <div className="pt-2 pb-3.5 relative z-40 space-y-3">
        <div className="flex items-center justify-between gap-3 sm:gap-4">
          {/* Left Section: Emblem + Brand & Table Seat */}
          <div className="flex items-center gap-3.5 min-w-0 flex-1">
            {logoUrl ? (
              <div className="relative shrink-0">
                <div className={`w-14 h-14 sm:w-16 sm:h-16 rounded-2xl overflow-hidden shadow-sm ring-1 flex items-center justify-center ${
                  isDarkBg ? 'bg-zinc-900 ring-white/15' : 'bg-white ring-black/[0.08]'
                }`}>
                  <img 
                    src={getOptimizedImageUrl(logoUrl, 240)} 
                    alt={restaurantName || 'Logo'} 
                    className="w-full h-full object-cover" 
                  />
                </div>
              </div>
            ) : (
              <div className={`w-14 h-14 sm:w-16 sm:h-16 rounded-2xl shrink-0 shadow-sm ring-1 flex items-center justify-center font-black text-xl uppercase ${
                isDarkBg ? 'bg-zinc-900 text-white ring-white/15' : 'bg-zinc-950 text-white ring-black/10'
              }`}>
                {(restaurantName || 'M').charAt(0)}
              </div>
            )}

            <div className="min-w-0 flex-1">
              <h1 className={`font-black text-[20px] sm:text-[23px] tracking-[-0.03em] leading-tight truncate ${
                isDarkBg ? 'text-zinc-50' : 'text-zinc-950'
              }`}>
                {restaurantName || 'Menu'}
              </h1>
              <div className="flex flex-wrap items-center gap-1.5 mt-1">
                <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10.5px] font-bold tracking-wide border ${
                  isDarkBg
                    ? 'bg-zinc-900/80 border-white/10 text-zinc-300'
                    : 'bg-white/90 border-black/[0.07] text-zinc-700 shadow-2xs'
                }`}>
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  <span>{cleanTableDisplay}</span>
                </span>
                {customerCoins && Number(customerCoins.balance || 0) > 0 && (
                  <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10.5px] font-bold border ${
                    isDarkBg
                      ? 'bg-amber-500/15 border-amber-400/25 text-amber-300'
                      : 'bg-amber-50 border-amber-200/80 text-amber-800'
                  }`}>
                    <Coins size={11} className="text-amber-500" />
                    <span>{customerCoins.balance}</span>
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Right Section: Quick Captain Concierge + Tray Button */}
          <div className="flex items-center gap-2 shrink-0 relative">
            {onCallWaiter && (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic();
                  setShowHospitalityMenu((p) => !p);
                }}
                className={`h-11 px-3 rounded-2xl border flex items-center gap-1.5 text-[11.5px] font-bold transition-all active:scale-95 cursor-pointer ${
                  isWaiterCalled
                    ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                    : isDarkBg
                    ? 'bg-zinc-900/85 border-white/10 text-zinc-200 hover:bg-zinc-800'
                    : 'bg-white/90 border-black/[0.08] text-zinc-700 hover:text-zinc-950 shadow-2xs'
                }`}
                title="Table Assistance"
              >
                <Bell size={14} className={isWaiterCalled ? 'animate-bounce' : ''} />
                <span className="hidden xs:inline">{isWaiterCalled ? 'Notified' : 'Assist'}</span>
              </button>
            )}

            {onOpenCart && (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic();
                  onOpenCart();
                }}
                className={`relative shrink-0 w-11 h-11 rounded-2xl flex items-center justify-center transition-all duration-200 active:scale-95 cursor-pointer shadow-2xs ${
                  cart && cart.length > 0
                    ? isDarkBg
                      ? 'bg-zinc-900 text-white border border-white/15 shadow-sm'
                      : 'bg-white text-zinc-900 border border-black/10 shadow-sm'
                    : isDarkBg
                    ? 'bg-zinc-900/80 text-zinc-300 border border-white/10 hover:text-white'
                    : 'bg-white/90 text-zinc-600 border border-black/[0.08] hover:text-zinc-950'
                }`}
                title="Your Order"
              >
                <UtensilsCrossed size={18} strokeWidth={2.1} />
                {cart && cart.length > 0 && (
                  <span 
                    className="absolute -top-1.5 -right-1.5 min-w-[20px] h-5 px-1 rounded-full text-white font-black text-[10.5px] flex items-center justify-center shadow-sm animate-in zoom-in-75 duration-150 tabular-nums"
                    style={{ backgroundColor: primaryColor || '#E46254' }}
                  >
                    {cart.length}
                  </span>
                )}
              </button>
            )}

            {/* 1-Tap Hospitality Popover (Captain / Water / Cutlery) */}
            {showHospitalityMenu && onCallWaiter && (
              <>
                <div
                  className="fixed inset-0 z-40"
                  aria-hidden="true"
                  onClick={() => setShowHospitalityMenu(false)}
                />
                <div
                  role="menu"
                  aria-label="Table Concierge"
                  className={`absolute right-0 top-full mt-2 w-52 rounded-2xl p-2 shadow-xl border z-50 animate-in fade-in zoom-in-95 duration-150 ${
                    isDarkBg
                      ? 'bg-zinc-900 border-white/10 text-zinc-100'
                      : 'bg-white border-zinc-200/80 text-zinc-900'
                  }`}
                >
                  <p className={`px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider ${isDarkBg ? 'text-zinc-400' : 'text-zinc-400'}`}>
                    Table Concierge
                  </p>
                  {[
                    { label: 'Call Captain', reason: 'Captain Requested' },
                    { label: 'Drinking Water', reason: 'Drinking Water' },
                    { label: 'Extra Cutlery & Napkins', reason: 'Cutlery & Napkins' },
                    { label: 'Clean Table', reason: 'Table Cleanup' },
                  ].map((opt) => (
                    <button
                      key={opt.reason}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        triggerHaptic();
                        onCallWaiter(opt.reason);
                        setShowHospitalityMenu(false);
                      }}
                      className={`w-full text-left px-2.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer flex items-center justify-between ${
                        isDarkBg ? 'hover:bg-zinc-800' : 'hover:bg-zinc-100'
                      }`}
                    >
                      <span>{opt.label}</span>
                      <ArrowRight size={12} className="opacity-40" />
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* ── CHEF'S SPOTLIGHT STRIP (Shown only on ALL view when badged dishes exist) ── */}
      {activeCategory === 'ALL' && !searchTerm.trim() && spotlightItems.length > 0 && (
        <div className="relative z-10 pb-3.5 space-y-2">
          <div className="flex items-center justify-between">
            <span className={`text-[11px] font-bold uppercase tracking-[0.16em] flex items-center gap-1.5 ${
              isDarkBg ? 'text-zinc-400' : 'text-zinc-500'
            }`}>
              <Sparkles size={12} style={{ color: primaryColor || '#E46254' }} />
              <span>House Signatures</span>
            </span>
          </div>
          <div className="flex items-stretch gap-3 overflow-x-auto no-scrollbar pb-1 -mx-1 px-1">
            {spotlightItems.map((item: MenuItem) => {
              const qty = getItemQuantity(item.id);
              const hasPhoto = Boolean(shouldShowImages && item.img);
              return (
                <div
                  key={`spot-${item.id}`}
                  onClick={() => { triggerHaptic(); onSelectItem(item); }}
                  className={`shrink-0 w-[230px] rounded-2xl overflow-hidden border transition-all active:scale-[0.98] cursor-pointer flex flex-col justify-between ${getCardClasses()}`}
                >
                  {hasPhoto && (
                    <div className="relative h-28 w-full overflow-hidden bg-zinc-900/10">
                      <img
                        src={item.img}
                        alt={item.name}
                        className="w-full h-full object-cover"
                        loading="lazy"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/45 via-transparent to-transparent" />
                      {item.badge && (
                        <div className="absolute top-2 left-2">
                          <DishBadgePill badge={item.badge} mode="glass" />
                        </div>
                      )}
                    </div>
                  )}
                  <div className="p-3.5 flex flex-col justify-between flex-1 gap-2.5">
                    <div>
                      <div className="flex items-center justify-between gap-1.5 mb-1">
                        <VegSymbol isVeg={item.isVeg} />
                        {!hasPhoto && item.badge && <DishBadgePill badge={item.badge} mode="inline" />}
                      </div>
                      <h3 className={`font-black text-[13.5px] leading-snug line-clamp-1 ${isDarkBg ? 'text-zinc-100' : 'text-zinc-950'}`}>
                        {item.name}
                      </h3>
                      {item.desc && (
                        <p className={`text-[11px] line-clamp-1 mt-0.5 ${isDarkBg ? 'text-zinc-400' : 'text-zinc-500'}`}>
                          {item.desc}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span className={`font-mono font-black text-sm ${isDarkBg ? 'text-zinc-50' : 'text-zinc-950'}`}>
                        ₹{item.basePrice.toFixed(0)}
                      </span>
                      {qty === 0 ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            triggerHaptic();
                            handleQuickAddAction(item);
                          }}
                          className="px-3 py-1 rounded-full text-[11px] font-bold text-white cursor-pointer active:scale-95"
                          style={{ backgroundColor: primaryColor || '#E46254' }}
                        >
                          + Add
                        </button>
                      ) : (
                        <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700">
                          {qty} in tray
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ── LEVEL 3: FROSTED DISCOVERY & COURSE NAVIGATION ── */}
      <div
        className={`sticky top-0 z-30 -mx-5 px-5 py-2.5 border-b backdrop-blur-xl transition-colors duration-200 ${
          isDarkBg ? 'border-white/10' : 'border-black/[0.06]'
        }`}
        style={{
          backgroundColor: isDarkBg ? 'rgba(9, 9, 11, 0.82)' : `${(rootStyle.backgroundColor || bgColor || '#ffffff')}E6`,
        }}
      >
        {/* Row 1: Unified Sleek Search Capsule + Dedicated Filter Button */}
        <div className="flex items-center gap-2 mb-2">
          <div className={`group relative flex-1 flex items-center h-10 rounded-full border transition-all duration-200 ${
            isDarkBg 
              ? 'bg-zinc-900/80 border-white/10 focus-within:border-white/30 text-zinc-100' 
              : 'bg-white/90 border-black/[0.08] focus-within:border-black/25 text-zinc-900'
          }`}>
            <Search 
              size={15} 
              className={`absolute left-3.5 transition-colors duration-200 pointer-events-none ${
                isDarkBg ? 'text-zinc-500 group-focus-within:text-zinc-200' : 'text-zinc-400 group-focus-within:text-zinc-800'
              }`} 
            />
            <input 
              type="text" 
              placeholder="Search dishes, drinks, desserts..." 
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              className={`w-full h-full pl-9 pr-8 bg-transparent outline-none text-xs sm:text-[13px] font-medium tracking-tight ${
                isDarkBg ? 'placeholder:text-zinc-500' : 'placeholder:text-zinc-400'
              }`}
            />
            {searchTerm && (
              <button 
                type="button" 
                onClick={() => setSearchTerm('')} 
                className={`absolute right-2.5 w-5 h-5 rounded-full hover:scale-105 flex items-center justify-center transition-all cursor-pointer ${
                  isDarkBg ? 'bg-zinc-700 text-zinc-200' : 'bg-zinc-200 text-zinc-700'
                }`}
                aria-label="Clear search"
              >
                <X size={10} strokeWidth={3} />
              </button>
            )}
          </div>

          {/* Dedicated Glass Filter Trigger Button */}
          <button
            type="button"
            onClick={() => { triggerHaptic(); setShowFilterModal(true); }}
            aria-label="Open dietary and menu filters"
            className={`relative flex items-center justify-center w-10 h-10 rounded-full border transition-all duration-200 active:scale-95 cursor-pointer shrink-0 ${
              dietFilter !== 'ALL'
                ? 'bg-zinc-900 text-white border-zinc-900 shadow-sm'
                : isDarkBg
                ? 'bg-zinc-900/70 border-white/10 text-zinc-300 hover:text-white hover:bg-zinc-800/80'
                : 'bg-zinc-100/80 border-black/5 text-zinc-600 hover:text-zinc-950 hover:bg-zinc-200/80 shadow-xs'
            }`}
          >
            <SlidersHorizontal size={15} strokeWidth={2.2} />
            {dietFilter !== 'ALL' && (
              <span 
                className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-white dark:border-zinc-950 shadow-xs"
                style={{ backgroundColor: dietFilter === 'VEG' ? '#16A34A' : '#E11D48' }}
              />
            )}
          </button>
        </div>

        {/* Row 2: Clean, Minimalist Text Category Navigation Tabs (Zero Clutter, No Numbers) */}
        <div className="relative -mx-1 px-1">
          <div 
            className="flex items-center overflow-x-auto gap-2 py-1 no-scrollbar [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]"
            style={{
              maskImage: 'linear-gradient(to right, black calc(100% - 24px), transparent 100%)',
              WebkitMaskImage: 'linear-gradient(to right, black calc(100% - 24px), transparent 100%)'
            }}
          >
            {displayCategories.map((cat: string, i: number) => {
              const isActive = activeCategory === cat;
              const isHighlights = cat === 'HIGHLIGHTS';

              return (
                <button 
                  key={i} 
                  onClick={() => { triggerHaptic(); setActiveCategory(cat); }} 
                  className={`group relative px-3.5 py-1.5 rounded-full font-bold text-xs tracking-tight whitespace-nowrap transition-all duration-200 flex items-center gap-1.5 cursor-pointer select-none ${
                    isActive 
                      ? 'text-white shadow-xs scale-[1.02]'
                      : isDarkBg 
                      ? 'bg-zinc-900/50 hover:bg-zinc-800/80 text-zinc-400 hover:text-zinc-100 border border-white/5' 
                      : 'bg-zinc-100/70 hover:bg-zinc-200/70 text-zinc-600 hover:text-zinc-900 border border-black/5'
                  }`}
                  style={isActive ? { 
                    backgroundColor: primaryColor || '#E46254',
                    boxShadow: `0 3px 12px -2px ${primaryColor || '#E46254'}45`
                  } : {}}
                >
                  {isHighlights && (
                    <Sparkles size={12} className={isActive ? 'text-white' : 'text-amber-500'} />
                  )}
                  <span>{isHighlights ? "Chef's Picks" : cat}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* ── LUXURY FILTER BOTTOM SHEET / MODAL ── */}
      {showFilterModal && (
        <div 
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-200"
          onClick={() => setShowFilterModal(false)}
        >
          <div 
            onClick={e => e.stopPropagation()}
            className={`w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl p-6 shadow-2xl transition-all duration-300 border ${
              isDarkBg 
                ? 'bg-zinc-900 border-zinc-800 text-zinc-100' 
                : 'bg-white border-zinc-100 text-zinc-900'
            }`}
          >
            {/* Modal Header */}
            <div className={`flex items-center justify-between pb-4 border-b ${isDarkBg ? 'border-zinc-800' : 'border-zinc-100'}`}>
              <div className="flex items-center gap-2.5">
                <div className={`w-8 h-8 rounded-full flex items-center justify-center ${isDarkBg ? 'bg-zinc-800 text-zinc-300' : 'bg-zinc-100 text-zinc-700'}`}>
                  <SlidersHorizontal size={15} />
                </div>
                <div>
                  <h3 className="text-base font-bold tracking-tight">Filter Menu</h3>
                  <p className={`text-[11px] ${isDarkBg ? 'text-zinc-400' : 'text-zinc-500'}`}>Refine by dietary preferences</p>
                </div>
              </div>
              <button 
                type="button" 
                onClick={() => setShowFilterModal(false)}
                className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                  isDarkBg ? 'bg-zinc-800 text-zinc-400 hover:text-zinc-100' : 'bg-zinc-100 text-zinc-500 hover:text-zinc-900'
                }`}
              >
                <X size={15} />
              </button>
            </div>

            {/* Dietary Preference Selector */}
            <div className="py-5 space-y-2">
              <label className={`text-[11px] font-bold uppercase tracking-wider ${isDarkBg ? 'text-zinc-400' : 'text-zinc-500'}`}>
                Dietary Preference
              </label>

              {/* ALL */}
              <button
                type="button"
                onClick={() => { triggerHaptic(); setDietFilter('ALL'); }}
                className={`w-full flex items-center justify-between p-3.5 rounded-2xl border transition-all cursor-pointer ${
                  dietFilter === 'ALL'
                    ? isDarkBg
                      ? 'border-white bg-zinc-800 shadow-xs'
                      : 'border-zinc-900 bg-zinc-50 shadow-xs'
                    : isDarkBg
                    ? 'border-zinc-800 hover:border-zinc-700'
                    : 'border-zinc-200/80 hover:border-zinc-300'
                }`}
              >
                <div className="flex items-center gap-3">
                  <div className={`w-4 h-4 rounded-full border-2 flex items-center justify-center ${isDarkBg ? 'border-zinc-500' : 'border-zinc-400'}`}>
                    {dietFilter === 'ALL' && <div className={`w-2 h-2 rounded-full ${isDarkBg ? 'bg-white' : 'bg-zinc-900'}`} />}
                  </div>
                  <div className="text-left">
                    <span className="text-sm font-bold block">All Dishes</span>
                    <span className={`text-[11px] ${isDarkBg ? 'text-zinc-400' : 'text-zinc-500'}`}>Show complete dining menu</span>
                  </div>
                </div>
                <span className="text-xs font-semibold text-zinc-400 font-mono">
                  {items.length}
                </span>
              </button>

              {/* VEG */}
              <button
                type="button"
                onClick={() => { triggerHaptic(); setDietFilter('VEG'); }}
                className={`w-full flex items-center justify-between p-3.5 rounded-2xl border transition-all cursor-pointer ${
                  dietFilter === 'VEG'
                    ? isDarkBg
                      ? 'border-emerald-500 bg-emerald-500/10 shadow-xs'
                      : 'border-emerald-600 bg-emerald-500/5 shadow-xs'
                    : isDarkBg
                    ? 'border-zinc-800 hover:border-zinc-700'
                    : 'border-zinc-200/80 hover:border-zinc-300'
                }`}
              >
                <div className="flex items-center gap-3">
                  <span className="inline-flex items-center justify-center w-4 h-4 border border-emerald-600 p-[1px] rounded-xs shrink-0">
                    <span className="w-2 h-2 rounded-full bg-emerald-600" />
                  </span>
                  <div className="text-left">
                    <span className={`text-sm font-bold block ${isDarkBg ? 'text-emerald-400' : 'text-emerald-700'}`}>Pure Veg Only</span>
                    <span className={`text-[11px] ${isDarkBg ? 'text-zinc-400' : 'text-zinc-500'}`}>Vegetarian culinary selections</span>
                  </div>
                </div>
                <span className="text-xs font-semibold text-emerald-600 font-mono">
                  {items.filter((i: any) => i.isVeg).length}
                </span>
              </button>

              {/* NON-VEG */}
              <button
                type="button"
                onClick={() => { triggerHaptic(); setDietFilter('NON-VEG'); }}
                className={`w-full flex items-center justify-between p-3.5 rounded-2xl border transition-all cursor-pointer ${
                  dietFilter === 'NON-VEG'
                    ? isDarkBg
                      ? 'border-rose-500 bg-rose-500/10 shadow-xs'
                      : 'border-rose-600 bg-rose-500/5 shadow-xs'
                    : isDarkBg
                    ? 'border-zinc-800 hover:border-zinc-700'
                    : 'border-zinc-200/80 hover:border-zinc-300'
                }`}
              >
                <div className="flex items-center gap-3">
                  <span className="inline-flex items-center justify-center w-4 h-4 border border-rose-600 p-[1px] rounded-xs shrink-0">
                    <span className="w-0 h-0 border-x-[3px] border-x-transparent border-b-[5px] border-b-rose-600" />
                  </span>
                  <div className="text-left">
                    <span className={`text-sm font-bold block ${isDarkBg ? 'text-rose-400' : 'text-rose-700'}`}>Non-Veg Only</span>
                    <span className={`text-[11px] ${isDarkBg ? 'text-zinc-400' : 'text-zinc-500'}`}>Meat, poultry & seafood dishes</span>
                  </div>
                </div>
                <span className="text-xs font-semibold text-rose-600 font-mono">
                  {items.filter((i: any) => !i.isVeg).length}
                </span>
              </button>
            </div>

            {/* Modal Action Buttons */}
            <div className={`pt-3 border-t flex items-center gap-3 ${isDarkBg ? 'border-zinc-800' : 'border-zinc-100'}`}>
              <button
                type="button"
                onClick={() => { triggerHaptic(); setDietFilter('ALL'); setShowFilterModal(false); }}
                className={`flex-1 py-3 px-4 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                  isDarkBg
                    ? 'border-zinc-700 text-zinc-300 hover:bg-zinc-800'
                    : 'border-zinc-200 text-zinc-600 hover:bg-zinc-100'
                }`}
              >
                Reset Filters
              </button>
              <button
                type="button"
                onClick={() => { triggerHaptic(); setShowFilterModal(false); }}
                className="flex-1 py-3 px-4 rounded-xl text-xs font-bold text-white shadow-md hover:opacity-90 transition-opacity cursor-pointer text-center"
                style={{ backgroundColor: primaryColor || '#E46254' }}
              >
                Apply Filters
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── HOTEL AMENITIES & SERVICES DOCK (Optional) ── */}
      {serviceItems.length > 0 && (
        <div className="mt-3 mb-2">
          <h3 className={`text-xs font-bold mb-2 uppercase tracking-wider ${isDarkBg ? 'text-zinc-400' : 'text-gray-500'}`}>Guest Services</h3>
          <div className="flex gap-2 overflow-x-auto hide-scrollbar pb-1">
            {serviceItems.map((item: any) => (
              <button
                key={item.id}
                onClick={() => {
                  const existing = cart.find((c: any) => c.id === item.id);
                  if (existing) {
                    onSelectItem(cart.map((c: any) => c.id === item.id ? { ...c, quantity: (c.quantity || 1) + 1, price: item.price * ((c.quantity || 1) + 1) } : c));
                  } else {
                    onSelectItem([...cart, { ...item, quantity: 1 }]);
                  }
                  triggerHaptic();
                }}
                className={`shrink-0 flex flex-col items-center justify-center w-[74px] h-[74px] transition-transform active:scale-95 ${
                  isDarkBg ? 'bg-zinc-900 border border-zinc-800 rounded-xl text-zinc-200' : 'bg-white border border-gray-100 rounded-xl shadow-xs text-gray-700'
                }`}
              >
                <span className="text-xl mb-1">{getServiceIcon(item.name)}</span>
                <span className="text-[9.5px] font-bold text-center leading-tight px-1">{item.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ── MENU ITEMS (Grouped with Section Headers in ALL view, clean single list when filtered) ── */}
      {(() => {
        const renderQtyControl = (targetItem: MenuItem, qty: number, compact = false) =>
          qty === 0 ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                triggerHaptic();
                handleQuickAddAction(targetItem);
              }}
              className={`${compact ? 'px-3 py-1.5 text-[11px]' : 'px-3.5 py-1.5 text-xs'} rounded-full font-bold text-white transition-all duration-150 hover:brightness-110 active:scale-90 shadow-xs flex items-center gap-1 cursor-pointer shrink-0`}
              style={{ backgroundColor: primaryColor || '#E46254' }}
            >
              <span>Add</span>
              <span className="text-xs font-black leading-none">+</span>
            </button>
          ) : (
            <div className={`flex items-center gap-1 p-0.5 rounded-full border shrink-0 ${isDarkBg ? 'bg-zinc-900 border-white/10' : 'bg-white border-black/10 shadow-2xs'}`}>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  triggerHaptic();
                  if (onUpdateQuantity) onUpdateQuantity(targetItem, -1);
                }}
                className={`${compact ? 'w-6 h-6' : 'w-7 h-7'} rounded-full flex items-center justify-center text-xs font-black active:scale-90 transition-all cursor-pointer ${
                  isDarkBg ? 'text-zinc-200 bg-zinc-800 hover:bg-zinc-700' : 'text-zinc-800 bg-zinc-100 hover:bg-zinc-200'
                }`}
              >
                -
              </button>
              <span className="w-4 text-center font-black text-xs select-none tabular-nums">
                {qty}
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  triggerHaptic();
                  handleQuickAddAction(targetItem);
                }}
                className={`${compact ? 'w-6 h-6' : 'w-7 h-7'} rounded-full flex items-center justify-center text-xs font-black text-white active:scale-90 transition-all cursor-pointer`}
                style={{ backgroundColor: primaryColor || '#E46254' }}
              >
                +
              </button>
            </div>
          );

        const renderDishCard = (item: MenuItem, showCategoryLabel: boolean, forceListStyle = false) => {
          const qty = getItemQuantity(item.id);
          const isGrid = !forceListStyle && layoutMode === 'grid';
          const effectivePrice = item.basePrice;
          const itemHasPhoto = Boolean(shouldShowImages && item.img && item.img.trim().length > 0);
          const isCustomizable = hasDishCustomizationOptions(item);
          const subMetaText = showCategoryLabel
            ? item.category
            : (item.desc || '').trim();

          // Editorial Text-First Layout (used when no photo exists — zero grey placeholder boxes!)
          if (!itemHasPhoto) {
            if (isGrid) {
              return (
                <div
                  key={item.id}
                  onClick={() => { triggerHaptic(); onSelectItem(item); }}
                  className={`group cursor-pointer w-full flex flex-col justify-between p-4 rounded-2xl transition-all duration-200 active:scale-[0.98] ${getCardClasses()}`}
                >
                  <div>
                    <div className="flex items-center justify-between mb-2 gap-1.5">
                      <VegSymbol isVeg={item.isVeg} />
                      {item.badge ? (
                        <DishBadgePill badge={item.badge} mode="inline" />
                      ) : showCategoryLabel && item.category ? (
                        <span className="text-[9px] font-bold tracking-wider uppercase truncate text-zinc-400">
                          {item.category}
                        </span>
                      ) : null}
                    </div>

                    <h3 className={`font-bold text-[13.5px] sm:text-sm tracking-tight leading-snug break-words ${isDarkBg ? 'text-zinc-100' : 'text-zinc-900'}`}>
                      {item.name}
                    </h3>
                    {!showCategoryLabel && item.desc && (
                      <p className={`text-[11px] leading-relaxed line-clamp-2 mt-1 ${isDarkBg ? 'text-zinc-400' : 'text-zinc-500'}`}>
                        {item.desc}
                      </p>
                    )}
                  </div>

                  <div className={`mt-3.5 pt-2.5 border-t flex items-center justify-between gap-1.5 ${isDarkBg ? 'border-white/10' : 'border-black/[0.06]'}`}>
                    <div className="flex flex-col">
                      <span className={`font-bold text-[14.5px] tracking-tight font-mono tabular-nums ${isDarkBg ? 'text-zinc-50' : 'text-zinc-950'}`}>
                        ₹{effectivePrice.toFixed(0)}
                      </span>
                      {isCustomizable && (
                        <span className={`text-[9.5px] font-medium ${isDarkBg ? 'text-zinc-400' : 'text-zinc-400'}`}>
                          Customizable
                        </span>
                      )}
                    </div>
                    {renderQtyControl(item, qty, true)}
                  </div>
                </div>
              );
            }

            return (
              <div
                key={item.id}
                onClick={() => { triggerHaptic(); onSelectItem(item); }}
                className={`group cursor-pointer w-full flex items-center justify-between p-4 rounded-2xl transition-all duration-200 active:scale-[0.99] ${getCardClasses()}`}
              >
                <div className="flex items-start gap-3 flex-1 min-w-0 pr-3">
                  <div className="mt-1 shrink-0">
                    <VegSymbol isVeg={item.isVeg} />
                  </div>
                  <div className="flex-1 min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className={`font-bold text-[14.5px] sm:text-[15.5px] tracking-tight break-words ${isDarkBg ? 'text-zinc-100' : 'text-zinc-950'}`}>
                        {item.name}
                      </h3>
                      {item.badge && <DishBadgePill badge={item.badge} mode="inline" />}
                    </div>
                    {subMetaText && (
                      <p className={`text-[12px] leading-relaxed line-clamp-2 ${isDarkBg ? 'text-zinc-400' : 'text-zinc-500'} ${showCategoryLabel ? 'font-bold uppercase tracking-wider text-[10px]' : 'font-normal'}`}>
                        {subMetaText}
                      </p>
                    )}
                    {isCustomizable && (
                      <span className={`inline-block text-[10px] font-medium pt-0.5 ${isDarkBg ? 'text-zinc-400' : 'text-zinc-400'}`}>
                        Portions &amp; add-ons available
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <span className={`font-bold text-[15px] tracking-tight font-mono tabular-nums ${isDarkBg ? 'text-zinc-50' : 'text-zinc-950'}`}>
                    ₹{effectivePrice.toFixed(0)}
                  </span>
                  {renderQtyControl(item, qty, false)}
                </div>
              </div>
            );
          }

          // Photo-Rich Layout (only when item actually has a verified image!)
          if (isGrid) {
            return (
              <div
                key={item.id}
                onClick={() => { triggerHaptic(); onSelectItem(item); }}
                className={`group cursor-pointer w-full flex flex-col rounded-2xl overflow-hidden transition-all duration-200 active:scale-[0.98] ${getCardClasses()}`}
              >
                <div className={`relative w-full h-32 sm:h-36 overflow-hidden ${isDarkBg ? 'bg-zinc-800' : 'bg-stone-100'}`}>
                  {item.badge && (
                    <div className="absolute top-2 left-2 z-10">
                      <DishBadgePill badge={item.badge} mode="glass" />
                    </div>
                  )}
                  <img
                    src={item.img}
                    alt={item.name}
                    loading="lazy"
                    className="w-full h-full object-cover object-center transition-transform duration-500 ease-out group-hover:scale-105 pointer-events-none"
                  />
                  <div className="absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-black/25 to-transparent pointer-events-none" />
                </div>

                <div className="p-3 sm:p-3.5 flex flex-col justify-between flex-1">
                  <div>
                    <div className="flex items-center gap-1.5 mb-1">
                      <VegSymbol isVeg={item.isVeg} />
                      {showCategoryLabel && (
                        <span className="text-[9px] font-bold tracking-wider uppercase truncate text-zinc-400">
                          {item.category}
                        </span>
                      )}
                    </div>
                    <h3 className={`font-bold text-[13px] tracking-tight leading-snug break-words ${isDarkBg ? 'text-zinc-100' : 'text-zinc-900'}`}>
                      {item.name}
                    </h3>
                  </div>

                  <div className={`flex items-center justify-between gap-1 pt-2.5 mt-2 border-t ${isDarkBg ? 'border-white/10' : 'border-black/[0.06]'}`}>
                    <span className={`font-bold text-xs sm:text-sm tracking-tight font-mono tabular-nums ${isDarkBg ? 'text-zinc-50' : 'text-zinc-950'}`}>
                      ₹{effectivePrice.toFixed(0)}
                    </span>
                    {renderQtyControl(item, qty, true)}
                  </div>
                </div>
              </div>
            );
          }

          return (
            <div
              key={item.id}
              onClick={() => { triggerHaptic(); onSelectItem(item); }}
              className={`group cursor-pointer w-full flex items-center p-3 sm:p-3.5 rounded-2xl overflow-hidden transition-all duration-200 active:scale-[0.99] ${getCardClasses()}`}
            >
              <div className={`relative w-20 h-20 sm:w-24 sm:h-24 rounded-xl overflow-hidden shrink-0 mr-3.5 ${isDarkBg ? 'bg-zinc-800' : 'bg-stone-100'}`}>
                {item.badge && (
                  <div className="absolute top-1 left-1 z-10">
                    <DishBadgePill badge={item.badge} mode="glass" />
                  </div>
                )}
                <img
                  src={item.img}
                  alt={item.name}
                  loading="lazy"
                  className="w-full h-full object-cover object-center transition-transform duration-500 ease-out group-hover:scale-105 pointer-events-none"
                />
              </div>

              <div className="flex-1 min-w-0 pr-2.5">
                <div className="flex items-center gap-1.5 mb-1">
                  <VegSymbol isVeg={item.isVeg} />
                  {showCategoryLabel && (
                    <span className="text-[9.5px] font-bold tracking-wider uppercase truncate text-zinc-400">
                      {item.category}
                    </span>
                  )}
                </div>
                <h3 className={`font-bold text-sm sm:text-base tracking-tight leading-snug break-words ${isDarkBg ? 'text-zinc-100' : 'text-zinc-900'}`}>
                  {item.name}
                </h3>
                {!showCategoryLabel && item.desc && (
                  <p className={`text-[11.5px] leading-snug line-clamp-1 mt-0.5 ${isDarkBg ? 'text-zinc-400' : 'text-zinc-500'}`}>
                    {item.desc}
                  </p>
                )}
                <span className={`font-bold text-sm sm:text-base tracking-tight font-mono tabular-nums mt-1 block ${isDarkBg ? 'text-zinc-50' : 'text-zinc-950'}`}>
                  ₹{effectivePrice.toFixed(0)}
                </span>
              </div>

              <div className="shrink-0 pl-1">
                {renderQtyControl(item, qty, false)}
              </div>
            </div>
          );
        };

        const getSectionContainer = (sectionItems: MenuItem[]) => {
          const sectionHasPhotos = shouldShowImages && sectionItems.some((i) => Boolean(i.img && i.img.trim().length > 0));
          const useGrid = layoutMode === 'grid' && sectionHasPhotos;
          return {
            containerClass: useGrid ? 'grid grid-cols-2 gap-3.5 sm:gap-4' : 'flex flex-col gap-2.5 sm:gap-3',
            forceListStyle: !useGrid,
          };
        };

        const shouldGroupByCategory = activeCategory === 'ALL' && !searchTerm.trim();

        if (shouldGroupByCategory && foodItems.length > 0) {
          const orderedCategoryNames: string[] = [];
          for (const c of categories) {
            if (c !== 'ALL' && c !== 'HIGHLIGHTS' && !serviceCategories.includes(c)) {
              orderedCategoryNames.push(c);
            }
          }
          for (const it of foodItems) {
            const catName = it.category || 'Specials';
            if (!orderedCategoryNames.includes(catName)) {
              orderedCategoryNames.push(catName);
            }
          }

          const sections = orderedCategoryNames
            .map((catName) => ({
              category: catName,
              items: foodItems.filter((it: MenuItem) => (it.category || 'Specials') === catName),
            }))
            .filter((sec) => sec.items.length > 0);

          return (
            <div className="relative z-10 pt-4 pb-6 space-y-7">
              {sections.map((section) => {
                const { containerClass, forceListStyle } = getSectionContainer(section.items);
                return (
                  <section key={section.category} className="space-y-3">
                    <div className="flex items-center gap-2.5">
                      <h2 className={`text-[15px] font-black tracking-tight ${isDarkBg ? 'text-zinc-100' : 'text-zinc-900'}`}>
                        {section.category}
                      </h2>
                      <span className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold tabular-nums ${
                        isDarkBg ? 'bg-zinc-800 text-zinc-400' : 'bg-black/[0.05] text-zinc-500'
                      }`}>
                        {section.items.length}
                      </span>
                      <div className={`flex-1 h-px ${isDarkBg ? 'bg-white/10' : 'bg-black/[0.06]'}`} />
                    </div>
                    <div className={containerClass}>
                      {section.items.map((item: MenuItem) => renderDishCard(item, false, forceListStyle))}
                    </div>
                  </section>
                );
              })}
            </div>
          );
        }

        const { containerClass, forceListStyle } = getSectionContainer(foodItems);
        return (
          <div className="relative z-10 pt-4 pb-6 space-y-3">
            {foodItems.length > 0 && activeCategory !== 'ALL' && (
              <div className="flex items-center gap-2.5">
                <h2 className={`text-[15px] font-black tracking-tight ${isDarkBg ? 'text-zinc-100' : 'text-zinc-900'}`}>
                  {activeCategory === 'HIGHLIGHTS' ? "Chef's Picks" : activeCategory}
                </h2>
                <span className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold tabular-nums ${
                  isDarkBg ? 'bg-zinc-800 text-zinc-400' : 'bg-black/[0.05] text-zinc-500'
                }`}>
                  {foodItems.length}
                </span>
                <div className={`flex-1 h-px ${isDarkBg ? 'bg-white/10' : 'bg-black/[0.06]'}`} />
              </div>
            )}
            <div className={containerClass}>
              {foodItems.map((item: MenuItem) =>
                renderDishCard(item, activeCategory === 'HIGHLIGHTS' || Boolean(searchTerm.trim()), forceListStyle)
              )}
            </div>
          </div>
        );
      })()}
      {filteredItems.length === 0 && (
        <div className={`text-center py-12 px-6 flex flex-col items-center gap-3 ${radClass} ${
          cardStyle === 'brutalist' 
            ? 'border-4 border-black bg-white text-black' 
            : isDarkBg 
            ? 'bg-zinc-900/90 border border-zinc-800 text-zinc-400' 
            : 'bg-white border border-gray-100 text-gray-400'
        }`}>
          <span className="font-medium text-sm">No items in {activeCategory}</span>
        </div>
      )}
      <div
        aria-hidden="true"
        className="w-full shrink-0 pointer-events-none"
        style={{ height: 'calc(9.5rem + env(safe-area-inset-bottom, 0px))' }}
      />
    </div>
  );
}

// ==========================================
// SHARED MODALS (Cart & Modifiers)
// ==========================================
export function ModifiersSheet({ item, primaryColor, radius = 'rounded', cardStyle = 'solid', zIndexClass = 'z-50', onClose, onAddToCart }: any) {
  if (!item) return null;

  // Resolve variants configuration safely
  const variantsConfig: ItemVariantsConfig = useMemo(() => {
    if (item.variantsConfig) return item.variantsConfig;
    const { config } = extractVariantsFromDescription(item.desc || item.description || '', item.basePrice || 0);
    return config;
  }, [item]);

  // Portions State: default to 'Full' or marked isDefault
  const defaultPortion = useMemo(() => {
    if (!variantsConfig.hasPortions || !variantsConfig.portions || variantsConfig.portions.length === 0) {
      return { name: 'Full', price: item.basePrice || 0, isDefault: true };
    }
    return (
      variantsConfig.portions.find(p => p.isDefault || p.name.toLowerCase() === 'full') ||
      variantsConfig.portions[0]
    );
  }, [variantsConfig, item.basePrice]);

  const [selectedPortion, setSelectedPortion] = useState<PortionOption>(defaultPortion);
  const [selectedAddons, setSelectedAddons] = useState<AddonOption[]>([]);

  useEffect(() => {
    setSelectedPortion(defaultPortion);
    setSelectedAddons([]);
  }, [item.id, defaultPortion]);

  const portionPrice = variantsConfig.hasPortions && selectedPortion ? selectedPortion.price : item.basePrice;
  const addonsTotal = selectedAddons.reduce((sum, a) => sum + (Number(a.price) || 0), 0);
  const finalPrice = portionPrice + addonsTotal;

  const isBrutalist = cardStyle === 'brutalist';
  const radSheetClass = isBrutalist ? 'rounded-none' : radius === 'sharp' ? 'rounded-none' : radius === 'pill' ? 'rounded-t-[2.5rem]' : 'rounded-t-3xl';
  const radBtnClass = isBrutalist ? 'rounded-none' : radius === 'sharp' ? 'rounded-none' : radius === 'pill' ? 'rounded-full' : 'rounded-2xl';
  const accentHex = primaryColor || '#E46254';

  const activePalette = isBrutalist
    ? findPalette(NEO_PALETTES, primaryColor, '#CC3333')
    : cardStyle === 'cafe'
    ? findPalette(CAFE_PALETTES, primaryColor, '#4A3B32')
    : cardStyle === 'qsr'
    ? findPalette(QSR_PALETTES, primaryColor, '#E53935')
    : { bg: '#fff', card: '#fff', accent: accentHex, text: '#000', border: '#ddd', line: '#ddd' };

  const toggleAddon = (addon: AddonOption) => {
    triggerHaptic([35]);
    const exists = selectedAddons.some((a) => (addon.id ? a.id === addon.id : a.name === addon.name));
    if (exists) {
      setSelectedAddons((prev) => prev.filter((a) => (addon.id ? a.id !== addon.id : a.name !== addon.name)));
    } else {
      setSelectedAddons((prev) => [...prev, addon]);
    }
  };

  const handleAddCustomizedItem = () => {
    triggerHaptic();
    const isCustomPortion = variantsConfig.hasPortions && selectedPortion && selectedPortion.name.toLowerCase() !== 'full';
    const formattedName = isCustomPortion ? `${item.name} (${selectedPortion.name})` : item.name;
    const finalNotes = selectedAddons.length > 0
      ? `Add-ons: ${selectedAddons.map((a) => a.name).join(', ')}`
      : '';

    const customizedItem = {
      ...item,
      name: formattedName,
      portionName: selectedPortion?.name,
      notes: finalNotes,
      basePrice: finalPrice,
    };

    onAddToCart(customizedItem, finalPrice, finalNotes);
  };

  const hasPortionsList = Boolean(variantsConfig.hasPortions && variantsConfig.portions && variantsConfig.portions.length > 0);
  const hasAddonsList = Boolean(variantsConfig.hasAddons && variantsConfig.addons && variantsConfig.addons.length > 0);

  return (
    <div className={`fixed inset-0 ${zIndexClass} flex flex-col justify-end animate-in fade-in duration-200 pointer-events-auto`}>
      {/* Soft Background Blur */}
      <div className="absolute inset-0 bg-zinc-950/50 backdrop-blur-xs" onClick={onClose} />

      <div className={`relative w-full flex flex-col max-h-[88%] overflow-hidden animate-in slide-in-from-bottom-full duration-300 text-zinc-900 shadow-2xl ${isBrutalist ? 'bg-white border-t-4 border-l-4 border-r-4 border-black' : 'bg-white'} ${radSheetClass}`}>

        {item.img ? (
          <div className="relative h-44 shrink-0 overflow-hidden bg-zinc-100">
            <img
              src={getOptimizedImageUrl(item.img, 600)}
              alt={item.name}
              className={`w-full h-full object-cover object-center ${isBrutalist ? 'border-b-4 border-black' : ''}`}
            />
            <div className="absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/30 to-transparent pointer-events-none" />
            <button
              type="button"
              onClick={onClose}
              aria-label="Close customization sheet"
              className={`absolute top-4 right-4 w-8 h-8 flex items-center justify-center transition-colors cursor-pointer ${
                isBrutalist
                  ? 'bg-white border-2 border-black text-black shadow-[2px_2px_0_0_#000]'
                  : 'bg-black/50 backdrop-blur-md text-white rounded-full hover:bg-black/70'
              }`}
            >
              <X size={16} strokeWidth={isBrutalist ? 3 : 2} />
            </button>
          </div>
        ) : (
          <div className="px-5 pt-5 pb-3.5 border-b border-zinc-100 flex items-start justify-between gap-3 shrink-0">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2">
                <VegSymbol isVeg={item.isVeg} />
                <h2 className={`font-extrabold text-lg text-zinc-950 tracking-tight leading-snug ${isBrutalist ? 'uppercase' : ''}`}>
                  {item.name}
                </h2>
              </div>
              {item.desc && (
                <p className="text-xs text-zinc-500 leading-relaxed">{item.desc}</p>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="font-mono font-bold text-sm text-zinc-900 bg-zinc-100 px-2.5 py-1 rounded-full">
                ₹{item.basePrice}
              </span>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close customization sheet"
                className="w-8 h-8 rounded-full bg-zinc-100 text-zinc-500 hover:bg-zinc-200 hover:text-zinc-800 flex items-center justify-center cursor-pointer transition-colors"
              >
                <X size={16} />
              </button>
            </div>
          </div>
        )}

        <div className="p-5 overflow-y-auto custom-scrollbar flex-1 space-y-5">
          {item.img && (
            <div className="space-y-1.5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <VegSymbol isVeg={item.isVeg} />
                  <h2 className={`text-xl font-extrabold text-zinc-950 tracking-tight leading-snug ${isBrutalist ? 'uppercase' : ''}`}>
                    {item.name}
                  </h2>
                </div>
                <span className="font-mono font-bold text-sm text-zinc-900 bg-zinc-100 px-2.5 py-1 rounded-full shrink-0">
                  ₹{item.basePrice}
                </span>
              </div>
              {item.desc && (
                <p className={`text-xs leading-relaxed ${isBrutalist ? 'text-black font-medium' : 'text-zinc-500'}`}>
                  {item.desc}
                </p>
              )}
            </div>
          )}

          {/* Portion Size Selection */}
          {hasPortionsList && variantsConfig.portions && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className={`text-[11px] font-bold uppercase tracking-wider ${isBrutalist ? 'text-black' : 'text-zinc-500'}`}>
                  Choose Portion
                </h3>
                <span
                  className="text-[10px] font-bold px-2 py-0.5 rounded-full"
                  style={isBrutalist ? { border: '1px solid #000', color: '#000' } : { backgroundColor: `${accentHex}15`, color: accentHex }}
                >
                  Required
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                {variantsConfig.portions.map((p) => {
                  const isSel = selectedPortion?.name === p.name;
                  const isFull = p.name.toLowerCase() === 'full';
                  return (
                    <button
                      key={p.name}
                      type="button"
                      onClick={() => { triggerHaptic([35]); setSelectedPortion(p); }}
                      className={`p-3.5 rounded-2xl border text-left transition-all flex items-center justify-between gap-2 cursor-pointer active:scale-[0.98] ${
                        isSel
                          ? isBrutalist
                            ? 'border-[3px] border-black bg-zinc-100 shadow-[3px_3px_0_0_#000]'
                            : 'bg-white shadow-sm font-semibold'
                          : isBrutalist
                          ? 'border-2 border-black bg-white hover:bg-zinc-50'
                          : 'border-zinc-200/90 bg-zinc-50/70 hover:bg-white hover:border-zinc-300 text-zinc-800'
                      }`}
                      style={
                        isSel && !isBrutalist
                          ? { borderColor: accentHex, backgroundColor: `${accentHex}0B`, boxShadow: `0 2px 10px -4px ${accentHex}45` }
                          : undefined
                      }
                    >
                      <div className="min-w-0">
                        <p className="font-bold text-[13px] text-zinc-900 truncate">{p.name}</p>
                        {isFull && (
                          <p className="text-[10px] text-zinc-400 font-medium">Standard</p>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className="font-mono font-bold text-[12.5px] tabular-nums"
                          style={!isBrutalist && isSel ? { color: accentHex } : undefined}
                        >
                          ₹{p.price}
                        </span>
                        <span
                          className={`w-4 h-4 rounded-full flex items-center justify-center transition-all ${
                            isSel ? 'text-white' : 'border border-zinc-300 bg-white'
                          }`}
                          style={isSel ? { backgroundColor: isBrutalist ? '#000' : accentHex } : undefined}
                        >
                          {isSel && <span className="w-1.5 h-1.5 rounded-full bg-white" />}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Add-ons & Extras Selection */}
          {hasAddonsList && variantsConfig.addons && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className={`text-[11px] font-bold uppercase tracking-wider ${isBrutalist ? 'text-black' : 'text-zinc-500'}`}>
                  Add-ons &amp; Extras
                </h3>
                {selectedAddons.length > 0 ? (
                  <span
                    className="text-[10.5px] font-bold px-2.5 py-0.5 rounded-full font-mono"
                    style={
                      isBrutalist
                        ? { backgroundColor: '#000', color: '#fff' }
                        : { backgroundColor: `${accentHex}15`, color: accentHex }
                    }
                  >
                    {selectedAddons.length} selected · +₹{addonsTotal.toFixed(0)}
                  </span>
                ) : (
                  <span className={`text-[10.5px] font-semibold px-2.5 py-0.5 rounded-full ${isBrutalist ? 'border border-black text-black' : 'bg-zinc-100 text-zinc-500'}`}>
                    Optional
                  </span>
                )}
              </div>

              <div className="space-y-2">
                {variantsConfig.addons.map((addon) => {
                  const isSel = selectedAddons.some((a) => (addon.id ? a.id === addon.id : a.name === addon.name));
                  return (
                    <button
                      key={addon.id || addon.name}
                      type="button"
                      onClick={() => toggleAddon(addon)}
                      className={`w-full px-4 py-3 rounded-2xl border text-left transition-all flex items-center justify-between gap-3 cursor-pointer active:scale-[0.99] ${
                        isSel
                          ? isBrutalist
                            ? 'border-[3px] border-black bg-zinc-100 font-bold shadow-[2px_2px_0_0_#000]'
                            : 'bg-white text-zinc-950 font-semibold shadow-2xs'
                          : isBrutalist
                          ? 'border-2 border-black bg-white hover:bg-zinc-50'
                          : 'border-zinc-200/90 bg-zinc-50/55 hover:bg-white hover:border-zinc-300 text-zinc-800'
                      }`}
                      style={
                        isSel && !isBrutalist
                          ? { borderColor: accentHex, backgroundColor: `${accentHex}0A`, boxShadow: `0 2px 10px -4px ${accentHex}38` }
                          : undefined
                      }
                    >
                      <span className="text-[13.5px] font-semibold leading-snug text-zinc-900 min-w-0 break-words">
                        {addon.name}
                      </span>

                      <div className="flex items-center gap-3 shrink-0">
                        <span
                          className="font-mono text-[13px] font-bold tabular-nums"
                          style={!isBrutalist && isSel ? { color: accentHex } : undefined}
                        >
                          +₹{addon.price}
                        </span>
                        <span
                          className={`w-5 h-5 rounded-full flex items-center justify-center transition-all ${
                            isSel ? 'text-white scale-105' : 'border-[1.5px] border-zinc-300 bg-white'
                          }`}
                          style={isSel ? { backgroundColor: isBrutalist ? '#000' : accentHex } : undefined}
                        >
                          {isSel && <Check size={11} strokeWidth={3} />}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Modal Bottom CTA */}
        <div className={`p-4 shrink-0 border-t ${isBrutalist ? 'bg-white border-black border-t-4' : 'bg-white border-zinc-100'}`}>
          <button
            type="button"
            onClick={handleAddCustomizedItem}
            className={`w-full py-3.5 px-5 font-bold flex items-center justify-between transition-all cursor-pointer ${
              isBrutalist
                ? 'rounded-full border-[3px] hover:-translate-y-[2px] font-stencil text-2xl tracking-widest'
                : `shadow-md text-[15px] hover:brightness-105 active:scale-[0.98] ${radBtnClass}`
            }`}
            style={
              isBrutalist
                ? {
                    backgroundColor: activePalette.accent,
                    color: activePalette.text,
                    borderColor: activePalette.border,
                    boxShadow: `4px 4px 0 0 ${activePalette.border}`,
                  }
                : { backgroundColor: accentHex, color: '#fff' }
            }
          >
            <span className="flex items-center gap-2 truncate">
              <span>Add to Order</span>
              {selectedAddons.length > 0 && (
                <span className="text-[11px] font-semibold bg-white/20 px-2 py-0.5 rounded-full">
                  +{selectedAddons.length} {selectedAddons.length === 1 ? 'extra' : 'extras'}
                </span>
              )}
            </span>
            <span className="font-mono font-extrabold bg-black/15 px-3 py-1 rounded-full text-sm shrink-0">
              ₹{finalPrice.toFixed(0)}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}

export function CartSheet({ 
  businessType, 
  isOpen, 
  cart, 
  primaryColor, 
  radius = 'rounded', 
  cardStyle = 'solid', 
  onClose, 
  onClearCart, 
  onPlaceOrder, 
  orderStatus = 'NEW',
  hasActiveSession = false,
  roundNumber = 1,
  savedCustomerName = '',
  savedCustomerPhone = '',
  promotionsConfig,
  menuItems = [],
  restaurantId,
  restaurantName,
  tableNo,
  onOpenBill,
  onUpdateQuantity,
  runningGrandTotal = 0,
  runningTableSubtotal = 0,
  activeTableOrders = [],
  activeRoundsCount = 0,
  taxSettings,
  partnerSubmittingBy = null,
  skipClearOnPlaceSuccess = false
}: any) {
  const [name, setName] = useState(savedCustomerName || '');
  const [phone, setPhone] = useState(savedCustomerPhone || '');
  const [note, setNote] = useState('');
  const [payMethod, setPayMethod] = useState<'ROOM_CHARGE' | 'UPI' | 'CASH'>('UPI');
  const [inputError, setInputError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const submittingLockRef = useRef<boolean>(false);
  const [showNoteInput, setShowNoteInput] = useState<boolean>(false);
  const [showPromoBox, setShowPromoBox] = useState<boolean>(false);
  const [promoCodeInput, setPromoCodeInput] = useState<string>('');
  const [appliedPromoCode, setAppliedPromoCode] = useState<string>('');
  const [promoError, setPromoError] = useState<string | null>(null);

  useEffect(() => {
    if (savedCustomerName) setName(savedCustomerName);
    if (savedCustomerPhone) setPhone(savedCustomerPhone);
  }, [savedCustomerName, savedCustomerPhone]);

  const subtotal = computePaidItemsSubtotal([], cart || []);

  const groupedCart = useMemo(() => {
    const map = new Map<string, { item: any; count: number; unitPrice: number; totalPrice: number; notes?: string; isReward?: boolean }>();
    for (const c of (cart || [])) {
      const isReward = isFreeRewardCartEntry(c);
      const unitPrice = isReward ? 0 : Math.max(0, Number(c?.price ?? c?.item?.basePrice ?? 0));
      const key = isReward
        ? `free_reward_singleton`
        : `${c.item?.id || c.item?.name || 'unknown'}_${c.item?.portionName || ''}_${c.item?.notes || c.notes || ''}`;
      const existing = map.get(key);
      if (existing) {
        existing.count += 1;
        existing.totalPrice += unitPrice;
      } else {
        map.set(key, { 
          item: c.item, 
          count: 1, 
          unitPrice, 
          totalPrice: unitPrice,
          notes: c.item?.notes || c.notes,
          isReward,
        });
      }
    }
    return Array.from(map.values());
  }, [cart]);

  if (!isOpen) return null;

  const handleClose = () => {
    onClose();
    setTimeout(() => {
      if (!savedCustomerName) setName('');
      if (!savedCustomerPhone) setPhone('');
      setNote('');
      setInputError(null);
      setPromoError(null);
    }, 300);
  };

  const promoCfg = sanitizePromotionsConfig(promotionsConfig);

  // Cart Value Booster: Evaluated strictly across paid table spend!
  const priorPaidSpend =
    Array.isArray(activeTableOrders) && activeTableOrders.length > 0
      ? computePaidItemsSubtotal(activeTableOrders)
      : Math.max(0, Number(runningTableSubtotal || 0));
  const totalTableSpend = priorPaidSpend + subtotal;
  const boosterMinSpend = promoCfg.cartBoosterMinSpend || 1000;
  const boosterEligible = promoCfg.cartBoosterEnabled && totalTableSpend >= boosterMinSpend;
  const isFreeItemBooster = promoCfg.cartBoosterType === 'FREE_ITEM' && Boolean(promoCfg.cartBoosterFreeItemName);
  const boosterDiscount = boosterEligible && !isFreeItemBooster ? (promoCfg.cartBoosterDiscount || 100) : 0;

  const freeRewardCartId = `free_reward_${promoCfg.cartBoosterFreeItemId || 'item'}`;
  const isFreeRewardInCart = (cart || []).some((c: any) => isFreeRewardCartEntry(c));
  const hasClaimedFreeRewardInSession = hasFreeRewardInOrders(activeTableOrders || []);
  const hasAlreadyClaimedBoosterTagInSession = (activeTableOrders || []).some(
    (o: any) => String(o?.status || '').toUpperCase() !== 'CANCELLED' && /\[BOOSTER:/i.test(String(o?.note || ''))
  );

  // Enforce 1 promo coupon per dining session
  const existingSessionPromos = extractSessionCouponCodes(activeTableOrders || []);
  const hasExistingSessionPromo = existingSessionPromos.length > 0;
  const matchedPromoObj =
    !hasExistingSessionPromo && promoCfg.couponsEnabled && appliedPromoCode
      ? promoCfg.coupons.find((c) => c.code.toUpperCase() === appliedPromoCode.toUpperCase())
      : undefined;
  const promoEval = matchedPromoObj
    ? evaluateCouponDiscount(matchedPromoObj, totalTableSpend)
    : { valid: false, discountAmount: 0 };
  const activePromoDiscount = promoEval.valid ? Math.min(subtotal, promoEval.discountAmount) : 0;

  const handleApplyPromoCode = () => {
    if (hasExistingSessionPromo) {
      setPromoError(`Code "${existingSessionPromos[0].code}" is already active on this table.`);
      return;
    }
    const clean = promoCodeInput.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (!clean) {
      setPromoError('Enter a promo code.');
      return;
    }
    const found = promoCfg.coupons.find((c) => c.code.toUpperCase() === clean);
    if (!found) {
      setPromoError(`Code "${clean}" not found.`);
      return;
    }
    const res = evaluateCouponDiscount(found, totalTableSpend);
    if (!res.valid) {
      setPromoError(res.reason || 'Code not eligible for this order.');
      return;
    }
    setAppliedPromoCode(found.code);
    setPromoError(null);
    triggerHaptic();
  };

  // Calculate bill taxes dynamically using unified payable engine (handles mixed per-item GST slabs)
  const effectiveTaxSettings: TaxSettings = taxSettings || {
    ...DEFAULT_TAX_SETTINGS,
    gstType: 'REGULAR',
    cgstRate: 2.5,
    sgstRate: 2.5,
    pricingType: 'EXCLUSIVE',
  };

  const total = computeSingleRoundTotal(cart || [], effectiveTaxSettings, {
    discountAmount: activePromoDiscount,
    menuItems,
    isDineIn: true,
  });

  const radSheetClass = cardStyle === 'brutalist' ? 'rounded-none' : radius === 'sharp' ? 'rounded-none' : radius === 'pill' ? 'rounded-t-[3rem]' : 'rounded-t-3xl';
  const radBtnClass = cardStyle === 'brutalist' ? 'rounded-none' : radius === 'sharp' ? 'rounded-none' : radius === 'pill' ? 'rounded-full' : 'rounded-2xl';

  const activePalette = cardStyle === 'brutalist' 
    ? { bg: '#fff', card: '#fff', accent: '#000', text: '#000', border: '#000', line: '#000' }
    : { bg: '#fff', card: '#fff', accent: primaryColor, text: '#000', border: '#ddd', line: '#ddd' };

  const handleDirectFireToKitchen = async () => {
    if (submittingLockRef.current || isSubmitting || partnerSubmittingBy) return;

    const finalCustomerPhone = (phone || savedCustomerPhone || '').trim();
    const finalCustomerName = (name || savedCustomerName || '').trim();

    if (!hasActiveSession && (!savedCustomerName || !savedCustomerPhone)) {
      if (!finalCustomerName) {
        setInputError('Please enter your name to fire the order.');
        return;
      }
      const digits = finalCustomerPhone.replace(/\D/g, '');
      if (digits.length !== 10) {
        setInputError('Please enter a valid 10-digit mobile number.');
        return;
      }
    }

    if (isFreeRewardInCart && (hasClaimedFreeRewardInSession || !boosterEligible || !isFreeItemBooster)) {
      setInputError(
        hasClaimedFreeRewardInSession
          ? 'Free reward has already been claimed on this table. Please remove it from your tray to continue.'
          : `Spend ₹${Math.max(0, boosterMinSpend - totalTableSpend).toFixed(0)} more (or remove the free reward) to place this order.`
      );
      return;
    }

    setInputError(null);
    triggerHaptic();
    submittingLockRef.current = true;
    setIsSubmitting(true);

    try {
      if (onPlaceOrder) {
        const orderSuccess = await onPlaceOrder({ 
          name: finalCustomerName, 
          phone: finalCustomerPhone, 
          note, 
          payMethod: businessType === 'HOTEL' ? payMethod : 'PAY_AT_END',
          coinsRedeemed: 0,
          coinsEarned: 0,
          boosterDiscount,
          boosterTag:
            boosterEligible && !isFreeItemBooster && !hasAlreadyClaimedBoosterTagInSession
              ? `[BOOSTER:FLAT:-₹${promoCfg.cartBoosterDiscount || 100}]`
              : '',
          promoDiscount: activePromoDiscount,
          promoTag:
            activePromoDiscount > 0 && appliedPromoCode
              ? formatPromoTag(appliedPromoCode, activePromoDiscount)
              : '',
        });

        if (orderSuccess) {
          setAppliedPromoCode('');
          setPromoCodeInput('');
          setShowPromoBox(false);
          if (!skipClearOnPlaceSuccess) {
            onClearCart();
          }
          handleClose();
        }
      }
    } finally {
      submittingLockRef.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end animate-in fade-in duration-200 pointer-events-auto">
      <div className="absolute inset-0 bg-gray-900/40 backdrop-blur-sm" onClick={handleClose} />
      <div className={`relative w-full flex flex-col max-h-[92%] overflow-hidden animate-in slide-in-from-bottom-full duration-300 text-gray-900 shadow-2xl ${cardStyle === 'brutalist' ? 'bg-white border-t-4 border-l-4 border-r-4 border-black' : 'bg-white'} ${radSheetClass}`}>
        
        {/* HEADER */}
        <div className={`p-4 px-5 flex justify-between items-center ${cardStyle === 'brutalist' ? 'border-b-4 border-black' : 'border-b border-gray-100'}`}>
          <div className="flex items-center gap-2.5">
            <h2 className={`font-extrabold text-lg ${cardStyle === 'brutalist' ? 'uppercase tracking-tighter' : 'tracking-tight text-zinc-900'}`}>
              Your Order
            </h2>
            <span className="text-xs font-bold text-zinc-600 bg-zinc-100 px-2.5 py-0.5 rounded-full tabular-nums">
              {cart.length} {cart.length === 1 ? 'item' : 'items'}
            </span>
          </div>
          <button 
            onClick={handleClose} 
            className={`w-8 h-8 flex items-center justify-center transition-colors cursor-pointer ${cardStyle === 'brutalist' ? 'bg-white border-2 border-black text-black' : 'rounded-full bg-gray-100 text-gray-500 hover:bg-gray-200'}`}
          >
            <X size={16} />
          </button>
        </div>

        {/* SCROLLABLE BODY */}
        <div className={`p-5 overflow-y-auto custom-scrollbar flex-1 space-y-4 ${cardStyle === 'brutalist' ? 'font-mono' : ''}`}>
          
          {cart.length === 0 ? (
            <div className="py-12 flex flex-col items-center justify-center text-center">
              <div className="w-12 h-12 rounded-full bg-gray-100 text-gray-400 flex items-center justify-center mb-3">
                <Utensils size={20} />
              </div>
              <p className="text-sm font-bold text-gray-800">Your order tray is empty</p>
              <p className="text-xs text-gray-400 mt-1">Tap dishes on the menu to add items</p>
            </div>
          ) : (
            <>
              {/* DISHES LIST */}
              <div className="space-y-2">
                {groupedCart.map((g, idx) => (
                  <div 
                    key={g.item?.id ? `${g.item.id}_${idx}` : idx} 
                    className={`flex items-center justify-between p-3.5 rounded-2xl border transition-all ${
                      cardStyle === 'brutalist' 
                        ? 'bg-white border-2 border-black rounded-none shadow-[2px_2px_0_0_#000]' 
                        : 'bg-zinc-50/70 border-zinc-200/60 shadow-xs'
                    }`}
                  >
                    <div className="flex-1 pr-3 min-w-0">
                      <h4 className={`text-[13.5px] font-bold tracking-tight leading-snug break-words ${cardStyle === 'brutalist' ? 'uppercase font-black' : 'text-zinc-900'}`}>
                        {g.item?.name}
                      </h4>
                      {g.notes && (
                        <p className="text-[11px] text-zinc-600 bg-zinc-100/90 border border-zinc-200/70 px-2 py-0.5 rounded-md font-medium leading-snug mt-1 w-fit max-w-full">
                          {g.notes}
                        </p>
                      )}
                    </div>
                    
                    <div className="flex items-center gap-3 shrink-0">
                      {onUpdateQuantity && (
                        g.isReward ? (
                          <div className="flex items-center gap-1.5">
                            <span className="px-2 py-0.5 rounded-lg bg-amber-100 text-amber-900 font-black text-[11px]">
                              1× Free
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                triggerHaptic();
                                onUpdateQuantity({ ...g.item, isFreeReward: true }, -1);
                              }}
                              className="w-6 h-6 flex items-center justify-center text-xs font-black rounded-lg bg-zinc-100 hover:bg-rose-100 text-zinc-700 hover:text-rose-700 cursor-pointer transition-colors"
                              title="Remove free reward"
                            >
                              <X size={12} />
                            </button>
                          </div>
                        ) : (
                          <div className={`flex items-center gap-1 p-0.5 border ${
                            cardStyle === 'brutalist' 
                              ? 'border-black bg-white rounded-none' 
                              : 'rounded-xl border-zinc-200 bg-white shadow-xs'
                          }`}>
                            <button
                              type="button"
                              onClick={() => {
                                triggerHaptic();
                                onUpdateQuantity({ ...g.item, basePrice: g.unitPrice }, -1);
                              }}
                              className={`w-6 h-6 flex items-center justify-center text-xs font-black transition-all cursor-pointer active:scale-90 ${
                                cardStyle === 'brutalist'
                                  ? 'bg-yellow-400 text-black border border-black'
                                  : 'rounded-lg bg-zinc-100 hover:bg-zinc-200 text-zinc-800'
                              }`}
                            >
                              -
                            </button>
                            <span className="w-5 text-center font-black text-xs text-zinc-900 tabular-nums select-none">
                              {g.count}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                triggerHaptic();
                                onUpdateQuantity({ ...g.item, basePrice: g.unitPrice }, 1);
                              }}
                              className={`w-6 h-6 flex items-center justify-center text-xs font-black transition-all cursor-pointer active:scale-90 ${
                                cardStyle === 'brutalist'
                                  ? 'bg-yellow-400 text-black border border-black'
                                  : 'rounded-lg text-white shadow-xs'
                              }`}
                              style={cardStyle !== 'brutalist' ? { backgroundColor: primaryColor || '#E46254' } : {}}
                            >
                              +
                            </button>
                          </div>
                        )
                      )}
                      <span className={`text-[14px] font-black tabular-nums font-mono min-w-[50px] text-right ${cardStyle === 'brutalist' ? 'text-black' : 'text-zinc-900'}`}>
                        ₹{g.totalPrice.toFixed(0)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              {/* DINE FIRST, PAY LATER BADGE */}
              <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200/70 flex items-center gap-3 text-zinc-900">
                <div className="w-8 h-8 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                  <Sparkles size={16} />
                </div>
                <div className="min-w-0">
                  <p className="font-bold text-[12px] text-amber-950">Dine in first, pay later</p>
                  <p className="text-[11px] text-zinc-600 font-medium leading-snug">
                    Dishes fire straight to the kitchen. Settle your table bill when you finish dining.
                  </p>
                </div>
              </div>

              {/* CART PRIVILEGE (FLAT OFF OR FREE DISH UNLOCK) */}
              {promoCfg.cartBoosterEnabled && (
                <div
                  className={`p-3.5 transition-all ${
                    cardStyle === 'brutalist' ? 'rounded-none border-2 border-black' : 'rounded-2xl border'
                  } ${
                    boosterEligible
                      ? 'bg-emerald-50/85 border-emerald-200/90 text-zinc-900 shadow-2xs'
                      : 'bg-white border-zinc-200/90 text-zinc-900 shadow-[0_2px_10px_-4px_rgba(0,0,0,0.05)]'
                  }`}
                >
                  {boosterEligible ? (
                    <div className="flex items-center justify-between gap-2.5 text-xs">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-2xs">
                          {isFreeItemBooster ? <Gift size={14} /> : <Check size={14} strokeWidth={2.5} />}
                        </div>
                        <div className="min-w-0">
                          <span className="block font-bold text-[13px] text-emerald-950 tracking-tight truncate">
                            {isFreeItemBooster
                              ? `Free ${promoCfg.cartBoosterFreeItemName} unlocked`
                              : 'Table privilege applied'}
                          </span>
                          <span className="text-[11px] text-emerald-800/85 font-medium block truncate">
                            {isFreeItemBooster
                              ? `Complimentary treat worth ₹${promoCfg.cartBoosterFreeItemValue || 0}`
                              : `Flat ₹${promoCfg.cartBoosterDiscount || 100} saved on final table bill`}
                          </span>
                        </div>
                      </div>
                      {isFreeItemBooster ? (
                        hasClaimedFreeRewardInSession ? (
                          <span className="text-[11px] font-bold text-emerald-800 bg-white border border-emerald-200 px-2.5 py-1 rounded-full shrink-0 shadow-2xs">
                            Claimed on Table ✓
                          </span>
                        ) : isFreeRewardInCart ? (
                          <span className="text-[11px] font-bold text-emerald-800 bg-white border border-emerald-200 px-2.5 py-1 rounded-full shrink-0 shadow-2xs">
                            Added ✓
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic();
                              if (onUpdateQuantity) {
                                onUpdateQuantity(
                                  {
                                    id: freeRewardCartId,
                                    name: `${promoCfg.cartBoosterFreeItemName} (Free Reward)`,
                                    basePrice: 0,
                                    category: 'Reward',
                                    isFreeReward: true,
                                  },
                                  1
                                );
                              }
                            }}
                            className="px-3 py-1.5 rounded-full bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-[11px] cursor-pointer shrink-0 transition-colors shadow-2xs"
                          >
                            + Claim Free
                          </button>
                        )
                      ) : (
                        <span className="text-xs font-bold tracking-tight text-emerald-800 bg-white border border-emerald-200 px-2.5 py-1 rounded-full font-mono shrink-0 shadow-2xs">
                          -₹{promoCfg.cartBoosterDiscount || 100}
                        </span>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <div className="flex justify-between items-center text-xs gap-2">
                        <span className="font-bold tracking-tight text-zinc-900 flex items-center gap-1.5 shrink-0">
                          <span
                            className="w-6 h-6 rounded-full flex items-center justify-center shrink-0"
                            style={{
                              backgroundColor: `${primaryColor || '#18181b'}15`,
                              color: primaryColor || '#18181b',
                            }}
                          >
                            {isFreeItemBooster ? <Gift size={12} /> : <Sparkles size={12} />}
                          </span>
                          <span>{isFreeItemBooster ? 'Complimentary Treat' : 'Table Privilege'}</span>
                        </span>
                        <span className="text-zinc-600 text-[11.5px] text-right font-medium">
                          Add{' '}
                          <span className="font-bold text-zinc-950 font-mono">
                            ₹{Math.max(0, boosterMinSpend - totalTableSpend).toFixed(0)}
                          </span>{' '}
                          for{' '}
                          <span className="font-bold" style={{ color: primaryColor || '#18181b' }}>
                            {isFreeItemBooster
                              ? `FREE ${promoCfg.cartBoosterFreeItemName}`
                              : `Flat ₹${promoCfg.cartBoosterDiscount || 100} OFF`}
                          </span>
                        </span>
                      </div>
                      <div className="w-full h-1.5 bg-zinc-100 rounded-full overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{
                            width: `${Math.min(100, (totalTableSpend / boosterMinSpend) * 100)}%`,
                            backgroundColor: primaryColor || '#18181b',
                          }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* QUIET OPTIONAL PROMO CODE INPUT */}
              {promoCfg.couponsEnabled && promoCfg.coupons.some((c) => c.active) && (
                <div className="space-y-2">
                  {hasExistingSessionPromo ? (
                    <div className="px-3.5 py-2 rounded-xl bg-emerald-50/70 border border-emerald-200/70 flex items-center gap-2 text-xs text-emerald-800">
                      <Tag size={13} className="text-emerald-700 shrink-0" />
                      <span className="font-semibold">
                        Promo <span className="font-mono font-bold">{existingSessionPromos[0].code}</span> is already active on this table
                      </span>
                    </div>
                  ) : activePromoDiscount > 0 && appliedPromoCode ? (
                    <div className="px-3.5 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200/80 flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2">
                        <Tag size={13} className="text-emerald-700" />
                        <span className="font-mono font-bold text-emerald-900">{appliedPromoCode}</span>
                        <span className="text-emerald-700 font-semibold">-₹{activePromoDiscount} applied</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setAppliedPromoCode('');
                          setPromoCodeInput('');
                          setPromoError(null);
                        }}
                        className="text-[11px] font-semibold text-zinc-500 hover:text-zinc-900 cursor-pointer"
                      >
                        Remove
                      </button>
                    </div>
                  ) : !showPromoBox ? (
                    <button
                      type="button"
                      onClick={() => setShowPromoBox(true)}
                      className="text-xs font-semibold text-zinc-500 hover:text-zinc-900 flex items-center gap-1.5 cursor-pointer py-0.5"
                    >
                      <Tag size={13} className="text-zinc-400" />
                      <span>Have a promo code? Apply</span>
                    </button>
                  ) : (
                    <div className="p-2.5 rounded-xl bg-zinc-50 border border-zinc-200/80 space-y-1.5">
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={promoCodeInput}
                          onChange={(e) => {
                            setPromoCodeInput(e.target.value.toUpperCase());
                            setPromoError(null);
                          }}
                          placeholder="Enter code (e.g. WELCOME10)"
                          className="flex-1 px-3 py-1.5 rounded-lg border border-zinc-200 bg-white text-xs font-mono font-bold uppercase outline-none focus:border-zinc-400"
                        />
                        <button
                          type="button"
                          onClick={handleApplyPromoCode}
                          className="px-3.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold cursor-pointer"
                        >
                          Apply
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setShowPromoBox(false);
                            setPromoError(null);
                          }}
                          className="p-1 text-zinc-400 hover:text-zinc-700 cursor-pointer"
                        >
                          <X size={13} />
                        </button>
                      </div>
                      {promoError && <p className="text-[11px] font-semibold text-rose-600">{promoError}</p>}
                    </div>
                  )}
                </div>
              )}

              {/* GUEST INFO (ROUND 1 IF NOT ALREADY SAVED) */}
              {!hasActiveSession && (!savedCustomerName || !savedCustomerPhone) && (
                <div className="space-y-3 p-3.5 bg-zinc-50 border border-zinc-200/80 rounded-2xl">
                  {inputError && (
                    <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold rounded-xl animate-in fade-in">
                      {inputError}
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10.5px] font-bold text-gray-500 uppercase tracking-wider mb-1">Your Name</label>
                      <input 
                        type="text" 
                        value={name} 
                        onChange={e => { setName(e.target.value); setInputError(null); }} 
                        placeholder="Enter name" 
                        className="w-full px-3 py-2 bg-white border border-gray-200 rounded-xl outline-none focus:border-gray-400 text-gray-900 font-semibold text-xs" 
                      />
                    </div>
                    <div>
                      <label className="block text-[10.5px] font-bold text-gray-500 uppercase tracking-wider mb-1">Mobile Number</label>
                      <input 
                        type="tel" 
                        maxLength={10}
                        value={phone} 
                        onChange={e => { setPhone(e.target.value.replace(/\D/g, '')); setInputError(null); }} 
                        placeholder="10-digit number" 
                        className="w-full px-3 py-2 bg-white border border-gray-200 rounded-xl outline-none focus:border-gray-400 text-gray-900 font-semibold text-xs font-mono" 
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* COLLAPSIBLE SPECIAL COOKING INSTRUCTIONS */}
              <div>
                {!showNoteInput && !note ? (
                  <button
                    type="button"
                    onClick={() => setShowNoteInput(true)}
                    className="text-xs font-bold text-zinc-500 hover:text-zinc-900 flex items-center gap-1.5 transition-colors cursor-pointer py-1"
                  >
                    <MessageSquarePlus size={14} className="text-zinc-400" />
                    <span>+ Add cooking instructions for Chef</span>
                  </button>
                ) : (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-bold text-gray-500 uppercase tracking-wider flex items-center gap-1.5">
                        <ChefHat size={13} className="text-zinc-600" />
                        <span>Cooking Instructions (Optional)</span>
                      </label>
                      <button
                        type="button"
                        onClick={() => { setShowNoteInput(false); setNote(''); }}
                        className="text-[11px] font-semibold text-zinc-400 hover:text-zinc-700 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                    <textarea 
                      value={note} 
                      onChange={e => setNote(e.target.value)} 
                      placeholder="e.g. Extra spicy, less salt, serve hot..." 
                      className="w-full p-3 bg-gray-50 border border-gray-200 rounded-xl outline-none focus:border-gray-400 text-gray-900 font-medium resize-none h-16 text-xs" 
                      autoFocus={showNoteInput && !note}
                    />
                  </div>
                )}
              </div>
            </>
          )}

        </div>

        {/* BOTTOM ACTION BAR - SLIDE TO FIRE TO KITCHEN */}
        {cart.length > 0 && (
          <div className={`p-4 shrink-0 ${cardStyle === 'brutalist' ? 'bg-white border-t-[3px] border-black' : 'bg-gray-50 border-t border-gray-100'}`} style={cardStyle === 'brutalist' ? { backgroundColor: activePalette.bg, borderColor: activePalette.border } : {}}>
            <SlideToSendBar
              total={total}
              hasActiveSession={hasActiveSession}
              isSubmitting={isSubmitting}
              partnerSubmittingBy={partnerSubmittingBy}
              primaryColor={primaryColor}
              cardStyle={cardStyle}
              activePalette={activePalette}
              radBtnClass={radBtnClass}
              onSlideComplete={handleDirectFireToKitchen}
            />
          </div>
        )}

      </div>
    </div>
  );
}
