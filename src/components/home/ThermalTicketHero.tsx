"use client";

import { useEffect, useRef, useState } from "react";

const featureSlips = [
  {
    label: "MENU STUDIO",
    before: "Your menu, ",
    highlight: "your brand.",
    detail: "Logo · colour · photos · layout",
  },
  {
    label: "GUEST ORDERING",
    before: "Guests order ",
    highlight: "their way.",
    detail: "No app · portions · add-ons",
  },
  {
    label: "RESTAURANT POS",
    before: "One POS for ",
    highlight: "the whole shift.",
    detail: "Dine-in · takeaway · reports",
  },
  {
    label: "OFFLINE BILLING",
    before: "No internet? ",
    highlight: "Keep billing.",
    detail: "Local billing · sync on reconnect",
  },
];

export function ThermalTicketHero() {
  const stageRef = useRef<HTMLDivElement>(null);
  const [isInView, setIsInView] = useState(false);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const updatePreference = () => setPrefersReducedMotion(query.matches);
    updatePreference();
    query.addEventListener("change", updatePreference);
    return () => query.removeEventListener("change", updatePreference);
  }, []);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    const observer = new IntersectionObserver(
      ([entry]) => setIsInView(entry.isIntersecting && entry.intersectionRatio >= 0.35),
      { threshold: [0, 0.35] },
    );
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={stageRef}
      role="group"
      aria-label="TableTapy feature showcase: branded menu, flexible guest ordering, restaurant POS, and offline billing printed on moving slips."
      className={`tt-feature-slip-stage relative mx-auto flex h-[410px] w-full max-w-[430px] items-end justify-center sm:h-[430px] lg:h-[450px] ${isInView && !prefersReducedMotion ? "tt-feature-showcase-in-view" : ""}`}
    >
      <div className="pointer-events-none absolute inset-x-[8%] top-[10%] h-[65%] rounded-full bg-[radial-gradient(ellipse_at_center,rgba(228,98,84,0.12),transparent_70%)] blur-2xl" />

      <div aria-hidden="true" className="tt-feature-connector absolute -left-8 top-[52%] hidden h-px w-8 bg-[#C86256]/35 lg:block">
        <span className="tt-feature-connector-pulse absolute left-0 top-1/2 h-1.5 w-1.5 -translate-y-1/2 rounded-full bg-[#C86256]" />
      </div>

      <div aria-hidden="true" className="absolute bottom-[112px] left-1/2 z-[15] h-[275px] w-[222px] -translate-x-1/2 sm:bottom-[120px] sm:h-[290px] sm:w-[240px]">
        <div className="absolute inset-0 translate-x-[7px] translate-y-[7px] rotate-[2.4deg] border border-[#E1E3E6] bg-[#FAFAF9] shadow-[0_12px_24px_-20px_rgba(24,24,27,0.38)]" />
        <div className="absolute inset-0 -translate-x-[5px] translate-y-[3px] rotate-[-1.6deg] border border-[#E5E6E8] bg-white shadow-[0_14px_24px_-20px_rgba(24,24,27,0.28)]" />
      </div>

      <div aria-hidden="true" className="tt-feature-slip-window absolute bottom-[118px] left-1/2 z-20 h-[275px] w-[214px] -translate-x-1/2 overflow-hidden shadow-[0_18px_32px_-24px_rgba(24,24,27,0.36)] sm:bottom-[126px] sm:h-[290px] sm:w-[232px]">
        <div className="tt-feature-slip-track">
          {[...featureSlips, featureSlips[0]].map((slip, index) => (
            <article key={`${slip.label}-${index}`} className="relative flex h-[275px] flex-col justify-center overflow-hidden border-x border-t border-[#E2E4E7] bg-white px-5 pb-7 pt-8 shadow-[inset_0_1px_0_rgba(255,255,255,0.96),0_10px_18px_-18px_rgba(24,24,27,0.45)] sm:h-[290px] sm:px-6">
              <div className="absolute inset-x-0 top-0 h-[3px] bg-[#E46254]" />
              <div className="absolute inset-x-0 top-[3px] h-3 bg-gradient-to-b from-zinc-900/[0.055] to-transparent" />
              <p className="font-mono text-[8px] font-semibold tracking-[0.18em] text-[#B45247] sm:text-[9px]">{slip.label}</p>
              <h2 className="mt-4 font-serif text-[22px] font-semibold leading-[1.08] tracking-[-0.035em] text-[#202124] sm:text-[25px]">
                {slip.before}<span className="text-[#C86256]">{slip.highlight}</span>
              </h2>
              <div className="my-4 h-px w-10 bg-[#C86256]" />
              <p className="font-mono text-[9px] leading-[1.65] text-[#52525B] sm:text-[10px]">{slip.detail}</p>
              <div className="absolute inset-x-0 bottom-0 border-b-2 border-dashed border-[#D4D4D8]" />
            </article>
          ))}
        </div>
      </div>

      <p className="sr-only">The QR menu can match the restaurant’s brand and layout. Guests can choose photos, portions, and add-ons. TableTapy POS brings dine-in, takeaway, and reports together. Billing continues locally during internet interruptions, and queued changes sync after reconnecting.</p>

      <div className="tt-printer-body relative z-10 h-[118px] w-full max-w-[292px] rounded-[24px] border border-[#E0E2E5] bg-[#FCFCFB] px-5 shadow-[0_30px_44px_-28px_rgba(24,24,27,0.28),inset_0_1px_0_rgba(255,255,255,0.98)] sm:h-[126px] sm:w-[316px] sm:max-w-none">
        <div className="absolute -bottom-1.5 left-7 right-7 h-3 rounded-b-full bg-[#DCDDDF]/80 shadow-[0_5px_8px_-6px_rgba(24,24,27,0.55)]" />
        <div className="absolute inset-x-5 top-3 h-[2px] bg-[#E46254]" />
        <div className="absolute left-1/2 top-0 z-30 h-[7px] w-[214px] -translate-x-1/2 rounded-full bg-[#242528] shadow-[inset_0_2px_3px_rgba(0,0,0,0.56)] sm:w-[232px]" />
        <div className="absolute inset-x-0 bottom-0 h-[42px] rounded-b-[23px] border-t border-[#E5E5E7] bg-[#F5F5F4]" />
        <img
          src="/logo-header.png"
          alt="TableTapy"
          className="absolute bottom-[11px] left-1/2 z-10 h-[22px] w-auto -translate-x-1/2 opacity-100 sm:h-6"
        />
        <span className="tt-printer-status absolute bottom-[18px] right-5 z-10 h-1.5 w-1.5 rounded-full bg-[#E46254]" />
      </div>
    </div>
  );
}
