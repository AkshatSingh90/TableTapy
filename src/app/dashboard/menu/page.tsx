"use client";

import React, { useState, useEffect, useMemo } from "react";
import { Search, Plus, ArrowLeft, Loader2, X, Edit2, Pencil, Trash2, ChefHat, Check, Layers, Filter, ImagePlus, LayoutGrid, List, RotateCcw } from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { LocalCache } from "@/utils/localCache";
import { LocalSqliteStore, getCanonicalRestaurantId, LocalMenuItem, generateUUID } from "@/lib/localSqliteStore";
import { SyncBus } from "@/utils/syncBus";
import { OfflineSyncEngine } from "@/lib/offlineSyncEngine";
import {
  ItemVariantsConfig,
  getDefaultVariantsConfig,
  extractDishImageUrl,
  extractVariantsFromDescription,
  buildTaggedDescription,
  COMMON_PREP_TAGS,
} from "@/utils/menuItemVariants";
import { getOptimizedImageUrl, uploadDishImageToImageKit } from "@/utils/imagekitUpload";
import {
  computeMaterialEconomics,
  formatCleanInr,
  formatCleanNumber,
  formatReadableRecipeRate,
  formatRecipeQty,
} from "@/utils/inventoryFormat";
import { showDashboardAlert } from "@/utils/toastAlert";
import { appendCatalogMetaTag, extractCatalogMeta, ItemCatalogMeta } from "@/utils/menuCatalogMeta";

interface InventoryItem {
  id: string;
  name: string;
  stock: number;
  recipeUnit: string;
  costPerVendorUnit: number;
  vendorToStorage: number;
  storageUnit: string;
  yieldPercentage: number;
}

interface MenuItem {
  id: string;
  name: string;
  category: string;
  subcategory: string;
  base_price: number;
  description: string;
  is_veg: boolean;
  is_available: boolean;
  image_url?: string;
  badge?: "CHEF_SIGNATURE" | "BESTSELLER" | "SPECIAL" | "MUST_TRY" | null;
  recipeUsages?: any[];
  variantsConfig?: ItemVariantsConfig;
}

