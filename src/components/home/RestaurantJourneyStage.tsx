"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronRight, Pause, Play, Plus, Printer, Search, Wifi } from "lucide-react";

type Step = 0 | 1 | 2;

const STEP_SECONDS = 5;
const JOURNEY_SECONDS = STEP_SECONDS * 3;

const stages = [
  {
    label: "Guest orders",
    title: "The guest scans and places an order.",
    description: "The menu opens in their phone browser. Their selections go straight into the table order.",
  },
  {
    label: "Table 04 updates",
    title: "The floor plan marks Table 04.",
    description: "Staff can spot the new order and its items at a glance.",
  },
  {
    label: "Kitchen ticket prints",
    title: "The counter sends the ticket through.",
    description: "The POS prepares the kitchen ticket and customer bill for printing.",
  },
] as const;

export function RestaurantJourneyStage() {
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [isVisible, setIsVisible] = useState(false);
  const [hasStarted, setHasStarted] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const stageRef = useRef<HTMLElement>(null);
  const hasEntered = useRef(false);

  const step = Math.min(2, Math.floor(elapsedSeconds / STEP_SECONDS)) as Step;
  const elapsedInStep = Math.min(STEP_SECONDS, elapsedSeconds - step * STEP_SECONDS);
  const finished = elapsedSeconds >= JOURNEY_SECONDS;

  useEffect(() => {
    const target = stageRef.current;
    if (!target) return;

    const observer = new IntersectionObserver(([entry]) => {
      const visible = entry.isIntersecting;
      setIsVisible(visible);
      if (visible && !hasEntered.current) {
        hasEntered.current = true;
        setHasStarted(true);
      }
    }, { threshold: 0.12, rootMargin: "-8% 0px -18% 0px" });

    observer.observe(target);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!isVisible || isPaused || finished) return;
    const timer = window.setTimeout(() => {
      setElapsedSeconds((current) => Math.min(JOURNEY_SECONDS, Number((current + 0.1).toFixed(1))));
    }, 120);
    return () => window.clearTimeout(timer);
  }, [elapsedSeconds, finished, isPaused, isVisible]);

  function selectStage(index: number) {
    setElapsedSeconds(index * STEP_SECONDS + 0.1);
    setIsPaused(true);
  }

  function replay() {
    setElapsedSeconds(0);
    setIsPaused(false);
    setHasStarted(true);
  }

  return (
    <section ref={stageRef} aria-labelledby="journey-title" className="overflow-hidden rounded-[26px] border border-zinc-200/90 bg-[linear-gradient(180deg,#fff_0%,#faf9f8_100%)] shadow-[0_24px_80px_-40px_rgba(35,28,25,0.28)] sm:rounded-[30px]">
      <div className="px-4 pt-6 sm:px-7 sm:pt-8 lg:px-9 lg:pt-9">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <p className="text-[10px] font-semibold tracking-[0.18em] text-[#C86256]">ONE ORDER, ALL THE WAY THROUGH</p>
            <h2 id="journey-title" className="mt-2 text-[26px] font-semibold leading-tight tracking-[-0.045em] text-zinc-950 sm:text-3xl">Follow an order through the restaurant.</h2>
            <p className="mt-2 max-w-xl text-sm leading-6 text-slate-600">From a guest’s phone to the floor plan and kitchen printer.</p>
          </div>
          <p className="shrink-0 text-[11px] font-medium text-slate-500" aria-live="polite">{isVisible && hasStarted ? `STEP 0${step + 1} / 03` : "A 15-second product walkthrough"}</p>
        </div>

        <div className="mt-5 grid grid-cols-3 border-y border-zinc-200/90">
          {stages.map(({ label }, index) => (
            <button
              key={label}
              type="button"
              aria-current={step === index ? "step" : undefined}
              onClick={() => selectStage(index)}
              className={`group relative flex min-h-[48px] min-w-0 items-center px-1 text-left text-[11px] font-semibold transition sm:min-h-[54px] sm:px-3 sm:text-xs ${step === index ? "text-zinc-950" : "text-slate-400 hover:text-zinc-700"}`}
            >
              <span className={`mr-2 hidden font-mono text-[10px] sm:inline ${step === index ? "text-[#C86256]" : "text-slate-400"}`}>0{index + 1}</span>
              <span className="truncate">{label}</span>
              <span className="absolute inset-x-0 bottom-0 h-[2px] bg-transparent">
                <span className={`block h-full bg-[#E46254] ${step === index && isVisible && !isPaused && !finished ? "transition-[width] duration-100" : "transition-none"}`} style={{ width: `${index < step ? 100 : index === step ? (elapsedInStep / STEP_SECONDS) * 100 : 0}%` }} />
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className="grid items-center gap-5 px-3 py-5 sm:px-6 sm:py-7 lg:grid-cols-[minmax(190px,0.34fr)_minmax(0,0.66fr)] lg:gap-7 lg:px-8">
        <div className="hidden min-w-0 lg:block">
          <PhoneMockup step={step} elapsed={elapsedInStep} />
        </div>
        <div className="hidden min-w-0 lg:block">
          <TerminalMockup step={step} elapsed={elapsedInStep} />
        </div>
        <div className="min-w-0 lg:hidden">
          {step === 0 && <PhoneMockup step={step} elapsed={elapsedInStep} mobile />}
          {step === 1 && <FloorPlan active mobile />}
          {step === 2 && <TerminalMockup step={step} elapsed={elapsedInStep} mobile />}
        </div>
      </div>

      <div className="flex flex-col items-center border-t border-zinc-200/90 px-4 py-4 text-center sm:py-5">
        <p className="text-[13px] font-semibold tracking-[-0.015em] text-zinc-950 sm:text-sm">
          {hasStarted && isVisible ? stages[step].title : "A guest order, from scan to service."}
        </p>
        <p className="mt-1 max-w-2xl text-[11px] leading-5 text-slate-500 sm:text-xs">
          {hasStarted && isVisible ? stages[step].description : "Scroll here to watch the guest menu, floor plan, and kitchen ticket work together."}
        </p>
        <div className="mt-3 flex items-center gap-2">
          <button type="button" onClick={() => setIsPaused((paused) => !paused)} disabled={!hasStarted || finished} className="inline-flex min-h-9 items-center justify-center gap-2 rounded-full border border-zinc-200 bg-white px-3 text-[11px] font-medium text-zinc-700 transition hover:border-zinc-300 hover:text-zinc-950 disabled:cursor-default disabled:opacity-50">
            {isPaused ? <Play size={12} /> : <Pause size={12} />}{isPaused ? "Resume" : "Pause"}
          </button>
          {finished ? (
            <button type="button" onClick={replay} className="inline-flex min-h-9 items-center justify-center rounded-full bg-zinc-900 px-4 text-[11px] font-semibold text-white transition hover:bg-zinc-800">Replay story</button>
          ) : isPaused ? (
            <span className="text-[10px] text-slate-500">Choose a stage above or resume.</span>
          ) : (
            <span className="text-[10px] text-slate-500">{isVisible ? "Playing while this story is on screen" : "Starts when this story comes into view"}</span>
          )}
        </div>
      </div>
      <p className="pb-3 text-center text-[10px] leading-4 text-slate-500 lg:hidden">The screen changes with each step. Tap a stage above to revisit it.</p>
    </section>
  );
}

function DietaryMark({ veg }: { veg: boolean }) {
  return <span aria-label={veg ? "Vegetarian" : "Non-vegetarian"} className={`inline-flex h-3 w-3 shrink-0 items-center justify-center rounded-[3px] border ${veg ? "border-emerald-600" : "border-rose-600"}`}><span className={`h-1 w-1 ${veg ? "rounded-full bg-emerald-600" : "bg-rose-600"}`} /></span>;
}

function PhoneMockup({ step, elapsed, mobile = false }: { step: Step; elapsed: number; mobile?: boolean }) {
  const hasBiryani = step > 0 || elapsed >= 0.8;
  const naanQty = step > 0 ? 2 : elapsed >= 1.8 ? 2 : elapsed >= 1.3 ? 1 : 0;
  const showCart = step === 0 && elapsed >= 2.8 && elapsed < 4.1;
  const sent = step > 0 || elapsed >= 4.1;

  return (
    <div className={`relative mx-auto aspect-[9/19.5] w-full max-w-[226px] overflow-hidden rounded-[38px] border-[6px] border-zinc-900 bg-zinc-900 p-[3px] shadow-[0_22px_45px_-24px_rgba(21,18,17,0.48)] ${mobile ? "max-w-[220px]" : ""}`}>
      <div className="absolute left-1/2 top-2 z-20 h-3.5 w-[68px] -translate-x-1/2 rounded-full bg-zinc-900" />
      <div className="relative h-full overflow-hidden rounded-[31px] bg-[#FBFAF8] text-zinc-900">
        <div className="flex h-7 items-center justify-between px-4 pt-1 font-mono text-[8px]"><span>19:42</span><span className="flex items-center gap-1"><Wifi size={9} /> 92%</span></div>
        {sent ? (
          <div className="grid h-[calc(100%-1.75rem)] place-items-center px-5 text-center">
            <div>
              <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-emerald-100 text-emerald-700"><Check size={24} strokeWidth={2.5} /></div>
              <h3 className="mt-4 text-[15px] font-bold tracking-tight">Order #104 placed</h3>
              <p className="mt-2 text-[10px] leading-[1.6] text-slate-500">Table 04 is active. The restaurant has received your order.</p>
              <span className="mt-4 inline-flex rounded-full bg-emerald-50 px-3 py-2 font-mono text-[9px] text-emerald-700">3 ITEMS · ₹470.00</span>
            </div>
          </div>
        ) : (
          <>
            <div className="border-b border-zinc-200 bg-white px-3.5 pb-2.5 pt-1">
              <div className="flex items-center justify-between">
                <div className="flex min-w-0 items-center gap-2">
                  <img src="/tap-bite-logo.png" alt="" className="h-8 w-8 shrink-0 rounded-[9px] object-cover" />
                  <div className="min-w-0"><p className="truncate text-[11px] font-bold">Tap Bite</p><p className="mt-0.5 text-[7px] font-semibold tracking-[0.18em] text-slate-500">DINE-IN · TABLE 04</p></div>
                </div>
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-zinc-200 text-zinc-500"><span className="text-[11px]">▢</span></span>
              </div>
              <div className="mt-2.5 flex h-7 items-center gap-1.5 rounded-lg bg-slate-100 px-2 text-[8px] text-slate-400"><Search size={10} />Search dishes</div>
            </div>
            <div className="relative">
              <div className="flex gap-1.5 overflow-x-auto px-3 py-2.5 text-[8px] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">{["All", "Main Course", "Ice Creams", "Drinks"].map((category, index) => <span key={category} className={`shrink-0 rounded-full px-2 py-1 ${index === 0 ? "bg-[#C90008] text-white" : "bg-white text-slate-500"}`}>{category}</span>)}</div>
              <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 w-5 bg-gradient-to-l from-[#FBFAF8] to-transparent" />
            </div>
            <div className="space-y-1.5 px-3 pb-16">
              <PhoneDish name="Chicken Dum Biryani" price="₹340.00" veg={false} qty={hasBiryani ? 1 : 0} />
              <PhoneDish name="Paneer Butter Masala" price="₹290.00" veg qty={0} />
              <PhoneDish name="Butter Garlic Naan" price="₹65.00" veg qty={naanQty} />
              <PhoneDish name="Cold Brew Coffee" price="₹160.00" veg qty={0} />
            </div>
            {showCart && <div className="absolute inset-x-2 bottom-2 rounded-xl border border-zinc-200 bg-white p-2.5 shadow-lg"><div className="flex items-center justify-between text-[9px]"><span className="font-medium">3 items in cart</span><span className="font-mono font-bold">₹470.00</span></div><div className="mt-2 flex min-h-8 items-center justify-center gap-1 rounded-lg bg-[#C90008] text-[9px] font-bold text-white">Place Table Order <ChevronRight size={11} /></div></div>}
            {!showCart && <div className="absolute inset-x-2 bottom-2 flex h-9 items-center justify-center rounded-full bg-[#C90008] text-[10px] font-bold text-white shadow-[0_5px_16px_rgba(201,0,8,0.18)]">Add to order</div>}
          </>
        )}
      </div>
    </div>
  );
}

function PhoneDish({ name, price, veg, qty }: { name: string; price: string; veg: boolean; qty: number }) {
  return (
    <article className={`rounded-[11px] border bg-white px-2 py-2 transition-colors ${qty ? "border-[#E46254]/55" : "border-zinc-200"}`}>
      <div className="flex items-center gap-2">
        <DietaryMark veg={veg} />
        <div className="min-w-0 flex-1"><p className="truncate text-[9px] font-semibold leading-4">{name}</p><p className="mt-0.5 font-mono text-[8px] text-slate-500">{price}</p></div>
        <button type="button" aria-label={`${qty ? "Added" : "Add"} ${name}${qty ? `, quantity ${qty}` : ""}`} className={`grid h-6 min-w-6 place-items-center rounded-md px-1 text-[8px] font-bold text-white ${qty ? "bg-[#E46254]" : "bg-[#C90008]"}`}>{qty || <Plus size={10} />}</button>
      </div>
    </article>
  );
}

function TerminalMockup({ step, elapsed, mobile = false }: { step: Step; elapsed: number; mobile?: boolean }) {
  const receiptVisible = step === 2 && elapsed >= 2.1;
  return (
    <div className={`grid items-center gap-4 ${mobile ? "mx-auto max-w-[620px]" : "grid-cols-[minmax(0,1fr)_128px] gap-4 xl:grid-cols-[minmax(0,1fr)_146px] xl:gap-5"}`}>
      <div className="min-w-0">
        <div className={`overflow-hidden border-[5px] border-zinc-800 bg-white shadow-[0_24px_48px_-28px_rgba(15,23,42,0.42)] ${mobile ? "rounded-2xl" : "aspect-[16/10] rounded-[18px]"}`}>
          <div className="flex h-9 items-center justify-center border-b border-zinc-200 bg-white px-3"><img src="/logo-header.png" alt="TableTapy" className="h-5 w-auto" /></div>
          {step === 2 ? <PosTicket mobile={mobile} receiptVisible={receiptVisible} /> : <FloorPlan active={step === 1} mobile={mobile} />}
        </div>
        {!mobile && <><div className="relative z-10 mx-auto flex h-3 w-[42%] items-center justify-center rounded-b-2xl border-x border-b border-zinc-400 bg-gradient-to-b from-zinc-200 to-zinc-100"><span className="h-1 w-[72%] rounded-full bg-zinc-500" /></div><div className="mx-auto h-4 w-[24%] rounded-b-lg bg-zinc-300" /></>}
      </div>
      <div className={mobile ? "mt-2" : ""}>
        {receiptVisible ? <ThermalReceipt mobile={mobile} /> : <PrinterPlaceholder mobile={mobile} />}
      </div>
    </div>
  );
}

function FloorPlan({ active, mobile = false }: { active: boolean; mobile?: boolean }) {
  const tables = [
    ["T-01", "4 Pax", "Vacant", "green"], ["T-02", "2 Pax", "Vacant", "green"], ["T-03", "6 Pax", "Dining · 28m · ₹1,420", "amber"], ["T-04", "4 Pax", active ? "NEW QR ORDER · 3 items · ₹470" : "Vacant", active ? "coral" : "green"],
    ["T-05", "8 Pax", "Vacant", "green"], ["T-06", "4 Pax", "Dining · 14m · ₹890", "rose"], ["T-07", "4 Pax", "Vacant", "green"], ["T-08", "2 Pax", "Vacant", "green"],
  ] as const;

  return (
    <div className={`bg-[#F8FAFB] text-zinc-900 ${mobile ? "rounded-2xl border border-zinc-200 p-3 shadow-[0_16px_35px_-25px_rgba(15,23,42,0.35)] sm:p-4" : "h-[calc(100%-2.25rem)] p-3 xl:p-4"}`}>
      <div className={`flex ${mobile ? "flex-col gap-2.5" : "items-center justify-between gap-2"}`}>
        <div><p className={`${mobile ? "text-sm" : "text-[10px] xl:text-xs"} font-bold`}>Main Floor Dining Hall</p><p className="mt-0.5 text-[9px] text-slate-500">8 tables active</p></div>
        <div className="flex min-w-0 gap-1 overflow-x-auto text-[8px] [scrollbar-width:none]"><span className="shrink-0 rounded-md bg-zinc-900 px-2 py-1.5 text-white">All Zones</span><span className="shrink-0 rounded-md border border-zinc-200 bg-white px-2 py-1.5">Main Hall (6)</span><span className="shrink-0 rounded-md border border-zinc-200 bg-white px-2 py-1.5">Rooftop (2)</span></div>
      </div>
      {active && <div className="mt-3 flex items-center gap-2 rounded-lg border border-[#E46254]/25 bg-[#E46254]/10 px-2.5 py-2 text-[9px] font-medium text-[#A9483F] sm:px-3"><span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#E46254]" />New QR order · Table 04 · 1 Biryani, 2 Naan</div>}
      <div className={`mt-3 grid grid-cols-2 gap-1.5 sm:grid-cols-4 sm:gap-2 ${mobile ? "" : ""}`}>
        {tables.map(([name, capacity, status, color]) => (
          <div key={name} className={`min-h-[61px] rounded-lg border p-1.5 transition sm:min-h-[67px] sm:rounded-xl sm:p-2 ${color === "green" ? "border-emerald-200 bg-emerald-50/70" : color === "amber" ? "border-amber-200 bg-amber-50/80" : color === "rose" ? "border-rose-300 bg-rose-50/80" : "border-[#E46254] bg-[#FFF3F1] ring-1 ring-[#E46254]/20"}`}>
            <p className="font-mono text-[9px] font-bold sm:text-[10px]">{name}</p>
            <p className="mt-0.5 text-[7px] text-slate-500 sm:text-[8px]">{capacity}</p>
            <p className={`mt-1.5 line-clamp-2 text-[7px] font-semibold leading-[1.25] sm:text-[8px] ${color === "green" ? "text-emerald-700" : color === "amber" ? "text-amber-700" : color === "rose" ? "text-rose-700" : "text-[#B34D43]"}`}>{status}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

function PosTicket({ mobile, receiptVisible }: { mobile: boolean; receiptVisible: boolean }) {
  return (
    <div className={`bg-[#F8FAFB] text-zinc-900 ${mobile ? "grid gap-2.5 p-3 sm:grid-cols-[1.1fr_0.9fr]" : "grid h-[calc(100%-2.25rem)] grid-cols-[1.15fr_0.85fr]"}`}>
      <div className={`${mobile ? "rounded-xl border border-zinc-200 bg-white p-3" : "p-2.5 xl:p-3"}`}>
        <div className="flex items-start justify-between gap-2"><div><p className="text-[9px] font-bold sm:text-[10px]">TABLE T-04 · DINE-IN</p><p className="mt-1 text-[7px] text-slate-500 sm:text-[8px]">4 PAX · Order #104</p></div><span className="rounded-md bg-rose-50 px-1.5 py-1 font-mono text-[6px] text-rose-700 sm:text-[7px]">LIVE ORDER</span></div>
        <div className="mt-3 space-y-2">
          {[["1×", "Chicken Dum Biryani", "₹340.00", "Less spicy"], ["2×", "Butter Garlic Naan", "₹130.00", ""]].map(([qty, item, amount, note]) => (
            <div key={item} className="flex items-start justify-between gap-2 border-b border-zinc-100 pb-2 text-[8px] sm:text-[9px]"><div><p className="font-semibold">{qty} {item}</p>{note && <p className="mt-0.5 text-[7px] text-slate-500">Note: {note}</p>}</div><span className="shrink-0 font-mono">{amount}</span></div>
          ))}
        </div>
      </div>
      <div className={`${mobile ? "rounded-xl border border-zinc-200 bg-white p-3" : "border-l border-zinc-200 bg-white p-2.5 xl:p-3"}`}>
        <p className="text-[9px] font-semibold sm:text-[10px]">Payment</p>
        <div className="mt-2 space-y-1.5 font-mono text-[7px] text-slate-500 sm:text-[8px]"><p className="flex justify-between"><span>Subtotal</span><span>₹470.00</span></p><p className="flex justify-between"><span>CGST + SGST</span><span>₹23.50</span></p><p className="flex justify-between border-t border-zinc-200 pt-1.5 text-[10px] font-bold text-[#C86256]"><span>Payable</span><span>₹493.50</span></p></div>
        <div className={`mt-3 flex min-h-8 items-center justify-center gap-1 rounded-lg px-1 text-center text-[7px] font-bold text-white sm:text-[8px] ${receiptVisible ? "bg-emerald-600" : "bg-[#E46254]"}`}><Printer size={11} />{receiptVisible ? "Print sent" : "Settle bill · print"}</div>
      </div>
    </div>
  );
}

function PrinterPlaceholder({ mobile }: { mobile: boolean }) {
  return (
    <div className={`mx-auto w-full max-w-[132px] text-center ${mobile ? "max-w-[180px]" : ""}`}>
      <div className="relative mx-auto flex h-[104px] w-[72px] items-start justify-center border border-dashed border-zinc-300 bg-white/70 pt-3 sm:h-[130px] sm:w-[86px]">
        <div className="space-y-2 px-2"><p className="text-[6px] font-semibold text-zinc-500">KITCHEN TICKET</p><div className="space-y-1"><span className="block h-px w-full bg-zinc-200"/><span className="block h-px w-4/5 bg-zinc-200"/><span className="block h-px w-full bg-zinc-200"/><span className="block h-px w-3/4 bg-zinc-200"/></div></div>
      </div>
      <div className="relative z-10 mx-auto -mt-1 h-[42px] w-[108px] rounded-[10px] bg-zinc-800 sm:h-[48px] sm:w-[124px]"><div className="absolute left-3 right-3 top-3 h-3 rounded-sm bg-zinc-950"/><span className="absolute right-3 top-1.5 h-1.5 w-1.5 rounded-full bg-[#E46254]"/></div>
      <p className="mt-2 text-[8px] font-semibold tracking-[0.12em] text-slate-500">THERMAL PRINTER</p>
    </div>
  );
}

function ThermalReceipt({ mobile }: { mobile: boolean }) {
  return (
    <div className={`mx-auto w-full max-w-[132px] text-center ${mobile ? "max-w-[190px]" : ""}`}>
      <div key="receipt" className="tt-receipt-feed relative z-0 mx-auto w-[72px] border-x border-t border-zinc-300 bg-[#FDFCF7] px-2 py-2 text-left font-mono text-[6px] leading-[1.55] text-zinc-800 shadow-[0_4px_10px_-8px_rgba(0,0,0,0.4)] sm:w-[86px] sm:text-[6.5px]">
        <p className="text-center text-[6.5px] font-black tracking-wide sm:text-[7px]">TABLETAPY BISTRO</p>
        <p className="text-center font-bold">CUSTOMER BILL</p>
        <div className="my-1 border-t border-dashed border-zinc-400" />
        <p className="flex justify-between"><span>TABLE T-04</span><span>19:43</span></p>
        <p className="mt-1 flex justify-between gap-1"><span>1 × Biryani</span><span>₹340</span></p>
        <p className="flex justify-between gap-1"><span>2 × Naan</span><span>₹130</span></p>
        <p className="mt-1 flex justify-between border-t border-zinc-300 pt-1 font-black"><span>TOTAL</span><span>₹493.50</span></p>
        <div className="my-2 border-t-2 border-dashed border-zinc-400" />
        <p className="text-center font-black">KITCHEN TICKET</p>
        <p className="mt-1 font-bold">KOT #104 · T-04</p>
        <p className="mt-1">1 × Chicken Dum Biryani</p>
        <p className="mt-0.5">Note: Less spicy</p>
        <p className="mt-1">2 × Butter Garlic Naan</p>
        <div className="my-2 border-t border-dashed border-zinc-400" />
        <p className="text-center font-bold">FOR THE KITCHEN</p>
      </div>
      <div className="relative z-10 mx-auto -mt-px h-[42px] w-[108px] rounded-[10px] bg-zinc-800 sm:h-[48px] sm:w-[124px]"><div className="absolute left-3 right-3 top-3 h-3 rounded-sm bg-zinc-950"/><span className="absolute right-3 top-1.5 h-1.5 w-1.5 rounded-full bg-emerald-400"/></div>
      <p className="mt-2 text-[8px] font-semibold tracking-[0.12em] text-emerald-700">PRINT SENT</p>
    </div>
  );
}
