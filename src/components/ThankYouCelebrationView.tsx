"use client";

import React, { useState } from 'react';
import {
  Star,
  ChevronDown,
  ChevronUp,
  Download,
  Sparkles,
  Check,
  ShieldCheck,
} from 'lucide-react';

export interface SettlementData {
  settledAt: number;
  tableNo: string;
  restaurantId: string;
  restaurantName: string;
  logoUrl?: string;
  grandTotal: number;
  subtotal: number;
  discount: number;
  taxAmount: number;
  serviceChargeAmount?: number;
  cgstAmount?: number;
  sgstAmount?: number;
  effectiveCgstRate?: number;
  effectiveSgstRate?: number;
  isComposition?: boolean;
  isInclusive?: boolean;
  earnedCoins: number;
  totalCoins: number;
  previousCoins?: number;
  isPayer?: boolean;
  payerName?: string;
  payerPhone?: string;
  customerPhone?: string;
  customerName?: string;
  items: { name: string; count: number; price: number }[];
  invoiceNumber: string;
  upiId?: string;
}

interface ThankYouCelebrationViewProps {
  settlement: SettlementData;
  primaryColor?: string;
  onClose?: () => void;
  onNewScan?: () => void;
}

/**
 * Generates deterministic decorative barcode bar widths from an invoice number
 * for an authentic thermal-slip signature strip.
 */
function buildBarcodePattern(seed: string): number[] {
  const input = seed || 'TABLETAPY';
  const bars: number[] = [];
  for (let i = 0; i < 38; i++) {
    const code = input.charCodeAt(i % input.length) + i * 7;
    bars.push((code % 3) + 1);
  }
  return bars;
}

/**
 * Resolves the guest's current loyalty tier and progress toward the next milestone.
 */
function resolveLoyaltyTier(totalStars: number): {
  tierName: string;
  nextMilestone: number;
  progressPct: number;
  remainingToNext: number;
} {
  if (totalStars >= 1000) {
    return {
      tierName: 'Black Reserve',
      nextMilestone: 1000,
      progressPct: 100,
      remainingToNext: 0,
    };
  }
  if (totalStars >= 500) {
    const pct = Math.min(100, Math.round(((totalStars - 500) / 500) * 100));
    return {
      tierName: 'Gold Member',
      nextMilestone: 1000,
      progressPct: Math.max(8, pct),
      remainingToNext: 1000 - totalStars,
    };
  }
  if (totalStars >= 200) {
    const pct = Math.min(100, Math.round(((totalStars - 200) / 300) * 100));
    return {
      tierName: 'Silver Member',
      nextMilestone: 500,
      progressPct: Math.max(8, pct),
      remainingToNext: 500 - totalStars,
    };
  }
  const pct = Math.min(100, Math.round((totalStars / 200) * 100));
  return {
    tierName: 'Classic Member',
    nextMilestone: 200,
    progressPct: totalStars > 0 ? Math.max(6, pct) : 4,
    remainingToNext: Math.max(0, 200 - totalStars),
  };
}

/** Renders a crisp SVG sawtooth edge mimicking torn thermal paper. */
function SerratedPaperEdge({ flip = false }: { flip?: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 360 10"
      preserveAspectRatio="none"
      className={`block w-full h-[10px] text-white fill-current ${flip ? 'rotate-180' : ''}`}
    >
      <path d="M0,10 L0,10 L9,0 L18,10 L27,0 L36,10 L45,0 L54,10 L63,0 L72,10 L81,0 L90,10 L99,0 L108,10 L117,0 L126,10 L135,0 L144,10 L153,0 L162,10 L171,0 L180,10 L189,0 L198,10 L207,0 L216,10 L225,0 L234,10 L243,0 L252,10 L261,0 L270,10 L279,0 L288,10 L297,0 L306,10 L315,0 L324,10 L333,0 L342,10 L351,0 L360,10 Z" />
    </svg>
  );
}

