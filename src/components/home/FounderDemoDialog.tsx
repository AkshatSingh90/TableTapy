"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, CheckCircle2, Loader2, X } from "lucide-react";
import { createClient } from "@/utils/supabase/client";

type FounderDemoDialogProps = { compact?: boolean };

export function FounderDemoDialog({ compact = false }: FounderDemoDialogProps) {
  const supabase = createClient();
  const [isOpen, setIsOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [formState, setFormState] = useState({
    name: "",
    restaurant: "",
    phone: "",
    email: "",
    city: "",
  });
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

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setSubmitError("");

    try {
      const { error } = await supabase.from("demo_requests").insert({
        name: formState.name.trim(),
        restaurant_name: formState.restaurant.trim(),
        phone: formState.phone.trim(),
        email: formState.email.trim(),
        city: formState.city.trim(),
        status: "NEW",
      });

      if (error) {
        throw error;
      }

      setSubmitted(true);
      setFormState({ name: "", restaurant: "", phone: "", email: "", city: "" });
    } catch (err: any) {
      setSubmitError(
        err?.message || "Could not submit your request right now. Please try again in a moment."
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setSubmitted(false);
          setSubmitError("");
          setIsOpen(true);
        }}
        aria-haspopup="dialog"
        className={
          compact
            ? "inline-flex min-h-10 shrink-0 items-center justify-center rounded-lg bg-[#E46254] px-3 text-[11px] font-semibold text-white transition hover:bg-[#d95749] sm:px-4 sm:text-xs cursor-pointer"
            : "group inline-flex min-h-[56px] w-full items-center justify-center gap-3 rounded-xl bg-[#E46254] px-6 text-sm font-semibold text-white shadow-[0_14px_28px_-16px_rgba(228,98,84,0.58)] transition-all duration-200 hover:-translate-y-0.5 hover:bg-[#D95749] hover:shadow-[0_18px_34px_-16px_rgba(228,98,84,0.68)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#E46254]/20 sm:w-auto cursor-pointer"
        }
      >
        {compact ? (
          <>
            <span className="hidden sm:inline">Book a Demo with the Founder</span>
            <span className="sm:hidden">Founder demo</span>
          </>
        ) : (
          <>
            <span>Book a demo with the founder</span>
            <ArrowRight size={16} strokeWidth={2} className="transition-transform duration-200 group-hover:translate-x-1" />
          </>
        )}
      </button>

      {isOpen && (
        <div
          className="fixed inset-0 z-[100] flex items-end justify-center overflow-y-auto bg-zinc-950/45 p-0 backdrop-blur-[3px] sm:items-center sm:p-5"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setIsOpen(false);
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="founder-demo-title"
            aria-describedby="founder-demo-description"
            className="relative w-full max-w-[590px] rounded-t-[26px] border border-zinc-200 bg-white px-5 pb-6 pt-5 shadow-[0_30px_100px_-30px_rgba(0,0,0,0.4)] sm:rounded-[26px] sm:p-8"
          >
            <button
              ref={closeRef}
              type="button"
              onClick={() => setIsOpen(false)}
              aria-label="Close demo form"
              className="absolute right-4 top-4 grid h-10 w-10 place-items-center rounded-full text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900 sm:right-5 sm:top-5 cursor-pointer"
            >
              <X size={18} strokeWidth={1.8} />
            </button>

            {submitted ? (
              <div className="py-6 text-center">
                <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-600 border border-emerald-200 flex items-center justify-center mx-auto mb-4">
                  <CheckCircle2 size={24} />
                </div>
                <h2 id="founder-demo-title" className="text-2xl font-semibold tracking-[-0.03em] text-zinc-950">
                  Demo request received!
                </h2>
                <p id="founder-demo-description" className="mt-2 max-w-sm mx-auto text-sm text-slate-600 leading-6">
                  Our founder will reach out via WhatsApp or phone to schedule your live walkthrough of TableTapy.
                </p>
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  className="mt-6 px-6 py-2.5 rounded-xl bg-zinc-900 hover:bg-black text-white text-sm font-semibold cursor-pointer"
                >
                  Done
                </button>
              </div>
            ) : (
              <>
                <p className="text-[10px] font-semibold tracking-[0.18em] text-[#C86256]">
                  A WALKTHROUGH WITH THE FOUNDER
                </p>
                <h2
                  id="founder-demo-title"
                  className="mt-3 max-w-[440px] text-2xl font-semibold leading-tight tracking-[-0.045em] text-zinc-950 sm:text-[30px]"
                >
                  See how TableTapy would work in your restaurant.
                </h2>
                <p id="founder-demo-description" className="mt-2 max-w-[465px] text-sm leading-6 text-slate-600">
                  Share a few details and we’ll tailor the walkthrough to your service and setup.
                </p>

                <form onSubmit={handleSubmit} className="mt-6">
                  <div className="grid gap-x-4 gap-y-4 sm:grid-cols-2">
                    <label className="block text-xs font-medium text-zinc-700">
                      Your name
                      <input
                        name="name"
                        autoComplete="name"
                        required
                        value={formState.name}
                        onChange={(e) => setFormState((s) => ({ ...s, name: e.target.value }))}
                        placeholder="Name"
                        className="mt-1.5 h-11 w-full rounded-xl border border-zinc-200 bg-white px-3 text-sm text-zinc-900 outline-none transition placeholder:text-slate-400 focus:border-[#E46254] focus:ring-2 focus:ring-[#E46254]/15"
                      />
                    </label>
                    <label className="block text-xs font-medium text-zinc-700">
                      Restaurant name
                      <input
                        name="restaurant"
                        autoComplete="organization"
                        required
                        value={formState.restaurant}
                        onChange={(e) => setFormState((s) => ({ ...s, restaurant: e.target.value }))}
                        placeholder="Restaurant"
                        className="mt-1.5 h-11 w-full rounded-xl border border-zinc-200 bg-white px-3 text-sm text-zinc-900 outline-none transition placeholder:text-slate-400 focus:border-[#E46254] focus:ring-2 focus:ring-[#E46254]/15"
                      />
                    </label>
                    <label className="block text-xs font-medium text-zinc-700">
                      Phone number
                      <input
                        name="phone"
                        type="tel"
                        autoComplete="tel"
                        required
                        value={formState.phone}
                        onChange={(e) => setFormState((s) => ({ ...s, phone: e.target.value }))}
                        placeholder="+91"
                        className="mt-1.5 h-11 w-full rounded-xl border border-zinc-200 bg-white px-3 text-sm text-zinc-900 outline-none transition placeholder:text-slate-400 focus:border-[#E46254] focus:ring-2 focus:ring-[#E46254]/15"
                      />
                    </label>
                    <label className="block text-xs font-medium text-zinc-700">
                      Work email
                      <input
                        name="email"
                        type="email"
                        autoComplete="email"
                        required
                        value={formState.email}
                        onChange={(e) => setFormState((s) => ({ ...s, email: e.target.value }))}
                        placeholder="you@restaurant.com"
                        className="mt-1.5 h-11 w-full rounded-xl border border-zinc-200 bg-white px-3 text-sm text-zinc-900 outline-none transition placeholder:text-slate-400 focus:border-[#E46254] focus:ring-2 focus:ring-[#E46254]/15"
                      />
                    </label>
                    <label className="block text-xs font-medium text-zinc-700 sm:col-span-2">
                      City
                      <input
                        name="city"
                        autoComplete="address-level2"
                        required
                        value={formState.city}
                        onChange={(e) => setFormState((s) => ({ ...s, city: e.target.value }))}
                        placeholder="City where your restaurant operates"
                        className="mt-1.5 h-11 w-full rounded-xl border border-zinc-200 bg-white px-3 text-sm text-zinc-900 outline-none transition placeholder:text-slate-400 focus:border-[#E46254] focus:ring-2 focus:ring-[#E46254]/15"
                      />
                    </label>
                  </div>

                  {submitError && (
                    <p role="status" className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-center text-xs leading-5 text-rose-700">
                      {submitError}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="mt-5 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#E46254] px-5 text-sm font-semibold text-white transition hover:bg-[#d95749] disabled:opacity-60 cursor-pointer"
                  >
                    {submitting ? <Loader2 size={16} className="animate-spin" /> : null}
                    <span>{submitting ? "Sending request..." : "Request a founder demo"}</span>
                  </button>
                  <p className="mt-3 text-center text-[11px] leading-5 text-slate-500">
                    We’ll use these details only to arrange your product walkthrough.
                  </p>
                </form>
              </>
            )}
          </section>
        </div>
      )}
    </>
  );
}
