"use client";

import React, { useEffect, useState } from "react";
import QRCode from "react-qr-code";
import { createClient } from "@/utils/supabase/client";
import {
  AdminTableRecord,
  loadRestaurantTables,
  patchRestaurantBgConfig,
  resolveOwnerSessionAndRestaurant,
} from "@/utils/adminConfig";
import { Check, Copy, ExternalLink, Loader2, Plus, Printer, QrCode, Trash2, X } from "lucide-react";
import { normalizeTableIdentifier } from "@/utils/tableSessionPin";

export default function AdminTablesPage() {
  const supabase = createClient();
  const [loading, setLoading] = useState(true);
  const [restaurantId, setRestaurantId] = useState("");
  const [restaurantName, setRestaurantName] = useState("");
  const [restaurantSlug, setRestaurantSlug] = useState("");
  const [tables, setTables] = useState<AdminTableRecord[]>([]);
  const [tableZones, setTableZones] = useState<Record<string, string>>({});

  const [showAdd, setShowAdd] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [form, setForm] = useState({ name: "", zone: "Main Floor" });

  const [qrModal, setQrModal] = useState<AdminTableRecord | null>(null);
  const [bulkPrintOpen, setBulkPrintOpen] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const refreshTables = async (restId: string, bgImage?: any) => {
    const list = await loadRestaurantTables(supabase, restId);
    setTables(list);

    let zoneMap: Record<string, string> = {};
    if (typeof window !== "undefined") {
      try {
        const localZ = localStorage.getItem(`tabletapy_table_zones_${restId}`);
        if (localZ) zoneMap = JSON.parse(localZ);
      } catch {}
    }
    if (bgImage) {
      try {
        const parsed = typeof bgImage === "string" ? JSON.parse(bgImage) : bgImage;
        if (parsed?.tableZones) zoneMap = { ...zoneMap, ...parsed.tableZones };
      } catch {}
    }
    setTableZones(zoneMap);
  };

  useEffect(() => {
    const init = async () => {
      const { restaurantId: restId, restaurant } = await resolveOwnerSessionAndRestaurant(supabase);
      if (restId) {
        setRestaurantId(restId);
        setRestaurantName(restaurant?.name || "");
        setRestaurantSlug(restaurant?.slug || "");
        await refreshTables(restId, restaurant?.bg_image);
      }
      setLoading(false);
    };
    init();
  }, []);

  const getTableUrl = (loc: AdminTableRecord) => {
    if (typeof window !== "undefined" && window.location.hostname === "localhost") {
      return `${window.location.origin}/sites/${restaurantSlug || "direct"}/r/${loc.secure_code}`;
    }
    return `https://${restaurantSlug}.tabletapy.online/r/${loc.secure_code}`;
  };

  const handleAddTable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restaurantId || !form.name.trim()) return;
    setSaving(true);
    setFormError("");

    try {
      const trimmedName = form.name.trim();
      const normInput = normalizeTableIdentifier(trimmedName);

      const localConflict = tables.find(
        (t) =>
          t.name.trim().toLowerCase() === trimmedName.toLowerCase() ||
          (normInput && normalizeTableIdentifier(t.name) === normInput)
      );
      if (localConflict) {
        setFormError(
          `Table "${localConflict.name}" already exists in "${tableZones[localConflict.id] || "Main Floor"}". Use a unique name.`
        );
        setSaving(false);
        return;
      }

      const { data: cloudExisting } = await supabase
        .from("locations")
        .select("id, name")
        .eq("restaurant_id", restaurantId);
      const cloudConflict = (cloudExisting || []).find(
        (t: any) =>
          String(t.name || "").trim().toLowerCase() === trimmedName.toLowerCase() ||
          (normInput && normalizeTableIdentifier(t.name || "") === normInput)
      );
      if (cloudConflict) {
        setFormError(`Table "${cloudConflict.name}" already exists on another floor/zone.`);
        setSaving(false);
        return;
      }

      const secureCode = Math.random().toString(36).substring(2, 8).toUpperCase();
      const { data: inserted, error } = await supabase
        .from("locations")
        .insert({
          restaurant_id: restaurantId,
          type: "TABLE",
          name: trimmedName,
          secure_code: secureCode,
        })
        .select()
        .single();

      if (error) throw error;

      if (inserted?.id && form.zone.trim()) {
        const nextZones = { ...tableZones, [inserted.id]: form.zone.trim() };
        const zoneList = Array.from(new Set(Object.values(nextZones)));
        await patchRestaurantBgConfig(supabase, restaurantId, {
          tableZones: nextZones,
          zones: zoneList,
        });
        if (typeof window !== "undefined") {
          localStorage.setItem(`tabletapy_table_zones_${restaurantId}`, JSON.stringify(nextZones));
        }
        setTableZones(nextZones);
      }

      setForm({ name: "", zone: form.zone });
      setShowAdd(false);
      await refreshTables(restaurantId);
    } catch (err: any) {
      setFormError(err?.message || "Could not create table.");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteTable = async (loc: AdminTableRecord) => {
    if (!confirm(`Delete table "${loc.name}" and deactivate its QR code?`)) return;
    const { data: deletedRows, error } = await supabase
      .from("locations")
      .delete()
      .eq("id", loc.id)
      .eq("restaurant_id", restaurantId)
      .select("id");
    if (error) {
      alert(error.message || "Could not delete table.");
      return;
    }
    if (!deletedRows || deletedRows.length === 0) {
      const { data: stillExists } = await supabase.from("locations").select("id").eq("id", loc.id).maybeSingle();
      if (stillExists) {
        alert("Delete blocked by database permissions.");
        return;
      }
    }

    const remaining = tables.filter((t) => t.id !== loc.id);
    setTables(remaining);

    const nextZonesMap = { ...tableZones };
    delete nextZonesMap[loc.id];
    const activeIds = new Set(remaining.map((t) => t.id));
    Object.keys(nextZonesMap).forEach((k) => {
      if (!activeIds.has(k)) delete nextZonesMap[k];
    });
    const prunedZoneList = Array.from(
      new Set(remaining.map((t) => (nextZonesMap[t.id] || "Main Floor").trim()).filter(Boolean))
    );
    setTableZones(nextZonesMap);

    if (typeof window !== "undefined") {
      try {
        localStorage.setItem(`tabletapy_table_zones_${restaurantId}`, JSON.stringify(nextZonesMap));
        localStorage.setItem(`tabletapy_restaurant_zones_${restaurantId}`, JSON.stringify(prunedZoneList));
        window.dispatchEvent(new CustomEvent("tabletapy_locations_updated"));
      } catch {}
    }
    await patchRestaurantBgConfig(supabase, restaurantId, {
      tableZones: nextZonesMap,
      zones: prunedZoneList,
    }).catch(() => {});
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
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs font-medium text-zinc-500">
          {tables.length} active dining table(s) · Scan any QR to open guest ordering
        </p>
        <div className="flex items-center gap-2">
          {tables.length > 0 && (
            <button
              type="button"
              onClick={() => setBulkPrintOpen(true)}
              className="px-3.5 py-2.5 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-800 text-[13px] font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Printer size={14} />
              <span>Print All QRs</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowAdd(true)}
            className="px-4 py-2.5 rounded-xl bg-[#E46254] hover:bg-[#d55446] text-white text-[13px] font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Plus size={15} />
            <span>Add Table</span>
          </button>
        </div>
      </div>

      {tables.length === 0 ? (
        <div className="bg-white border border-zinc-200/80 rounded-2xl p-10 text-center text-sm text-zinc-500">
          No tables created yet. Add Table 01, Table 02, etc. to generate QR ordering links.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {tables.map((tbl) => {
            const url = getTableUrl(tbl);
            return (
              <div
                key={tbl.id}
                className="bg-white border border-zinc-200/80 rounded-2xl p-4 shadow-2xs flex flex-col justify-between gap-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-[15.5px] font-bold text-zinc-950">{tbl.name}</h3>
                    <div className="flex items-center gap-2 text-xs text-zinc-500 mt-1">
                      <span>{tableZones[tbl.id] || "Main Floor"}</span>
                      <span>·</span>
                      <span className="font-mono text-[11px]">{tbl.secure_code}</span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setQrModal(tbl)}
                    className="p-2 rounded-xl bg-zinc-50 border border-zinc-200 hover:border-[#E46254]/50 cursor-pointer"
                    title="Expand QR"
                  >
                    <QrCode size={22} className="text-zinc-800" />
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2 pt-3 border-t border-zinc-100">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(url);
                        setCopiedId(tbl.id);
                        setTimeout(() => setCopiedId(null), 2000);
                      }}
                      className="px-2.5 py-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-700 flex items-center gap-1 cursor-pointer"
                    >
                      {copiedId === tbl.id ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
                      <span>{copiedId === tbl.id ? "Copied" : "Copy Link"}</span>
                    </button>
                    <a
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                      className="p-1.5 rounded-lg border border-zinc-200 text-zinc-500 hover:text-zinc-900"
                      title="Open table menu"
                    >
                      <ExternalLink size={13} />
                    </a>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleDeleteTable(tbl)}
                    className="p-1.5 rounded-lg text-zinc-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                    title="Delete table"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {showAdd && (
        <div
          onClick={() => setShowAdd(false)}
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-white rounded-3xl border border-zinc-200 p-6 shadow-2xl"
          >
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold text-zinc-950">Add Dining Table</h3>
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="w-8 h-8 rounded-full border border-zinc-200 flex items-center justify-center text-zinc-500 cursor-pointer"
              >
                <X size={14} />
              </button>
            </div>
            <form onSubmit={handleAddTable} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">Table Name</label>
                <input
                  required
                  value={form.name}
                  onChange={(e) => setForm((s) => ({ ...s, name: e.target.value }))}
                  placeholder="e.g. Table 01"
                  className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm outline-none focus:border-[#E46254]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">Zone</label>
                <input
                  value={form.zone}
                  onChange={(e) => setForm((s) => ({ ...s, zone: e.target.value }))}
                  placeholder="Main Floor"
                  className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm outline-none focus:border-[#E46254]"
                />
              </div>
              {formError && <p className="text-xs font-semibold text-rose-600">{formError}</p>}
              <button
                type="submit"
                disabled={saving}
                className="w-full py-3 rounded-xl bg-[#E46254] hover:bg-[#d55446] text-white text-sm font-semibold cursor-pointer disabled:opacity-50"
              >
                {saving ? "Creating..." : "Create Table & QR"}
              </button>
            </form>
          </div>
        </div>
      )}

      {qrModal && (
        <div
          onClick={() => setQrModal(null)}
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xs bg-white rounded-3xl border border-zinc-200 p-6 text-center shadow-2xl space-y-4"
          >
            <h3 className="text-lg font-bold text-zinc-950">{qrModal.name} QR Code</h3>
            <div className="p-4 bg-white rounded-2xl border border-zinc-200 inline-block">
              <QRCode value={getTableUrl(qrModal)} size={180} />
            </div>
            <p className="text-[11px] font-mono text-zinc-500 break-all">{getTableUrl(qrModal)}</p>
            <button
              type="button"
              onClick={() => setQrModal(null)}
              className="w-full py-2.5 rounded-xl bg-zinc-900 text-white text-xs font-semibold cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      )}

      {bulkPrintOpen && (
        <div
          onClick={() => setBulkPrintOpen(false)}
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 print:static print:bg-white print:p-0"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-4xl bg-white rounded-3xl border border-zinc-200 shadow-2xl overflow-hidden flex flex-col max-h-[90vh] print:border-0 print:shadow-none print:max-h-none"
          >
            <div className="p-4 sm:p-5 border-b border-zinc-100 flex items-center justify-between print:hidden">
              <div>
                <h3 className="text-base font-bold text-zinc-950">All Table QR Cards ({tables.length})</h3>
                <p className="text-xs text-zinc-500">Print or Save as PDF on A4 paper for table tents</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-4 py-2 rounded-xl bg-[#E46254] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer size={13} />
                  <span>Print Sheet</span>
                </button>
                <button
                  type="button"
                  onClick={() => setBulkPrintOpen(false)}
                  className="w-8 h-8 rounded-full border border-zinc-200 flex items-center justify-center text-zinc-500 cursor-pointer"
                >
                  <X size={14} />
                </button>
              </div>
            </div>
            <div className="p-6 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 gap-4 print:overflow-visible">
              {tables.map((t) => (
                <div
                  key={t.id}
                  className="p-4 rounded-2xl border border-zinc-200 bg-[#FCFBFA] text-center space-y-2 break-inside-avoid"
                >
                  <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-400 truncate">
                    {restaurantName || "TableTapy"}
                  </p>
                  <p className="text-base font-extrabold text-zinc-950">{t.name}</p>
                  <div className="p-2.5 bg-white rounded-xl border border-zinc-200 inline-block">
                    <QRCode value={getTableUrl(t)} size={120} />
                  </div>
                  <p className="text-[10.5px] font-medium text-zinc-500">Scan to View Menu &amp; Order</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