export function ThankYouCelebrationView({
  settlement,
  primaryColor = '#E46254',
  onClose,
  onNewScan,
}: ThankYouCelebrationViewProps) {
  const [showItems, setShowItems] = useState(true);

  const formatCurrency = (val: number) =>
    `₹${Number(val || 0).toLocaleString('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;

  const handleCloseAction = onClose || onNewScan;

  const handlePrintOrSave = () => {
    if (typeof window !== 'undefined') {
      window.print();
    }
  };

  const isPayer = settlement.isPayer !== false;
  const earnedStars = settlement.earnedCoins || 0;
  const totalStars = settlement.totalCoins || 0;
  const previousStars =
    settlement.previousCoins !== undefined
      ? settlement.previousCoins
      : Math.max(0, totalStars - (isPayer ? earnedStars : 0));

  const cleanPhone = (settlement.customerPhone || '').replace(/\D/g, '');
  const payerCleanPhone = (settlement.payerPhone || settlement.customerPhone || '').replace(/\D/g, '');
  const payerDisplayName = settlement.payerName || settlement.customerName || 'Table Guest';

  const maskedPhone = cleanPhone.length >= 4 ? `•••• ${cleanPhone.slice(-4)}` : '';
  const maskedPayerPhone = payerCleanPhone.length >= 4 ? `•••• ${payerCleanPhone.slice(-4)}` : '';

  const settledDate = new Date(settlement.settledAt || Date.now());
  const dateLabel = settledDate
    .toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
    .toUpperCase();
  const timeLabel = settledDate
    .toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    .toUpperCase();

  const loyaltyTier = resolveLoyaltyTier(totalStars);
  const barcodeBars = buildBarcodePattern(settlement.invoiceNumber || settlement.restaurantName);
  const showRewardsPass = isPayer
    ? totalStars > 0 || earnedStars > 0 || cleanPhone.length === 10
    : true;

  return (
    <div className="min-h-screen bg-[#F3F1ED] text-zinc-900 flex flex-col font-sans print:bg-white animate-in fade-in duration-300 relative overflow-x-hidden">
      {/* Subtle warm radial ambient light on the desk surface */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 h-72 print:hidden"
        style={{
          background: `radial-gradient(ellipse at top center, ${primaryColor}14 0%, transparent 72%)`,
        }}
      />

      {/* COMPACT STICKY TOP BAR */}
      <header className="sticky top-0 z-20 px-4 py-3 bg-[#F3F1ED]/85 backdrop-blur-md border-b border-zinc-200/70 print:hidden">
        <div className="max-w-md mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {settlement.logoUrl ? (
              <img
                src={settlement.logoUrl}
                alt={settlement.restaurantName}
                className="w-7 h-7 rounded-full object-cover border border-zinc-300/80 shrink-0"
              />
            ) : (
              <div
                className="w-7 h-7 rounded-full flex items-center justify-center font-bold text-[11px] shrink-0"
                style={{
                  backgroundColor: `${primaryColor}18`,
                  color: primaryColor,
                  border: `1px solid ${primaryColor}35`,
                }}
              >
                {(settlement.restaurantName || 'R')[0]}
              </div>
            )}
            <div className="min-w-0">
              <p className="text-[12px] font-bold text-zinc-900 tracking-tight truncate leading-tight">
                {settlement.restaurantName || 'Restaurant'}
              </p>
              <p className="font-mono text-[10px] text-zinc-500 uppercase tracking-wider truncate">
                Table {settlement.tableNo} · Settled
              </p>
            </div>
          </div>

          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-950 text-emerald-300 font-mono text-[10px] font-bold tracking-wider uppercase shadow-2xs shrink-0">
            <Check size={11} strokeWidth={3} className="text-emerald-400" />
            Paid
          </span>
        </div>
      </header>

      {/* MAIN STAGE: PAPER BILL SLIP + OBSIDIAN LOYALTY PASS */}
      <main className="relative z-10 max-w-md mx-auto w-full px-4 pt-5 pb-10 flex-1 flex flex-col gap-5">
        {/* ─── 1. PHYSICAL THERMAL BILL SLIP ─────────────────────────────────── */}
        <article className="relative drop-shadow-[0_22px_40px_rgba(24,24,27,0.12)] print:drop-shadow-none">
          {/* Serrated Paper Top Edge */}
          <SerratedPaperEdge />

          {/* Paper Sheet Body */}
          <div className="bg-white border-x border-zinc-200/75 px-5 sm:px-6 pt-4 pb-5 relative overflow-hidden">
            {/* Fine Brand Top Accent Bar */}
            <div
              className="w-10 h-[3px] rounded-full mx-auto mb-4"
              style={{ backgroundColor: primaryColor }}
            />

            {/* Tilted Ink Rubber Stamp ("PAID ✓") */}
            <div
              aria-label="Paid Stamp"
              className="absolute top-4 right-4 sm:right-5 -rotate-6 border-2 border-emerald-700/75 bg-emerald-50/70 text-emerald-800 px-2.5 py-0.5 rounded-sm font-mono text-[9.5px] font-black tracking-[0.22em] uppercase select-none pointer-events-none"
            >
              PAID ✓
            </div>

            {/* Receipt Masthead */}
            <div className="text-center pr-10 sm:pr-0">
              <p className="font-mono text-[9.5px] tracking-[0.24em] text-zinc-400 uppercase font-semibold">
                Tax Invoice & Check
              </p>
              <h1 className="mt-1 font-serif text-[22px] sm:text-[24px] font-semibold tracking-tight text-zinc-950 leading-tight">
                {settlement.restaurantName || 'Restaurant'}
              </h1>
              <div className="mt-2 flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 font-mono text-[10px] text-zinc-500 tracking-wider uppercase">
                <span>TBL {settlement.tableNo}</span>
                <span className="text-zinc-300">•</span>
                <span>{dateLabel}</span>
                <span className="text-zinc-300">•</span>
                <span>{timeLabel}</span>
              </div>
              <p className="mt-0.5 font-mono text-[10px] text-zinc-400 tracking-wider">
                CHK #{settlement.invoiceNumber}
              </p>
            </div>

            {/* Warm Hospitality Note */}
            <p className="mt-3.5 text-center text-[12px] text-zinc-600 leading-relaxed max-w-xs mx-auto">
              {isPayer ? (
                settlement.customerName ? (
                  <>
                    Thank you, <strong className="text-zinc-900 font-semibold">{settlement.customerName}</strong> — it was a pleasure hosting Table {settlement.tableNo}.
                  </>
                ) : (
                  <>Thank you for dining with us at Table {settlement.tableNo}. We hope to welcome you back soon.</>
                )
              ) : (
                <>
                  Check settled by <strong className="text-zinc-900 font-semibold">{payerDisplayName}</strong> for Table {settlement.tableNo}. Thank you for dining with us!
                </>
              )}
            </p>

            {/* Perforated Tear Divider with Side Ticket Notches */}
            <div className="relative my-4 flex items-center">
              <span
                aria-hidden="true"
                className="-ml-[30px] sm:-ml-[34px] w-5 h-5 rounded-full bg-[#F3F1ED] border border-zinc-200/80 shrink-0 print:bg-white"
              />
              <div className="flex-1 border-t border-dashed border-zinc-300 mx-1.5" />
              <span
                aria-hidden="true"
                className="-mr-[30px] sm:-mr-[34px] w-5 h-5 rounded-full bg-[#F3F1ED] border border-zinc-200/80 shrink-0 print:bg-white"
              />
            </div>

            {/* Hero Amount Paid Display */}
            <div className="text-center py-1">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.2em] text-zinc-400 block">
                Total Settled
              </span>
              <div className="mt-1 font-mono text-[32px] font-black tracking-tight text-zinc-950 tabular-nums leading-none">
                {formatCurrency(settlement.grandTotal)}
              </div>
            </div>

            {/* Itemized Receipt Section */}
            <div className="mt-5 pt-3 border-t border-dashed border-zinc-300">
              <button
                type="button"
                onClick={() => setShowItems((prev) => !prev)}
                className="w-full flex items-center justify-between text-left py-1 cursor-pointer group select-none"
              >
                <span className="font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-zinc-500 group-hover:text-zinc-900 transition-colors">
                  Ordered Items ({settlement.items.length})
                </span>
                <span className="inline-flex items-center gap-1 font-mono text-[10px] text-zinc-400 group-hover:text-zinc-700 transition-colors print:hidden">
                  <span>{showItems ? 'Hide' : 'Show'}</span>
                  {showItems ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                </span>
              </button>

              {showItems && (
                <div className="mt-2.5 animate-in fade-in duration-150">
                  {/* Column Header */}
                  <div className="flex items-center justify-between font-mono text-[9px] uppercase tracking-[0.16em] text-zinc-400 pb-1.5 border-b border-zinc-100">
                    <span>Qty · Description</span>
                    <span>Amt</span>
                  </div>

                  {/* Line Items with Dotted Leaders */}
                  <div className="py-2 space-y-2 max-h-60 overflow-y-auto pr-0.5 print:max-h-none">
                    {settlement.items.map((item, idx) => (
                      <div key={idx} className="flex items-baseline justify-between text-[12.5px] gap-1">
                        <div className="flex items-baseline gap-2 min-w-0">
                          <span className="font-mono text-[11px] font-bold text-zinc-500 tabular-nums shrink-0">
                            {String(item.count).padStart(2, '0')}×
                          </span>
                          <span className="font-medium text-zinc-800 truncate">
                            {item.name}
                          </span>
                        </div>

                        <span
                          aria-hidden="true"
                          className="flex-1 min-w-[16px] border-b border-dotted border-zinc-200 mx-1 -translate-y-[3px]"
                        />

                        <span className="font-mono text-[12px] font-semibold text-zinc-900 tabular-nums shrink-0">
                          {formatCurrency(item.price * item.count)}
                        </span>
                      </div>
                    ))}
                  </div>

                  {/* Totals & Taxes Ledger */}
                  <div className="mt-2 pt-2.5 border-t border-dashed border-zinc-300 space-y-1.5 font-mono text-[11.5px] text-zinc-600">
                    <div className="flex justify-between">
                      <span>SUBTOTAL</span>
                      <span className="tabular-nums font-medium text-zinc-800">
                        {formatCurrency(settlement.subtotal)}
                      </span>
                    </div>

                    {settlement.discount > 0 && (
                      <div
                        className="flex justify-between font-semibold"
                        style={{ color: primaryColor }}
                      >
                        <span>STARS REDEEMED</span>
                        <span className="tabular-nums">-{formatCurrency(settlement.discount)}</span>
                      </div>
                    )}

                    {settlement.serviceChargeAmount && settlement.serviceChargeAmount > 0 ? (
                      <div className="flex justify-between">
                        <span>SERVICE CHARGE</span>
                        <span className="tabular-nums font-medium text-zinc-800">
                          {formatCurrency(settlement.serviceChargeAmount)}
                        </span>
                      </div>
                    ) : null}

                    {settlement.isComposition ? (
                      <div className="flex justify-between text-zinc-400">
                        <span>COMPOSITION TAX</span>
                        <span>NIL</span>
                      </div>
                    ) : settlement.isInclusive ? (
                      <div className="flex justify-between text-zinc-500">
                        <span>GST (INCLUSIVE)</span>
                        <span className="tabular-nums">{formatCurrency(settlement.taxAmount)}</span>
                      </div>
                    ) : (
                      <div className="flex justify-between">
                        <span>GST (CGST + SGST)</span>
                        <span className="tabular-nums font-medium text-zinc-800">
                          {formatCurrency(settlement.taxAmount)}
                        </span>
                      </div>
                    )}

                    {/* Authentic Double-Rule Grand Total */}
                    <div className="mt-2.5 py-2 border-y border-zinc-900/20 flex items-baseline justify-between text-zinc-950">
                      <span className="text-[11px] font-black tracking-[0.16em] uppercase">
                        Grand Total
                      </span>
                      <span className="text-[16px] font-black tabular-nums">
                        {formatCurrency(settlement.grandTotal)}
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Decorative Thermal Receipt Barcode */}
            <div className="mt-5 pt-3 border-t border-dashed border-zinc-200 flex flex-col items-center gap-1.5">
              <div aria-hidden="true" className="flex items-stretch justify-center gap-[2px] h-7 opacity-80">
                {barcodeBars.map((w, i) => (
                  <span
                    key={i}
                    className="bg-zinc-900 rounded-[0.5px]"
                    style={{ width: `${w}px` }}
                  />
                ))}
              </div>
              <span className="font-mono text-[9px] tracking-[0.22em] text-zinc-400 uppercase">
                Verified Digital Check · {settlement.invoiceNumber}
              </span>
            </div>
          </div>

          {/* Serrated Paper Bottom Edge */}
          <SerratedPaperEdge flip />
        </article>

        {/* ─── 2. OBSIDIAN WALLET LOYALTY PASS ──────────────────────────────── */}
        {showRewardsPass && (
          <section
            aria-label="Loyalty Stars Pass"
            className="relative rounded-3xl bg-[#141416] text-white p-5 border border-white/10 shadow-[0_22px_40px_-14px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.08)] overflow-hidden"
          >
            {/* Ambient Metallic / Brand Sheen */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-14 -right-12 w-44 h-44 rounded-full blur-2xl opacity-35"
              style={{ backgroundColor: primaryColor }}
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -bottom-16 -left-10 w-40 h-40 rounded-full blur-2xl bg-amber-400/15"
            />

            {isPayer ? (
              <div className="relative z-10 space-y-4">
                {/* Pass Header */}
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div
                      className="w-8 h-8 rounded-xl flex items-center justify-center border border-white/15 shrink-0"
                      style={{
                        backgroundColor: `${primaryColor}24`,
                        color: '#FBBF24',
                      }}
                    >
                      <Star size={15} className="fill-amber-400 text-amber-400" />
                    </div>
                    <div>
                      <p className="font-mono text-[9.5px] uppercase tracking-[0.2em] text-zinc-400">
                        {loyaltyTier.tierName}
                      </p>
                      <h3 className="text-[14px] font-bold tracking-tight text-white">
                        {settlement.restaurantName || 'Restaurant'} Stars Pass
                      </h3>
                    </div>
                  </div>

                  {earnedStars > 0 && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-400/15 border border-amber-400/35 text-amber-300 font-mono text-[10.5px] font-bold tabular-nums shrink-0">
                      <Sparkles size={11} className="text-amber-300" />
                      +{earnedStars} ★
                    </span>
                  )}
                </div>

                {/* Main Balance & Before -> After Progression */}
                <div className="flex items-end justify-between gap-3 pt-1">
                  <div>
                    <span className="font-mono text-[9.5px] uppercase tracking-[0.18em] text-zinc-400 block">
                      Available Balance
                    </span>
                    <div className="mt-1 flex items-baseline gap-2">
                      <span className="text-[30px] font-black tracking-tight text-white tabular-nums leading-none">
                        ★ {totalStars}
                      </span>
                      <span className="font-mono text-[11px] font-semibold text-emerald-400">
                        Worth ₹{totalStars}
                      </span>
                    </div>
                  </div>

                  <div className="text-right">
                    <span className="font-mono text-[10px] text-zinc-400 tabular-nums block">
                      {previousStars} ★ → <strong className="text-white">{totalStars} ★</strong>
                    </span>
                    {maskedPhone && (
                      <span className="font-mono text-[9.5px] text-zinc-500 block mt-0.5">
                        Linked {maskedPhone}
                      </span>
                    )}
                  </div>
                </div>

                {/* Tier Progress Track */}
                <div className="space-y-1.5 pt-1">
                  <div className="h-2 w-full rounded-full bg-white/10 overflow-hidden p-[1px]">
                    <div
                      className="h-full rounded-full transition-all duration-700"
                      style={{
                        width: `${loyaltyTier.progressPct}%`,
                        background: `linear-gradient(90deg, ${primaryColor} 0%, #F59E0B 65%, #FDE68A 100%)`,
                      }}
                    />
                  </div>
                  <div className="flex items-center justify-between font-mono text-[10px] text-zinc-400">
                    <span>
                      {loyaltyTier.remainingToNext > 0
                        ? `${loyaltyTier.remainingToNext} ★ away from next tier`
                        : 'Top Black Reserve tier unlocked'}
                    </span>
                    <span className="text-zinc-300 tabular-nums">
                      {totalStars}/{loyaltyTier.nextMilestone} ★
                    </span>
                  </div>
                </div>

                {settlement.discount > 0 && (
                  <div className="pt-2.5 border-t border-white/10 flex items-center justify-between font-mono text-[10.5px]">
                    <span className="text-zinc-400">Applied on this bill</span>
                    <span className="text-emerald-400 font-bold">
                      -{Math.round(settlement.discount)} ★ (Saved {formatCurrency(settlement.discount)})
                    </span>
                  </div>
                )}
              </div>
            ) : (
              /* Companion View: Clean attribution without clutter */
              <div className="relative z-10 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-xl bg-amber-400/15 border border-amber-400/30 flex items-center justify-center text-amber-300 shrink-0">
                      <Star size={15} className="fill-current" />
                    </div>
                    <div>
                      <p className="font-mono text-[9.5px] uppercase tracking-[0.18em] text-zinc-400">
                        Shared Table Settlement
                      </p>
                      <h3 className="text-[13.5px] font-bold text-white">
                        +{earnedStars} ★ Credited to {payerDisplayName}
                      </h3>
                    </div>
                  </div>
                  {maskedPayerPhone && (
                    <span className="font-mono text-[10px] text-zinc-400">{maskedPayerPhone}</span>
                  )}
                </div>

                <div className="pt-2.5 border-t border-white/10 flex items-center justify-between">
                  <span className="text-[11.5px] text-zinc-400">Your Personal Pass Balance</span>
                  <span className="font-mono text-[13px] font-black text-amber-300 tabular-nums">
                    ★ {totalStars} (Worth ₹{totalStars})
                  </span>
                </div>
              </div>
            )}
          </section>
        )}

        {/* ─── 3. ACTION BUTTONS ────────────────────────────────────────────── */}
        <div className="flex items-center gap-2.5 pt-1 print:hidden">
          <button
            type="button"
            onClick={handlePrintOrSave}
            className="flex-1 py-3.5 px-4 rounded-2xl bg-zinc-900 hover:bg-black active:scale-[0.99] text-white font-bold text-[13px] flex items-center justify-center gap-2 shadow-sm transition-all cursor-pointer"
          >
            <Download size={15} />
            <span>Save Receipt</span>
          </button>
          {handleCloseAction && (
            <button
              type="button"
              onClick={handleCloseAction}
              className="py-3.5 px-5 rounded-2xl bg-white hover:bg-zinc-50 border border-zinc-200/90 text-zinc-800 font-bold text-[13px] transition-all cursor-pointer"
            >
              Done
            </button>
          )}
        </div>

        <p className="text-[11px] text-zinc-500 text-center flex items-center justify-center gap-1.5 pb-2 print:hidden">
          <ShieldCheck size={13} className="text-emerald-600 shrink-0" />
          <span>Need a paper copy? Your captain can print one anytime.</span>
        </p>
      </main>
    </div>
  );
}
