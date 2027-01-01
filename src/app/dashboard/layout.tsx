"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard,
  LayoutGrid,
  Menu,
  Settings,
  LogOut,
  QrCode,
  Users,
  UtensilsCrossed,
  BarChart3,
  Package,
  Megaphone,
  Receipt,
  ShoppingBag,
  Search,
  Plus,
  X,
  Sparkles,
  Box,
  Lock,
} from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { useEffect, useState, useRef } from "react";
import { WaterBottleSetupModal } from "@/components/WaterBottleSetupModal";
import { DashboardAlertBox } from "@/components/DashboardAlertBox";
import { AdminPinGate } from "@/components/AdminPinGate";
import { DesktopUpdaterPill } from "@/components/DesktopUpdaterPill";
import { FounderSupportBanner } from "@/components/FounderSupportBanner";
import { LiveBillingQrModal } from "@/components/LiveBillingQrModal";
import { extractLiveBillingPopup, getBillingPopupTopic, LiveBillingPopup } from "@/lib/liveBillingPopup";
import {
  ADMIN_PIN_UPDATED_EVENT,
  isAdminPinProtectedPath,
  isAdminPinUnlocked,
  lockAdminPinSession,
  readAdminPinLocal,
} from "@/utils/roleAccess";
import { getCanonicalRestaurantId, LocalSqliteStore } from "@/lib/localSqliteStore";
import { OfflineSyncEngine } from "@/lib/offlineSyncEngine";
import { startPrintQueueAutoDrain, syncPrinterDevicesFromCloud } from "@/lib/thermalPrinterBridge";
import { APP_DEFAULT_PATH, isDesktopAppRuntime, normalizeAppPathname } from "@/utils/appRuntime";
import {
  ActiveShiftSession,
  SHIFT_STATE_EVENT,
  ensureSmartDayShift,
  readActiveShiftLocal,
} from "@/utils/shiftLedger";
import {
  dismissDashboardAlertByKey,
  LOW_STOCK_DISMISSED_PREFIX,
  showDashboardAlert,
} from "@/utils/toastAlert";
import { formatStockQty } from "@/utils/inventoryFormat";

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const pathname = normalizeAppPathname(usePathname());
  const router = useRouter();
  const supabase = createClient();

  const [isOpen, setIsOpen] = useState(false);
  const [businessType, setBusinessType] = useState("RESTAURANT");
  const [hasRestaurant, setHasRestaurant] = useState<boolean | null>(null);
  const [dashboardRestaurantId, setDashboardRestaurantId] = useState<string>("");
  const [posRestaurantRow, setPosRestaurantRow] = useState<any>(null);
  const [posMode, setPosMode] = useState<"DINE_IN" | "TAKEAWAY">("DINE_IN");
  const [posNavStats, setPosNavStats] = useState<{
    floorAlerts: number;
    occupiedTables: number;
    takeawayToday: number;
    takeawayQueue: number;
  }>({
    floorAlerts: 0,
    occupiedTables: 0,
    takeawayToday: 0,
    takeawayQueue: 0,
  });
  const [activeShift, setActiveShift] = useState<ActiveShiftSession | null>(null);
  const [adminUnlocked, setAdminUnlocked] = useState(false);
  const [adminPinSet, setAdminPinSet] = useState(false);

  useEffect(() => {
    if (!dashboardRestaurantId) return;
    void syncPrinterDevicesFromCloud(supabase, dashboardRestaurantId);
    const syncPinFlags = () => {
      setAdminPinSet(Boolean(readAdminPinLocal(dashboardRestaurantId)));
      setAdminUnlocked(isAdminPinUnlocked(dashboardRestaurantId));
    };
    syncPinFlags();
    window.addEventListener(ADMIN_PIN_UPDATED_EVENT, syncPinFlags);
    return () => window.removeEventListener(ADMIN_PIN_UPDATED_EVENT, syncPinFlags);
  }, [dashboardRestaurantId, pathname]);

  useEffect(() => {
    if (!dashboardRestaurantId) return;
    setActiveShift(readActiveShiftLocal(dashboardRestaurantId));
    const runSmartDaySync = () => {
      const staffName =
        typeof window !== "undefined" ? localStorage.getItem("tabletapy_staff_name") || "POS Counter" : "POS Counter";
      ensureSmartDayShift(supabase, dashboardRestaurantId, { staffName })
        .then(({ activeShift: dayShift }) => setActiveShift(dayShift))
        .catch(() => {});
    };
    runSmartDaySync();

    const onShiftSync = (e: any) => {
      if (!e?.detail || e.detail.restaurantId === dashboardRestaurantId) {
        setActiveShift(e.detail?.shift || null);
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") runSmartDaySync();
    };
    window.addEventListener(SHIFT_STATE_EVENT, onShiftSync);
    window.addEventListener("focus", runSmartDaySync);
    document.addEventListener("visibilitychange", onVisibility);

    const onPrintFailed = (ev: Event) => {
      const detail = (ev as CustomEvent)?.detail;
      const chitType = detail?.chit?.type;
      const label =
        chitType === "KOT"
          ? "Kitchen KOT"
          : chitType === "BILL" || chitType === "TOKEN"
            ? "Customer Bill"
            : "Printer";
      const errMsg = String(detail?.error || "Open Settings -> Printers -> Scan USB to check printer.").trim();
      showDashboardAlert(`${label} print failed: ${errMsg}`, "error", 12000, { alertKey: "print-failed" });
    };
    window.addEventListener("tabletapy_print_failed", onPrintFailed);

    return () => {
      window.removeEventListener(SHIFT_STATE_EVENT, onShiftSync);
      window.removeEventListener("focus", runSmartDaySync);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("tabletapy_print_failed", onPrintFailed);
    };
  }, [dashboardRestaurantId]);

  // Menu Search & Add Dish State (Scoped to /dashboard/menu)
  const [menuSearch, setMenuSearch] = useState("");
  const menuSearchInputRef = useRef<HTMLInputElement>(null);

  // Tab State for Inventory and Customers pages
  const [inventoryTab, setInventoryTab] = useState<"Materials" | "Intelligence">("Intelligence");
  const [customersTab, setCustomersTab] = useState<"Intelligence" | "All Customers">("Intelligence");

  // Sync tab events from child pages
  useEffect(() => {
    const handleInvSync = (e: any) => {
      if (e.detail) setInventoryTab(e.detail);
    };
    const handleCustSync = (e: any) => {
      if (e.detail) setCustomersTab(e.detail);
    };
    window.addEventListener("inventory_tab_sync", handleInvSync);
    window.addEventListener("customers_tab_sync", handleCustSync);
    return () => {
      window.removeEventListener("inventory_tab_sync", handleInvSync);
      window.removeEventListener("customers_tab_sync", handleCustSync);
    };
  }, []);

  const handleSwitchInventoryTab = (tab: "Materials" | "Intelligence") => {
    setInventoryTab(tab);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("inventory_tab_change", { detail: tab }));
    }
  };

  const handleSwitchCustomersTab = (tab: "Intelligence" | "All Customers") => {
    setCustomersTab(tab);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("customers_tab_change", { detail: tab }));
    }
  };

  // Sync POS mode & live badge telemetry from POS terminal events
  useEffect(() => {
    const handler = (e: any) => {
      if (e.detail === "DINE_IN" || e.detail === "TAKEAWAY") {
        setPosMode(e.detail);
      }
    };
    const statsHandler = (e: any) => {
      if (e.detail && typeof e.detail === "object") {
        setPosNavStats({
          floorAlerts: Number(e.detail.floorAlerts || 0),
          occupiedTables: Number(e.detail.occupiedTables || 0),
          takeawayToday: Number(e.detail.takeawayToday || 0),
          takeawayQueue: Number(e.detail.takeawayQueue || 0),
        });
      }
    };
    window.addEventListener("pos_mode_sync", handler);
    window.addEventListener("pos_nav_stats", statsHandler);
    return () => {
      window.removeEventListener("pos_mode_sync", handler);
      window.removeEventListener("pos_nav_stats", statsHandler);
    };
  }, []);

  const handleSwitchPosMode = (mode: "DINE_IN" | "TAKEAWAY") => {
    setPosMode(mode);
    if (typeof window !== "undefined") {
      try {
        sessionStorage.setItem("tabletapy_nav_target_mode", mode);
      } catch {}
      window.dispatchEvent(new CustomEvent("pos_mode_change", { detail: mode }));
    }
  };

  const handleMenuSearchChange = (query: string) => {
    setMenuSearch(query);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("menu_search_change", { detail: query }));
    }
  };

  const handleOpenAddDish = () => {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("menu_open_add_modal"));
    }
  };

  // Keyboard shortcut '/' to focus search on menu page
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        pathname === "/dashboard/menu" &&
        e.key === "/" &&
        document.activeElement?.tagName !== "INPUT" &&
        document.activeElement?.tagName !== "TEXTAREA"
      ) {
        e.preventDefault();
        menuSearchInputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [pathname]);

  // Reset menu search on route change or child clear event
  useEffect(() => {
    if (pathname !== "/dashboard/menu") {
      setMenuSearch("");
    }
    const handleReset = () => setMenuSearch("");
    window.addEventListener("menu_search_reset", handleReset);
    return () => window.removeEventListener("menu_search_reset", handleReset);
  }, [pathname]);

  // Close drawer on route change
  useEffect(() => {
    setIsOpen(false);
  }, [pathname]);

  // Start Background Outbox & Auto-Sync Engine, Persistent Print Queue, and PWA Service Worker
  useEffect(() => {
    OfflineSyncEngine.start();
    const stopPrintQueueDrain = startPrintQueueAutoDrain();

    // Register PWA Service Worker ONLY in cloud web browsers — never on localhost or inside packaged Desktop POS shell
    if (typeof window !== "undefined" && "serviceWorker" in navigator) {
      const isLocalhost = window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
      const isBundledDesktop = isDesktopAppRuntime() || window.location.hostname === "tauri.localhost" || window.location.hostname.endsWith(".tauri.localhost");
      if (isLocalhost || isBundledDesktop) {
        const hadController = Boolean(navigator.serviceWorker.controller);
        void (async () => {
          let unregisteredAny = false;
          try {
            const registrations = await navigator.serviceWorker.getRegistrations();
            for (const reg of registrations) {
              if (await reg.unregister()) unregisteredAny = true;
            }
          } catch {}
          if ("caches" in window) {
            try {
              const names = await caches.keys();
              await Promise.all(names.map((name) => caches.delete(name)));
            } catch {}
          }
          if (
            (hadController || unregisteredAny) &&
            typeof sessionStorage !== "undefined" &&
            !sessionStorage.getItem("tabletapy_sw_purged_reload")
          ) {
            sessionStorage.setItem("tabletapy_sw_purged_reload", "1");
            window.location.reload();
          }
        })();
      } else {
        navigator.serviceWorker
          .register("/sw.js")
          .catch((err) => console.warn("[PWA] Service worker registration deferred:", err));
      }
    }

    return () => {
      OfflineSyncEngine.stop();
      stopPrintQueueDrain();
    };
  }, []);

  const handleSignOut = async () => {
    if (typeof window !== "undefined") {
      localStorage.removeItem("tabletapy_restaurant_id");
      localStorage.removeItem("tabletapy_last_active_restaurant_id");
      localStorage.removeItem("tabletapy_admin_rest_id");
      localStorage.removeItem("tabletapy_pos_terminal_uid");
    }
    await fetch("/api/pos/terminal-auth", { method: "DELETE" }).catch(() => {});
    await supabase.auth.signOut().catch(() => {});
    router.replace("/login");
    router.refresh();
  };

  useEffect(() => {
    const fetchUserRestaurant = async () => {
      // 1. Resolve canonical restaurant ID locally first (0ms, 0 network needed)
      let restId = await getCanonicalRestaurantId(supabase);

      // Check session locally without blocking network call
      let sessionUser: any = null;
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        sessionUser = sessionData?.session?.user;
      } catch {}

      // If online and session user not found locally, try network getUser
      if (!sessionUser && typeof navigator !== "undefined" && navigator.onLine) {
        try {
          const { data: { user } } = await supabase.auth.getUser();
          sessionUser = user;
        } catch {}
      }

      if (!restId) {
        // If we have an active internet connection and no session or restaurant, redirect to login.
        // If OFFLINE, NEVER redirect to login (prevents kicking users during network drops).
        const isOffline = typeof navigator !== "undefined" && !navigator.onLine;
        if (!sessionUser && !isOffline) {
          const loginTarget = isDesktopAppRuntime()
            ? "/login"
            : `/login?next=${encodeURIComponent(pathname || APP_DEFAULT_PATH)}`;
          router.replace(loginTarget);
          return;
        }
        setHasRestaurant(false);
        if (sessionUser && !isOffline && pathname !== "/dashboard") {
          router.replace("/dashboard");
        }
        return;
      }

      setHasRestaurant(true);
      setDashboardRestaurantId(restId);
      // Fetch restaurant settings/business type in background without blocking
      if (typeof navigator !== "undefined" && navigator.onLine) {
        try {
          const { data } = await supabase
            .from("restaurants")
            .select("id, name, business_type, account_status, subscription_plan, trial_ends_at, blocked_reason, bg_image")
            .eq("id", restId)
            .single();
          if (data) {
            setPosRestaurantRow(data);
            if (data.business_type) {
              setBusinessType(data.business_type);
            }
          }
        } catch {}
      }
    };
    fetchUserRestaurant();
  }, []);

  // Realtime listener (Broadcast + postgres_changes + focus sync) for live Founder QR prompts & plan status on POS
  const applyPosLivePopup = (nextPopup: LiveBillingPopup | null) => {
    setPosRestaurantRow((prev: any) => {
      const base = prev || { id: dashboardRestaurantId, bg_image: "{}" };
      let bg: Record<string, any> = {};
      try {
        bg = typeof base.bg_image === "string" ? JSON.parse(base.bg_image) : base.bg_image || {};
      } catch {
        bg = {};
      }
      return {
        ...base,
        bg_image: JSON.stringify({ ...bg, liveBillingPopup: nextPopup }),
      };
    });
  };

  useEffect(() => {
    if (!dashboardRestaurantId) return;
    if (typeof navigator !== "undefined" && !navigator.onLine) return;

    const refreshPosRestaurant = async () => {
      try {
        const { data } = await supabase
          .from("restaurants")
          .select("id, name, business_type, account_status, subscription_plan, trial_ends_at, blocked_reason, bg_image")
          .eq("id", dashboardRestaurantId)
          .single();
        if (data) {
          setPosRestaurantRow(data);
          if (data.business_type) setBusinessType(data.business_type);
        }
      } catch {}
    };

    const dbChannel = supabase
      .channel(`pos_restaurant_billing_${dashboardRestaurantId}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "restaurants",
          filter: `id=eq.${dashboardRestaurantId}`,
        },
        (payload: any) => {
          if (payload?.new) {
            setPosRestaurantRow(payload.new);
            if (payload.new.business_type) {
              setBusinessType(payload.new.business_type);
            }
          }
        }
      )
      .subscribe();

    const broadcastChannel = supabase
      .channel(getBillingPopupTopic(dashboardRestaurantId))
      .on("broadcast", { event: "popup_update" }, ({ payload }: any) => {
        applyPosLivePopup(payload?.popup || null);
        if (payload?.status === "PAID") {
          void refreshPosRestaurant();
        }
      })
      .subscribe();

    const handleFocusSync = () => {
      if (typeof document === "undefined" || document.visibilityState === "visible") {
        void refreshPosRestaurant();
      }
    };
    window.addEventListener("focus", handleFocusSync);
    document.addEventListener("visibilitychange", handleFocusSync);

    return () => {
      window.removeEventListener("focus", handleFocusSync);
      document.removeEventListener("visibilitychange", handleFocusSync);
      supabase.removeChannel(dbChannel);
      supabase.removeChannel(broadcastChannel);
    };
  }, [dashboardRestaurantId]);

  // Global Low-Stock Watcher (Persistent across all pages until user clicks X or restocks)
  useEffect(() => {
    if (!dashboardRestaurantId) return;

    const storageKey = `${LOW_STOCK_DISMISSED_PREFIX}${dashboardRestaurantId}`;
    const readDismissed = (): Record<string, number> => {
      try {
        const raw = sessionStorage.getItem(storageKey);
        return raw ? JSON.parse(raw) : {};
      } catch {
        return {};
      }
    };
    const writeDismissed = (map: Record<string, number>) => {
      try {
        sessionStorage.setItem(storageKey, JSON.stringify(map));
      } catch {}
    };

    const evaluateRows = (rows: any[]) => {
      const dismissed = readDismissed();
      let dismissedChanged = false;
      const toAlert: Array<{ id: string; name: string; stock: number; threshold: number; unit: string }> = [];

      for (const row of rows) {
        if (!row || row.category === "STAFF_ROSTER") continue;
        if (row.threshold === null || row.threshold === undefined || row.threshold === "") continue;
        const stockNum = Number(row.stock ?? 0);
        const threshNum = Number(row.threshold);
        if (isNaN(stockNum) || isNaN(threshNum)) continue;

        const cleanName = String(row.name || "Ingredient").replace(/^\[REST:[^\]]+\]\s*/, "");
        const unit = row.storage_unit ?? row.storageUnit ?? "";

        if (stockNum > threshNum) {
          if (row.id in dismissed) {
            delete dismissed[row.id];
            dismissedChanged = true;
          }
          dismissDashboardAlertByKey(`low_stock_${row.id}`);
          continue;
        }

        const dismissedAtStock = dismissed[row.id];
        // Show unless the user explicitly clicked X at this stock level (or higher)
        if (dismissedAtStock === undefined || stockNum < dismissedAtStock) {
          if (dismissedAtStock !== undefined && stockNum < dismissedAtStock) {
            delete dismissed[row.id];
            dismissedChanged = true;
          }
          toAlert.push({ id: row.id, name: cleanName, stock: stockNum, threshold: threshNum, unit });
        }
      }

      if (dismissedChanged) writeDismissed(dismissed);
      if (toAlert.length === 0) return;

      if (toAlert.length <= 2) {
        toAlert.forEach((it) => {
          showDashboardAlert(
            `${it.name} is at ${formatStockQty(it.stock, it.unit)} (Limit: ${formatStockQty(it.threshold, it.unit)})`,
            it.stock <= 0 ? "error" : "warning",
            0,
            {
              alertKey: `low_stock_${it.id}`,
              meta: {
                type: "LOW_STOCK",
                restaurantId: dashboardRestaurantId,
                items: [{ id: it.id, stock: it.stock }],
              },
            }
          );
        });
      } else {
        const preview = toAlert
          .slice(0, 3)
          .map((it) => `${it.name}: ${formatStockQty(it.stock, it.unit)}`)
          .join(", ");
        showDashboardAlert(
          `${toAlert.length} materials below limit (${preview}${toAlert.length > 3 ? "…" : ""})`,
          toAlert.some((it) => it.stock <= 0) ? "error" : "warning",
          0,
          {
            alertKey: `low_stock_summary_${dashboardRestaurantId}`,
            meta: {
              type: "LOW_STOCK",
              restaurantId: dashboardRestaurantId,
              items: toAlert.map((it) => ({ id: it.id, stock: it.stock })),
            },
          }
        );
      }
    };

    const runInitialCheck = async () => {
      try {
        if (typeof navigator === "undefined" || navigator.onLine) {
          const { data } = await supabase
            .from("inventory_items")
            .select("id, name, category, stock, threshold, storage_unit")
            .eq("restaurant_id", dashboardRestaurantId)
            .not("threshold", "is", null);
          if (data && data.length > 0) {
            evaluateRows(data);
            return;
          }
        }
        const localRows = await LocalSqliteStore.getInventoryItems(dashboardRestaurantId);
        if (localRows && localRows.length > 0) {
          evaluateRows(localRows);
        }
      } catch {}
    };

    void runInitialCheck();

    const channel = supabase
      .channel(`dashboard_low_stock_${dashboardRestaurantId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "inventory_items",
          filter: `restaurant_id=eq.${dashboardRestaurantId}`,
        },
        (payload: any) => {
          if (payload?.new) {
            evaluateRows([payload.new]);
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [dashboardRestaurantId]);

  // Isolate preview-header if accessed directly
  if (pathname === "/dashboard/preview-header") {
    return <div className="min-h-screen bg-white">{children}</div>;
  }

  const navGroups =
    businessType === "HOTEL"
      ? [
          {
            title: "OVERVIEW",
            items: [
              { name: "Dashboard", href: "/dashboard", icon: LayoutDashboard },
            ],
          },
          {
            title: "OPERATIONS",
            items: [
              { name: "Guest Catalog", href: "/dashboard/menu", icon: Menu },
              { name: "Rooms & QR", href: "/dashboard/locations", icon: QrCode },
            ],
          },
          {
            title: "BACK OFFICE",
            items: [
              { name: "Settings", href: "/dashboard/settings", icon: Settings },
            ],
          },
        ]
      : [
          {
            title: "OVERVIEW",
            items: [
              { name: "Dashboard", href: "/dashboard", icon: LayoutDashboard },
              { name: "Floor Map", href: "/dashboard/pos?mode=DINE_IN", icon: LayoutGrid },
              { name: "Takeaway", href: "/dashboard/pos?mode=TAKEAWAY", icon: ShoppingBag },
            ],
          },
          {
            title: "OPERATIONS",
            items: [
              { name: "Kitchen (KDS)", href: "/dashboard/kds", icon: UtensilsCrossed },
              { name: "Staffs", href: "/dashboard/staffs", icon: Users },
              { name: "Menu Availability", href: "/dashboard/menu", icon: Menu },
            ],
          },
          {
            title: "CRM & MARKETING",
            items: [
              { name: "Customers", href: "/dashboard/customers", icon: Users },
              { name: "Promotions", href: "/dashboard/promotions", icon: Megaphone },
            ],
          },
          {
            title: "BACK OFFICE",
            items: [
              { name: "Inventory", href: "/dashboard/inventory", icon: Package },
              { name: "Invoices", href: "/dashboard/invoices", icon: Receipt },
              { name: "Reports", href: "/dashboard/reports", icon: BarChart3 },
              { name: "Settings", href: "/dashboard/settings", icon: Settings },
            ],
          },
        ];

  return (
    <div className="h-screen flex flex-col bg-[#FBFBFC] text-zinc-900 overflow-hidden relative">
      <FounderSupportBanner activeRestaurantId={dashboardRestaurantId} surface="DASHBOARD" />
      {/* Precision Scrollbar Styles for the Drawer */}
      <style jsx global>{`
        .aesthetic-bar::-webkit-scrollbar-button,
        .aesthetic-bar::-webkit-scrollbar-button:single-button,
        .aesthetic-bar::-webkit-scrollbar-button:vertical:decrement,
        .aesthetic-bar::-webkit-scrollbar-button:vertical:increment,
        .aesthetic-bar::-webkit-scrollbar-corner {
          display: none !important;
          width: 0px !important;
          height: 0px !important;
        }

        .aesthetic-bar::-webkit-scrollbar {
          width: 4px !important;
          height: 4px !important;
        }

        .aesthetic-bar::-webkit-scrollbar-track {
          background: rgba(244, 244, 245, 0.6) !important;
          border-radius: 9999px !important;
          margin: 4px 0 !important;
        }

        .aesthetic-bar::-webkit-scrollbar-thumb {
          background-color: #d4d4d8 !important;
          border-radius: 9999px !important;
        }

        .aesthetic-bar::-webkit-scrollbar-thumb:hover {
          background-color: #a1a1aa !important;
        }

        .aesthetic-bar {
          scrollbar-width: thin;
          scrollbar-color: #d4d4d8 rgba(244, 244, 245, 0.6);
        }
      `}</style>

      {/* Multi-layered Atmospheric Lighting (Homepage Caustics & Grid in Dark Mode) */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden z-0 hidden">
        <div className="absolute -top-32 -left-32 w-[34rem] h-[34rem] bg-gradient-to-br from-[#E46254]/18 via-[#C2410C]/10 to-transparent rounded-full blur-[140px] transform-gpu" />
        <div className="absolute top-20 -right-24 w-[38rem] h-[38rem] bg-gradient-to-bl from-amber-500/12 via-[#E46254]/08 to-transparent rounded-full blur-[160px] transform-gpu" />
        <div className="absolute top-[45%] left-1/2 -translate-x-1/2 w-[45rem] h-[45rem] bg-gradient-to-tr from-[#E46254]/08 via-rose-600/06 to-transparent rounded-full blur-[180px] transform-gpu" />
        <div className="absolute -bottom-40 right-10 w-[36rem] h-[36rem] bg-gradient-to-tl from-[#E46254]/12 via-orange-600/08 to-transparent rounded-full blur-[150px] transform-gpu" />
        <div className="absolute inset-0 bg-[linear-gradient(to_right,#ffffff04_1px,transparent_1px),linear-gradient(to_bottom,#ffffff04_1px,transparent_1px)] bg-[size:4rem_4rem] [mask-image:radial-gradient(ellipse_60%_50%_at_50%_0%,#000_70%,transparent_100%)] opacity-80" />
      </div>

      {/* Clean Aesthetic Top Header */}
      <header className="h-14 px-4 sm:px-6 border-b border-zinc-200/70 bg-white/95 backdrop-blur-2xl shrink-0 z-30 flex items-center justify-between overflow-hidden">
        {/* Left Side: 2-Line Minimalist Toggle + Logo */}
        <div className="flex items-center gap-2 sm:gap-3">
          <button
            onClick={() => setIsOpen(!isOpen)}
            className="group relative w-9 h-9 -ml-1.5 rounded-lg flex items-center justify-center hover:bg-zinc-100/80 active:bg-zinc-200/70 transition-colors duration-150 cursor-pointer outline-none"
            title="Toggle Menu"
            aria-label="Toggle navigation menu"
          >
            <div className="w-[18px] h-[10px] relative flex flex-col justify-between">
              <span
                className={`h-[1.75px] bg-zinc-700 group-hover:bg-zinc-950 rounded-full transition-all duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                  isOpen
                    ? "w-[18px] translate-y-[4.25px] rotate-45"
                    : "w-[18px] group-hover:w-[14px]"
                }`}
              />
              <span
                className={`h-[1.75px] bg-zinc-700 group-hover:bg-zinc-950 rounded-full transition-all duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                  isOpen
                    ? "w-[18px] -translate-y-[4px] -rotate-45"
                    : "w-[12px] group-hover:w-[18px]"
                }`}
              />
            </div>
          </button>

          {/* Logo */}
          <Link
            href={isDesktopAppRuntime() && hasRestaurant ? APP_DEFAULT_PATH : "/dashboard"}
            className="flex items-center shrink-0 cursor-pointer select-none"
          >
            <img
              src="/logo-header.png"
              alt="TableTapy"
              className="h-7 sm:h-8 w-auto max-w-[160px] object-contain select-none pointer-events-none"
              style={{ imageRendering: "-webkit-optimize-contrast" }}
            />
          </Link>
        </div>

        {/* Center: Floor Map / Takeaway Switcher (ONLY for /dashboard/pos) */}
        {pathname === "/dashboard/pos" && (
          <div className="backdrop-blur-2xl bg-zinc-100/90 p-1 rounded-xl flex items-center gap-1 border border-zinc-200/70 shadow-2xs">
            <button
              type="button"
              onClick={() => handleSwitchPosMode("DINE_IN")}
              title="Switch to Floor Map (F2)"
              className={`py-1.5 px-3 sm:px-3.5 rounded-lg flex items-center gap-1.5 text-xs transition-all cursor-pointer whitespace-nowrap ${
                posMode === "DINE_IN"
                  ? "bg-white shadow-xs text-zinc-950 font-bold"
                  : "text-zinc-600 hover:text-zinc-900 font-semibold hover:bg-white/60"
              }`}
            >
              <LayoutGrid size={13} className={posMode === "DINE_IN" ? "text-[#E46254]" : "text-zinc-400"} />
              <span>Floor Map</span>
              {posNavStats.floorAlerts > 0 ? (
                <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-[#E46254] text-white text-[10px] font-bold tabular-nums leading-tight">
                  {posNavStats.floorAlerts}
                </span>
              ) : posNavStats.occupiedTables > 0 ? (
                <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-zinc-200/80 text-zinc-700 text-[10px] font-bold tabular-nums leading-tight">
                  {posNavStats.occupiedTables}
                </span>
              ) : null}
            </button>
            <button
              type="button"
              onClick={() => handleSwitchPosMode("TAKEAWAY")}
              title="Switch to Takeaway / Parcel Terminal (F2)"
              className={`py-1.5 px-3 sm:px-3.5 rounded-lg flex items-center gap-1.5 text-xs transition-all cursor-pointer whitespace-nowrap ${
                posMode === "TAKEAWAY"
                  ? "bg-white shadow-xs text-zinc-950 font-bold"
                  : "text-zinc-600 hover:text-zinc-900 font-semibold hover:bg-white/60"
              }`}
            >
              <ShoppingBag size={13} className={posMode === "TAKEAWAY" ? "text-[#E46254]" : "text-zinc-400"} />
              <span>Takeaway</span>
              {posNavStats.takeawayQueue > 0 ? (
                <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-amber-500 text-white text-[10px] font-bold tabular-nums leading-tight">
                  {posNavStats.takeawayQueue}
                </span>
              ) : posNavStats.takeawayToday > 0 ? (
                <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-zinc-200/80 text-zinc-700 text-[10px] font-bold tabular-nums leading-tight">
                  {posNavStats.takeawayToday}
                </span>
              ) : null}
            </button>
          </div>
        )}

        {/* Center: Inventory Nav Toggle (ONLY for /dashboard/inventory) */}
        {pathname === "/dashboard/inventory" && (
          <div className="backdrop-blur-2xl bg-zinc-100/90 p-1 rounded-xl flex items-center gap-1 border border-zinc-200/60">
            <button
              type="button"
              onClick={() => handleSwitchInventoryTab("Intelligence")}
              className={`py-1 px-3 rounded-lg flex items-center gap-1.5 text-xs transition-all cursor-pointer ${
                inventoryTab === "Intelligence"
                  ? "bg-white shadow-xs text-zinc-900 font-bold "
                  : "text-zinc-500 hover:text-zinc-800 font-medium hover:bg-white/[0.04]"
              }`}
            >
              <Sparkles size={13} className={inventoryTab === "Intelligence" ? "text-[#E46254] " : "text-zinc-400"} />
              <span>Intelligence</span>
            </button>
            <button
              type="button"
              onClick={() => handleSwitchInventoryTab("Materials")}
              className={`py-1 px-3 rounded-lg flex items-center gap-1.5 text-xs transition-all cursor-pointer ${
                inventoryTab === "Materials"
                  ? "bg-white shadow-xs text-zinc-900 font-bold "
                  : "text-zinc-500 hover:text-zinc-800 font-medium hover:bg-white/[0.04]"
              }`}
            >
              <Box size={13} className={inventoryTab === "Materials" ? "text-[#E46254] " : "text-zinc-400"} />
              <span>Materials Data</span>
            </button>
          </div>
        )}

        {/* Center: Customers Nav Toggle (ONLY for /dashboard/customers) */}
        {pathname === "/dashboard/customers" && (
          <div className="backdrop-blur-2xl bg-zinc-100/90 p-1 rounded-xl flex items-center gap-1 border border-zinc-200/60">
            <button
              type="button"
              onClick={() => handleSwitchCustomersTab("Intelligence")}
              className={`py-1 px-3 rounded-lg flex items-center gap-1.5 text-xs transition-all cursor-pointer ${
                customersTab === "Intelligence"
                  ? "bg-white shadow-xs text-zinc-900 font-bold "
                  : "text-zinc-500 hover:text-zinc-800 font-medium hover:bg-white/[0.04]"
              }`}
            >
              <Sparkles size={13} className={customersTab === "Intelligence" ? "text-[#E46254] " : "text-zinc-400"} />
              <span>Intelligence</span>
            </button>
            <button
              type="button"
              onClick={() => handleSwitchCustomersTab("All Customers")}
              className={`py-1 px-3 rounded-lg flex items-center gap-1.5 text-xs transition-all cursor-pointer ${
                customersTab === "All Customers"
                  ? "bg-white shadow-xs text-zinc-900 font-bold "
                  : "text-zinc-500 hover:text-zinc-800 font-medium hover:bg-white/[0.04]"
              }`}
            >
              <Users size={13} className={customersTab === "All Customers" ? "text-[#E46254] " : "text-zinc-400"} />
              <span>All Customers</span>
            </button>
          </div>
        )}

        {/* Center/Right Actions: Search & Add Dish (ONLY for /dashboard/menu) */}
        {pathname === "/dashboard/menu" && (
          <div className="flex items-center gap-2 sm:gap-3">
            <div className="relative w-40 sm:w-64 md:w-80 group">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400 group-focus-within:text-[#E46254] transition-colors" size={14} />
              <input
                ref={menuSearchInputRef}
                type="text"
                value={menuSearch}
                onChange={(e) => handleMenuSearchChange(e.target.value)}
                placeholder="Search dishes... (/)"
                className="w-full bg-zinc-100/90 hover:bg-zinc-100 focus:bg-white border border-zinc-200/70 focus:border-[#E46254] rounded-xl pl-8.5 pr-7 py-1.5 text-xs font-medium text-zinc-900 placeholder:text-zinc-400 outline-none transition-all shadow-2xs"
              />
              {menuSearch && (
                <button
                  type="button"
                  onClick={() => handleMenuSearchChange("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600 p-0.5 cursor-pointer"
                >
                  <X size={12} />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={handleOpenAddDish}
              className="px-3 sm:px-3.5 py-1.5 bg-[#E46254] hover:bg-[#d55345] text-white rounded-xl text-xs font-semibold flex items-center gap-1.5 shadow-2xs transition-all active:scale-95 cursor-pointer shrink-0"
            >
              <Plus size={14} strokeWidth={2.5} />
              <span className="hidden sm:inline">Add Dish</span>
              <span className="sm:hidden">Add</span>
            </button>
          </div>
        )}

        {/* Right Side: Desktop Updater, Live Status & Sign Out */}
        <div className="flex items-center gap-2 sm:gap-2.5">
          <DesktopUpdaterPill />
          <div className="flex items-center gap-2 px-3 py-1 bg-zinc-100/70 border border-transparent rounded-full text-[12px] text-zinc-600 font-semibold select-none">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
            <span className="hidden xs:inline">Live</span>
          </div>
          <button
            onClick={handleSignOut}
            title="Sign Out"
            className="p-1.5 text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100/80 rounded-lg transition-colors cursor-pointer border border-transparent"
          >
            <LogOut size={16} />
          </button>
        </div>
      </header>

      {/* Backdrop overlay */}
      <div
        onClick={() => setIsOpen(false)}
        className={`fixed inset-0 bg-black/25 backdrop-blur-[4px] z-40 transition-opacity duration-300 ${
          isOpen ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
        }`}
      />

      {/* Slide-out Sidebar Drawer (240px width) */}
      <aside
        className={`fixed top-0 left-0 bottom-0 w-[240px] bg-white backdrop-blur-3xl border-r border-zinc-200/80 text-zinc-900 z-50 flex flex-col shadow-2xl transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${
          isOpen ? "translate-x-0 pointer-events-auto" : "-translate-x-full pointer-events-none"
        }`}
      >
        {/* Sidebar Header with Original Logo */}
        <div className="h-16 flex items-center justify-between px-4 shrink-0 overflow-hidden relative border-b border-zinc-100">
          <img
            src="/logo.png"
            alt="TableTapy"
            className="w-[170px] max-w-none h-auto select-none"
            style={{ imageRendering: "-webkit-optimize-contrast" }}
          />
          <button
            onClick={() => setIsOpen(false)}
            className="p-1 text-zinc-400 hover:text-zinc-700 rounded-lg hover:bg-zinc-100 transition-colors"
          >
            <X size={15} />
          </button>
        </div>

        {/* Navigation Links with Aesthetic Hover & Active States */}
        <nav className="px-3 py-3 flex-1 overflow-y-auto aesthetic-bar">
          {navGroups.map((group, idx) => (
            <div key={group.title} className={idx !== 0 ? "mt-5" : ""}>
              <h3 className="px-2.5 text-[11px] font-semibold text-zinc-400 tracking-wider mb-1 uppercase">
                {group.title}
              </h3>
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const baseHref = item.href.split("?")[0];
                  const isPosTarget = baseHref === "/dashboard/pos";
                  const targetPosMode = item.href.includes("mode=TAKEAWAY") ? "TAKEAWAY" : "DINE_IN";
                  const isActive = isPosTarget
                    ? pathname === "/dashboard/pos" && posMode === targetPosMode
                    : pathname === baseHref;
                  const isDisabled = hasRestaurant === false && baseHref !== "/dashboard";

                  if (isDisabled) {
                    return (
                      <span
                        key={item.name}
                        className="flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-[13px] font-medium text-zinc-300 cursor-not-allowed opacity-40 select-none"
                        title="Complete store setup first"
                      >
                        <item.icon size={15} strokeWidth={1.5} className="text-zinc-300" />
                        {item.name}
                      </span>
                    );
                  }

                  return (
                    <Link
                      key={item.name}
                      href={item.href}
                      onClick={(e) => {
                        if (isPosTarget) {
                          if (pathname === "/dashboard/pos") {
                            e.preventDefault();
                            handleSwitchPosMode(targetPosMode);
                          } else {
                            handleSwitchPosMode(targetPosMode);
                          }
                        }
                        setIsOpen(false);
                      }}
                      className={`group w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-[13px] font-medium transition-all duration-150 cursor-pointer text-left relative ${
                        isActive
                          ? "bg-[#E46254]/[0.08] text-[#E46254] font-bold "
                          : "text-zinc-600 hover:text-zinc-950 hover:bg-zinc-50 "
                      }`}
                    >
                      <item.icon
                        size={15}
                        strokeWidth={isActive ? 2.1 : 1.75}
                        className={`transition-colors duration-150 ${
                          isActive
                            ? "text-[#E46254] "
                            : "text-zinc-400 group-hover:text-[#E46254] "
                        }`}
                      />
                      <span>{item.name}</span>
                      {adminPinSet && !adminUnlocked && isAdminPinProtectedPath(baseHref) && (
                        <Lock size={11} className="ml-auto text-zinc-300 shrink-0" />
                      )}
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
          <div className="h-4" />
        </nav>

        {hasRestaurant && dashboardRestaurantId && (
          <div className="px-3 py-3 border-t border-zinc-100 bg-zinc-50/60 shrink-0 space-y-2">
            <div className="flex items-center justify-between gap-2 px-1">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      activeShift ? "bg-emerald-500" : "bg-zinc-300"
                    }`}
                  />
                  <span className="text-[11.5px] font-semibold text-zinc-800 truncate">
                    {activeShift ? "Business Day Active" : "Day Ended"}
                  </span>
                </div>
                <p className="text-[10.5px] text-zinc-400 pl-3 truncate">
                  {activeShift
                    ? `Started ${new Date(activeShift.openedAt).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}`
                    : "Opens automatically next day"}
                </p>
              </div>
              {pathname === "/dashboard/pos" && activeShift ? (
                <button
                  type="button"
                  onClick={() => {
                    setIsOpen(false);
                    window.dispatchEvent(new CustomEvent("pos_open_shift_drawer", { detail: { mode: "CLOSE" } }));
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-[11px] font-semibold shrink-0 cursor-pointer transition-colors"
                >
                  End Day
                </button>
              ) : adminUnlocked && adminPinSet ? (
                <button
                  type="button"
                  onClick={() => {
                    lockAdminPinSession(dashboardRestaurantId);
                    setAdminUnlocked(false);
                    setIsOpen(false);
                    router.push("/dashboard/pos");
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-100 text-zinc-700 text-[11px] font-semibold shrink-0 flex items-center gap-1 cursor-pointer transition-colors"
                  title="Re-lock Admin Pages"
                >
                  <Lock size={11} />
                  <span>Lock</span>
                </button>
              ) : null}
            </div>
          </div>
        )}
      </aside>

      {/* Main Content Area */}
      <main
        className={`flex-1 min-h-0 relative w-full ${
          pathname === "/dashboard/pos" || pathname === "/dashboard/menu"
            ? "overflow-hidden bg-[#FAFAFA] "
            : "overflow-y-auto bg-[#FAFAFA] "
        }`}
      >
        {children}
      </main>

      {/* Admin PIN Setup / Protected Page Gate */}
      <AdminPinGate restaurantId={dashboardRestaurantId} pathname={pathname || ""} />

      {/* Mandatory Owner Water Bottle Setup Blocker */}
      {hasRestaurant && <WaterBottleSetupModal />}

      {/* Unified Bottom-Right Alert / Toast Box */}
      <DashboardAlertBox />

      {/* Realtime Founder-Triggered Live QR Billing Modal */}
      <LiveBillingQrModal
        surface="POS"
        restaurantId={dashboardRestaurantId}
        restaurantName={posRestaurantRow?.name}
        popup={extractLiveBillingPopup(posRestaurantRow, "POS")}
        onClearPopup={(_orderId, paid) => {
          applyPosLivePopup(null);
          if (paid && dashboardRestaurantId && (typeof navigator === "undefined" || navigator.onLine)) {
            void supabase
              .from("restaurants")
              .select("id, name, business_type, account_status, subscription_plan, trial_ends_at, blocked_reason, bg_image")
              .eq("id", dashboardRestaurantId)
              .single()
              .then(({ data }) => {
                if (data) setPosRestaurantRow(data);
              });
          }
        }}
      />
    </div>
  );
}