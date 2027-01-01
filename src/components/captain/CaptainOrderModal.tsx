"use client";

import React, { useMemo, useState } from "react";
import {
  Search,
  X,
  User,
  Phone,
  Users,
  Plus,
  Minus,
  ChevronUp,
  ChevronDown,
  SlidersHorizontal,
  Trash2,
  Loader2,
  Check,
  Sparkles,
  FileText,
} from "lucide-react";
import {
  ItemVariantsConfig,
  PortionOption,
  AddonOption,
  COMMON_PREP_TAGS,
  extractDishImageUrl,
  extractVariantsFromDescription,
} from "@/utils/menuItemVariants";
import { getOptimizedImageUrl } from "@/utils/imagekitUpload";
import { TaxSettings } from "@/utils/tax";
import { computeSingleRoundTotal } from "@/utils/paymentHelpers";

export type CaptainCourse = "STARTER" | "MAIN" | "BEVERAGE" | "DESSERT";

export interface CaptainMenuItem {
  id: string;
  name: string;
  base_price: number;
  category?: string;
  is_veg?: boolean;
  is_available?: boolean;
  description?: string | null;
  img_url?: string | null;
  image_url?: string | null;
  variantsConfig?: ItemVariantsConfig;
}

export interface CaptainCartEntry {
  cartKey: string;
  item: CaptainMenuItem;
  portionName?: string;
  unitPrice: number;
  addons: Array<{ name: string; price: number }>;
  prepTags: string[];
  count: number;
  course: CaptainCourse;
  note: string;
}

interface CaptainOrderModalProps {
  isOpen: boolean;
  onClose: () => void;
  tableName: string;
  isOccupied: boolean;
  menuItems: CaptainMenuItem[];
  taxSettings: TaxSettings;
  guestName: string;
  setGuestName: (val: string) => void;
  guestPhone: string;
  setGuestPhone: (val: string) => void;
  guestNote: string;
  setGuestNote: (val: string) => void;
  guestPax: string;
  setGuestPax: (val: string) => void;
  submitting: boolean;
  onSubmitOrder: (cart: CaptainCartEntry[]) => Promise<void>;
}

const COURSE_LABELS: Array<{ id: CaptainCourse; label: string }> = [
  { id: "STARTER", label: "Starter" },
  { id: "MAIN", label: "Main" },
  { id: "BEVERAGE", label: "Drinks" },
  { id: "DESSERT", label: "Sweet" },
];

export function detectCourseFromCategory(category?: string): CaptainCourse {
  const cat = (category || "").toUpperCase();
  if (cat.includes("STARTER") || cat.includes("APPETIZER") || cat.includes("SOUP") || cat.includes("SNACK")) {
    return "STARTER";
  }
  if (
    cat.includes("BEVERAGE") ||
    cat.includes("DRINK") ||
    cat.includes("BAR") ||
    cat.includes("COFFEE") ||
    cat.includes("TEA") ||
    cat.includes("SHAKE") ||
    cat.includes("JUICE")
  ) {
    return "BEVERAGE";
  }
  if (cat.includes("DESSERT") || cat.includes("SWEET") || cat.includes("CAKE") || cat.includes("ICE CREAM")) {
    return "DESSERT";
  }
  return "MAIN";
}

function buildCartKey(params: {
  dishId: string;
  portionName?: string;
  addons: Array<{ name: string; price: number }>;
  prepTags: string[];
  note: string;
  course: CaptainCourse;
}): string {
  const addonSig = params.addons.map((a) => a.name).sort().join(",");
  const tagSig = [...params.prepTags].sort().join(",");
  return `${params.dishId}__${params.portionName || "std"}__${addonSig}__${tagSig}__${params.note.trim()}__${params.course}`;
}

