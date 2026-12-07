const offlineSlips = [
  {
    code: "SLIP 01",
    label: "LOCAL STORE",
    before: "Menu & tables stay ",
    highlight: "instant.",
    detail: (
      <>
        Every dish, modifier, and table layout stays saved on your PC—so{" "}
        <strong className="font-semibold text-zinc-950">taps open immediately</strong> with zero cloud lag.
      </>
    ),
    rows: [
      ["CATALOG & FLOOR", "CACHED"],
      ["READ SPEED", "0 MS"],
    ],
  },
  {
    code: "SLIP 02",
    label: "PEAK RUSH",
    before: "Bill, token & print ",
    highlight: "nonstop.",
    detail: (
      <>
        Seat tables, issue takeaway tokens, and fire{" "}
        <strong className="font-semibold text-zinc-950">KOTs & bills to LAN or USB printers</strong>{" "}
        even when Wi-Fi drops.
      </>
    ),
    rows: [
      ["DINE-IN & TOKENS", "ACTIVE"],
      ["PRINTERS", "LAN / USB"],
    ],
  },
  {
    code: "SLIP 03",
    label: "AUTO OUTBOX",
    before: "Reconnects cleanly ",
    highlight: "on its own.",
    detail: (
      <>
        Offline orders queue safely on-device and{" "}
        <strong className="font-semibold text-zinc-950">sync in exact order</strong> with zero double
        billing once internet returns.
      </>
    ),
    rows: [
      ["OUTBOX QUEUE", "FIFO"],
      ["CLOUD SYNC", "AUTO"],
    ],
  },
];

function SlipTearEdge() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 360 8"
      preserveAspectRatio="none"
      className="block h-[7px] w-full text-[#FCFBFA] fill-current"
    >
      <path d="M0,8 L6,0 L12,8 L18,0 L24,8 L30,0 L36,8 L42,0 L48,8 L54,0 L60,8 L66,0 L72,8 L78,0 L84,8 L90,0 L96,8 L102,0 L108,8 L114,0 L120,8 L126,0 L132,8 L138,0 L144,8 L150,0 L156,8 L162,0 L168,8 L174,0 L180,8 L186,0 L192,8 L198,0 L204,8 L210,0 L216,8 L222,0 L228,8 L234,0 L240,8 L246,0 L252,8 L258,0 L264,8 L270,0 L276,8 L282,0 L288,8 L294,0 L300,8 L306,0 L312,8 L318,0 L324,8 L330,0 L336,8 L342,0 L348,8 L354,0 L360,8 Z" />
    </svg>
  );
}

export function LocalFirstFeature({ headingClassName = "" }: { headingClassName?: string }) {
  return (
    <section
      id="offline"
      className="scroll-mt-20 bg-[#FCFBFA] px-4 py-16 sm:px-6 sm:py-24"
    >
      <div className="mx-auto max-w-6xl">
        {/* Clean Editorial Header matching Hero Typography */}
        <header className="flex flex-col gap-6 border-b border-zinc-200/80 pb-8 lg:flex-row lg:items-end lg:justify-between lg:pb-10">
          <div className="max-w-xl">
            <p className="flex items-center gap-2 text-[10px] font-semibold tracking-[0.18em] text-[#A95147] uppercase sm:text-[11px]">
              <span aria-hidden="true" className="h-px w-7 bg-[#C86256]" />
              LOCAL FIRST · WINDOWS POS
            </p>
            <h2
              className={`${headingClassName} mt-4 text-[36px] font-medium leading-[1.0] tracking-[-0.055em] text-zinc-950 sm:text-[46px] lg:text-[54px]`}
            >
              A dropped connection{" "}
              <span className="text-[#C86256]">shouldn’t stop the counter.</span>
            </h2>
          </div>

          <p className="max-w-md text-[15px] leading-[1.7] text-slate-600 lg:pb-1">
            Your <strong className="font-semibold text-zinc-950">menu, tables, and active bills</strong>{" "}
            stay cached locally on your Windows POS—so peak rush keeps moving even when Wi-Fi blips.
          </p>
        </header>

        {/* Three Static Thermal Slips (Sharp Printed Paper Look) */}
        <div className="mt-10 grid gap-6 md:grid-cols-3 lg:mt-12">
          {offlineSlips.map((slip) => (
            <div key={slip.code} className="relative drop-shadow-[0_14px_26px_rgba(24,24,27,0.08)]">
              <article className="relative flex h-full flex-col justify-between overflow-hidden border-x border-t border-[#E2E4E7] bg-white px-6 pt-8 pb-8 shadow-[inset_0_1px_0_rgba(255,255,255,0.96)]">
                {/* Thermal Feed Top Coral Line & Subtle Crease */}
                <div className="absolute inset-x-0 top-0 h-[3px] bg-[#E46254]" />
                <div className="absolute inset-x-0 top-[3px] h-3 bg-gradient-to-b from-zinc-900/[0.055] to-transparent" />

                <div>
                  {/* Receipt Stub Header (Pure Typography, Zero Pills) */}
                  <div className="flex items-center justify-between border-b border-dashed border-zinc-200 pb-3 font-mono text-[9.5px] font-semibold tracking-[0.18em]">
                    <span className="text-[#B45247]">{slip.label}</span>
                    <span className="text-zinc-400">{slip.code}</span>
                  </div>

                  <h3
                    className={`${headingClassName} mt-5 text-[24px] font-medium leading-[1.06] tracking-[-0.045em] text-zinc-950 sm:text-[26px]`}
                  >
                    {slip.before}
                    <span className="text-[#C86256]">{slip.highlight}</span>
                  </h3>

                  <div className="my-4 h-px w-10 bg-[#C86256]" />

                  <p className="text-[13.5px] leading-relaxed text-slate-600">{slip.detail}</p>
                </div>

                {/* Authentic Thermal Key/Value Ledger Footer */}
                <div className="mt-6 border-t border-dashed border-zinc-200 pt-3.5 space-y-1.5 font-mono text-[10px]">
                  {slip.rows.map(([key, val]) => (
                    <div key={key} className="flex items-center justify-between tracking-[0.12em]">
                      <span className="text-zinc-400">{key}</span>
                      <span className="font-semibold text-zinc-800">{val}</span>
                    </div>
                  ))}
                </div>

                {/* Bottom Tear Cut */}
                <div className="absolute inset-x-0 bottom-0">
                  <SlipTearEdge />
                </div>
              </article>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
