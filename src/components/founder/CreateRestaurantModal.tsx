"use client";

import React, { useState } from "react";
import { Loader2, Plus, X, CheckCircle2 } from "lucide-react";

interface CreateRestaurantModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: () => void;
}

export function CreateRestaurantModal({ open, onClose, onCreated }: CreateRestaurantModalProps) {
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [address, setAddress] = useState("");
  const [businessType, setBusinessType] = useState<"RESTAURANT" | "HOTEL">("RESTAURANT");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [ownerPassword, setOwnerPassword] = useState("");
  const [trialDays, setTrialDays] = useState("14");
  const [seedTables, setSeedTables] = useState("4");
  const [accountStatus, setAccountStatus] = useState<"TRIAL" | "ACTIVE">("TRIAL");
  const [planLabel, setPlanLabel] = useState("14-Day Free Trial");

  const [saving, setSaving] = useState(false);
  const [errMsg, setErrMsg] = useState("");
  const [result, setResult] = useState<{
    restaurant: any;
    posUid: string;
    posPin: string;
    ownerAuthNote: string;
  } | null>(null);

  if (!open) return null;

  const autoSlug = (val: string) =>
    val
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrMsg("");
    try {
      const res = await fetch("/api/founder/overview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          slug: slug || autoSlug(name),
          address,
          businessType,
          ownerEmail,
          ownerPassword,
          trialDays: Number(trialDays || 14),
          seedTables: Number(seedTables || 0),
          accountStatus,
          planLabel,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) {
        setErrMsg(json?.error || "Could not create store.");
        return;
      }
      setResult(json);
      onCreated();
    } catch (err: any) {
      setErrMsg(err?.message || "Failed creating restaurant.");
    } finally {
      setSaving(false);
    }
  };

  const resetAndClose = () => {
    setResult(null);
    setErrMsg("");
    setName("");
    setSlug("");
    setSlugTouched(false);
    setAddress("");
    setOwnerEmail("");
    setOwnerPassword("");
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-center justify-center p-4 overflow-y-auto">
      <div className="w-full max-w-lg bg-white rounded-3xl border border-zinc-200 shadow-2xl overflow-hidden text-zinc-900 my-auto">
        <div className="px-6 py-4 bg-[#FCFBFA] border-b border-zinc-100 flex items-center justify-between gap-3">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#C86256]">
              Founder Onboarding
            </p>
            <h3 className="text-base font-bold text-zinc-950">Create New Restaurant / Demo Store</h3>
          </div>
          <button
            type="button"
            onClick={resetAndClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-800 hover:bg-zinc-100 cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        {result ? (
          <div className="p-6 space-y-4">
            <div className="flex items-center gap-2.5 text-emerald-700 font-bold text-sm">
              <CheckCircle2 size={20} />
              <span>{result.restaurant.name} is ready!</span>
            </div>
            <div className="rounded-2xl bg-zinc-50 border border-zinc-200 p-4 space-y-2 text-xs">
              <p>
                <span className="text-zinc-500">URL:</span>{" "}
                <strong className="font-mono">{result.restaurant.slug}.tabletapy.online</strong>
              </p>
              <p>
                <span className="text-zinc-500">POS Terminal UID / PIN:</span>{" "}
                <strong className="font-mono">
                  {result.posUid} / {result.posPin}
                </strong>
              </p>
              <p className="text-zinc-600">{result.ownerAuthNote}</p>
            </div>
            <button
              type="button"
              onClick={resetAndClose}
              className="w-full py-2.5 rounded-xl bg-zinc-900 hover:bg-black text-white text-xs font-bold cursor-pointer"
            >
              Done
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-6 space-y-3.5 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-zinc-700 mb-1">Restaurant Name *</label>
                <input
                  required
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (!slugTouched) setSlug(autoSlug(e.target.value));
                  }}
                  placeholder="e.g. Nandini Spice"
                  className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-[#FCFBFA] outline-none focus:border-[#E46254]"
                />
              </div>
              <div>
                <label className="block font-bold text-zinc-700 mb-1">Subdomain Slug *</label>
                <input
                  required
                  value={slug}
                  onChange={(e) => {
                    setSlugTouched(true);
                    setSlug(e.target.value);
                  }}
                  placeholder="nandini-spice"
                  className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-[#FCFBFA] font-mono outline-none focus:border-[#E46254]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-zinc-700 mb-1">Owner Login Email (optional)</label>
                <input
                  type="email"
                  value={ownerEmail}
                  onChange={(e) => setOwnerEmail(e.target.value)}
                  placeholder="owner@restaurant.com"
                  className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-[#FCFBFA] outline-none focus:border-[#E46254]"
                />
              </div>
              <div>
                <label className="block font-bold text-zinc-700 mb-1">Initial Password (optional)</label>
                <input
                  type="text"
                  value={ownerPassword}
                  onChange={(e) => setOwnerPassword(e.target.value)}
                  placeholder="Auto-generated if empty"
                  className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-[#FCFBFA] outline-none focus:border-[#E46254]"
                />
              </div>
            </div>

            <div>
              <label className="block font-bold text-zinc-700 mb-1">City / Address</label>
              <input
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Indiranagar, Bengaluru"
                className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-[#FCFBFA] outline-none focus:border-[#E46254]"
              />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div>
                <label className="block font-bold text-zinc-700 mb-1">Type</label>
                <select
                  value={businessType}
                  onChange={(e) => setBusinessType(e.target.value as any)}
                  className="w-full px-2.5 py-2 rounded-xl border border-zinc-200 bg-[#FCFBFA]"
                >
                  <option value="RESTAURANT">Restaurant</option>
                  <option value="HOTEL">Hotel</option>
                </select>
              </div>
              <div>
                <label className="block font-bold text-zinc-700 mb-1">Status</label>
                <select
                  value={accountStatus}
                  onChange={(e) => {
                    const st = e.target.value as any;
                    setAccountStatus(st);
                    setPlanLabel(st === "ACTIVE" ? "Full Suite Monthly (₹999)" : "14-Day Free Trial");
                  }}
                  className="w-full px-2.5 py-2 rounded-xl border border-zinc-200 bg-[#FCFBFA]"
                >
                  <option value="TRIAL">TRIAL</option>
                  <option value="ACTIVE">ACTIVE</option>
                </select>
              </div>
              <div>
                <label className="block font-bold text-zinc-700 mb-1">Days</label>
                <input
                  type="number"
                  min={0}
                  value={trialDays}
                  onChange={(e) => setTrialDays(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-xl border border-zinc-200 bg-[#FCFBFA]"
                />
              </div>
              <div>
                <label className="block font-bold text-zinc-700 mb-1">Seed Tables</label>
                <input
                  type="number"
                  min={0}
                  max={20}
                  value={seedTables}
                  onChange={(e) => setSeedTables(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-xl border border-zinc-200 bg-[#FCFBFA]"
                />
              </div>
            </div>

            {errMsg && (
              <p className="text-rose-600 font-semibold bg-rose-50 border border-rose-200 px-3 py-2 rounded-xl">
                {errMsg}
              </p>
            )}

            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                onClick={resetAndClose}
                className="px-4 py-2.5 rounded-xl border border-zinc-200 font-semibold text-zinc-700 hover:bg-zinc-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex-1 py-2.5 rounded-xl bg-[#E46254] hover:bg-[#d55446] text-white font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {saving ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
                <span>{saving ? "Creating..." : "Create Store"}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
