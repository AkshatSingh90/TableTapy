"use client";

import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Download,
  Check,
  ShieldCheck,
  CheckCircle2,
} from 'lucide-react';
import { RewardsCrestIcon } from './RewardsCrestIcon';
import { getOptimizedImageUrl } from '@/utils/imagekitUpload';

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
  roundOff?: number;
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

const LOYALTY_MILESTONES = [
  { label: 'Member', points: 0 },
  { label: 'Silver', points: 200 },
  { label: 'Gold', points: 500 },
  { label: 'VIP', points: 1000 },
] as const;

/**
 * Generates deterministic decorative barcode bar widths from an invoice number
 * for an authentic thermal-slip signature strip.
 */
function buildBarcodePattern(seed: string): number[] {
  const input = seed || 'TABLETAPY';
  const bars: number[] = [];
  for (let i = 0; i < 42; i++) {
    const code = input.charCodeAt(i % input.length) + i * 7;
    bars.push((code % 3) + 1);
  }
  return bars;
}

/**
 * Resolves the diner's current loyalty tier and segmented milestone track progress.
 */
function resolveLoyaltyJourney(totalStars: number): {
  tierLabel: string;
  nextLabel: string | null;
  remainingToNext: number;
  trackFillPct: number;
} {
  let tierLabel = 'Member';
  if (totalStars >= 1000) tierLabel = 'VIP';
  else if (totalStars >= 500) tierLabel = 'Gold';
  else if (totalStars >= 200) tierLabel = 'Silver';

  const nextTier = LOYALTY_MILESTONES.find((m) => m.points > totalStars) || null;
  const remainingToNext = nextTier ? nextTier.points - totalStars : 0;

  // Map points onto 3 equal visual segments: 0-200 (0-33.3%), 200-500 (33.3-66.6%), 500-1000 (66.6-100%)
  let trackFillPct = 0;
  if (totalStars >= 1000) {
    trackFillPct = 100;
  } else if (totalStars >= 500) {
    trackFillPct = 66.67 + ((totalStars - 500) / 500) * 33.33;
  } else if (totalStars >= 200) {
    trackFillPct = 33.33 + ((totalStars - 200) / 300) * 33.34;
  } else if (totalStars > 0) {
    trackFillPct = Math.max(4, (totalStars / 200) * 33.33);
  }

  return {
    tierLabel,
    nextLabel: nextTier ? nextTier.label : null,
    remainingToNext,
    trackFillPct: Math.min(100, Math.round(trackFillPct)),
  };
}

