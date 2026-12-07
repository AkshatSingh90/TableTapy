'use client';

import { useState } from "react";
import Link from "next/link";
import { Menu, X } from "lucide-react";
import { FounderDemoDialog } from "@/components/home/FounderDemoDialog";

const links = [
  ["QR menu", "/#qr-menu"], ["Rewards", "/#loyalty"], ["Pricing", "/#pricing"],
];

export function HomeNavbar() {
  const [open, setOpen] = useState(false);
  return (
    <header className="sticky top-0 z-50 w-full px-3 pt-3 sm:px-6 sm:pt-4">
      <nav className="relative mx-auto flex min-h-[58px] max-w-6xl items-center justify-between gap-3 rounded-[18px] border border-white/80 bg-white/[0.86] px-3 shadow-[0_10px_36px_-24px_rgba(40,30,27,0.4),inset_0_1px_0_rgba(255,255,255,0.95)] backdrop-blur-2xl before:pointer-events-none before:absolute before:inset-x-6 before:top-0 before:h-px before:bg-gradient-to-r before:from-transparent before:via-white before:to-transparent sm:gap-4 sm:px-5">
        <Link href="/" className="flex min-h-11 shrink-0 items-center" aria-label="TableTapy home">
          <img src="/logo-header.png" alt="TableTapy" className="h-7 w-auto sm:h-8" />
        </Link>
        <div className="hidden items-center gap-6 text-[13px] font-medium text-slate-600 lg:flex">
          {links.map(([label, href]) => <a key={label} href={href} className="transition-colors hover:text-zinc-950">{label}</a>)}
        </div>
        <div className="ml-auto hidden lg:block"><FounderDemoDialog compact /></div>
        <div className="ml-auto lg:hidden"><FounderDemoDialog compact /></div>
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={open ? "Close navigation" : "Open navigation"} className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-zinc-700 transition hover:bg-zinc-100 lg:hidden">{open ? <X size={18} /> : <Menu size={18} />}</button>
        {open && <div className="absolute top-[calc(100%+0.5rem)] right-0 left-0 rounded-[18px] border border-zinc-200/80 bg-white/95 p-2 shadow-[0_16px_40px_-24px_rgba(0,0,0,0.35)] backdrop-blur-2xl lg:hidden">
          {links.map(([label, href]) => <a key={label} href={href} onClick={() => setOpen(false)} className="flex min-h-11 items-center rounded-xl px-3 text-sm font-medium text-zinc-700 hover:bg-zinc-50">{label}</a>)}
          <Link href="/login" onClick={() => setOpen(false)} className="flex min-h-11 items-center rounded-xl px-3 text-sm font-medium text-zinc-700 hover:bg-zinc-50">Sign in</Link>
        </div>}
      </nav>
    </header>
  );
}
