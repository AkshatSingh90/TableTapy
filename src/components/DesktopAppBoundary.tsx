"use client";

import React, { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import {
  APP_DEFAULT_PATH,
  APP_ONBOARDING_PATH,
  isDesktopAppRuntime,
  isWebsiteOnlyPath,
} from "@/utils/appRuntime";

/**
 * Ensures the Desktop App never displays the marketing website or Owner Web Admin,
 * routing unauthenticated users strictly to `/login` and authenticated/offline users to `/dashboard/pos`.
 */
export function DesktopAppBoundary() {
  const pathname = usePathname();
  const router = useRouter();
  const [blockingRedirect, setBlockingRedirect] = useState(false);

  useEffect(() => {
    if (!isDesktopAppRuntime()) return;
    if (!isWebsiteOnlyPath(pathname || "")) {
      setBlockingRedirect(false);
      return;
    }

    let cancelled = false;
    setBlockingRedirect(true);

    const enforceAppRoute = async () => {
      try {
        const supabase = createClient();
        const { data: sessionData } = await supabase.auth.getSession();
        const user = sessionData?.session?.user || null;
        const cachedRestId =
          typeof window !== "undefined"
            ? localStorage.getItem("tabletapy_restaurant_id") ||
              localStorage.getItem("tabletapy_last_active_restaurant_id") ||
              ""
            : "";
        const restId = user?.user_metadata?.restaurant_id || cachedRestId;

        if (cancelled) return;
        if (restId) {
          router.replace(APP_DEFAULT_PATH);
        } else if (user) {
          router.replace(APP_ONBOARDING_PATH);
        } else {
          router.replace("/login");
        }
      } catch {
        if (!cancelled) {
          const cachedRestId =
            typeof window !== "undefined"
              ? localStorage.getItem("tabletapy_restaurant_id") || ""
              : "";
          router.replace(cachedRestId ? APP_DEFAULT_PATH : "/login");
        }
      }
    };

    enforceAppRoute();
    return () => {
      cancelled = true;
    };
  }, [pathname, router]);

  if (!blockingRedirect) return null;

  return (
    <div className="fixed inset-0 z-[9999] bg-[#FCFBFA] flex flex-col items-center justify-center gap-3 text-zinc-700">
      <Loader2 size={24} className="animate-spin text-[#E46254]" />
      <p className="text-xs font-semibold tracking-wide text-zinc-500">
        Opening TableTapy POS Terminal...
      </p>
    </div>
  );
}
