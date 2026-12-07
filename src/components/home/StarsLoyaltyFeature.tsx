import { Check, SlidersHorizontal, Smartphone, Sparkles } from "lucide-react";
import { RewardsCrestIcon } from "@/components/RewardsCrestIcon";

const loyaltyPillars = [
  {
    icon: SlidersHorizontal,
    tag: "Margin Safe",
    title: "Set spend rules & redemption caps",
    detail: (
      <>
        Choose milestones like{" "}
        <strong className="font-semibold text-zinc-900">Spend ₹500+ → Earn 50 ★</strong> and cap the
        max Stars per bill so discounts never hurt margins.
      </>
    ),
  },
  {
    icon: Smartphone,
    tag: "Zero Friction",
    title: "Linked straight to their phone number",
    detail: (
      <>
        <strong className="font-semibold text-zinc-900">No app download</strong> or plastic card.
        Stars stack automatically whether guests settle via QR or the POS counter.
      </>
    ),
  },
  {
    icon: Sparkles,
    tag: "Repeat Visits",
    title: "1-tap discount right inside the bill",
    detail: (
      <>
        On their next visit, guests see their{" "}
        <strong className="font-semibold text-zinc-900">rupee balance waiting on the check</strong>{" "}
        and apply it in one tap before paying.
      </>
    ),
  },
];

const milestoneNodes = [
  { label: "Member", reached: true },
  { label: "Silver", reached: true },
  { label: "Gold", reached: false },
  { label: "VIP", reached: false },
];

