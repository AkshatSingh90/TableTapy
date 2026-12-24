"use client";

import React, { useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  Coffee,
  GlassWater,
  Heart,
  IceCreamCone,
  Loader2,
  Sparkles,
  X,
} from "lucide-react";
import { isDarkColor } from "@/utils/colorExtractor";
import { calculateBillTaxes, TaxSettings } from "@/utils/tax";
import {
  BeforeBillIconKey,
  PromotionsConfig,
  ResolvedBeforeBillItem,
  formatCategoryTeaser,
} from "@/utils/promotionsEngine";
import { ModifiersSheet, triggerHaptic, VegSymbol } from "@/components/MenuTemplates";

function renderHospitalityIcon(iconKey: BeforeBillIconKey | undefined, color: string, size = 16) {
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

export interface BeforeBillSelectedLine {
  lineKey: string;
  item: ResolvedBeforeBillItem;
  customizedDish: any;
  unitPrice: number;
  qty: number;
}

/**
 * Formats INR cleanly without trailing ".00" for whole rupee amounts.
 */
function formatCleanINR(amount: number): string {
  const n = Number(amount) || 0;
  const isWhole = Math.abs(n - Math.round(n)) < 0.005;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: isWhole ? 0 : 2,
    maximumFractionDigits: isWhole ? 0 : 2,
  }).format(n);
}

/**
 * Returns true when a dish has portions, add-ons, or prep tags requiring customization.
 */
function isCustomizableDish(item: ResolvedBeforeBillItem): boolean {
  const vc = item.rawDish?.variantsConfig;
  if (!vc) return false;
  return Boolean(
    vc.hasPortions ||
      vc.hasAddons ||
      (Array.isArray(vc.prepTags) && vc.prepTags.length > 0)
  );
}

interface BeforeBillFinaleSheetProps {
  restaurantName: string;
  tableNo: string;
  bgColor?: string;
  font?: string;
  primaryColor?: string;
  radius?: string;
  cardStyle?: string;
  promoCfg: PromotionsConfig;
  showcaseItems: ResolvedBeforeBillItem[];
  showcaseCategories: string[];
  activeCategory: string;
  onSelectCategory: (cat: string) => void;
  showAll: boolean;
  onToggleShowAll: () => void;
  selectedLines: BeforeBillSelectedLine[];
  onAddSimpleItem: (item: ResolvedBeforeBillItem) => void;
  onDecrementItem: (menuItemId: string) => void;
  onAddCustomizedLine: (
    item: ResolvedBeforeBillItem,
    customizedDish: any,
    finalPrice: number
  ) => void;
  currentSubtotal: number;
  discountAmount?: number;
  taxSettings?: TaxSettings;
  grandTotal: number;
  itemOrderCounts?: Record<string, number>;
  pendingBillAction: "REQUEST_BILL" | "UPI" | "CASH" | null;
  isProcessing: boolean;
  isSubmittingAddons: boolean;
  errorMessage?: string | null;
  onDismissError: () => void;
  onBackToBill: () => void;
  onClose: () => void;
  onSkip: () => void;
  onConfirmAddons: () => void;
}

