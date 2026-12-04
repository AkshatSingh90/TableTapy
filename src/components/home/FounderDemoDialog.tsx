"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, X } from "lucide-react";

type FounderDemoDialogProps = { compact?: boolean };

export function FounderDemoDialog({ compact = false }: FounderDemoDialogProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [attemptedSubmit, setAttemptedSubmit] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    closeRef.current?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAttemptedSubmit(true);
  }

  return (
    <>
      <button
        type="button"
        onClick={() => { setAttemptedSubmit(false); setIsOpen(true); }}
        aria-haspopup="dialog"
        className={compact
          ? "inline-flex min-h-10 shrink-0 items-center justify-center rounded-lg bg-[#E46254] px-3 text-[11px] font-semibold text-white transition hover:bg-[#d95749] sm:px-4 sm:text-xs"
          : "group inline-flex min-h-[56px] w-full items-center justify-center gap-3 rounded-xl bg-[#E46254] px-6 text-sm font-semibold text-white shadow-[0_14px_28px_-16px_rgba(228,98,84,0.58)] transition-all duration-200 hover:-translate-y-0.5 hover:bg-[#D95749] hover:shadow-[0_18px_34px_-16px_rgba(228,98,84,0.68)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#E46254]/20 sm:w-auto"}
      >
        {compact
          ? <><span className="hidden sm:inline">Book a Demo with the Founder</span><span className="sm:hidden">Founder demo</span></>
          : <><span>Book a demo with the founder</span><ArrowRight size={16} strokeWidth={2} className="transition-transform duration-200 group-hover:translate-x-1" /></>}
      </button>

      {isOpen && (
        <div className="fixed inset-0 z-[100] flex items-end justify-center overflow-y-auto bg-zinc-950/45 p-0 backdrop-blur-[3px] sm:items-center sm:p-5" onMouseDown={(event) => { if (event.target === event.currentTarget) setIsOpen(false); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="founder-demo-title" aria-describedby="founder-demo-description" className="relative w-full max-w-[590px] rounded-t-[26px] border border-zinc-200 bg-white px-5 pb-6 pt-5 shadow-[0_30px_100px_-30px_rgba(0,0,0,0.4)] sm:rounded-[26px] sm:p-8">
            <button ref={closeRef} type="button" onClick={() => setIsOpen(false)} aria-label="Close demo form" className="absolute right-4 top-4 grid h-10 w-10 place-items-center rounded-full text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900 sm:right-5 sm:top-5"><X size={18} strokeWidth={1.8} /></button>
            <p className="text-[10px] font-semibold tracking-[0.18em] text-[#C86256]">A WALKTHROUGH WITH THE FOUNDER</p>
            <h2 id="founder-demo-title" className="mt-3 max-w-[440px] text-2xl font-semibold leading-tight tracking-[-0.045em] text-zinc-950 sm:text-[30px]">See how TableTapy would work in your restaurant.</h2>
            <p id="founder-demo-description" className="mt-2 max-w-[465px] text-sm leading-6 text-slate-600">Share a few details and we’ll tailor the walkthrough to your service and setup.</p>
            <form onSubmit={handleSubmit} className="mt-6">
              <div className="grid gap-x-4 gap-y-4 sm:grid-cols-2">
                <label className="block text-xs font-medium text-zinc-700">Your name
                  <input name="name" autoComplete="name" required placeholder="Name" className="mt-1.5 h-11 w-full rounded-xl border border-zinc-200 bg-white px-3 text-sm text-zinc-900 outline-none transition placeholder:text-slate-400 focus:border-[#E46254] focus:ring-2 focus:ring-[#E46254]/15" />
                </label>
                <label className="block text-xs font-medium text-zinc-700">Restaurant name
                  <input name="restaurant" autoComplete="organization" required placeholder="Restaurant" className="mt-1.5 h-11 w-full rounded-xl border border-zinc-200 bg-white px-3 text-sm text-zinc-900 outline-none transition placeholder:text-slate-400 focus:border-[#E46254] focus:ring-2 focus:ring-[#E46254]/15" />
                </label>
                <label className="block text-xs font-medium text-zinc-700">Phone number
                  <input name="phone" type="tel" autoComplete="tel" required placeholder="+91" className="mt-1.5 h-11 w-full rounded-xl border border-zinc-200 bg-white px-3 text-sm text-zinc-900 outline-none transition placeholder:text-slate-400 focus:border-[#E46254] focus:ring-2 focus:ring-[#E46254]/15" />
                </label>
                <label className="block text-xs font-medium text-zinc-700">Work email
                  <input name="email" type="email" autoComplete="email" required placeholder="you@restaurant.com" className="mt-1.5 h-11 w-full rounded-xl border border-zinc-200 bg-white px-3 text-sm text-zinc-900 outline-none transition placeholder:text-slate-400 focus:border-[#E46254] focus:ring-2 focus:ring-[#E46254]/15" />
                </label>
                <label className="block text-xs font-medium text-zinc-700 sm:col-span-2">City
                  <input name="city" autoComplete="address-level2" required placeholder="City where your restaurant operates" className="mt-1.5 h-11 w-full rounded-xl border border-zinc-200 bg-white px-3 text-sm text-zinc-900 outline-none transition placeholder:text-slate-400 focus:border-[#E46254] focus:ring-2 focus:ring-[#E46254]/15" />
                </label>
              </div>
              <button type="submit" className="mt-5 inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-[#E46254] px-5 text-sm font-semibold text-white transition hover:bg-[#d95749]">Request a founder demo</button>
              <p className="mt-3 text-center text-[11px] leading-5 text-slate-500">We’ll use these details only to arrange your product walkthrough.</p>
              {attemptedSubmit && <p role="status" className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-center text-xs leading-5 text-amber-900">Your details haven’t been sent. The form will accept requests once its Supabase connection is added.</p>}
            </form>
          </section>
        </div>
      )}
    </>
  );
}
