import Link from "next/link";
import { Space_Grotesk } from "next/font/google";
import { Check, MonitorDown } from "lucide-react";
import { FounderDemoDialog } from "@/components/home/FounderDemoDialog";
import { HomeNavbar } from "@/components/home/HomeNavbar";
import { ThermalTicketHero } from "@/components/home/ThermalTicketHero";

const spaceGrotesk = Space_Grotesk({ subsets: ["latin"], display: "swap" });
import { QrDiningFeature } from "@/components/home/QrDiningFeature";

export const metadata = {
  title: "TableTapy — Restaurant POS from QR to Kitchen",
  description:
    "See how TableTapy connects guest QR ordering, the restaurant floor plan, counter billing, and kitchen printing.",
};

const plans = [
  {
    name: "Starter",
    description: "For counter service and quick service",
    monthly: "₹999",
    annual: "₹9,999 / year",
    features: [
      "Billing and takeaway tokens",
      "Thermal printing",
      "Offline engine",
      "Day-end reports",
    ],
  },
  {
    name: "Pro",
    description: "For dine-in teams and table service",
    monthly: "₹1,999",
    annual: "₹19,999 / year",
    features: [
      "Everything in Starter",
      "Table floor plan and KOT",
      "Kitchen display",
      "Loyalty, Menu Studio, and Inventory",
    ],
  },
];

const faqs = [
  [
    "Will billing work if my internet drops?",
    "The local POS can continue using data on the device. Queued changes sync again when connectivity returns.",
  ],
  [
    "Which printers work with TableTapy?",
    "Compatible ESC/POS thermal printers can connect over USB or LAN. Check your exact printer model and setup before purchasing.",
  ],
  [
    "Can I use TableTapy on a phone?",
    "The POS app is for Windows. Guests can open the QR menu from a phone browser.",
  ],
  [
    "Can I see it before choosing a plan?",
    "Book a walkthrough with the founder to see the product and discuss your restaurant’s setup.",
  ],
];