export function StarsLoyaltyFeature({ headingClassName = "" }: { headingClassName?: string }) {
  return (
    <section id="loyalty" className="scroll-mt-20 border-y border-zinc-200/80 bg-white px-4 py-14 sm:px-6 sm:py-20">
      <div className="mx-auto grid max-w-6xl items-center gap-x-12 gap-y-12 lg:grid-cols-12">
        {/* Left: Highlighted Value Prop & Structured 3-Step Showcase */}
        <div className="lg:col-span-6">
          <p className="flex items-center gap-2 text-[10px] font-semibold tracking-[0.18em] text-[#A95147] sm:text-[11px]">
            <span aria-hidden="true" className="h-px w-7 bg-[#C86256]" />
            TABLETAPY <span className="text-[#D69A24]">STARS</span>
          </p>

          <h2
            className={`${headingClassName} mt-4 max-w-[540px] text-3xl font-semibold leading-[1.05] tracking-[-0.045em] text-zinc-950 sm:text-4xl lg:text-[44px]`}
          >
            Turn happy tables into <span className="text-[#C86256]">repeat regulars.</span>
          </h2>

          <p className="mt-4 max-w-[510px] text-[15px] leading-relaxed text-slate-600">
            Keep loyal diners coming back{" "}
            <span className="box-decoration-clone rounded-md bg-[#E46254]/10 px-1.5 py-0.5 font-semibold text-[#B44A3E]">
              directly to your restaurant
            </span>
            —not chasing third-party aggregator coupons.
          </p>

          {/* Elevated 3-Card Interactive-Style Feature Showcase */}
          <div className="mt-7 space-y-3">
            {loyaltyPillars.map(({ icon: Icon, tag, title, detail }) => (
              <div
                key={title}
                className="group flex items-start gap-3.5 rounded-2xl border border-zinc-200/85 bg-[#FCFBFA] p-3.5 sm:p-4 transition-colors hover:border-[#E46254]/35 hover:bg-white"
              >
                <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#E46254]/20 bg-[#E46254]/[0.07] text-[#C86256]">
                  <Icon size={16} strokeWidth={2} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-[14px] font-semibold tracking-[-0.02em] text-zinc-950">{title}</h3>
                    <span className="rounded-full border border-zinc-200 bg-white px-2 py-0.5 font-mono text-[9.5px] font-semibold uppercase tracking-wider text-zinc-500">
                      {tag}
                    </span>
                  </div>
                  <p className="mt-1 text-[12.5px] leading-relaxed text-slate-600">{detail}</p>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Right: Tactile Bill Check + Overlapping Charcoal Rewards Pass */}
        <div className="lg:col-span-6">
          <div className="mx-auto max-w-[445px] rounded-[28px] border border-zinc-200/90 bg-[#F5F3EE] p-4 sm:p-6 shadow-[inset_0_1px_0_rgba(255,255,255,0.8)]">
            {/* Upper Tactile Paper Check Card (with extra pb so Total Settled breathes cleanly) */}
            <div className="relative rounded-2xl border border-zinc-200/80 bg-white px-4 pt-4 pb-7 sm:px-5 sm:pb-8 shadow-[0_14px_30px_-18px_rgba(24,24,27,0.22)]">
              <div className="flex items-center justify-between border-b border-dashed border-zinc-200 pb-3">
                <div>
                  <p className="font-mono text-[10px] font-semibold tracking-[0.16em] text-zinc-400 uppercase">
                    Table 04 · Check #4829
                  </p>
                  <p className="mt-0.5 text-[13.5px] font-bold tracking-tight text-zinc-950">Tap Bite Bistro</p>
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200/80 bg-emerald-50 px-2.5 py-0.5 text-[10.5px] font-bold text-emerald-700">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                  Paid
                </span>
              </div>

              <div className="mt-3.5 space-y-2.5 text-[12.5px]">
                <div className="flex items-center justify-between text-zinc-600">
                  <span>3 Dishes · Subtotal</span>
                  <span className="font-mono font-medium text-zinc-900 tabular-nums">₹1,200.00</span>
                </div>

                {/* Highlighted 1-Tap Stars Redemption Row */}
                <div className="flex items-center justify-between rounded-xl border border-[#E46254]/25 bg-[#E46254]/[0.06] px-3 py-2">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex h-4 w-7 items-center justify-end rounded-full bg-[#E46254] p-0.5">
                      <span className="h-3 w-3 rounded-full bg-white shadow-2xs" />
                    </span>
                    <span className="text-[12px] font-semibold text-zinc-900">100 ★ Stars Applied</span>
                  </div>
                  <span className="font-mono font-bold text-[#C86256] tabular-nums">-₹100.00</span>
                </div>

                <div className="flex items-baseline justify-between border-t border-zinc-200/80 pt-2.5 text-zinc-950">
                  <div>
                    <span className="text-[13px] font-bold block">Total Settled</span>
                    <span className="text-[10.5px] font-medium text-emerald-700">Saved ₹100 with Stars</span>
                  </div>
                  <span className="font-mono text-[17px] font-black tabular-nums">₹1,100.00</span>
                </div>
              </div>
            </div>

            {/* Overlapping Architectural Charcoal Rewards Pass */}
            <div className="relative -mt-4 mx-1 sm:mx-2 rounded-[22px] border border-zinc-800 bg-[#18181B] p-4 sm:p-5 text-white shadow-[0_22px_40px_-14px_rgba(24,24,27,0.55)] overflow-hidden">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0"
                style={{
                  background:
                    "linear-gradient(135deg, rgba(255,255,255,0.065) 0%, rgba(255,255,255,0) 45%, rgba(255,255,255,0.025) 100%)",
                }}
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 h-[2px]"
                style={{
                  background: "linear-gradient(90deg, transparent 0%, rgba(251,191,36,0.65) 50%, transparent 100%)",
                }}
              />

              <div className="relative z-10 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <RewardsCrestIcon size={24} />
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-[13px] font-bold tracking-tight text-white">Tap Bite Rewards</span>
                        <span className="rounded-full border border-amber-400/30 bg-amber-400/12 px-2 py-0.5 text-[9.5px] font-bold text-amber-300">
                          Silver
                        </span>
                      </div>
                      <p className="mt-0.5 font-mono text-[10px] text-zinc-400">+91 •••• 8101</p>
                    </div>
                  </div>
                  <span className="rounded-full border border-emerald-400/30 bg-emerald-500/15 px-2.5 py-0.5 font-mono text-[10.5px] font-bold text-emerald-300 tabular-nums">
                    +110 ★
                  </span>
                </div>

                <div className="flex items-baseline justify-between gap-2">
                  <div>
                    <div className="flex items-baseline gap-1.5">
                      <span className="text-[30px] font-black tracking-tight tabular-nums leading-none">250</span>
                      <span className="text-xs font-bold text-amber-300">Stars</span>
                    </div>
                    <p className="mt-1 text-[11px] text-zinc-400">
                      Worth <strong className="font-semibold text-emerald-400">₹250</strong> on next visit
                    </p>
                  </div>
                  <span className="rounded-lg border border-white/10 bg-white/[0.05] px-2.5 py-1 font-mono text-[10px] text-zinc-300 tabular-nums">
                    140 + 110 = <strong className="text-white">250 ★</strong>
                  </span>
                </div>

                {/* Connected 4-Milestone Journey Track (Nodes sit cleanly centered ON the track) */}
                <div className="pt-1 space-y-2">
                  <div className="relative">
                    <div className="absolute left-3 right-3 top-[6px] h-[3px] -translate-y-1/2 rounded-full bg-white/10 overflow-hidden">
                      <div className="h-full w-[42%] rounded-full bg-gradient-to-r from-amber-500 to-amber-300" />
                    </div>

                    <div className="relative z-10 flex items-start justify-between">
                      {milestoneNodes.map((node) => (
                        <div key={node.label} className="flex flex-col items-center gap-1.5">
                          <span
                            className={`flex h-3.5 w-3.5 items-center justify-center rounded-full border ${
                              node.reached
                                ? "border-amber-300 bg-amber-400 text-zinc-950 shadow-[0_0_8px_rgba(251,191,36,0.35)]"
                                : "border-zinc-700 bg-zinc-900 text-transparent"
                            }`}
                          >
                            <Check size={9} strokeWidth={3} />
                          </span>
                          <span className={`text-[9.5px] font-semibold ${node.reached ? "text-zinc-200" : "text-zinc-500"}`}>
                            {node.label}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <p className="text-center text-[10.5px] text-zinc-400">
                    <strong className="font-semibold text-zinc-200">250 ★ away</strong> from{" "}
                    <span className="font-semibold text-amber-300">Gold</span> perks
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
