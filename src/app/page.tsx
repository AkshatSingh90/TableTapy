import Link from "next/link";
import { Check, MonitorDown, Printer, Wifi, WifiOff } from "lucide-react";
import { FounderDemoDialog } from "@/components/home/FounderDemoDialog";
import { RestaurantFlowIllustration } from "@/components/home/RestaurantFlowIllustration";
import { RestaurantJourneyStage } from "@/components/home/RestaurantJourneyStage";
import { QrDiningFeature } from "@/components/home/QrDiningFeature";

export const metadata = {
  title: "TableTapy — Restaurant POS from QR to Kitchen",
  description:
    "See how TableTapy connects guest QR ordering, the restaurant floor plan, counter billing, and kitchen printing.",
};

const hardware = [
  {
    title: "USB thermal printers",
    detail: "For counter bills and kitchen tickets from a Windows POS.",
    Icon: Printer,
  },
  {
    title: "LAN printers",
    detail: "Send print jobs over your restaurant’s local network.",
    Icon: Wifi,
  },
  {
    title: "Windows counter",
    detail: "Run the POS on a Windows 10 or 11 desktop or laptop.",
    Icon: MonitorDown,
  },
  {
    title: "Internet interruptions",
    detail: "Local POS data remains available while cloud sync is offline.",
    Icon: WifiOff,
  },
];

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
      <header className="sticky top-0 z-50 border-b border-zinc-200/80 bg-white/95 backdrop-blur-xl">
        <div className="mx-auto flex min-h-[68px] max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link href="/" className="flex shrink-0 items-center" aria-label="TableTapy home">
            <img src="/logo-header.png" alt="TableTapy" className="h-7 w-auto sm:h-8" />
          </Link>
          <nav aria-label="Main navigation" className="hidden items-center gap-6 text-[13px] font-medium text-slate-600 lg:flex">
            <a href="#journey" className="transition hover:text-zinc-950">Product journey</a>
            <a href="#qr-menu" className="transition hover:text-zinc-950">QR menu</a>
            <a href="#hardware" className="transition hover:text-zinc-950">Hardware</a>
            <a href="#pricing" className="transition hover:text-zinc-950">Pricing</a>
            <Link href="/login" className="transition hover:text-zinc-950">Sign in</Link>
          </nav>
          <FounderDemoDialog compact />
        </div>
      </header>

      <section className="relative overflow-hidden border-b border-zinc-200/70 bg-[#FCFBFA] px-4 py-10 sm:px-6 sm:py-14 lg:py-[76px]">
        <div className="mx-auto grid max-w-6xl items-center gap-8 lg:grid-cols-[0.9fr_1.1fr] lg:gap-10">
          <div className="relative z-10 text-center lg:text-left">
            <p className="text-[10px] font-semibold tracking-[0.19em] text-[#C86256] sm:text-[11px]">TABLETAPY FOR RESTAURANTS</p>
            <h1 className="mx-auto mt-4 max-w-[660px] text-[38px] font-semibold leading-[1.04] tracking-[-0.055em] text-zinc-950 sm:text-5xl lg:mx-0 lg:mt-5 lg:text-[58px]">
              From the first scan to the <span className="text-[#C86256]">kitchen ticket.</span>
            </h1>
            <p className="mx-auto mt-4 max-w-[510px] text-[15px] leading-6 text-slate-600 sm:mt-5 sm:text-base sm:leading-7 lg:mx-0">
              Guests order from their phone. Your team sees it on the floor plan, and the POS sends the ticket to your kitchen.
            </p>
            <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row lg:justify-start">
              <FounderDemoDialog />
              <Link
                href="/signup"
                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-zinc-300 bg-white px-5 text-sm font-semibold text-zinc-800 transition hover:border-zinc-400 hover:bg-zinc-50"
              >
                <MonitorDown size={16} strokeWidth={1.8} />
                Download for Windows
              </Link>
            </div>
            <p className="mt-3 text-[11px] leading-5 text-slate-500">The POS runs on Windows. Guests open the menu in their phone browser.</p>
          </div>
          <div className="mx-auto w-full max-w-[670px] lg:max-w-none">
            <RestaurantFlowIllustration />
          </div>
        </div>
      </section>

      <section id="journey" className="scroll-mt-20 bg-white px-4 py-10 sm:px-6 sm:py-16 lg:py-20">
        <div className="mx-auto max-w-6xl">
          <RestaurantJourneyStage />
        </div>
      </section>

      <QrDiningFeature />

      <section id="hardware" className="scroll-mt-20 border-y border-zinc-200/80 bg-[#F8FAFC] px-4 py-14 sm:px-6 sm:py-20">
        <div className="mx-auto max-w-6xl">
          <div className="grid gap-4 md:grid-cols-[0.8fr_1.2fr] md:items-end">
            <div>
              <p className="text-[10px] font-semibold tracking-[0.18em] text-[#C86256]">BUILT FOR THE COUNTER</p>
              <h2 className="mt-3 max-w-lg text-3xl font-semibold leading-tight tracking-[-0.045em] text-zinc-950 sm:text-4xl">Fits the setup your team already uses.</h2>
            </div>
            <p className="max-w-xl text-sm leading-6 text-slate-600 md:justify-self-end">A Windows POS with local operation and support for common thermal printer connections. Confirm your exact model before you buy.</p>
          </div>
          <div className="mt-8 grid border-y border-zinc-200/90 sm:grid-cols-2 lg:grid-cols-4">
            {hardware.map(({ title, detail, Icon }, index) => (
              <article key={title} className={`flex gap-3 py-5 sm:px-5 ${index % 2 === 1 ? "sm:border-l" : ""} ${index > 1 ? "sm:border-t lg:border-t-0" : ""} ${index > 0 ? "lg:border-l" : ""} border-zinc-200/90 first:sm:pl-0 last:sm:pr-0`}>
                <Icon size={17} strokeWidth={1.7} className="mt-0.5 shrink-0 text-[#C86256]" aria-hidden="true" />
                <div>
                  <h3 className="text-[13px] font-semibold text-zinc-900">{title}</h3>
                  <p className="mt-1.5 text-xs leading-5 text-slate-500">{detail}</p>
                </div>
              </article>
            ))}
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