/** Crisp sawtooth SVG edge mimicking torn thermal paper against the warm backdrop. */
function SerratedPaperEdge({ flip = false }: { flip?: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 360 8"
      preserveAspectRatio="none"
      className={`block w-full h-[8px] text-white fill-current ${flip ? 'rotate-180' : ''}`}
    >
      <path d="M0,8 L6,0 L12,8 L18,0 L24,8 L30,0 L36,8 L42,0 L48,8 L54,0 L60,8 L66,0 L72,8 L78,0 L84,8 L90,0 L96,8 L102,0 L108,8 L114,0 L120,8 L126,0 L132,8 L138,0 L144,8 L150,0 L156,8 L162,0 L168,8 L174,0 L180,8 L186,0 L192,8 L198,0 L204,8 L210,0 L216,8 L222,0 L228,8 L234,0 L240,8 L246,0 L252,8 L258,0 L264,8 L270,0 L276,8 L282,0 L288,8 L294,0 L300,8 L306,0 L312,8 L318,0 L324,8 L330,0 L336,8 L342,0 L348,8 L354,0 L360,8 Z" />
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

  const sanitizeGuestDisplayName = (raw?: string | null): string => {
    const trimmed = (raw || '').trim();
    if (!trimmed) return '';
    if (/^(captain:|table\s+|dine-in guest|takeaway guest|table guest|guest$)/i.test(trimmed)) {
      return '';
    }
    return trimmed;
  };

  const cleanPhone = (settlement.customerPhone || '').replace(/\D/g, '');
  const payerCleanPhone = (settlement.payerPhone || settlement.customerPhone || '').replace(/\D/g, '');
  const cleanCustomerName = sanitizeGuestDisplayName(settlement.customerName);
  const payerDisplayName =
    sanitizeGuestDisplayName(settlement.payerName) || cleanCustomerName || 'Table Guest';

  const maskedPhone = cleanPhone.length >= 4 ? `+91 •••• ${cleanPhone.slice(-4)}` : '';
  const maskedPayerPhone = payerCleanPhone.length >= 4 ? `+91 •••• ${payerCleanPhone.slice(-4)}` : '';

  const settledDate = new Date(settlement.settledAt || Date.now());
  const dateLabel = settledDate.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const timeLabel = settledDate.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });

  const journey = resolveLoyaltyJourney(totalStars);
  const barcodeBars = buildBarcodePattern(settlement.invoiceNumber || settlement.restaurantName);
  const showRewardsPass = isPayer
    ? totalStars > 0 || earnedStars > 0 || cleanPhone.length === 10
    : true;

  return (
    <div className="min-h-screen bg-[#F5F3EE] text-zinc-900 flex flex-col font-sans print:bg-white animate-in fade-in duration-300">
      {/* CLEAN STICKY HEADER BAR */}
      <header className="sticky top-0 z-20 px-4 py-3 bg-[#F5F3EE]/90 backdrop-blur-md border-b border-zinc-200/70 print:hidden">
        <div className="max-w-md mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {settlement.logoUrl ? (
              <img
                src={getOptimizedImageUrl(settlement.logoUrl, 160)}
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
              <p className="text-[12.5px] font-bold text-zinc-900 tracking-tight truncate leading-tight">
                {settlement.restaurantName || 'Restaurant'}
              </p>
              <p className="text-[11px] text-zinc-500 font-medium truncate">
                Table {settlement.tableNo} · {timeLabel}
              </p>
            </div>
          </div>

          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/80 text-[11px] font-bold shrink-0">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
            Paid
          </span>
        </div>
      </header>

      {/* MAIN CONTENT */}
      <main className="max-w-md mx-auto w-full px-4 pt-5 pb-10 flex-1 flex flex-col gap-5">
        {/* ─── 1. PHYSICAL THERMAL BILL SLIP ─────────────────────────────────── */}
        <article className="relative drop-shadow-[0_18px_36px_rgba(24,24,27,0.08)] print:drop-shadow-none">
          <SerratedPaperEdge />

          <div className="bg-white border-x border-zinc-200/75 px-5 sm:px-6 pt-5 pb-5 relative overflow-hidden">
            {/* Brand Top Highlight */}
            <div
              className="w-9 h-1 rounded-full mx-auto mb-4"
              style={{ backgroundColor: primaryColor }}
            />

            {/* Clean Receipt Masthead */}
            <div className="text-center">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/80 text-[10.5px] font-bold uppercase tracking-wider mb-2.5">
                <CheckCircle2 size={12} strokeWidth={2.5} />
                <span>Payment Confirmed</span>
              </div>

              <h1 className="text-[20px] sm:text-[22px] font-extrabold tracking-tight text-zinc-950 leading-snug">
                {settlement.restaurantName || 'Restaurant'}
              </h1>

              <p className="mt-1 font-mono text-[10.5px] text-zinc-500 tracking-wide">
                Table {settlement.tableNo} · {dateLabel}, {timeLabel}
              </p>

              {/* Hero Paid Total */}
              <div className="mt-4">
                <span className="text-[10.5px] font-bold uppercase tracking-[0.16em] text-zinc-400 block">
                  Total Paid
                </span>
                <div className="mt-1 text-[34px] font-black tracking-tight text-zinc-950 tabular-nums leading-none">
                  {formatCurrency(settlement.grandTotal)}
                </div>
                <span className="inline-block mt-1.5 font-mono text-[10.5px] text-zinc-400">
                  Invoice #{settlement.invoiceNumber}
                </span>
              </div>

              {/* Concise Personalized Greeting */}
              <p className="mt-3 text-[12.5px] text-zinc-600 leading-relaxed max-w-xs mx-auto">
                {isPayer ? (
                  cleanCustomerName ? (
                    <>
                      Thank you, <strong className="text-zinc-900 font-semibold">{cleanCustomerName}</strong>! It was lovely serving Table {settlement.tableNo}.
                    </>
                  ) : (
                    <>Thank you for dining with us at Table {settlement.tableNo}. Hope to see you again!</>
                  )
                ) : (
                  <>
                    Settled by <strong className="text-zinc-900 font-semibold">{payerDisplayName}</strong> for Table {settlement.tableNo}. Thank you for dining with us!
                  </>
                )}
              </p>
            </div>

            {/* Perforated Tear Line with Side Ticket Cutouts */}
            <div className="relative my-5 flex items-center">
              <span
                aria-hidden="true"
                className="-ml-[30px] sm:-ml-[34px] w-5 h-5 rounded-full bg-[#F5F3EE] border border-zinc-200/80 shrink-0 print:bg-white"
              />
              <div className="flex-1 border-t border-dashed border-zinc-300 mx-1.5" />
              <span
                aria-hidden="true"
                className="-mr-[30px] sm:-mr-[34px] w-5 h-5 rounded-full bg-[#F5F3EE] border border-zinc-200/80 shrink-0 print:bg-white"
              />
            </div>

            {/* Collapsible Itemized Receipt Ledger */}
            <div>
              <button
                type="button"
                onClick={() => setShowItems((prev) => !prev)}
                className="w-full flex items-center justify-between py-1 text-left cursor-pointer group select-none"
              >
                <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-zinc-500 group-hover:text-zinc-900 transition-colors">
                  Bill Breakdown · {settlement.items.length} {settlement.items.length === 1 ? 'Item' : 'Items'}
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-zinc-400 group-hover:text-zinc-700 transition-colors print:hidden">
                  <span>{showItems ? 'Hide' : 'View'}</span>
                  {showItems ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                </span>
              </button>

              {showItems && (
                <div className="mt-2.5 animate-in fade-in duration-150">
                  {/* Dish Rows */}
                  <div className="divide-y divide-zinc-100 max-h-60 overflow-y-auto pr-0.5 print:max-h-none">
                    {settlement.items.map((item, idx) => (
                      <div key={idx} className="flex items-center justify-between py-2 gap-3 text-[13px]">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="w-6 h-5 rounded-md bg-zinc-100 text-zinc-700 font-mono font-bold text-[10.5px] flex items-center justify-center shrink-0 tabular-nums">
                            {item.count}×
                          </span>
                          <span className="font-medium text-zinc-800 truncate">
                            {item.name}
                          </span>
                        </div>

                        <span className="font-mono font-semibold text-zinc-900 text-[12.5px] tabular-nums shrink-0">
                          {formatCurrency(item.price * item.count)}
                        </span>
                      </div>
                    ))}
                  </div>

                  {/* Subtotal, Discounts & Taxes */}
                  <div className="mt-2 pt-3 border-t border-dashed border-zinc-300 space-y-1.5 text-[12px] text-zinc-600">
                    <div className="flex justify-between">
                      <span>Subtotal</span>
                      <span className="font-mono tabular-nums font-medium text-zinc-800">
                        {formatCurrency(settlement.subtotal)}
                      </span>
                    </div>

                    {settlement.discount > 0 && (
                      <div className="flex justify-between font-semibold" style={{ color: primaryColor }}>
                        <span>Stars Redeemed</span>
                        <span className="font-mono tabular-nums">-{formatCurrency(settlement.discount)}</span>
                      </div>
                    )}

                    {settlement.serviceChargeAmount && settlement.serviceChargeAmount > 0 ? (
                      <div className="flex justify-between">
                        <span>Service Charge</span>
                        <span className="font-mono tabular-nums font-medium text-zinc-800">
                          {formatCurrency(settlement.serviceChargeAmount)}
                        </span>
                      </div>
                    ) : null}

                    {settlement.isComposition ? (
                      <div className="flex justify-between text-zinc-400">
                        <span>Composition Scheme</span>
                        <span>No GST Charged</span>
                      </div>
                    ) : settlement.isInclusive ? (
                      <div className="flex justify-between text-zinc-500">
                        <span>GST (Included in price)</span>
                        <span className="font-mono tabular-nums">{formatCurrency(settlement.taxAmount)}</span>
                      </div>
                    ) : (
                      <div className="flex justify-between">
                        <span>GST (CGST + SGST)</span>
                        <span className="font-mono tabular-nums font-medium text-zinc-800">
                          {formatCurrency(settlement.taxAmount)}
                        </span>
                      </div>
                    )}

                    {(() => {
                      const computedRoundOff =
                        settlement.roundOff !== undefined
                          ? settlement.roundOff
                          : Math.round(
                              (settlement.grandTotal -
                                (settlement.subtotal -
                                  (settlement.discount || 0) +
                                  (settlement.serviceChargeAmount || 0) +
                                  (settlement.isInclusive || settlement.isComposition ? 0 : settlement.taxAmount || 0))) *
                                100
                            ) / 100;
                      if (Math.abs(computedRoundOff) < 0.005) return null;
                      return (
                        <div className="flex justify-between text-zinc-500">
                          <span>Round Off</span>
                          <span className="font-mono tabular-nums">
                            {computedRoundOff >= 0 ? '+' : '-'}
                            {formatCurrency(Math.abs(computedRoundOff))}
                          </span>
                        </div>
                      );
                    })()}

                    {/* Double-Rule Final Total Row */}
                    <div className="mt-2 pt-2.5 pb-1 border-t border-zinc-900/15 flex items-baseline justify-between text-zinc-950">
                      <span className="text-[13px] font-extrabold tracking-tight">Grand Total</span>
                      <span className="font-mono text-[15px] font-black tabular-nums">
                        {formatCurrency(settlement.grandTotal)}
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Subtle Thermal Barcode Footer */}
            <div className="mt-5 pt-3.5 border-t border-dashed border-zinc-200 flex flex-col items-center gap-1.5">
              <div aria-hidden="true" className="flex items-stretch justify-center gap-[2px] h-6 opacity-75">
                {barcodeBars.map((w, i) => (
                  <span key={i} className="bg-zinc-900 rounded-[0.5px]" style={{ width: `${w}px` }} />
                ))}
              </div>
              <span className="font-mono text-[9.5px] tracking-[0.16em] text-zinc-400 uppercase">
                #{settlement.invoiceNumber} · Verified Digital Check
              </span>
            </div>
          </div>

          <SerratedPaperEdge flip />
        </article>

        {/* ─── 2. SLEEK ARCHITECTURAL LOYALTY WALLET CARD ─────────────────────── */}
        {showRewardsPass && (
          <section
            aria-label="Rewards Wallet Card"
            className="relative rounded-[22px] bg-[#18181B] text-white p-5 border border-zinc-800 shadow-[0_18px_34px_-12px_rgba(24,24,27,0.35)] overflow-hidden"
          >
            {/* Clean architectural diagonal satin highlight (zero muddy blur blobs) */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0"
              style={{
                background:
                  'linear-gradient(135deg, rgba(255,255,255,0.06) 0%, rgba(255,255,255,0.0) 42%, rgba(255,255,255,0.025) 100%)',
              }}
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-0 inset-x-0 h-[2px]"
              style={{
                background: 'linear-gradient(90deg, transparent 0%, rgba(251,191,36,0.6) 50%, transparent 100%)',
              }}
            />

            {isPayer ? (
              <div className="relative z-10 space-y-4">
                {/* Header Row: Custom Crest + Restaurant Rewards + Earned Badge */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <RewardsCrestIcon />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[13.5px] font-bold tracking-tight text-white truncate">
                          {settlement.restaurantName || 'Restaurant'} Coins
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-amber-400/12 border border-amber-400/25 text-amber-300 text-[10px] font-bold tracking-wide shrink-0">
                          {journey.tierLabel}
                        </span>
                      </div>
                      <p className="text-[11px] text-zinc-400 truncate mt-0.5">
                        {maskedPhone ? `Saved to ${maskedPhone}` : '1 Coin = ₹1 on future visits'}
                      </p>
                    </div>
                  </div>

                  {earnedStars > 0 && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 text-[11px] font-bold tabular-nums shrink-0">
                      +{earnedStars} Coins
                    </span>
                  )}
                </div>

                {/* Big Balance Display */}
                <div className="flex items-baseline justify-between gap-3 pt-1">
                  <div>
                    <div className="flex items-baseline gap-2">
                      <span className="text-[32px] font-black tracking-tight text-white tabular-nums leading-none">
                        {totalStars}
                      </span>
                      <span className="text-[13px] font-bold text-amber-300">Coins</span>
                    </div>
                    <p className="text-[11.5px] text-zinc-400 mt-1">
                      Redeemable worth <strong className="text-emerald-400 font-semibold">₹{totalStars}</strong>
                    </p>
                  </div>

                  {/* Simple Before + Today Breakdown */}
                  <div className="text-right">
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-white/[0.05] border border-white/10 font-mono text-[10.5px] text-zinc-300 tabular-nums">
                      <span className="text-zinc-400">{previousStars}</span>
                      <span className="text-zinc-500">+</span>
                      <span className="text-amber-300 font-bold">{earnedStars}</span>
                      <span className="text-zinc-500">=</span>
                      <span className="text-white font-bold">{totalStars} Coins</span>
                    </span>
                  </div>
                </div>

                {/* 4-Milestone Visual Progress Track (Nodes centered cleanly on track) */}
                <div className="pt-1 space-y-2">
                  <div className="relative pt-0.5">
                    <div className="absolute left-3 right-3 top-[9px] h-[3px] -translate-y-1/2 rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-amber-500 to-amber-300 transition-all duration-500"
                        style={{ width: `${journey.trackFillPct}%` }}
                      />
                    </div>

                    <div className="relative z-10 flex items-start justify-between">
                      {LOYALTY_MILESTONES.map((step) => {
                        const reached = totalStars >= step.points;
                        return (
                          <div key={step.label} className="flex flex-col items-center gap-1.5">
                            <span
                              className={`w-3.5 h-3.5 rounded-full flex items-center justify-center border transition-colors ${
                                reached
                                  ? 'bg-amber-400 border-amber-300 text-zinc-950 shadow-[0_0_8px_rgba(251,191,36,0.35)]'
                                  : 'bg-zinc-900 border-zinc-700 text-transparent'
                              }`}
                            >
                              <Check size={9} strokeWidth={3} />
                            </span>
                            <span
                              className={`text-[10px] font-semibold tracking-tight ${
                                reached ? 'text-zinc-200' : 'text-zinc-500'
                              }`}
                            >
                              {step.label}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <p className="text-[11px] text-zinc-400 text-center pt-0.5">
                    {journey.nextLabel ? (
                      <>
                        <strong className="text-zinc-200 font-semibold">{journey.remainingToNext} coins</strong> away from{' '}
                        <span className="text-amber-300 font-semibold">{journey.nextLabel}</span> tier
                      </>
                    ) : (
                      <span className="text-amber-300 font-semibold">Highest VIP tier unlocked</span>
                    )}
                  </p>
                </div>

                {settlement.discount > 0 && (
                  <div className="pt-2.5 border-t border-white/10 flex items-center justify-between text-[11.5px]">
                    <span className="text-zinc-400">Redeemed on this check</span>
                    <span className="font-mono font-bold text-emerald-400">
                      -{Math.round(settlement.discount)} Coins ({formatCurrency(settlement.discount)} saved)
                    </span>
                  </div>
                )}
              </div>
            ) : (
              /* Companion Guest View */
              <div className="relative z-10 space-y-3">
                <div className="flex items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <RewardsCrestIcon />
                    <div className="min-w-0">
                      <p className="text-[11px] font-semibold text-zinc-400">{settlement.restaurantName || 'Restaurant'} Coins</p>
                      <h3 className="text-[13.5px] font-bold text-white truncate">
                        +{earnedStars} Coins credited to {payerDisplayName}
                      </h3>
                    </div>
                  </div>
                  {maskedPayerPhone && (
                    <span className="font-mono text-[10px] text-zinc-400 shrink-0">
                      {maskedPayerPhone}
                    </span>
                  )}
                </div>

                <div className="pt-2.5 border-t border-white/10 flex items-center justify-between text-[12px]">
                  <span className="text-zinc-400">Your Personal Balance</span>
                  <span className="font-mono font-bold text-amber-300 tabular-nums">
                    {totalStars} Coins (Worth ₹{totalStars})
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
            className="flex-1 py-3.5 px-4 rounded-2xl bg-zinc-900 hover:bg-black active:scale-[0.99] text-white font-bold text-[13px] flex items-center justify-center gap-2 shadow-xs transition-all cursor-pointer"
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
          <span>Ask your captain anytime if you need a printed paper copy.</span>
        </p>
      </main>
    </div>
  );
}