export default function MenuManagerPage() {
  const supabase = createClient();
  const [mounted, setMounted] = useState(false);
  const [restaurantId, setRestaurantId] = useState<string>('');
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState<string>('ALL');
  const [dietaryFilter, setDietaryFilter] = useState<'ALL' | 'VEG' | 'NON_VEG'>('ALL');
  const [stockFilter, setStockFilter] = useState<'ALL' | 'AVAILABLE' | 'OUT_OF_STOCK'>('ALL');
  const [viewMode, setViewMode] = useState<'GRID' | 'LIST'>('GRID');
  const [bulkUndoState, setBulkUndoState] = useState<{
    label: string;
    prevStates: Array<{ id: string; wasAvailable: boolean }>;
  } | null>(null);
  const [isAddingMode, setIsAddingMode] = useState(false);
  const [selectedItem, setSelectedItem] = useState<MenuItem | null>(null);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editingOriginalName, setEditingOriginalName] = useState<string | null>(null);
  const [editingCatalogMeta, setEditingCatalogMeta] = useState<ItemCatalogMeta>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const [formError, setFormError] = useState('');
  const [cloudNotice, setCloudNotice] = useState('');
  const [isCustomCategory, setIsCustomCategory] = useState(false);
  const [customCategoryInput, setCustomCategoryInput] = useState('');

  // Sync Search & Add modal from top header events + restore preferred view mode
  useEffect(() => {
    try {
      const savedView = localStorage.getItem('tabletapy_menu_view_mode');
      if (savedView === 'LIST' || savedView === 'GRID') {
        setViewMode(savedView);
      }
    } catch {}
    const handleSearch = (e: any) => {
      setSearchQuery(e.detail || '');
    };
    const handleOpenAdd = () => {
      handleOpenCreateModal();
    };
    window.addEventListener('menu_search_change', handleSearch);
    window.addEventListener('menu_open_add_modal', handleOpenAdd);
    return () => {
      window.removeEventListener('menu_search_change', handleSearch);
      window.removeEventListener('menu_open_add_modal', handleOpenAdd);
    };
  }, []);

  useEffect(() => {
    if (!bulkUndoState) return;
    const timer = setTimeout(() => setBulkUndoState(null), 6500);
    return () => clearTimeout(timer);
  }, [bulkUndoState]);

  const handleSetViewMode = (mode: 'GRID' | 'LIST') => {
    setViewMode(mode);
    try {
      localStorage.setItem('tabletapy_menu_view_mode', mode);
    } catch {}
  };

  // Form State
  const defaultForm = { name: '', category: 'Main Course', subcategory: '', base_price: '', description: '', image_url: '', is_veg: true, badge: null as ("CHEF_SIGNATURE" | "BESTSELLER" | "SPECIAL" | "MUST_TRY" | null) };
  const [form, setForm] = useState(defaultForm);
  const [variantsConfig, setVariantsConfig] = useState<ItemVariantsConfig>(getDefaultVariantsConfig(0));
  const [recipeIngredients, setRecipeIngredients] = useState<{ inventory_item_id: string; amount: string; name?: string; cost?: number }[]>([]);

  // Keep the Base portion in sync with base_price
  useEffect(() => {
    const num = Number(form.base_price) || 0;
    setVariantsConfig(prev => ({
      ...prev,
      portions: prev.portions.map((p, idx) => 
        (idx === 0 || p.isDefault || p.name.toLowerCase() === 'full') ? { ...p, price: num } : p
      )
    }));
  }, [form.base_price]);

  const computeInventoryUnitCost = (inv: {
    costPerVendorUnit?: number;
    vendorToStorage?: number;
    yieldPercentage?: number;
    storageUnit?: string;
    recipeUnit?: string;
  }): number => computeMaterialEconomics(inv).costPerRecipeUnit;

  const deleteRecipeRowsForDish = async (dishNames: string[], invIds: string[], restId?: string) => {
    const cleanNames = Array.from(new Set(dishNames.map((n) => n.trim()).filter(Boolean)));
    if (cleanNames.length === 0) return;
    if (invIds.length > 0) {
      await supabase.from('inventory_recipe_usage').delete().in('inventory_item_id', invIds).in('name', cleanNames);
    }
    if (restId) {
      await supabase.from('inventory_recipe_usage').delete().eq('restaurant_id', restId).in('name', cleanNames);
    }
  };

  const handleOpenCreateModal = () => {
    setEditingItemId(null);
    setEditingOriginalName(null);
    setEditingCatalogMeta({});
    setForm(defaultForm);
    setPhotoError('');
    setFormError('');
    setIsCustomCategory(false);
    setCustomCategoryInput('');
    setVariantsConfig(getDefaultVariantsConfig(0));
    setRecipeIngredients([]);
    setIsAddingMode(true);
  };

  const handleDishImageUpload = async (file?: File | null) => {
    if (!file) return;
    setPhotoError('');
    setUploadingPhoto(true);
    try {
      let restId = restaurantId;
      if (!restId) {
        restId = await getCanonicalRestaurantId(supabase);
        if (restId) setRestaurantId(restId);
      }
      const { url } = await uploadDishImageToImageKit(file, restId || 'general');
      setForm(prev => ({ ...prev, image_url: url }));
    } catch (err: any) {
      setPhotoError(err?.message || 'Failed to upload image to ImageKit.');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleDishPhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    await handleDishImageUpload(file);
  };

  // Quick Add Material State
  const [isQuickAddMaterial, setIsQuickAddMaterial] = useState(false);
  const [quickMaterial, setQuickMaterial] = useState({ name: '', category: 'Meat & Poultry', vendorUnit: 'kg', storageUnit: 'kg', costPerVendorUnit: '', vendorToStorage: '1', prepLoss: '0', stock: '', threshold: '' });
  const [isQuickSaving, setIsQuickSaving] = useState(false);

  const loadData = async () => {
    let restId = await getCanonicalRestaurantId(supabase);
    if (!restId && typeof window !== 'undefined') {
      restId = localStorage.getItem('tabletapy_restaurant_id') || '';
    }

    if (!restId) {
      if (menuItems.length === 0) {
        setMenuItems([]);
        setInventory([]);
      }
      setIsLoading(false);
      return;
    }
    setRestaurantId(restId);
    if (typeof window !== 'undefined') {
      localStorage.setItem('tabletapy_restaurant_id', restId);
    }

    // 1. Load Inventory for recipe builder (isolated per restaurant)
    let invRows: any[] | null = null;
    const { data: restInv, error: invErr } = await supabase
      .from('inventory_items')
      .select('*')
      .eq('restaurant_id', restId)
      .order('name');

    if (!invErr && restInv) {
      invRows = restInv;
    } else {
      const { data: allInv } = await supabase.from('inventory_items').select('*').order('name');
      if (allInv) {
        invRows = allInv.filter((row: any) => {
          if (row.category === 'STAFF_ROSTER') return false;
          if (row.restaurant_id) return row.restaurant_id === restId;
          const savedCustomIds = localStorage.getItem(`tabletapy_inventory_${restId}`);
          if (savedCustomIds) {
            try {
              const ids: string[] = JSON.parse(savedCustomIds);
              if (ids.includes(row.id)) return true;
            } catch {}
          }
          return row.name && row.name.startsWith(`[REST:${restId}]`);
        });
      }
    }

    let mappedInventory: InventoryItem[] = [];
    if (invRows) {
      mappedInventory = invRows.map((row: any) => ({
        id: row.id,
        name: row.name.replace(/^\[REST:[^\]]+\]\s*/, ''),
        stock: Number(row.stock),
        recipeUnit: row.recipe_unit,
        costPerVendorUnit: Number(row.cost_per_vendor_unit),
        vendorToStorage: Number(row.vendor_to_storage),
        storageUnit: row.storage_unit,
        yieldPercentage: Number(row.yield_percentage || 100)
      }));
      setInventory(mappedInventory);
    }
    
    // 2. Load Menu Items (combines restaurant custom dishes + shared catalog, isolates from other restaurants)
    let menuRows: any[] | null = null;
    const { data: allMenu } = await supabase
      .from('menu_items_v2')
      .select('*')
      .eq('restaurant_id', restId)
      .order('created_at', { ascending: false });

    if (allMenu) {
      menuRows = allMenu;
    }

    if (menuRows) {
       const scopedInvIds = mappedInventory.map(i => i.id);
       const usagesQuery = scopedInvIds.length > 0
         ? supabase.from('inventory_recipe_usage').select('*').in('inventory_item_id', scopedInvIds)
         : supabase.from('inventory_recipe_usage').select('*').eq('restaurant_id', restId);
       const { data: usages } = await usagesQuery;
       
       const mappedItems: MenuItem[] = menuRows.map((row: any) => {
         const { cleanDescription, config } = extractVariantsFromDescription(row.description, Number(row.base_price || 0));
         const normalizedDishName = (row.name || '').trim().toLowerCase();
         const itemUsages = (usages || []).filter(
           u =>
             (u.name || '').trim().toLowerCase() === normalizedDishName &&
             mappedInventory.some(inv => inv.id === u.inventory_item_id)
         );
         const enrichedUsages = itemUsages.map(u => {
           const invMatch = mappedInventory.find(inv => inv.id === u.inventory_item_id);
           const qtyPerOrder = Number(u.amount_per_order || u.amount || 0);
           const unitCost = invMatch ? computeInventoryUnitCost(invMatch) : 0;
           const computedCost = unitCost > 0 ? qtyPerOrder * unitCost : Number(u.ingredient_cost_per_order || 0);
           return {
             ...u,
             amount: qtyPerOrder,
             amount_per_order: qtyPerOrder,
             ingredient_cost_per_order: computedCost,
             recipe_unit: invMatch?.recipeUnit || '',
             inventory_name: invMatch?.name || 'Unknown Ingredient'
           };
         });

         // Load saved badges from restaurant storage or row
         let itemBadge = row.badge || null;
         if (!itemBadge && restId) {
           try {
             const savedBadges = localStorage.getItem(`tabletapy_dish_badges_${restId}`);
             if (savedBadges) {
               const parsed = JSON.parse(savedBadges);
               itemBadge = parsed[row.id] || null;
             }
           } catch {}
         }

         return {
           id: row.id,
           name: row.name,
           category: row.category,
           subcategory: row.subcategory || '',
           base_price: Number(row.base_price),
           description: cleanDescription,
           is_veg: row.is_veg,
           is_available: row.is_available !== false,
           badge: itemBadge,
           image_url: row.img_url || row.image_url || row.image || extractDishImageUrl(row.description) || undefined,
           recipeUsages: enrichedUsages,
           variantsConfig: config,
         };
       });
       // Reconcile pending unsynced mutations (inserts, updates, deletes)
       const pendingMutations = await LocalSqliteStore.getPendingMutations(restId).catch(() => []);
       const pendingInserts = new Map<string, any>();
       const pendingUpdates = new Map<string, any>();
       const pendingDeletes = new Set<string>();

       for (const m of (pendingMutations || [])) {
         if (m.entity === 'MENU_ITEM') {
           const itemId = m.payload?.id;
           if (!itemId) continue;
           if (m.action === 'INSERT') pendingInserts.set(itemId, m.payload);
           else if (m.action === 'UPDATE') pendingUpdates.set(itemId, m.payload);
           else if (m.action === 'DELETE') pendingDeletes.add(itemId);
         }
       }

       // 1. Exclude dishes pending deletion
       let combined = mappedItems.filter((item) => !pendingDeletes.has(item.id));

       // 2. Apply pending local updates (e.g. availability toggles, price, name edits)
       combined = combined.map((item) => {
         if (pendingUpdates.has(item.id)) {
           const upd = pendingUpdates.get(item.id);
           return {
             ...item,
             ...(upd.name ? { name: upd.name } : {}),
             ...(upd.category ? { category: upd.category } : {}),
             ...(upd.subcategory !== undefined ? { subcategory: upd.subcategory } : {}),
             ...(upd.base_price !== undefined ? { base_price: Number(upd.base_price) } : {}),
             ...(upd.is_available !== undefined ? { is_available: upd.is_available } : {}),
             ...(upd.image_url !== undefined ? { image_url: upd.image_url } : {}),
             ...(upd.description !== undefined
               ? {
                   description: extractVariantsFromDescription(
                     upd.description,
                     Number(upd.base_price ?? item.base_price)
                   ).cleanDescription,
                   ...(extractDishImageUrl(upd.description) ? { image_url: extractDishImageUrl(upd.description) } : {}),
                 }
               : {}),
           };
         }
         return item;
       });

       // 3. Include newly inserted dishes from SQLite that haven't hit the cloud yet
       if (restId) {
         const localDishes = await LocalSqliteStore.getMenuItems(restId, false);
         for (const ld of localDishes) {
           if (pendingInserts.has(ld.id) && !combined.some((c) => c.id === ld.id)) {
             combined.push(ld as any);
           }
         }
       }

       setMenuItems(combined);
       if (restId) {
         LocalCache.set(LocalCache.makeKey('menu_catalog', restId), combined);
         LocalSqliteStore.saveMenuItems(
           restId,
           combined.map((m: any) => ({
             id: m.id,
             restaurant_id: restId,
             name: m.name,
             category: m.category,
             subcategory: m.subcategory,
             base_price: m.base_price,
             is_veg: m.is_veg,
             is_available: m.is_available,
             description: m.description,
             image_url: m.image_url,
             badge: m.badge,
             variantsConfig: m.variantsConfig,
             recipeUsages: m.recipeUsages || [],
             updated_at: new Date().toISOString(),
           })),
           true
         ).catch((e) => console.warn('[Menu] Failed to cache into SQLite:', e));
       }
    } else {
       // If offline / cloud returns null, NEVER wipe dishes! Preserve from SQLite
       if (restId) {
         const localDishes = await LocalSqliteStore.getMenuItems(restId, false);
         if (localDishes && localDishes.length > 0) {
           setMenuItems(localDishes as any);
         }
       }
    }
    setIsLoading(false);
  };

  useEffect(() => {
    setMounted(true);
    // Optimistically hydrate from local cache on client mount to eliminate layout jump
    const restId = typeof window !== 'undefined' ? localStorage.getItem('tabletapy_restaurant_id') || '' : '';
    if (restId) {
      LocalSqliteStore.getMenuItems(restId).then((cached) => {
        if (cached && cached.length > 0) {
          setMenuItems(cached as any);
          setIsLoading(false);
        }
      }).catch(() => {});
      setRestaurantId(restId);
      const scoped = LocalCache.get<MenuItem[]>(LocalCache.makeKey('menu_catalog', restId));
      if (scoped?.data && Array.isArray(scoped.data) && scoped.data.length > 0) {
        setMenuItems(scoped.data);
        setIsLoading(false);
      }
    }
    loadData();

    // Silently re-hydrate when background sync finishes (preserving linked recipeUsages)
    const handleSyncComplete = () => {
      const activeId = localStorage.getItem('tabletapy_restaurant_id') || '';
      if (activeId) {
        LocalSqliteStore.getMenuItems(activeId).then((cached) => {
          if (cached && cached.length > 0) {
            setMenuItems((prev) => {
              const prevMap = new Map(prev.map((p) => [p.id, p]));
              return cached.map((c: any) => {
                const existing = prevMap.get(c.id);
                return {
                  ...c,
                  recipeUsages:
                    Array.isArray(c.recipeUsages) && c.recipeUsages.length > 0
                      ? c.recipeUsages
                      : existing?.recipeUsages || [],
                };
              }) as any;
            });
          }
        }).catch(() => {});
      }
    };
    window.addEventListener("tabletapy_sync_completed", handleSyncComplete);
    return () => window.removeEventListener("tabletapy_sync_completed", handleSyncComplete);
  }, []);

  const formatCurrency = (amount: number, showDecimals: boolean = false) => {
    if (isNaN(amount) || !isFinite(amount)) return '₹0';
    return new Intl.NumberFormat('en-IN', { 
      style: 'currency', 
      currency: 'INR', 
      maximumFractionDigits: showDecimals ? 2 : 0,
      minimumFractionDigits: showDecimals ? 2 : 0
    }).format(amount);
  };

  const syncItemAvailabilityChanges = async (
    changes: Array<{ id: string; is_available: boolean }>
  ) => {
    if (changes.length === 0) return;

    // 1. Instant local SQLite + React + Cache update
    if (restaurantId) {
      await Promise.all(
        changes.map((c) =>
          LocalSqliteStore.updateMenuItem({
            id: c.id,
            restaurant_id: restaurantId,
            is_available: c.is_available,
          })
        )
      );
    }

    const changeMap = new Map(changes.map((c) => [c.id, c.is_available]));
    setMenuItems((prev) => {
      const updated = prev.map((item) =>
        changeMap.has(item.id)
          ? { ...item, is_available: changeMap.get(item.id)! }
          : item
      );
      if (restaurantId) {
        LocalCache.set(LocalCache.makeKey('menu_catalog', restaurantId), updated);
      }
      return updated;
    });

    if (selectedItem && changeMap.has(selectedItem.id)) {
      setSelectedItem({ ...selectedItem, is_available: changeMap.get(selectedItem.id)! });
    }

    // 2. Broadcast cross-tab sync
    if (restaurantId) {
      if (changes.length === 1) {
        SyncBus.emit('MENU_UPDATED', restaurantId, {
          id: changes[0].id,
          is_available: changes[0].is_available,
        });
      } else {
        SyncBus.emit('MENU_UPDATED', restaurantId, {
          ids: changes.map((c) => c.id),
        });
      }
    }

    // 3. Cloud sync with offline queue fallback (grouped by target boolean for batch speed)
    const queueAllOffline = async () => {
      if (!restaurantId) return;
      for (const c of changes) {
        await LocalSqliteStore.queueMutation({
          id: 'mut_' + Date.now() + '_' + c.id.slice(0, 4),
          restaurant_id: restaurantId,
          entity: 'MENU_ITEM',
          action: 'UPDATE',
          payload: { id: c.id, is_available: c.is_available },
          created_at: new Date().toISOString(),
        }).catch(() => {});
      }
    };

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      await queueAllOffline();
      OfflineSyncEngine.triggerSync();
      return;
    }

    try {
      const enableIds = changes.filter((c) => c.is_available).map((c) => c.id);
      const disableIds = changes.filter((c) => !c.is_available).map((c) => c.id);
      let hasErr = false;
      if (enableIds.length > 0) {
        const { error } = await supabase
          .from('menu_items_v2')
          .update({ is_available: true })
          .in('id', enableIds);
        if (error) hasErr = true;
      }
      if (disableIds.length > 0) {
        const { error } = await supabase
          .from('menu_items_v2')
          .update({ is_available: false })
          .in('id', disableIds);
        if (error) hasErr = true;
      }
      if (hasErr) await queueAllOffline();
    } catch {
      await queueAllOffline();
    } finally {
      OfflineSyncEngine.triggerSync();
    }
  };

  const toggleAvailability = async (item: MenuItem, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    await syncItemAvailabilityChanges([{ id: item.id, is_available: !item.is_available }]);
  };

  const toggleCategoryAvailability = async (
    itemsToToggle: MenuItem[],
    explicitStatus?: boolean,
    actionLabel?: string
  ) => {
    if (itemsToToggle.length === 0) return;
    const allAvailable = itemsToToggle.every((i) => i.is_available);
    const newStatus = explicitStatus !== undefined ? explicitStatus : !allAvailable;
    const prevStates = itemsToToggle.map((i) => ({ id: i.id, wasAvailable: i.is_available }));
    const changes = itemsToToggle.map((i) => ({ id: i.id, is_available: newStatus }));

    setBulkUndoState({
      label:
        actionLabel ||
        `${newStatus ? 'Enabled' : 'Disabled'} ${itemsToToggle.length} ${itemsToToggle.length === 1 ? 'dish' : 'dishes'}`,
      prevStates,
    });

    await syncItemAvailabilityChanges(changes);
  };

  const handleUndoBulkToggle = async () => {
    if (!bulkUndoState) return;
    const snapshot = bulkUndoState;
    setBulkUndoState(null);
    await syncItemAvailabilityChanges(
      snapshot.prevStates.map((p) => ({ id: p.id, is_available: p.wasAvailable }))
    );
  };

  const handleAddIngredientToRecipe = (invId: string) => {
    if (!invId) return;
    if (invId === 'NEW_MATERIAL') {
      setIsQuickAddMaterial(true);
      return;
    }
    const inv = inventory.find(i => i.id === invId);
    if (!inv || recipeIngredients.some(r => r.inventory_item_id === invId)) return;

    const costPerRecipeUnit = computeInventoryUnitCost(inv);

    setRecipeIngredients([...recipeIngredients, { 
      inventory_item_id: invId, 
      amount: '1', 
      name: inv.name, 
      cost: costPerRecipeUnit 
    }]);
  };

  const handleQuickSaveMaterial = async () => {
    if (!quickMaterial.name.trim() || !quickMaterial.costPerVendorUnit || !quickMaterial.vendorToStorage) return;
    setIsQuickSaving(true);
    
    const conversion = parseFloat(quickMaterial.vendorToStorage) || 1;
    const lossPct = parseFloat(quickMaterial.prepLoss) || 0;
    const yieldPct = Math.max(0.1, 100 - lossPct);
    const price = parseFloat(quickMaterial.costPerVendorUnit) || 0;
    const stockNum = parseFloat(quickMaterial.stock) || 0;
    const threshNum = parseFloat(quickMaterial.threshold);
    const recipeUnit = quickMaterial.storageUnit === 'kg' ? 'g' : quickMaterial.storageUnit === 'L' ? 'ml' : quickMaterial.storageUnit;

    const trimmedName = quickMaterial.name.trim();
    const { data, error } = await supabase.from('inventory_items').insert([{
      name: restaurantId ? `[REST:${restaurantId}] ${trimmedName}` : trimmedName,
      restaurant_id: restaurantId || null,
      category: quickMaterial.category,
      storage_unit: quickMaterial.storageUnit,
      vendor_unit: quickMaterial.vendorUnit,
      vendor_to_storage: conversion,
      cost_per_vendor_unit: price,
      price_last_month: price,
      yield_percentage: yieldPct,
      is_semi_finished: false,
      recipe_unit: recipeUnit,
      stock: stockNum,
      threshold: !isNaN(threshNum) ? threshNum : null,
      daily_burn_rate: 0,
      estimated_days_left: 999,
      pos_expected: stockNum,
      actual_counted: stockNum
    }]).select().single();

    if (error) {
      console.error(error);
      showDashboardAlert(`Error saving material: ${error.message || "Check connection or permissions"}`, "error");
      setIsQuickSaving(false);
      return;
    }

    if (data) {
      if (restaurantId) {
        try {
          const savedCustomIds = localStorage.getItem(`tabletapy_inventory_${restaurantId}`);
          const list: string[] = savedCustomIds ? JSON.parse(savedCustomIds) : [];
          if (!list.includes(data.id)) {
            list.push(data.id);
            localStorage.setItem(`tabletapy_inventory_${restaurantId}`, JSON.stringify(list));
          }
        } catch {}
        LocalSqliteStore.saveSingleInventoryItem({
          id: data.id,
          restaurant_id: restaurantId,
          name: trimmedName,
          category: quickMaterial.category,
          stock: stockNum,
          threshold: !isNaN(threshNum) ? threshNum : undefined,
          vendor_unit: quickMaterial.vendorUnit,
          storage_unit: quickMaterial.storageUnit,
          cost_per_vendor_unit: price,
          yield_percentage: yieldPct,
          vendor_to_storage: conversion,
          is_semi_finished: false,
          recipe_unit: recipeUnit,
          synced: 1
        }).catch(() => {});
      }
      if (stockNum > 0) {
        await supabase.from('inventory_ledgers').insert([{
          inventory_item_id: data.id,
          date: new Date().toISOString().split('T')[0],
          type: 'DELIVERY',
          amount: stockNum,
          note: 'Opening Stock Initialisation'
        }]);
      }
      const newInvEntry: InventoryItem = {
        id: data.id,
        name: trimmedName,
        stock: stockNum,
        recipeUnit,
        costPerVendorUnit: price,
        vendorToStorage: conversion,
        storageUnit: quickMaterial.storageUnit,
        yieldPercentage: yieldPct
      };
      const unitCost = computeInventoryUnitCost(newInvEntry);
      setInventory(prev => [...prev, newInvEntry].sort((a, b) => a.name.localeCompare(b.name)));
      setRecipeIngredients(prev => [...prev, { inventory_item_id: data.id, amount: '1', name: trimmedName, cost: unitCost }]);
    }
    
    setQuickMaterial({ name: '', category: 'Meat & Poultry', vendorUnit: 'kg', storageUnit: 'kg', costPerVendorUnit: '', vendorToStorage: '1', prepLoss: '0', stock: '', threshold: '' });
    setIsQuickAddMaterial(false);
    setIsQuickSaving(false);
  };


  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    // Resolve ground truth restaurant ID
    let effectiveRestId = restaurantId;
    if (!effectiveRestId) {
      effectiveRestId = await getCanonicalRestaurantId(supabase);
      if (!effectiveRestId && typeof window !== 'undefined') {
        effectiveRestId = localStorage.getItem('tabletapy_restaurant_id') || '';
      }
      if (effectiveRestId) setRestaurantId(effectiveRestId);
    }

    if (!effectiveRestId) {
      setFormError('Restaurant session not found. Please reload or sign in again.');
      return;
    }

    const finalCategory = (isCustomCategory ? customCategoryInput.trim() : form.category).trim() || 'Main Course';
    const trimmedName = form.name.trim();
    const priceNum = Number(form.base_price);
    if (!trimmedName || Number.isNaN(priceNum) || priceNum < 0) {
      setFormError('Enter a valid dish name and price.');
      return;
    }

    setIsSubmitting(true);

    // Keep auth metadata synced so Supabase RLS checks match restaurant_id cleanly
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const user = sessionData?.session?.user;
      if (user && user.user_metadata?.restaurant_id !== effectiveRestId) {
        await supabase.auth.updateUser({ data: { restaurant_id: effectiveRestId } });
      }
    } catch {}

    // Guaranteed standard RFC4122 UUID so Supabase Postgres uuid column accepts it 100%
    const dishId = editingItemId || generateUUID();
    const cleanImageUrl = form.image_url.trim();
    const baseTaggedDesc = buildTaggedDescription(form.description, variantsConfig, effectiveRestId, cleanImageUrl || null);
    const taggedDesc = appendCatalogMetaTag(baseTaggedDesc, editingCatalogMeta);

    const savedIngredients = [...recipeIngredients];
    const validIngredients = savedIngredients.filter((r) => (parseFloat(r.amount) || 0) > 0);
    const computedRecipeUsages = validIngredients.map((r) => {
      const invMatch = inventory.find((i) => i.id === r.inventory_item_id);
      const qty = parseFloat(r.amount) || 0;
      const unitCost = invMatch ? computeInventoryUnitCost(invMatch) : Number(r.cost || 0);
      return {
        inventory_item_id: r.inventory_item_id,
        inventory_name: invMatch?.name || r.name || 'Ingredient',
        recipe_unit: invMatch?.recipeUnit || '',
        amount: qty,
        amount_per_order: qty,
        ingredient_cost_per_order: qty * unitCost,
        dish_price: priceNum,
      };
    });

    const localDish: LocalMenuItem = {
      id: dishId,
      restaurant_id: effectiveRestId,
      name: trimmedName,
      category: finalCategory,
      subcategory: form.subcategory || '',
      base_price: priceNum,
      description: form.description,
      image_url: cleanImageUrl || undefined,
      is_veg: form.is_veg,
      is_available: true,
      badge: form.badge || null,
      variantsConfig,
      recipeUsages: computedRecipeUsages,
      updated_at: new Date().toISOString()
    };

    // 1. Instant 0ms Local SQLite persistence
    await LocalSqliteStore.saveSingleMenuItem(localDish);

    // 2. Instant UI update & modal close (Never freezes or waits on network)
    setMenuItems(prev => {
      const filtered = prev.filter(m => m.id !== dishId);
      const updated = [localDish as any, ...filtered];
      LocalCache.set(LocalCache.makeKey('menu_catalog', effectiveRestId), updated);
      return updated;
    });

    if (form.badge) {
      try {
        const savedBadges = localStorage.getItem(`tabletapy_dish_badges_${effectiveRestId}`);
        const parsed = savedBadges ? JSON.parse(savedBadges) : {};
        parsed[dishId] = form.badge;
        localStorage.setItem(`tabletapy_dish_badges_${effectiveRestId}`, JSON.stringify(parsed));
      } catch {}
    }

    const wasEditingId = editingItemId;
    const prevDishName = editingOriginalName;
    const invIdsSnapshot = inventory.map((i) => i.id);
    const offlineRecipePayloads = computedRecipeUsages.map((u) => ({
      inventory_item_id: u.inventory_item_id,
      amount: u.amount_per_order,
      ingredient_cost_per_order: u.ingredient_cost_per_order,
    }));

    setSelectedCategoryFilter('ALL');
    setDietaryFilter('ALL');
    setSearchQuery('');
    setForm(defaultForm);
    setPhotoError('');
    setIsCustomCategory(false);
    setCustomCategoryInput('');
    setVariantsConfig(getDefaultVariantsConfig(0));
    setEditingItemId(null);
    setEditingOriginalName(null);
    setEditingCatalogMeta({});
    setRecipeIngredients([]);
    setIsAddingMode(false);
    setIsSubmitting(false);

    // 3. Background push to Supabase if online, otherwise queue mutation
    const runCloudSync = async () => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        await LocalSqliteStore.queueMutation({
          id: 'mut_' + Date.now(),
          restaurant_id: effectiveRestId,
          entity: 'MENU_ITEM',
          action: wasEditingId ? 'UPDATE' : 'INSERT',
          payload: { ...localDish, description: taggedDesc, previousName: prevDishName, recipePayloads: offlineRecipePayloads },
          created_at: new Date().toISOString()
        });
        OfflineSyncEngine.triggerSync();
        return;
      }

      try {
        if (wasEditingId) {
          const { error } = await supabase.from('menu_items_v2').update({
            name: trimmedName,
            category: finalCategory,
            subcategory: localDish.subcategory || '',
            base_price: priceNum,
            description: taggedDesc,
            is_veg: localDish.is_veg,
          }).eq('id', wasEditingId);
          if (error) {
            console.error('[Menu] Cloud update error:', error);
            showDashboardAlert(`Saved locally, cloud sync queued (${error.message})`, "warning");
            await LocalSqliteStore.queueMutation({
              id: 'mut_' + Date.now(),
              restaurant_id: effectiveRestId,
              entity: 'MENU_ITEM',
              action: 'UPDATE',
              payload: { ...localDish, description: taggedDesc, previousName: prevDishName, recipePayloads: offlineRecipePayloads },
              created_at: new Date().toISOString()
            });
          }
        } else {
          const { error } = await supabase.from('menu_items_v2').insert([{
            id: dishId,
            name: trimmedName,
            category: finalCategory,
            subcategory: localDish.subcategory || '',
            base_price: priceNum,
            description: taggedDesc,
            is_veg: localDish.is_veg,
            is_available: true,
            restaurant_id: effectiveRestId
          }]).select();
          if (error) {
            console.error('[Menu] Cloud insert error:', error);
            showDashboardAlert(`Saved locally, cloud sync queued (${error.message})`, "warning");
            await LocalSqliteStore.queueMutation({
              id: 'mut_' + Date.now(),
              restaurant_id: effectiveRestId,
              entity: 'MENU_ITEM',
              action: 'INSERT',
              payload: { ...localDish, description: taggedDesc, previousName: prevDishName, recipePayloads: offlineRecipePayloads },
              created_at: new Date().toISOString()
            });
          }
        }

        // Always sync Recipe Usages cleanly (including clearing removed materials & dish renames)
        try {
          const namesToClear = [trimmedName];
          if (prevDishName && prevDishName.trim().toLowerCase() !== trimmedName.toLowerCase()) {
            namesToClear.push(prevDishName.trim());
          }
          await deleteRecipeRowsForDish(namesToClear, invIdsSnapshot, effectiveRestId);

          if (computedRecipeUsages.length > 0) {
            const fullRows = computedRecipeUsages.map((u) => ({
              restaurant_id: effectiveRestId,
              name: trimmedName,
              inventory_item_id: u.inventory_item_id,
              amount: u.amount_per_order,
              amount_per_order: u.amount_per_order,
              ingredient_cost_per_order: u.ingredient_cost_per_order,
              dish_price: priceNum,
            }));
            const { error: recErr } = await supabase.from('inventory_recipe_usage').insert(fullRows);
            if (recErr) {
              // Fallback if optional dish_price / restaurant_id columns aren't migrated yet
              const { error: fallbackRecErr } = await supabase.from('inventory_recipe_usage').insert(
                computedRecipeUsages.map((u) => ({
                  name: trimmedName,
                  inventory_item_id: u.inventory_item_id,
                  amount: u.amount_per_order,
                  amount_per_order: u.amount_per_order,
                  ingredient_cost_per_order: u.ingredient_cost_per_order,
                }))
              );
              if (fallbackRecErr) {
                console.error('[Menu] Recipe usage save error:', fallbackRecErr);
                showDashboardAlert(`Dish saved, but recipe link failed in cloud: ${fallbackRecErr.message}`, "error");
              }
            }
          }
        } catch (recEx: any) {
          console.warn('[Menu] Recipe usage sync warning:', recEx);
          showDashboardAlert(`Dish saved, recipe sync warning: ${recEx?.message || 'check RLS / SQL'}`, "warning");
        }
      } catch (cloudErr: any) {
        console.warn('[Menu] Cloud sync deferred:', cloudErr);
        showDashboardAlert(`Saved locally, cloud sync queued (${cloudErr?.message || 'offline'})`, "warning");
        await LocalSqliteStore.queueMutation({
          id: 'mut_' + Date.now(),
          restaurant_id: effectiveRestId,
          entity: 'MENU_ITEM',
          action: wasEditingId ? 'UPDATE' : 'INSERT',
          payload: { ...localDish, description: taggedDesc, previousName: prevDishName, recipePayloads: offlineRecipePayloads },
          created_at: new Date().toISOString()
        }).catch(() => {});
      } finally {
        OfflineSyncEngine.triggerSync();
        SyncBus.emit("MENU_UPDATED", effectiveRestId, { id: wasEditingId || dishId });
      }
    };
    runCloudSync();
  };

  const categoryOrder = ["Soups", "Quick Start", "Appetizers", "Main Course", "Breads", "Desserts", "Beverages"];

  const allCategories = useMemo(() => {
    const set = new Set<string>();
    menuItems.forEach((i) => {
      const trimmed = (i.category || '').trim();
      if (trimmed) set.add(trimmed);
    });
    return Array.from(set).sort((a, b) => {
      const idxA = categoryOrder.findIndex(c => c.toLowerCase() === a.toLowerCase());
      const idxB = categoryOrder.findIndex(c => c.toLowerCase() === b.toLowerCase());
      if (idxA === -1 && idxB === -1) return a.localeCompare(b);
      if (idxA === -1) return 1;
      if (idxB === -1) return -1;
      return idxA - idxB;
    });
  }, [menuItems]);

  // --- HIERARCHY & STOCK STATS LOGIC ---
  const stockStats = useMemo(() => {
    const base = menuItems.filter((item) => {
      if (dietaryFilter === "VEG" && !item.is_veg) return false;
      if (dietaryFilter === "NON_VEG" && item.is_veg) return false;
      return true;
    });
    const available = base.filter((i) => i.is_available).length;
    const outOfStockItems = base.filter((i) => !i.is_available);
    return {
      total: base.length,
      available,
      outOfStock: outOfStockItems.length,
      outOfStockItems,
    };
  }, [menuItems, dietaryFilter]);

  const categoryStockMap = useMemo(() => {
    const map = new Map<string, { total: number; available: number; outOfStock: number }>();
    menuItems.forEach((item) => {
      if (dietaryFilter === "VEG" && !item.is_veg) return;
      if (dietaryFilter === "NON_VEG" && item.is_veg) return;
      const key = (item.category || "General").trim().toLowerCase();
      const prev = map.get(key) || { total: 0, available: 0, outOfStock: 0 };
      prev.total += 1;
      if (item.is_available) prev.available += 1;
      else prev.outOfStock += 1;
      map.set(key, prev);
    });
    return map;
  }, [menuItems, dietaryFilter]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return menuItems.filter((item) => {
      if (dietaryFilter === "VEG" && !item.is_veg) return false;
      if (dietaryFilter === "NON_VEG" && item.is_veg) return false;
      if (stockFilter === "AVAILABLE" && !item.is_available) return false;
      if (stockFilter === "OUT_OF_STOCK" && item.is_available) return false;

      // Searching skips category lock so cashiers/managers never hit dead ends in the wrong tab
      if (!q && selectedCategoryFilter !== "ALL") {
        const itemCat = (item.category || "").trim().toLowerCase();
        const selCat = selectedCategoryFilter.trim().toLowerCase();
        if (itemCat !== selCat) return false;
      }

      if (q) {
        const matchName = (item.name || "").toLowerCase().includes(q);
        const matchCat = (item.category || "").toLowerCase().includes(q);
        const matchSub = (item.subcategory || "").toLowerCase().includes(q);
        const matchDesc = (item.description || "").toLowerCase().includes(q);
        return matchName || matchCat || matchSub || matchDesc;
      }
      return true;
    });
  }, [menuItems, searchQuery, selectedCategoryFilter, dietaryFilter, stockFilter]);

  const groupedHierarchy = useMemo(() => {
    return filteredItems.reduce((acc, item) => {
      const cat = (item.category || "General").trim();
      if (!acc[cat]) acc[cat] = {};
      const rawSub = (item.subcategory || "").trim();
      const isJunk = !rawSub || rawSub.toLowerCase() === "general" || rawSub.toLowerCase() === "empty" || rawSub.toLowerCase() === "hjk";
      const sub = isJunk ? "General" : rawSub;
      if (!acc[cat][sub]) acc[cat][sub] = [];
      acc[cat][sub].push(item);
      return acc;
    }, {} as Record<string, Record<string, MenuItem[]>>);
  }, [filteredItems]);

  const sortedCategories = useMemo(() => {
    return Object.keys(groupedHierarchy).sort((a, b) => {
      const idxA = categoryOrder.findIndex(c => c.toLowerCase() === a.toLowerCase());
      const idxB = categoryOrder.findIndex(c => c.toLowerCase() === b.toLowerCase());
      if (idxA === -1 && idxB === -1) return a.localeCompare(b);
      if (idxA === -1) return 1;
      if (idxB === -1) return -1;
      return idxA - idxB;
    });
  }, [groupedHierarchy]);

  const allCategoriesOptions = useMemo(() => {
    const set = new Set([...categoryOrder, ...allCategories]);
    if (form.category) set.add(form.category.trim());
    return Array.from(set);
  }, [allCategories, form.category]);

  const handleOpenEditItem = (item: MenuItem, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setEditingItemId(item.id);
    setEditingOriginalName(item.name);
    setPhotoError('');
    setFormError('');
    setIsCustomCategory(false);
    setCustomCategoryInput('');
    const { meta: existingCatalogMeta } = extractCatalogMeta(item as any);
    setEditingCatalogMeta(existingCatalogMeta);
    setForm({
      name: item.name,
      category: item.category,
      subcategory: item.subcategory || '',
      base_price: item.base_price.toString(),
      description: item.description || '',
      image_url: item.image_url || '',
      is_veg: item.is_veg,
      badge: item.badge || null,
    });
    setVariantsConfig(item.variantsConfig || getDefaultVariantsConfig(item.base_price));
    setRecipeIngredients(
      item.recipeUsages?.map((u) => {
        const qtyNum = Number(u.amount_per_order || u.amount || 0);
        const invMatch = inventory.find((i) => i.id === u.inventory_item_id);
        const unitCost = invMatch
          ? computeInventoryUnitCost(invMatch)
          : qtyNum > 0
            ? Number(u.ingredient_cost_per_order || 0) / qtyNum
            : 0;
        return {
          inventory_item_id: u.inventory_item_id,
          amount: qtyNum > 0 ? qtyNum.toString() : '1',
          name: invMatch?.name || u.inventory_name,
          cost: unitCost,
        };
      }) || []
    );
    setIsAddingMode(true);
    setSelectedItem(null);
  };

  const DietaryIndicator = ({ isVeg }: { isVeg: boolean }) => (
    <div
      className={`w-3.5 h-3.5 border flex items-center justify-center rounded-[3px] shrink-0 ${
        isVeg ? 'border-emerald-600 bg-white' : 'border-[#8B2500] bg-white'
      }`}
      title={isVeg ? 'Vegetarian' : 'Non-Vegetarian'}
    >
      <div
        className={`w-1.5 h-1.5 rounded-full ${
          isVeg ? 'bg-emerald-600' : 'bg-[#8B2500]'
        }`}
      />
    </div>
  );

  const IOSToggle = ({ active, onClick }: { active: boolean; onClick: (e: React.MouseEvent) => void }) => (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      title={active ? 'Available (Click to mark Out of Stock)' : 'Out of Stock (Click to mark Available)'}
      className={`relative inline-flex h-[22px] w-[38px] shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-hidden ${
        active ? 'bg-emerald-500 hover:bg-emerald-600' : 'bg-zinc-300 hover:bg-zinc-400'
      }`}
    >
      <span
        className={`pointer-events-none inline-block h-[18px] w-[18px] transform rounded-full bg-white shadow-xs transition duration-200 ease-in-out ${
          active ? 'translate-x-[16px]' : 'translate-x-0'
        }`}
      />
    </button>
  );

  return (
    <div className="w-full h-full flex flex-col bg-[#FAF8F7] text-zinc-900 font-sans relative overflow-hidden">
      
      {/* CENTERED POPUP FOR ADDING NEW OFFERING */}
      {isAddingMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6">
          <div className="absolute inset-0 bg-gray-900/40 backdrop-blur-sm animate-in fade-in duration-200" onClick={() => setIsAddingMode(false)} />
          <div className="relative w-full max-w-2xl max-h-[90vh] bg-white border border-transparent rounded-[24px] shadow-2xl flex flex-col animate-in zoom-in-95 duration-300 overflow-hidden">
             
             {/* Modal Header (Back to Menu style) */}
             <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between bg-white z-10 relative">
               <div className="flex items-center gap-3">
                 <button type="button" onClick={() => setIsAddingMode(false)} className="p-2 -ml-2 bg-gray-50 hover:bg-gray-100 text-gray-500 hover:text-gray-900 rounded-full transition-colors flex items-center justify-center">
                   <ArrowLeft size={18} /> 
                 </button>
                 <div>
                   <h2 className="text-[17px] font-bold text-gray-900 tracking-tight leading-tight">Back to Menu</h2>
                   <p className="text-[12px] text-gray-500 font-medium">{editingItemId ? `Editing "${form.name || 'Dish'}"` : "Create a new offering"}</p>
                 </div>
               </div>
               
               <div className="flex items-center gap-2">
                  <button type="submit" form="menu-form" disabled={isSubmitting || uploadingPhoto} className="px-5 py-2.5 bg-[#E46254] text-white text-[13px] font-medium rounded-xl hover:bg-[#D35546] disabled:opacity-50 transition-colors flex items-center gap-2 shadow-sm cursor-pointer">
                     {(isSubmitting || uploadingPhoto) && <Loader2 size={14} className="animate-spin"/>} {uploadingPhoto ? "Uploading Photo..." : editingItemId ? "Save Changes" : "Publish to Menu"}
                  </button>
               </div>
             </div>

             {/* Modal Body */}
             <div className="flex-1 overflow-y-auto p-6 md:p-8 bg-gray-50/50">
                <form id="menu-form" onSubmit={handleSubmit} className="flex flex-col gap-8 bg-white p-6 md:p-8 rounded-2xl border border-gray-100 shadow-sm max-w-xl mx-auto">
                   {formError && (
                     <div className="px-4 py-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700">
                       {formError}
                     </div>
                   )}

                   {/* Dish Photo Upload (ImageKit WebP · Raster Images Only) */}
                   <div
                     onDragOver={(e) => e.preventDefault()}
                     onDrop={(e) => {
                       e.preventDefault();
                       if (!uploadingPhoto && e.dataTransfer.files?.[0]) {
                         void handleDishImageUpload(e.dataTransfer.files[0]);
                       }
                     }}
                     className="p-4 rounded-2xl bg-gray-50/80 border border-gray-200/80 flex items-center gap-4"
                   >
                     {form.image_url ? (
                       <img
                         src={getOptimizedImageUrl(form.image_url, 240)}
                         alt="Dish preview"
                         className="w-18 h-18 rounded-xl object-cover object-center border border-gray-200 shrink-0 bg-white"
                       />
                     ) : (
                       <div className="w-18 h-18 rounded-xl border border-dashed border-gray-300 bg-white flex items-center justify-center text-gray-300 shrink-0">
                         <ImagePlus size={22} />
                       </div>
                     )}

                     <div className="flex-1 min-w-0 space-y-1">
                       <p className="text-[13px] font-semibold text-gray-900">Dish Photo (Optional)</p>
                       <p className="text-[11px] text-gray-500">JPG, PNG, or WebP image only · Syncs automatically to QR Menu</p>
                       {photoError && <p className="text-[11px] font-semibold text-rose-600">{photoError}</p>}
                       <div className="flex flex-wrap items-center gap-2 pt-1">
                         <label className="px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-[11.5px] font-semibold cursor-pointer inline-flex items-center gap-1.5">
                           {uploadingPhoto ? <Loader2 size={12} className="animate-spin" /> : <ImagePlus size={12} />}
                           <span>{uploadingPhoto ? "Uploading..." : form.image_url ? "Replace Image" : "Upload Image"}</span>
                           <input
                             type="file"
                             accept=".jpg,.jpeg,.png,.webp,.avif,image/jpeg,image/png,image/webp,image/avif"
                             disabled={uploadingPhoto}
                             onChange={handleDishPhotoSelect}
                             className="hidden"
                           />
                         </label>
                         {form.image_url && (
                           <button
                             type="button"
                             onClick={() => {
                               setPhotoError('');
                               setForm(prev => ({ ...prev, image_url: '' }));
                             }}
                             className="px-2.5 py-1.5 rounded-lg border border-gray-200 bg-white hover:bg-rose-50 text-rose-600 text-[11.5px] font-semibold cursor-pointer"
                           >
                             Remove
                           </button>
                         )}
                       </div>
                     </div>
                   </div>
                   
                   {/* General Info */}
                   <div className="flex flex-col gap-4">
                      <h3 className="text-[11px] font-bold text-gray-400 uppercase tracking-widest border-b border-gray-100 pb-2">General Information</h3>
                      
                      <div>
                        <label className="block text-[13px] font-medium text-gray-700 mb-1.5">Item Title</label>
                        <input required type="text" value={form.name} onChange={e=>setForm({...form, name: e.target.value})} placeholder="e.g. Signature Truffle Risotto" className="w-full px-4 py-2.5 border border-gray-200 bg-gray-50/50 rounded-xl text-[13px] font-medium focus:border-[#E46254] focus:bg-white outline-none transition-colors" />
                      </div>

                      <div className="grid grid-cols-2 gap-4">
                        <div>
                          <div className="flex items-center justify-between mb-1.5">
                            <label className="block text-[13px] font-medium text-gray-700">Primary Category</label>
                            <button
                              type="button"
                              onClick={() => {
                                setIsCustomCategory(!isCustomCategory);
                                if (!isCustomCategory) {
                                  setCustomCategoryInput('');
                                }
                              }}
                              className="text-[11px] font-semibold text-[#E46254] hover:underline cursor-pointer"
                            >
                              {isCustomCategory ? "Choose Existing" : "+ Custom"}
                            </button>
                          </div>
                          {isCustomCategory ? (
                            <input
                              type="text"
                              required
                              value={customCategoryInput}
                              onChange={e => {
                                setCustomCategoryInput(e.target.value);
                                setForm({ ...form, category: e.target.value });
                              }}
                              placeholder="e.g. Biryani, Combos, Chaat"
                              className="w-full px-4 py-2.5 border border-[#E46254] bg-white rounded-xl text-[13px] font-medium focus:border-[#E46254] outline-none"
                            />
                          ) : (
                            <select
                              value={form.category}
                              onChange={e => {
                                if (e.target.value === '__NEW__') {
                                  setIsCustomCategory(true);
                                  setCustomCategoryInput('');
                                } else {
                                  setForm({ ...form, category: e.target.value });
                                }
                              }}
                              className="w-full px-4 py-2.5 border border-gray-200 bg-gray-50/50 rounded-xl text-[13px] font-medium focus:border-[#E46254] outline-none"
                            >
                              {allCategoriesOptions.map(c => <option key={c} value={c}>{c}</option>)}
                              <option value="__NEW__">+ Add Custom Category...</option>
                            </select>
                          )}
                        </div>
                        <div>
                          <label className="block text-[13px] font-medium text-gray-700 mb-1.5">Sub-Category (Optional)</label>
                          <input type="text" value={form.subcategory} onChange={e=>setForm({...form, subcategory: e.target.value})} placeholder="e.g. Vegetarian" className="w-full px-4 py-2.5 border border-gray-200 bg-gray-50/50 rounded-xl text-[13px] font-medium focus:border-[#E46254] focus:bg-white outline-none transition-colors" />
                        </div>
                      </div>

                      <div>
                        <label className="block text-[13px] font-medium text-gray-700 mb-1.5">Menu Description (Customer Facing)</label>
                        <textarea rows={2} value={form.description} onChange={e=>setForm({...form, description: e.target.value})} placeholder="Brief enticing description for the customer menu..." className="w-full px-4 py-2.5 border border-gray-200 bg-gray-50/50 rounded-xl text-[13px] font-medium focus:border-[#E46254] focus:bg-white outline-none transition-colors resize-none" />
                      </div>
                   </div>

                   {/* Pricing, Portions & Quick Modifiers */}
                   <div className="flex flex-col gap-5">
                      <div className="flex items-center justify-between border-b border-gray-100 pb-2">
                         <div>
                            <h3 className="text-[11px] font-bold text-gray-400 uppercase tracking-widest">Pricing & Portions</h3>
                            <p className="text-[11.5px] text-gray-500 mt-0.5">Base price acts as the default Full portion.</p>
                         </div>
                      </div>
                      
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
                        <div>
                          <label className="block text-[13px] font-medium text-gray-700 mb-1.5">
                            Retail Price / Full (₹) <span className="text-[#E46254]">*</span>
                          </label>
                          <input
                            required
                            type="number"
                            value={form.base_price}
                            onChange={(e) => setForm({ ...form, base_price: e.target.value })}
                            placeholder="e.g. 320"
                            className="w-full px-4 py-2.5 border border-gray-200 bg-gray-50/50 rounded-xl text-[13px] font-medium focus:border-[#E46254] focus:bg-white outline-none transition-colors font-mono"
                          />
                        </div>

                        {/* Veg / Non-Veg Selector */}
                        <div>
                          <label className="block text-[13px] font-medium text-gray-700 mb-1.5">Dietary Type</label>
                          <div className="flex items-center gap-2 p-1 bg-gray-100/70 rounded-xl">
                            <button
                              type="button"
                              onClick={() => setForm({ ...form, is_veg: true })}
                              className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                                form.is_veg
                                  ? "bg-white text-emerald-700 shadow-2xs"
                                  : "text-gray-500 hover:text-gray-900"
                              }`}
                            >
                              <span className="w-2 h-2 rounded-full bg-emerald-500" />
                              <span>Vegetarian</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setForm({ ...form, is_veg: false })}
                              className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                                !form.is_veg
                                  ? "bg-white text-[#C2410C] shadow-2xs"
                                  : "text-gray-500 hover:text-gray-900"
                              }`}
                            >
                              <span className="w-2 h-2 rounded-full bg-[#E46254]" />
                              <span>Non-Veg</span>
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* Dish Highlight Badge Selector */}
                      <div>
                        <label className="block text-[13px] font-medium text-gray-700 mb-1.5">Dish Highlight Badge (Optional)</label>
                        <div className="flex flex-wrap gap-2">
                          {([
                            { key: null, label: "None" },
                            { key: "BESTSELLER", label: "Bestseller", color: "text-amber-700 bg-amber-50 border-amber-300" },
                            { key: "CHEF_SIGNATURE", label: "Chef's Signature", color: "text-purple-700 bg-purple-50 border-purple-300" },
                            { key: "SPECIAL", label: "Special", color: "text-blue-700 bg-blue-50 border-blue-300" },
                            { key: "MUST_TRY", label: "Must Try", color: "text-rose-700 bg-rose-50 border-rose-300" }
                          ] as const).map((b) => (
                            <button
                              key={b.label}
                              type="button"
                              onClick={() => setForm({ ...form, badge: b.key as any })}
                              className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all cursor-pointer ${
                                form.badge === b.key
                                  ? "bg-zinc-900 text-white border-zinc-900 shadow-xs"
                                  : "bg-white text-zinc-600 border-zinc-200 hover:border-zinc-300"
                              }`}
                            >
                              {b.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* TOGGLE 1: PORTIONS / SIZES (HALF / FULL) */}
                      <div className="bg-gray-50/70 border border-gray-200/80 rounded-2xl p-4 space-y-3">
                        <div className="flex items-center justify-between">
                          <div>
                            <span className="text-[13px] font-semibold text-gray-800 block">
                              Portion Sizes (e.g. Half / Full)
                            </span>
                            <span className="text-[11.5px] text-gray-500">
                              Offer portion sizes like Half, Full, Quarter, or Large.
                            </span>
                          </div>
                          <IOSToggle
                            active={variantsConfig.hasPortions}
                            onClick={(e) => {
                              e.preventDefault();
                              setVariantsConfig((prev) => ({
                                ...prev,
                                hasPortions: !prev.hasPortions,
                              }));
                            }}
                          />
                        </div>

                        {variantsConfig.hasPortions && (
                          <div className="space-y-2 pt-2 border-t border-gray-200/60 animate-in fade-in duration-200">
                            <div className="grid grid-cols-12 gap-2 text-[11px] font-bold text-gray-400 uppercase tracking-wider px-1">
                              <div className="col-span-6">Portion Name</div>
                              <div className="col-span-5">Price (₹)</div>
                              <div className="col-span-1"></div>
                            </div>

                            {variantsConfig.portions.map((portion, idx) => {
                              const isBasePortion = idx === 0 || portion.isDefault || portion.name.toLowerCase() === "full";
                              return (
                                <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                                  <div className="col-span-6 relative">
                                    <input
                                      type="text"
                                      value={portion.name}
                                      onChange={(e) => {
                                        const next = [...variantsConfig.portions];
                                        next[idx].name = e.target.value;
                                        setVariantsConfig({ ...variantsConfig, portions: next });
                                      }}
                                      className="w-full px-3 py-1.5 bg-white border border-gray-200 rounded-lg text-xs font-semibold text-gray-800 outline-none focus:border-[#E46254]"
                                      placeholder={isBasePortion ? "e.g. Full / Regular / Base" : "e.g. Half / Small"}
                                    />
                                    {isBasePortion && (
                                      <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[9.5px] font-bold text-gray-400 uppercase bg-gray-200/60 px-1.5 py-0.5 rounded">
                                        Base
                                      </span>
                                    )}
                                  </div>

                                  <div className="col-span-5">
                                    <input
                                      type="number"
                                      value={isBasePortion ? form.base_price : portion.price}
                                      disabled={isBasePortion}
                                      onChange={(e) => {
                                        const next = [...variantsConfig.portions];
                                        next[idx].price = Number(e.target.value) || 0;
                                        setVariantsConfig({ ...variantsConfig, portions: next });
                                      }}
                                      className="w-full px-3 py-1.5 bg-white border border-gray-200 rounded-lg text-xs font-mono font-semibold text-gray-800 outline-none focus:border-[#E46254] disabled:bg-gray-100 disabled:text-gray-500"
                                      placeholder="0"
                                    />
                                  </div>

                                  <div className="col-span-1 flex justify-center">
                                    {!isBasePortion && variantsConfig.portions.length > 1 && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setVariantsConfig({
                                            ...variantsConfig,
                                            portions: variantsConfig.portions.filter((_, i) => i !== idx),
                                          });
                                        }}
                                        className="p-1 text-gray-400 hover:text-red-500 rounded transition-colors cursor-pointer"
                                      >
                                        <Trash2 size={13} />
                                      </button>
                                    )}
                                  </div>
                                </div>
                              );
                            })}

                            <button
                              type="button"
                              onClick={() => {
                                setVariantsConfig({
                                  ...variantsConfig,
                                  portions: [
                                    ...variantsConfig.portions,
                                    { name: "Quarter", price: Math.round(Number(form.base_price || 0) * 0.4), isDefault: false },
                                  ],
                                });
                              }}
                              className="text-[11.5px] font-semibold text-[#E46254] hover:text-[#C2410C] flex items-center gap-1 pt-1 cursor-pointer transition-colors"
                            >
                              <Plus size={13} /> + Add Another Size (e.g. Quarter, Large)
                            </button>
                          </div>
                        )}
                      </div>

                      {/* TOGGLE 2: ADD-ONS & EXTRAS */}
                      <div className="bg-gray-50/70 border border-gray-200/80 rounded-2xl p-4 space-y-3">
                        <div className="flex items-center justify-between">
                          <div>
                            <span className="text-[13px] font-semibold text-gray-800 block">
                              Add-ons & Extras
                            </span>
                            <span className="text-[11.5px] text-gray-500">
                              Optional paid upgrades like Extra Butter, Extra Cheese, or Dip.
                            </span>
                          </div>
                          <IOSToggle
                            active={variantsConfig.hasAddons}
                            onClick={(e) => {
                              e.preventDefault();
                              setVariantsConfig((prev) => ({
                                ...prev,
                                hasAddons: !prev.hasAddons,
                              }));
                            }}
                          />
                        </div>

                        {variantsConfig.hasAddons && (
                          <div className="space-y-2 pt-2 border-t border-gray-200/60 animate-in fade-in duration-200">
                            <div className="grid grid-cols-12 gap-2 text-[11px] font-bold text-gray-400 uppercase tracking-wider px-1">
                              <div className="col-span-7">Add-on Name</div>
                              <div className="col-span-4">Extra Price (₹)</div>
                              <div className="col-span-1"></div>
                            </div>

                            {variantsConfig.addons.map((addon, idx) => (
                              <div key={addon.id || idx} className="grid grid-cols-12 gap-2 items-center">
                                <div className="col-span-7">
                                  <input
                                    type="text"
                                    value={addon.name}
                                    onChange={(e) => {
                                      const next = [...variantsConfig.addons];
                                      next[idx].name = e.target.value;
                                      setVariantsConfig({ ...variantsConfig, addons: next });
                                    }}
                                    className="w-full px-3 py-1.5 bg-white border border-gray-200 rounded-lg text-xs font-semibold text-gray-800 outline-none focus:border-[#E46254]"
                                    placeholder="e.g. Extra Butter"
                                  />
                                </div>
                                <div className="col-span-4">
                                  <input
                                    type="number"
                                    value={addon.price || ""}
                                    onChange={(e) => {
                                      const next = [...variantsConfig.addons];
                                      next[idx].price = Number(e.target.value) || 0;
                                      setVariantsConfig({ ...variantsConfig, addons: next });
                                    }}
                                    className="w-full px-3 py-1.5 bg-white border border-gray-200 rounded-lg text-xs font-mono font-semibold text-gray-800 outline-none focus:border-[#E46254]"
                                    placeholder="0"
                                  />
                                </div>
                                <div className="col-span-1 flex justify-center">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setVariantsConfig({
                                        ...variantsConfig,
                                        addons: variantsConfig.addons.filter((_, i) => i !== idx),
                                      });
                                    }}
                                    className="p-1 text-gray-400 hover:text-red-500 rounded transition-colors cursor-pointer"
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                </div>
                              </div>
                            ))}

                            <button
                              type="button"
                              onClick={() => {
                                setVariantsConfig({
                                  ...variantsConfig,
                                  addons: [
                                    ...variantsConfig.addons,
                                    { id: `addon_${Date.now()}`, name: "", price: 20 },
                                  ],
                                });
                              }}
                              className="text-[11.5px] font-semibold text-[#E46254] hover:text-[#C2410C] flex items-center gap-1 pt-1 cursor-pointer transition-colors"
                            >
                              <Plus size={13} /> + Add Another Add-on
                            </button>
                          </div>
                        )}
                      </div>

                      {/* TOGGLE 3: QUICK KITCHEN PREP TAGS */}
                      <div className="bg-gray-50/70 border border-gray-200/80 rounded-2xl p-4 space-y-3">
                        <div>
                          <span className="text-[13px] font-semibold text-gray-800 block">
                            Quick Prep Tags (1-Tap Chef Notes)
                          </span>
                          <span className="text-[11.5px] text-gray-500">
                            Pre-configured tags available to staff so they don't have to type.
                          </span>
                        </div>

                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {COMMON_PREP_TAGS.map((tag) => {
                            const isSelected = variantsConfig.prepTags.includes(tag);
                            return (
                              <button
                                key={tag}
                                type="button"
                                onClick={() => {
                                  setVariantsConfig((prev) => ({
                                    ...prev,
                                    prepTags: isSelected
                                      ? prev.prepTags.filter((t) => t !== tag)
                                      : [...prev.prepTags, tag],
                                  }));
                                }}
                                className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-all cursor-pointer ${
                                  isSelected
                                    ? "bg-zinc-900 text-white border-zinc-900 shadow-2xs"
                                    : "bg-white text-gray-600 border-gray-200 hover:border-gray-300"
                                }`}
                              >
                                {isSelected && <span className="mr-1">✓</span>}
                                {tag}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                   </div>

                   {/* Recipe Builder */}
                   <div className="flex flex-col gap-4">
                      {(() => {
                        const totalRecipeCost = recipeIngredients.reduce((s, r) => s + (Number(r.amount) * (r.cost || 0)), 0);
                        const sellPrice = Number(form.base_price) || 0;
                        const foodCostPct = sellPrice > 0 && totalRecipeCost > 0 ? (totalRecipeCost / sellPrice) * 100 : 0;
                        return (
                          <div className="flex items-center justify-between border-b border-gray-100 pb-2 gap-2 flex-wrap">
                             <h3 className="text-[11px] font-bold text-gray-400 uppercase tracking-widest">Recipe &amp; Cost Economics</h3>
                             {recipeIngredients.length > 0 && (
                               <div className="flex items-center gap-2">
                                 <span className="text-[12px] font-semibold text-gray-900 bg-gray-100 px-2.5 py-1 rounded-md tabular-nums">
                                   Plate Cost: {formatCleanInr(totalRecipeCost, true)}
                                 </span>
                                 {foodCostPct > 0 && (
                                   <span
                                     className={`text-[11px] font-bold px-2.5 py-1 rounded-md tabular-nums ${
                                       foodCostPct <= 35
                                         ? 'bg-emerald-50 text-emerald-700'
                                         : foodCostPct <= 50
                                           ? 'bg-amber-50 text-amber-800'
                                           : 'bg-rose-50 text-rose-700'
                                     }`}
                                   >
                                     {formatCleanNumber(foodCostPct, 1)}% Food Cost
                                   </span>
                                 )}
                               </div>
                             )}
                          </div>
                        );
                      })()}

                      <div className="bg-gray-50/50 rounded-2xl border border-gray-200/60 p-5">
                          <div className="relative mb-4 group font-satoshi">
                            <select defaultValue="" onChange={(e) => { handleAddIngredientToRecipe(e.target.value); e.target.value = ''; }} className="w-full px-4 py-3 border-2 border-gray-100 hover:border-[#E46254]/30 bg-white rounded-2xl text-[14px] font-medium text-gray-700 focus:border-[#E46254] focus:ring-4 focus:ring-[#E46254]/10 outline-none transition-all cursor-pointer appearance-none shadow-sm">
                                <option value="" disabled hidden>Search or add material...</option>
                                <option value="NEW_MATERIAL" className="font-bold text-[#E46254] py-2">✨ Create New Material...</option>
                                {inventory.map(inv => (
                                  <option key={inv.id} value={inv.id} className="py-2 text-gray-700">
                                    {inv.name} • {formatReadableRecipeRate(inv)}
                                  </option>
                                ))}
                            </select>
                            <div className="absolute right-4 top-1/2 -translate-y-1/2 pointer-events-none text-gray-400 group-hover:text-[#E46254] transition-colors">
                              <Plus size={18} />
                            </div>
                          </div>

                          {recipeIngredients.length > 0 ? (
                           <div className="flex flex-col gap-2.5">
                             {recipeIngredients.map((ing, idx) => (
                               <div key={idx} className="flex items-center gap-3 bg-white p-3 rounded-xl border border-gray-200/60 shadow-[0_2px_8px_rgba(0,0,0,0.02)]">
                                 <span className="text-[13px] font-semibold text-gray-900 flex-1 truncate">{ing.name}</span>
                                 <div className="flex items-center gap-2">
                                   <input type="number" step="0.01" value={ing.amount} onChange={(e) => {
                                      const val = e.target.value;
                                      setRecipeIngredients(prev => prev.map((row, i) => i === idx ? { ...row, amount: val } : row));
                                   }} className="w-16 px-2 py-1.5 border border-gray-200 rounded-lg text-center text-[13px] font-medium outline-none focus:border-[#E46254]" />
                                   <span className="text-[12px] font-medium text-gray-500 w-8">{inventory.find(i => i.id === ing.inventory_item_id)?.recipeUnit}</span>
                                 </div>
                                 <span className="text-[13px] font-semibold text-gray-900 w-20 text-right tabular-nums">{formatCleanInr(Number(ing.amount) * (ing.cost || 0), true)}</span>
                                 <button type="button" onClick={() => setRecipeIngredients(recipeIngredients.filter((_, i) => i !== idx))} className="text-gray-400 hover:text-red-500 p-1 ml-1 transition-colors"><X size={14}/></button>
                               </div>
                             ))}
                           </div>
                         ) : (
                           <div className="text-center py-6 px-4 border border-dashed border-gray-200 rounded-xl bg-white">
                             <span className="text-[13px] text-gray-500 font-medium">No materials added. Select from the dropdown to start building the recipe and calculating margins.</span>
                           </div>
                         )}
                      </div>
                   </div>
                </form>
             </div>
          </div>
        </div>
      )}

      <div className="flex-1 flex flex-col min-h-0 w-full overflow-hidden">
        {/* QUIET LUXURY TOP BAR: Editorial Underline Tabs + Minimal Dietary & View Switch */}
        <div className="bg-white border-b border-zinc-200/70 px-4 sm:px-6 lg:px-8 flex flex-wrap items-center justify-between gap-3 shrink-0 z-20">
          {/* Left: Clean Underline Stock Tabs */}
          <div className="flex items-center gap-5 sm:gap-6">
            <button
              type="button"
              onClick={() => setStockFilter('ALL')}
              className={`py-3 -mb-px text-[13px] border-b-2 transition-colors cursor-pointer flex items-center gap-1.5 ${
                stockFilter === 'ALL'
                  ? 'border-[#E46254] text-zinc-950 font-semibold'
                  : 'border-transparent text-zinc-500 hover:text-zinc-800 font-medium'
              }`}
            >
              <span>All</span>
              <span className={`text-[11px] font-mono tabular-nums ${stockFilter === 'ALL' ? 'text-[#E46254]' : 'text-zinc-400'}`}>
                {stockStats.total}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setStockFilter('AVAILABLE')}
              className={`py-3 -mb-px text-[13px] border-b-2 transition-colors cursor-pointer flex items-center gap-1.5 ${
                stockFilter === 'AVAILABLE'
                  ? 'border-[#E46254] text-zinc-950 font-semibold'
                  : 'border-transparent text-zinc-500 hover:text-zinc-800 font-medium'
              }`}
            >
              <span>Live</span>
              <span className={`text-[11px] font-mono tabular-nums ${stockFilter === 'AVAILABLE' ? 'text-[#E46254]' : 'text-zinc-400'}`}>
                {stockStats.available}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setStockFilter('OUT_OF_STOCK')}
              className={`py-3 -mb-px text-[13px] border-b-2 transition-colors cursor-pointer flex items-center gap-1.5 ${
                stockFilter === 'OUT_OF_STOCK'
                  ? 'border-[#E46254] text-zinc-950 font-semibold'
                  : 'border-transparent text-zinc-500 hover:text-zinc-800 font-medium'
              }`}
            >
              <span>Out of Stock</span>
              <span className={`text-[11px] font-mono tabular-nums ${
                stockFilter === 'OUT_OF_STOCK'
                  ? 'text-[#E46254]'
                  : stockStats.outOfStock > 0
                    ? 'text-zinc-700 font-semibold'
                    : 'text-zinc-400'
              }`}>
                {stockStats.outOfStock}
              </span>
            </button>

            {stockFilter === 'OUT_OF_STOCK' && stockStats.outOfStock > 0 && (
              <button
                type="button"
                onClick={() =>
                  toggleCategoryAvailability(
                    stockStats.outOfStockItems,
                    true,
                    `Restored ${stockStats.outOfStock} out-of-stock ${stockStats.outOfStock === 1 ? 'dish' : 'dishes'} to Live`
                  )
                }
                className="ml-1 px-3 py-1 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white text-[11.5px] font-semibold transition-colors cursor-pointer flex items-center gap-1.5"
              >
                <Check size={12} strokeWidth={2.5} />
                <span>Restore All</span>
              </button>
            )}
          </div>

          {/* Right: Quiet Search Tag + Borderless Dietary Links + Minimal View Icons */}
          <div className="flex items-center gap-3 ml-auto py-2">
            {searchQuery.trim() && (
              <span className="hidden lg:inline-flex items-center gap-1.5 text-[11px] font-medium text-zinc-500 bg-zinc-100/80 px-2.5 py-1 rounded-full">
                <span>&ldquo;{searchQuery}&rdquo; across all categories</span>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    window.dispatchEvent(new CustomEvent('menu_search_reset'));
                  }}
                  className="text-zinc-400 hover:text-zinc-800 cursor-pointer"
                  title="Clear search"
                >
                  <X size={11} />
                </button>
              </span>
            )}

            <div className="flex items-center gap-1 text-xs">
              {(['ALL', 'VEG', 'NON_VEG'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setDietaryFilter(mode)}
                  className={`px-2.5 py-1 rounded-full transition-colors cursor-pointer flex items-center gap-1.5 ${
                    dietaryFilter === mode
                      ? 'bg-zinc-100 text-zinc-950 font-semibold'
                      : 'text-zinc-400 hover:text-zinc-800 font-medium'
                  }`}
                >
                  {mode !== 'ALL' && (
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        mode === 'VEG' ? 'bg-emerald-500' : 'bg-[#8B2500]'
                      }`}
                    />
                  )}
                  <span>{mode === 'ALL' ? 'All' : mode === 'VEG' ? 'Veg' : 'Non-Veg'}</span>
                </button>
              ))}
            </div>

            <div className="h-4 w-px bg-zinc-200/80" />

            <div className="flex items-center gap-0.5" title="Switch View">
              <button
                type="button"
                onClick={() => handleSetViewMode('GRID')}
                className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                  viewMode === 'GRID' ? 'bg-zinc-100 text-zinc-900' : 'text-zinc-400 hover:text-zinc-700'
                }`}
                title="Grid View"
              >
                <LayoutGrid size={15} />
              </button>
              <button
                type="button"
                onClick={() => handleSetViewMode('LIST')}
                className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                  viewMode === 'LIST' ? 'bg-zinc-100 text-zinc-900' : 'text-zinc-400 hover:text-zinc-700'
                }`}
                title="List View"
              >
                <List size={15} />
              </button>
            </div>
          </div>
        </div>

        {/* TWO-COLUMN WORKSPACE: Calm Left Rail + Minimal Catalog Canvas */}
        <div className="flex-1 flex flex-col md:flex-row min-h-0 overflow-hidden">
          {/* Mobile Horizontal Category Strip */}
          <div className="flex md:hidden items-center gap-1.5 overflow-x-auto px-3.5 py-2 bg-[#FAF8F7] border-b border-zinc-200/65 no-scrollbar shrink-0">
            <button
              type="button"
              onClick={() => setSelectedCategoryFilter('ALL')}
              className={`px-3 py-1.5 rounded-xl text-[12.5px] transition-all shrink-0 cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                selectedCategoryFilter === 'ALL'
                  ? 'bg-white text-zinc-950 font-semibold shadow-xs ring-1 ring-zinc-900/[0.06]'
                  : 'text-zinc-600 hover:bg-white/70 font-medium'
              }`}
            >
              {selectedCategoryFilter === 'ALL' && <span className="w-1.5 h-1.5 rounded-full bg-[#E46254]" />}
              <span>All Items</span>
            </button>
            {allCategories.map((cat) => {
              const active = selectedCategoryFilter.trim().toLowerCase() === cat.trim().toLowerCase();
              return (
                <button
                  type="button"
                  key={cat}
                  onClick={() => setSelectedCategoryFilter(cat)}
                  className={`px-3 py-1.5 rounded-xl text-[12.5px] transition-all shrink-0 cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                    active
                      ? 'bg-white text-zinc-950 font-semibold shadow-xs ring-1 ring-zinc-900/[0.06]'
                      : 'text-zinc-600 hover:bg-white/70 font-medium'
                  }`}
                >
                  {active && <span className="w-1.5 h-1.5 rounded-full bg-[#E46254]" />}
                  <span>{cat}</span>
                </button>
              );
            })}
          </div>

          {/* Desktop Unified-Canvas Left Category Rail */}
          <aside className="hidden md:flex md:w-[192px] lg:w-[208px] xl:w-[220px] shrink-0 flex-col border-r border-zinc-200/60 bg-[#FAF8F7] overflow-y-auto py-4 px-3 gap-1 aesthetic-bar">
            <button
              type="button"
              onClick={() => setSelectedCategoryFilter('ALL')}
              className={`group w-full min-h-[40px] text-left px-3 py-2 rounded-xl text-[13px] tracking-[-0.01em] leading-snug transition-all cursor-pointer select-none flex items-center justify-between gap-2 shrink-0 ${
                selectedCategoryFilter === 'ALL'
                  ? 'bg-white text-zinc-950 font-semibold shadow-[0_1px_4px_rgba(0,0,0,0.05),0_0_0_1px_rgba(0,0,0,0.04)]'
                  : 'text-zinc-500 hover:text-zinc-900 hover:bg-white/60 font-medium'
              }`}
            >
              <span className="flex items-center gap-2 min-w-0">
                {selectedCategoryFilter === 'ALL' && (
                  <span className="w-[3px] h-4 rounded-full bg-[#E46254] shrink-0" />
                )}
                <span className="truncate">All Items</span>
              </span>
              <span
                className={`font-mono text-[11px] tabular-nums shrink-0 ${
                  selectedCategoryFilter === 'ALL' ? 'text-[#E46254] font-semibold' : 'text-zinc-400'
                }`}
              >
                {stockStats.total}
              </span>
            </button>

            {allCategories.length > 0 && (
              <>
                <div className="my-2 mx-1.5 border-t border-zinc-200/60 shrink-0" />
                <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.11em] text-zinc-400 select-none shrink-0">
                  Categories
                </div>
                {allCategories.map((cat) => {
                  const catStats = categoryStockMap.get(cat.trim().toLowerCase()) || { total: 0, available: 0, outOfStock: 0 };
                  const active = selectedCategoryFilter.trim().toLowerCase() === cat.trim().toLowerCase();
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setSelectedCategoryFilter(cat)}
                      title={`${cat} (${catStats.available}/${catStats.total} live)`}
                      className={`group w-full min-h-[40px] text-left px-3 py-2 rounded-xl text-[13px] tracking-[-0.01em] leading-snug transition-all cursor-pointer select-none flex items-center justify-between gap-2 shrink-0 ${
                        active
                          ? 'bg-white text-zinc-950 font-semibold shadow-[0_1px_4px_rgba(0,0,0,0.05),0_0_0_1px_rgba(0,0,0,0.04)]'
                          : 'text-zinc-500 hover:text-zinc-900 hover:bg-white/60 font-medium'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        {active && (
                          <span className="w-[3px] h-4 rounded-full bg-[#E46254] shrink-0" />
                        )}
                        <span className="line-clamp-2 break-words">{cat}</span>
                      </span>
                      <span
                        className={`font-mono text-[11px] tabular-nums shrink-0 ${
                          active ? 'text-[#E46254] font-semibold' : 'text-zinc-400'
                        }`}
                      >
                        {catStats.total}
                      </span>
                    </button>
                  );
                })}
              </>
            )}
          </aside>

          {/* Right Scrollable Catalog Content */}
          <div className="flex-1 overflow-y-auto px-4 sm:px-6 lg:px-8 py-5 pb-24 aesthetic-bar">
            {cloudNotice && (
              <div className="mb-4 px-4 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-800 flex items-center justify-between gap-2">
                <span>{cloudNotice}</span>
                <button type="button" onClick={() => setCloudNotice('')} className="text-amber-600 hover:text-amber-900 cursor-pointer">
                  <X size={14} />
                </button>
              </div>
            )}

            {/* EMPTY STATE */}
            {!isLoading && sortedCategories.length === 0 && (
              <div className="flex flex-col items-center justify-center py-24 text-center animate-in fade-in">
                <div className="w-14 h-14 rounded-2xl bg-white border border-zinc-200/80 flex items-center justify-center text-zinc-400 mb-4 shadow-2xs">
                  <ChefHat size={28} strokeWidth={1.75} />
                </div>
                <h3 className="text-base font-semibold text-zinc-900 mb-1">
                  {stockFilter === 'OUT_OF_STOCK' && !searchQuery
                    ? 'Every dish is live!'
                    : 'No menu items found'}
                </h3>
                <p className="text-xs text-zinc-500 max-w-sm mb-5">
                  {stockFilter === 'OUT_OF_STOCK' && !searchQuery
                    ? 'No dishes are currently marked out of stock.'
                    : searchQuery || selectedCategoryFilter !== 'ALL' || dietaryFilter !== 'ALL' || stockFilter !== 'ALL'
                      ? 'No dishes match the current filters. Reset filters to see your full catalog.'
                      : 'Your menu catalog is currently empty. Get started by adding your first dish.'}
                </p>
                <div className="flex items-center gap-3">
                  {(searchQuery || selectedCategoryFilter !== 'ALL' || dietaryFilter !== 'ALL' || stockFilter !== 'ALL') && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedCategoryFilter('ALL');
                        setDietaryFilter('ALL');
                        setStockFilter('ALL');
                        setSearchQuery('');
                        window.dispatchEvent(new CustomEvent('menu_search_reset'));
                      }}
                      className="px-4 py-2 bg-white hover:bg-zinc-100 text-zinc-800 border border-zinc-200 rounded-xl font-semibold text-xs transition-colors cursor-pointer shadow-2xs"
                    >
                      Clear All Filters
                    </button>
                  )}
                  <button
                    onClick={handleOpenCreateModal}
                    className="bg-[#E46254] hover:bg-[#d55345] text-white px-4 py-2 rounded-xl font-semibold text-xs shadow-xs transition-colors cursor-pointer flex items-center gap-1.5"
                  >
                    <Plus size={14} /> Add First Dish
                  </button>
                </div>
              </div>
            )}

            {/* MENU CATEGORIES & CARDS / LIST */}
            <div className="flex flex-col gap-7">
              {sortedCategories.map((category) => {
                const subCategories = groupedHierarchy[category];
                const allItemsInCategory = Object.values(subCategories).flat();
                const liveCount = allItemsInCategory.filter((i) => i.is_available).length;
                const totalCount = allItemsInCategory.length;
                const allCatAvailable = liveCount === totalCount && totalCount > 0;
                const anyCatAvailable = liveCount > 0;

                const formatBadgeLabel = (badge: MenuItem['badge']) =>
                  badge === 'CHEF_SIGNATURE'
                    ? "Chef's"
                    : badge === 'MUST_TRY'
                      ? 'Must Try'
                      : badge;

                const formatItemPrice = (item: MenuItem) => {
                  const hasPortions = Boolean(item.variantsConfig?.hasPortions && item.variantsConfig.portions.length > 0);
                  if (hasPortions && item.variantsConfig?.portions) {
                    return (
                      item.variantsConfig.portions
                        .filter((p) => p && p.price !== undefined && p.price !== null)
                        .map((p) => `${p.name ? p.name + ' ' : ''}₹${p.price}`)
                        .join(' · ') || formatCurrency(item.base_price)
                    );
                  }
                  return formatCurrency(item.base_price);
                };

                return (
                  <div key={category} className="flex flex-col gap-3">
                    {/* Quiet Category Heading */}
                    <div className="flex items-center justify-between gap-3 py-1">
                      <div className="flex items-baseline gap-2.5 min-w-0">
                        <h2 className="text-[16px] font-bold text-zinc-950 tracking-tight truncate">
                          {category}
                        </h2>
                        <span className="text-xs font-mono text-zinc-400 tabular-nums shrink-0">
                          {allCatAvailable
                            ? totalCount
                            : `${liveCount} of ${totalCount} live`}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0" title={anyCatAvailable ? `Turn off all ${totalCount} items in ${category}` : `Enable all ${totalCount} items in ${category}`}>
                        <IOSToggle
                          active={anyCatAvailable}
                          onClick={() =>
                            toggleCategoryAvailability(
                              allItemsInCategory,
                              !anyCatAvailable,
                              `${!anyCatAvailable ? 'Enabled' : 'Disabled'} all ${totalCount} items in ${category}`
                            )
                          }
                        />
                      </div>
                    </div>

                    <div className="flex flex-col gap-4">
                      {Object.keys(subCategories).map((subcat) => {
                        const items = subCategories[subcat];
                        const subLive = items.filter((i) => i.is_available).length;
                        const isSubAnyAvailable = subLive > 0;
                        const showSubcatHeader =
                          subcat &&
                          subcat !== 'General' &&
                          subcat !== 'EMPTY' &&
                          subcat.toLowerCase() !== 'hjk';

                        return (
                          <div key={subcat} className="flex flex-col gap-2.5">
                            {showSubcatHeader && (
                              <div className="flex items-center justify-between px-0.5">
                                <h3 className="text-[11.5px] font-semibold text-zinc-400 uppercase tracking-wider">
                                  {subcat} · {subLive}/{items.length}
                                </h3>
                                <IOSToggle
                                  active={isSubAnyAvailable}
                                  onClick={() =>
                                    toggleCategoryAvailability(
                                      items,
                                      !isSubAnyAvailable,
                                      `${!isSubAnyAvailable ? 'Enabled' : 'Disabled'} ${items.length} items in ${subcat}`
                                    )
                                  }
                                />
                              </div>
                            )}

                            {viewMode === 'LIST' ? (
                              /* CLEAN LINEAR / NOTION-STYLE AVAILABILITY LEDGER */
                              <div className="bg-white rounded-2xl border border-zinc-200/70 divide-y divide-zinc-100 overflow-hidden shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
                                {items.map((item) => (
                                  <div
                                    key={item.id}
                                    onClick={() => setSelectedItem(item)}
                                    className="group px-4 py-3 flex items-center justify-between gap-4 hover:bg-[#FAF8F7]/80 transition-colors cursor-pointer"
                                  >
                                    <div className="flex items-center gap-3.5 min-w-0 flex-1">
                                      {item.image_url ? (
                                        <img
                                          src={getOptimizedImageUrl(item.image_url, 120)}
                                          alt={item.name}
                                          loading="lazy"
                                          className={`w-10 h-10 rounded-xl object-cover shrink-0 transition-all ${
                                            item.is_available ? '' : 'grayscale opacity-40'
                                          }`}
                                        />
                                      ) : (
                                        <div className={`w-10 h-10 rounded-xl bg-zinc-50 border border-zinc-200/50 flex items-center justify-center shrink-0 ${
                                          item.is_available ? 'text-zinc-400' : 'text-zinc-300 opacity-60'
                                        }`}>
                                          <ChefHat size={16} strokeWidth={1.75} />
                                        </div>
                                      )}

                                      <div className="min-w-0 flex-1">
                                        <div className="flex items-center gap-2 min-w-0">
                                          <DietaryIndicator isVeg={item.is_veg} />
                                          <span
                                            className={`text-[13.5px] font-semibold tracking-tight truncate transition-colors ${
                                              item.is_available
                                                ? 'text-zinc-900 group-hover:text-[#E46254]'
                                                : 'text-zinc-400'
                                            }`}
                                          >
                                            {item.name}
                                          </span>
                                          {item.badge && (
                                            <span className="text-[9.5px] font-bold px-1.5 py-0.5 rounded uppercase tracking-wider bg-[#E46254]/10 text-[#E46254] shrink-0">
                                              {formatBadgeLabel(item.badge)}
                                            </span>
                                          )}
                                        </div>
                                      </div>
                                    </div>

                                    <div className="flex items-center gap-4 shrink-0">
                                      <span className={`text-[13px] font-mono font-semibold tabular-nums hidden sm:inline ${
                                        item.is_available ? 'text-zinc-700' : 'text-zinc-400'
                                      }`}>
                                        {formatItemPrice(item)}
                                      </span>

                                      <div className="flex items-center gap-2.5" onClick={(e) => e.stopPropagation()}>
                                        <button
                                          type="button"
                                          onClick={(e) => handleOpenEditItem(item, e)}
                                          className="opacity-0 group-hover:opacity-100 p-1.5 rounded-lg text-zinc-400 hover:text-[#E46254] hover:bg-[#E46254]/10 transition-all cursor-pointer"
                                          title="Edit Dish"
                                        >
                                          <Pencil size={13} />
                                        </button>
                                        {!item.is_available && (
                                          <span className="text-[11px] font-medium text-zinc-400 hidden sm:inline">
                                            Paused
                                          </span>
                                        )}
                                        <IOSToggle active={item.is_available} onClick={(e) => toggleAvailability(item, e)} />
                                      </div>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            ) : (
                              /* QUIET LUXURY 3–4 COLUMN CARDS (TABLETAPY SIGNATURE TOUCH) */
                              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
                                {items.map((item) => (
                                  <div
                                    key={item.id}
                                    onClick={() => setSelectedItem(item)}
                                    className={`group relative rounded-2xl p-4 border transition-all duration-200 cursor-pointer flex flex-col justify-between gap-4 overflow-hidden ${
                                      item.is_available
                                        ? 'bg-white border-zinc-200/70 shadow-[0_1px_2px_rgba(0,0,0,0.02)] hover:border-[#E46254]/35 hover:shadow-[0_6px_18px_-6px_rgba(228,98,84,0.16)]'
                                        : 'bg-white/65 border-zinc-200/50 hover:bg-white hover:border-zinc-300/80'
                                    }`}
                                  >
                                    {/* Subtle TableTapy Top Coral Hairline on Live Hover */}
                                    {item.is_available && (
                                      <div className="pointer-events-none absolute top-0 left-5 right-5 h-[2px] bg-gradient-to-r from-transparent via-[#E46254]/70 to-transparent opacity-0 group-hover:opacity-100 transition-opacity" />
                                    )}

                                    {/* Top: Clean Photo/Emblem + Veg + Title + Hover Edit */}
                                    <div className="flex items-start justify-between gap-2">
                                      <div className="flex items-start gap-3 min-w-0 flex-1">
                                        {item.image_url ? (
                                          <img
                                            src={getOptimizedImageUrl(item.image_url, 160)}
                                            alt={item.name}
                                            loading="lazy"
                                            className={`w-12 h-12 rounded-xl object-cover object-center shrink-0 bg-zinc-50 transition-all ${
                                              item.is_available ? 'border border-zinc-200/60' : 'grayscale opacity-40 border border-zinc-200/40'
                                            }`}
                                          />
                                        ) : (
                                          <div
                                            className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 transition-colors ${
                                              item.is_available
                                                ? 'bg-[#FAF8F7] border border-zinc-200/60 text-zinc-400 group-hover:text-[#E46254]'
                                                : 'bg-zinc-100/70 text-zinc-300'
                                            }`}
                                          >
                                            <ChefHat size={17} strokeWidth={1.75} />
                                          </div>
                                        )}

                                        <div className="min-w-0 flex-1 pt-0.5">
                                          <div className="flex items-start gap-1.5 min-w-0">
                                            <div className="shrink-0 mt-1">
                                              <DietaryIndicator isVeg={item.is_veg} />
                                            </div>
                                            <h3
                                              title={item.name}
                                              className={`text-[14px] font-semibold tracking-tight leading-snug line-clamp-2 break-words transition-colors ${
                                                item.is_available
                                                  ? 'text-zinc-900 group-hover:text-[#E46254]'
                                                  : 'text-zinc-400'
                                              }`}
                                            >
                                              {item.name}
                                            </h3>
                                          </div>
                                          {item.badge && (
                                            <span
                                              className={`inline-block mt-1.5 text-[9.5px] font-bold px-1.5 py-0.5 rounded uppercase tracking-wider ${
                                                item.is_available
                                                  ? 'bg-[#E46254]/10 text-[#E46254]'
                                                  : 'bg-zinc-100 text-zinc-400'
                                              }`}
                                            >
                                              {formatBadgeLabel(item.badge)}
                                            </span>
                                          )}
                                        </div>
                                      </div>

                                      <button
                                        type="button"
                                        onClick={(e) => handleOpenEditItem(item, e)}
                                        className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1.5 -mr-1 -mt-1 rounded-lg text-zinc-400 hover:text-[#E46254] hover:bg-[#E46254]/10 transition-all cursor-pointer shrink-0"
                                        title="Edit Dish"
                                      >
                                        <Pencil size={13} strokeWidth={2} />
                                      </button>
                                    </div>

                                    {/* Bottom: Calm Price + Minimal Switch */}
                                    <div className="flex items-center justify-between gap-2">
                                      <span
                                        className={`text-[13.5px] font-semibold font-mono tracking-tight truncate tabular-nums ${
                                          item.is_available ? 'text-zinc-800' : 'text-zinc-400'
                                        }`}
                                      >
                                        {formatItemPrice(item)}
                                      </span>

                                      <div className="flex items-center gap-2 shrink-0" onClick={(e) => e.stopPropagation()}>
                                        {!item.is_available && (
                                          <span className="text-[11px] font-medium text-zinc-400 select-none">
                                            Off
                                          </span>
                                        )}
                                        <IOSToggle active={item.is_available} onClick={(e) => toggleAvailability(item, e)} />
                                      </div>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* FLOATING BULK UNDO BAR */}
        {bulkUndoState && (
          <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-40 bg-zinc-900 text-white px-4 py-2.5 rounded-2xl shadow-xl flex items-center gap-3 text-xs font-medium animate-in fade-in slide-in-from-bottom-4 duration-200">
            <span>{bulkUndoState.label}</span>
            <button
              type="button"
              onClick={handleUndoBulkToggle}
              className="px-2.5 py-1 rounded-lg bg-white text-zinc-900 hover:bg-zinc-100 font-bold flex items-center gap-1 cursor-pointer transition-colors"
            >
              <RotateCcw size={12} />
              <span>Undo</span>
            </button>
            <button
              type="button"
              onClick={() => setBulkUndoState(null)}
              className="text-zinc-400 hover:text-white cursor-pointer"
              title="Dismiss"
            >
              <X size={13} />
            </button>
          </div>
        )}
        
        {/* ANIMATED INFO POPUP WITH EDIT/DELETE UX */}
        {selectedItem && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div className="absolute inset-0 bg-gray-900/30 backdrop-blur-sm animate-in fade-in duration-200" onClick={() => setSelectedItem(null)} />
            <div className="relative bg-white border border-transparent rounded-[24px] shadow-2xl w-full max-w-md overflow-hidden animate-in zoom-in-95 fade-in slide-in-from-bottom-8 duration-300 text-zinc-900">
               
               <div className={`relative ${selectedItem.image_url ? 'h-44 bg-zinc-100' : 'h-28 bg-gradient-to-b from-zinc-50 to-white'} flex items-center justify-center border-b border-zinc-100 overflow-hidden`}>
                  {selectedItem.image_url ? (
                    <img
                      src={getOptimizedImageUrl(selectedItem.image_url, 600)}
                      alt={selectedItem.name}
                      className="w-full h-full object-cover object-center"
                    />
                  ) : (
                    <div className="w-16 h-16 rounded-2xl bg-zinc-100 flex items-center justify-center text-zinc-600 shadow-inner">
                      <ChefHat size={34} strokeWidth={1.75} />
                    </div>
                  )}
                  <div className="absolute top-4 right-4 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleOpenEditItem(selectedItem)}
                      className="p-2 bg-white/90 hover:bg-white text-zinc-500 hover:text-[#E46254] rounded-full shadow-2xs border border-zinc-200/60 transition-all cursor-pointer"
                      title="Edit Dish"
                    >
                      <Edit2 size={15}/>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedItem(null)}
                      className="p-2 bg-white/90 hover:bg-white text-zinc-500 hover:text-zinc-900 rounded-full shadow-2xs border border-zinc-200/60 transition-all cursor-pointer"
                    >
                      <X size={15}/>
                    </button>
                  </div>
               </div>
               
               <div className="p-6">
                  <div className="flex justify-between items-start mb-3">
                     <div>
                       <div className="flex items-center gap-2">
                         <DietaryIndicator isVeg={selectedItem.is_veg} />
                         <h2 className="text-xl font-bold text-zinc-900 tracking-tight leading-tight">{selectedItem.name}</h2>
                       </div>
                       <p className="text-xs text-zinc-500 font-medium mt-1">
                         {selectedItem.category} {selectedItem.subcategory && selectedItem.subcategory !== 'General' && selectedItem.subcategory !== 'EMPTY' ? ` • ${selectedItem.subcategory}` : ''}
                       </p>
                     </div>
                     <span className="text-xl font-bold text-zinc-900 tabular-nums font-mono">{formatCurrency(selectedItem.base_price)}</span>
                  </div>
                  
                  <div className="flex items-center justify-between gap-2 mb-5 bg-zinc-50 border border-zinc-200/70 rounded-xl px-3.5 py-2.5">
                     <div className="flex items-center gap-2 flex-wrap">
                       <div className={`px-2.5 py-1 rounded-lg text-xs font-semibold ${selectedItem.is_available ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>
                          {selectedItem.is_available ? 'Live · Available' : 'Out of Stock'}
                       </div>
                       {selectedItem.badge && (
                         <div className="px-2.5 py-1 rounded-lg text-xs font-bold uppercase tracking-wider bg-white border border-zinc-200/70 text-zinc-700">
                           {selectedItem.badge.replace('_', ' ')}
                         </div>
                       )}
                     </div>
                     <IOSToggle active={selectedItem.is_available} onClick={(e) => toggleAvailability(selectedItem, e)} />
                  </div>

                  {selectedItem.description && (
                    <p className="text-xs text-zinc-600 leading-relaxed mb-4 bg-zinc-50 rounded-xl p-3 border border-zinc-100">
                      {selectedItem.description}
                    </p>
                  )}

                  {/* Portions breakdown if present */}
                  {selectedItem.variantsConfig?.hasPortions && (
                    <div className="mb-5 bg-gray-50 rounded-2xl border border-gray-100 p-4">
                      <span className="text-[11px] font-bold text-gray-400 uppercase tracking-widest block mb-2.5">
                        Available Portions
                      </span>
                      <div className="flex flex-wrap gap-2">
                        {selectedItem.variantsConfig.portions.map((p, idx) => (
                          <div key={idx} className="px-3 py-1.5 rounded-xl bg-white border border-gray-200 text-xs font-semibold text-gray-800 flex items-center gap-2 shadow-2xs">
                            <span>{p.name}</span>
                            <span className="font-mono text-[#E46254]">₹{p.price}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Add-ons breakdown if present */}
                  {selectedItem.variantsConfig?.hasAddons && selectedItem.variantsConfig.addons.length > 0 && (
                    <div className="mb-5 bg-gray-50 rounded-2xl border border-gray-100 p-4">
                      <span className="text-[11px] font-bold text-gray-400 uppercase tracking-widest block mb-2.5">
                        Add-ons & Extras
                      </span>
                      <div className="flex flex-wrap gap-2">
                        {selectedItem.variantsConfig.addons.map((a, idx) => (
                          <div key={idx} className="px-3 py-1.5 rounded-xl bg-white border border-gray-200 text-xs font-medium text-gray-800 flex items-center gap-2 shadow-2xs">
                            <span>{a.name}</span>
                            <span className="font-mono text-emerald-600 font-semibold">+₹{a.price}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Prep tags if present */}
                  {selectedItem.variantsConfig?.prepTags && selectedItem.variantsConfig.prepTags.length > 0 && (
                    <div className="mb-5">
                      <span className="text-[11px] font-bold text-gray-400 uppercase tracking-widest block mb-2">
                        Quick Kitchen Prep Notes
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {selectedItem.variantsConfig.prepTags.map((tag, idx) => (
                          <span key={idx} className="px-2.5 py-1 rounded-lg bg-zinc-100 text-zinc-700 text-xs font-medium">
                            {tag}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  
                  <div>
                     <h3 className="text-[11px] font-bold text-gray-400 uppercase tracking-widest mb-3">Recipe &amp; Economics</h3>
                     {selectedItem.recipeUsages && selectedItem.recipeUsages.length > 0 ? (() => {
                       const totalDishCost = selectedItem.recipeUsages.reduce((sum, r) => {
                         const qtyU = Number(r.amount_per_order || r.amount || 0);
                         const invM = inventory.find((i) => i.id === r.inventory_item_id);
                         const lCost = Number(r.ingredient_cost_per_order || 0) > 0
                           ? Number(r.ingredient_cost_per_order)
                           : invM ? qtyU * computeInventoryUnitCost(invM) : 0;
                         return sum + lCost;
                       }, 0);
                       const dishCostPct = selectedItem.base_price > 0 ? (totalDishCost / selectedItem.base_price) * 100 : 0;
                       return (
                         <div className="bg-gray-50 rounded-2xl border border-gray-100 p-4">
                           <div className="flex justify-between items-center mb-3 pb-3 border-b border-gray-200 gap-2">
                              <span className="text-[13px] font-semibold text-gray-600">Plate Ingredient Cost</span>
                              <div className="flex items-center gap-2">
                                {dishCostPct > 0 && (
                                  <span
                                    className={`text-[11px] font-bold px-2 py-0.5 rounded-md tabular-nums ${
                                      dishCostPct <= 35
                                        ? 'bg-emerald-50 text-emerald-700'
                                        : dishCostPct <= 50
                                          ? 'bg-amber-50 text-amber-800'
                                          : 'bg-rose-50 text-rose-700'
                                    }`}
                                  >
                                    {formatCleanNumber(dishCostPct, 1)}% Food Cost
                                  </span>
                                )}
                                <span className="text-[15px] font-bold text-gray-900 tabular-nums">
                                   {formatCleanInr(totalDishCost, true)}
                                </span>
                              </div>
                           </div>
                           <div className="space-y-2.5">
                              {selectedItem.recipeUsages.map((usage, idx) => {
                                const qtyUsed = Number(usage.amount_per_order || usage.amount || 0);
                                const invMatch = inventory.find((i) => i.id === usage.inventory_item_id);
                                const unitLabel = usage.recipe_unit || invMatch?.recipeUnit || '';
                                const lineCost =
                                  Number(usage.ingredient_cost_per_order || 0) > 0
                                    ? Number(usage.ingredient_cost_per_order)
                                    : invMatch
                                      ? qtyUsed * computeInventoryUnitCost(invMatch)
                                      : 0;
                                return (
                                  <div key={idx} className="flex justify-between items-center text-[13px]">
                                     <span className="text-gray-600 font-medium">
                                       {unitLabel ? formatRecipeQty(qtyUsed, unitLabel) : `${formatCleanNumber(qtyUsed, 2)}x`} <span className="text-gray-900">{usage.inventory_name || invMatch?.name || 'Ingredient'}</span>
                                     </span>
                                     <span className="text-gray-900 font-semibold tabular-nums">{formatCleanInr(lineCost, true)}</span>
                                  </div>
                                );
                              })}
                           </div>
                         </div>
                       );
                     })() : (
                       <div className="bg-amber-50 rounded-2xl border border-amber-100 p-4">
                         <p className="text-[13px] font-medium text-amber-700">No recipe linked. Edit this dish to add raw materials and track margins.</p>
                       </div>
                     )}
                  </div>

                  <div className="mt-8 pt-4 border-t border-gray-100 flex justify-center">
                     <button
                        type="button"
                        onClick={async () => {
                          if (!confirm(`Are you sure you want to delete "${selectedItem.name}" from the menu?`)) return;
                          const toDeleteId = selectedItem.id;
                          const toDeleteName = selectedItem.name;

                          // 1. Instant 0ms SQLite Deletion
                          if (restaurantId) {
                            LocalSqliteStore.deleteMenuItem(restaurantId, toDeleteId);
                          }

                          // 2. Instant UI update
                          setMenuItems(prev => {
                            const next = prev.filter(i => i.id !== toDeleteId);
                            if (restaurantId) {
                              LocalCache.set(LocalCache.makeKey('menu_catalog', restaurantId), next);
                            }
                            return next;
                          });
                          setSelectedItem(null);

                          // 3. Clean up localStorage dish badges and menu lists
                          if (restaurantId) {
                            try {
                              const savedBadges = localStorage.getItem(`tabletapy_dish_badges_${restaurantId}`);
                              if (savedBadges) {
                                const parsed = JSON.parse(savedBadges);
                                delete parsed[toDeleteId];
                                localStorage.setItem(`tabletapy_dish_badges_${restaurantId}`, JSON.stringify(parsed));
                              }
                              const savedMenu = localStorage.getItem(`tabletapy_menu_${restaurantId}`);
                              if (savedMenu) {
                                const list: string[] = JSON.parse(savedMenu);
                                const filtered = list.filter(id => id !== toDeleteId);
                                localStorage.setItem(`tabletapy_menu_${restaurantId}`, JSON.stringify(filtered));
                              }
                            } catch {}
                          }

                          // 4. Background cloud sync
                          if (typeof navigator !== 'undefined' && !navigator.onLine) {
                            if (restaurantId) {
                              await LocalSqliteStore.queueMutation({
                                id: 'mut_' + Date.now(),
                                restaurant_id: restaurantId,
                                entity: 'MENU_ITEM',
                                action: 'DELETE',
                                payload: { id: toDeleteId, name: toDeleteName },
                                created_at: new Date().toISOString()
                              });
                            }
                            OfflineSyncEngine.triggerSync();
                          } else {
                            try {
                              const { error } = await supabase.from('menu_items_v2').delete().eq('id', toDeleteId);
                              await deleteRecipeRowsForDish([toDeleteName], inventory.map(i => i.id), restaurantId);
                              if (restaurantId) {
                                SyncBus.emit("MENU_UPDATED", restaurantId, { id: toDeleteId, action: 'DELETE' });
                              }
                              if (error && restaurantId) {
                                await LocalSqliteStore.queueMutation({
                                  id: 'mut_' + Date.now(),
                                  restaurant_id: restaurantId,
                                  entity: 'MENU_ITEM',
                                  action: 'DELETE',
                                  payload: { id: toDeleteId, name: toDeleteName },
                                  created_at: new Date().toISOString()
                                });
                              }
                            } catch (e) {
                              console.warn('[Menu] Background delete deferred:', e);
                              if (restaurantId) {
                                await LocalSqliteStore.queueMutation({
                                  id: 'mut_' + Date.now(),
                                  restaurant_id: restaurantId,
                                  entity: 'MENU_ITEM',
                                  action: 'DELETE',
                                  payload: { id: toDeleteId, name: toDeleteName },
                                  created_at: new Date().toISOString()
                                }).catch(() => {});
                              }
                            } finally {
                              OfflineSyncEngine.triggerSync();
                            }
                          }
                        }}
                        className="text-[13px] font-semibold text-red-500 hover:text-red-600 flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Trash2 size={14}/> Delete Dish from Menu
                     </button>
                  </div>
               </div>
            </div>
          </div>
        )}
      
      {/* Quick Add Material Modal */}
      {isQuickAddMaterial && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-sm z-[60] flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-lg overflow-y-auto max-h-[90vh] animate-in fade-in zoom-in-95 duration-200">
            <div className="p-4 border-b border-gray-100 flex items-center justify-between sticky top-0 bg-white z-10">
              <h3 className="font-bold text-gray-800 text-[14px]">Create Cost-Ready Material</h3>
              <button type="button" onClick={() => setIsQuickAddMaterial(false)} className="text-gray-400 hover:text-gray-600 p-1 transition-colors"><X size={16} /></button>
            </div>
            
            <form className="p-5 flex flex-col gap-5">
              {/* Identity */}
              <div className="grid grid-cols-2 gap-4">
                <div className="col-span-2 md:col-span-1">
                  <label className="block text-[12px] font-semibold text-gray-700 mb-1">Material Name <span className="text-[#E46254]">*</span></label>
                  <input type="text" autoFocus value={quickMaterial.name || ''} onChange={e => setQuickMaterial({...quickMaterial, name: e.target.value})} className="w-full px-3 py-2 border border-gray-200 rounded-lg text-[13px] font-medium focus:border-[#E46254] focus:ring-1 focus:ring-[#E46254]/20 outline-none transition-all" />
                </div>
                <div className="col-span-2 md:col-span-1">
                  <label className="block text-[12px] font-semibold text-gray-700 mb-1">Category <span className="text-[#E46254]">*</span></label>
                  <select value={quickMaterial.category || 'Meat & Poultry'} onChange={e => setQuickMaterial({...quickMaterial, category: e.target.value})} className="w-full px-3 py-2 border border-gray-200 rounded-lg text-[13px] font-medium focus:border-[#E46254] focus:ring-1 focus:ring-[#E46254]/20 outline-none bg-white cursor-pointer transition-all">
                    <option>Meat & Poultry</option><option>Seafood</option><option>Dairy & Eggs</option><option>Vegetables & Produce</option><option>Dry Goods</option>
                  </select>
                </div>
              </div>

              {/* Costing & Trim Yield */}
              {(() => {
                const isDirectQuick =
                  Number(quickMaterial.vendorToStorage || 1) === 1 &&
                  (quickMaterial.vendorUnit || '').trim().toLowerCase() === (quickMaterial.storageUnit || 'kg').trim().toLowerCase();
                const lossPct = Math.max(0, Math.min(99, parseFloat(quickMaterial.prepLoss) || 0));
                const yieldPct = Math.max(1, 100 - lossPct);
                const conversion = parseFloat(quickMaterial.vendorToStorage) || 0;
                const price = parseFloat(quickMaterial.costPerVendorUnit) || 0;
                const rawCost = conversion > 0 ? price / conversion : 0;
                const usableCost = yieldPct > 0 ? rawCost / (yieldPct / 100) : 0;

                return (
                  <div className="border-t border-gray-100 pt-4 space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">Buying &amp; Yield</span>
                      <div className="inline-flex bg-gray-100 p-0.5 rounded-lg border border-gray-200/70">
                        <button
                          type="button"
                          onClick={() => setQuickMaterial({ ...quickMaterial, vendorUnit: quickMaterial.storageUnit, vendorToStorage: '1' })}
                          className={`px-2 py-0.5 rounded-md text-[11px] font-semibold cursor-pointer ${
                            isDirectQuick ? 'bg-white text-gray-900 shadow-2xs' : 'text-gray-500'
                          }`}
                        >
                          Direct ({quickMaterial.storageUnit})
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setQuickMaterial({
                              ...quickMaterial,
                              vendorUnit: (quickMaterial.vendorUnit || '').toLowerCase() === (quickMaterial.storageUnit || '').toLowerCase() ? 'carton' : quickMaterial.vendorUnit,
                              vendorToStorage: !quickMaterial.vendorToStorage || Number(quickMaterial.vendorToStorage) === 1 ? '10' : quickMaterial.vendorToStorage,
                            })
                          }
                          className={`px-2 py-0.5 rounded-md text-[11px] font-semibold cursor-pointer ${
                            !isDirectQuick ? 'bg-white text-[#E46254] shadow-2xs' : 'text-gray-500'
                          }`}
                        >
                          Bulk Pack
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      {!isDirectQuick && (
                        <div>
                          <label className="block text-[12px] font-semibold text-gray-700 mb-1">Pack Unit <span className="text-[#E46254]">*</span></label>
                          <input
                            type="text"
                            placeholder="e.g. carton, bag"
                            value={quickMaterial.vendorUnit || ''}
                            onChange={e => setQuickMaterial({ ...quickMaterial, vendorUnit: e.target.value })}
                            className="w-full px-3 py-2 border border-gray-200 rounded-lg text-[13px] font-medium focus:border-[#E46254] outline-none"
                          />
                        </div>
                      )}

                      <div>
                        <label className="block text-[12px] font-semibold text-gray-700 mb-1">Stock Unit <span className="text-[#E46254]">*</span></label>
                        <select
                          value={quickMaterial.storageUnit || 'kg'}
                          onChange={e => {
                            const nextU = e.target.value;
                            setQuickMaterial({
                              ...quickMaterial,
                              storageUnit: nextU,
                              vendorUnit: isDirectQuick ? nextU : quickMaterial.vendorUnit,
                              vendorToStorage: isDirectQuick ? '1' : quickMaterial.vendorToStorage,
                            });
                          }}
                          className="w-full px-3 py-2 border border-gray-200 rounded-lg text-[13px] font-medium focus:border-[#E46254] outline-none bg-white cursor-pointer"
                        >
                          <option value="kg">Kilograms (kg)</option>
                          <option value="g">Grams (g)</option>
                          <option value="L">Liters (L)</option>
                          <option value="ml">Milliliters (ml)</option>
                          <option value="pcs">Pieces (pcs)</option>
                        </select>
                      </div>

                      <div className={isDirectQuick ? '' : 'col-span-2'}>
                        <label className="block text-[12px] font-semibold text-gray-700 mb-1">
                          Price per {isDirectQuick ? quickMaterial.storageUnit : (quickMaterial.vendorUnit || 'pack')} <span className="text-[#E46254]">*</span>
                        </label>
                        <div className="relative">
                          <span className="absolute left-2.5 top-2 text-gray-500 font-medium text-[12px]">₹</span>
                          <input
                            type="number"
                            step="any"
                            min="0"
                            value={quickMaterial.costPerVendorUnit || ''}
                            onChange={e => setQuickMaterial({ ...quickMaterial, costPerVendorUnit: e.target.value })}
                            className="w-full pl-6 pr-3 py-2 border border-gray-200 rounded-lg text-[13px] font-medium focus:border-[#E46254] outline-none"
                          />
                        </div>
                      </div>

                      {!isDirectQuick && (
                        <div className="col-span-2 bg-[#FAF8F7] p-3 rounded-lg border border-gray-200/80 flex items-center justify-between gap-2">
                          <span className="font-semibold text-gray-700 text-[12px]">Pack Size:</span>
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-gray-700 text-[12px]">1 {quickMaterial.vendorUnit || 'pack'} =</span>
                            <input
                              type="number"
                              step="any"
                              min="0.001"
                              value={quickMaterial.vendorToStorage || ''}
                              onChange={e => setQuickMaterial({ ...quickMaterial, vendorToStorage: e.target.value })}
                              className="w-16 text-center text-[13px] border-b-2 border-gray-300 px-1 py-0.5 focus:border-[#E46254] font-bold outline-none bg-transparent"
                            />
                            <span className="font-semibold text-[#E46254] text-[12px]">{quickMaterial.storageUnit}</span>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Prep Loss % + Visual Yield Bar */}
                    <div className="space-y-2 pt-1">
                      <div className="flex items-center justify-between gap-2">
                        <label className="text-[12px] font-semibold text-gray-700">Prep / Trim Loss %</label>
                        <div className="relative w-24">
                          <input
                            type="number"
                            step="any"
                            min="0"
                            max="99"
                            value={quickMaterial.prepLoss || '0'}
                            onChange={e => setQuickMaterial({ ...quickMaterial, prepLoss: e.target.value })}
                            className="w-full pl-2.5 pr-6 py-1.5 border border-gray-200 rounded-lg text-[13px] font-bold text-right focus:border-[#E46254] outline-none"
                          />
                          <span className="absolute right-2 top-1.5 text-gray-400 font-bold text-[12px]">%</span>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {['0', '5', '10', '15', '25'].map(p => (
                          <button
                            key={p}
                            type="button"
                            onClick={() => setQuickMaterial({ ...quickMaterial, prepLoss: p })}
                            className={`px-2 py-0.5 rounded-md text-[10.5px] font-semibold border cursor-pointer ${
                              String(lossPct) === p ? 'bg-gray-900 text-white border-gray-900' : 'bg-gray-50 text-gray-600 border-gray-200'
                            }`}
                          >
                            {p}% {p === '0' ? '(None)' : p === '10' ? '(Meat)' : p === '15' ? '(Veg)' : ''}
                          </button>
                        ))}
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-red-100 overflow-hidden flex">
                        <div className="h-full bg-emerald-500 transition-all" style={{ width: `${yieldPct}%` }} />
                      </div>
                      {price > 0 && conversion > 0 && (
                        <div className="bg-[#FAF8F7] border border-gray-200/80 rounded-lg p-3 flex items-center justify-between">
                          <div>
                            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-0.5">Buy Rate</p>
                            <p className="text-[12px] font-semibold text-gray-600">{formatCleanInr(rawCost, true)} / {quickMaterial.storageUnit}</p>
                          </div>
                          <div className="h-6 w-px bg-gray-200" />
                          <div className="text-right">
                            <p className="text-[10px] font-bold text-[#E46254] uppercase tracking-widest mb-0.5">Plate Cost ({formatCleanNumber(yieldPct, 1)}% Yield)</p>
                            <p className="text-[14px] font-bold text-gray-900">{formatCleanInr(usableCost, true)} <span className="text-[11px] text-gray-500 font-medium">/ {quickMaterial.storageUnit}</span></p>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* Optional */}
              <div className="grid grid-cols-2 gap-4 border-t border-gray-100 pt-4">
                <div>
                  <label className="block text-[12px] font-semibold text-gray-700 mb-1">Opening Stock (Opt)</label>
                  <div className="relative">
                    <input type="number" step="any" min="0" value={quickMaterial.stock || ''} onChange={e => setQuickMaterial({...quickMaterial, stock: e.target.value})} placeholder="0" className="w-full pl-3 pr-10 py-2 border border-gray-200 rounded-lg text-[13px] font-medium focus:border-[#E46254] focus:ring-1 focus:ring-[#E46254]/20 outline-none transition-all" />
                    <span className="absolute right-3 top-2 text-[11px] text-gray-400 font-bold">{quickMaterial.storageUnit}</span>
                  </div>
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-gray-700 mb-1">Low Alert (Opt)</label>
                  <div className="relative">
                    <input type="number" step="any" min="0" value={quickMaterial.threshold || ''} onChange={e => setQuickMaterial({...quickMaterial, threshold: e.target.value})} placeholder="0" className="w-full pl-3 pr-10 py-2 border border-gray-200 rounded-lg text-[13px] font-medium focus:border-[#E46254] focus:ring-1 focus:ring-[#E46254]/20 outline-none transition-all" />
                    <span className="absolute right-3 top-2 text-[11px] text-gray-400 font-bold">{quickMaterial.storageUnit}</span>
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2 mt-2 pt-4 border-t border-gray-100 sticky bottom-0 bg-white z-10">
                <button type="button" onClick={() => setIsQuickAddMaterial(false)} className="px-4 py-2 text-[12px] font-semibold text-gray-600 hover:bg-gray-100 rounded-lg transition-colors">Cancel</button>
                <button type="button" onClick={() => { handleQuickSaveMaterial(); }} disabled={isQuickSaving || !quickMaterial.name || !quickMaterial.costPerVendorUnit || !quickMaterial.vendorToStorage} className="px-5 py-2 bg-[#E46254] text-white text-[12px] font-semibold rounded-lg hover:bg-[#D35546] disabled:opacity-50 transition-all flex items-center gap-2 shadow-sm shadow-[#E46254]/20">
                  {isQuickSaving ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
                  Save & Use in Recipe
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  </div>
  );
}
