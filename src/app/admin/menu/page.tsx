"use client";

import React, { useEffect, useMemo, useState } from "react";
import { createClient } from "@/utils/supabase/client";
import { formatInr, patchRestaurantBgConfig, resolveOwnerSessionAndRestaurant } from "@/utils/adminConfig";
import {
  buildTaggedDescription,
  extractDishImageUrl,
  extractVariantsFromDescription,
  getDefaultVariantsConfig,
  ItemVariantsConfig,
} from "@/utils/menuItemVariants";
import { getOptimizedImageUrl, uploadDishImageToImageKit } from "@/utils/imagekitUpload";
import {
  appendCatalogMetaTag,
  DAYPART_SCHEDULES,
  DaypartId,
  extractCatalogMeta,
  parseMenuCsv,
  serializeMenuToCsv,
} from "@/utils/menuCatalogMeta";
import { Download, ImagePlus, Loader2, Plus, Search, Trash2, Upload, Edit2, X, Check } from "lucide-react";

interface MenuRow {
  id: string;
  restaurant_id: string;
  name: string;
  category: string;
  base_price: number;
  is_veg: boolean;
  is_available: boolean;
  description?: string;
  img_url?: string | null;
  cost_price?: number | null;
}

export default function AdminMenuPage() {
  const supabase = createClient();
  const [restaurantId, setRestaurantId] = useState<string>("");
  const [items, setItems] = useState<MenuRow[]>([]);
  const [itemCosts, setItemCosts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("ALL");
  const [dietFilter, setDietFilter] = useState<"ALL" | "VEG" | "NON_VEG">("ALL");

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingVariants, setEditingVariants] = useState<ItemVariantsConfig | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [formError, setFormError] = useState("");
  const [form, setForm] = useState({
    name: "",
    category: "Main Course",
    base_price: "",
    takeaway_price: "",
    gst_rate: "",
    hsn_code: "996331",
    dayparts: [] as DaypartId[],
    cost_price: "",
    is_veg: true,
    is_available: true,
    description: "",
    img_url: "",
  });

  // Bulk CSV Import State
  const [csvModalOpen, setCsvModalOpen] = useState(false);
  const [csvPreviewText, setCsvPreviewText] = useState("");
  const [importingCsv, setImportingCsv] = useState(false);
  const [csvFeedback, setCsvFeedback] = useState("");

  const loadMenu = async (restId: string, bgCosts?: Record<string, number>) => {
    setLoadError("");
    const { data, error } = await supabase
      .from("menu_items_v2")
      .select("id, restaurant_id, name, category, base_price, is_veg, is_available, description")
      .eq("restaurant_id", restId)
      .order("category")
      .order("name");

    if (error) {
      setLoadError(error.message || "Failed to load menu items.");
      return;
    }

    const mergedCosts: Record<string, number> = { ...(bgCosts || {}) };
    try {
      const { data: costRows, error: costErr } = await supabase
        .from("menu_items_v2")
        .select("name, cost_price")
        .eq("restaurant_id", restId);
      if (!costErr && costRows) {
        costRows.forEach((cr: any) => {
          const val = Number(cr.cost_price);
          if (cr.name && !Number.isNaN(val) && val > 0) mergedCosts[String(cr.name).toLowerCase()] = val;
        });
      }
    } catch {}

    setItemCosts(mergedCosts);
    const hydrated: MenuRow[] = ((data as any[]) || []).map((row) => ({
      ...row,
      img_url: row.img_url || row.image_url || extractDishImageUrl(row.description) || null,
    }));
    setItems(hydrated);
  };

  useEffect(() => {
    const init = async () => {
      const { restaurantId: restId, restaurant } = await resolveOwnerSessionAndRestaurant(supabase);
      if (restId) {
        setRestaurantId(restId);
        let parsedCosts: Record<string, number> = {};
        try {
          const parsedBg =
            typeof restaurant?.bg_image === "string" ? JSON.parse(restaurant.bg_image) : restaurant?.bg_image;
          if (parsedBg?.itemCosts && typeof parsedBg.itemCosts === "object") {
            parsedCosts = parsedBg.itemCosts;
          }
        } catch {}
        await loadMenu(restId, parsedCosts);
      }
      setLoading(false);
    };
    init();
  }, []);

  const categories = useMemo(() => {
    const set = new Set<string>();
    items.forEach((i) => {
      if (i.category) set.add(i.category);
    });
    return ["ALL", ...Array.from(set).sort()];
  }, [items]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((it) => {
      const matchSearch = !q || it.name.toLowerCase().includes(q) || (it.category || "").toLowerCase().includes(q);
      const matchCat = categoryFilter === "ALL" || it.category === categoryFilter;
      const matchDiet =
        dietFilter === "ALL" || (dietFilter === "VEG" ? it.is_veg : !it.is_veg);
      return matchSearch && matchCat && matchDiet;
    });
  }, [items, search, categoryFilter, dietFilter]);

  const openCreate = () => {
    setEditingId(null);
    setEditingVariants(null);
    setFormError("");
    setForm({
      name: "",
      category: "Main Course",
      base_price: "",
      takeaway_price: "",
      gst_rate: "",
      hsn_code: "996331",
      dayparts: [],
      cost_price: "",
      is_veg: true,
      is_available: true,
      description: "",
      img_url: "",
    });
    setModalOpen(true);
  };

  const openEdit = (row: MenuRow) => {
    setEditingId(row.id);
    setFormError("");
    const existingCost = itemCosts[(row.name || "").toLowerCase()];
    const { cleanDescription, config } = extractVariantsFromDescription(row.description, Number(row.base_price ?? 0));
    const { meta } = extractCatalogMeta(row as any);
    setEditingVariants(config);
    setForm({
      name: row.name || "",
      category: row.category || "Main Course",
      base_price: String(row.base_price ?? 0),
      takeaway_price: meta.takeawayPrice ? String(meta.takeawayPrice) : "",
      gst_rate: meta.gstRate !== null && meta.gstRate !== undefined ? String(meta.gstRate) : "",
      hsn_code: meta.hsnCode || "996331",
      dayparts: meta.dayparts || [],
      cost_price: existingCost ? String(existingCost) : "",
      is_veg: row.is_veg !== false,
      is_available: row.is_available !== false,
      description: cleanDescription,
      img_url: row.img_url || extractDishImageUrl(row.description) || "",
    });
    setModalOpen(true);
  };

  const handleDishImageUpload = async (file?: File | null) => {
    if (!file) return;
    setFormError("");
    setUploadingPhoto(true);
    try {
      const { url } = await uploadDishImageToImageKit(file, restaurantId);
      setForm((s) => ({ ...s, img_url: url }));
    } catch (err: any) {
      setFormError(err?.message || "Failed to upload photo to ImageKit.");
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleDishPhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    await handleDishImageUpload(file);
  };

  const handleSaveDish = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError("");

    let activeRestId = restaurantId;
    if (!activeRestId) {
      const resolved = await resolveOwnerSessionAndRestaurant(supabase);
      if (resolved.restaurantId) {
        activeRestId = resolved.restaurantId;
        setRestaurantId(activeRestId);
      }
    }
    if (!activeRestId) {
      setFormError("Restaurant session not found. Please reload or sign in again.");
      return;
    }

    const priceNum = Number(form.base_price);
    if (!form.name.trim() || Number.isNaN(priceNum) || priceNum < 0) {
      setFormError("Enter a valid dish name and price.");
      return;
    }

    const costNum = form.cost_price.trim() ? Number(form.cost_price) : null;
    if (costNum !== null && (Number.isNaN(costNum) || costNum < 0)) {
      setFormError("Enter a valid making cost (or leave blank).");
      return;
    }

    setSaving(true);
    try {
      const variantsToKeep = editingVariants || getDefaultVariantsConfig(priceNum);
      const takeawayNum = form.takeaway_price.trim() ? Number(form.takeaway_price) : null;
      const gstNum = form.gst_rate.trim() !== "" ? Number(form.gst_rate) : null;
      const taggedVariantsDesc = buildTaggedDescription(
        form.description.trim(),
        variantsToKeep,
        activeRestId,
        form.img_url.trim() || null
      );
      const taggedDesc = appendCatalogMetaTag(taggedVariantsDesc, {
        takeawayPrice: takeawayNum && !Number.isNaN(takeawayNum) ? takeawayNum : null,
        gstRate: gstNum !== null && !Number.isNaN(gstNum) ? gstNum : null,
        hsnCode: form.hsn_code.trim() || "996331",
        dayparts: form.dayparts,
      });
      const payload = {
        restaurant_id: activeRestId,
        name: form.name.trim(),
        category: form.category.trim() || "Main Course",
        base_price: priceNum,
        is_veg: Boolean(form.is_veg),
        is_available: Boolean(form.is_available),
        description: taggedDesc || null,
      };

      if (editingId) {
        const { error } = await supabase
          .from("menu_items_v2")
          .update(payload)
          .eq("id", editingId)
          .eq("restaurant_id", activeRestId);
        if (error) throw error;
      } else {
        const { error } = await supabase.from("menu_items_v2").insert(payload);
        if (error) throw error;
      }

      // Sync optional v2 structured columns silently if SQL migration was applied
      try {
        await supabase
          .from("menu_items_v2")
          .update({
            takeaway_price: takeawayNum && !Number.isNaN(takeawayNum) ? takeawayNum : null,
            gst_rate: gstNum !== null && !Number.isNaN(gstNum) ? gstNum : null,
            hsn_code: form.hsn_code.trim() || "996331",
            daypart_tags: form.dayparts,
          })
          .eq("restaurant_id", activeRestId)
          .eq("name", form.name.trim());
      } catch {}

      // Persist optional Making Cost cleanly in bg_image (immediate) + cost_price column if migrated
      const nextCosts = { ...itemCosts };
      if (costNum !== null && costNum > 0) {
        nextCosts[form.name.trim().toLowerCase()] = costNum;
      } else {
        delete nextCosts[form.name.trim().toLowerCase()];
      }
      await patchRestaurantBgConfig(supabase, activeRestId, { itemCosts: nextCosts });
      try {
        await supabase
          .from("menu_items_v2")
          .update({ cost_price: costNum })
          .eq("restaurant_id", activeRestId)
          .eq("name", form.name.trim());
      } catch {}

      await loadMenu(activeRestId, nextCosts);
      setModalOpen(false);
    } catch (err: any) {
      setFormError(err?.message || "Failed to save dish.");
    } finally {
      setSaving(false);
    }
  };

  const handleToggleAvailable = async (row: MenuRow) => {
    const nextAvail = !row.is_available;
    setItems((prev) => prev.map((it) => (it.id === row.id ? { ...it, is_available: nextAvail } : it)));
    const { error } = await supabase
      .from("menu_items_v2")
      .update({ is_available: nextAvail })
      .eq("id", row.id)
      .eq("restaurant_id", restaurantId);
    if (error) {
      setItems((prev) => prev.map((it) => (it.id === row.id ? { ...it, is_available: row.is_available } : it)));
    }
  };

  const handleDeleteDish = async (row: MenuRow) => {
    if (!confirm(`Delete "${row.name}" from your menu?`)) return;
    const { error } = await supabase
      .from("menu_items_v2")
      .delete()
      .eq("id", row.id)
      .eq("restaurant_id", restaurantId);
    if (!error) {
      setItems((prev) => prev.filter((it) => it.id !== row.id));
    }
  };

  if (loading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center text-zinc-400">
        <Loader2 className="animate-spin" size={26} />
      </div>
    );
  }

  return (
    <div className="px-4 sm:px-7 py-6 max-w-6xl mx-auto space-y-5">
      {/* CSV Import / Export Bar */}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          onClick={() => {
            const csv = serializeMenuToCsv(items);
            const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = "tabletapy-menu-export.csv";
            a.click();
            URL.revokeObjectURL(url);
          }}
          className="px-3 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-700 inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Download size={13.5} />
          <span>Export CSV</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setCsvFeedback("");
            setCsvModalOpen(true);
          }}
          className="px-3 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-700 inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Upload size={13.5} />
          <span>Bulk CSV Import</span>
        </button>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 flex-1">
          <div className="relative flex-1 max-w-sm">
            <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search dishes or categories..."
              className="w-full bg-white border border-zinc-200 rounded-xl pl-9 pr-3 py-2 text-[13px] outline-none focus:border-[#E46254]"
            />
          </div>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="bg-white border border-zinc-200 rounded-xl px-3 py-2 text-[12.5px] font-medium text-zinc-700 outline-none"
          >
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat === "ALL" ? "All Categories" : cat}
              </option>
            ))}
          </select>
          <div className="hidden sm:inline-flex p-1 bg-white border border-zinc-200 rounded-xl">
            {(["ALL", "VEG", "NON_VEG"] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDietFilter(d)}
                className={`px-2.5 py-1 rounded-lg text-[11.5px] font-semibold cursor-pointer ${
                  dietFilter === d ? "bg-zinc-900 text-white" : "text-zinc-500"
                }`}
              >
                {d === "ALL" ? "All" : d === "VEG" ? "Veg" : "Non-Veg"}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={openCreate}
          className="px-4 py-2.5 rounded-xl bg-[#E46254] hover:bg-[#d55446] text-white text-[13px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
        >
          <Plus size={15} />
          <span>Add Dish</span>
        </button>
      </div>

      <div className="bg-white border border-zinc-200/80 rounded-2xl overflow-hidden shadow-2xs">
        {loadError && (
          <div className="px-4 py-3 bg-rose-50 border-b border-rose-200 text-xs font-semibold text-rose-700">
            Could not load menu items: {loadError}
          </div>
        )}
        {filtered.length === 0 ? (
          <div className="p-10 text-center text-sm text-zinc-500">
            No dishes found. Click <strong>Add Dish</strong> to build your menu.
          </div>
        ) : (
          <div className="divide-y divide-zinc-100">
            {filtered.map((dish) => (
              <div
                key={dish.id}
                className="px-4 sm:px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-zinc-50/60 transition-colors"
              >
                <div className="min-w-0 flex items-center gap-3">
                  {dish.img_url ? (
                    <img
                      src={getOptimizedImageUrl(dish.img_url, 160)}
                      alt={dish.name}
                      className="w-10 h-10 rounded-xl object-cover object-center border border-zinc-200 shrink-0 bg-zinc-50"
                      loading="lazy"
                    />
                  ) : (
                    <div className="w-10 h-10 rounded-xl border border-dashed border-zinc-200 bg-zinc-50 flex items-center justify-center text-zinc-300 shrink-0">
                      <ImagePlus size={14} />
                    </div>
                  )}
                  <span
                    className={`w-3.5 h-3.5 rounded-xs border flex items-center justify-center shrink-0 ${
                      dish.is_veg ? "border-emerald-600" : "border-rose-600"
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        dish.is_veg ? "bg-emerald-600" : "bg-rose-600"
                      }`}
                    />
                  </span>
                  <div className="min-w-0">
                    <p className="text-[13.5px] font-semibold text-zinc-900 truncate">{dish.name}</p>
                    <p className="text-[11.5px] text-zinc-500 truncate">
                      {dish.category}
                      {(() => {
                        const m = extractCatalogMeta(dish as any).meta;
                        const bits: string[] = [];
                        if (m.takeawayPrice) bits.push(`Takeaway ${formatInr(m.takeawayPrice)}`);
                        if (m.gstRate !== null && m.gstRate !== undefined) bits.push(`${m.gstRate}% GST`);
                        if (m.dayparts && m.dayparts.length > 0 && !m.dayparts.includes("ALL_DAY")) {
                          bits.push(m.dayparts.join("/"));
                        }
                        return bits.length ? ` · ${bits.join(" · ")}` : "";
                      })()}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  {itemCosts[(dish.name || "").toLowerCase()] > 0 && (
                    <span className="hidden sm:inline-block px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-600 text-[10.5px] font-semibold tabular-nums">
                      Cost {formatInr(itemCosts[(dish.name || "").toLowerCase()])}
                    </span>
                  )}
                  <span className="text-[13.5px] font-bold text-zinc-950 tabular-nums">
                    {formatInr(dish.base_price)}
                  </span>

                  <button
                    type="button"
                    onClick={() => handleToggleAvailable(dish)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border cursor-pointer transition-colors ${
                      dish.is_available
                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                        : "bg-zinc-100 text-zinc-500 border-zinc-200"
                    }`}
                  >
                    {dish.is_available ? "In Stock" : "Out of Stock"}
                  </button>

                  <button
                    type="button"
                    onClick={() => openEdit(dish)}
                    className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 cursor-pointer"
                    title="Edit dish"
                  >
                    <Edit2 size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteDish(dish)}
                    className="p-1.5 rounded-lg text-zinc-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                    title="Delete dish"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {modalOpen && (
        <div
          onClick={() => setModalOpen(false)}
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white rounded-3xl border border-zinc-200 p-6 shadow-2xl"
          >
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold text-zinc-950">{editingId ? "Edit Dish" : "Add New Dish"}</h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="w-8 h-8 rounded-full border border-zinc-200 flex items-center justify-center text-zinc-500 cursor-pointer"
              >
                <X size={14} />
              </button>
            </div>

            <form onSubmit={handleSaveDish} className="space-y-3.5 max-h-[75vh] overflow-y-auto pr-0.5">
              {/* Dish Photo Upload (ImageKit WebP · Raster Images Only) */}
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (!uploadingPhoto && e.dataTransfer.files?.[0]) {
                    void handleDishImageUpload(e.dataTransfer.files[0]);
                  }
                }}
                className="p-3 rounded-2xl bg-[#FCFBFA] border border-zinc-200/80 flex items-center gap-3.5"
              >
                {form.img_url ? (
                  <img
                    src={getOptimizedImageUrl(form.img_url, 240)}
                    alt="Dish preview"
                    className="w-16 h-16 rounded-xl object-cover object-center border border-zinc-200 shrink-0 bg-white"
                  />
                ) : (
                  <div className="w-16 h-16 rounded-xl border border-dashed border-zinc-300 bg-white flex items-center justify-center text-zinc-300 shrink-0">
                    <ImagePlus size={20} />
                  </div>
                )}

                <div className="flex-1 min-w-0 space-y-1">
                  <p className="text-xs font-semibold text-zinc-900">Dish Photo</p>
                  <p className="text-[10.5px] text-zinc-400">JPG, PNG, or WebP image only · Shown on QR Menu</p>
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <label className="px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-[11.5px] font-semibold cursor-pointer inline-flex items-center gap-1.5">
                      {uploadingPhoto ? <Loader2 size={12} className="animate-spin" /> : <ImagePlus size={12} />}
                      <span>{uploadingPhoto ? "Uploading..." : form.img_url ? "Replace Image" : "Upload Image"}</span>
                      <input
                        type="file"
                        accept=".jpg,.jpeg,.png,.webp,.avif,image/jpeg,image/png,image/webp,image/avif"
                        disabled={uploadingPhoto}
                        onChange={handleDishPhotoSelect}
                        className="hidden"
                      />
                    </label>
                    {form.img_url && (
                      <button
                        type="button"
                        onClick={() => setForm((s) => ({ ...s, img_url: "" }))}
                        className="px-2.5 py-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-rose-50 text-rose-600 text-[11.5px] font-semibold cursor-pointer"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">Dish Name</label>
                <input
                  required
                  value={form.name}
                  onChange={(e) => setForm((s) => ({ ...s, name: e.target.value }))}
                  placeholder="e.g. Paneer Tikka Masala"
                  className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm outline-none focus:border-[#E46254]"
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div className="col-span-2 sm:col-span-1">
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">Category</label>
                  <input
                    required
                    value={form.category}
                    onChange={(e) => setForm((s) => ({ ...s, category: e.target.value }))}
                    placeholder="Main Course"
                    className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm outline-none focus:border-[#E46254]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">Price (₹)</label>
                  <input
                    required
                    type="number"
                    min={0}
                    step="0.01"
                    value={form.base_price}
                    onChange={(e) => setForm((s) => ({ ...s, base_price: e.target.value }))}
                    placeholder="280"
                    className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm font-semibold outline-none focus:border-[#E46254]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">Making Cost (Opt.)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={form.cost_price}
                    onChange={(e) => setForm((s) => ({ ...s, cost_price: e.target.value }))}
                    placeholder="95"
                    className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm outline-none focus:border-[#E46254]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">Description (Optional)</label>
                <textarea
                  rows={2}
                  value={form.description}
                  onChange={(e) => setForm((s) => ({ ...s, description: e.target.value }))}
                  placeholder="Short description shown to QR diners..."
                  className="w-full px-3 py-2 rounded-xl border border-zinc-200 text-xs outline-none focus:border-[#E46254]"
                />
              </div>

              {/* Channel Pricing, Per-Item GST Slab & Daypart Schedule */}
              <div className="p-3 rounded-2xl bg-[#FCFBFA] border border-zinc-200/80 space-y-3">
                <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400 block">
                  Channel Pricing, GST &amp; Schedule
                </span>
                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-zinc-700 mb-1">Takeaway (₹)</label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={form.takeaway_price}
                      onChange={(e) => setForm((s) => ({ ...s, takeaway_price: e.target.value }))}
                      placeholder="Same"
                      className="w-full px-2.5 py-2 rounded-xl bg-white border border-zinc-200 text-xs outline-none focus:border-[#E46254]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-zinc-700 mb-1">GST Slab (%)</label>
                    <input
                      type="number"
                      min={0}
                      max={28}
                      step="0.5"
                      value={form.gst_rate}
                      onChange={(e) => setForm((s) => ({ ...s, gst_rate: e.target.value }))}
                      placeholder="Store Def."
                      className="w-full px-2.5 py-2 rounded-xl bg-white border border-zinc-200 text-xs outline-none focus:border-[#E46254]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-zinc-700 mb-1">HSN / SAC</label>
                    <input
                      type="text"
                      value={form.hsn_code}
                      onChange={(e) => setForm((s) => ({ ...s, hsn_code: e.target.value }))}
                      placeholder="996331"
                      className="w-full px-2.5 py-2 rounded-xl bg-white border border-zinc-200 text-xs font-mono outline-none focus:border-[#E46254]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-zinc-700 mb-1.5">
                    Daypart Availability (leave unselected for All Day)
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {DAYPART_SCHEDULES.filter((d) => d.id !== "ALL_DAY").map((sched) => {
                      const active = form.dayparts.includes(sched.id);
                      return (
                        <button
                          key={sched.id}
                          type="button"
                          onClick={() =>
                            setForm((s) => ({
                              ...s,
                              dayparts: active
                                ? s.dayparts.filter((id) => id !== sched.id)
                                : [...s.dayparts, sched.id],
                            }))
                          }
                          className={`px-2 py-1 rounded-lg text-[10.5px] font-semibold border cursor-pointer transition-colors ${
                            active
                              ? "bg-[#E46254] text-white border-[#E46254]"
                              : "bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-50"
                          }`}
                        >
                          {sched.id.replace("_", " ")}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-4 pt-1">
                <label className="flex items-center gap-2 text-xs font-semibold text-zinc-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.is_veg}
                    onChange={(e) => setForm((s) => ({ ...s, is_veg: e.target.checked }))}
                  />
                  <span>Vegetarian</span>
                </label>
                <label className="flex items-center gap-2 text-xs font-semibold text-zinc-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.is_available}
                    onChange={(e) => setForm((s) => ({ ...s, is_available: e.target.checked }))}
                  />
                  <span>Available Now</span>
                </label>
              </div>

              {formError && <p className="text-xs font-semibold text-rose-600">{formError}</p>}

              <button
                type="submit"
                disabled={saving || uploadingPhoto}
                className="w-full py-3 rounded-xl bg-[#E46254] hover:bg-[#d55446] text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {saving ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}
                <span>{editingId ? "Save Changes" : "Add to Menu"}</span>
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Bulk CSV Import Modal */}
      {csvModalOpen && (
        <div
          onClick={() => setCsvModalOpen(false)}
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg bg-white rounded-3xl border border-zinc-200 p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-zinc-950">Bulk Menu CSV Import</h3>
              <button
                type="button"
                onClick={() => setCsvModalOpen(false)}
                className="w-8 h-8 rounded-full border border-zinc-200 flex items-center justify-center text-zinc-500 cursor-pointer"
              >
                <X size={14} />
              </button>
            </div>
            <p className="text-xs text-zinc-500">
              Upload a CSV or paste rows with headers: <code className="text-zinc-800">name,category,base_price,takeaway_price,gst_rate,hsn_code,is_veg,is_available,dayparts,description</code>
            </p>
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                const txt = await file.text();
                setCsvPreviewText(txt);
              }}
              className="block w-full text-xs text-zinc-600 file:mr-3 file:py-2 file:px-3 file:rounded-xl file:border-0 file:text-xs file:font-semibold file:bg-zinc-100 file:text-zinc-800 hover:file:bg-zinc-200"
            />
            <textarea
              rows={6}
              value={csvPreviewText}
              onChange={(e) => setCsvPreviewText(e.target.value)}
              placeholder={"name,category,base_price,takeaway_price,gst_rate,hsn_code,is_veg,is_available,dayparts,description\nPaneer Tikka,Starters,280,295,5,996331,TRUE,TRUE,LUNCH|DINNER,Charcoal grilled"}
              className="w-full p-3 rounded-xl border border-zinc-200 text-xs font-mono outline-none focus:border-[#E46254]"
            />
            {csvFeedback && <p className="text-xs font-semibold text-emerald-700">{csvFeedback}</p>}
            <button
              type="button"
              disabled={importingCsv || !csvPreviewText.trim()}
              onClick={async () => {
                if (!restaurantId) return;
                const { rows, errors } = parseMenuCsv(csvPreviewText);
                if (rows.length === 0) {
                  setCsvFeedback(errors[0] || "No valid rows found.");
                  return;
                }
                setImportingCsv(true);
                const payloads = rows.map((r) => {
                  const baseDesc = buildTaggedDescription(r.description, getDefaultVariantsConfig(r.base_price), restaurantId, null);
                  const fullDesc = appendCatalogMetaTag(baseDesc, {
                    takeawayPrice: r.takeaway_price,
                    gstRate: r.gst_rate,
                    hsnCode: r.hsn_code,
                    dayparts: r.dayparts,
                  });
                  return {
                    restaurant_id: restaurantId,
                    name: r.name,
                    category: r.category,
                    base_price: r.base_price,
                    is_veg: r.is_veg,
                    is_available: r.is_available,
                    description: fullDesc,
                  };
                });
                const { error } = await supabase.from("menu_items_v2").insert(payloads);
                setImportingCsv(false);
                if (error) {
                  setCsvFeedback(`Import failed: ${error.message}`);
                  return;
                }
                setCsvFeedback(`Imported ${rows.length} dishes!${errors.length ? ` (${errors.length} skipped)` : ""}`);
                await loadMenu(restaurantId, itemCosts);
                setTimeout(() => setCsvModalOpen(false), 900);
              }}
              className="w-full py-3 rounded-xl bg-[#E46254] hover:bg-[#d55446] disabled:opacity-50 text-white text-sm font-semibold cursor-pointer"
            >
              {importingCsv ? "Importing Dishes..." : "Import Menu Rows"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