export function BeforeBillFinaleSheet({
  restaurantName,
  tableNo,
  bgColor = "#f9fafb",
  font,
  primaryColor = "#E46254",
  radius = "rounded",
  cardStyle = "solid",
  promoCfg,
  showcaseItems,
  showcaseCategories,
  activeCategory,
  onSelectCategory,
  showAll,
  onToggleShowAll,
  selectedLines,
  onAddSimpleItem,
  onDecrementItem,
  onAddCustomizedLine,
  currentSubtotal,
  discountAmount = 0,
  taxSettings,
  grandTotal,
  itemOrderCounts = {},
  pendingBillAction,
  isProcessing,
  isSubmittingAddons,
  errorMessage,
  onDismissError,
  onBackToBill,
  onClose,
  onSkip,
  onConfirmAddons,
}: BeforeBillFinaleSheetProps) {
  const [customizingItem, setCustomizingItem] = useState<ResolvedBeforeBillItem | null>(null);

  const isDarkBg = isDarkColor(bgColor || "#f9fafb");
  const effectiveCardStyle = (cardStyle || "solid").split(":")[0];
  const isBrutalist = effectiveCardStyle === "brutalist";
  const accent = primaryColor || "#E46254";

  const displayTable = /^table\b/i.test((tableNo || "").trim())
    ? (tableNo || "").trim()
    : `Table ${tableNo || "1"}`;

  // Exact same corner radius tokens as CartSheet / ModifiersSheet / MenuTemplate
  const radSheetClass = isBrutalist
    ? "rounded-none"
    : radius === "sharp"
    ? "rounded-none"
    : radius === "pill"
    ? "rounded-t-[3rem]"
    : "rounded-t-3xl";
  const radCardClass = isBrutalist
    ? "rounded-none"
    : radius === "sharp"
    ? "rounded-none"
    : radius === "pill"
    ? "rounded-[1.5rem]"
    : "rounded-2xl";
  const radBtnClass = isBrutalist
    ? "rounded-none"
    : radius === "sharp"
    ? "rounded-none"
    : radius === "pill"
    ? "rounded-full"
    : "rounded-2xl";

  const getItemCardClasses = (isSelected: boolean) => {
    if (isBrutalist) {
      return "bg-white border-2 border-black shadow-[2px_2px_0_0_#000] text-black";
    }
    if (effectiveCardStyle === "minimal") {
      return isDarkBg
        ? "bg-transparent border-b border-zinc-800 rounded-none"
        : "bg-transparent border-b border-zinc-200 rounded-none";
    }
    if (effectiveCardStyle === "glass") {
      return isDarkBg
        ? `bg-zinc-800/70 backdrop-blur-md border ${isSelected ? "border-white/30" : "border-white/10"}`
        : `bg-white/80 backdrop-blur-md border ${isSelected ? "border-zinc-300" : "border-zinc-200/70"}`;
    }
    return isDarkBg
      ? `bg-zinc-800/70 border ${isSelected ? "border-zinc-500" : "border-zinc-700/70"}`
      : `bg-zinc-50/70 border ${isSelected ? "border-zinc-300 shadow-xs" : "border-zinc-200/60 shadow-2xs"}`;
  };

  // Preserve exact owner-curated order (no smart auto-reordering)
  const filteredItems = useMemo(() => {
    if (activeCategory === "ALL") return showcaseItems;
    return showcaseItems.filter((i) => i.category === activeCategory);
  }, [showcaseItems, activeCategory]);

  // Show one clean featured photo card at top ONLY when an item actually has a real photo
  const featuredPhotoItem = useMemo(
    () => filteredItems.find((i) => Boolean(i.img && i.img.trim().length > 0)) || null,
    [filteredItems]
  );
  const remainingItems = useMemo(
    () =>
      featuredPhotoItem
        ? filteredItems.filter((i) => i.menuItemId !== featuredPhotoItem.menuItemId)
        : filteredItems,
    [filteredItems, featuredPhotoItem]
  );

  const INITIAL_VISIBLE_CAP = featuredPhotoItem ? 5 : 6;
  const visibleItems = showAll ? remainingItems : remainingItems.slice(0, INITIAL_VISIBLE_CAP);
  const hiddenCount = Math.max(0, remainingItems.length - INITIAL_VISIBLE_CAP);

  const qtyByItemId = useMemo(() => {
    const map: Record<string, number> = {};
    for (const line of selectedLines) {
      map[line.item.menuItemId] = (map[line.item.menuItemId] || 0) + line.qty;
    }
    return map;
  }, [selectedLines]);

  const selectedQty = selectedLines.reduce((acc, l) => acc + l.qty, 0);
  const selectedTotal = selectedLines.reduce((acc, l) => acc + l.unitPrice * l.qty, 0);
  const projectedSubtotal = currentSubtotal + selectedTotal;

  // Accurate updated bill estimate using the store's real tax configuration
  const projectedGrandTotal = useMemo(() => {
    if (selectedQty === 0) return grandTotal;
    if (!taxSettings) return grandTotal + selectedTotal;
    return calculateBillTaxes({
      subtotal: projectedSubtotal,
      discountAmount,
      isDineIn: true,
      settings: taxSettings,
    }).grandTotal;
  }, [selectedQty, grandTotal, selectedTotal, taxSettings, projectedSubtotal, discountAmount]);

  // Strict relevance-gated reward nudge (>= 50% spent or >= 70% projected)
  const rewardNudge = useMemo(() => {
    if (promoCfg.cartBoosterEnabled && promoCfg.cartBoosterMinSpend > 0) {
      const target = promoCfg.cartBoosterMinSpend;
      if (currentSubtotal < target) {
        const isClose =
          currentSubtotal >= target * 0.5 || projectedSubtotal >= target * 0.7;
        if (isClose) {
          const remaining = Math.max(0, target - projectedSubtotal);
          const rewardName =
            promoCfg.cartBoosterType === "FREE_ITEM"
              ? `FREE ${promoCfg.cartBoosterFreeItemName || "Dish"}`
              : `${formatCleanINR(promoCfg.cartBoosterDiscount || 100)} OFF`;
          return {
            unlocked: remaining <= 0,
            text:
              remaining <= 0
                ? `${rewardName} unlocked on your bill!`
                : `Add ${formatCleanINR(remaining)} more to unlock ${rewardName}`,
          };
        }
      }
    }

    if (promoCfg.loyaltyEnabled && promoCfg.milestones && promoCfg.milestones.length > 0) {
      const sorted = [...promoCfg.milestones].sort((a, b) => a.minSpend - b.minSpend);
      const nextTier = sorted.find((m) => m.minSpend > currentSubtotal);
      if (nextTier) {
        const isClose =
          currentSubtotal >= nextTier.minSpend * 0.5 ||
          projectedSubtotal >= nextTier.minSpend * 0.7;
        if (isClose) {
          const remaining = Math.max(0, nextTier.minSpend - projectedSubtotal);
          const coinBrand = `${(restaurantName || "").trim() || "House"} Coins`;
          return {
            unlocked: remaining <= 0,
            text:
              remaining <= 0
                ? `+${nextTier.coinsEarned} ${coinBrand} unlocked!`
                : `Add ${formatCleanINR(remaining)} more for +${nextTier.coinsEarned} ${coinBrand}`,
          };
        }
      }
    }

    return null;
  }, [promoCfg, currentSubtotal, projectedSubtotal, restaurantName]);

  const ownerHeadline = (promoCfg.beforeBillHeadline || "").trim();
  const ownerSubtitle = (promoCfg.beforeBillSubtitle || "").trim();
  const ownerSignoff = (promoCfg.beforeBillSignoff || "").trim();
  const ownerSkipLabel = (promoCfg.beforeBillSkipLabel || "").trim();
  const categoryTeaser = useMemo(
    () => formatCategoryTeaser(showcaseCategories),
    [showcaseCategories]
  );
  const hospitalityIcon = renderHospitalityIcon(promoCfg.beforeBillIcon, accent, 16);

  const defaultSkipText =
    pendingBillAction === "UPI"
      ? `Skip & Pay ${formatCleanINR(grandTotal)}`
      : pendingBillAction === "CASH"
      ? `Skip & Call Captain (${formatCleanINR(grandTotal)})`
      : pendingBillAction === "REQUEST_BILL"
      ? `Skip & Request Bill (${formatCleanINR(grandTotal)})`
      : `Back to Table Check (${formatCleanINR(grandTotal)})`;

  const getRealSocialProofLabel = (itemName: string): string | null => {
    const count = itemOrderCounts[itemName.trim().toLowerCase()] || 0;
    if (count < 5) return null;
    return `Ordered ${count} times recently`;
  };

  const handleTapAdd = (item: ResolvedBeforeBillItem) => {
    triggerHaptic();
    if (isCustomizableDish(item)) {
      setCustomizingItem(item);
    } else {
      onAddSimpleItem(item);
    }
  };

  const handleTapMinus = (item: ResolvedBeforeBillItem) => {
    triggerHaptic();
    onDecrementItem(item.menuItemId);
  };

  const renderQtyControl = (item: ResolvedBeforeBillItem, qty: number) =>
    qty === 0 ? (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          handleTapAdd(item);
        }}
        className="px-3.5 py-1.5 rounded-full text-xs font-bold text-white transition-all duration-150 hover:brightness-110 active:scale-90 shadow-xs flex items-center gap-1 cursor-pointer shrink-0"
        style={{ backgroundColor: accent }}
      >
        <span>Add</span>
        <span className="text-xs font-black leading-none">+</span>
      </button>
    ) : (
      <div
        onClick={(e) => e.stopPropagation()}
        className={`flex items-center gap-1 p-0.5 rounded-full border shrink-0 ${
          isDarkBg ? "bg-zinc-900 border-white/10" : "bg-white border-black/10 shadow-2xs"
        }`}
      >
        <button
          type="button"
          onClick={() => handleTapMinus(item)}
          className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-black active:scale-90 transition-all cursor-pointer ${
            isDarkBg
              ? "text-zinc-200 bg-zinc-800 hover:bg-zinc-700"
              : "text-zinc-800 bg-zinc-100 hover:bg-zinc-200"
          }`}
          aria-label={`Decrease ${item.name}`}
        >
          -
        </button>
        <span
          className={`w-4 text-center font-black text-xs select-none tabular-nums ${
            isDarkBg ? "text-zinc-100" : "text-zinc-950"
          }`}
        >
          {qty}
        </span>
        <button
          type="button"
          onClick={() => handleTapAdd(item)}
          className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-black text-white active:scale-90 transition-all cursor-pointer"
          style={{ backgroundColor: accent }}
          aria-label={`Increase ${item.name}`}
        >
          +
        </button>
      </div>
    );

  const renderMetaChips = (item: ResolvedBeforeBillItem) => {
    const tags = (item.tags || []).slice(0, 2);
    const socialProof = getRealSocialProofLabel(item.name);
    if (tags.length === 0 && !socialProof) return null;

    return (
      <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
        {tags.map((tag) => (
          <span
            key={tag}
            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
              isDarkBg
                ? "bg-zinc-700/80 text-zinc-200"
                : "bg-zinc-100 text-zinc-600"
            }`}
          >
            {tag}
          </span>
        ))}
        {socialProof && (
          <span
            className={`text-[10.5px] font-medium ${
              isDarkBg ? "text-zinc-400" : "text-zinc-500"
            }`}
          >
            {socialProof}
          </span>
        )}
      </div>
    );
  };

  return (
    <>
      <div
        className="fixed inset-0 z-[110] flex flex-col justify-end items-center animate-in fade-in duration-200 pointer-events-auto"
        style={{ fontFamily: font || undefined }}
      >
        <div
          className="absolute inset-0 bg-gray-900/40 backdrop-blur-sm"
          onClick={onClose}
        />

        <div
          className={`relative w-full max-w-md flex flex-col max-h-[88dvh] overflow-hidden animate-in slide-in-from-bottom-full duration-300 shadow-2xl ${
            isBrutalist
              ? "bg-white border-t-4 border-l-4 border-r-4 border-black text-black"
              : isDarkBg
              ? "bg-zinc-900 border-t border-white/10 text-zinc-100"
              : "bg-white text-gray-900"
          } ${radSheetClass}`}
        >
          {/* CALM TOP BAR */}
          <div
            className={`px-4 py-3 flex items-center justify-between gap-3 shrink-0 ${
              isBrutalist
                ? "border-b-4 border-black"
                : isDarkBg
                ? "border-b border-zinc-800/80"
                : "border-b border-zinc-100"
            }`}
          >
            <button
              type="button"
              onClick={() => {
                triggerHaptic();
                onBackToBill();
              }}
              className={`w-8 h-8 flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                isBrutalist
                  ? "bg-white border-2 border-black text-black"
                  : isDarkBg
                  ? "rounded-full bg-zinc-800 text-zinc-300 hover:bg-zinc-700"
                  : "rounded-full bg-gray-100 text-gray-500 hover:bg-gray-200"
              }`}
              title="Back to Table Bill"
              aria-label="Back to Table Bill"
            >
              <ArrowLeft size={15} />
            </button>

            <span
              className={`text-[11px] font-bold uppercase tracking-[0.12em] truncate ${
                isDarkBg ? "text-zinc-400" : "text-zinc-500"
              }`}
            >
              {restaurantName || "Restaurant"} · {displayTable}
            </span>

            <button
              type="button"
              onClick={onClose}
              className={`w-8 h-8 flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                isBrutalist
                  ? "bg-white border-2 border-black text-black"
                  : isDarkBg
                  ? "rounded-full bg-zinc-800 text-zinc-300 hover:bg-zinc-700"
                  : "rounded-full bg-gray-100 text-gray-500 hover:bg-gray-200"
              }`}
              aria-label="Close"
            >
              <X size={16} />
            </button>
          </div>

          {/* ERROR BANNER */}
          {errorMessage && (
            <div className="mx-5 mt-3 p-3 bg-rose-50 border border-rose-200 text-rose-800 text-xs rounded-xl flex items-center justify-between shrink-0">
              <span>{errorMessage}</span>
              <button onClick={onDismissError} className="text-rose-500 font-bold ml-2 text-sm cursor-pointer">
                ×
              </button>
            </div>
          )}

          {/* SCROLLABLE BODY */}
          <div
            className={`p-5 pt-4 overflow-y-auto flex-1 space-y-3 [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none] ${
              isBrutalist ? "font-mono" : ""
            }`}
          >
            {/* DEDICATED HOSPITALITY MESSAGE CARD */}
            <div
              className={`p-4 sm:p-5 border transition-colors ${radCardClass} ${
                isBrutalist
                  ? "bg-white border-2 border-black shadow-[3px_3px_0_0_#000] text-black"
                  : ""
              }`}
              style={
                !isBrutalist
                  ? {
                      background: isDarkBg
                        ? `linear-gradient(145deg, ${accent}24 0%, rgba(39,39,42,0.72) 100%)`
                        : `linear-gradient(145deg, ${accent}14 0%, ${accent}06 100%)`,
                      borderColor: isDarkBg ? `${accent}3d` : `${accent}24`,
                    }
                  : undefined
              }
            >
              {(hospitalityIcon || categoryTeaser) && (
                <div className="flex items-center gap-2.5 mb-2.5">
                  {hospitalityIcon && (
                    <span
                      className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 border"
                      style={{
                        backgroundColor: isDarkBg ? `${accent}28` : `${accent}16`,
                        borderColor: isDarkBg ? `${accent}40` : `${accent}26`,
                      }}
                    >
                      {hospitalityIcon}
                    </span>
                  )}
                  {categoryTeaser && (
                    <p
                      className={`text-[11px] font-semibold tracking-wide leading-snug ${
                        isDarkBg ? "text-zinc-300" : "text-zinc-600"
                      }`}
                    >
                      {showcaseItems.length}{" "}
                      {showcaseItems.length === 1 ? "pick" : "picks"} · {categoryTeaser}
                    </p>
                  )}
                </div>
              )}

              <h2
                className={`text-[21px] font-extrabold tracking-tight leading-[1.22] ${
                  isBrutalist
                    ? "uppercase font-black text-black"
                    : isDarkBg
                    ? "text-zinc-50"
                    : "text-zinc-950"
                }`}
              >
                {ownerHeadline || "Anything else for the table?"}
              </h2>

              {ownerSubtitle && (
                <p
                  className={`text-[13.5px] leading-[1.55] font-normal mt-2 whitespace-pre-line ${
                    isDarkBg ? "text-zinc-300" : "text-zinc-600"
                  }`}
                >
                  {ownerSubtitle}
                </p>
              )}

              {ownerSignoff && (
                <p
                  className={`text-[12px] font-semibold mt-2.5 ${
                    isDarkBg ? "text-zinc-400" : "text-zinc-500"
                  }`}
                >
                  — {ownerSignoff}
                </p>
              )}
            </div>

            {/* CATEGORY PILL TABS (Placed calmly beneath the message, never competing with it) */}
            {showcaseCategories.length > 1 && (
              <div className="flex items-center overflow-x-auto gap-2 pt-0.5 pb-1 [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
                {["ALL", ...showcaseCategories].map((cat) => {
                  const isActive = activeCategory === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => {
                        triggerHaptic();
                        onSelectCategory(cat);
                      }}
                      className={`px-3.5 py-1.5 rounded-full font-bold text-xs tracking-tight whitespace-nowrap transition-all duration-200 cursor-pointer select-none shrink-0 ${
                        isActive
                          ? "text-white shadow-xs"
                          : isDarkBg
                          ? "bg-zinc-800 hover:bg-zinc-700 text-zinc-300 border border-white/5"
                          : "bg-zinc-100/80 hover:bg-zinc-200/80 text-zinc-600 hover:text-zinc-900 border border-black/5"
                      }`}
                      style={
                        isActive
                          ? {
                              backgroundColor: accent,
                              boxShadow: `0 3px 12px -2px ${accent}45`,
                            }
                          : undefined
                      }
                    >
                      {cat === "ALL" ? "All" : cat}
                    </button>
                  );
                })}
              </div>
            )}
            {/* Relevance-gated Reward Strip */}
            {rewardNudge && (
              <div
                className={`px-3.5 py-2.5 rounded-2xl text-xs font-bold flex items-center gap-2 border mb-1 ${
                  rewardNudge.unlocked
                    ? isDarkBg
                      ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-300"
                      : "bg-emerald-50 border-emerald-200/80 text-emerald-800"
                    : isDarkBg
                    ? "bg-amber-500/10 border-amber-400/25 text-amber-200"
                    : "bg-amber-50/90 border-amber-200/80 text-amber-900"
                }`}
              >
                {rewardNudge.unlocked ? (
                  <Check size={14} strokeWidth={2.8} className="shrink-0" />
                ) : (
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: accent }}
                  />
                )}
                <span>{rewardNudge.text}</span>
              </div>
            )}

            {/* ONE CLEAN FEATURED PHOTO CARD (Only rendered when a real photo exists) */}
            {featuredPhotoItem && (() => {
              const qty = qtyByItemId[featuredPhotoItem.menuItemId] || 0;
              const hasDiscount = featuredPhotoItem.regularPrice > featuredPhotoItem.offerPrice;
              const customizable = isCustomizableDish(featuredPhotoItem);
              return (
                <div
                  onClick={() => handleTapAdd(featuredPhotoItem)}
                  className={`overflow-hidden transition-all cursor-pointer active:scale-[0.99] ${radCardClass} ${getItemCardClasses(
                    qty > 0
                  )}`}
                >
                  <div className={`w-full aspect-[16/9] overflow-hidden ${isDarkBg ? "bg-zinc-800" : "bg-stone-100"}`}>
                    <img
                      src={featuredPhotoItem.img}
                      alt={featuredPhotoItem.name}
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="p-3.5 flex items-center justify-between gap-3">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5 mb-0.5">
                        <VegSymbol isVeg={featuredPhotoItem.isVeg} />
                        {hasDiscount && (
                          <span
                            className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md ${
                              isDarkBg
                                ? "bg-emerald-500/20 text-emerald-300"
                                : "bg-emerald-50 text-emerald-700"
                            }`}
                          >
                            Save {formatCleanINR(featuredPhotoItem.regularPrice - featuredPhotoItem.offerPrice)}
                          </span>
                        )}
                      </div>
                      <h4
                        className={`text-[14.5px] font-bold tracking-tight leading-snug line-clamp-1 ${
                          isBrutalist
                            ? "uppercase font-black text-black"
                            : isDarkBg
                            ? "text-zinc-50"
                            : "text-zinc-900"
                        }`}
                      >
                        {featuredPhotoItem.name}
                      </h4>
                      {featuredPhotoItem.tagline && (
                        <p
                          className={`text-[11.5px] leading-snug line-clamp-1 mt-0.5 ${
                            isDarkBg ? "text-zinc-400" : "text-zinc-500"
                          }`}
                        >
                          {featuredPhotoItem.tagline}
                        </p>
                      )}
                      {renderMetaChips(featuredPhotoItem)}
                      <div className="flex items-center gap-2 mt-1.5">
                        <span
                          className={`font-bold text-[14px] font-mono tabular-nums ${
                            isDarkBg ? "text-zinc-50" : "text-zinc-950"
                          }`}
                        >
                          {formatCleanINR(featuredPhotoItem.offerPrice)}
                        </span>
                        {hasDiscount && (
                          <span
                            className={`text-[11px] font-mono line-through tabular-nums ${
                              isDarkBg ? "text-zinc-500" : "text-zinc-400"
                            }`}
                          >
                            {formatCleanINR(featuredPhotoItem.regularPrice)}
                          </span>
                        )}
                        {customizable && (
                          <span className={`text-[10px] font-medium ${isDarkBg ? "text-zinc-400" : "text-zinc-400"}`}>
                            · Options
                          </span>
                        )}
                      </div>
                    </div>
                    {renderQtyControl(featuredPhotoItem, qty)}
                  </div>
                </div>
              );
            })()}

            {/* REMAINING INDIVIDUAL DISH CARDS */}
            {visibleItems.map((item) => {
              const qty = qtyByItemId[item.menuItemId] || 0;
              const hasDiscount = item.regularPrice > item.offerPrice;
              const hasPhoto = Boolean(item.img && item.img.trim().length > 0);
              const customizable = isCustomizableDish(item);

              return (
                <div
                  key={item.menuItemId}
                  onClick={() => handleTapAdd(item)}
                  className={`flex items-center justify-between gap-3 p-3.5 transition-all cursor-pointer active:scale-[0.99] ${radCardClass} ${getItemCardClasses(
                    qty > 0
                  )}`}
                >
                  {hasPhoto && (
                    <div
                      className={`relative w-16 h-16 rounded-xl overflow-hidden shrink-0 ${
                        isDarkBg ? "bg-zinc-800" : "bg-stone-100"
                      }`}
                    >
                      <img
                        src={item.img}
                        alt={item.name}
                        loading="lazy"
                        className="w-full h-full object-cover"
                      />
                    </div>
                  )}

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5 mb-0.5">
                      <VegSymbol isVeg={item.isVeg} />
                      {hasDiscount && (
                        <span
                          className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md ${
                            isDarkBg
                              ? "bg-emerald-500/20 text-emerald-300"
                              : "bg-emerald-50 text-emerald-700"
                          }`}
                        >
                          Save {formatCleanINR(item.regularPrice - item.offerPrice)}
                        </span>
                      )}
                    </div>
                    <h4
                      className={`text-[13.5px] font-bold tracking-tight leading-snug line-clamp-2 ${
                        isBrutalist
                          ? "uppercase font-black text-black"
                          : isDarkBg
                          ? "text-zinc-100"
                          : "text-zinc-900"
                      }`}
                    >
                      {item.name}
                    </h4>
                    {item.tagline && (
                      <p
                        className={`text-[11px] leading-snug line-clamp-1 mt-0.5 ${
                          isDarkBg ? "text-zinc-400" : "text-zinc-500"
                        }`}
                      >
                        {item.tagline}
                      </p>
                    )}
                    {renderMetaChips(item)}
                    <div className="flex items-center gap-1.5 mt-1">
                      <span
                        className={`font-bold text-[13.5px] font-mono tabular-nums ${
                          isDarkBg ? "text-zinc-50" : "text-zinc-950"
                        }`}
                      >
                        {formatCleanINR(item.offerPrice)}
                      </span>
                      {hasDiscount && (
                        <span
                          className={`text-[11px] font-mono line-through tabular-nums ${
                            isDarkBg ? "text-zinc-500" : "text-zinc-400"
                          }`}
                        >
                          {formatCleanINR(item.regularPrice)}
                        </span>
                      )}
                      {customizable && (
                        <span className={`text-[10px] font-medium ${isDarkBg ? "text-zinc-400" : "text-zinc-400"}`}>
                          · Options
                        </span>
                      )}
                    </div>
                  </div>

                  {renderQtyControl(item, qty)}
                </div>
              );
            })}

            {!showAll && hiddenCount > 0 && (
              <button
                type="button"
                onClick={onToggleShowAll}
                className={`w-full py-2.5 text-xs font-bold flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                  isDarkBg
                    ? "text-zinc-400 hover:text-zinc-200"
                    : "text-zinc-500 hover:text-zinc-900"
                }`}
              >
                <span>Show {hiddenCount} more</span>
                <ChevronDown size={14} />
              </button>
            )}
          </div>

          {/* STICKY FOOTER WITH ACCURATE UPDATED CHECK PREVIEW */}
          <div
            className={`p-4 px-5 shrink-0 space-y-2 ${
              isBrutalist
                ? "bg-white border-t-4 border-black"
                : isDarkBg
                ? "bg-zinc-900 border-t border-zinc-800"
                : "bg-white border-t border-gray-100"
            }`}
          >
            {selectedQty > 0 ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic();
                    onConfirmAddons();
                  }}
                  disabled={isSubmittingAddons || isProcessing}
                  className={`w-full py-3.5 px-5 text-white text-[13.5px] font-bold transition-all flex items-center justify-between gap-2 shadow-sm cursor-pointer active:scale-[0.99] disabled:opacity-70 ${radBtnClass}`}
                  style={{ backgroundColor: accent }}
                >
                  {isSubmittingAddons ? (
                    <span className="w-full flex items-center justify-center">
                      <Loader2 size={16} className="animate-spin" />
                    </span>
                  ) : (
                    <>
                      <span>
                        Add {selectedQty} {selectedQty === 1 ? "item" : "items"} to order
                      </span>
                      <span className="inline-flex items-center gap-1.5 font-mono font-extrabold tabular-nums">
                        <span>{formatCleanINR(selectedTotal)}</span>
                        <ArrowRight size={15} />
                      </span>
                    </>
                  )}
                </button>
                <div className="flex items-center justify-between gap-2 pt-0.5 text-[11.5px]">
                  <span className={`font-medium tabular-nums ${isDarkBg ? "text-zinc-400" : "text-zinc-500"}`}>
                    Updated check ≈ {formatCleanINR(projectedGrandTotal)}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic();
                      onSkip();
                    }}
                    disabled={isSubmittingAddons || isProcessing}
                    className={`font-semibold transition-colors cursor-pointer ${
                      isDarkBg
                        ? "text-zinc-400 hover:text-zinc-100"
                        : "text-zinc-500 hover:text-zinc-900"
                    }`}
                  >
                    {pendingBillAction === null ? "Back to bill" : (ownerSkipLabel || "Skip")}
                  </button>
                </div>
              </>
            ) : (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic();
                  onSkip();
                }}
                disabled={isProcessing}
                className={`w-full py-3.5 px-5 text-[13.5px] font-bold transition-all flex items-center justify-center gap-2 cursor-pointer active:scale-[0.99] disabled:opacity-70 ${
                  isBrutalist
                    ? "bg-white border-2 border-black text-black"
                    : isDarkBg
                    ? "bg-zinc-800 hover:bg-zinc-700 text-zinc-100 border border-zinc-700"
                    : "bg-zinc-100 hover:bg-zinc-200/80 text-zinc-900"
                } ${radBtnClass}`}
              >
                {isProcessing ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : (
                  <>
                    <span>{pendingBillAction === null ? defaultSkipText : (ownerSkipLabel || defaultSkipText)}</span>
                    <ArrowRight size={15} />
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Native ModifiersSheet opened seamlessly on top for flavour / portion / add-on selection */}
      {customizingItem && (
        <ModifiersSheet
          item={{
            ...(customizingItem.rawDish || {}),
            id: customizingItem.menuItemId,
            name: customizingItem.name,
            basePrice: customizingItem.offerPrice,
            img: customizingItem.img,
            category: customizingItem.category,
            isVeg: customizingItem.isVeg,
            desc: customizingItem.tagline || customizingItem.rawDish?.desc || "",
          }}
          primaryColor={accent}
          radius={radius}
          cardStyle={cardStyle}
          zIndexClass="z-[120]"
          onClose={() => setCustomizingItem(null)}
          onAddToCart={(customizedDish: any, finalPrice: number) => {
            onAddCustomizedLine(customizingItem, customizedDish, finalPrice);
            setCustomizingItem(null);
          }}
        />
      )}
    </>
  );
}
