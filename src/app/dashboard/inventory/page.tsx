  "use client";

import React, { useState, useEffect } from "react";
import { Search, Plus, ChevronDown, ChevronRight, Activity, ChefHat, ArrowLeft, Calendar, Download, ArrowUpRight, ArrowDownRight, RefreshCw, FileText, TrendingUp, TrendingDown, Clock, ArrowRight, ShoppingCart, Loader2, AlertCircle, CheckCircle2, Layers, ShieldCheck, PackagePlus, Trash2, Sliders, X, Check } from 'lucide-react';
import { Sparkles, Box } from 'lucide-react';
import IntelligenceDashboard from './IntelligenceDashboard';
import { createClient } from "@/utils/supabase/client";
import { LocalSqliteStore, getCanonicalRestaurantId, LocalInventoryItem } from "@/lib/localSqliteStore";
import { OfflineSyncEngine } from "@/lib/offlineSyncEngine";
import {
  formatStockQty,
  formatRecipeQty,
  formatCleanInr,
  formatCleanNumber,
  computeMaterialEconomics,
} from "@/utils/inventoryFormat";
import {
  dismissDashboardAlertByKey,
  LOW_STOCK_DISMISSED_PREFIX,
  showDashboardAlert,
} from "@/utils/toastAlert";
import {
  BatchIngredientUsage,
  loadPurchaseOrders,
  loadStockTransfersForOutlets,
  markPurchaseOrderReceived,
  markStockTransferReceived,
  PurchaseOrderRecord,
  saveBatchProductionLog,
  StockTransferRecord,
} from "@/utils/supplyChain";

// --- DATA MODEL ---
interface StockLog {
  id: string;
  date: string;
  type: 'POS_DEDUCTION' | 'DELIVERY' | 'WASTE' | 'MANUAL_COUNT';
  amount: number;
  note?: string;
}

interface InventoryItem {
  id: string;
  name: string;
  category: string;
  stock: number;         
  threshold: number;     
  vendorUnit: string;
    storageUnit: string;
    yieldPercentage: number;
    isSemiFinished: boolean;
    expiryDate: string;   
  
  // Cost & Purchasing
  costPerVendorUnit: number;
  priceLastMonth: number; 
  lastOrderedDate: string;
  nextOrderDate: string;

  // Core Metrics
  dailyBurnRate: number;     
  estimatedDaysLeft: number; 
  vendorToStorage: number;
  recipeUnit: string;
  
  // Audit
  lastCountedAt: string;     
  posExpected: number;
  actualCounted: number;
  
  // Detailed Menu Impact
  usedInRecipes: { 
    name: string; 
    amountPerOrder: number; 
    timesOrdered: number;
    ingredientCostPerOrder: number;
    dishPrice: number;
    profitImpact: string; 
  }[];
  ledger: StockLog[];
}

