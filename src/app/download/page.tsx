import Link from "next/link";
import { Space_Grotesk } from "next/font/google";
import { ArrowLeft, CheckCircle2, Download, Printer, ShieldCheck, WifiOff } from "lucide-react";
import { HomeNavbar } from "@/components/home/HomeNavbar";
import { FounderDemoDialog } from "@/components/home/FounderDemoDialog";
import { JsonLd } from "@/components/seo/JsonLd";
import {
  DEFAULT_APP_VERSION,
  buildDownloadPageGraphSchema,
  buildPageMetadata,
} from "@/lib/seo";

const spaceGrotesk = Space_Grotesk({ subsets: ["latin"], display: "swap" });

export const metadata = buildPageMetadata({
  title: "Download TableTapy POS for Windows",
  description: "Install the offline-first Windows desktop POS terminal for billing, KOT, and thermal printing.",
  path: "/download",
});

export default function DownloadDesktopPosPage() {
  const installerUrl = process.env.NEXT_PUBLIC_WINDOWS_DOWNLOAD_URL || "";

  return (
    <main className="min-h-screen bg-[#FCFBFA] text-zinc-900">
      <JsonLd
        id="tabletapy-download-schema"
        data={buildDownloadPageGraphSchema(installerUrl, DEFAULT_APP_VERSION)}
      />
      <HomeNavbar />

      <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6 sm:py-16">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-500 hover:text-zinc-900 transition-colors"
        >
          <ArrowLeft size={14} />
          <span>Back to TableTapy</span>
        </Link>

        <div className="mt-6 rounded-3xl border border-zinc-200/90 bg-white p-6 sm:p-10 shadow-sm">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div>
              <p className="text-[10.5px] font-semibold tracking-[0.18em] text-[#C86256] uppercase">
                Windows 10 / 11 · 64-Bit Desktop Terminal
              </p>
              <h1
                className={`${spaceGrotesk.className} mt-2 text-3xl sm:text-4xl font-semibold tracking-[-0.045em] text-zinc-950`}
              >
                TableTapy POS for Windows
              </h1>
              <p className="mt-3 max-w-xl text-sm leading-relaxed text-slate-600">
                Dedicated billing counter terminal built to keep running during Wi-Fi drops and print directly to USB or LAN thermal printers with zero browser print dialogs.
              </p>
            </div>

            <div className="shrink-0 flex flex-col items-stretch sm:items-end gap-2">
              {installerUrl ? (
                <a
                  href={installerUrl}
                  className="inline-flex items-center justify-center gap-2.5 rounded-xl bg-[#E46254] px-6 py-3.5 text-sm font-semibold text-white shadow-sm hover:bg-[#d55446] transition-colors"
                >
                  <Download size={17} />
                  <span>Download Installer (.exe)</span>
                </a>
              ) : (
                <FounderDemoDialog />
              )}
              <span className="text-[11px] text-slate-500 text-center sm:text-right">
                {installerUrl
                  ? `v${DEFAULT_APP_VERSION} · Windows 10 & 11 (x64)`
                  : "Request access from our founder to receive your Windows installer link"}
              </span>
            </div>
          </div>

          <div className="mt-8 grid gap-4 sm:grid-cols-3 border-t border-zinc-100 pt-7">
            <div className="rounded-2xl bg-[#FCFBFA] border border-zinc-200/70 p-4">
              <WifiOff size={18} className="text-[#C86256]" />
              <h2 className="mt-2.5 text-sm font-bold text-zinc-900">Offline SQLite Engine</h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                Menu, tables, and active bills stay local on your counter PC and sync automatically when internet returns.
              </p>
            </div>

            <div className="rounded-2xl bg-[#FCFBFA] border border-zinc-200/70 p-4">
              <Printer size={18} className="text-[#C86256]" />
              <h2 className="mt-2.5 text-sm font-bold text-zinc-900">USB & LAN ESC/POS</h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                Silent 80mm/58mm KOT and customer bill printing across kitchen, bar, and counter printers.
              </p>
            </div>

            <div className="rounded-2xl bg-[#FCFBFA] border border-zinc-200/70 p-4">
              <ShieldCheck size={18} className="text-[#C86256]" />
              <h2 className="mt-2.5 text-sm font-bold text-zinc-900">Counter-Only Lock</h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                Billing POS stays locked inside the Windows terminal while owners monitor live sales from Owner Admin.
              </p>
            </div>
          </div>

          <div className="mt-6 rounded-2xl border border-amber-200/80 bg-amber-50/70 p-4 text-xs text-amber-950 space-y-1.5">
            <p className="font-bold flex items-center gap-1.5">
              <CheckCircle2 size={14} className="text-amber-700" />
              <span>First-time Windows setup note</span>
            </p>
            <p className="leading-relaxed text-amber-900">
              1. Sign in to <Link href="/admin" className="font-semibold underline">Owner Admin</Link> first to create your restaurant, menu, and tables.{" "}
              2. If Windows SmartScreen appears when opening the setup `.exe`, click <strong>More info</strong> → <strong>Run anyway</strong>.{" "}
              3. Log into the Windows POS app with the same owner email &amp; password.
            </p>
          </div>
        </div>
      </div>
    </main>
  );
}