export default function MarketingHomepage() {
  return (
    <main className="min-h-screen overflow-x-clip bg-white text-zinc-900">
      <HomeNavbar />

      <section aria-labelledby="hero-title" className={`${spaceGrotesk.className} border-b border-zinc-200/70 bg-[#FCFBFA] px-4 py-10 sm:px-6 sm:py-14 lg:py-[68px]`}>
        <div className="mx-auto grid max-w-6xl items-center gap-3 lg:grid-cols-[minmax(0,1.05fr)_minmax(360px,0.95fr)] lg:gap-8">
          <div className="mx-0 max-w-[620px] text-left">
            <p className="flex items-center gap-2 text-[10px] font-semibold tracking-[0.18em] text-[#A95147] sm:text-[11px]">
              <span aria-hidden="true" className="h-px w-7 bg-[#C86256]" />
              TABLETAPY FOR RESTAURANTS
            </p>
            <h1 id="hero-title" className="mt-5 max-w-[560px] text-[42px] font-medium leading-[0.98] tracking-[-0.055em] text-zinc-950 sm:mt-6 sm:text-[54px] lg:text-[64px]">
              Keep the rush<br /><span className="text-[#C86256]">in rhythm.</span>
            </h1>
            <p className="mt-5 max-w-[500px] text-[15px] leading-[1.75] text-slate-600 sm:text-base">
              Branded QR ordering, dine-in, takeaway and billing—together in one Windows POS.
            </p>
            <div className="mt-7 space-y-3">
              <div className="flex w-full flex-col items-start gap-3 sm:flex-row">
                <FounderDemoDialog />
                <Link href="/signup" className="group inline-flex min-h-[56px] w-full items-center justify-center gap-3 rounded-xl border border-[#E6D1CD] bg-white px-5 text-left text-zinc-900 shadow-[0_8px_22px_-16px_rgba(24,24,27,0.28)] transition-all duration-200 hover:-translate-y-0.5 hover:border-[#D9A59E] hover:shadow-[0_16px_28px_-18px_rgba(24,24,27,0.3)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#E46254]/15 sm:w-auto">
                  <MonitorDown size={19} strokeWidth={1.8} className="shrink-0 text-[#C86256] transition-transform duration-200 group-hover:-translate-y-0.5" aria-hidden="true" />
                  <span className="flex flex-col leading-tight">
                    <span className="text-sm font-semibold">Download for Windows</span>
                    <span className="mt-1 text-[10px] font-medium tracking-[0.02em] text-slate-500">64-bit · Windows 10/11</span>
                  </span>
                </Link>
              </div>
              <span className="text-[11px] leading-5 text-slate-500">Windows POS for your team · QR menu in any phone browser</span>
            </div>
          </div>
          <ThermalTicketHero />
        </div>
      </section>

      <QrDiningFeature />

      <section id="loyalty" className="scroll-mt-20 border-y border-zinc-200/80 bg-white px-4 py-10 sm:px-6 sm:py-12">
        <div className="mx-auto max-w-6xl">
          <header className="mx-auto max-w-3xl text-center">
            <p className="text-[10px] font-semibold tracking-[0.2em] text-[#A95147]">TABLETAPY <span className="text-[#D69A24]">STARS</span></p>
            <h2 className={`${spaceGrotesk.className} mt-2 text-[32px] font-semibold leading-[1.04] tracking-[-0.055em] text-zinc-950 sm:text-[42px]`}>Give good visits a reason to repeat.</h2>
            <p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-slate-600">You set the spend milestones; guests earn Stars and redeem them on a future visit.</p>
          </header>

          <div className="mx-auto mt-7 grid max-w-4xl grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-x-2 sm:mt-9 sm:gap-x-5">
            <div className="min-w-0 text-center">
              <p className="whitespace-nowrap text-[9px] font-semibold tracking-[0.08em] text-[#A95147] sm:text-[10px] sm:tracking-[0.16em]">YOU SET</p>
              <p className={`${spaceGrotesk.className} mt-1 whitespace-nowrap text-[16px] font-semibold leading-none tracking-[-0.05em] text-zinc-950 sm:text-[25px]`}>SPEND</p>
            </div>
            <span aria-hidden="true" className="pb-0.5 text-lg font-light text-[#D69A24] sm:text-2xl">→</span>
            <div className="min-w-0 text-center">
              <p className="whitespace-nowrap text-[9px] font-semibold tracking-[0.08em] text-[#A95147] sm:text-[10px] sm:tracking-[0.16em]">GUESTS EARN</p>
              <p className={`${spaceGrotesk.className} mt-1 whitespace-nowrap text-[18px] font-semibold leading-none tracking-[-0.055em] text-[#C86256] sm:text-[30px]`}>STARS</p>
            </div>
            <span aria-hidden="true" className="pb-0.5 text-lg font-light text-[#D69A24] sm:text-2xl">→</span>
            <div className="min-w-0 text-center">
              <p className="whitespace-nowrap text-[9px] font-semibold tracking-[0.08em] text-[#A95147] sm:text-[10px] sm:tracking-[0.16em]">NEXT VISIT</p>
              <p className={`${spaceGrotesk.className} mt-1 whitespace-nowrap text-[16px] font-semibold leading-none tracking-[-0.05em] text-zinc-950 sm:text-[25px]`}>REDEEM</p>
            </div>
          </div>
        </div>
      </section>

      <section className="px-4 py-14 sm:px-6 sm:py-20">
        <div className="mx-auto grid max-w-6xl gap-8 md:grid-cols-[0.8fr_1.2fr] md:items-center">
          <div>
            <p className="text-[10px] font-semibold tracking-[0.18em] text-[#C86256]">LOCAL FIRST</p>
            <h2 className="mt-3 max-w-md text-3xl font-semibold leading-tight tracking-[-0.045em] text-zinc-950 sm:text-4xl">A dropped connection shouldn’t stop the counter.</h2>
            <p className="mt-4 max-w-lg text-sm leading-6 text-slate-600">Local data stays available on the POS. Changes can sync again when your internet connection returns.</p>
          </div>
          <div className="grid border-y border-zinc-200 sm:grid-cols-3 sm:border-y-0">
            {[
              ["Work locally", "The POS uses data stored on the device."],
              ["Keep serving", "Continue billing during an internet outage."],
              ["Sync again", "Queued changes can sync when you reconnect."],
            ].map(([title, detail], index) => (
              <div key={title} className={`py-4 sm:px-5 sm:py-3 ${index > 0 ? "border-t border-zinc-200 sm:border-l sm:border-t-0" : ""}`}>
                <p className="text-sm font-semibold text-zinc-900">{title}</p>
                <p className="mt-1.5 text-xs leading-5 text-slate-500">{detail}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section id="pricing" className="scroll-mt-20 border-y border-zinc-200/80 bg-[#F8FAFC] px-4 py-14 sm:px-6 sm:py-20">
        <div className="mx-auto max-w-5xl">
          <div className="text-center">
            <p className="text-[10px] font-semibold tracking-[0.18em] text-[#C86256]">PRICING</p>
            <h2 className="mt-3 text-3xl font-semibold tracking-[-0.045em] text-zinc-950 sm:text-4xl">Clear plans for the way you serve.</h2>
            <p className="mt-3 text-sm text-slate-600">14-day trial · no upfront payment</p>
          </div>
          <div className="mt-8 grid gap-4 md:grid-cols-2">
            {plans.map((plan, index) => (
              <article key={plan.name} className={`rounded-2xl border bg-white p-5 sm:p-7 ${index === 1 ? "border-[#E46254]/55 shadow-[0_16px_45px_-32px_rgba(130,51,42,0.38)]" : "border-zinc-200"}`}>
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h3 className="text-lg font-semibold tracking-tight">{plan.name}</h3>
                    <p className="mt-1 text-sm text-slate-500">{plan.description}</p>
                  </div>
                  {index === 1 && <span className="mt-1 text-[10px] font-semibold tracking-[0.1em] text-[#C86256]">DINE-IN</span>}
                </div>
                <p className="mt-6 text-3xl font-semibold tracking-[-0.04em]">{plan.monthly}<span className="ml-1 text-sm font-medium tracking-normal text-slate-500">/ month</span></p>
                <p className="mt-1 text-xs text-slate-500">or {plan.annual}</p>
                <ul className="mt-5 space-y-2.5 border-t border-zinc-100 pt-5">
                  {plan.features.map((feature) => <li key={feature} className="flex items-start gap-2.5 text-sm text-slate-600"><Check size={15} className="mt-0.5 shrink-0 text-[#C86256]" aria-hidden="true" />{feature}</li>)}
                </ul>
                <Link href="/signup" className={`mt-6 flex min-h-11 items-center justify-center rounded-xl text-sm font-semibold transition ${index === 1 ? "bg-[#E46254] text-white hover:bg-[#d95749]" : "border border-zinc-300 bg-white text-zinc-800 hover:bg-zinc-50"}`}>Start free trial</Link>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section id="faq" className="scroll-mt-20 px-4 py-14 sm:px-6 sm:py-20">
        <div className="mx-auto max-w-3xl">
          <p className="text-center text-[10px] font-semibold tracking-[0.18em] text-[#C86256]">A FEW PRACTICAL ANSWERS</p>
          <h2 className="mt-3 text-center text-3xl font-semibold tracking-[-0.045em] text-zinc-950 sm:text-4xl">Before you bring it to your counter.</h2>
          <div className="mt-8 divide-y divide-zinc-200 border-y border-zinc-200">
            {faqs.map(([question, answer]) => (
              <details key={question} className="group py-4">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-sm font-semibold text-zinc-900">
                  {question}<span aria-hidden="true" className="text-lg font-normal text-slate-400 transition-transform group-open:rotate-45">+</span>
                </summary>
                <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-600">{answer}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <section className="border-y border-zinc-200/80 bg-[#FCFBFA] px-4 py-12 sm:px-6 sm:py-16">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-6 sm:flex-row sm:items-center">
          <div>
            <p className="text-[10px] font-semibold tracking-[0.18em] text-[#C86256]">SEE IT ON YOUR FLOOR</p>
            <h2 className="mt-2 text-2xl font-semibold tracking-[-0.04em] text-zinc-950 sm:text-3xl">Bring your questions. We’ll walk through the product.</h2>
          </div>
          <FounderDemoDialog />
        </div>
      </section>

      <footer className="bg-white px-4 py-7 sm:px-6">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-3 text-center text-xs text-slate-500 sm:flex-row sm:text-left">
          <p>TableTapy · FlowTalk Enterprise</p>
          <div className="flex gap-5"><Link href="/terms" className="hover:text-zinc-900">Terms</Link><Link href="/privacy" className="hover:text-zinc-900">Privacy</Link><Link href="/login" className="hover:text-zinc-900">Sign in</Link></div>
        </div>
      </footer>
    </main>
  );
}
