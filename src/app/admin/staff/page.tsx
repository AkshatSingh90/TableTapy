"use client";

import React, { useEffect, useState } from "react";
import { createClient } from "@/utils/supabase/client";
import {
  AdminStaffRecord,
  AdminTableRecord,
  extractPatternToken,
  formatRestaurantCode,
  loadRestaurantStaffRoster,
  loadRestaurantTables,
  mergePatternTokens,
  resolveOwnerSessionAndRestaurant,
} from "@/utils/adminConfig";
import { Check, Copy, Eye, EyeOff, Loader2, Plus, Trash2, X } from "lucide-react";

export default function AdminStaffPage() {
  const supabase = createClient();
  const [loading, setLoading] = useState(true);
  const [restaurantId, setRestaurantId] = useState("");
  const [restaurantCode, setRestaurantCode] = useState("");
  const [existingBgPattern, setExistingBgPattern] = useState("");
  const [staffPin, setStaffPin] = useState("1234");
  const [showCode, setShowCode] = useState(true);
  const [showPin, setShowPin] = useState(false);
  const [editingPin, setEditingPin] = useState(false);
  const [pinDraft, setPinDraft] = useState("");
  const [pinError, setPinError] = useState("");
  const [savingPin, setSavingPin] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  const [staffList, setStaffList] = useState<AdminStaffRecord[]>([]);
  const [tables, setTables] = useState<AdminTableRecord[]>([]);
  const [showAdd, setShowAdd] = useState(false);
  const [addError, setAddError] = useState("");
  const [savingStaff, setSavingStaff] = useState(false);
  const [newStaff, setNewStaff] = useState({
    name: "",
    role: "CAPTAIN" as AdminStaffRecord["role"],
    phone: "",
    allTables: true,
    selectedTables: [] as string[],
  });

  const refreshRoster = async (restId: string) => {
    const list = await loadRestaurantStaffRoster(supabase, restId);
    setStaffList(list);
  };

  useEffect(() => {
    const init = async () => {
      const { restaurantId: restId, restaurant } = await resolveOwnerSessionAndRestaurant(supabase);
      if (restId && restaurant) {
        setRestaurantId(restId);
        setRestaurantCode(formatRestaurantCode(restId, restaurant.bg_pattern));
        setExistingBgPattern(restaurant.bg_pattern || "");
        const tokenPin = extractPatternToken(restaurant.bg_pattern, "PIN");
        if (tokenPin) {
          setStaffPin(tokenPin);
        } else if (typeof window !== "undefined") {
          const localPin = localStorage.getItem(`tabletapy_staff_pin_${restId}`);
          if (localPin) setStaffPin(localPin);
        }
        const [, tbls] = await Promise.all([refreshRoster(restId), loadRestaurantTables(supabase, restId)]);
        setTables(tbls);
      }
      setLoading(false);
    };
    init();
  }, []);

  const handleSavePin = async () => {
    setPinError("");
    if (!/^\d{4}$/.test(pinDraft)) {
      setPinError("PIN must be 4 digits.");
      return;
    }
    setSavingPin(true);
    try {
      const nextPattern = mergePatternTokens(existingBgPattern, {
        CODE: restaurantCode,
        PIN: pinDraft,
      });

      const { error } = await supabase
        .from("restaurants")
        .update({ bg_pattern: nextPattern })
        .eq("id", restaurantId);
      if (error) throw error;
      if (typeof window !== "undefined") {
        localStorage.setItem(`tabletapy_staff_pin_${restaurantId}`, pinDraft);
      }
      setExistingBgPattern(nextPattern);
      setStaffPin(pinDraft);
      setEditingPin(false);
    } catch (err: any) {
      setPinError(err?.message || "Could not update PIN in database.");
    } finally {
      setSavingPin(false);
    }
  };

  const handleAddStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddError("");
    if (!newStaff.name.trim()) {
      setAddError("Staff name is required.");
      return;
    }
    setSavingStaff(true);
    try {
      const assigned =
        newStaff.allTables || newStaff.selectedTables.length === 0 ? ["ALL"] : newStaff.selectedTables;
      const payload = {
        name: newStaff.name.trim(),
        role: newStaff.role,
        phone: newStaff.phone.trim() || undefined,
        assigned_tables: assigned,
        restaurant_id: restaurantId,
      };
      const { data: inserted, error } = await supabase
        .from("inventory_items")
        .insert([
          {
            restaurant_id: restaurantId,
            name: `STAFF:${JSON.stringify(payload)}`,
            category: "STAFF_ROSTER",
            stock: 1,
            threshold: 0,
            storage_unit: "person",
            vendor_unit: "staff",
            vendor_to_storage: 1,
            cost_per_vendor_unit: 0,
            price_last_month: 0,
            recipe_unit: "person",
          },
        ])
        .select()
        .maybeSingle();
      if (error || !inserted) throw new Error(error?.message || "Could not save staff member.");

      setNewStaff({ name: "", role: "CAPTAIN", phone: "", allTables: true, selectedTables: [] });
      setShowAdd(false);
      await refreshRoster(restaurantId);
    } catch (err: any) {
      setAddError(err?.message || "Could not add staff member.");
    } finally {
      setSavingStaff(false);
    }
  };

  const handleDeleteStaff = async (member: AdminStaffRecord) => {
    if (!confirm(`Remove ${member.name} from Captain terminal?`)) return;
    if (!String(member.id).startsWith("stf_")) {
      const { error } = await supabase.from("inventory_items").delete().eq("id", member.id);
      if (error) return;
    }
    if (typeof window !== "undefined") {
      try {
        const localRaw = localStorage.getItem(`tabletapy_custom_staff_${restaurantId}`);
        if (localRaw) {
          const filtered = JSON.parse(localRaw).filter((s: any) => s.id !== member.id);
          localStorage.setItem(`tabletapy_custom_staff_${restaurantId}`, JSON.stringify(filtered));
        }
      } catch {}
    }
    setStaffList((prev) => prev.filter((s) => s.id !== member.id));
  };

  if (loading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center text-zinc-400">
        <Loader2 className="animate-spin" size={26} />
      </div>
    );
  }

  return (
    <div className="px-4 sm:px-7 py-6 max-w-5xl mx-auto space-y-5">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="bg-white border border-zinc-200/80 rounded-2xl p-5 flex items-center justify-between gap-3">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">Captain Terminal ID</p>
            <div className="flex items-center gap-2.5 mt-1">
              <p className="text-2xl font-black font-mono tracking-widest text-zinc-950">
                {restaurantCode ? (showCode ? restaurantCode : "•••••") : "—"}
              </p>
              {restaurantCode && (
                <button
                  type="button"
                  onClick={() => setShowCode((v) => !v)}
                  className="p-1 text-zinc-400 hover:text-zinc-800 cursor-pointer"
                  title={showCode ? "Hide Terminal ID" : "Show Terminal ID"}
                >
                  {showCode ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              )}
            </div>
            <p className="text-[11.5px] text-zinc-500 mt-1">Staff enter this at captain.tabletapy.online</p>
          </div>
          <button
            type="button"
            disabled={!restaurantCode}
            onClick={() => {
              navigator.clipboard?.writeText(restaurantCode);
              setCopiedCode(true);
              setTimeout(() => setCopiedCode(false), 2000);
            }}
            className="p-2.5 rounded-xl border border-zinc-200 hover:bg-zinc-50 cursor-pointer disabled:opacity-40"
          >
            {copiedCode ? <Check size={16} className="text-emerald-600" /> : <Copy size={16} />}
          </button>
        </div>

        <div className="bg-white border border-zinc-200/80 rounded-2xl p-5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">4-Digit Captain PIN</p>
          {editingPin ? (
            <div className="mt-2 space-y-2">
              <div className="flex items-center gap-2">
                <input
                  maxLength={4}
                  value={pinDraft}
                  onChange={(e) => setPinDraft(e.target.value.replace(/\D/g, ""))}
                  className="w-24 px-3 py-1.5 rounded-xl border border-[#E46254] font-mono text-lg font-bold text-center outline-none"
                />
                <button
                  type="button"
                  disabled={savingPin}
                  onClick={handleSavePin}
                  className="px-3.5 py-2 rounded-xl bg-[#E46254] text-white text-xs font-semibold cursor-pointer"
                >
                  {savingPin ? "Saving..." : "Save PIN"}
                </button>
                <button
                  type="button"
                  onClick={() => setEditingPin(false)}
                  className="px-2.5 py-2 text-xs text-zinc-500 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
              {pinError && <p className="text-xs font-semibold text-rose-600">{pinError}</p>}
            </div>
          ) : (
            <div className="flex items-center gap-3 mt-1.5">
              <span className="text-2xl font-black font-mono tracking-widest text-zinc-950">
                {showPin ? staffPin : "••••"}
              </span>
              <button
                type="button"
                onClick={() => setShowPin((v) => !v)}
                className="p-1.5 text-zinc-400 hover:text-zinc-800 cursor-pointer"
              >
                {showPin ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
              <button
                type="button"
                onClick={() => {
                  setPinDraft(staffPin);
                  setPinError("");
                  setEditingPin(true);
                }}
                className="text-xs font-semibold text-[#E46254] hover:underline cursor-pointer"
              >
                Change PIN
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="bg-white border border-zinc-200/80 rounded-2xl overflow-hidden shadow-2xs">
        <div className="px-5 py-4 border-b border-zinc-100 flex items-center justify-between">
          <div>
            <h3 className="text-[15px] font-bold text-zinc-950">Floor Staff Roster ({staffList.length})</h3>
            <p className="text-xs text-zinc-500">Waiters and Captains who can fire & serve table orders</p>
          </div>
          <button
            type="button"
            onClick={() => setShowAdd(true)}
            className="px-3.5 py-2 rounded-xl bg-[#E46254] hover:bg-[#d55446] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Plus size={14} />
            <span>Add Staff</span>
          </button>
        </div>

        {staffList.length === 0 ? (
          <div className="p-10 text-center text-sm text-zinc-500">
            No floor staff added yet. Add Captains or Waiters to track orders per server.
          </div>
        ) : (
          <div className="divide-y divide-zinc-100">
            {staffList.map((m) => (
              <div key={m.id} className="px-5 py-3.5 flex items-center justify-between gap-4">
                <div>
                  <p className="text-[13.5px] font-semibold text-zinc-900">{m.name}</p>
                  <p className="text-[11.5px] text-zinc-500">
                    {m.role} {m.phone ? `· ${m.phone}` : ""} ·{" "}
                    <span className="text-zinc-600 font-medium">
                      {!m.assigned_tables || m.assigned_tables.includes("ALL")
                        ? "All Tables"
                        : m.assigned_tables.join(", ")}
                    </span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleDeleteStaff(m)}
                  className="p-1.5 rounded-lg text-zinc-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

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
              <h3 className="text-base font-bold text-zinc-950">Add Floor Staff</h3>
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="w-8 h-8 rounded-full border border-zinc-200 flex items-center justify-center text-zinc-500 cursor-pointer"
              >
                <X size={14} />
              </button>
            </div>
            <form onSubmit={handleAddStaff} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">Full Name</label>
                <input
                  required
                  value={newStaff.name}
                  onChange={(e) => setNewStaff((s) => ({ ...s, name: e.target.value }))}
                  placeholder="e.g. Arjun Verma"
                  className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm outline-none focus:border-[#E46254]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">Role</label>
                  <select
                    value={newStaff.role}
                    onChange={(e) => setNewStaff((s) => ({ ...s, role: e.target.value as AdminStaffRecord["role"] }))}
                    className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm bg-white outline-none"
                  >
                    <option value="CAPTAIN">Captain</option>
                    <option value="WAITER">Waiter</option>
                    <option value="STEWARD">Steward</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">Phone (Optional)</label>
                  <input
                    value={newStaff.phone}
                    onChange={(e) => setNewStaff((s) => ({ ...s, phone: e.target.value.replace(/\D/g, "").slice(0, 10) }))}
                    placeholder="10-digit"
                    className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm outline-none focus:border-[#E46254]"
                  />
                </div>
              </div>
              {tables.length > 0 && (
                <div className="space-y-2 pt-1">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-zinc-700">Assigned Tables</label>
                    <label className="flex items-center gap-1.5 text-xs font-medium text-zinc-600 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={newStaff.allTables}
                        onChange={(e) =>
                          setNewStaff((s) => ({ ...s, allTables: e.target.checked, selectedTables: [] }))
                        }
                      />
                      <span>All Tables</span>
                    </label>
                  </div>
                  {!newStaff.allTables && (
                    <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto p-2 rounded-xl border border-zinc-200 bg-zinc-50/70">
                      {tables.map((t) => {
                        const checked = newStaff.selectedTables.includes(t.name);
                        return (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() =>
                              setNewStaff((s) => ({
                                ...s,
                                selectedTables: checked
                                  ? s.selectedTables.filter((x) => x !== t.name)
                                  : [...s.selectedTables, t.name],
                              }))
                            }
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                              checked
                                ? "bg-zinc-900 text-white border-zinc-900"
                                : "bg-white text-zinc-700 border-zinc-200"
                            }`}
                          >
                            {t.name}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
              {addError && <p className="text-xs font-semibold text-rose-600">{addError}</p>}
              <button
                type="submit"
                disabled={savingStaff}
                className="w-full py-3 rounded-xl bg-[#E46254] hover:bg-[#d55446] text-white text-sm font-semibold cursor-pointer disabled:opacity-50"
              >
                {savingStaff ? "Adding..." : "Save Staff Member"}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