export default function CaptainOrderModal({
  isOpen,
  onClose,
  tableName,
  isOccupied,
  menuItems,
  taxSettings,
  guestName,
  setGuestName,
  guestPhone,
  setGuestPhone,
  guestNote,
  setGuestNote,
  guestPax,
  setGuestPax,
  submitting,
  onSubmitOrder,
}: CaptainOrderModalProps) {
  const [orderCart, setOrderCart] = useState<CaptainCartEntry[]>([]);
  const [menuSearch, setMenuSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("ALL");
  const [vegOnly, setVegOnly] = useState(false);
  const [showGuestDrawer, setShowGuestDrawer] = useState(false);
  const [showCartReview, setShowCartReview] = useState(false);

  // Dish Customizer State
  const [customizingDish, setCustomizingDish] = useState<{
    dish: CaptainMenuItem;
    variants: ItemVariantsConfig;
    editCartKey?: string;
  } | null>(null);
  const [selectedPortion, setSelectedPortion] = useState<PortionOption | null>(null);
  const [selectedAddons, setSelectedAddons] = useState<AddonOption[]>([]);
  const [selectedPrepTags, setSelectedPrepTags] = useState<string[]>([]);
  const [customNote, setCustomNote] = useState("");
  const [customCourse, setCustomCourse] = useState<CaptainCourse>("MAIN");

  // Parse variants once per menu list change
  const enrichedMenu = useMemo(() => {
    return menuItems.map((m) => {
      const parsed = m.variantsConfig
        ? { cleanDescription: "", config: m.variantsConfig }
        : extractVariantsFromDescription(m.description, Number(m.base_price || 0));
      const imageUrl = m.img_url || m.image_url || extractDishImageUrl(m.description);
      const hasCustomizations =
        parsed.config.hasPortions ||
        parsed.config.hasAddons ||
        (parsed.config.prepTags && parsed.config.prepTags.length > 0);
      return {
        ...m,
        variantsConfig: parsed.config,
        resolvedImage: imageUrl,
        hasCustomizations,
      };
    });
  }, [menuItems]);

  const allCategories = useMemo(() => {
    return ["ALL", ...Array.from(new Set(enrichedMenu.map((m) => m.category || "Mains").filter(Boolean)))];
  }, [enrichedMenu]);

  const filteredMenu = useMemo(() => {
    const q = menuSearch.trim().toLowerCase();
    return enrichedMenu.filter((m) => {
      if (vegOnly && m.is_veg === false) return false;
      if (selectedCategory !== "ALL" && (m.category || "Mains").toLowerCase() !== selectedCategory.toLowerCase()) {
        return false;
      }
      if (q && !m.name.toLowerCase().includes(q) && !(m.category || "").toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [enrichedMenu, menuSearch, selectedCategory, vegOnly]);

  const cartStats = useMemo(() => {
    const totalCount = orderCart.reduce((s, e) => s + e.count, 0);
    const subtotal = orderCart.reduce((s, e) => s + e.unitPrice * e.count, 0);
    const roundItemsForTax = orderCart.map((e) => ({
      item: e.item,
      price: e.unitPrice,
      quantity: e.count,
    }));
    const grandTotal = computeSingleRoundTotal(roundItemsForTax, taxSettings, {
      menuItems,
      isDineIn: true,
    });
    const courseCounts: Record<CaptainCourse, number> = {
      STARTER: 0,
      MAIN: 0,
      BEVERAGE: 0,
      DESSERT: 0,
    };
    orderCart.forEach((e) => {
      courseCounts[e.course] = (courseCounts[e.course] || 0) + e.count;
    });
    const activeCourses = COURSE_LABELS.filter((c) => courseCounts[c.id] > 0)
      .map((c) => `${courseCounts[c.id]} ${c.label}`)
      .join(" · ");

    return {
      totalCount,
      subtotal,
      grandTotal,
      activeCourses,
    };
  }, [orderCart, taxSettings, menuItems]);

  if (!isOpen) return null;

  const openCustomizer = (
    dish: CaptainMenuItem & { variantsConfig: ItemVariantsConfig },
    existingEntry?: CaptainCartEntry
  ) => {
    const vc = dish.variantsConfig;
    const defaultPortion =
      (existingEntry?.portionName
        ? vc.portions.find((p) => p.name === existingEntry.portionName)
        : null) ||
      vc.portions.find((p) => p.isDefault || p.name.toLowerCase() === "full") ||
      vc.portions[0] || {
        name: "Full",
        price: Number(dish.base_price || 0),
        isDefault: true,
      };

    setCustomizingDish({ dish, variants: vc, editCartKey: existingEntry?.cartKey });
    setSelectedPortion(defaultPortion);
    setSelectedAddons(
      existingEntry
        ? existingEntry.addons.map((a) => ({ id: a.name, name: a.name, price: a.price }))
        : []
    );
    setSelectedPrepTags(existingEntry ? existingEntry.prepTags : []);
    setCustomNote(existingEntry ? existingEntry.note : "");
    setCustomCourse(existingEntry ? existingEntry.course : detectCourseFromCategory(dish.category));
  };

  const quickAddSimpleDish = (dish: CaptainMenuItem & { variantsConfig: ItemVariantsConfig; hasCustomizations: boolean }) => {
    if (dish.hasCustomizations) {
      openCustomizer(dish);
      return;
    }
    const course = detectCourseFromCategory(dish.category);
    const unitPrice = Number(dish.base_price || 0);
    const cartKey = buildCartKey({
      dishId: dish.id,
      addons: [],
      prepTags: [],
      note: "",
      course,
    });

    setOrderCart((prev) => {
      const idx = prev.findIndex((c) => c.cartKey === cartKey);
      if (idx >= 0) {
        return prev.map((c, i) => (i === idx ? { ...c, count: c.count + 1 } : c));
      }
      return [
        ...prev,
        {
          cartKey,
          item: dish,
          unitPrice,
          addons: [],
          prepTags: [],
          count: 1,
          course,
          note: "",
        },
      ];
    });
  };

  const handleConfirmCustomization = () => {
    if (!customizingDish) return;
    const { dish, variants, editCartKey } = customizingDish;
    const usePortion = variants.hasPortions && selectedPortion ? selectedPortion : null;
    const baseOrPortionPrice = usePortion ? Number(usePortion.price || 0) : Number(dish.base_price || 0);
    const addonsTotal = selectedAddons.reduce((s, a) => s + Number(a.price || 0), 0);
    const unitPrice = baseOrPortionPrice + addonsTotal;
    const addonsClean = selectedAddons.map((a) => ({ name: a.name, price: Number(a.price || 0) }));
    const nextKey = buildCartKey({
      dishId: dish.id,
      portionName: usePortion?.name,
      addons: addonsClean,
      prepTags: selectedPrepTags,
      note: customNote,
      course: customCourse,
    });

    setOrderCart((prev) => {
      const baseList = editCartKey ? prev.filter((e) => e.cartKey !== editCartKey) : prev;
      const existingIdx = baseList.findIndex((e) => e.cartKey === nextKey);
      const preservedCount = editCartKey
        ? prev.find((e) => e.cartKey === editCartKey)?.count || 1
        : 1;

      if (existingIdx >= 0) {
        return baseList.map((e, i) =>
          i === existingIdx ? { ...e, count: e.count + preservedCount } : e
        );
      }
      return [
        ...baseList,
        {
          cartKey: nextKey,
          item: dish,
          portionName: usePortion?.name,
          unitPrice,
          addons: addonsClean,
          prepTags: selectedPrepTags,
          count: preservedCount,
          course: customCourse,
          note: customNote.trim(),
        },
      ];
    });

    setCustomizingDish(null);
  };

  const updateEntryCount = (cartKey: string, delta: number) => {
    setOrderCart((prev) =>
      prev
        .map((e) => (e.cartKey === cartKey ? { ...e, count: e.count + delta } : e))
        .filter((e) => e.count > 0)
    );
  };

  const updateDishLatestCount = (dishId: string, delta: number) => {
    setOrderCart((prev) => {
      const matches = prev.filter((e) => e.item.id === dishId);
      if (matches.length === 0) return prev;
      const target = matches[matches.length - 1];
      return prev
        .map((e) => (e.cartKey === target.cartKey ? { ...e, count: e.count + delta } : e))
        .filter((e) => e.count > 0);
    });
  };

  const updateEntryCourse = (cartKey: string, course: CaptainCourse) => {
    setOrderCart((prev) => prev.map((e) => (e.cartKey === cartKey ? { ...e, course } : e)));
  };

  const updateEntryNote = (cartKey: string, note: string) => {
    setOrderCart((prev) => prev.map((e) => (e.cartKey === cartKey ? { ...e, note } : e)));
  };

  const availablePrepTags = customizingDish
    ? Array.from(
        new Set([...(customizingDish.variants.prepTags || []), ...COMMON_PREP_TAGS])
      ).slice(0, 10)
    : COMMON_PREP_TAGS;

  const guestSummaryChip = guestName.trim()
    ? `${guestName.trim()} · ${guestPax} Pax`
    : `${isOccupied ? "Guest Info" : "+ Guest"} · ${guestPax} Pax`;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg bg-white rounded-t-3xl sm:rounded-3xl h-[93vh] sm:h-[88vh] flex flex-col shadow-2xl overflow-hidden animate-in slide-in-from-bottom sm:zoom-in-95 duration-250 relative"
      >
        {/* Drag Handle Bar for mobile */}
        <div className="w-full flex justify-center pt-2.5 pb-0.5 sm:hidden shrink-0">
          <div className="w-10 h-1 rounded-full bg-zinc-300" />
        </div>

        {/* Compact Header + Collapsible Guest Toggle */}
        <div className="px-4 py-2.5 border-b border-zinc-100 flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="text-[16.5px] font-black text-zinc-900 tracking-tight truncate">
                {tableName}
              </h3>
              <button
                type="button"
                onClick={() => setShowGuestDrawer((v) => !v)}
                className={`px-2.5 py-1 rounded-full text-[11px] font-bold flex items-center gap-1 border transition-colors cursor-pointer shrink-0 ${
                  showGuestDrawer || guestName.trim() || guestPhone.trim() || guestNote.trim()
                    ? "bg-[#E46254]/10 text-[#E46254] border-[#E46254]/30"
                    : "bg-zinc-100 text-zinc-600 border-zinc-200/70 hover:bg-zinc-200/60"
                }`}
              >
                <Users size={11} />
                <span className="truncate max-w-[130px]">{guestSummaryChip}</span>
                {showGuestDrawer ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
              </button>
            </div>
            <p className="text-[11px] text-zinc-400 font-medium mt-0.5">
              Tap dishes to add · Instant KOT sync
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-zinc-100 text-zinc-500 hover:text-zinc-800 flex items-center justify-center transition-colors cursor-pointer active:scale-95 shrink-0"
          >
            <X size={16} />
          </button>
        </div>

        {/* Collapsible Guest Profile Drawer (Hidden by default so dishes take the screen!) */}
        {showGuestDrawer && (
          <div className="p-3 bg-zinc-50 border-b border-zinc-200/80 space-y-2 shrink-0 animate-in fade-in duration-150">
            <div className="grid grid-cols-2 gap-2">
              <div className="relative">
                <User size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-400" />
                <input
                  type="text"
                  value={guestName}
                  onChange={(e) => setGuestName(e.target.value)}
                  placeholder="Guest name (optional)"
                  className="w-full pl-8 pr-2.5 py-1.5 rounded-xl bg-white border border-zinc-200 text-[12px] font-medium placeholder-zinc-400 focus:outline-none focus:border-[#E46254]"
                />
              </div>
              <div className="relative">
                <Phone size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-400" />
                <input
                  type="tel"
                  value={guestPhone}
                  onChange={(e) => setGuestPhone(e.target.value)}
                  placeholder="Phone / WhatsApp"
                  className="w-full pl-8 pr-2.5 py-1.5 rounded-xl bg-white border border-zinc-200 text-[12px] font-medium placeholder-zinc-400 focus:outline-none focus:border-[#E46254]"
                />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <input
                type="text"
                value={guestNote}
                onChange={(e) => setGuestNote(e.target.value)}
                placeholder="Table allergies / note..."
                className="col-span-2 px-2.5 py-1.5 rounded-xl bg-white border border-zinc-200 text-[11.5px] font-medium placeholder-zinc-400 focus:outline-none focus:border-[#E46254]"
              />
              <select
                value={guestPax}
                onChange={(e) => setGuestPax(e.target.value)}
                className="px-2 py-1.5 rounded-xl bg-white border border-zinc-200 text-[11.5px] font-semibold text-zinc-700 focus:outline-none focus:border-[#E46254]"
              >
                <option value="1">1 Guest</option>
                <option value="2">2 Guests</option>
                <option value="3">3 Guests</option>
                <option value="4">4 Guests</option>
                <option value="5">5 Guests</option>
                <option value="6">6+ Guests</option>
              </select>
            </div>
          </div>
        )}

        {/* Search + Veg Filter + Category Tabs */}
        <div className="px-3.5 pt-2.5 pb-2 border-b border-zinc-100 bg-white space-y-2 shrink-0">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
              <input
                type="text"
                value={menuSearch}
                onChange={(e) => setMenuSearch(e.target.value)}
                placeholder="Search dish or category..."
                className="w-full pl-9 pr-8 py-2 rounded-xl bg-zinc-50 border border-zinc-200 text-[13px] focus:outline-none focus:border-[#E46254] font-medium"
              />
              {menuSearch && (
                <button
                  type="button"
                  onClick={() => setMenuSearch("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700 cursor-pointer"
                >
                  <X size={14} />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => setVegOnly((v) => !v)}
              className={`px-3 py-2 rounded-xl text-[11.5px] font-bold border flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
                vegOnly
                  ? "bg-emerald-50 text-emerald-800 border-emerald-300"
                  : "bg-zinc-50 text-zinc-600 border-zinc-200 hover:bg-zinc-100"
              }`}
            >
              <span className="w-2.5 h-2.5 rounded-xs border border-emerald-600 flex items-center justify-center">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
              </span>
              <span>Veg</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {allCategories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`px-3 py-1 rounded-xl text-[11.5px] font-bold transition-all cursor-pointer shrink-0 active:scale-95 ${
                  selectedCategory === cat
                    ? "bg-zinc-900 text-white shadow-2xs"
                    : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200/70"
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        {/* Menu List (Clean, Scannable, Zero Visual Clutter) */}
        <div className="flex-1 overflow-y-auto px-3.5 py-2.5 space-y-2 slim-scrollbar bg-[#FAFAFB]">
          {filteredMenu.length === 0 ? (
            <div className="py-16 text-center text-zinc-400">
              <p className="text-[13.5px] font-semibold text-zinc-600">No dishes match your filter</p>
              <p className="text-[11.5px] mt-1">Try clearing search or switching category</p>
            </div>
          ) : (
            filteredMenu.map((dish) => {
              const dishEntries = orderCart.filter((e) => e.item.id === dish.id);
              const totalDishCount = dishEntries.reduce((s, e) => s + e.count, 0);
              const minPortionPrice =
                dish.variantsConfig.hasPortions && dish.variantsConfig.portions.length > 0
                  ? Math.min(...dish.variantsConfig.portions.map((p) => Number(p.price || 0)))
                  : Number(dish.base_price || 0);

              return (
                <div
                  key={dish.id}
                  className={`p-3 rounded-2xl border bg-white transition-all ${
                    totalDishCount > 0
                      ? "border-[#E46254]/50 ring-1 ring-[#E46254]/15 shadow-2xs"
                      : "border-zinc-200/80"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2.5">
                    <div
                      onClick={() => (dish.hasCustomizations ? openCustomizer(dish) : quickAddSimpleDish(dish))}
                      className="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer"
                    >
                      {dish.resolvedImage && (
                        <img
                          src={getOptimizedImageUrl(dish.resolvedImage, 160)}
                          alt={dish.name}
                          loading="lazy"
                          className="w-11 h-11 rounded-xl object-cover border border-zinc-200/80 shrink-0 bg-zinc-50"
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`w-3 h-3 rounded-xs border flex items-center justify-center shrink-0 ${
                              dish.is_veg === false ? "border-rose-600" : "border-emerald-600"
                            }`}
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${
                                dish.is_veg === false ? "bg-rose-600" : "bg-emerald-600"
                              }`}
                            />
                          </span>
                          <h4 className="text-[13.5px] font-bold text-zinc-900 truncate">
                            {dish.name}
                          </h4>
                        </div>

                        <div className="flex items-center gap-2 mt-0.5">
                          <span className="text-[12.5px] font-extrabold text-zinc-900 tabular-nums">
                            {dish.variantsConfig.hasPortions ? `From ₹${minPortionPrice}` : `₹${dish.base_price}`}
                          </span>
                          {dish.hasCustomizations && (
                            <span className="text-[10px] font-semibold text-zinc-400">
                              · {dish.variantsConfig.hasPortions ? "Portions" : "Custom"}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {totalDishCount > 0 ? (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => openCustomizer(dish, dishEntries.length === 1 ? dishEntries[0] : undefined)}
                          title="Customize / Add Note"
                          className="w-8 h-8 rounded-xl bg-zinc-50 hover:bg-zinc-100 text-zinc-500 border border-zinc-200 flex items-center justify-center cursor-pointer"
                        >
                          <SlidersHorizontal size={13} />
                        </button>
                        <div className="flex items-center gap-1.5 bg-zinc-100 p-1 rounded-xl">
                          <button
                            type="button"
                            onClick={() => updateDishLatestCount(dish.id, -1)}
                            className="w-7 h-7 rounded-lg bg-white text-zinc-800 font-black flex items-center justify-center shadow-2xs cursor-pointer active:scale-90"
                          >
                            <Minus size={13} />
                          </button>
                          <span className="text-[13px] font-black text-zinc-900 w-5 text-center tabular-nums">
                            {totalDishCount}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              dish.hasCustomizations ? openCustomizer(dish) : updateDishLatestCount(dish.id, 1)
                            }
                            className="w-7 h-7 rounded-lg bg-[#E46254] text-white font-black flex items-center justify-center shadow-2xs cursor-pointer active:scale-90"
                          >
                            <Plus size={13} />
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => quickAddSimpleDish(dish)}
                        className="px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-[#E46254] text-white font-bold text-[12px] transition-colors cursor-pointer shrink-0 active:scale-95 flex items-center gap-1"
                      >
                        <Plus size={13} strokeWidth={2.5} />
                        <span>Add</span>
                      </button>
                    )}
                  </div>

                  {/* Subtle summary tags for configured rows already in cart */}
                  {dishEntries.length > 0 &&
                    dishEntries.some((e) => e.portionName || e.addons.length > 0 || e.prepTags.length > 0 || e.note) && (
                      <div className="mt-2 pt-2 border-t border-zinc-100 space-y-1">
                        {dishEntries.map((entry) => (
                          <div
                            key={entry.cartKey}
                            className="flex items-center justify-between text-[11px] text-zinc-600 bg-zinc-50 px-2.5 py-1 rounded-lg"
                          >
                            <span className="truncate pr-2">
                              <strong>{entry.count}×</strong>{" "}
                              {[
                                entry.portionName,
                                entry.addons.map((a) => `+${a.name}`).join(", "),
                                entry.prepTags.join(", "),
                                entry.note,
                              ]
                                .filter(Boolean)
                                .join(" · ") || "Standard"}
                            </span>
                            <button
                              type="button"
                              onClick={() => openCustomizer(dish, entry)}
                              className="text-[10.5px] font-bold text-[#E46254] shrink-0 cursor-pointer"
                            >
                              Edit
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                </div>
              );
            })
          )}
        </div>

        {/* Sticky Cart Footer */}
        {orderCart.length > 0 && (
          <div className="p-3.5 border-t border-zinc-200 bg-white space-y-2.5 shadow-[0_-6px_24px_rgba(0,0,0,0.06)] shrink-0">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setShowCartReview(true)}
                className="flex items-center gap-2 text-left cursor-pointer group"
              >
                <span className="px-2 py-1 rounded-lg bg-zinc-100 group-hover:bg-zinc-200 text-zinc-800 text-[11.5px] font-bold flex items-center gap-1">
                  <span>Review ({cartStats.totalCount})</span>
                  <ChevronUp size={13} />
                </span>
                <span className="text-[11px] text-zinc-500 font-medium truncate max-w-[165px]">
                  {cartStats.activeCourses || "Ready to fire"}
                </span>
              </button>

              <div className="text-right shrink-0">
                <span className="font-black text-zinc-950 text-[18px] tabular-nums block leading-none">
                  ₹{cartStats.grandTotal.toFixed(0)}
                </span>
                {cartStats.grandTotal !== cartStats.subtotal && (
                  <span className="text-[10px] text-zinc-400 font-medium">incl. tax</span>
                )}
              </div>
            </div>

            <button
              type="button"
              disabled={submitting}
              onClick={() => onSubmitOrder(orderCart)}
              className="w-full py-3.5 px-4 rounded-2xl bg-[#E46254] hover:bg-[#d04e41] active:bg-[#c23b2e] text-white font-black text-[14.5px] flex items-center justify-center gap-2 transition-all cursor-pointer shadow-md active:scale-95 disabled:opacity-50"
            >
              {submitting ? (
                <Loader2 size={18} className="animate-spin" />
              ) : (
                <span>Send KOT ({cartStats.totalCount} {cartStats.totalCount === 1 ? "item" : "items"})</span>
              )}
            </button>
          </div>
        )}

        {/* ── INNER SHEET A: PORTION / ADD-ONS / NOTE CUSTOMIZER ── */}
        {customizingDish && (
          <div
            onClick={() => setCustomizingDish(null)}
            className="absolute inset-0 z-20 bg-black/50 backdrop-blur-[1px] flex items-end justify-center animate-in fade-in duration-150"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full bg-white rounded-t-3xl max-h-[82vh] flex flex-col shadow-2xl border-t border-zinc-200 animate-in slide-in-from-bottom duration-200"
            >
              <div className="px-5 py-3.5 border-b border-zinc-100 flex items-center justify-between">
                <div>
                  <h4 className="text-[15.5px] font-black text-zinc-900">
                    {customizingDish.dish.name}
                  </h4>
                  <p className="text-[11px] text-zinc-400 font-medium">
                    Choose portion, add-ons, course & kitchen note
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCustomizingDish(null)}
                  className="w-8 h-8 rounded-full bg-zinc-100 text-zinc-500 flex items-center justify-center cursor-pointer"
                >
                  <X size={15} />
                </button>
              </div>

              <div className="p-4 overflow-y-auto space-y-4 slim-scrollbar flex-1">
                {/* Portions */}
                {customizingDish.variants.hasPortions && customizingDish.variants.portions.length > 0 && (
                  <div className="space-y-2">
                    <span className="text-[10.5px] font-bold uppercase tracking-wider text-zinc-400 block">
                      Portion Size
                    </span>
                    <div className="grid grid-cols-2 gap-2">
                      {customizingDish.variants.portions.map((p) => {
                        const active = selectedPortion?.name === p.name;
                        return (
                          <button
                            key={p.name}
                            type="button"
                            onClick={() => setSelectedPortion(p)}
                            className={`p-2.5 rounded-xl border text-left flex items-center justify-between cursor-pointer transition-all ${
                              active
                                ? "bg-zinc-900 text-white border-zinc-900 shadow-2xs"
                                : "bg-zinc-50 text-zinc-800 border-zinc-200 hover:bg-zinc-100"
                            }`}
                          >
                            <span className="text-[12.5px] font-bold">{p.name}</span>
                            <span className="text-[12.5px] font-extrabold tabular-nums">₹{p.price}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Add-ons */}
                {customizingDish.variants.hasAddons && customizingDish.variants.addons.length > 0 && (
                  <div className="space-y-2">
                    <span className="text-[10.5px] font-bold uppercase tracking-wider text-zinc-400 block">
                      Add-Ons (Optional)
                    </span>
                    <div className="space-y-1.5">
                      {customizingDish.variants.addons.map((addon) => {
                        const isSelected = selectedAddons.some((a) => a.name === addon.name);
                        return (
                          <button
                            key={addon.id || addon.name}
                            type="button"
                            onClick={() =>
                              setSelectedAddons((prev) =>
                                isSelected
                                  ? prev.filter((a) => a.name !== addon.name)
                                  : [...prev, addon]
                              )
                            }
                            className={`w-full p-2.5 rounded-xl border flex items-center justify-between text-[12.5px] cursor-pointer transition-colors ${
                              isSelected
                                ? "bg-[#E46254]/10 border-[#E46254]/40 text-zinc-900 font-bold"
                                : "bg-white border-zinc-200 text-zinc-700 font-medium"
                            }`}
                          >
                            <div className="flex items-center gap-2">
                              <span
                                className={`w-4 h-4 rounded-md flex items-center justify-center border ${
                                  isSelected
                                    ? "bg-[#E46254] border-[#E46254] text-white"
                                    : "border-zinc-300 bg-white"
                                }`}
                              >
                                {isSelected && <Check size={11} strokeWidth={3} />}
                              </span>
                              <span>{addon.name}</span>
                            </div>
                            <span className="font-bold tabular-nums">+₹{addon.price}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Course Routing */}
                <div className="space-y-2">
                  <span className="text-[10.5px] font-bold uppercase tracking-wider text-zinc-400 block">
                    Course Routing
                  </span>
                  <div className="grid grid-cols-4 gap-1.5">
                    {COURSE_LABELS.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setCustomCourse(c.id)}
                        className={`py-2 rounded-xl text-[11.5px] font-bold border cursor-pointer transition-all ${
                          customCourse === c.id
                            ? "bg-zinc-900 text-white border-zinc-900"
                            : "bg-zinc-50 text-zinc-600 border-zinc-200 hover:bg-zinc-100"
                        }`}
                      >
                        {c.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Quick Prep Tags */}
                <div className="space-y-2">
                  <span className="text-[10.5px] font-bold uppercase tracking-wider text-zinc-400 flex items-center gap-1">
                    <Sparkles size={11} /> Quick Kitchen Tags
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {availablePrepTags.map((tag) => {
                      const active = selectedPrepTags.includes(tag);
                      return (
                        <button
                          key={tag}
                          type="button"
                          onClick={() =>
                            setSelectedPrepTags((prev) =>
                              active ? prev.filter((t) => t !== tag) : [...prev, tag]
                            )
                          }
                          className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border cursor-pointer transition-colors ${
                            active
                              ? "bg-[#E46254] text-white border-[#E46254]"
                              : "bg-zinc-50 text-zinc-600 border-zinc-200 hover:bg-zinc-100"
                          }`}
                        >
                          {tag}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Custom Kitchen Note */}
                <div className="space-y-1.5">
                  <span className="text-[10.5px] font-bold uppercase tracking-wider text-zinc-400 flex items-center gap-1">
                    <FileText size={11} /> Special Kitchen Note
                  </span>
                  <input
                    type="text"
                    value={customNote}
                    onChange={(e) => setCustomNote(e.target.value)}
                    placeholder="e.g. Serve hot with extra green chutney..."
                    className="w-full px-3 py-2 rounded-xl bg-zinc-50 border border-zinc-200 text-[12.5px] focus:outline-none focus:border-[#E46254]"
                  />
                </div>
              </div>

              <div className="p-4 border-t border-zinc-100 bg-white">
                <button
                  type="button"
                  onClick={handleConfirmCustomization}
                  className="w-full py-3.5 rounded-2xl bg-[#E46254] hover:bg-[#d04e41] text-white font-black text-[14px] flex items-center justify-center gap-2 cursor-pointer shadow-md active:scale-95"
                >
                  <span>
                    {customizingDish.editCartKey ? "Update Item" : "Add to KOT"} · ₹
                    {(
                      (customizingDish.variants.hasPortions && selectedPortion
                        ? Number(selectedPortion.price || 0)
                        : Number(customizingDish.dish.base_price || 0)) +
                      selectedAddons.reduce((s, a) => s + Number(a.price || 0), 0)
                    ).toFixed(0)}
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ── INNER SHEET B: REVIEW KOT CART BEFORE FIRING ── */}
        {showCartReview && (
          <div
            onClick={() => setShowCartReview(false)}
            className="absolute inset-0 z-20 bg-black/50 backdrop-blur-[1px] flex items-end justify-center animate-in fade-in duration-150"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full bg-white rounded-t-3xl max-h-[82vh] flex flex-col shadow-2xl border-t border-zinc-200 animate-in slide-in-from-bottom duration-200"
            >
              <div className="px-5 py-3.5 border-b border-zinc-100 flex items-center justify-between">
                <div>
                  <h4 className="text-[15.5px] font-black text-zinc-900">
                    Review KOT · {tableName}
                  </h4>
                  <p className="text-[11px] text-zinc-400 font-medium">
                    {cartStats.totalCount} items · Edit course, notes, or quantities
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCartReview(false)}
                  className="w-8 h-8 rounded-full bg-zinc-100 text-zinc-500 flex items-center justify-center cursor-pointer"
                >
                  <X size={15} />
                </button>
              </div>

              <div className="p-4 overflow-y-auto space-y-2.5 slim-scrollbar flex-1 bg-[#FAFAFB]">
                {orderCart.map((entry) => (
                  <div
                    key={entry.cartKey}
                    className="p-3 rounded-2xl bg-white border border-zinc-200/80 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h5 className="text-[13.5px] font-bold text-zinc-900">
                          {entry.item.name}
                          {entry.portionName && entry.portionName.toLowerCase() !== "full"
                            ? ` (${entry.portionName})`
                            : ""}
                        </h5>
                        {(entry.addons.length > 0 || entry.prepTags.length > 0) && (
                          <p className="text-[11px] text-zinc-500 mt-0.5">
                            {[
                              entry.addons.map((a) => `+${a.name}`).join(", "),
                              entry.prepTags.join(", "),
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-[13px] font-extrabold text-zinc-900 tabular-nums">
                          ₹{(entry.unitPrice * entry.count).toFixed(0)}
                        </span>
                        <button
                          type="button"
                          onClick={() => updateEntryCount(entry.cartKey, -entry.count)}
                          className="text-zinc-400 hover:text-rose-600 cursor-pointer"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1">
                      <div className="flex items-center gap-1">
                        {COURSE_LABELS.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => updateEntryCourse(entry.cartKey, c.id)}
                            className={`px-2 py-0.5 rounded-lg text-[10px] font-bold cursor-pointer ${
                              entry.course === c.id
                                ? "bg-zinc-900 text-white"
                                : "bg-zinc-100 text-zinc-500"
                            }`}
                          >
                            {c.label}
                          </button>
                        ))}
                      </div>

                      <div className="flex items-center gap-1.5 bg-zinc-100 p-0.5 rounded-xl">
                        <button
                          type="button"
                          onClick={() => updateEntryCount(entry.cartKey, -1)}
                          className="w-6 h-6 rounded-lg bg-white text-zinc-800 font-black flex items-center justify-center shadow-2xs cursor-pointer"
                        >
                          <Minus size={12} />
                        </button>
                        <span className="text-[12px] font-black text-zinc-900 w-5 text-center tabular-nums">
                          {entry.count}
                        </span>
                        <button
                          type="button"
                          onClick={() => updateEntryCount(entry.cartKey, 1)}
                          className="w-6 h-6 rounded-lg bg-[#E46254] text-white font-black flex items-center justify-center shadow-2xs cursor-pointer"
                        >
                          <Plus size={12} />
                        </button>
                      </div>
                    </div>

                    <input
                      type="text"
                      value={entry.note}
                      onChange={(e) => updateEntryNote(entry.cartKey, e.target.value)}
                      placeholder="Kitchen note (optional)..."
                      className="w-full px-2.5 py-1.5 rounded-lg bg-zinc-50 border border-zinc-200 text-[11.5px] focus:outline-none focus:border-[#E46254]"
                    />
                  </div>
                ))}
              </div>

              <div className="p-4 border-t border-zinc-200 bg-white space-y-2.5">
                <div className="flex items-center justify-between text-[12.5px] text-zinc-500">
                  <span>Estimated Total {cartStats.grandTotal !== cartStats.subtotal ? "(incl. GST)" : ""}</span>
                  <span className="text-[17px] font-black text-zinc-950 tabular-nums">
                    ₹{cartStats.grandTotal.toFixed(0)}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={submitting || orderCart.length === 0}
                  onClick={() => onSubmitOrder(orderCart)}
                  className="w-full py-3.5 rounded-2xl bg-[#E46254] hover:bg-[#d04e41] text-white font-black text-[14.5px] flex items-center justify-center gap-2 cursor-pointer shadow-md active:scale-95 disabled:opacity-50"
                >
                  {submitting ? (
                    <Loader2 size={18} className="animate-spin" />
                  ) : (
                    <span>Send KOT to Kitchen ({cartStats.totalCount} items)</span>
                  )}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
