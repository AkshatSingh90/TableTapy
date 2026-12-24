"use client";

import React, { useEffect, useState } from "react";
import { createClient } from "@/utils/supabase/client";
import { getCanonicalRestaurantId } from "@/lib/localSqliteStore";
import { patchRestaurantBgConfig } from "@/utils/adminConfig";
import { showDashboardAlert } from "@/utils/toastAlert";
import { CalendarClock, Check, Loader2, Phone, Plus, Trash2, Users, X } from "lucide-react";

interface ReservationEntry {
  id: string;
  guestName: string;
  phone: string;
  partySize: number;
  timeSlot: string;
  tablePref: string;
  notes?: string;
  status: "WAITING" | "CONFIRMED" | "SEATED" | "CANCELLED";
  createdAt: string;
}

const STORAGE_PREFIX = "tabletapy_reservations_v1_";

export default function ReservationsPage() {
  const supabase = createClient();
  const [restaurantId, setRestaurantId] = useState("");
  const [loading, setLoading] = useState(true);
  const [entries, setEntries] = useState<ReservationEntry[]>([]);
  const [filterStatus, setFilterStatus] = useState<"ACTIVE" | "ALL" | "SEATED">("ACTIVE");
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    guestName: "",
    phone: "",
    partySize: "2",
    timeSlot: "",
    tablePref: "",
    notes: "",
  });

  useEffect(() => {
    const load = async () => {
      const restId = await getCanonicalRestaurantId(supabase);
      if (restId) {
        setRestaurantId(restId);
        try {
          const rawLocal = localStorage.getItem(`${STORAGE_PREFIX}${restId}`);
          if (rawLocal) setEntries(JSON.parse(rawLocal));
        } catch {}
        try {
          const { data } = await supabase
            .from("restaurants")
            .select("bg_image")
            .eq("id", restId)
            .maybeSingle();
          if (data?.bg_image) {
            const parsed = typeof data.bg_image === "string" ? JSON.parse(data.bg_image) : data.bg_image;
            if (Array.isArray(parsed?.reservations)) {
              setEntries(parsed.reservations);
              localStorage.setItem(`${STORAGE_PREFIX}${restId}`, JSON.stringify(parsed.reservations));
            }
          }
        } catch {}
      }
      setLoading(false);
    };
    load();
  }, []);

  const persistList = async (nextList: ReservationEntry[]) => {
    setEntries(nextList);
    if (!restaurantId) return;
    try {
      localStorage.setItem(`${STORAGE_PREFIX}${restaurantId}`, JSON.stringify(nextList));
    } catch {}
    await patchRestaurantBgConfig(supabase, restaurantId, {
      reservations: nextList.slice(0, 120),
    });
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.guestName.trim()) return;
    setSaving(true);
    const created: ReservationEntry = {
      id: `res_${Date.now()}`,
      guestName: form.guestName.trim(),
      phone: form.phone.trim(),
      partySize: Math.max(1, Math.min(30, parseInt(form.partySize, 10) || 2)),
      timeSlot: form.timeSlot.trim() || new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      tablePref: form.tablePref.trim(),
      notes: form.notes.trim(),
      status: "CONFIRMED",
      createdAt: new Date().toISOString(),
    };
    await persistList([created, ...entries]);
    setSaving(false);
    setModalOpen(false);
    setForm({ guestName: "", phone: "", partySize: "2", timeSlot: "", tablePref: "", notes: "" });
    showDashboardAlert(`Added reservation for ${created.guestName}`, "success");
  };

  const updateStatus = async (id: string, status: ReservationEntry["status"]) => {
    const next = entries.map((r) => (r.id === id ? { ...r, status } : r));
    await persistList(next);
  };

  const visibleEntries = entries.filter((e) => {
    if (filterStatus === "ACTIVE") return e.status === "CONFIRMED" || e.status === "WAITING";
    if (filterStatus === "SEATED") return e.status === "SEATED";
    return true;
  });

  if (loading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center text-zinc-400">
        <Loader2 className="animate-spin" size={24} />
      </div>
    );
  }

  return (
    <div className="p-5 sm:p-8 max-w-5xl mx-auto space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-zinc-900 tracking-tight flex items-center gap-2">
            <CalendarClock size={18} className="text-[#E46254]" />
            <span>Reservations &amp; Waitlist</span>
          </h1>
          <p className="text-xs text-zinc-500 mt-0.5">
            Track upcoming bookings and walk-in party queues cleanly from the floor.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex p-1 rounded-xl bg-white border border-zinc-200">
            {(["ACTIVE", "SEATED", "ALL"] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setFilterStatus(tab)}
                className={`px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer ${
                  filterStatus === tab ? "bg-zinc-900 text-white" : "text-zinc-500 hover:text-zinc-900"
                }`}
              >
                {tab === "ACTIVE" ? "Upcoming" : tab === "SEATED" ? "Seated" : "All"}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="px-4 py-2 rounded-xl bg-[#E46254] hover:bg-[#d55446] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Plus size={14} />
            <span>Add Booking</span>
          </button>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-zinc-200/80 overflow-hidden shadow-2xs">
        {visibleEntries.length === 0 ? (
          <div className="p-12 text-center text-sm text-zinc-500">
            No bookings in this view. Click <strong>Add Booking</strong> to queue a reservation or walk-in party.
          </div>
        ) : (
          <div className="divide-y divide-zinc-100">
            {visibleEntries.map((r) => (
              <div key={r.id} className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-zinc-50/50">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-zinc-900">{r.guestName}</span>
                    <span className="px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-700 text-[11px] font-semibold flex items-center gap-1">
                      <Users size={11} /> {r.partySize}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-[#E46254]/10 text-[#E46254] text-[11px] font-semibold">
                      {r.timeSlot}
                    </span>
                    {r.tablePref && (
                      <span className="text-[11px] font-medium text-zinc-500">Pref: {r.tablePref}</span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 text-xs text-zinc-500">
                    {r.phone && (
                      <span className="flex items-center gap-1">
                        <Phone size={11} /> {r.phone}
                      </span>
                    )}
                    {r.notes && <span className="italic">{r.notes}</span>}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {r.status !== "SEATED" && r.status !== "CANCELLED" && (
                    <button
                      type="button"
                      onClick={() => updateStatus(r.id, "SEATED")}
                      className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <Check size={12} /> Seat Party
                    </button>
                  )}
                  <span
                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
                      r.status === "SEATED"
                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                        : r.status === "CANCELLED"
                        ? "bg-zinc-100 text-zinc-500 border-zinc-200"
                        : "bg-amber-50 text-amber-800 border-amber-200"
                    }`}
                  >
                    {r.status}
                  </span>
                  <button
                    type="button"
                    onClick={() => persistList(entries.filter((x) => x.id !== r.id))}
                    className="p-1.5 rounded-lg text-zinc-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                    title="Remove entry"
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
        <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleAdd}
            className="w-full max-w-md bg-white rounded-3xl border border-zinc-200 p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-zinc-900">New Reservation / Waitlist</h3>
              <button type="button" onClick={() => setModalOpen(false)} className="p-1 rounded-lg hover:bg-zinc-100 text-zinc-400">
                <X size={16} />
              </button>
            </div>
            <div className="space-y-3">
              <input
                required
                value={form.guestName}
                onChange={(e) => setForm((s) => ({ ...s, guestName: e.target.value }))}
                placeholder="Guest Name *"
                className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm outline-none focus:border-[#E46254]"
              />
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  value={form.phone}
                  onChange={(e) => setForm((s) => ({ ...s, phone: e.target.value }))}
                  placeholder="Phone (10 digits)"
                  className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-xs outline-none focus:border-[#E46254]"
                />
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={form.partySize}
                  onChange={(e) => setForm((s) => ({ ...s, partySize: e.target.value }))}
                  placeholder="Guests"
                  className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-xs outline-none focus:border-[#E46254]"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  value={form.timeSlot}
                  onChange={(e) => setForm((s) => ({ ...s, timeSlot: e.target.value }))}
                  placeholder="Time (e.g. 8:30 PM)"
                  className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-xs outline-none focus:border-[#E46254]"
                />
                <input
                  value={form.tablePref}
                  onChange={(e) => setForm((s) => ({ ...s, tablePref: e.target.value }))}
                  placeholder="Zone / Table Pref"
                  className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-xs outline-none focus:border-[#E46254]"
                />
              </div>
              <input
                value={form.notes}
                onChange={(e) => setForm((s) => ({ ...s, notes: e.target.value }))}
                placeholder="Notes (Birthday, High Chair, Window...)"
                className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-xs outline-none focus:border-[#E46254]"
              />
            </div>
            <button
              type="submit"
              disabled={saving}
              className="w-full py-2.5 rounded-xl bg-[#E46254] hover:bg-[#d55446] text-white text-xs font-semibold cursor-pointer"
            >
              {saving ? "Saving..." : "Confirm Booking"}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