export default function InventoryPage() {
  const supabase = createClient();
  const [restaurantId, setRestaurantId] = useState<string>('');
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [isLoadingData, setIsLoadingData] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [selectedMasterProfile, setSelectedMasterProfile] = useState<InventoryItem | null>(null);
  const [isAddingMode, setIsAddingMode] = useState(false);
  const [editingMaterialId, setEditingMaterialId] = useState<string | null>(null);
  const [dateRange, setDateRange] = useState('Last 30 Days');
  const [isDateDropdownOpen, setIsDateDropdownOpen] = useState(false);
  const [activeTab, setActiveTab] = useState('Intelligence');

  // Sync tab with top header
  useEffect(() => {
    // Notify header on mount
    window.dispatchEvent(new CustomEvent('inventory_tab_sync', { detail: activeTab }));
    const handleTabChange = (e: any) => {
      if (e.detail) setActiveTab(e.detail);
    };
    window.addEventListener('inventory_tab_change', handleTabChange);
    return () => window.removeEventListener('inventory_tab_change', handleTabChange);
  }, [activeTab]);

  const handleTabSelect = (tab: string) => {
    setActiveTab(tab);
    window.dispatchEvent(new CustomEvent('inventory_tab_sync', { detail: tab }));
  };

  const [filterLowStockOnly, setFilterLowStockOnly] = useState(false);

  // Stock Adjustment Modal State
  const [adjustingItem, setAdjustingItem] = useState<InventoryItem | null>(null);
  const [adjustType, setAdjustType] = useState<'DELIVERY' | 'WASTE' | 'MANUAL_COUNT'>('DELIVERY');
  const [adjustAmount, setAdjustAmount] = useState('');
  const [adjustNote, setAdjustNote] = useState('');
  const [isAdjusting, setIsAdjusting] = useState(false);

  // Floor Supply Chain State (GRN Receive, Branch Transfers Receive, Batch Cook)
  const [pendingPos, setPendingPos] = useState<PurchaseOrderRecord[]>([]);
  const [incomingTransfers, setIncomingTransfers] = useState<StockTransferRecord[]>([]);
  const [isGrnModalOpen, setIsGrnModalOpen] = useState(false);
  const [isTransferReceiveModalOpen, setIsTransferReceiveModalOpen] = useState(false);
  const [isBatchCookModalOpen, setIsBatchCookModalOpen] = useState(false);
  const [batchOutputId, setBatchOutputId] = useState('');
  const [batchProducedQty, setBatchProducedQty] = useState('5');
  const [batchInputs, setBatchInputs] = useState<BatchIngredientUsage[]>([]);
  const [processingFloorOp, setProcessingFloorOp] = useState(false);

  // Form State
  const [newMaterial, setNewMaterial] = useState({
    name: '', category: 'Meat & Poultry', stock: '', threshold: '',
    storageUnit: 'kg', vendorUnit: 'kg', vendorToStorage: '1', costPerVendorUnit: '', prepLoss: '0',
    expiryDate: '', isSemiFinished: false
  });

  const mapRowToInventoryItem = (row: any): InventoryItem => {
    const cleanName = String(row.name || '').replace(/^\[REST:[^\]]+\]\s*/, '');
    return {
      id: row.id,
      name: cleanName,
      category: row.category || 'Dry Goods',
      stock: Number(row.stock ?? 0),
      threshold: row.threshold != null ? Number(row.threshold) : (null as any),
      vendorUnit: row.vendorUnit ?? row.vendor_unit ?? 'unit',
      storageUnit: row.storageUnit ?? row.storage_unit ?? 'kg',
      yieldPercentage: Number(row.yieldPercentage ?? row.yield_percentage ?? 100),
      isSemiFinished: Boolean(row.isSemiFinished ?? row.is_semi_finished),
      expiryDate: row.expiryDate ?? row.expiry_date ?? '',
      costPerVendorUnit: Number(row.costPerVendorUnit ?? row.cost_per_vendor_unit ?? 0),
      priceLastMonth: Number(row.priceLastMonth ?? row.price_last_month ?? row.cost_per_vendor_unit ?? 0),
      lastOrderedDate: row.lastOrderedDate ?? row.last_ordered_date ?? 'Today',
      nextOrderDate: row.nextOrderDate ?? row.next_order_date ?? 'Not Scheduled',
      dailyBurnRate: Number(row.dailyBurnRate ?? row.daily_burn_rate ?? 0),
      estimatedDaysLeft: Number(row.estimatedDaysLeft ?? row.estimated_days_left ?? 999),
      vendorToStorage: Number(row.vendorToStorage ?? row.vendor_to_storage ?? 1) || 1,
      recipeUnit: row.recipeUnit ?? row.recipe_unit ?? 'g',
      lastCountedAt: row.lastCountedAt ?? row.last_counted_at ?? 'Just Now',
      posExpected: Number(row.posExpected ?? row.pos_expected ?? row.stock ?? 0),
      actualCounted: Number(row.actualCounted ?? row.actual_counted ?? row.stock ?? 0),
      usedInRecipes: Array.isArray(row.usedInRecipes)
        ? row.usedInRecipes.map((r: any) => ({
            name: r.name,
            amountPerOrder: Number(r.amountPerOrder ?? r.amount_per_order ?? r.amount ?? 0),
            timesOrdered: Number(r.timesOrdered ?? r.times_ordered ?? 0),
            ingredientCostPerOrder: Number(r.ingredientCostPerOrder ?? r.ingredient_cost_per_order ?? 0),
            dishPrice: Number(r.dishPrice ?? r.dish_price ?? 0),
            profitImpact: r.profitImpact ?? r.profit_impact ?? ''
          }))
        : [],
      ledger: Array.isArray(row.ledger)
        ? row.ledger.map((l: any) => ({
            id: l.id,
            date: l.date,
            type: l.type as any,
            amount: Number(l.amount ?? 0),
            note: l.note
          }))
        : []
    };
  };

  // Fetch Inventory from Supabase
  const fetchInventory = async () => {
    setIsLoadingData(true);
    let restId = await getCanonicalRestaurantId(supabase);

    if (!restId) {
      setItems([]);
      setIsLoadingData(false);
      return;
    }
    setRestaurantId(restId);

    // Instant 0ms hydration from local SQLite
    const localInv = await LocalSqliteStore.getInventoryItems(restId);
    if (localInv && localInv.length > 0) {
      setItems(localInv.filter((r: any) => r.category !== 'STAFF_ROSTER').map(mapRowToInventoryItem));
      setIsLoadingData(false);
    }

    // Try query with restaurant_id first (if native DB column exists)
    let invRows: any[] | null = null;
    const { data: restScopedData, error: restScopedErr } = await supabase
      .from('inventory_items')
      .select('*, ledger:inventory_ledgers(*), usedInRecipes:inventory_recipe_usage(*)')
      .eq('restaurant_id', restId);

    if (!restScopedErr && restScopedData && restScopedData.length > 0) {
      invRows = restScopedData;
    }

    if (invRows) {
      const mapped: InventoryItem[] = invRows
        .filter((row: any) => row.category !== 'STAFF_ROSTER')
        .map(mapRowToInventoryItem);
      const freshLocalInv = await LocalSqliteStore.getInventoryItems(restId);
      const combined = [...mapped];
      for (const li of freshLocalInv) {
        if (li.category === 'STAFF_ROSTER') continue;
        const mappedLi = mapRowToInventoryItem(li);
        if (!combined.some(c => c.id === mappedLi.id || c.name.trim().toLowerCase() === mappedLi.name.trim().toLowerCase())) {
          combined.push(mappedLi);
        }
      }
      setItems(combined);
      
      // Update selected profile if it's currently open
      if (selectedMasterProfile) {
        const updatedProfile = combined.find(i => i.id === selectedMasterProfile.id);
        if (updatedProfile) setSelectedMasterProfile(updatedProfile);
      }
    } else {
      // If offline / cloud returns null, NEVER wipe out items!
      const fallbackLocal = await LocalSqliteStore.getInventoryItems(restId);
      if (fallbackLocal && fallbackLocal.length > 0) {
        setItems(fallbackLocal.filter((r: any) => r.category !== 'STAFF_ROSTER').map(mapRowToInventoryItem));
      }
    }

    try {
      const [poList, trList] = await Promise.all([
        loadPurchaseOrders(supabase, restId),
        loadStockTransfersForOutlets(supabase, [restId]),
      ]);
      setPendingPos(poList.filter((p) => p.status === 'ORDERED'));
      setIncomingTransfers(
        trList.filter((t) => t.to_restaurant_id === restId && t.status === 'DISPATCHED')
      );
    } catch {}
    setIsLoadingData(false);
  };

  useEffect(() => {
    fetchInventory();
    const handleSyncCompleted = () => {
      fetchInventory();
    };
    window.addEventListener("tabletapy_sync_completed", handleSyncCompleted);
    return () => window.removeEventListener("tabletapy_sync_completed", handleSyncCompleted);
  }, []);

  // Live cloud sync when POS orders auto-deduct or restore inventory
  useEffect(() => {
    if (!restaurantId) return;
    const channel = supabase
      .channel(`inv_live_${restaurantId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'inventory_items', filter: `restaurant_id=eq.${restaurantId}` },
        () => {
          fetchInventory();
        }
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [restaurantId]);

  const lowStockCount = items.filter(i => i.threshold != null && i.stock <= i.threshold).length;

  const filteredItems = items.filter(item => {
    const matchesSearch = item.name.toLowerCase().includes(searchQuery.toLowerCase()) || 
      item.category.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesLowStock = filterLowStockOnly ? (item.threshold != null && item.stock <= item.threshold) : true;
    return matchesSearch && matchesLowStock;
  });

  const formatCurrency = (amount: number) => {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(amount);
  };

  const toggleExpand = (id: string) => {
    setExpandedId(prev => prev === id ? null : id);
  };

  const handleStockAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustingItem) return;
    const qty = parseFloat(adjustAmount);
    if (isNaN(qty) || qty <= 0) {
      showDashboardAlert("Please enter a valid amount greater than 0.", "warning");
      return;
    }

    let newStock = adjustingItem.stock;
    let ledgerAmount = 0;
    let defaultNote = '';

    if (adjustType === 'DELIVERY') {
      newStock = adjustingItem.stock + qty;
      ledgerAmount = qty;
      defaultNote = `Stock Received / Delivery (+${qty} ${adjustingItem.storageUnit})`;
    } else if (adjustType === 'WASTE') {
      newStock = adjustingItem.stock - qty;
      ledgerAmount = -qty;
      defaultNote = `Waste / Spoilage Logged (-${qty} ${adjustingItem.storageUnit})`;
    } else if (adjustType === 'MANUAL_COUNT') {
      const difference = qty - adjustingItem.stock;
      newStock = qty;
      ledgerAmount = difference;
      defaultNote = `Physical Count Adjustment (${adjustingItem.stock} → ${qty} ${adjustingItem.storageUnit})`;
    }

    const targetItem = adjustingItem;
    const activeRestId = restaurantId || (await getCanonicalRestaurantId(supabase));
    const nowIso = new Date().toISOString();
    const newLog: StockLog = {
      id: crypto.randomUUID(),
      date: nowIso.split('T')[0],
      type: adjustType,
      amount: ledgerAmount,
      note: adjustNote.trim() || defaultNote
    };

    const updatedItem: InventoryItem = {
      ...targetItem,
      stock: newStock,
      lastCountedAt: nowIso,
      ledger: [newLog, ...(targetItem.ledger || [])]
    };

    // 1. INSTANT 0ms local state update & close modal
    setItems(prev => prev.map(i => i.id === targetItem.id ? updatedItem : i));
    if (selectedMasterProfile && selectedMasterProfile.id === targetItem.id) {
      setSelectedMasterProfile(updatedItem);
    }
    setAdjustingItem(null);
    setAdjustAmount('');
    setAdjustNote('');
    setIsAdjusting(false);
    if (activeRestId) {
      try {
        const dKey = `${LOW_STOCK_DISMISSED_PREFIX}${activeRestId}`;
        const raw = sessionStorage.getItem(dKey);
        if (raw) {
          const map = JSON.parse(raw);
          if (targetItem.id in map) {
            delete map[targetItem.id];
            sessionStorage.setItem(dKey, JSON.stringify(map));
          }
        }
      } catch {}
    }
    if (targetItem.threshold != null && newStock <= targetItem.threshold) {
      showDashboardAlert(
        `${targetItem.name} is at ${formatStockQty(newStock, targetItem.storageUnit)} (Limit: ${formatStockQty(targetItem.threshold, targetItem.storageUnit)})`,
        newStock <= 0 ? "error" : "warning",
        0,
        activeRestId
          ? {
              alertKey: `low_stock_${targetItem.id}`,
              meta: {
                type: "LOW_STOCK",
                restaurantId: activeRestId,
                items: [{ id: targetItem.id, stock: newStock }],
              },
            }
          : undefined
      );
    } else {
      dismissDashboardAlertByKey(`low_stock_${targetItem.id}`);
      showDashboardAlert(
        `${targetItem.name}: Stock updated to ${formatStockQty(newStock, targetItem.storageUnit)}`,
        "success"
      );
    }

    // 2. INSTANT 0ms write to local SQLite store
    if (activeRestId) {
      await LocalSqliteStore.saveSingleInventoryItem({
        id: targetItem.id,
        restaurant_id: activeRestId,
        name: targetItem.name,
        category: targetItem.category,
        stock: newStock,
        threshold: targetItem.threshold != null ? targetItem.threshold : undefined,
        vendor_unit: targetItem.vendorUnit,
        storage_unit: targetItem.storageUnit,
        cost_per_vendor_unit: targetItem.costPerVendorUnit,
        yield_percentage: targetItem.yieldPercentage,
        vendor_to_storage: targetItem.vendorToStorage,
        is_semi_finished: targetItem.isSemiFinished,
        expiry_date: targetItem.expiryDate || undefined,
        recipe_unit: targetItem.recipeUnit,
        synced: 0
      });

      LocalSqliteStore.queueMutation({
        id: crypto.randomUUID(),
        restaurant_id: activeRestId,
        entity: "INVENTORY",
        action: "UPDATE",
        payload: { id: targetItem.id, stock: newStock },
        created_at: nowIso
      });
    }

    // 3. Background cloud push (fire-and-forget, never hangs UI)
    (async () => {
      try {
        const timeoutPromise = new Promise((_, reject) =>
          setTimeout(() => reject(new Error("Supabase stock update timeout")), 6000)
        );
        const updatePromise = supabase
          .from('inventory_items')
          .update({ 
            stock: newStock,
            last_counted_at: nowIso
          })
          .eq('id', targetItem.id);

        await Promise.race([updatePromise, timeoutPromise]);

        await supabase.from('inventory_ledgers').insert([{
          inventory_item_id: targetItem.id,
          date: newLog.date,
          type: adjustType,
          amount: ledgerAmount,
          note: newLog.note
        }]);
      } catch (err) {
        console.warn("[Inventory] Stock adjustment sync deferred (offline):", err);
      } finally {
        OfflineSyncEngine.triggerSync();
      }
    })();
  };

  const handleExportCSV = () => {
    if (!selectedMasterProfile) return;
    const headers = ["Date", "Type", "Amount", "Unit", "Note"];
    const rows = (selectedMasterProfile.ledger || []).map(l => [
      l.date,
      l.type,
      l.amount,
      selectedMasterProfile.storageUnit,
      `"${(l.note || '').replace(/"/g, '""')}"`
    ]);
    const csvContent = "data:text/csv;charset=utf-8," + [headers.join(","), ...rows.map(e => e.join(","))].join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `${selectedMasterProfile.name.toLowerCase().replace(/\\s+/g, '_')}_ledger.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleDeleteMaterial = async (itemId: string, itemName: string) => {
    if (!confirm(`Are you sure you want to delete "${itemName}"?`)) return;

    const activeRestId = restaurantId || (await getCanonicalRestaurantId(supabase));

    // 1. Instant 0ms state update
    setItems(prev => prev.filter(i => i.id !== itemId));
    if (selectedMasterProfile && selectedMasterProfile.id === itemId) {
      setSelectedMasterProfile(null);
    }
    if (expandedId === itemId) {
      setExpandedId(null);
    }

    // 2. Instant 0ms local SQLite delete
    if (activeRestId) {
      await LocalSqliteStore.deleteInventoryItem(activeRestId, itemId);
      LocalSqliteStore.queueMutation({
        id: crypto.randomUUID(),
        restaurant_id: activeRestId,
        entity: "INVENTORY",
        action: "DELETE",
        payload: { id: itemId },
        created_at: new Date().toISOString()
      });
    }

    // 3. Background cloud delete
    (async () => {
      try {
        const timeoutPromise = new Promise((_, reject) =>
          setTimeout(() => reject(new Error("Supabase delete timeout")), 6000)
        );
        const deletePromise = supabase
          .from('inventory_items')
          .delete()
          .eq('id', itemId);
        await Promise.race([deletePromise, timeoutPromise]);
      } catch (err) {
        console.warn("[Inventory] Cloud delete deferred (offline):", err);
      } finally {
        OfflineSyncEngine.triggerSync();
      }
    })();
  };

  const handleStartEditMaterial = (item: InventoryItem) => {
    setEditingMaterialId(item.id);
    const prepLoss = Math.max(0, 100 - (item.yieldPercentage || 100));
    setNewMaterial({
      name: item.name,
      category: item.category || 'Meat & Poultry',
      stock: String(item.stock ?? ''),
      threshold: item.threshold != null ? String(item.threshold) : '',
      storageUnit: item.storageUnit || 'kg',
      vendorUnit: item.vendorUnit || 'carton',
      vendorToStorage: String(item.vendorToStorage || 1),
      costPerVendorUnit: String(item.costPerVendorUnit ?? 0),
      prepLoss: String(Number(prepLoss.toFixed(2))),
      expiryDate: item.expiryDate || '',
      isSemiFinished: Boolean(item.isSemiFinished)
    });
    setIsAddingMode(true);
  };

  const filterLedgerByDateRange = (ledger: StockLog[] = []) => {
    if (!dateRange || dateRange === 'Last 30 Days') {
      const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
      return ledger.filter(l => !l.date || new Date(l.date).getTime() >= cutoff);
    }
    const now = new Date();
    const todayStr = now.toISOString().split('T')[0];
    if (dateRange === 'Today') {
      return ledger.filter(l => (l.date || '').startsWith(todayStr));
    }
    if (dateRange === 'Yesterday') {
      const y = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString().split('T')[0];
      return ledger.filter(l => (l.date || '').startsWith(y));
    }
    if (dateRange === 'Last 7 Days') {
      const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
      return ledger.filter(l => !l.date || new Date(l.date).getTime() >= cutoff);
    }
    if (dateRange === 'This Month') {
      const monthPrefix = todayStr.slice(0, 7);
      return ledger.filter(l => (l.date || '').startsWith(monthPrefix));
    }
    return ledger;
  };

  const handleAddMaterial = async (e: React.FormEvent) => {
    e.preventDefault();
    
    const trimmedName = newMaterial.name.trim();
    if (!trimmedName) {
       showDashboardAlert("Item name is required.", "warning");
       return;
    }
    
    const conversion = parseFloat(newMaterial.vendorToStorage) || 0;
    if (conversion <= 0) {
      showDashboardAlert("Conversion factor must be greater than 0.", "warning");
      return;
    }
    
    const lossPct = parseFloat(newMaterial.prepLoss) || 0;
    const yieldPct = 100 - lossPct;
    if (lossPct < 0 || lossPct >= 100) {
      showDashboardAlert("Preparation loss must be between 0 and 99.", "warning");
      return;
    }

    const price = parseFloat(newMaterial.costPerVendorUnit) || 0;
    if (price < 0) {
      showDashboardAlert("Purchase price cannot be negative.", "warning");
      return;
    }

    const stockNum = parseFloat(newMaterial.stock) || 0;
    const threshNum = parseFloat(newMaterial.threshold);
    
    const activeRestId = restaurantId || (await getCanonicalRestaurantId(supabase));
    if (!restaurantId && activeRestId) {
      setRestaurantId(activeRestId);
    }

    const recipeUnit = newMaterial.storageUnit === 'kg' ? 'g' : newMaterial.storageUnit === 'L' ? 'ml' : newMaterial.storageUnit;
    const nowIso = new Date().toISOString();

    if (editingMaterialId) {
      const existing = items.find(i => i.id === editingMaterialId);
      if (!existing) {
        setEditingMaterialId(null);
        setIsAddingMode(false);
        return;
      }

      const updatedItem: InventoryItem = {
        ...existing,
        name: trimmedName,
        category: newMaterial.category,
        threshold: !isNaN(threshNum) ? threshNum : (null as any),
        vendorUnit: newMaterial.vendorUnit,
        storageUnit: newMaterial.storageUnit,
        yieldPercentage: yieldPct,
        isSemiFinished: newMaterial.isSemiFinished,
        expiryDate: newMaterial.expiryDate || '',
        priceLastMonth: existing.costPerVendorUnit !== price ? existing.costPerVendorUnit : existing.priceLastMonth,
        costPerVendorUnit: price,
        vendorToStorage: conversion,
        recipeUnit,
      };

      setItems(prev => prev.map(i => i.id === editingMaterialId ? updatedItem : i));
      if (selectedMasterProfile && selectedMasterProfile.id === editingMaterialId) {
        setSelectedMasterProfile(updatedItem);
      }

      if (activeRestId) {
        await LocalSqliteStore.saveSingleInventoryItem({
          id: updatedItem.id,
          restaurant_id: activeRestId,
          name: trimmedName,
          category: updatedItem.category,
          stock: updatedItem.stock,
          threshold: updatedItem.threshold != null ? updatedItem.threshold : undefined,
          vendor_unit: updatedItem.vendorUnit,
          storage_unit: updatedItem.storageUnit,
          cost_per_vendor_unit: price,
          yield_percentage: yieldPct,
          vendor_to_storage: conversion,
          is_semi_finished: updatedItem.isSemiFinished,
          expiry_date: updatedItem.expiryDate || undefined,
          recipe_unit: recipeUnit,
          synced: 0,
        });
      }

      const targetId = editingMaterialId;
      setEditingMaterialId(null);
      setIsAddingMode(false);
      setIsSubmitting(false);
      setNewMaterial({
        name: '', category: 'Meat & Poultry', stock: '', threshold: '',
        storageUnit: 'kg', vendorUnit: 'carton', vendorToStorage: '20', costPerVendorUnit: '4800', prepLoss: '10',
        expiryDate: '', isSemiFinished: false
      });

      (async () => {
        try {
          await supabase
            .from('inventory_items')
            .update({
              name: activeRestId ? `[REST:${activeRestId}] ${trimmedName}` : trimmedName,
              category: updatedItem.category,
              threshold: updatedItem.threshold,
              storage_unit: updatedItem.storageUnit,
              vendor_unit: updatedItem.vendorUnit,
              vendor_to_storage: conversion,
              cost_per_vendor_unit: price,
              price_last_month: updatedItem.priceLastMonth,
              yield_percentage: yieldPct,
              is_semi_finished: updatedItem.isSemiFinished,
              expiry_date: updatedItem.expiryDate || null,
              recipe_unit: recipeUnit,
            })
            .eq('id', targetId);
        } catch (err) {
          console.warn("[Inventory] Edit material cloud update deferred:", err);
        }
      })();
      return;
    }

    const newItemId = crypto.randomUUID();

    const newLocalItem: InventoryItem = {
      id: newItemId,
      name: trimmedName,
      category: newMaterial.category,
      stock: stockNum,
      threshold: !isNaN(threshNum) ? threshNum : (null as any),
      vendorUnit: newMaterial.vendorUnit,
      storageUnit: newMaterial.storageUnit,
      yieldPercentage: yieldPct,
      isSemiFinished: newMaterial.isSemiFinished,
      expiryDate: newMaterial.expiryDate || '',
      costPerVendorUnit: price,
      priceLastMonth: price,
      lastOrderedDate: 'Today',
      nextOrderDate: 'Not Scheduled',
      dailyBurnRate: 0,
      estimatedDaysLeft: 999,
      vendorToStorage: conversion,
      recipeUnit: recipeUnit,
      lastCountedAt: 'Just Now',
      posExpected: stockNum,
      actualCounted: stockNum,
      usedInRecipes: [],
      ledger: stockNum > 0 ? [{
        id: crypto.randomUUID(),
        date: nowIso.split('T')[0],
        type: 'DELIVERY',
        amount: stockNum,
        note: 'Opening Stock Initialisation'
      }] : []
    };

    // 1. INSTANT 0ms write to local SQLite store
    if (activeRestId) {
      await LocalSqliteStore.saveSingleInventoryItem({
        id: newItemId,
        restaurant_id: activeRestId,
        name: trimmedName,
        category: newMaterial.category,
        stock: stockNum,
        threshold: !isNaN(threshNum) ? threshNum : undefined,
        vendor_unit: newMaterial.vendorUnit,
        storage_unit: newMaterial.storageUnit,
        cost_per_vendor_unit: price,
        yield_percentage: yieldPct,
        vendor_to_storage: conversion,
        is_semi_finished: newMaterial.isSemiFinished,
        expiry_date: newMaterial.expiryDate || undefined,
        recipe_unit: recipeUnit,
        synced: 0
      });

      // 2. Queue mutation for background replay
      LocalSqliteStore.queueMutation({
        id: crypto.randomUUID(),
        restaurant_id: activeRestId,
        entity: "INVENTORY",
        action: "INSERT",
        payload: {
          id: newItemId,
          name: `[REST:${activeRestId}] ${trimmedName}`,
          restaurant_id: activeRestId,
          category: newMaterial.category,
          stock: stockNum,
          threshold: !isNaN(threshNum) ? threshNum : null,
          storage_unit: newMaterial.storageUnit,
          vendor_unit: newMaterial.vendorUnit,
          vendor_to_storage: conversion,
          cost_per_vendor_unit: price,
          price_last_month: price,
          yield_percentage: yieldPct,
          is_semi_finished: newMaterial.isSemiFinished,
          expiry_date: newMaterial.expiryDate || null,
          last_ordered_date: 'Today',
          next_order_date: 'Not Scheduled',
          daily_burn_rate: 0,
          estimated_days_left: 999,
          recipe_unit: recipeUnit,
          last_counted_at: nowIso,
          pos_expected: stockNum,
          actual_counted: stockNum
        },
        created_at: nowIso
      });
    }

    // 3. INSTANT 0ms UI update & close form
    setItems(prev => [newLocalItem, ...prev]);
    setIsAddingMode(false);
    setIsSubmitting(false);

    // Reset form fields
    setNewMaterial({
      name: '', category: 'Meat & Poultry', stock: '', threshold: '',
      storageUnit: 'kg', vendorUnit: 'carton', vendorToStorage: '20', costPerVendorUnit: '4800', prepLoss: '10',
      expiryDate: '', isSemiFinished: false
    });

    // 4. Background cloud push (never blocks or freezes the UI)
    (async () => {
      try {
        const timeoutPromise = new Promise((_, reject) =>
          setTimeout(() => reject(new Error("Supabase insert timeout")), 6000)
        );
        const insertPromise = supabase
          .from('inventory_items')
          .insert([{
            id: newItemId,
            name: activeRestId ? `[REST:${activeRestId}] ${trimmedName}` : trimmedName,
            restaurant_id: activeRestId || null,
            category: newMaterial.category,
            stock: stockNum,
            threshold: !isNaN(threshNum) ? threshNum : null,
            storage_unit: newMaterial.storageUnit,
            vendor_unit: newMaterial.vendorUnit,
            vendor_to_storage: conversion,
            cost_per_vendor_unit: price,
            price_last_month: price,
            yield_percentage: yieldPct,
            is_semi_finished: newMaterial.isSemiFinished,
            expiry_date: newMaterial.expiryDate || null,
            last_ordered_date: 'Today',
            next_order_date: 'Not Scheduled',
            daily_burn_rate: 0,
            estimated_days_left: 999,
            recipe_unit: recipeUnit,
            last_counted_at: nowIso,
            pos_expected: stockNum,
            actual_counted: stockNum
          }]);

        const res: any = await Promise.race([insertPromise, timeoutPromise]);
        if (!res?.error) {
          if (stockNum > 0) {
            await supabase.from('inventory_ledgers').insert([{
              inventory_item_id: newItemId,
              date: nowIso.split('T')[0],
              type: 'DELIVERY',
              amount: stockNum,
              note: 'Opening Stock Initialisation'
            }]);
          }
        }
      } catch (err) {
        console.warn("[Inventory] Background cloud sync deferred (offline):", err);
      } finally {
        OfflineSyncEngine.triggerSync();
      }
    })();
  };

  return (
    <div className="flex flex-col min-h-full bg-white text-gray-900 font-sans relative">
      <div className="flex-1 px-6 md:px-10 w-full pb-10">
        
        {activeTab === 'Intelligence' ? (
          <IntelligenceDashboard
            items={items}
            onSelectItem={(item) => setSelectedMasterProfile(item as any)}
            onAddMaterial={() => {
              setEditingMaterialId(null);
              handleTabSelect('Materials');
              setIsAddingMode(true);
            }}
            onOpenMaterialsTab={(lowOnly) => {
              setFilterLowStockOnly(Boolean(lowOnly));
              handleTabSelect('Materials');
            }}
          />
        ) : (
          <div className="animate-in fade-in slide-in-from-bottom-2 duration-300">

        {/* DYNAMIC TOP HEADER */}
        <div className="sticky top-0 z-20 pt-4 pb-1 bg-white/95 backdrop-blur-2xl flex flex-col md:flex-row items-center justify-between gap-4 border-b border-gray-100">
          
          {isAddingMode ? (
            // HEADER - ADD / EDIT MATERIAL VIEW
            <div className="flex items-center gap-4 w-full justify-between">
              <div className="flex items-center gap-4">
                <button 
                  onClick={() => { setIsAddingMode(false); setEditingMaterialId(null); }}
                  className="p-1.5 -ml-1.5 text-gray-500 hover:text-gray-900 hover:bg-gray-50 rounded-lg transition-colors flex items-center gap-1.5"
                >
                  <ArrowLeft size={16} />
                  <span className="text-[13px] font-medium">Back to List</span>
                </button>
                <span className="text-[13px] font-semibold text-gray-900">
                  {editingMaterialId ? 'Edit Material Details' : 'Add Raw Material'}
                </span>
              </div>
            </div>
          ) : selectedMasterProfile ? (
            // HEADER - DETAILED VIEW
            <div className="flex items-center gap-4 w-full justify-between">
              <div className="flex items-center gap-4">
                <button 
                  onClick={() => setSelectedMasterProfile(null)}
                  className="p-1.5 -ml-1.5 text-gray-500 hover:text-gray-900 hover:bg-gray-50 rounded-lg transition-colors flex items-center gap-1.5"
                >
                  <ArrowLeft size={16} />
                  <span className="text-[13px] font-medium">Back to List</span>
                </button>
                <div className="h-4 w-[1px] bg-gray-200 hidden md:block"></div>
                <div className="hidden md:flex items-center gap-3">
                  <h1 className="text-[13px] font-semibold text-gray-900">{selectedMasterProfile.name}</h1>
                  <span className="px-2 py-0.5 border border-gray-200 text-gray-500 rounded text-[11px] font-medium bg-white">
                    {selectedMasterProfile.id ? `ID: INV-${selectedMasterProfile.id.substring(0, 4)}` : 'Loading...'}
                  </span>
                </div>
              </div>
              
              <div className="flex items-center gap-2 relative">
                <div className="relative">
                  <button 
                    onClick={() => setIsDateDropdownOpen(!isDateDropdownOpen)}
                    className="flex items-center gap-2 px-3 py-1.5 border border-gray-200 rounded-md bg-white hover:border-[#E46254] transition-colors group"
                  >
                    <Calendar size={14} className="text-gray-500 group-hover:text-[#E46254] transition-colors"/>
                    <span className="text-[13px] font-medium text-gray-700">{dateRange}</span>
                    <ChevronDown size={14} className="text-gray-500"/>
                  </button>
                  
                  {isDateDropdownOpen && (
                    <div className="absolute right-0 top-full mt-1 w-40 bg-white border border-gray-200 rounded-lg shadow-xl z-50 overflow-hidden animate-in fade-in slide-in-from-top-2">
                      {['Today', 'Yesterday', 'Last 7 Days', 'Last 30 Days', 'This Month', 'All Time'].map(range => (
                        <div 
                          key={range}
                          onClick={() => { setDateRange(range); setIsDateDropdownOpen(false); }}
                          className={`px-3 py-1.5 text-[12px] font-medium cursor-pointer transition-colors ${dateRange === range ? 'bg-[#E46254]/5 text-[#E46254]' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900 '}`}
                        >
                          {range}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <button
                  onClick={() => handleStartEditMaterial(selectedMasterProfile)}
                  className="px-3 py-1.5 border border-gray-200 text-[13px] font-medium text-gray-700 bg-white hover:bg-gray-50 hover:border-gray-300 rounded-md transition-all flex items-center gap-1.5 cursor-pointer"
                >
                  Edit Details
                </button>

                <button 
                  onClick={() => {
                    setAdjustingItem(selectedMasterProfile);
                    setAdjustType('DELIVERY');
                    setAdjustAmount('');
                    setAdjustNote('');
                  }} 
                  className="px-3 py-1.5 bg-[#E46254] hover:bg-[#D35546] text-white text-[13px] font-medium rounded-md transition-all flex items-center gap-1.5 cursor-pointer shadow-sm"
                >
                  <Sliders size={14} /> Adjust Stock
                </button>

                <button onClick={handleExportCSV} className="px-3 py-1.5 border border-gray-200 text-[13px] font-medium text-gray-700 bg-white hover:bg-gray-50 hover:border-gray-300 rounded-md transition-all flex items-center gap-1.5 cursor-pointer">
                  <Download size={14} className="text-gray-500" /> Export CSV
                </button>

                <button 
                  onClick={() => handleDeleteMaterial(selectedMasterProfile.id, selectedMasterProfile.name)}
                  className="px-3 py-1.5 border border-red-200 text-[13px] font-medium text-red-600 bg-red-50 hover:bg-red-100 rounded-md transition-all flex items-center gap-1.5 cursor-pointer"
                  title="Delete this material"
                >
                  <Trash2 size={14} className="text-red-500" /> Delete
                </button>
              </div>
            </div>
          ) : (
            // HEADER - LIST VIEW
            <>
              <div className="flex items-center gap-3">
                 <h1 className="text-[13px] font-semibold text-gray-900 tracking-tight">Inventory OS</h1>
                 {!isLoadingData && (
                   <span className="px-2 py-0.5 border border-gray-200 text-gray-500 rounded text-[11px] font-medium bg-white">{items.length} Items</span>
                 )}
              </div>
              
              <div className="flex items-center gap-3 w-full md:w-auto">
                <div className="relative w-full md:w-56 group">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 group-focus-within:text-[#E46254] transition-colors" size={16} />
                  <input 
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search raw materials..."
                    className="w-full bg-white border border-gray-200 rounded-lg pl-9 pr-3 py-1.5 text-[13px] font-medium text-gray-900 placeholder:text-gray-400 outline-none focus:border-[#E46254] transition-all"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setIsGrnModalOpen(true)}
                  className="shrink-0 bg-white hover:bg-gray-50 border border-gray-200 text-gray-700 px-3 py-1.5 rounded-lg font-medium text-[12.5px] flex items-center gap-1.5 cursor-pointer"
                >
                  <ShoppingCart size={14} className="text-[#E46254]" />
                  <span>GRN</span>
                  {pendingPos.length > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-[#E46254] text-white text-[10px] font-bold leading-none">
                      {pendingPos.length}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setIsTransferReceiveModalOpen(true)}
                  className="shrink-0 bg-white hover:bg-gray-50 border border-gray-200 text-gray-700 px-3 py-1.5 rounded-lg font-medium text-[12.5px] flex items-center gap-1.5 cursor-pointer"
                >
                  <PackagePlus size={14} className="text-gray-500" />
                  <span>Transfers</span>
                  {incomingTransfers.length > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-blue-600 text-white text-[10px] font-bold leading-none">
                      {incomingTransfers.length}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const firstSemi = items.find((i) => i.isSemiFinished) || items[0];
                    setBatchOutputId(firstSemi?.id || '');
                    setBatchProducedQty('5');
                    setBatchInputs([]);
                    setIsBatchCookModalOpen(true);
                  }}
                  className="shrink-0 bg-white hover:bg-gray-50 border border-gray-200 text-gray-700 px-3 py-1.5 rounded-lg font-medium text-[12.5px] flex items-center gap-1.5 cursor-pointer"
                >
                  <ChefHat size={14} className="text-gray-500" />
                  <span>Batch Cook</span>
                </button>
                <button onClick={() => { setEditingMaterialId(null); setNewMaterial({ name: '', category: 'Meat & Poultry', stock: '', threshold: '', storageUnit: 'kg', vendorUnit: 'kg', vendorToStorage: '1', costPerVendorUnit: '', prepLoss: '0', expiryDate: '', isSemiFinished: false }); setIsAddingMode(true); }} className="shrink-0 bg-[#E46254] hover:bg-[#D35546] text-white px-3.5 py-1.5 rounded-lg active:scale-95 transition-all font-medium text-[13px] flex items-center justify-center gap-1.5">
                  <Plus size={16} /> Add Material
                </button>
              </div>
            </>
          )}
        </div>

        {/* MAIN CONTENT AREA */}
        {isAddingMode ? (
          
          /* --- ADD MATERIAL VIEW --- */
          <div className="mt-6 animate-in fade-in slide-in-from-bottom-2 duration-300 w-full pb-10 max-w-3xl mx-auto">
            <form onSubmit={handleAddMaterial} className="bg-gray-50/50 p-4 md:p-6">
    <div className="max-w-3xl mx-auto flex flex-col gap-6">
      
      {/* 1. Identity */}
      <div className="bg-white rounded-xl p-5 border border-gray-100 shadow-sm">
         <h3 className="text-[11px] font-bold text-gray-500 uppercase tracking-widest mb-4">1. Material Identity</h3>
         <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
           <div className="md:col-span-2">
             <label className="block text-[12px] font-semibold text-gray-700 mb-1.5">Material Name <span className="text-[#E46254]">*</span></label>
             <input required type="text" autoFocus value={newMaterial.name} onChange={e => setNewMaterial({...newMaterial, name: e.target.value})} placeholder="e.g. Chicken breast" className="w-full text-[14px] font-medium border border-gray-200 rounded-lg px-3 py-2 focus:border-[#E46254] focus:ring-1 focus:ring-[#E46254]/20 focus:outline-none transition-all" />
           </div>
           <div>
             <label className="block text-[12px] font-semibold text-gray-700 mb-1.5">Category <span className="text-[#E46254]">*</span></label>
             <select required value={newMaterial.category} onChange={e => setNewMaterial({...newMaterial, category: e.target.value})} className="w-full text-[14px] font-medium border border-gray-200 rounded-lg px-3 py-2 focus:border-[#E46254] focus:ring-1 focus:ring-[#E46254]/20 focus:outline-none bg-white cursor-pointer transition-all">
               <option>Meat & Poultry</option><option>Seafood</option><option>Dairy & Eggs</option><option>Vegetables & Produce</option><option>Dry Goods</option>
             </select>
           </div>
         </div>
      </div>

      {/* 2. Buying, Pack Size & Trim Yield */}
      <div className="bg-white rounded-xl p-5 border border-gray-100 shadow-sm space-y-5">
         {(() => {
           const isDirectUnit =
             Number(newMaterial.vendorToStorage) === 1 &&
             newMaterial.vendorUnit.trim().toLowerCase() === newMaterial.storageUnit.trim().toLowerCase();
           const lossPct = Math.max(0, Math.min(99, parseFloat(newMaterial.prepLoss) || 0));
           const yieldPct = Math.max(1, 100 - lossPct);
           const conversion = parseFloat(newMaterial.vendorToStorage) || 0;
           const price = parseFloat(newMaterial.costPerVendorUnit) || 0;
           const rawCost = conversion > 0 ? price / conversion : 0;
           const usableCost = yieldPct > 0 ? rawCost / (yieldPct / 100) : 0;
           const usablePerUnit = Number(((yieldPct / 100) * (newMaterial.storageUnit === 'kg' || newMaterial.storageUnit === 'L' ? 1000 : 1)).toFixed(0));
           const usableSmallUnit = newMaterial.storageUnit === 'kg' ? 'g' : newMaterial.storageUnit === 'L' ? 'ml' : newMaterial.storageUnit;

           return (
             <>
               <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                 <h3 className="text-[11px] font-bold text-gray-500 uppercase tracking-widest">2. Buying, Pack Size &amp; Kitchen Yield</h3>
                 <div className="inline-flex bg-gray-100 p-0.5 rounded-lg border border-gray-200/70">
                   <button
                     type="button"
                     onClick={() => setNewMaterial({ ...newMaterial, vendorUnit: newMaterial.storageUnit, vendorToStorage: '1' })}
                     className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-all cursor-pointer ${
                       isDirectUnit ? 'bg-white text-gray-900 shadow-2xs' : 'text-gray-500 hover:text-gray-800'
                     }`}
                   >
                     Direct ({newMaterial.storageUnit})
                   </button>
                   <button
                     type="button"
                     onClick={() =>
                       setNewMaterial({
                         ...newMaterial,
                         vendorUnit: newMaterial.vendorUnit.toLowerCase() === newMaterial.storageUnit.toLowerCase() ? 'carton' : newMaterial.vendorUnit,
                         vendorToStorage: Number(newMaterial.vendorToStorage) === 1 ? '10' : newMaterial.vendorToStorage,
                       })
                     }
                     className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-all cursor-pointer ${
                       !isDirectUnit ? 'bg-white text-[#E46254] shadow-2xs' : 'text-gray-500 hover:text-gray-800'
                     }`}
                   >
                     Bulk Pack (Carton / Bag)
                   </button>
                 </div>
               </div>

               <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                 {!isDirectUnit && (
                   <div>
                     <label className="block text-[12px] font-semibold text-gray-700 mb-1.5">Pack / Purchase Unit <span className="text-[#E46254]">*</span></label>
                     <input
                       required
                       type="text"
                       value={newMaterial.vendorUnit}
                       onChange={e => setNewMaterial({ ...newMaterial, vendorUnit: e.target.value })}
                       placeholder="e.g. carton, bag, tin"
                       className="w-full text-[14px] font-medium border border-gray-200 rounded-lg px-3 py-2 focus:border-[#E46254] focus:ring-1 focus:ring-[#E46254]/20 focus:outline-none transition-all"
                     />
                   </div>
                 )}

                 <div>
                   <label className="block text-[12px] font-semibold text-gray-700 mb-1.5">Stock Tracking Unit <span className="text-[#E46254]">*</span></label>
                   <select
                     required
                     value={newMaterial.storageUnit}
                     onChange={e => {
                       const nextUnit = e.target.value;
                       setNewMaterial({
                         ...newMaterial,
                         storageUnit: nextUnit,
                         vendorUnit: isDirectUnit ? nextUnit : newMaterial.vendorUnit,
                         vendorToStorage: isDirectUnit ? '1' : newMaterial.vendorToStorage,
                       });
                     }}
                     className="w-full text-[14px] font-medium border border-gray-200 rounded-lg px-3 py-2 focus:border-[#E46254] focus:ring-1 focus:ring-[#E46254]/20 focus:outline-none bg-white cursor-pointer transition-all"
                   >
                     <option value="kg">Kilograms (kg)</option>
                     <option value="g">Grams (g)</option>
                     <option value="L">Liters (L)</option>
                     <option value="ml">Milliliters (ml)</option>
                     <option value="pcs">Pieces (pcs)</option>
                   </select>
                 </div>

                 <div className={isDirectUnit ? 'md:col-span-2' : ''}>
                   <label className="block text-[12px] font-semibold text-gray-700 mb-1.5">
                     Price per {isDirectUnit ? newMaterial.storageUnit : (newMaterial.vendorUnit || 'pack')} <span className="text-[#E46254]">*</span>
                   </label>
                   <div className="relative">
                     <span className="absolute left-3 top-2.5 text-gray-500 font-medium text-[13px]">₹</span>
                     <input
                       required
                       type="number"
                       step="any"
                       min="0"
                       value={newMaterial.costPerVendorUnit}
                       onChange={e => setNewMaterial({ ...newMaterial, costPerVendorUnit: e.target.value })}
                       className="w-full pl-7 text-[14px] font-medium border border-gray-200 rounded-lg px-3 py-2 focus:border-[#E46254] focus:ring-1 focus:ring-[#E46254]/20 focus:outline-none transition-all"
                     />
                   </div>
                 </div>

                 {!isDirectUnit && (
                   <div className="md:col-span-3 flex flex-col sm:flex-row sm:items-center gap-3 bg-[#FAF8F7] p-3.5 rounded-xl border border-gray-200/80">
                     <div className="flex-1">
                       <label className="block text-[12px] font-bold text-gray-800 mb-0.5">Pack Size Conversion <span className="text-[#E46254]">*</span></label>
                       <p className="text-[11px] text-gray-500 font-medium">
                         How many {newMaterial.storageUnit} are inside 1 {newMaterial.vendorUnit || 'pack'}?
                         {price > 0 && conversion > 0 ? ` (= ${formatCleanInr(rawCost, true)} / ${newMaterial.storageUnit})` : ''}
                       </p>
                     </div>
                     <div className="flex items-center gap-2 bg-white px-3 py-1.5 rounded-lg border border-gray-200 shadow-2xs">
                       <span className="font-semibold text-gray-700 text-[13px]">1 {newMaterial.vendorUnit || 'pack'} =</span>
                       <input
                         required
                         type="number"
                         step="any"
                         min="0.001"
                         value={newMaterial.vendorToStorage}
                         onChange={e => setNewMaterial({ ...newMaterial, vendorToStorage: e.target.value })}
                         className="w-16 text-center text-[14px] border-b-2 border-gray-300 px-1 py-0.5 focus:border-[#E46254] font-bold focus:outline-none bg-transparent"
                       />
                       <span className="font-semibold text-[#E46254] text-[13px]">{newMaterial.storageUnit}</span>
                     </div>
                   </div>
                 )}
               </div>

               {/* Trim Loss & Usable Yield Visualizer */}
               <div className="border-t border-gray-100 pt-5 space-y-3">
                 <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                   <div>
                     <label className="block text-[12px] font-semibold text-gray-800">
                       Prep Loss / Trim Waste % <span className="text-gray-400 font-normal">(peeling, bones, moisture loss)</span>
                     </label>
                     <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                       {[
                         { pct: '0', label: '0% Packaged' },
                         { pct: '5', label: '5% Light' },
                         { pct: '10', label: '10% Meat' },
                         { pct: '15', label: '15% Veg' },
                         { pct: '25', label: '25% Bone-in' },
                       ].map((preset) => (
                         <button
                           key={preset.pct}
                           type="button"
                           onClick={() => setNewMaterial({ ...newMaterial, prepLoss: preset.pct })}
                           className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border transition-colors cursor-pointer ${
                             String(lossPct) === preset.pct
                               ? 'bg-gray-900 text-white border-gray-900'
                               : 'bg-gray-50 text-gray-600 border-gray-200 hover:bg-gray-100'
                           }`}
                         >
                           {preset.label}
                         </button>
                       ))}
                     </div>
                   </div>

                   <div className="w-full sm:w-28">
                     <div className="relative">
                       <input
                         required
                         type="number"
                         step="any"
                         min="0"
                         max="99"
                         value={newMaterial.prepLoss}
                         onChange={e => setNewMaterial({ ...newMaterial, prepLoss: e.target.value })}
                         className="w-full text-[14px] font-bold border border-gray-200 rounded-lg px-3 py-2 pr-7 focus:border-[#E46254] focus:ring-1 focus:ring-[#E46254]/20 outline-none text-right tabular-nums"
                       />
                       <span className="absolute right-2.5 top-2.5 text-gray-400 font-bold text-[12px]">%</span>
                     </div>
                   </div>
                 </div>

                 {/* Visual Yield Bar */}
                 <div className="space-y-1.5">
                   <div className="flex items-center justify-between text-[11px] font-semibold">
                     <span className="text-emerald-700">{formatCleanNumber(yieldPct, 1)}% Usable on Plate</span>
                     <span className="text-gray-400">{formatCleanNumber(lossPct, 1)}% Trim / Waste</span>
                   </div>
                   <div className="w-full h-2 rounded-full bg-red-100 overflow-hidden flex">
                     <div className="h-full bg-emerald-500 transition-all duration-200" style={{ width: `${yieldPct}%` }} />
                   </div>
                 </div>

                 {/* Plain-English Cost Breakdown */}
                 <div className="bg-[#FAF8F7] border border-gray-200/80 rounded-xl p-3.5 space-y-2">
                   <div className="flex items-center justify-between gap-4">
                     <div>
                       <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-0.5">Purchase Rate (Raw)</p>
                       <p className="text-[13px] font-semibold text-gray-700 tabular-nums">
                         {formatCleanInr(rawCost, true)} / {newMaterial.storageUnit}
                       </p>
                     </div>
                     <div className="h-7 w-px bg-gray-200" />
                     <div className="text-right">
                       <p className="text-[10px] font-bold text-[#E46254] uppercase tracking-widest mb-0.5">Effective Plate Cost (After {formatCleanNumber(lossPct, 1)}% Loss)</p>
                       <p className="text-[15px] font-bold text-gray-900 tabular-nums">
                         {formatCleanInr(usableCost, true)} <span className="text-[12px] text-gray-500 font-medium">/ {newMaterial.storageUnit}</span>
                       </p>
                     </div>
                   </div>
                   <p className="text-[11px] text-gray-500 pt-1.5 border-t border-gray-200/60">
                     {lossPct > 0
                       ? `Every 1 ${newMaterial.storageUnit} bought gives ${usablePerUnit} ${usableSmallUnit} usable — dish food-cost % uses ${formatCleanInr(usableCost, true)}/${newMaterial.storageUnit}, while POS auto-deducts exact recipe grams.`
                       : `0% trim loss — Purchase rate and Plate cost are identical.`}
                   </p>
                 </div>
               </div>
             </>
           );
         })()}
      </div>

      {/* 3. Optional Settings */}
      <div className="bg-white rounded-xl p-5 border border-gray-100 shadow-sm">
         <h3 className="text-[11px] font-bold text-gray-500 uppercase tracking-widest mb-4">3. Optional Tracking</h3>
         <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {!editingMaterialId && (
              <div>
                <label className="block text-[12px] font-semibold text-gray-700 mb-1.5">Opening Stock</label>
                <div className="relative">
                  <input type="number" step="any" min="0" value={newMaterial.stock} onChange={e => setNewMaterial({...newMaterial, stock: e.target.value})} placeholder="0" className="w-full pl-3 pr-10 py-2 border border-gray-200 rounded-lg text-[14px] font-medium focus:border-[#E46254] focus:ring-1 focus:ring-[#E46254]/20 outline-none transition-all" />
                  <span className="absolute right-3 top-2.5 text-[12px] text-gray-400 font-bold">{newMaterial.storageUnit}</span>
                </div>
              </div>
            )}
            <div>
              <label className="block text-[12px] font-semibold text-gray-700 mb-1.5">Low Stock Threshold</label>
              <div className="relative">
                <input type="number" step="any" min="0" value={newMaterial.threshold} onChange={e => setNewMaterial({...newMaterial, threshold: e.target.value})} placeholder="Alert threshold" className="w-full pl-3 pr-10 py-2 border border-gray-200 rounded-lg text-[14px] font-medium focus:border-[#E46254] focus:ring-1 focus:ring-[#E46254]/20 outline-none transition-all" />
                <span className="absolute right-3 top-2.5 text-[12px] text-gray-400 font-bold">{newMaterial.storageUnit}</span>
              </div>
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-gray-700 mb-1.5">Expiry Date (Optional)</label>
              <input type="date" value={newMaterial.expiryDate} onChange={e => setNewMaterial({...newMaterial, expiryDate: e.target.value})} className="w-full px-3 py-2 border border-gray-200 rounded-lg text-[14px] font-medium focus:border-[#E46254] focus:ring-1 focus:ring-[#E46254]/20 outline-none transition-all" />
            </div>
         </div>
      </div>

      <div className="flex justify-end gap-3 pb-6">
        <button type="button" onClick={() => { setIsAddingMode(false); setEditingMaterialId(null); }} className="px-5 py-2 text-[13px] font-semibold text-gray-600 hover:bg-gray-100 rounded-lg transition-colors">Cancel</button>
        <button disabled={isSubmitting || !newMaterial.name.trim()} type="submit" className="bg-[#E46254] text-white px-6 py-2 rounded-lg font-semibold text-[13px] shadow-sm shadow-[#E46254]/20 hover:bg-[#D35546] disabled:opacity-50 flex items-center gap-2 transition-all">
          {isSubmitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-4 h-4" />}
          {isSubmitting ? 'Saving...' : editingMaterialId ? 'Save Material Updates' : 'Save Cost-Ready Material'}
        </button>
      </div>
    </div>
  </form>
          </div>

        ) : selectedMasterProfile ? (
          
          /* --- DETAILED PAGE VIEW (100% REAL RESTAURANT METRICS) --- */
          (() => {
            const conversion = selectedMasterProfile.vendorToStorage > 0 ? selectedMasterProfile.vendorToStorage : 1;
            const rawCostPerStorageUnit = selectedMasterProfile.costPerVendorUnit / conversion;
            const yieldPct = selectedMasterProfile.yieldPercentage > 0 ? selectedMasterProfile.yieldPercentage : 100;
            const prepLossPct = Math.max(0, 100 - yieldPct);
            const trueUsableCost = yieldPct > 0 ? rawCostPerStorageUnit / (yieldPct / 100) : rawCostPerStorageUnit;
            const capitalLocked = selectedMasterProfile.stock * rawCostPerStorageUnit;
            const isLowStock = selectedMasterProfile.threshold != null && selectedMasterProfile.stock <= selectedMasterProfile.threshold;

            const filteredLedger = filterLedgerByDateRange(selectedMasterProfile.ledger || []);

            const totalConsumed = filteredLedger
              .filter(log => log.type === 'POS_DEDUCTION' || (log.type as string) === 'CONSUMPTION' || (log.amount < 0 && log.type !== 'WASTE'))
              .reduce((sum, log) => sum + Math.abs(log.amount), 0);

            const totalDelivered = filteredLedger
              .filter(log => log.type === 'DELIVERY' || (log.amount > 0 && log.type !== 'MANUAL_COUNT'))
              .reduce((sum, log) => sum + log.amount, 0);

            const totalOrdersCount = selectedMasterProfile.usedInRecipes.reduce((sum, r) => sum + r.timesOrdered, 0);

            return (
              <div className="mt-6 animate-in fade-in slide-in-from-bottom-2 duration-500 w-full pb-10">
                <div className="border border-gray-200 bg-white overflow-hidden rounded-xl shadow-sm">
                   
                   {/* 1. MASTER KPI RIBBON */}
                   <div className="grid grid-cols-2 lg:grid-cols-4 border-b border-gray-200 divide-y lg:divide-y-0 lg:divide-x divide-gray-200 bg-white">
                     <div className="p-4 flex flex-col justify-center">
                        <div className="flex items-center justify-between">
                          <span className="text-[12px] font-medium text-gray-500 mb-1">Live Stock Level</span>
                          <button 
                            onClick={() => {
                              setAdjustingItem(selectedMasterProfile);
                              setAdjustType('DELIVERY');
                              setAdjustAmount('');
                              setAdjustNote('');
                            }}
                            className="text-[11px] font-semibold text-[#E46254] hover:text-[#D35546] hover:underline flex items-center gap-1 cursor-pointer"
                          >
                            <Sliders size={11} /> Quick Adjust
                          </button>
                        </div>
                        <div className="flex items-baseline gap-2">
                          <span className={`text-[15px] font-bold tabular-nums ${isLowStock ? 'text-[#E46254]' : 'text-gray-900 '}`}>
                            {formatStockQty(selectedMasterProfile.stock, selectedMasterProfile.storageUnit)}
                          </span>
                        </div>
                        <div className="mt-1">
                          {isLowStock ? (
                            <span className="text-[11px] font-semibold text-[#E46254] flex items-center gap-1">
                              <AlertCircle size={12} /> Low Stock (Limit: {formatStockQty(selectedMasterProfile.threshold!, selectedMasterProfile.storageUnit)})
                            </span>
                          ) : (
                            <span className="text-[11px] font-medium text-emerald-600 flex items-center gap-1">
                              <CheckCircle2 size={12} /> Optimal Level
                            </span>
                          )}
                        </div>
                     </div>

                     <div className="p-4 flex flex-col justify-center bg-gray-50/30">
                        <span className="text-[12px] font-medium text-gray-500 mb-1">Plate Cost (Effective)</span>
                        <div className="flex items-baseline gap-1">
                          <span className="text-[15px] font-bold text-gray-900 tabular-nums">
                            {formatCleanInr(trueUsableCost, true)}
                          </span>
                          <span className="text-[11px] font-medium text-gray-500">/ {selectedMasterProfile.storageUnit}</span>
                        </div>
                        <span className="text-[11px] font-medium text-gray-400 mt-1">
                          Buy: {formatCleanInr(rawCostPerStorageUnit, true)} · {formatCleanNumber(yieldPct, 1)}% usable yield ({formatCleanNumber(prepLossPct, 1)}% trim)
                        </span>
                     </div>

                     <div className="p-4 flex flex-col justify-center">
                        <span className="text-[12px] font-medium text-gray-500 mb-1">Total Consumed</span>
                        <div className="flex items-baseline gap-1">
                          <span className="text-[15px] font-bold text-gray-900 tabular-nums">
                            {formatStockQty(totalConsumed, selectedMasterProfile.storageUnit)}
                          </span>
                        </div>
                        <span className="text-[11px] font-medium text-gray-400 mt-1">
                          Ordered {totalOrdersCount} times across menu
                        </span>
                     </div>

                     <div className="p-4 flex flex-col justify-center bg-gray-50/30">
                        <span className="text-[12px] font-medium text-gray-500 mb-1">Capital Locked</span>
                        <div className="flex items-baseline gap-1">
                          <span className="text-[15px] font-bold text-gray-900 tabular-nums">
                            {formatCurrency(capitalLocked)}
                          </span>
                        </div>
                        <span className="text-[11px] font-medium text-gray-400 mt-1">
                          On-hand stock valuation
                        </span>
                     </div>
                   </div>

                   {/* 2. SPECIFICATIONS & COSTING PROFILE (REPLACED DUMMY AUDIT SNAPSHOT) */}
                   <div className="border-b border-gray-200 p-5 bg-white">
                     <div className="flex items-center gap-2 mb-4">
                       <Layers size={15} className="text-[#E46254]" />
                       <h3 className="text-[13px] font-semibold text-gray-900 tracking-tight">Material Specifications & Costing Profile</h3>
                     </div>

                     <div className="grid grid-cols-2 md:grid-cols-4 gap-4 bg-gray-50/60 p-4 rounded-xl border border-gray-100">
                       <div>
                         <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider mb-0.5">Category</p>
                         <p className="text-[13px] font-medium text-gray-900">{selectedMasterProfile.category}</p>
                       </div>

                       <div>
                         <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider mb-0.5">Purchase Unit & Price</p>
                         <p className="text-[13px] font-medium text-gray-900">{formatCleanInr(selectedMasterProfile.costPerVendorUnit, true)} / {selectedMasterProfile.vendorUnit}</p>
                       </div>

                       <div>
                         <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider mb-0.5">Unit Conversion</p>
                         <p className="text-[13px] font-medium text-gray-900">1 {selectedMasterProfile.vendorUnit} = {formatCleanNumber(conversion, 2)} {selectedMasterProfile.storageUnit}</p>
                       </div>

                       <div>
                         <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider mb-0.5">Raw Unit Cost</p>
                         <p className="text-[13px] font-medium text-gray-900">{formatCleanInr(rawCostPerStorageUnit, true)} / {selectedMasterProfile.storageUnit}</p>
                       </div>

                       <div>
                         <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider mb-0.5">Usable Yield / Prep Loss</p>
                         <p className="text-[13px] font-medium text-gray-900">{formatCleanNumber(yieldPct, 1)}% Yield ({formatCleanNumber(prepLossPct, 1)}% Prep Loss)</p>
                       </div>

                       <div>
                         <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider mb-0.5">Low Stock Threshold</p>
                         <p className="text-[13px] font-medium text-gray-900">{selectedMasterProfile.threshold != null ? formatStockQty(selectedMasterProfile.threshold, selectedMasterProfile.storageUnit) : 'Not configured'}</p>
                       </div>

                       <div>
                         <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider mb-0.5">Material Classification</p>
                         <p className="text-[13px] font-medium text-gray-900">{selectedMasterProfile.isSemiFinished ? 'Semi-Finished / Prepared' : 'Raw Ingredient'}</p>
                       </div>

                       <div>
                         <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider mb-0.5">Shelf Life / Expiry</p>
                         <p className="text-[13px] font-medium text-gray-900">{selectedMasterProfile.expiryDate || 'Standard / Non-perishable'}</p>
                       </div>
                     </div>
                   </div>

                   {/* 3. MENU PROFITABILITY STUDY (FULL WIDTH, CLEAN MATH) */}
                   <div className="border-b border-gray-200 flex flex-col bg-white">
                      <div className="px-5 py-3 border-b border-gray-100 flex items-center justify-between bg-gray-50/50">
                         <div className="flex items-center gap-2">
                           <ChefHat size={15} className="text-[#E46254]"/>
                           <h3 className="text-[13px] font-semibold text-gray-900">Menu Profitability & Recipe Usage</h3>
                         </div>
                         <span className="text-[12px] font-medium text-gray-500">{selectedMasterProfile.usedInRecipes.length} dishes linked</span>
                      </div>
                      
                      <div className="overflow-x-auto">
                         <div className="grid grid-cols-7 bg-white border-b border-gray-100 px-5 py-2 text-[12px] font-semibold text-gray-500 min-w-[720px]">
                           <div className="col-span-2">Dish / Recipe Name</div>
                           <div className="text-right">Times Ordered</div>
                           <div className="text-right">Portion per Order</div>
                           <div className="text-right">Total Consumed</div>
                           <div className="text-right">Ingredient Cost</div>
                           <div className="text-right">Cost Share of Price</div>
                         </div>
                         
                         <div className="divide-y divide-gray-100 min-w-[720px]">
                            {selectedMasterProfile.usedInRecipes.map((r, i) => {
                               let costPerRecipeUnit = trueUsableCost;
                               if (selectedMasterProfile.storageUnit === 'kg' && selectedMasterProfile.recipeUnit === 'g') costPerRecipeUnit /= 1000;
                               if (selectedMasterProfile.storageUnit === 'L' && selectedMasterProfile.recipeUnit === 'ml') costPerRecipeUnit /= 1000;
                               const portionCost = r.amountPerOrder * costPerRecipeUnit;
                               const costSharePct = r.dishPrice > 0 ? ((portionCost / r.dishPrice) * 100).toFixed(1) : null;
                               return (
                                 <div key={i} className="grid grid-cols-7 px-5 py-3 items-center hover:bg-gray-50/50 transition-colors">
                                    <div className="col-span-2 text-[13px] font-medium text-gray-900 truncate pr-2">
                                      {r.name} 
                                    </div>
                                    <div className="text-right text-[13px] font-medium text-gray-600 tabular-nums">
                                      {r.timesOrdered}
                                    </div>
                                    <div className="text-right text-[13px] font-medium text-gray-600 tabular-nums">
                                      {formatRecipeQty(r.amountPerOrder, selectedMasterProfile.recipeUnit)}
                                    </div>
                                    <div className="text-right text-[13px] font-medium text-gray-900 tabular-nums">
                                      {formatRecipeQty(r.amountPerOrder * r.timesOrdered, selectedMasterProfile.recipeUnit)}
                                    </div>
                                    <div className="text-right text-[13px] font-semibold text-gray-900 tabular-nums">
                                      {formatCleanInr(portionCost, true)}
                                    </div>
                                    <div className="text-right flex justify-end">
                                      {costSharePct ? (
                                        <span className="text-[12px] font-medium text-[#E46254] bg-[#E46254]/5 px-2 py-0.5 rounded">
                                          {costSharePct}% of ₹{r.dishPrice}
                                        </span>
                                      ) : (
                                        <span className="text-[12px] font-medium text-gray-500">
                                          {formatCleanInr(portionCost, true)}/order
                                        </span>
                                      )}
                                    </div>
                                 </div>
                               );
                            })}
                            {selectedMasterProfile.usedInRecipes.length === 0 && (
                              <div className="px-5 py-8 text-center text-[13px] text-gray-500 font-medium">
                                No menu items are currently linked to this ingredient. Add it to a recipe in the Menu Builder.
                              </div>
                            )}
                         </div>
                      </div>
                   </div>

                   {/* 4. STOCK LEDGER / AUDIT TRAIL */}
                   <div className="flex flex-col bg-white">
                      <div className="px-5 py-3 border-b border-gray-100 flex items-center justify-between bg-gray-50/50">
                         <div className="flex items-center gap-2">
                           <Activity size={15} className="text-[#E46254]" />
                           <h3 className="text-[13px] font-semibold text-gray-900">Live Inventory Audit Trail</h3>
                         </div>
                         <div className="flex items-center gap-3 text-[11px] font-semibold">
                           <span className="text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-100">
                             Inbound: +{formatStockQty(totalDelivered, selectedMasterProfile.storageUnit)}
                           </span>
                           <span className="text-[#E46254] bg-red-50 px-2 py-0.5 rounded border border-red-100">
                             Consumed: -{formatStockQty(totalConsumed, selectedMasterProfile.storageUnit)}
                           </span>
                         </div>
                      </div>
                      
                      <div className="flex flex-col divide-y divide-gray-100 bg-white">
                         {filteredLedger.map((log) => (
                           <div key={log.id} className="px-5 py-3 flex items-center justify-between hover:bg-gray-50/50 transition-colors cursor-default">
                             <div className="flex items-center gap-3">
                               <div className="w-7 h-7 rounded-lg bg-gray-50 border border-gray-200/60 flex items-center justify-center shrink-0">
                                  {log.type === 'DELIVERY' ? <ArrowDownRight size={14} className="text-emerald-600" /> : 
                                   log.type === 'WASTE' ? <ArrowUpRight size={14} className="text-[#E46254]" /> :
                                   log.type === 'MANUAL_COUNT' ? <RefreshCw size={12} className="text-blue-500" /> :
                                   <Activity size={12} className="text-[#E46254]" />}
                               </div>
                               <div className="flex items-center gap-3">
                                 <p className="text-[13px] font-medium text-gray-900 leading-none">{log.note || 'Inventory Event'}</p>
                                 <p className="text-[12px] font-medium text-gray-400">{log.date}</p>
                               </div>
                             </div>
                             <div className="text-right">
                               <span className={`text-[13px] font-bold tabular-nums ${log.amount > 0 ? 'text-emerald-600' : 'text-[#E46254]'}`}>
                                 {formatStockQty(log.amount, selectedMasterProfile.storageUnit, { signed: true })}
                               </span>
                             </div>
                           </div>
                         ))}
                         {filteredLedger.length === 0 && (
                            <div className="px-5 py-8 text-center text-[13px] text-gray-500 font-medium">
                              No inventory ledger events recorded for {dateRange}.
                            </div>
                         )}
                      </div>
                   </div>

                </div>
              </div>
            );
          })()

        ) : (

          /* --- LIST PAGE VIEW --- */
          <div className="flex flex-col mt-6 animate-in fade-in duration-300">

            {/* PROACTIVE LOW STOCK ALERT BANNER */}
            {lowStockCount > 0 && (
              <div className="mb-4 bg-amber-50/70 border border-amber-200/80 rounded-xl p-3.5 flex items-center justify-between shadow-xs">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-amber-100/80 text-amber-700 flex items-center justify-center shrink-0">
                    <AlertCircle size={18} />
                  </div>
                  <div>
                    <h3 className="text-[13px] font-semibold text-amber-900 leading-tight">
                      {lowStockCount} {lowStockCount === 1 ? 'material is' : 'materials are'} below reorder threshold
                    </h3>
                    <p className="text-[12px] text-amber-700/80 font-medium mt-0.5">
                      Review stock quantities and schedule deliveries to prevent recipe stock-outs.
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setFilterLowStockOnly(!filterLowStockOnly)}
                  className={`px-3 py-1.5 rounded-lg text-[12px] font-semibold transition-all border ${
                    filterLowStockOnly 
                      ? 'bg-amber-600 text-white border-amber-600 shadow-xs' 
                      : 'bg-white text-amber-800 border-amber-200 hover:bg-amber-50'
                  }`}
                >
                  {filterLowStockOnly ? 'Show All Materials' : 'Filter Low Stock Items'}
                </button>
              </div>
            )}

            <div className="border border-gray-200 rounded-lg bg-white overflow-hidden relative min-h-[300px]">
            
            {isLoadingData ? (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-white/80 z-10">
                <Loader2 size={24} className="animate-spin text-gray-400 mb-3" />
                <p className="text-[12px] font-medium text-gray-500">Syncing with database...</p>
              </div>
            ) : null}

            <div className="flex items-center px-6 py-3 bg-gray-50/50 backdrop-blur-xl border-b border-gray-200 text-[12px] font-medium text-gray-500">
              <div className="flex-1">Material</div>
              <div className="w-32 text-right">Live Stock</div>
              <div className="w-32 text-right">Threshold</div>
              <div className="w-32 text-right">Total Consumed</div>
              <div className="w-32 text-right">Value</div>
              <div className="w-8 shrink-0"></div>
            </div>

            <div className="divide-y divide-gray-100 flex flex-col bg-white border border-gray-200 rounded-2xl overflow-hidden">
              {filteredItems.length === 0 && !isLoadingData ? (
                <div className="px-6 py-12 flex flex-col items-center justify-center text-center">
                  <div className="w-12 h-12 rounded-full bg-gray-50 border border-gray-100 flex items-center justify-center mb-4">
                    <Activity size={20} className="text-gray-300" />
                  </div>
                  <h3 className="text-[13px] font-semibold text-gray-900 mb-1">
                    {filterLowStockOnly ? 'No Low Stock Items Found' : 'No Inventory Found'}
                  </h3>
                  <p className="text-[12px] text-gray-500 font-medium max-w-sm">
                    {filterLowStockOnly 
                      ? 'All inventory items are currently at or above their configured thresholds.'
                      : 'Your database is currently empty. Click "Add Material" above to start building your master inventory list.'
                    }
                  </p>
                </div>
              ) : null}

              {filteredItems.map((item) => {
                const isLow = item.threshold != null && item.stock <= item.threshold;
                const conversion = item.vendorToStorage > 0 ? item.vendorToStorage : 1;
                const unitCost = item.costPerVendorUnit / conversion;
                const totalValue = item.stock * unitCost; 
                const isExpanded = expandedId === item.id;
                const itemTotalConsumed = (item.ledger || [])
                  .filter(l => l.type === 'POS_DEDUCTION' || (l.type as string) === 'CONSUMPTION' || (l.amount < 0 && l.type !== 'WASTE'))
                  .reduce((sum, l) => sum + Math.abs(l.amount), 0);

                return (
                  <div key={item.id} className="flex flex-col">
                    
                    <div 
                      onClick={() => toggleExpand(item.id)}
                      className={`flex items-center px-3 py-1.5 transition-all cursor-pointer group ${isExpanded ? 'bg-[#E46254]/[0.02]' : 'hover:bg-[#E46254]/[0.02]'}`}
                    >
                      <div className="flex-1 flex items-center gap-3">
                        <span className="text-[13px] font-medium text-gray-900 tracking-tight">{item.name}</span>
                        <span className="px-2 py-0.5 rounded bg-gray-100 border border-gray-200 text-[11px] font-medium text-gray-600">
                          {item.category}
                        </span>
                      </div>
                      <div className="w-32 text-right flex items-center justify-end gap-1.5">
                        <span className={`text-[13px] font-semibold tabular-nums ${isLow ? 'text-[#E46254]' : 'text-gray-900 '}`}>
                          {formatStockQty(item.stock, item.storageUnit)}
                        </span>
                      </div>
                      <div className="w-32 text-right">
                         <span className="text-[13px] font-medium text-gray-600 tabular-nums">
                           {item.threshold != null ? formatStockQty(item.threshold, item.storageUnit) : '—'}
                         </span>
                      </div>
                      <div className="w-32 text-right">
                         <span className="text-[13px] font-medium text-gray-900 tabular-nums">
                           {formatStockQty(itemTotalConsumed, item.storageUnit)}
                         </span>
                      </div>
                      <div className="w-32 text-right">
                        <span className="text-[13px] font-semibold text-gray-900 tracking-tight tabular-nums">{formatCurrency(totalValue)}</span>
                      </div>
                      <div className="w-8 shrink-0 flex justify-end text-gray-400 group-hover:text-[#E46254] transition-colors">
                        {isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="border-t border-gray-100 bg-gray-50/50 relative overflow-hidden">
                        <div className="absolute left-0 top-0 bottom-0 w-[3px] bg-[#E46254]" />
                        <div className="px-6 py-3.5 flex justify-between items-center">
                          <p className="text-[12px] text-gray-500 font-medium tracking-wide">
                            {isLow ? (
                              <span className="text-[#E46254] font-semibold flex items-center gap-1">
                                <AlertCircle size={13} /> Current stock ({formatStockQty(item.stock, item.storageUnit)}) is at or below threshold ({formatStockQty(item.threshold!, item.storageUnit)})
                              </span>
                            ) : (
                              <span>
                                Plate cost: <strong className="text-gray-800">{formatCleanInr(computeMaterialEconomics(item).usableCostPerStorage, true)}/{item.storageUnit}</strong>
                                {item.yieldPercentage < 100 ? ` · ${formatCleanNumber(item.yieldPercentage, 1)}% usable yield` : ''}
                              </span>
                            )}
                          </p>
                          <div className="flex items-center gap-2">
                            <button 
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDeleteMaterial(item.id, item.name);
                              }}
                              className="text-[12px] font-medium text-red-600 bg-red-50 hover:bg-red-100 border border-red-200 flex items-center gap-1.5 transition-colors px-3 py-1.5 rounded-md shadow-xs cursor-pointer"
                              title="Delete Material"
                            >
                              <Trash2 size={13} className="text-red-500" />
                              Delete
                            </button>
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                handleStartEditMaterial(item);
                              }}
                              className="text-[12px] font-medium text-gray-700 bg-white border border-gray-200 hover:border-gray-300 hover:bg-gray-50 flex items-center gap-1.5 transition-colors px-3 py-1.5 rounded-md shadow-xs cursor-pointer"
                            >
                              Edit Details
                            </button>
                            <button 
                              onClick={(e) => {
                                e.stopPropagation();
                                setAdjustingItem(item);
                                setAdjustType('DELIVERY');
                                setAdjustAmount('');
                                setAdjustNote('');
                              }}
                              className="text-[12px] font-medium text-gray-700 bg-white border border-gray-200 hover:border-gray-300 hover:bg-gray-50 flex items-center gap-1.5 transition-colors px-3 py-1.5 rounded-md shadow-xs cursor-pointer"
                            >
                              <Sliders size={13} className="text-gray-500" />
                              Adjust Stock
                            </button>
                            <button 
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedMasterProfile(item);
                              }}
                              className="text-[12px] font-medium text-white flex items-center gap-1.5 transition-colors px-4 py-1.5 bg-[#E46254] rounded-md hover:bg-[#D35546] shadow-xs cursor-pointer"
                            >
                              Open Master Profile
                              <ArrowRight size={14} className="group-hover:translate-x-1 transition-transform" />
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        )}
            </div>
          )}
      </div>

      {/* QUICK STOCK ADJUSTMENT MODAL */}
      {adjustingItem && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-xs flex items-center justify-center z-50 p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl border border-gray-200 shadow-2xl w-full max-w-md overflow-hidden animate-in zoom-in-95 duration-200">
            
            {/* Modal Header */}
            <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between bg-gray-50/50">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-[#E46254]/10 text-[#E46254] flex items-center justify-center font-bold">
                  <Sliders size={16} />
                </div>
                <div>
                  <h3 className="text-[14px] font-bold text-gray-900 leading-tight">Adjust Stock Level</h3>
                  <p className="text-[12px] text-gray-500 font-medium">
                    {adjustingItem.name} <span className="text-gray-400">({adjustingItem.category})</span>
                  </p>
                </div>
              </div>
              <button
                onClick={() => setAdjustingItem(null)}
                className="p-1 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded-lg transition-colors cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            {/* Modal Form */}
            <form onSubmit={handleStockAdjustment} className="p-6 flex flex-col gap-5">
              
              {/* Current Stock Banner */}
              <div className="bg-gray-50 rounded-xl p-3 border border-gray-100 flex items-center justify-between">
                <div>
                  <span className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider block">Current Live Stock</span>
                  <span className="text-[16px] font-bold text-gray-900 tabular-nums">
                    {adjustingItem.stock} {adjustingItem.storageUnit}
                  </span>
                </div>
                {adjustingItem.threshold != null && (
                  <div className="text-right">
                    <span className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider block">Reorder Limit</span>
                    <span className="text-[13px] font-medium text-gray-600 tabular-nums">
                      {adjustingItem.threshold} {adjustingItem.storageUnit}
                    </span>
                  </div>
                )}
              </div>

              {/* Adjustment Mode Selector */}
              <div>
                <label className="block text-[12px] font-semibold text-gray-700 mb-2">Operation Type</label>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setAdjustType('DELIVERY')}
                    className={`py-2 px-3 rounded-xl border text-[12px] font-semibold flex flex-col items-center gap-1 transition-all cursor-pointer ${
                      adjustType === 'DELIVERY'
                        ? 'border-emerald-500 bg-emerald-50 text-emerald-800 shadow-xs'
                        : 'border-gray-200 text-gray-600 hover:bg-gray-50'
                    }`}
                  >
                    <PackagePlus size={16} className={adjustType === 'DELIVERY' ? 'text-emerald-600' : 'text-gray-400 '} />
                    <span>Receive (+)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setAdjustType('WASTE')}
                    className={`py-2 px-3 rounded-xl border text-[12px] font-semibold flex flex-col items-center gap-1 transition-all cursor-pointer ${
                      adjustType === 'WASTE'
                        ? 'border-[#E46254] bg-red-50 text-red-800 shadow-xs'
                        : 'border-gray-200 text-gray-600 hover:bg-gray-50'
                    }`}
                  >
                    <Trash2 size={16} className={adjustType === 'WASTE' ? 'text-[#E46254]' : 'text-gray-400 '} />
                    <span>Waste (-)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setAdjustType('MANUAL_COUNT')}
                    className={`py-2 px-3 rounded-xl border text-[12px] font-semibold flex flex-col items-center gap-1 transition-all cursor-pointer ${
                      adjustType === 'MANUAL_COUNT'
                        ? 'border-blue-500 bg-blue-50 text-blue-800 shadow-xs'
                        : 'border-gray-200 text-gray-600 hover:bg-gray-50'
                    }`}
                  >
                    <RefreshCw size={16} className={adjustType === 'MANUAL_COUNT' ? 'text-blue-600' : 'text-gray-400 '} />
                    <span>Set Exact (=)</span>
                  </button>
                </div>
              </div>

              {/* Quantity Input */}
              <div>
                <label className="block text-[12px] font-semibold text-gray-700 mb-1.5">
                  {adjustType === 'DELIVERY' && `Quantity Received (Add to stock)`}
                  {adjustType === 'WASTE' && `Quantity Spoiled / Wasted (Deduct from stock)`}
                  {adjustType === 'MANUAL_COUNT' && `New Physical Verified Stock (Exact count)`}
                  <span className="text-[#E46254] ml-0.5">*</span>
                </label>
                <div className="relative">
                  <input
                    required
                    type="number"
                    step="any"
                    min="0.001"
                    autoFocus
                    placeholder="e.g. 10"
                    value={adjustAmount}
                    onChange={(e) => setAdjustAmount(e.target.value)}
                    className="w-full text-[15px] font-bold border border-gray-200 rounded-xl px-3.5 py-2.5 focus:border-[#E46254] focus:ring-2 focus:ring-[#E46254]/10 focus:outline-none transition-all tabular-nums"
                  />
                  <span className="absolute right-3.5 top-2.5 text-[13px] font-bold text-gray-400 pointer-events-none">
                    {adjustingItem.storageUnit}
                  </span>
                </div>

                {/* Calculation Preview */}
                {adjustAmount && !isNaN(parseFloat(adjustAmount)) && parseFloat(adjustAmount) > 0 && (
                  <p className="text-[12px] font-medium text-gray-500 mt-1.5">
                    Resulting stock will be:{' '}
                    <span className="font-bold text-gray-900">
                      {adjustType === 'DELIVERY' && formatStockQty(adjustingItem.stock + parseFloat(adjustAmount), adjustingItem.storageUnit)}
                      {adjustType === 'WASTE' && formatStockQty(adjustingItem.stock - parseFloat(adjustAmount), adjustingItem.storageUnit)}
                      {adjustType === 'MANUAL_COUNT' && formatStockQty(parseFloat(adjustAmount), adjustingItem.storageUnit)}
                    </span>
                  </p>
                )}
              </div>

              {/* Note / Reason */}
              <div>
                <label className="block text-[12px] font-semibold text-gray-700 mb-1.5">Reason / Audit Note (Optional)</label>
                <input
                  type="text"
                  placeholder={
                    adjustType === 'DELIVERY' ? 'e.g. Morning delivery from Metro vendor' :
                    adjustType === 'WASTE' ? 'e.g. Prep spoilage / dropped on floor' :
                    'e.g. End of day physical stock count'
                  }
                  value={adjustNote}
                  onChange={(e) => setAdjustNote(e.target.value)}
                  className="w-full text-[13px] font-medium border border-gray-200 rounded-xl px-3 py-2 focus:border-[#E46254] focus:ring-2 focus:ring-[#E46254]/10 focus:outline-none transition-all"
                />
              </div>

              {/* Action Buttons */}
              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-gray-100">
                <button
                  type="button"
                  onClick={() => setAdjustingItem(null)}
                  className="px-4 py-2 text-[13px] font-semibold text-gray-600 hover:bg-gray-100 rounded-xl transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  disabled={isAdjusting || !adjustAmount || parseFloat(adjustAmount) <= 0}
                  type="submit"
                  className="px-5 py-2 bg-[#E46254] hover:bg-[#D35546] disabled:opacity-50 text-white text-[13px] font-semibold rounded-xl transition-all shadow-sm flex items-center gap-2 cursor-pointer"
                >
                  {isAdjusting ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}
                  {isAdjusting ? 'Updating Stock...' : 'Confirm Stock Adjustment'}
                </button>
              </div>

            </form>
          </div>
        </div>
      )}

      {/* FLOOR GRN RECEIVE MODAL (PENDING POs FROM WEBSITE HQ) */}
      {isGrnModalOpen && (
        <div className="fixed inset-0 z-50 bg-gray-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-gray-200 shadow-2xl w-full max-w-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between">
              <div>
                <h3 className="text-[15px] font-bold text-gray-900">Receive Purchase Orders (GRN)</h3>
                <p className="text-[12px] text-gray-500">Confirm vendor deliveries to credit live kitchen stock.</p>
              </div>
              <button onClick={() => setIsGrnModalOpen(false)} className="p-1.5 text-gray-400 hover:text-gray-700 rounded-lg cursor-pointer">
                <X size={16} />
              </button>
            </div>
            <div className="p-5 max-h-[65vh] overflow-y-auto space-y-3">
              {pendingPos.length === 0 ? (
                <p className="text-center text-xs text-gray-500 py-8">
                  No pending purchase orders. Create POs from Owner Admin Website -&gt; Supply Chain.
                </p>
              ) : (
                pendingPos.map((po) => (
                  <div key={po.id} className="p-4 rounded-xl border border-gray-200 bg-gray-50/60 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <div>
                        <span className="font-mono text-xs font-bold text-gray-900">{po.po_number}</span>
                        <p className="text-xs text-gray-600">Supplier: <strong>{po.vendor_name}</strong></p>
                      </div>
                      <span className="text-xs font-bold text-gray-900">{formatCleanInr(po.estimated_total)}</span>
                    </div>
                    <div className="text-[11.5px] text-gray-600 space-y-0.5">
                      {(po.items_json || []).map((line) => (
                        <div key={line.materialId} className="flex justify-between">
                          <span>{line.materialName}</span>
                          <span className="font-mono">{line.orderedQty} {line.vendorUnit} (+{line.orderedQty * (line.vendorToStorage || 1)} {line.storageUnit})</span>
                        </div>
                      ))}
                    </div>
                    <button
                      type="button"
                      disabled={processingFloorOp}
                      onClick={async () => {
                        if (!restaurantId) return;
                        setProcessingFloorOp(true);
                        const grnNo = `GRN-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}-${Math.floor(10 + Math.random() * 89)}`;
                        for (const line of po.items_json || []) {
                          const mat = items.find((i) => i.id === line.materialId || i.name.toLowerCase() === line.materialName.toLowerCase());
                          if (mat) {
                            const addStorage = Number(line.orderedQty || 0) * (Number(line.vendorToStorage || mat.vendorToStorage || 1) || 1);
                            const nextStock = Math.max(0, Number(mat.stock || 0) + addStorage);
                            await supabase
                              .from('inventory_items')
                              .update({
                                stock: nextStock,
                                cost_per_vendor_unit: line.unitCost > 0 ? line.unitCost : mat.costPerVendorUnit,
                              })
                              .eq('id', mat.id);
                            await supabase.from('inventory_ledgers').insert({
                              inventory_item_id: mat.id,
                              type: 'DELIVERY',
                              amount: addStorage,
                              note: `GRN ${grnNo} (${po.po_number} · ${po.vendor_name})`,
                            });
                          }
                        }
                        await markPurchaseOrderReceived(supabase, restaurantId, po.id, {
                          items_json: po.items_json.map((l) => ({ ...l, receivedQty: l.orderedQty })),
                          received_total: po.estimated_total,
                          grn_number: grnNo,
                          received_by: 'Counter / Store Staff',
                        });
                        setPendingPos((prev) => prev.filter((x) => x.id !== po.id));
                        setProcessingFloorOp(false);
                        showDashboardAlert(`Received ${po.po_number} under ${grnNo}`, 'success');
                        fetchInventory();
                      }}
                      className="w-full py-2 rounded-lg bg-[#E46254] hover:bg-[#D35546] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                    >
                      {processingFloorOp ? 'Receiving...' : 'Confirm Full GRN & Credit Stock'}
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* INCOMING INTER-BRANCH TRANSFERS MODAL */}
      {isTransferReceiveModalOpen && (
        <div className="fixed inset-0 z-50 bg-gray-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-gray-200 shadow-2xl w-full max-w-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between">
              <div>
                <h3 className="text-[15px] font-bold text-gray-900">Incoming Branch Transfers</h3>
                <p className="text-[12px] text-gray-500">Accept dispatches from Central Kitchen / HQ outlets.</p>
              </div>
              <button onClick={() => setIsTransferReceiveModalOpen(false)} className="p-1.5 text-gray-400 hover:text-gray-700 rounded-lg cursor-pointer">
                <X size={16} />
              </button>
            </div>
            <div className="p-5 max-h-[65vh] overflow-y-auto space-y-3">
              {incomingTransfers.length === 0 ? (
                <p className="text-center text-xs text-gray-500 py-8">No incoming stock transfers awaiting receipt.</p>
              ) : (
                incomingTransfers.map((tr) => (
                  <div key={tr.id} className="p-4 rounded-xl border border-gray-200 bg-gray-50/60 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <div>
                        <span className="font-mono text-xs font-bold text-gray-900">{tr.transfer_number}</span>
                        <p className="text-xs text-gray-600">From: <strong>{tr.from_restaurant_name || 'Central Kitchen'}</strong></p>
                      </div>
                      <span className="text-xs font-bold text-gray-900">{formatCleanInr(tr.total_value)}</span>
                    </div>
                    <div className="text-[11.5px] text-gray-600 space-y-0.5">
                      {(tr.items_json || []).map((line) => (
                        <div key={line.materialId} className="flex justify-between">
                          <span>{line.materialName}</span>
                          <span className="font-mono">+{line.qty} {line.storageUnit}</span>
                        </div>
                      ))}
                    </div>
                    <button
                      type="button"
                      disabled={processingFloorOp}
                      onClick={async () => {
                        if (!restaurantId) return;
                        setProcessingFloorOp(true);
                        for (const line of tr.items_json || []) {
                          const existing = items.find((i) => i.name.trim().toLowerCase() === line.materialName.trim().toLowerCase());
                          if (existing) {
                            await supabase
                              .from('inventory_items')
                              .update({ stock: existing.stock + Number(line.qty || 0) })
                              .eq('id', existing.id);
                          } else {
                            await supabase.from('inventory_items').insert({
                              restaurant_id: restaurantId,
                              name: line.materialName,
                              category: 'Dry Goods',
                              stock: Number(line.qty || 0),
                              storage_unit: line.storageUnit || 'kg',
                              vendor_unit: line.storageUnit || 'kg',
                              vendor_to_storage: 1,
                              cost_per_vendor_unit: line.unitCost || 0,
                            });
                          }
                        }
                        await markStockTransferReceived(supabase, tr.id, 'Branch Kitchen Staff');
                        setIncomingTransfers((prev) => prev.filter((x) => x.id !== tr.id));
                        setProcessingFloorOp(false);
                        showDashboardAlert(`Received transfer ${tr.transfer_number} into stock`, 'success');
                        fetchInventory();
                      }}
                      className="w-full py-2 rounded-lg bg-zinc-900 hover:bg-black disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                    >
                      {processingFloorOp ? 'Crediting...' : 'Accept & Credit Branch Stock'}
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* SUB-RECIPE BATCH PRODUCTION MODAL */}
      {isBatchCookModalOpen && (
        <div className="fixed inset-0 z-50 bg-gray-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-gray-200 shadow-2xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between">
              <div>
                <h3 className="text-[15px] font-bold text-gray-900">Cook Sub-Recipe Batch</h3>
                <p className="text-[12px] text-gray-500">Deduct raw ingredients and credit prepared batch stock.</p>
              </div>
              <button onClick={() => setIsBatchCookModalOpen(false)} className="p-1.5 text-gray-400 hover:text-gray-700 rounded-lg cursor-pointer">
                <X size={16} />
              </button>
            </div>
            <div className="p-5 space-y-3.5 max-h-[65vh] overflow-y-auto">
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">Prepared Batch Output Item</label>
                <select
                  value={batchOutputId}
                  onChange={(e) => setBatchOutputId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 text-xs font-semibold outline-none"
                >
                  {items.map((it) => (
                    <option key={it.id} value={it.id}>
                      {it.name} ({it.storageUnit}){it.isSemiFinished ? ' · Sub-Recipe' : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">Yield Produced</label>
                <input
                  type="number"
                  min={0.1}
                  step="0.1"
                  value={batchProducedQty}
                  onChange={(e) => setBatchProducedQty(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 text-xs font-mono font-bold outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">Raw Ingredients Consumed</label>
                <div className="max-h-36 overflow-y-auto border border-gray-200 rounded-xl divide-y divide-gray-100">
                  {items.filter((i) => i.id !== batchOutputId).map((raw) => {
                    const entry = batchInputs.find((x) => x.materialId === raw.id);
                    return (
                      <div key={raw.id} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                        <span className="truncate">{raw.name}</span>
                        <input
                          type="number"
                          min={0}
                          step="0.1"
                          placeholder="0"
                          value={entry ? entry.qty : ''}
                          onChange={(e) => {
                            const qty = Math.max(0, Number(e.target.value) || 0);
                            setBatchInputs((prev) => {
                              const rest = prev.filter((p) => p.materialId !== raw.id);
                              return qty > 0
                                ? [...rest, { materialId: raw.id, materialName: raw.name, qty, storageUnit: raw.storageUnit }]
                                : rest;
                            });
                          }}
                          className="w-20 px-2 py-1 rounded-lg border border-gray-200 text-right font-mono"
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
            <div className="px-5 py-3.5 border-t border-gray-100 flex justify-end gap-2">
              <button onClick={() => setIsBatchCookModalOpen(false)} className="px-4 py-2 rounded-xl text-xs font-semibold text-gray-600 hover:bg-gray-100 cursor-pointer">
                Cancel
              </button>
              <button
                type="button"
                disabled={processingFloorOp || !batchOutputId || Number(batchProducedQty) <= 0}
                onClick={async () => {
                  const outItem = items.find((i) => i.id === batchOutputId);
                  if (!restaurantId || !outItem) return;
                  const produced = Math.max(0.01, Number(batchProducedQty) || 0);
                  setProcessingFloorOp(true);
                  let batchCost = 0;
                  for (const inp of batchInputs) {
                    const rawItem = items.find((i) => i.id === inp.materialId);
                    if (rawItem) {
                      const nextRaw = Math.max(0, rawItem.stock - inp.qty);
                      const unitC = (rawItem.costPerVendorUnit || 0) / (rawItem.vendorToStorage || 1);
                      batchCost += unitC * inp.qty;
                      await supabase.from('inventory_items').update({ stock: nextRaw }).eq('id', rawItem.id);
                    }
                  }
                  await supabase
                    .from('inventory_items')
                    .update({ stock: outItem.stock + produced, is_semi_finished: true })
                    .eq('id', outItem.id);
                  await saveBatchProductionLog(supabase, {
                    restaurant_id: restaurantId,
                    output_material_id: outItem.id,
                    output_material_name: outItem.name,
                    produced_qty: produced,
                    storage_unit: outItem.storageUnit,
                    ingredients_used_json: batchInputs,
                    batch_cost: Math.round(batchCost * 100) / 100,
                    cooked_by: 'Kitchen Staff',
                  });
                  setProcessingFloorOp(false);
                  setIsBatchCookModalOpen(false);
                  showDashboardAlert(`Logged +${produced} ${outItem.storageUnit} ${outItem.name} batch`, 'success');
                  fetchInventory();
                }}
                className="px-4 py-2 rounded-xl bg-[#E46254] hover:bg-[#D35546] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
              >
                {processingFloorOp ? 'Recording...' : 'Record Batch Production'}
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
