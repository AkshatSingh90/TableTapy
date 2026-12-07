"use client";

import React, { useEffect, useState } from "react";
import { createClient } from "@/utils/supabase/client";
import { DEFAULT_TAX_SETTINGS, TaxSettings, parseConfigFromRestaurant } from "@/utils/tax";
import { patchRestaurantBgConfig, resolveOwnerSessionAndRestaurant } from "@/utils/adminConfig";
import { Check, Loader2 } from "lucide-react";

export default function AdminSettingsPage() {
  const supabase = createClient();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState("");
  const [saveError, setSaveError] = useState("");

  const [restaurantId, setRestaurantId] = useState("");
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [phone, setPhone] = useState("");
  const [upiId, setUpiId] = useState("");
  const [googleReviewUrl, setGoogleReviewUrl] = useState("");
  const [qrOrderMode, setQrOrderMode] = useState<"PIN_DIRECT_FIRE" | "OPEN_STAFF_APPROVAL">("PIN_DIRECT_FIRE");
  const [billingMode, setBillingMode] = useState<"STAFF_ASSISTED" | "SELF_PAY">("STAFF_ASSISTED");
  const [taxSettings, setTaxSettings] = useState<TaxSettings>(DEFAULT_TAX_SETTINGS);

  useEffect(() => {
    const init = async () => {
      const { restaurantId: restId, restaurant } = await resolveOwnerSessionAndRestaurant(supabase);
      if (restId && restaurant) {
        setRestaurantId(restId);
        setName(restaurant.name || "");
        setAddress(restaurant.address || "");
        setPhone(restaurant.phone || "");

        const cfg = parseConfigFromRestaurant(restaurant);
        setTaxSettings(cfg.taxSettings);
        setUpiId(cfg.upiId || cfg.taxSettings.upiId || restaurant.upi_id || "");
        setQrOrderMode(cfg.qrOrderMode);
        setBillingMode(cfg.billingMode);
        try {
          const parsedBg =
            typeof restaurant.bg_image === "string" ? JSON.parse(restaurant.bg_image) : restaurant.bg_image;
          if (typeof parsedBg?.googleReviewUrl === "string") {
            setGoogleReviewUrl(parsedBg.googleReviewUrl);
          }
        } catch {}
      }
      setLoading(false);
    };
    init();
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restaurantId) return;
    setSaving(true);
    setSavedMsg("");
    setSaveError("");

    try {
      const updatedTax: TaxSettings = {
        ...taxSettings,
        upiId: upiId.trim(),
        receiptAddress: address.trim(),
      };

      // Update top-level restaurant profile fields cleanly
      const { error: profileErr } = await supabase
        .from("restaurants")
        .update({
          name: name.trim(),
          address: address.trim(),
          phone: phone.trim(),
        })
        .eq("id", restaurantId);
      if (profileErr) throw profileErr;

      // Atomically merge config keys into `bg_image` without clobbering zones or SaaS metadata
      const { error: cfgErr } = await patchRestaurantBgConfig(supabase, restaurantId, {
        taxSettings: updatedTax,
        upiId: upiId.trim(),
        googleReviewUrl: googleReviewUrl.trim(),
        qrOrderMode,
        billingMode,
      });
      if (cfgErr) throw cfgErr;

      setSavedMsg("Store, Tax & QR settings saved to cloud.");
      setTimeout(() => setSavedMsg(""), 3500);
    } catch (err: any) {
      setSaveError(err?.message || "Failed to save settings.");
    } finally {
      setSaving(false);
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
    <form onSubmit={handleSave} className="px-4 sm:px-7 py-6 max-w-4xl mx-auto space-y-5 pb-16">
      <div className="bg-white border border-zinc-200/80 rounded-2xl p-5 sm:p-6 space-y-4 shadow-2xs">
        <h3 className="text-[15px] font-bold text-zinc-950">Store Identity</h3>
        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-zinc-700 mb-1">Restaurant Name</label>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm outline-none focus:border-[#E46254]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-zinc-700 mb-1">Contact Phone</label>
            <input
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+91"
              className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm outline-none focus:border-[#E46254]"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-zinc-700 mb-1">Receipt Address</label>
            <input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Street, Area, City (printed on bills)"
              className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm outline-none focus:border-[#E46254]"
            />
          </div>
        </div>
      </div>

      <div className="bg-white border border-zinc-200/80 rounded-2xl p-5 sm:p-6 space-y-4 shadow-2xs">
        <h3 className="text-[15px] font-bold text-zinc-950">GST, Compliance & UPI Payouts</h3>
        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-zinc-700 mb-1">GST Type</label>
            <select
              value={taxSettings.gstType}
              onChange={(e) => setTaxSettings((t) => ({ ...t, gstType: e.target.value as TaxSettings["gstType"] }))}
              className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm bg-white outline-none"
            >
              <option value="REGULAR">Regular GST (5% default)</option>
              <option value="COMPOSITION">Composition Scheme</option>
              <option value="CUSTOM">Custom Rate</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-zinc-700 mb-1">Menu Pricing Mode</label>
            <select
              value={taxSettings.pricingType}
              onChange={(e) =>
                setTaxSettings((t) => ({ ...t, pricingType: e.target.value as TaxSettings["pricingType"] }))
              }
              className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm bg-white outline-none"
            >
              <option value="EXCLUSIVE">Tax Exclusive (+GST added to bill)</option>
              <option value="INCLUSIVE">Tax Inclusive (GST included in menu price)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-zinc-700 mb-1">GSTIN Number (Optional)</label>
            <input
              value={taxSettings.gstin}
              onChange={(e) => setTaxSettings((t) => ({ ...t, gstin: e.target.value.toUpperCase() }))}
              placeholder="e.g. 29ABCDE1234F1Z5"
              className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm font-mono outline-none focus:border-[#E46254]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-zinc-700 mb-1">FSSAI License No. (Optional)</label>
            <input
              value={taxSettings.fssai}
              onChange={(e) => setTaxSettings((t) => ({ ...t, fssai: e.target.value }))}
              placeholder="14-digit FSSAI"
              className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm font-mono outline-none focus:border-[#E46254]"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-zinc-700 mb-1">Merchant UPI ID (For QR Self-Pay)</label>
            <input
              value={upiId}
              onChange={(e) => setUpiId(e.target.value)}
              placeholder="e.g. mycafe@okicici"
              className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm font-mono outline-none focus:border-[#E46254]"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-zinc-700 mb-1">
              Google Maps Review Link (Optional — Shown on 4★/5★ Digital Bills)
            </label>
            <input
              type="url"
              value={googleReviewUrl}
              onChange={(e) => setGoogleReviewUrl(e.target.value)}
              placeholder="https://g.page/r/.../review"
              className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm outline-none focus:border-[#E46254]"
            />
          </div>
        </div>
      </div>

      <div className="bg-white border border-zinc-200/80 rounded-2xl p-5 sm:p-6 space-y-4 shadow-2xs">
        <h3 className="text-[15px] font-bold text-zinc-950">QR Menu & Billing Workflow</h3>
        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-zinc-700 mb-1">QR Table Security Mode</label>
            <select
              value={qrOrderMode}
              onChange={(e) => setQrOrderMode(e.target.value as any)}
              className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm bg-white outline-none"
            >
              <option value="PIN_DIRECT_FIRE">Table PIN Protected (Direct Fire to Kitchen)</option>
              <option value="OPEN_STAFF_APPROVAL">Open Menu (Captain Approval Before Cooking)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-zinc-700 mb-1">Guest Settlement Flow</label>
            <select
              value={billingMode}
              onChange={(e) => setBillingMode(e.target.value as any)}
              className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm bg-white outline-none"
            >
              <option value="STAFF_ASSISTED">Staff-Assisted Billing (Captain / Counter Settles)</option>
              <option value="SELF_PAY">Guest In-App UPI / Cash Request</option>
            </select>
          </div>
        </div>
      </div>

      {saveError && <p className="text-xs font-semibold text-rose-600">{saveError}</p>}
      {savedMsg && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800 flex items-center gap-2">
          <Check size={14} />
          <span>{savedMsg}</span>
        </div>
      )}

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={saving}
          className="px-6 py-3 rounded-xl bg-[#E46254] hover:bg-[#d55446] text-white text-sm font-semibold flex items-center gap-2 cursor-pointer disabled:opacity-50"
        >
          {saving ? <Loader2 size={15} className="animate-spin" /> : null}
          <span>{saving ? "Saving..." : "Save Settings"}</span>
        </button>
      </div>
    </form>
  );
}
