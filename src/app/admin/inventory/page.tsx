"use client";

import React, { useEffect, useMemo, useState } from "react";
import { createClient } from "@/utils/supabase/client";
import { formatInr, loadOwnerRestaurants, resolveOwnerSessionAndRestaurant } from "@/utils/adminConfig";
import {
  createPurchaseOrder,
  createStockTransfer,
  createVendor,
  loadPurchaseOrders,
  loadStockTransfersForOutlets,
  loadVendors,
  PoLineItem,
  PurchaseOrderRecord,
  StockTransferRecord,
  TransferLineItem,
  VendorRecord,
} from "@/utils/supplyChain";
import {
  ArrowLeftRight,
  Boxes,
  Check,
  Loader2,
  Plus,
  ShoppingCart,
  Truck,
  Users,
  X,
} from "lucide-react";

type SupplyTab = "STOCK" | "PO" | "VENDORS" | "TRANSFERS";

export default function AdminSupplyChainPage() {
  const supabase = createClient();
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<SupplyTab>("STOCK");

  const [restaurantId, setRestaurantId] = useState("");
  const [restaurantName, setRestaurantName] = useState("");
  const [outlets, setOutlets] = useState<any[]>([]);
  const [materials, setMaterials] = useState<any[]>([]);
  const [vendors, setVendors] = useState<VendorRecord[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrderRecord[]>([]);
  const [transfers, setTransfers] = useState<StockTransferRecord[]>([]);

  // Vendor modal
  const [vendorModalOpen, setVendorModalOpen] = useState(false);
  const [vendorForm, setVendorForm] = useState({
    name: "",
    contact_person: "",
    phone: "",
    gstin: "",
    payment_terms: "Net 7 Days",
  });
  const [savingVendor, setSavingVendor] = useState(false);

  // PO modal
  const [poModalOpen, setPoModalOpen] = useState(false);
  const [poVendorId, setPoVendorId] = useState("");
  const [poVendorName, setPoVendorName] = useState("");
  const [poLines, setPoLines] = useState<PoLineItem[]>([]);
  const [poNotes, setPoNotes] = useState("");
  const [savingPo, setSavingPo] = useState(false);

  // Inter-Branch Transfer modal
  const [transferModalOpen, setTransferModalOpen] = useState(false);
  const [destOutletId, setDestOutletId] = useState("");
  const [transferLines, setTransferLines] = useState<TransferLineItem[]>([]);
  const [transferNotes, setTransferNotes] = useState("");
  const [savingTransfer, setSavingTransfer] = useState(false);

  const loadSupplyData = async () => {
    setLoading(true);
    const { user, restaurantId: restId, restaurant } = await resolveOwnerSessionAndRestaurant(supabase);
    const { outlets: ownerOutlets } = await loadOwnerRestaurants(supabase, user);
    setOutlets(ownerOutlets || []);

    if (restId) {
      setRestaurantId(restId);
      setRestaurantName(restaurant?.name || "Main Outlet");
      const [invRes, venList, poList, trList] = await Promise.all([
        supabase.from("inventory_items").select("*").eq("restaurant_id", restId).order("name"),
        loadVendors(supabase, restId),
        loadPurchaseOrders(supabase, restId),
        loadStockTransfersForOutlets(
          supabase,
          (ownerOutlets || []).map((o: any) => o.id).concat(restId)
        ),
      ]);
      setMaterials(Array.isArray(invRes.data) ? invRes.data : []);
      setVendors(venList);
      setPurchaseOrders(poList);
      setTransfers(trList);
    }
    setLoading(false);
  };

  useEffect(() => {
    loadSupplyData();
  }, []);

  const stockMetrics = useMemo(() => {
    let totalValue = 0;
    let lowCount = 0;
    const lowItems: any[] = [];
    for (const m of materials) {
      const stock = Number(m.stock || 0);
      const conv = Number(m.vendor_to_storage || 1) || 1;
      const costPerStorage = Number(m.cost_per_vendor_unit || 0) / conv;
      totalValue += Math.max(0, stock) * costPerStorage;
      if (m.threshold != null && stock <= Number(m.threshold)) {
        lowCount++;
        lowItems.push(m);
      }
    }
    return { totalValue, lowCount, lowItems };
  }, [materials]);

  const handleOpenPoModal = (prefillLowStock: boolean) => {
    const firstVendor = vendors[0];
    setPoVendorId(firstVendor?.id || "");
    setPoVendorName(firstVendor?.name || "");
    const source = prefillLowStock ? stockMetrics.lowItems : materials.slice(0, 8);
    const lines: PoLineItem[] = source.map((m) => {
      const conv = Number(m.vendor_to_storage || 1) || 1;
      const shortfall = Math.max(conv, (Number(m.threshold || 5) * 2) - Number(m.stock || 0));
      return {
        materialId: m.id,
        materialName: m.name,
        vendorUnit: m.vendor_unit || m.storage_unit || "unit",
        storageUnit: m.storage_unit || "unit",
        vendorToStorage: conv,
        orderedQty: Math.max(1, Math.ceil(shortfall / conv)),
        unitCost: Number(m.cost_per_vendor_unit || 0),
      };
    });
    setPoLines(lines);
    setPoNotes("");
    setPoModalOpen(true);
  };

  const otherOutlets = useMemo(
    () => outlets.filter((o: any) => o.id !== restaurantId),
    [outlets, restaurantId]
  );

  if (loading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center text-zinc-400">
        <Loader2 className="animate-spin" size={26} />
      </div>
    );
  }

  return (
    <div className="px-4 sm:px-7 py-6 max-w-6xl mx-auto space-y-5">
      {/* Top KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white border border-zinc-200/80 rounded-2xl p-4">
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-zinc-400">
            Live Stock Valuation
          </span>
          <p className="text-xl font-extrabold text-zinc-950 mt-1 tabular-nums">
            {formatInr(stockMetrics.totalValue)}
          </p>
          <span className="text-xs text-zinc-500">{materials.length} tracked materials</span>
        </div>

        <div className="bg-white border border-zinc-200/80 rounded-2xl p-4">
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-zinc-400">
            Low Stock Alerts
          </span>
          <p className={`text-xl font-extrabold mt-1 tabular-nums ${stockMetrics.lowCount > 0 ? "text-[#E46254]" : "text-zinc-950"}`}>
            {stockMetrics.lowCount}
          </p>
          <span className="text-xs text-zinc-500">Below reorder threshold</span>
        </div>

        <div className="bg-white border border-zinc-200/80 rounded-2xl p-4">
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-zinc-400">
            Open Purchase Orders
          </span>
          <p className="text-xl font-extrabold text-zinc-950 mt-1 tabular-nums">
            {purchaseOrders.filter((p) => p.status === "ORDERED").length}
          </p>
          <span className="text-xs text-zinc-500">Awaiting floor GRN</span>
        </div>

        <div className="bg-white border border-zinc-200/80 rounded-2xl p-4">
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-zinc-400">
            In-Transit Branch Transfers
          </span>
          <p className="text-xl font-extrabold text-zinc-950 mt-1 tabular-nums">
            {transfers.filter((t) => t.status === "DISPATCHED").length}
          </p>
          <span className="text-xs text-zinc-500">{outlets.length} connected branch(es)</span>
        </div>
      </div>

      {/* Sub-navigation + Quick Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex p-1 bg-white border border-zinc-200 rounded-xl">
          {(
            [
              { id: "STOCK", label: "Stock & Reorder", icon: Boxes },
              { id: "PO", label: `Purchase Orders (${purchaseOrders.length})`, icon: ShoppingCart },
              { id: "VENDORS", label: `Vendors (${vendors.length})`, icon: Users },
              { id: "TRANSFERS", label: `Branch Transfers (${transfers.length})`, icon: ArrowLeftRight },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
                activeTab === t.id ? "bg-zinc-900 text-white" : "text-zinc-600 hover:text-zinc-900"
              }`}
            >
              <t.icon size={13} />
              <span>{t.label}</span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {stockMetrics.lowCount > 0 && (
            <button
              type="button"
              onClick={() => handleOpenPoModal(true)}
              className="px-3.5 py-2 rounded-xl border border-[#E46254]/30 bg-[#E46254]/8 hover:bg-[#E46254]/15 text-[#E46254] text-xs font-semibold cursor-pointer"
            >
              Auto-PO Low Stock ({stockMetrics.lowCount})
            </button>
          )}
          <button
            type="button"
            onClick={() => handleOpenPoModal(false)}
            className="px-4 py-2 rounded-xl bg-[#E46254] hover:bg-[#d55446] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus size={14} />
            <span>New Purchase Order</span>
          </button>
        </div>
      </div>

      {/* TAB 1: STOCK */}
      {activeTab === "STOCK" && (
        <div className="bg-white border border-zinc-200/80 rounded-2xl overflow-hidden">
          {materials.length === 0 ? (
            <div className="p-10 text-center text-sm text-zinc-500">
              No raw materials yet for {restaurantName}. Add materials inside POS App -&gt; Inventory OS.
            </div>
          ) : (
            <div className="divide-y divide-zinc-100">
              {materials.map((m) => {
                const stock = Number(m.stock || 0);
                const threshold = m.threshold != null ? Number(m.threshold) : null;
                const isLow = threshold !== null && stock <= threshold;
                const conv = Number(m.vendor_to_storage || 1) || 1;
                const unitCost = Number(m.cost_per_vendor_unit || 0) / conv;
                return (
                  <div key={m.id} className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-zinc-50/60">
                    <div>
                      <p className="text-[13.5px] font-semibold text-zinc-900">{m.name}</p>
                      <p className="text-[11.5px] text-zinc-500">
                        {m.category || "General"} · Rate {formatInr(m.cost_per_vendor_unit || 0)}/{m.vendor_unit || m.storage_unit || "unit"}
                      </p>
                    </div>
                    <div className="flex items-center gap-4 text-right">
                      <div>
                        <span className={`text-sm font-bold tabular-nums ${isLow ? "text-[#E46254]" : "text-zinc-900"}`}>
                          {stock} {m.storage_unit}
                        </span>
                        <span className="block text-[10.5px] text-zinc-400">
                          {threshold !== null ? `Min ${threshold} ${m.storage_unit}` : "No alert"}
                        </span>
                      </div>
                      <span className="text-xs font-semibold text-zinc-700 w-20 tabular-nums">
                        {formatInr(Math.max(0, stock) * unitCost)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: PURCHASE ORDERS */}
      {activeTab === "PO" && (
        <div className="bg-white border border-zinc-200/80 rounded-2xl overflow-hidden">
          {purchaseOrders.length === 0 ? (
            <div className="p-10 text-center text-sm text-zinc-500">
              No purchase orders raised yet. Click <strong>New Purchase Order</strong> to send an order to your supplier.
            </div>
          ) : (
            <div className="divide-y divide-zinc-100">
              {purchaseOrders.map((po) => (
                <div key={po.id} className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-bold text-zinc-900">{po.po_number}</span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold border ${
                          po.status === "RECEIVED"
                            ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                            : "bg-amber-50 text-amber-800 border-amber-200"
                        }`}
                      >
                        {po.status === "RECEIVED" ? `GRN: ${po.grn_number || "Received"}` : "ORDERED (Pending GRN)"}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-600 mt-1">
                      Vendor: <strong>{po.vendor_name}</strong> · {(po.items_json || []).length} items ·{" "}
                      {new Date(po.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}
                    </p>
                  </div>
                  <div className="text-right">
                    <span className="text-sm font-bold text-zinc-950 tabular-nums">
                      {formatInr(po.status === "RECEIVED" ? po.received_total : po.estimated_total)}
                    </span>
                    <span className="block text-[10.5px] text-zinc-400">
                      {po.status === "RECEIVED" ? "Received on floor" : "Receive via POS App -> Inventory"}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: VENDORS */}
      {activeTab === "VENDORS" && (
        <div className="space-y-3">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => {
                setVendorForm({ name: "", contact_person: "", phone: "", gstin: "", payment_terms: "Net 7 Days" });
                setVendorModalOpen(true);
              }}
              className="px-4 py-2 rounded-xl bg-zinc-900 hover:bg-black text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus size={14} />
              <span>Add Vendor</span>
            </button>
          </div>
          <div className="bg-white border border-zinc-200/80 rounded-2xl overflow-hidden">
            {vendors.length === 0 ? (
              <div className="p-10 text-center text-sm text-zinc-500">
                No suppliers saved yet. Add your dairy, meat, produce, or packaging vendors.
              </div>
            ) : (
              <div className="divide-y divide-zinc-100">
                {vendors.map((v) => (
                  <div key={v.id} className="px-5 py-3.5 flex items-center justify-between gap-4">
                    <div>
                      <p className="text-[13.5px] font-semibold text-zinc-900">{v.name}</p>
                      <p className="text-xs text-zinc-500">
                        {v.contact_person || "Contact N/A"} · {v.phone || "No phone"}
                        {v.gstin ? ` · GSTIN ${v.gstin}` : ""}
                      </p>
                    </div>
                    <span className="px-2.5 py-1 rounded-full bg-zinc-100 text-zinc-700 text-[11px] font-semibold">
                      {v.payment_terms || "Net 7 Days"}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: CENTRAL KITCHEN / BRANCH TRANSFERS */}
      {activeTab === "TRANSFERS" && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs text-zinc-500">
              Send raw ingredients or prepped sauces from <strong>{restaurantName}</strong> to any other branch.
            </p>
            <button
              type="button"
              disabled={otherOutlets.length === 0 || materials.length === 0}
              onClick={() => {
                setDestOutletId(otherOutlets[0]?.id || "");
                setTransferLines(
                  materials.slice(0, 5).map((m) => ({
                    materialId: m.id,
                    materialName: m.name,
                    storageUnit: m.storage_unit || "kg",
                    qty: 0,
                    unitCost: Number(m.cost_per_vendor_unit || 0) / (Number(m.vendor_to_storage || 1) || 1),
                  }))
                );
                setTransferNotes("");
                setTransferModalOpen(true);
              }}
              className="px-4 py-2 rounded-xl bg-zinc-900 hover:bg-black disabled:opacity-40 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Truck size={14} />
              <span>Dispatch Branch Transfer</span>
            </button>
          </div>

          <div className="bg-white border border-zinc-200/80 rounded-2xl overflow-hidden">
            {transfers.length === 0 ? (
              <div className="p-10 text-center text-sm text-zinc-500">
                {otherOutlets.length === 0
                  ? "Add a second branch from the Outlet Switcher to enable inter-branch stock transfers."
                  : "No inter-branch stock transfers recorded yet."}
              </div>
            ) : (
              <div className="divide-y divide-zinc-100">
                {transfers.map((tr) => (
                  <div key={tr.id} className="px-5 py-4 flex items-center justify-between gap-4">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold text-zinc-900">{tr.transfer_number}</span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold border ${
                            tr.status === "RECEIVED"
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                              : "bg-blue-50 text-blue-700 border-blue-200"
                          }`}
                        >
                          {tr.status}
                        </span>
                      </div>
                      <p className="text-xs text-zinc-600 mt-1">
                        {tr.from_restaurant_name || "Origin"} -&gt; <strong>{tr.to_restaurant_name || "Branch"}</strong> ·{" "}
                        {(tr.items_json || []).map((i) => `${i.qty} ${i.storageUnit} ${i.materialName}`).join(", ")}
                      </p>
                    </div>
                    <span className="text-sm font-bold text-zinc-950 tabular-nums">{formatInr(tr.total_value)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Add Vendor Modal */}
      {vendorModalOpen && (
        <div onClick={() => setVendorModalOpen(false)} className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4">
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-md bg-white rounded-3xl border border-zinc-200 p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-zinc-950">Add Supplier / Vendor</h3>
              <button type="button" onClick={() => setVendorModalOpen(false)} className="w-8 h-8 rounded-full border border-zinc-200 flex items-center justify-center text-zinc-500">
                <X size={14} />
              </button>
            </div>
            <div className="space-y-3">
              <input value={vendorForm.name} onChange={(e) => setVendorForm((s) => ({ ...s, name: e.target.value }))} placeholder="Vendor Company Name *" className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm outline-none focus:border-[#E46254]" />
              <div className="grid grid-cols-2 gap-2.5">
                <input value={vendorForm.contact_person} onChange={(e) => setVendorForm((s) => ({ ...s, contact_person: e.target.value }))} placeholder="Contact Person" className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-xs outline-none focus:border-[#E46254]" />
                <input value={vendorForm.phone} onChange={(e) => setVendorForm((s) => ({ ...s, phone: e.target.value }))} placeholder="Phone / WhatsApp" className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-xs outline-none focus:border-[#E46254]" />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <input value={vendorForm.gstin} onChange={(e) => setVendorForm((s) => ({ ...s, gstin: e.target.value.toUpperCase() }))} placeholder="Vendor GSTIN (Opt.)" className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-xs font-mono outline-none focus:border-[#E46254]" />
                <input value={vendorForm.payment_terms} onChange={(e) => setVendorForm((s) => ({ ...s, payment_terms: e.target.value }))} placeholder="Payment Terms" className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-xs outline-none focus:border-[#E46254]" />
              </div>
            </div>
            <button
              type="button"
              disabled={savingVendor || !vendorForm.name.trim()}
              onClick={async () => {
                if (!restaurantId) return;
                setSavingVendor(true);
                const created = await createVendor(supabase, {
                  restaurant_id: restaurantId,
                  name: vendorForm.name.trim(),
                  contact_person: vendorForm.contact_person.trim(),
                  phone: vendorForm.phone.trim(),
                  gstin: vendorForm.gstin.trim(),
                  payment_terms: vendorForm.payment_terms.trim() || "Net 7 Days",
                  is_active: true,
                });
                setVendors((prev) => [created, ...prev]);
                setSavingVendor(false);
                setVendorModalOpen(false);
              }}
              className="w-full py-3 rounded-xl bg-[#E46254] hover:bg-[#d55446] disabled:opacity-50 text-white text-sm font-semibold cursor-pointer"
            >
              {savingVendor ? "Saving..." : "Save Vendor"}
            </button>
          </div>
        </div>
      )}

      {/* Create Purchase Order Modal */}
      {poModalOpen && (
        <div onClick={() => setPoModalOpen(false)} className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4">
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-lg bg-white rounded-3xl border border-zinc-200 p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-zinc-950">Create Purchase Order (PO)</h3>
              <button type="button" onClick={() => setPoModalOpen(false)} className="w-8 h-8 rounded-full border border-zinc-200 flex items-center justify-center text-zinc-500">
                <X size={14} />
              </button>
            </div>
            <div className="space-y-3 max-h-[65vh] overflow-y-auto pr-1">
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">Supplier Name</label>
                {vendors.length > 0 ? (
                  <select
                    value={poVendorId}
                    onChange={(e) => {
                      const v = vendors.find((x) => x.id === e.target.value);
                      setPoVendorId(e.target.value);
                      setPoVendorName(v?.name || "");
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-zinc-200 text-xs font-semibold outline-none"
                  >
                    {vendors.map((v) => (
                      <option key={v.id} value={v.id}>{v.name}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    value={poVendorName}
                    onChange={(e) => setPoVendorName(e.target.value)}
                    placeholder="e.g. Metro Cash & Carry / Local Dairy"
                    className="w-full px-3 py-2 rounded-xl border border-zinc-200 text-xs outline-none focus:border-[#E46254]"
                  />
                )}
              </div>

              <div className="space-y-2">
                <span className="text-xs font-semibold text-zinc-700 block">Order Quantities (Vendor Units)</span>
                {poLines.map((line, idx) => (
                  <div key={line.materialId} className="p-2.5 rounded-xl bg-zinc-50 border border-zinc-200/80 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <p className="font-semibold text-zinc-900 truncate">{line.materialName}</p>
                      <p className="text-[11px] text-zinc-500">{formatInr(line.unitCost)} / {line.vendorUnit}</p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <input
                        type="number"
                        min={0}
                        value={line.orderedQty}
                        onChange={(e) => {
                          const qty = Math.max(0, Number(e.target.value) || 0);
                          setPoLines((prev) => prev.map((p, i) => (i === idx ? { ...p, orderedQty: qty } : p)));
                        }}
                        className="w-20 px-2 py-1 rounded-lg bg-white border border-zinc-200 text-right font-mono font-bold"
                      />
                      <span className="text-[11px] text-zinc-500 w-12 truncate">{line.vendorUnit}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <div className="flex items-center justify-between pt-2 border-t border-zinc-100">
              <span className="text-xs font-bold text-zinc-700">
                Est. Total: {formatInr(poLines.reduce((s, l) => s + l.orderedQty * l.unitCost, 0))}
              </span>
              <button
                type="button"
                disabled={savingPo || !(poVendorName.trim() || poVendorId)}
                onClick={async () => {
                  if (!restaurantId) return;
                  const cleanLines = poLines.filter((l) => l.orderedQty > 0);
                  if (cleanLines.length === 0) return;
                  setSavingPo(true);
                  const created = await createPurchaseOrder(supabase, {
                    restaurant_id: restaurantId,
                    vendor_id: poVendorId || null,
                    vendor_name: poVendorName.trim() || vendors.find((v) => v.id === poVendorId)?.name || "General Vendor",
                    po_number: `PO-${new Date().toISOString().slice(2, 10).replace(/-/g, "")}-${String(purchaseOrders.length + 1).padStart(2, "0")}`,
                    status: "ORDERED",
                    notes: poNotes.trim(),
                    items_json: cleanLines,
                    estimated_total: cleanLines.reduce((s, l) => s + l.orderedQty * l.unitCost, 0),
                    received_total: 0,
                  });
                  setPurchaseOrders((prev) => [created, ...prev]);
                  setSavingPo(false);
                  setPoModalOpen(false);
                  setActiveTab("PO");
                }}
                className="px-5 py-2.5 rounded-xl bg-[#E46254] hover:bg-[#d55446] disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Check size={14} />
                <span>{savingPo ? "Issuing..." : "Issue Purchase Order"}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Inter-Branch Stock Transfer Modal */}
      {transferModalOpen && (
        <div onClick={() => setTransferModalOpen(false)} className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4">
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-lg bg-white rounded-3xl border border-zinc-200 p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-zinc-950">Dispatch Inter-Branch Stock Transfer</h3>
              <button type="button" onClick={() => setTransferModalOpen(false)} className="w-8 h-8 rounded-full border border-zinc-200 flex items-center justify-center text-zinc-500">
                <X size={14} />
              </button>
            </div>
            <div className="space-y-3 max-h-[65vh] overflow-y-auto pr-1">
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">Destination Branch</label>
                <select
                  value={destOutletId}
                  onChange={(e) => setDestOutletId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-zinc-200 text-xs font-semibold outline-none"
                >
                  {otherOutlets.map((o: any) => (
                    <option key={o.id} value={o.id}>{o.name}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                {transferLines.map((line, idx) => (
                  <div key={line.materialId} className="p-2.5 rounded-xl bg-zinc-50 border border-zinc-200/80 flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-zinc-900 truncate">{line.materialName}</span>
                    <div className="flex items-center gap-2 shrink-0">
                      <input
                        type="number"
                        min={0}
                        step="0.1"
                        value={line.qty}
                        onChange={(e) => {
                          const qty = Math.max(0, Number(e.target.value) || 0);
                          setTransferLines((prev) => prev.map((t, i) => (i === idx ? { ...t, qty } : t)));
                        }}
                        className="w-20 px-2 py-1 rounded-lg bg-white border border-zinc-200 text-right font-mono font-bold"
                      />
                      <span className="text-[11px] text-zinc-500 w-10">{line.storageUnit}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <button
              type="button"
              disabled={savingTransfer || !destOutletId}
              onClick={async () => {
                const clean = transferLines.filter((t) => t.qty > 0);
                if (!restaurantId || clean.length === 0) return;
                setSavingTransfer(true);
                const dest = otherOutlets.find((o: any) => o.id === destOutletId);
                const totalVal = clean.reduce((s, l) => s + l.qty * l.unitCost, 0);
                const created = await createStockTransfer(supabase, {
                  from_restaurant_id: restaurantId,
                  from_restaurant_name: restaurantName,
                  to_restaurant_id: destOutletId,
                  to_restaurant_name: dest?.name || "Destination Branch",
                  transfer_number: `TR-${new Date().toISOString().slice(2, 10).replace(/-/g, "")}-${String(transfers.length + 1).padStart(2, "0")}`,
                  status: "DISPATCHED",
                  items_json: clean,
                  total_value: totalVal,
                  notes: transferNotes.trim(),
                  created_by: "Owner HQ",
                });
                // Deduct dispatched stock cleanly from source branch
                for (const line of clean) {
                  const mat = materials.find((m) => m.id === line.materialId);
                  if (mat) {
                    const nextStock = Math.max(0, Number(mat.stock || 0) - line.qty);
                    await supabase.from("inventory_items").update({ stock: nextStock }).eq("id", mat.id);
                  }
                }
                setTransfers((prev) => [created, ...prev]);
                setSavingTransfer(false);
                setTransferModalOpen(false);
                setActiveTab("TRANSFERS");
              }}
              className="w-full py-3 rounded-xl bg-zinc-900 hover:bg-black disabled:opacity-50 text-white text-sm font-semibold cursor-pointer"
            >
              {savingTransfer ? "Dispatching..." : "Dispatch Stock to Branch"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
