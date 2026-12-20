"use client";

import React, { useState, useEffect } from "react";
import { 
  KeyRound, Copy, Check, Loader2, Plus, 
  Eye, EyeOff, Smartphone, Users, 
  Trash2, X, AlertCircle, Pencil, Phone, RotateCcw
} from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import {
  extractPatternToken,
  formatRestaurantCode,
  loadRestaurantStaffRoster,
  mergePatternTokens,
  resolveOwnerSessionAndRestaurant,
} from "@/utils/adminConfig";

export interface StaffRecord {
  id: string;
  name: string;
  role: 'CAPTAIN' | 'WAITER' | 'STEWARD' | 'CHEF' | 'MANAGER';
  phone?: string;
  assigned_tables: string[]; // ['ALL'] or specific table names e.g. ['Table 01', 'Table 02']
  created_at: string;
}

export default function StaffsDashboardPage() {
  const supabase = createClient();

  // Restaurant details & Security
  const [restaurantId, setRestaurantId] = useState<string>('');
  const [restaurantCode, setRestaurantCode] = useState<string>('');
  const [restaurantName, setRestaurantName] = useState<string>('');
  const [staffPin, setStaffPin] = useState<string>('1234');
  const [isEditingPin, setIsEditingPin] = useState(false);
  const [pinDraft, setPinDraft] = useState('');
  const [savingPin, setSavingPin] = useState(false);
  const [showCode, setShowCode] = useState(true);
  const [showPin, setShowPin] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  // Available Tables
  const [availableTables, setAvailableTables] = useState<string[]>([]);

  // Staff List State
  const [staffList, setStaffList] = useState<StaffRecord[]>([]);
  const [editingStaff, setEditingStaff] = useState<StaffRecord | null>(null);

  // Add / Edit Staff Modal State
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [newStaff, setNewStaff] = useState({
    name: '',
    role: 'CAPTAIN' as StaffRecord['role'],
    phone: '',
    tableSelection: 'ALL' as 'ALL' | 'CUSTOM',
    selectedTables: [] as string[],
  });
  const [submittingStaff, setSubmittingStaff] = useState(false);
  const [addError, setAddError] = useState('');

  // Delete State
  const [staffToDelete, setStaffToDelete] = useState<StaffRecord | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [pinError, setPinError] = useState('');

  // Copy Feedback
  const [copiedField, setCopiedField] = useState<string | null>(null);

  useEffect(() => {
    loadData();
  }, []);

  const loadData = async () => {
    try {
      setLoading(true);
      setLoadError('');
      const { restaurantId: resolvedRestId, restaurant: resolvedRest } =
        await resolveOwnerSessionAndRestaurant(supabase);

      if (!resolvedRestId) {
        setLoadError('Could not detect your restaurant session. Please sign in or refresh.');
        return;
      }

      const restId = resolvedRestId;
      setRestaurantId(restId);

      // 1. Restaurant credentials (from resolved session or fresh query)
      let restData = resolvedRest;
      if (!restData) {
        const { data: fetchedRest } = await supabase
          .from('restaurants')
          .select('id, name, slug, bg_pattern')
          .eq('id', restId)
          .maybeSingle();
        restData = fetchedRest;
      }

      if (restData) {
        if (restData.name) setRestaurantName(restData.name);

        const existingCode = extractPatternToken(restData.bg_pattern, 'CODE');
        const computedCode = formatRestaurantCode(restId, restData.bg_pattern);
        setRestaurantCode(computedCode);

        // Extract exact PIN token (never matching POS_PIN:)
        const tokenPin = extractPatternToken(restData.bg_pattern, 'PIN');
        let currentPin = tokenPin || '1234';
        if (!tokenPin) {
          const savedLocalPin = localStorage.getItem(`tabletapy_staff_pin_${restId}`);
          if (savedLocalPin) currentPin = savedLocalPin;
        }
        setStaffPin(currentPin);

        // Persist CODE token into Supabase if missing so Captain login lookup finds it immediately
        if (!existingCode && computedCode) {
          const patchedPattern = mergePatternTokens(restData.bg_pattern, {
            CODE: computedCode,
            ...(tokenPin ? {} : { PIN: currentPin }),
          });
          void supabase
            .from('restaurants')
            .update({ bg_pattern: patchedPattern })
            .eq('id', restId);
        }
      } else {
        setRestaurantCode(formatRestaurantCode(restId));
      }

      // 2. Fetch tables for restaurant
      const { data: locData } = await supabase
        .from('locations')
        .select('name')
        .eq('restaurant_id', restId)
        .order('name', { ascending: true });

      if (locData && locData.length > 0) {
        setAvailableTables(locData.map((l: any) => l.name));
      } else {
        setAvailableTables([]);
      }

      // 3. Fetch Staff roster from unified loader (includes legacy restaurant_id: null records!)
      const roster = await loadRestaurantStaffRoster(supabase, restId);
      setStaffList(roster.map((r) => ({ ...r, created_at: r.created_at || new Date().toISOString() })));
    } catch (err: any) {
      console.error("Error loading credentials:", err);
      setLoadError(err?.message || 'Failed to load staff roster.');
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = (text: string, fieldName: string) => {
    navigator.clipboard.writeText(text);
    setCopiedField(fieldName);
    setTimeout(() => setCopiedField(null), 2000);
  };

  const handleUpdatePin = async () => {
    setPinError('');
    if (pinDraft.length !== 4 || isNaN(Number(pinDraft))) {
      setPinError("PIN must be exactly 4 digits.");
      return;
    }
    if (!restaurantId) {
      setPinError("Restaurant session not loaded. Please refresh and try again.");
      return;
    }

    try {
      setSavingPin(true);
      const { data: latestRest } = await supabase
        .from('restaurants')
        .select('bg_pattern')
        .eq('id', restaurantId)
        .maybeSingle();
      const newPattern = mergePatternTokens(latestRest?.bg_pattern, {
        CODE: restaurantCode,
        PIN: pinDraft,
      });
      const { error } = await supabase
        .from('restaurants')
        .update({ bg_pattern: newPattern })
        .eq('id', restaurantId);

      if (error) {
        setPinError(error.message || "Failed to update PIN in cloud database. Existing PIN remains active.");
        return;
      }

      setStaffPin(pinDraft);
      localStorage.setItem(`tabletapy_staff_pin_${restaurantId}`, pinDraft);
      setIsEditingPin(false);
    } catch (err: any) {
      setPinError(err?.message || "Failed to update PIN. Existing PIN remains active.");
    } finally {
      setSavingPin(false);
    }
  };

  // Toggle Table in Add Staff Form
  const handleToggleTable = (table: string) => {
    if (newStaff.selectedTables.includes(table)) {
      setNewStaff({
        ...newStaff,
        selectedTables: newStaff.selectedTables.filter(t => t !== table)
      });
    } else {
      setNewStaff({
        ...newStaff,
        selectedTables: [...newStaff.selectedTables, table]
      });
    }
  };

  const openAddStaffModal = () => {
    setEditingStaff(null);
    setAddError('');
    setNewStaff({
      name: '',
      role: 'CAPTAIN',
      phone: '',
      tableSelection: 'ALL',
      selectedTables: [],
    });
    setIsAddModalOpen(true);
  };

  const openEditStaffModal = (staff: StaffRecord) => {
    setEditingStaff(staff);
    setAddError('');
    const isAll = !staff.assigned_tables || staff.assigned_tables.length === 0 || staff.assigned_tables.includes('ALL');
    setNewStaff({
      name: staff.name,
      role: staff.role,
      phone: staff.phone || '',
      tableSelection: isAll ? 'ALL' : 'CUSTOM',
      selectedTables: isAll ? [] : staff.assigned_tables,
    });
    setIsAddModalOpen(true);
  };

  // Add or Update Staff Member
  const handleAddStaffSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddError('');

    if (newStaff.phone && newStaff.phone.length < 10) {
      setAddError('Mobile number must be at least 10 digits.');
      return;
    }

    if (!newStaff.name.trim()) {
      setAddError('Staff name is required.');
      return;
    }

    if (!restaurantId) {
      setAddError('Restaurant session not found. Please reload and try again.');
      return;
    }

    const assigned = newStaff.tableSelection === 'ALL' || newStaff.selectedTables.length === 0
      ? ['ALL']
      : newStaff.selectedTables;

    try {
      setSubmittingStaff(true);

      if (editingStaff) {
        const updatedPayload: StaffRecord & { restaurant_id?: string } = {
          id: editingStaff.id,
          name: newStaff.name.trim(),
          role: newStaff.role,
          phone: newStaff.phone.trim() || undefined,
          assigned_tables: assigned,
          created_at: editingStaff.created_at || new Date().toISOString(),
          restaurant_id: restaurantId,
        };

        if (!String(editingStaff.id).startsWith('stf_')) {
          const { error: updateErr } = await supabase
            .from('inventory_items')
            .update({
              restaurant_id: restaurantId,
              name: `STAFF:${JSON.stringify(updatedPayload)}`,
            })
            .eq('id', editingStaff.id);

          if (updateErr) {
            setAddError(updateErr.message || 'Failed to update staff member.');
            return;
          }
        }

        const updatedList = staffList.map((s) => (s.id === editingStaff.id ? updatedPayload : s));
        setStaffList(updatedList);
        localStorage.setItem(`tabletapy_custom_staff_${restaurantId}`, JSON.stringify(updatedList));
        setEditingStaff(null);
        setIsAddModalOpen(false);
        return;
      }

      const newId = `stf_${Date.now()}`;
      const payload: StaffRecord & { restaurant_id?: string } = {
        id: newId,
        name: newStaff.name.trim(),
        role: newStaff.role,
        phone: newStaff.phone.trim() || undefined,
        assigned_tables: assigned,
        created_at: new Date().toISOString(),
        restaurant_id: restaurantId,
      };

      const { data: dbItem, error: insertError } = await supabase
        .from('inventory_items')
        .insert([{
          restaurant_id: restaurantId,
          name: `STAFF:${JSON.stringify(payload)}`,
          category: 'STAFF_ROSTER',
          stock: 1,
          threshold: 0,
          storage_unit: 'person',
          vendor_unit: 'staff',
          vendor_to_storage: 1,
          cost_per_vendor_unit: 0,
          price_last_month: 0,
          recipe_unit: 'person'
        }])
        .select()
        .maybeSingle();

      if (insertError || !dbItem) {
        setAddError(insertError?.message || 'Failed to save staff member to database. Please try again.');
        return;
      }

      const savedRecord = { ...payload, id: dbItem.id };
      const updatedList = [savedRecord, ...staffList];
      setStaffList(updatedList);
      localStorage.setItem(`tabletapy_custom_staff_${restaurantId}`, JSON.stringify(updatedList));

      setNewStaff({
        name: '',
        role: 'CAPTAIN',
        phone: '',
        tableSelection: 'ALL',
        selectedTables: []
      });
      setIsAddModalOpen(false);
    } catch (err: any) {
      setAddError(err.message || 'Failed to save staff member.');
    } finally {
      setSubmittingStaff(false);
    }
  };

  // Delete Staff Member
  const handleDeleteStaff = async () => {
    if (!staffToDelete) return;
    setDeleteError('');

    try {
      setIsDeleting(true);
      if (staffToDelete.id && !staffToDelete.id.startsWith('stf_')) {
        const { error: deleteErr } = await supabase
          .from('inventory_items')
          .delete()
          .eq('id', staffToDelete.id);

        if (deleteErr) {
          setDeleteError(deleteErr.message || 'Failed to remove staff from database. Please try again.');
          return;
        }
      }

      const updated = staffList.filter(s => s.id !== staffToDelete.id);
      setStaffList(updated);
      if (restaurantId) {
        localStorage.setItem(`tabletapy_custom_staff_${restaurantId}`, JSON.stringify(updated));
      }
      setStaffToDelete(null);
    } catch (err: any) {
      setDeleteError(err?.message || 'Failed to remove staff member.');
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="w-full min-h-screen bg-white text-zinc-900 font-sans">
      
      {/* ─── Full-Width Header Bar ────────────────────────── */}
      <div className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-zinc-200/80 px-6 md:px-10 py-4 flex items-center justify-between">
        <div>
          <h1 className="text-[18px] font-bold text-zinc-900 tracking-tight">Staff Terminal Access</h1>
          <p className="text-[13px] text-zinc-400 mt-0.5">
            Floor credentials and login details for {restaurantName || 'your restaurant'}
          </p>
        </div>

        <button
          onClick={openAddStaffModal}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#E46254] hover:bg-[#d04e41] text-white text-[13px] font-semibold transition-all shadow-2xs cursor-pointer"
        >
          <Plus size={15} />
          <span>Add Staff</span>
        </button>
      </div>

      <div className="px-6 md:px-10 pt-6 pb-20">
      {loadError && (
        <div className="mb-6 rounded-2xl bg-rose-50 border border-rose-200 px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-rose-800 text-[12.5px] font-medium">
            <AlertCircle size={15} className="shrink-0" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={loadData}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-rose-200 text-rose-700 text-[11.5px] font-semibold hover:bg-rose-100/60 cursor-pointer shrink-0"
          >
            <RotateCcw size={12} />
            <span>Retry</span>
          </button>
        </div>
      )}

      {/* ─── 3-Step Guide Across Full Horizontal Space ────── */}
      <div className="mb-6 rounded-2xl bg-[#E46254]/5 border border-[#E46254]/15 p-5">
        <div className="flex items-center gap-2 mb-3">
          <div className="w-6 h-6 rounded-lg bg-[#E46254]/15 text-[#E46254] flex items-center justify-center">
            <Smartphone size={14} />
          </div>
          <span className="text-[13px] font-bold text-zinc-900">How floor staff access the terminal:</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="bg-white rounded-xl p-3.5 border border-[#E46254]/15 flex items-start gap-3">
            <span className="w-6 h-6 rounded-full bg-[#E46254]/10 text-[#E46254] text-[12px] font-bold flex items-center justify-center shrink-0">1</span>
            <div>
              <p className="text-[12px] font-bold text-zinc-900">Visit Terminal URL</p>
              <p className="text-[11.5px] text-zinc-500 mt-0.5">
                Open <span className="font-mono font-semibold text-[#E46254]">captain.tabletapy.online</span> on floor devices or mobile phones
              </p>
            </div>
          </div>

          <div className="bg-white rounded-xl p-3.5 border border-[#E46254]/15 flex items-start gap-3">
            <span className="w-6 h-6 rounded-full bg-[#E46254]/10 text-[#E46254] text-[12px] font-bold flex items-center justify-center shrink-0">2</span>
            <div>
              <p className="text-[12px] font-bold text-zinc-900">Enter Credentials</p>
              <p className="text-[11.5px] text-zinc-500 mt-0.5">Type your 5-character Restaurant ID and 4-digit PIN</p>
            </div>
          </div>

          <div className="bg-white rounded-xl p-3.5 border border-[#E46254]/15 flex items-start gap-3">
            <span className="w-6 h-6 rounded-full bg-[#E46254]/10 text-[#E46254] text-[12px] font-bold flex items-center justify-center shrink-0">3</span>
            <div>
              <p className="text-[12px] font-bold text-zinc-900">Select Name & Fire Orders</p>
              <p className="text-[11.5px] text-zinc-500 mt-0.5">Tap own staff identity to start taking table orders</p>
            </div>
          </div>
        </div>
      </div>

      {/* ─── Full-Width Credentials Cards Grid ────────────── */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-8">
        
        {/* Restaurant Floor ID */}
        <div className="rounded-2xl border border-zinc-200/90 p-5 bg-white flex items-center justify-between shadow-2xs hover:border-zinc-300 transition-colors">
          <div>
            <div className="flex items-center gap-2 mb-1.5">
              <span className="text-[11px] font-bold text-zinc-400 uppercase tracking-wider">
                Restaurant Floor ID
              </span>
              <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-[#E46254]/10 text-[#E46254]">
                5-Character Code
              </span>
            </div>
            <div className="flex items-baseline gap-3">
              {loading ? (
                <Loader2 size={18} className="animate-spin text-[#E46254]" />
              ) : (
                <span className="text-[26px] font-black font-mono text-zinc-900 tracking-wider">
                  {restaurantCode ? (showCode ? restaurantCode : '•••••') : 'Not loaded'}
                </span>
              )}
              {restaurantCode && (
                <button
                  type="button"
                  onClick={() => setShowCode((v) => !v)}
                  className="p-1 text-zinc-400 hover:text-zinc-700 cursor-pointer transition-colors"
                  title={showCode ? "Hide Restaurant ID" : "Show Restaurant ID"}
                >
                  {showCode ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              )}
              <span className="text-[12px] text-zinc-400">Share this ID with floor staff</span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => handleCopy(restaurantCode, 'code')}
            disabled={loading || !restaurantCode}
            className="p-2.5 rounded-xl hover:bg-zinc-100 text-zinc-500 hover:text-zinc-900 transition-colors border border-zinc-200/80 cursor-pointer disabled:opacity-40"
            title="Copy Restaurant ID"
          >
            {copiedField === 'code' ? <Check size={16} className="text-emerald-600" /> : <Copy size={16} />}
          </button>
        </div>

        {/* Terminal Access PIN */}
        <div className="rounded-2xl border border-zinc-200/90 p-5 bg-white flex items-center justify-between shadow-2xs hover:border-zinc-300 transition-colors">
          <div>
            <div className="flex items-center gap-2 mb-1.5">
              <span className="text-[11px] font-bold text-zinc-400 uppercase tracking-wider">
                Terminal Access PIN
              </span>
              <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200/60">
                4-Digit Security
              </span>
            </div>

            {isEditingPin ? (
              <div className="space-y-1.5 mt-1">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    maxLength={4}
                    value={pinDraft}
                    onChange={(e) => {
                      setPinError('');
                      setPinDraft(e.target.value.replace(/\D/g, ''));
                    }}
                    placeholder="1234"
                    className="w-20 px-3 py-1 text-base font-mono font-bold border border-[#E46254] rounded-lg focus:outline-hidden text-center bg-white"
                  />
                  <button
                    disabled={savingPin}
                    onClick={handleUpdatePin}
                    className="px-3 py-1 bg-[#E46254] text-white text-[12px] font-bold rounded-lg hover:bg-[#d04e41] disabled:opacity-50 cursor-pointer transition-colors"
                  >
                    {savingPin ? <Loader2 size={12} className="animate-spin" /> : 'Save'}
                  </button>
                  <button
                    onClick={() => {
                      setPinError('');
                      setIsEditingPin(false);
                    }}
                    className="px-2 py-1 text-zinc-400 text-[12px] hover:text-zinc-700 cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
                {pinError && (
                  <p className="text-[11px] font-medium text-red-600">{pinError}</p>
                )}
              </div>
            ) : (
              <div className="flex items-baseline gap-3">
                <span className="text-[26px] font-black font-mono text-zinc-900 tracking-widest">
                  {showPin ? staffPin : '••••'}
                </span>
                <button
                  onClick={() => setShowPin(!showPin)}
                  className="p-1 text-zinc-400 hover:text-zinc-700 cursor-pointer transition-colors"
                  title={showPin ? "Hide PIN" : "Show PIN"}
                >
                  {showPin ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
                <button
                  onClick={() => {
                    setPinDraft(staffPin);
                    setIsEditingPin(true);
                  }}
                  className="text-[12px] text-[#E46254] hover:underline font-bold cursor-pointer"
                >
                  Change PIN
                </button>
              </div>
            )}
          </div>

          <button
            onClick={() => handleCopy(staffPin, 'pin')}
            className="p-2.5 rounded-xl hover:bg-zinc-100 text-zinc-500 hover:text-zinc-900 transition-colors border border-zinc-200/80 cursor-pointer"
            title="Copy PIN"
          >
            {copiedField === 'pin' ? <Check size={16} className="text-emerald-600" /> : <Copy size={16} />}
          </button>
        </div>

      </div>

      {/* ─── Active Staff Section (Always Visible with Clear Details) ─────────── */}
      <div className="rounded-2xl border border-zinc-200/90 bg-white overflow-hidden shadow-2xs">
        <div className="px-5 py-3.5 border-b border-zinc-100 flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <Users size={15} className="text-[#E46254]" />
            <h3 className="text-[13.5px] font-bold text-zinc-900">Floor Staff Roster</h3>
            <span className="px-2 py-0.5 bg-zinc-100 text-zinc-700 text-[11px] font-bold rounded-full tabular-nums">
              {staffList.length}
            </span>
          </div>
          <p className="text-[11.5px] text-zinc-400">Visible to staff on captain.tabletapy.online after ID + PIN login</p>
        </div>

        {loading ? (
          <div className="py-12 flex items-center justify-center gap-2 text-zinc-400 text-xs">
            <Loader2 size={16} className="animate-spin text-[#E46254]" />
            <span>Loading floor staff...</span>
          </div>
        ) : staffList.length === 0 ? (
          <div className="py-12 px-6 text-center space-y-2.5">
            <div className="w-10 h-10 rounded-full bg-zinc-100 text-zinc-400 flex items-center justify-center mx-auto">
              <Users size={18} />
            </div>
            <div>
              <p className="text-[13.5px] font-bold text-zinc-800">No floor staff added yet</p>
              <p className="text-[12px] text-zinc-400 mt-0.5 max-w-sm mx-auto">
                Add Captains, Waiters, or Managers so they can select their profile and see assigned tables on the Captain app.
              </p>
            </div>
            <button
              type="button"
              onClick={openAddStaffModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-[12px] font-semibold cursor-pointer transition-colors"
            >
              <Plus size={14} />
              <span>Add First Staff Member</span>
            </button>
          </div>
        ) : (
          <div className="divide-y divide-zinc-100">
            {staffList.map(staff => (
              <div key={staff.id} className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-zinc-50/60 transition-colors">
                <div className="flex items-start sm:items-center gap-3.5 min-w-0">
                  <div className="w-9 h-9 rounded-full bg-[#E46254]/10 text-[#E46254] font-bold text-[13px] flex items-center justify-center shrink-0">
                    {staff.name.slice(0, 1).toUpperCase()}
                  </div>
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[13.5px] font-bold text-zinc-900">{staff.name}</span>
                      <span className="px-2 py-0.5 text-[10px] font-bold rounded-md bg-zinc-100 text-zinc-700 border border-zinc-200/70">
                        {staff.role}
                      </span>
                      {staff.phone && (
                        <span className="inline-flex items-center gap-1 text-[11.5px] font-mono text-zinc-500">
                          <Phone size={10.5} className="text-zinc-400" />
                          <span>{staff.phone}</span>
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 flex-wrap text-[11px] text-zinc-500">
                      <span>Tables:</span>
                      {staff.assigned_tables && staff.assigned_tables.includes('ALL') ? (
                        <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200/60 font-semibold">
                          All Tables
                        </span>
                      ) : (
                        (staff.assigned_tables || []).map((tbl) => (
                          <span
                            key={tbl}
                            className="px-2 py-0.5 rounded-md bg-zinc-100 text-zinc-700 border border-zinc-200/70 font-medium"
                          >
                            {tbl}
                          </span>
                        ))
                      )}
                      {staff.created_at && (
                        <span className="text-zinc-400 pl-1">
                          · Added {new Date(staff.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => openEditStaffModal(staff)}
                    className="p-1.5 text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 rounded-lg transition-colors cursor-pointer"
                    title="Edit staff details"
                  >
                    <Pencil size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setStaffToDelete(staff)}
                    className="p-1.5 text-zinc-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                    title="Remove staff"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      </div>

      {/* ─── Modal: Add / Edit Staff Member ────────────────────────── */}
      {isAddModalOpen && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-2xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl border border-zinc-200 overflow-hidden animate-in zoom-in-95 duration-150">
            
            <div className="px-5 pt-5 pb-3.5 border-b border-zinc-100 flex items-center justify-between">
              <div>
                <h3 className="text-[15px] font-bold text-zinc-900">
                  {editingStaff ? 'Edit Floor Staff Member' : 'Add Floor Staff Member'}
                </h3>
                <p className="text-[11.5px] text-zinc-400 mt-0.5">They will appear on the captain terminal for taking orders</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingStaff(null);
                  setIsAddModalOpen(false);
                }}
                className="p-1 rounded-lg text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleAddStaffSubmit} className="p-5 space-y-4">
              {addError && (
                <div className="p-2.5 bg-red-50 border border-red-200 text-red-700 text-[12px] font-medium rounded-xl flex items-center gap-2">
                  <AlertCircle size={14} className="shrink-0" />
                  <span>{addError}</span>
                </div>
              )}

              {/* Staff Name */}
              <div>
                <label className="block text-[11px] font-bold text-zinc-600 uppercase tracking-wide mb-1.5">
                  Staff Name <span className="text-[#E46254]">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={newStaff.name}
                  onChange={(e) => setNewStaff({ ...newStaff, name: e.target.value })}
                  placeholder="e.g. Ramesh Sharma"
                  className="w-full px-3.5 py-2 text-[13px] bg-white border border-zinc-200 rounded-xl focus:outline-hidden focus:border-[#E46254]"
                />
              </div>

              {/* Mobile Number */}
              <div>
                <label className="block text-[11px] font-bold text-zinc-600 uppercase tracking-wide mb-1.5">
                  Mobile Number (Optional)
                </label>
                <input
                  type="tel"
                  value={newStaff.phone}
                  onChange={(e) => setNewStaff({ ...newStaff, phone: e.target.value.replace(/\D/g, '').slice(0, 10) })}
                  placeholder="10-digit mobile number"
                  maxLength={10}
                  className="w-full px-3.5 py-2 text-[13px] bg-white border border-zinc-200 rounded-xl focus:outline-hidden focus:border-[#E46254] font-mono tracking-widest"
                />
              </div>

              {/* Role */}
              <div>
                <label className="block text-[11px] font-bold text-zinc-600 uppercase tracking-wide mb-1.5">
                  Designation / Role
                </label>
                <select
                  value={newStaff.role}
                  onChange={(e) => setNewStaff({ ...newStaff, role: e.target.value as StaffRecord['role'] })}
                  className="w-full px-3.5 py-2 text-[13px] bg-white border border-zinc-200 rounded-xl focus:outline-hidden focus:border-[#E46254]"
                >
                  <option value="CAPTAIN">Captain (Floor Lead & Orders)</option>
                  <option value="WAITER">Waiter (Order Taker)</option>
                  <option value="STEWARD">Steward (Table Servicing)</option>
                  <option value="CHEF">Chef (Kitchen Lead)</option>
                  <option value="MANAGER">Manager on Duty</option>
                </select>
              </div>

              {/* Tables Handled / Prioritized */}
              <div>
                <label className="block text-[11px] font-bold text-zinc-600 uppercase tracking-wide mb-1.5">
                  Tables Under Staff / Handled
                </label>
                
                {/* Radio: ALL vs Custom */}
                <div className="flex items-center gap-2 mb-2.5">
                  <button
                    type="button"
                    onClick={() => setNewStaff({ ...newStaff, tableSelection: 'ALL', selectedTables: [] })}
                    className={`flex-1 py-1.5 px-3 rounded-lg text-[12px] font-bold border transition-all cursor-pointer ${
                      newStaff.tableSelection === 'ALL'
                        ? 'bg-[#E46254]/10 text-[#E46254] border-[#E46254]/30 shadow-2xs'
                        : 'bg-zinc-50 text-zinc-600 border-zinc-200 hover:bg-zinc-100'
                    }`}
                  >
                    All Tables (Entire Floor)
                  </button>
                  <button
                    type="button"
                    onClick={() => setNewStaff({ ...newStaff, tableSelection: 'CUSTOM' })}
                    className={`flex-1 py-1.5 px-3 rounded-lg text-[12px] font-bold border transition-all cursor-pointer ${
                      newStaff.tableSelection === 'CUSTOM'
                        ? 'bg-[#E46254]/10 text-[#E46254] border-[#E46254]/30 shadow-2xs'
                        : 'bg-zinc-50 text-zinc-600 border-zinc-200 hover:bg-zinc-100'
                    }`}
                  >
                    Specific Tables
                  </button>
                </div>

                {/* Specific Tables Pill Picker */}
                {newStaff.tableSelection === 'CUSTOM' && (
                  <div className="p-3 bg-zinc-50/70 border border-zinc-200/80 rounded-xl">
                    <p className="text-[11px] text-zinc-400 mb-2">Tap tables assigned to this staff member:</p>
                    {availableTables.length === 0 ? (
                      <p className="text-[11.5px] text-zinc-500">
                        No dining tables configured yet. Add tables in Locations or choose All Tables.
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto">
                        {availableTables.map(tName => {
                          const isSelected = newStaff.selectedTables.includes(tName);
                          return (
                            <button
                              key={tName}
                              type="button"
                              onClick={() => handleToggleTable(tName)}
                              className={`px-2.5 py-1 rounded-lg text-[11.5px] font-semibold border transition-all cursor-pointer ${
                                isSelected
                                  ? 'bg-[#E46254] text-white border-[#E46254]'
                                  : 'bg-white text-zinc-700 border-zinc-200 hover:border-zinc-300'
                              }`}
                            >
                              {isSelected ? `✓ ${tName}` : tName}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Form Footer */}
              <div className="pt-2 flex items-center justify-end gap-2 border-t border-zinc-100">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  className="px-3.5 py-2 text-[12px] font-semibold text-zinc-500 hover:bg-zinc-100 rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingStaff}
                  className="px-4 py-2 bg-[#E46254] hover:bg-[#d04e41] text-white text-[12px] font-bold rounded-xl transition-all cursor-pointer shadow-2xs disabled:opacity-50 flex items-center gap-1.5"
                >
                  {submittingStaff ? <Loader2 size={13} className="animate-spin" /> : null}
                  {editingStaff ? 'Save Changes' : 'Confirm & Add'}
                </button>
              </div>

            </form>
          </div>
        </div>
      )}

      {/* ─── Modal: Delete Staff Confirmation ───────────────── */}
      {staffToDelete && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-2xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl w-full max-w-xs p-4 shadow-xl border border-zinc-200 text-center animate-in zoom-in-95">
            <h3 className="text-sm font-bold text-zinc-900 mb-1">Remove Staff Member?</h3>
            <p className="text-[11.5px] text-zinc-500 mb-4">
              Remove <span className="font-bold text-zinc-800">{staffToDelete.name}</span> from the floor roster?
            </p>
            {deleteError && (
              <p className="text-[11px] font-medium text-red-600 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1.5 mb-3">
                {deleteError}
              </p>
            )}
            <div className="flex gap-2 justify-center">
              <button
                onClick={() => {
                  setDeleteError('');
                  setStaffToDelete(null);
                }}
                className="px-3 py-1.5 text-[11px] font-semibold text-zinc-500 hover:bg-zinc-100 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                disabled={isDeleting}
                onClick={handleDeleteStaff}
                className="px-4 py-1.5 bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold rounded-lg transition-colors cursor-pointer shadow-2xs disabled:opacity-50"
              >
                {isDeleting ? 'Removing...' : 'Remove'}
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
