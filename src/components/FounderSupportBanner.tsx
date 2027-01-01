"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ShieldCheck, ArrowLeftRight, LayoutDashboard, Store, LogOut } from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import {
  exitFounderStoreContext,
  FOUNDER_SUPPORT_REST_ID_KEY,
  readFounderSupportContext,
} from "@/utils/adminConfig";
import { isFounderEmail } from "@/utils/accountGate";

interface FounderSupportBannerProps {
  activeRestaurantId?: string | null;
  surface: "ADMIN" | "DASHBOARD";
}

export function FounderSupportBanner({ activeRestaurantId, surface }: FounderSupportBannerProps) {
  const router = useRouter();
  const supabase = createClient();
  const [visible, setVisible] = useState(false);
  const [storeInfo, setStoreInfo] = useState<{ id: string; name: string; slug: string } | null>(null);
  const [exiting, setExiting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const check = async () => {
      const ctx = readFounderSupportContext();
      if (!ctx || (activeRestaurantId && ctx.id !== activeRestaurantId)) {
        if (!cancelled) setVisible(false);
        return;
      }
      const { data } = await supabase.auth.getUser().catch(() => ({ data: { user: null } }));
      if (cancelled) return;
      if (isFounderEmail(data?.user?.email)) {
        setStoreInfo(ctx);
        setVisible(true);
      } else {
        setVisible(false);
      }
    };
    void check();
    return () => {
      cancelled = true;
    };
  }, [activeRestaurantId]);

  if (!visible || !storeInfo) return null;

  return (
    <div className="bg-zinc-950 text-white px-4 py-2 text-xs flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 shrink-0 z-40">
      <div className="flex items-center gap-2 min-w-0">
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[10px] font-bold uppercase tracking-wider shrink-0">
          <ShieldCheck size={11} />
          Founder Mode
        </span>
        <span className="truncate font-semibold text-zinc-100">
          Managing {storeInfo.name}
          {storeInfo.slug ? (
            <span className="ml-1.5 font-mono text-[11px] text-zinc-400">
              ({storeInfo.slug}.tabletapy.online)
            </span>
          ) : null}
        </span>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {surface === "ADMIN" ? (
          <Link
            href="/dashboard/pos"
            className="px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-[11px] font-semibold inline-flex items-center gap-1"
          >
            <LayoutDashboard size={12} />
            <span>Open POS / Dashboard</span>
          </Link>
        ) : (
          <Link
            href="/admin"
            className="px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-[11px] font-semibold inline-flex items-center gap-1"
          >
            <Store size={12} />
            <span>Open Owner Admin</span>
          </Link>
        )}

        <Link
          href={`/founder?rest=${encodeURIComponent(storeInfo.id)}`}
          className="px-2.5 py-1 rounded-lg bg-[#E46254] hover:bg-[#d55446] text-white text-[11px] font-semibold inline-flex items-center gap-1"
        >
          <ArrowLeftRight size={12} />
          <span>X-Ray / Switch</span>
        </Link>

        <button
          type="button"
          disabled={exiting}
          onClick={async () => {
            setExiting(true);
            try {
              localStorage.removeItem(FOUNDER_SUPPORT_REST_ID_KEY);
            } catch {}
            await exitFounderStoreContext(supabase);
            router.push("/founder");
            router.refresh();
          }}
          className="px-2.5 py-1 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-zinc-300 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
        >
          <LogOut size={11} />
          <span>{exiting ? "Exiting..." : "Exit"}</span>
        </button>
      </div>
    </div>
  );
}
