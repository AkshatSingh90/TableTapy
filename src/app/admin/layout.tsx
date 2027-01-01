"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createClient } from "@/utils/supabase/client";
import { evaluateRestaurantAccount, isFounderEmail, AccountGateInfo } from "@/utils/accountGate";
import { resolveOwnerSessionAndRestaurant, loadOwnerRestaurants, switchActiveOutlet, createBranchOutlet } from "@/utils/adminConfig";
import { AccountLockedScreen } from "@/components/AccountLockedScreen";
import { FounderSupportBanner } from "@/components/FounderSupportBanner";
import { FOUNDER_SUPPORT_REST_ID_KEY } from "@/utils/adminConfig";
import { LiveBillingQrModal } from "@/components/LiveBillingQrModal";
import { extractLiveBillingPopup, getBillingPopupTopic, LiveBillingPopup } from "@/lib/liveBillingPopup";
import {
  BarChart3,
  Boxes,
  Building2,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  LayoutDashboard,
  Loader2,
  LogOut,
  Menu as MenuIcon,
  MonitorDown,
  Plus,
  QrCode,
  Settings,
  ShieldCheck,
  Sparkles,
  Users,
  UtensilsCrossed,
  X,
} from "lucide-react";

const PAGE_TITLES: Array<{ prefix: string; title: string; subtitle: string }> = [
  { prefix: "/admin/inventory", title: "Supply Chain & Stock", subtitle: "Vendors, Purchase Orders, Central Kitchen Transfers & Stock Valuation" },
  { prefix: "/admin/menu", title: "Menu & Pricing", subtitle: "Manage dishes, veg/non-veg tags, and availability" },
  { prefix: "/admin/tables", title: "Tables & QR Codes", subtitle: "Floor tables, zones, and downloadable table QRs" },
  { prefix: "/admin/staff", title: "Staff & Floor PINs", subtitle: "Captain terminal ID, shared PIN, and floor roster" },
  { prefix: "/admin/customers", title: "Customers & Stars", subtitle: "Repeat guests, spend history, and WhatsApp win-back" },
  { prefix: "/admin/reports", title: "Invoices & Reports", subtitle: "Settled bills, tender reconciliation, and GST breakdown" },
  { prefix: "/admin/settings", title: "Settings & Tax", subtitle: "Store details, GSTIN, UPI ID, and QR ordering mode" },
  { prefix: "/admin", title: "Owner Admin", subtitle: "Live store pulse, audit watch, and daily cash summary" },
];

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const supabase = createClient();

  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [outletMenuOpen, setOutletMenuOpen] = useState(false);
  const profileRef = useRef<HTMLDivElement>(null);
  const outletMenuRef = useRef<HTMLDivElement>(null);

  const [userEmail, setUserEmail] = useState<string>("");
  const [restaurant, setRestaurant] = useState<any>(null);
  const [outlets, setOutlets] = useState<any[]>([]);
  const [switchingOutletId, setSwitchingOutletId] = useState<string | null>(null);
  const [hasRestaurant, setHasRestaurant] = useState<boolean | null>(null);
  const [accountGate, setAccountGate] = useState<AccountGateInfo | null>(null);

  // Add Branch Modal State
  const [isAddBranchOpen, setIsAddBranchOpen] = useState(false);
  const [branchName, setBranchName] = useState("");
  const [branchSlug, setBranchSlug] = useState("");
  const [branchSlugEdited, setBranchSlugEdited] = useState(false);
  const [branchAddress, setBranchAddress] = useState("");
  const [cloneMenuOnCreate, setCloneMenuOnCreate] = useState(true);
  const [creatingBranch, setCreatingBranch] = useState(false);
  const [branchError, setBranchError] = useState("");
  const [createdBranchResult, setCreatedBranchResult] = useState<{
    restaurant: any;
    posUid: string;
    posPin: string;
    clonedDishesCount: number;
  } | null>(null);

  useEffect(() => {
    setMobileNavOpen(false);
    setProfileOpen(false);
    setOutletMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) {
        setProfileOpen(false);
      }
      if (outletMenuRef.current && !outletMenuRef.current.contains(e.target as Node)) {
        setOutletMenuOpen(false);
      }
    };
    const handleOpenAddBranch = () => {
      setBranchError("");
      setCreatedBranchResult(null);
      setBranchName("");
      setBranchSlug("");
      setBranchSlugEdited(false);
      setBranchAddress("");
      setCloneMenuOnCreate(true);
      setIsAddBranchOpen(true);
    };
    document.addEventListener("mousedown", handleOutside);
    window.addEventListener("tabletapy_open_add_branch", handleOpenAddBranch);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("tabletapy_open_add_branch", handleOpenAddBranch);
    };
  }, []);

  const applyPopupToRestaurantState = (nextPopup: LiveBillingPopup | null) => {
    setRestaurant((prev: any) => {
      if (!prev) return prev;
      let bg: Record<string, any> = {};
      try {
        bg = typeof prev.bg_image === "string" ? JSON.parse(prev.bg_image) : prev.bg_image || {};
      } catch {
        bg = {};
      }
      return {
        ...prev,
        bg_image: JSON.stringify({ ...bg, liveBillingPopup: nextPopup }),
      };
    });
  };

  const refreshRestaurantRow = async (restId: string) => {
    if (!restId) return;
    try {
      const { data } = await supabase.from("restaurants").select("*").eq("id", restId).maybeSingle();
      if (data) {
        setRestaurant(data);
        setAccountGate(evaluateRestaurantAccount(data));
      }
    } catch {}
  };

  useEffect(() => {
    let dbChannel: any = null;
    let broadcastChannel: any = null;
    let activeRestId = "";
    let mounted = true;

    const loadOwnerShell = async () => {
      const { user, restaurantId, restaurant: restRow } = await resolveOwnerSessionAndRestaurant(supabase);
      if (!mounted) return;

      if (!user) {
        router.push("/login");
        return;
      }

      setUserEmail(user.email || "");

      const { outlets: ownerOutlets } = await loadOwnerRestaurants(supabase, user);
      if (mounted && ownerOutlets.length > 0) {
        setOutlets(ownerOutlets);
      }

      if (!restaurantId || !restRow) {
        setHasRestaurant(false);
        return;
      }

      activeRestId = restaurantId;
      setHasRestaurant(true);
      setRestaurant(restRow);
      setAccountGate(evaluateRestaurantAccount(restRow));

      dbChannel = supabase
        .channel(`admin_shell_rest_${restaurantId}`)
        .on(
          "postgres_changes",
          { event: "UPDATE", schema: "public", table: "restaurants", filter: `id=eq.${restaurantId}` },
          (payload: any) => {
            if (payload.new) {
              setRestaurant(payload.new);
              setAccountGate(evaluateRestaurantAccount(payload.new));
            }
          }
        )
        .subscribe();

      broadcastChannel = supabase
        .channel(getBillingPopupTopic(restaurantId))
        .on("broadcast", { event: "popup_update" }, ({ payload }: any) => {
          if (!mounted) return;
          applyPopupToRestaurantState(payload?.popup || null);
          if (payload?.status === "PAID") {
            void refreshRestaurantRow(restaurantId);
          }
        })
        .subscribe();
    };

    const handleFocusSync = () => {
      if (activeRestId && (typeof document === "undefined" || document.visibilityState === "visible")) {
        void refreshRestaurantRow(activeRestId);
      }
    };
    const handleBillingActivated = () => {
      if (activeRestId) void refreshRestaurantRow(activeRestId);
    };

    loadOwnerShell();
    window.addEventListener("focus", handleFocusSync);
    document.addEventListener("visibilitychange", handleFocusSync);
    window.addEventListener("tabletapy_billing_activated", handleBillingActivated);

    return () => {
      mounted = false;
      window.removeEventListener("focus", handleFocusSync);
      document.removeEventListener("visibilitychange", handleFocusSync);
      window.removeEventListener("tabletapy_billing_activated", handleBillingActivated);
      if (dbChannel) supabase.removeChannel(dbChannel);
      if (broadcastChannel) supabase.removeChannel(broadcastChannel);
    };
  }, []);

  const handleSignOut = async () => {
    if (typeof window !== "undefined") {
      localStorage.removeItem("tabletapy_restaurant_id");
      localStorage.removeItem("tabletapy_last_active_restaurant_id");
      localStorage.removeItem("tabletapy_admin_rest_id");
      localStorage.removeItem("tabletapy_pos_terminal_uid");
    }
    await supabase.auth.signOut().catch(() => {});
    router.push("/login");
    router.refresh();
  };

  const liveBillingPopup = extractLiveBillingPopup(restaurant, "ADMIN");
  const handleClearLivePopup = (_orderId: string, paid: boolean) => {
    applyPopupToRestaurantState(null);
    if (paid && restaurant?.id) {
      void refreshRestaurantRow(restaurant.id);
    }
  };

  const isFounderSupportView = Boolean(
    isFounderEmail(userEmail) &&
      typeof window !== "undefined" &&
      restaurant?.id &&
      localStorage.getItem(FOUNDER_SUPPORT_REST_ID_KEY) === restaurant.id
  );

  if (accountGate?.isLocked && !isFounderSupportView) {
    return (
      <>
        <AccountLockedScreen
          restaurantId={restaurant?.id}
          restaurantName={restaurant?.name}
          gate={accountGate}
          onSignOut={handleSignOut}
          isFounder={isFounderEmail(userEmail)}
          contextLabel="Owner Admin Portal"
          onActivated={() => {
            if (restaurant?.id) void refreshRestaurantRow(restaurant.id);
          }}
        />
        <LiveBillingQrModal
          surface="ADMIN"
          restaurantId={restaurant?.id}
          restaurantName={restaurant?.name}
          popup={liveBillingPopup}
          onClearPopup={handleClearLivePopup}
        />
      </>
    );
  }

  const navGroups = [
    {
      title: "MONITOR",
      items: [
        { name: "Overview", href: "/admin", icon: LayoutDashboard },
        { name: "Invoices & Reports", href: "/admin/reports", icon: BarChart3 },
      ],
    },
    {
      title: "OPERATIONS",
      items: [
        { name: "Menu & Pricing", href: "/admin/menu", icon: UtensilsCrossed },
        { name: "Supply Chain", href: "/admin/inventory", icon: Boxes },
        { name: "Menu Designer", href: "/designer_app", icon: Sparkles },
        { name: "Tables & QRs", href: "/admin/tables", icon: QrCode },
        { name: "Staff & PINs", href: "/admin/staff", icon: Users },
      ],
    },
    {
      title: "GROWTH & SETUP",
      items: [
        { name: "Customers & Stars", href: "/admin/customers", icon: Users },
        { name: "Settings & Tax", href: "/admin/settings", icon: Settings },
        { name: "Windows POS App", href: "/download", icon: MonitorDown },
      ],
    },
  ];

  const pageMeta =
    PAGE_TITLES.find((p) => pathname.startsWith(p.prefix)) || PAGE_TITLES[PAGE_TITLES.length - 1];

  const publicSiteUrl =
    typeof window !== "undefined" && restaurant?.slug
      ? window.location.hostname === "localhost"
        ? `${window.location.origin}/sites/${restaurant.slug}`
        : `https://${restaurant.slug}.tabletapy.online`
      : "";

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white border-r border-zinc-200/80">
      <div className="h-16 px-4 border-b border-zinc-100 flex items-center justify-between shrink-0">
        <Link href="/admin" className="flex items-center gap-2">
          <img
            src="/logo-header.png"
            alt="TableTapy"
            className="h-7 w-auto object-contain"
            style={{ imageRendering: "-webkit-optimize-contrast" }}
          />
          <span className="px-1.5 py-0.5 rounded-md bg-zinc-100 text-zinc-600 text-[10px] font-bold uppercase tracking-wider">
            Admin
          </span>
        </Link>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          className="lg:hidden p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100"
          aria-label="Close navigation"
        >
          <X size={16} />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        {navGroups.map((group) => (
          <div key={group.title}>
            <p className="px-2.5 mb-1.5 text-[10.5px] font-bold tracking-wider uppercase text-zinc-400">
              {group.title}
            </p>
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const isActive =
                  item.href === "/admin"
                    ? pathname === "/admin"
                    : pathname.startsWith(item.href);
                const disabled = hasRestaurant === false && item.href !== "/admin" && item.href !== "/download";

                if (disabled) {
                  return (
                    <span
                      key={item.href}
                      className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[13px] font-medium text-zinc-300 cursor-not-allowed"
                    >
                      <item.icon size={15} />
                      <span>{item.name}</span>
                    </span>
                  );
                }

                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[13px] transition-colors ${
                      isActive
                        ? "bg-[#E46254]/[0.09] text-[#C85346] font-bold"
                        : "text-zinc-600 hover:text-zinc-950 hover:bg-zinc-50 font-medium"
                    }`}
                  >
                    <item.icon
                      size={15}
                      className={isActive ? "text-[#E46254]" : "text-zinc-400"}
                    />
                    <span>{item.name}</span>
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {restaurant?.slug && (
        <div className="p-3 border-t border-zinc-100">
          <a
            href={publicSiteUrl}
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-between px-3 py-2.5 rounded-xl bg-[#FCFBFA] border border-zinc-200/80 hover:border-[#E46254]/40 text-xs transition-colors"
          >
            <div className="min-w-0 pr-2">
              <p className="font-semibold text-zinc-900 truncate">Live QR Menu</p>
              <p className="text-[11px] font-mono text-zinc-500 truncate">
                {restaurant.slug}.tabletapy.online
              </p>
            </div>
            <ExternalLink size={13} className="text-zinc-400 shrink-0" />
          </a>
        </div>
      )}
    </div>
  );

  return (
    <div className="min-h-screen bg-[#FBFBFC] text-zinc-900 flex">
      {/* Persistent Desktop Sidebar */}
      <aside className="hidden lg:block w-[240px] shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div
          onClick={() => setMobileNavOpen(false)}
          className="fixed inset-0 z-50 bg-black/30 backdrop-blur-xs lg:hidden"
        >
          <aside
            onClick={(e) => e.stopPropagation()}
            className="w-[250px] h-full shadow-2xl"
          >
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        <FounderSupportBanner activeRestaurantId={restaurant?.id} surface="ADMIN" />
        {/* Clean Top Navbar */}
        <header className="sticky top-0 z-30 h-16 bg-white/95 backdrop-blur-md border-b border-zinc-200/80 px-4 sm:px-7 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-2 -ml-1 rounded-xl border border-zinc-200 bg-white text-zinc-600 hover:text-zinc-900"
              aria-label="Open navigation"
            >
              <MenuIcon size={18} />
            </button>
            <div className="min-w-0">
              <h2 className="text-[15px] sm:text-[16px] font-bold text-zinc-950 truncate leading-tight">
                {pageMeta.title}
              </h2>
              <p className="text-[11.5px] text-zinc-500 truncate hidden sm:block">
                {pageMeta.subtitle}
              </p>
            </div>
          </div>

          {/* Right: Multi-Outlet Switcher, Plan Pill & Profile Dropdown */}
          <div className="flex items-center gap-2.5 shrink-0">
            {hasRestaurant && restaurant && (
              <div className="relative" ref={outletMenuRef}>
                <button
                  type="button"
                  onClick={() => setOutletMenuOpen((v) => !v)}
                  className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl border border-zinc-200/90 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-800 transition-colors cursor-pointer"
                  title="Switch branch or add a new outlet"
                >
                  <Building2 size={14} className="text-[#E46254] shrink-0" />
                  <span className="max-w-[110px] sm:max-w-[150px] truncate">{restaurant.name}</span>
                  {outlets.length > 1 && (
                    <span className="px-1.5 py-0.2 rounded-md bg-zinc-100 text-zinc-600 text-[10px] font-bold">
                      {outlets.length}
                    </span>
                  )}
                  <ChevronDown size={13} className="text-zinc-400 shrink-0" />
                </button>

                {outletMenuOpen && (
                  <div className="absolute right-0 top-[calc(100%+8px)] w-68 bg-white border border-zinc-200 rounded-2xl shadow-xl z-50 overflow-hidden">
                    <div className="px-3.5 py-2.5 bg-[#FCFBFA] border-b border-zinc-100 flex items-center justify-between">
                      <span className="text-[10.5px] font-bold uppercase tracking-wider text-zinc-400">
                        Your Outlets ({Math.max(1, outlets.length)})
                      </span>
                      <span className="text-[10.5px] text-zinc-400">1 Admin → N POS</span>
                    </div>

                    <div className="p-1.5 max-h-60 overflow-y-auto space-y-0.5">
                      {(outlets.length > 0 ? outlets : [restaurant]).map((out: any) => {
                        const isActive = out.id === restaurant.id;
                        const isSwitching = switchingOutletId === out.id;
                        return (
                          <button
                            key={out.id}
                            type="button"
                            disabled={Boolean(switchingOutletId)}
                            onClick={async () => {
                              if (isActive) {
                                setOutletMenuOpen(false);
                                return;
                              }
                              setSwitchingOutletId(out.id);
                              await switchActiveOutlet(supabase, out);
                              window.location.reload();
                            }}
                            className={`w-full px-2.5 py-2 rounded-xl text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                              isActive
                                ? "bg-[#E46254]/10 text-[#C85346] font-bold"
                                : "hover:bg-zinc-50 text-zinc-700 font-medium"
                            }`}
                          >
                            <div className="min-w-0">
                              <p className="text-[12.5px] truncate">{out.name}</p>
                              <p className="text-[10.5px] font-mono text-zinc-400 truncate">
                                {out.slug}.tabletapy.online
                              </p>
                            </div>
                            {isSwitching ? (
                              <Loader2 size={13} className="animate-spin shrink-0" />
                            ) : isActive ? (
                              <Check size={14} className="text-[#E46254] shrink-0" />
                            ) : null}
                          </button>
                        );
                      })}
                    </div>

                    <div className="p-2 border-t border-zinc-100 bg-[#FCFBFA]">
                      <button
                        type="button"
                        onClick={() => {
                          setOutletMenuOpen(false);
                          window.dispatchEvent(new CustomEvent("tabletapy_open_add_branch"));
                        }}
                        className="w-full px-2.5 py-2 rounded-xl bg-zinc-900 hover:bg-black text-white text-[12px] font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Plus size={13.5} />
                        <span>Add New Branch</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {accountGate && (
              <span
                className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
                  accountGate.status === "ACTIVE"
                    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                    : "bg-amber-50 text-amber-800 border-amber-200"
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    accountGate.status === "ACTIVE" ? "bg-emerald-500" : "bg-amber-500"
                  }`}
                />
                {accountGate.status === "TRIAL" && accountGate.daysLeft !== null
                  ? `Trial · ${accountGate.daysLeft}d left`
                  : accountGate.plan}
              </span>
            )}

            <div className="relative" ref={profileRef}>
              <button
                type="button"
                onClick={() => setProfileOpen((v) => !v)}
                className="flex items-center gap-2 pl-1.5 pr-2.5 py-1 rounded-xl border border-zinc-200/90 bg-white hover:bg-zinc-50 transition-colors cursor-pointer"
                aria-expanded={profileOpen}
                aria-haspopup="menu"
              >
                <span className="w-7 h-7 rounded-lg bg-[#E46254]/12 text-[#C85346] text-[11px] font-bold flex items-center justify-center uppercase">
                  {(restaurant?.name || userEmail || "TT").slice(0, 2)}
                </span>
                <div className="hidden md:flex flex-col items-start text-left leading-tight">
                  <span className="text-[12px] font-semibold text-zinc-900 max-w-[140px] truncate">
                    {restaurant?.name || "Owner Account"}
                  </span>
                  <span className="text-[10px] text-zinc-400 truncate max-w-[140px]">
                    {userEmail || "Signed in"}
                  </span>
                </div>
                <ChevronDown size={13} className="text-zinc-400" />
              </button>

              {profileOpen && (
                <div className="absolute right-0 top-[calc(100%+8px)] w-68 bg-white border border-zinc-200 rounded-2xl shadow-xl z-50 overflow-hidden">
                  <div className="p-3.5 bg-[#FCFBFA] border-b border-zinc-100">
                    <p className="text-[13.5px] font-bold text-zinc-950 truncate">
                      {restaurant?.name || "My Restaurant"}
                    </p>
                    <p className="text-[11.5px] text-zinc-500 truncate mt-0.5">{userEmail}</p>
                    {accountGate && (
                      <p className="text-[11px] text-zinc-500 mt-1.5">
                        Plan:{" "}
                        <span className="font-semibold text-zinc-800">
                          {accountGate.status === "TRIAL" && accountGate.daysLeft !== null
                            ? `14-Day Trial (${accountGate.daysLeft}d left)`
                            : accountGate.plan}
                        </span>
                      </p>
                    )}
                  </div>

                  <div className="p-2 border-b border-zinc-100 space-y-0.5">
                    <Link
                      href="/admin"
                      onClick={() => setProfileOpen(false)}
                      className="flex items-center gap-2 px-2.5 py-2 rounded-xl hover:bg-zinc-50 text-[12.5px] font-medium text-zinc-700"
                    >
                      <LayoutDashboard size={14} className="text-zinc-400" />
                      <span>Owner Overview</span>
                    </Link>
                    <Link
                      href="/admin/settings"
                      onClick={() => setProfileOpen(false)}
                      className="flex items-center gap-2 px-2.5 py-2 rounded-xl hover:bg-zinc-50 text-[12.5px] font-medium text-zinc-700"
                    >
                      <Settings size={14} className="text-zinc-400" />
                      <span>Store & Tax Profile</span>
                    </Link>
                    <Link
                      href="/download"
                      onClick={() => setProfileOpen(false)}
                      className="flex items-center gap-2 px-2.5 py-2 rounded-xl hover:bg-zinc-50 text-[12.5px] font-medium text-zinc-700"
                    >
                      <MonitorDown size={14} className="text-zinc-400" />
                      <span>Download Windows POS</span>
                    </Link>
                    {isFounderEmail(userEmail) && (
                      <Link
                        href="/founder"
                        onClick={() => setProfileOpen(false)}
                        className="flex items-center gap-2 px-2.5 py-2 rounded-xl bg-[#E46254]/10 hover:bg-[#E46254]/15 text-[12.5px] font-bold text-[#C85346]"
                      >
                        <ShieldCheck size={14} />
                        <span>Founder SaaS Console</span>
                      </Link>
                    )}
                  </div>

                  <div className="p-2">
                    <button
                      type="button"
                      onClick={handleSignOut}
                      className="w-full px-2.5 py-2 rounded-xl hover:bg-rose-50 text-left text-[12.5px] font-semibold text-rose-600 flex items-center gap-2 cursor-pointer"
                    >
                      <LogOut size={14} />
                      <span>Sign Out</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1">{children}</main>
      </div>

      {/* Add New Branch Modal */}
      {isAddBranchOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !creatingBranch && setIsAddBranchOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-3xl border border-zinc-200 shadow-2xl w-full max-w-md p-6 space-y-4"
          >
            {createdBranchResult ? (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                      <Check size={16} strokeWidth={2.5} />
                    </span>
                    <div>
                      <h3 className="text-[16px] font-bold text-zinc-950">Branch Created</h3>
                      <p className="text-[11.5px] text-zinc-500">{createdBranchResult.restaurant.name}</p>
                    </div>
                  </div>
                </div>

                <p className="text-xs text-zinc-600 leading-relaxed">
                  Use these unique branch credentials on the new branch&apos;s POS terminal (no owner email needed):
                </p>

                <div className="grid grid-cols-2 gap-3 p-3.5 rounded-2xl bg-[#FCFBFA] border border-zinc-200">
                  <div>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 block">
                      Branch Terminal ID
                    </span>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      <span className="font-mono font-black text-sm text-zinc-950">
                        {createdBranchResult.posUid}
                      </span>
                      <button
                        type="button"
                        onClick={() => navigator.clipboard?.writeText(createdBranchResult.posUid)}
                        className="p-1 rounded hover:bg-zinc-200/70 text-zinc-500 cursor-pointer"
                        title="Copy Terminal ID"
                      >
                        <Copy size={12} />
                      </button>
                    </div>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 block">
                      Branch POS PIN
                    </span>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      <span className="font-mono font-black text-sm text-zinc-950 tracking-widest">
                        {createdBranchResult.posPin}
                      </span>
                      <button
                        type="button"
                        onClick={() => navigator.clipboard?.writeText(createdBranchResult.posPin)}
                        className="p-1 rounded hover:bg-zinc-200/70 text-zinc-500 cursor-pointer"
                        title="Copy PIN"
                      >
                        <Copy size={12} />
                      </button>
                    </div>
                  </div>
                </div>

                {createdBranchResult.clonedDishesCount > 0 && (
                  <p className="text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200/80 rounded-xl px-3 py-2">
                    Cloned {createdBranchResult.clonedDishesCount} dishes from {restaurant?.name} into this branch.
                  </p>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setIsAddBranchOpen(false);
                    window.location.href = "/admin";
                  }}
                  className="w-full py-3 rounded-xl bg-zinc-900 hover:bg-black text-white text-xs font-bold cursor-pointer"
                >
                  Open {createdBranchResult.restaurant.name} Dashboard →
                </button>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-[16px] font-bold text-zinc-950">Add New Branch / Outlet</h3>
                    <p className="text-[11.5px] text-zinc-500 mt-0.5">
                      Gets its own QR menu, tables, and unique POS Terminal ID + PIN.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsAddBranchOpen(false)}
                    className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100 cursor-pointer"
                  >
                    <X size={16} />
                  </button>
                </div>

                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setBranchError("");
                    setCreatingBranch(true);
                    try {
                      const res = await createBranchOutlet(supabase, {
                        branchName,
                        slug: branchSlug,
                        address: branchAddress,
                        cloneFromRestaurantId: cloneMenuOnCreate ? restaurant?.id : undefined,
                        primaryRestaurant: restaurant,
                      });
                      setCreatedBranchResult(res);
                    } catch (err: any) {
                      setBranchError(err?.message || "Could not create branch. Try another URL slug.");
                    } finally {
                      setCreatingBranch(false);
                    }
                  }}
                  className="space-y-3.5"
                >
                  <div>
                    <label className="block text-xs font-semibold text-zinc-700 mb-1">
                      Branch Name
                    </label>
                    <input
                      required
                      type="text"
                      value={branchName}
                      onChange={(e) => {
                        const val = e.target.value;
                        setBranchName(val);
                        if (!branchSlugEdited) {
                          setBranchSlug(
                            val.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "")
                          );
                        }
                      }}
                      placeholder="e.g. Kuch Bhi - Indiranagar"
                      className="w-full px-3 py-2.5 text-sm rounded-xl border border-zinc-200 bg-zinc-50 focus:bg-white outline-none focus:border-[#E46254]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-zinc-700 mb-1">
                      Branch Menu URL
                    </label>
                    <div className="flex">
                      <input
                        required
                        type="text"
                        value={branchSlug}
                        onChange={(e) => {
                          setBranchSlugEdited(true);
                          setBranchSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-"));
                        }}
                        placeholder="kuch-bhi-indiranagar"
                        className="flex-1 px-3 py-2 text-xs font-mono text-right rounded-l-xl border border-r-0 border-zinc-200 bg-zinc-50 focus:bg-white outline-none focus:border-[#E46254]"
                      />
                      <span className="px-2.5 py-2 bg-zinc-100 border border-zinc-200 rounded-r-xl text-[11px] font-mono text-zinc-600 flex items-center">
                        .tabletapy.online
                      </span>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-zinc-700 mb-1">
                      Branch Address / City (Optional)
                    </label>
                    <input
                      type="text"
                      value={branchAddress}
                      onChange={(e) => setBranchAddress(e.target.value)}
                      placeholder="e.g. 100 Feet Rd, Indiranagar"
                      className="w-full px-3 py-2 text-xs rounded-xl border border-zinc-200 bg-zinc-50 focus:bg-white outline-none focus:border-[#E46254]"
                    />
                  </div>

                  {restaurant?.id && (
                    <label className="flex items-start gap-2.5 p-3 rounded-xl bg-[#FCFBFA] border border-zinc-200/80 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={cloneMenuOnCreate}
                        onChange={(e) => setCloneMenuOnCreate(e.target.checked)}
                        className="mt-0.5 w-4 h-4 rounded accent-[#E46254] cursor-pointer"
                      />
                      <span className="text-xs text-zinc-700">
                        <strong className="block font-semibold text-zinc-900">
                          Copy menu from {restaurant.name}
                        </strong>
                        <span className="text-[11px] text-zinc-500">
                          Clones all dishes &amp; prices so the new branch is ready immediately.
                        </span>
                      </span>
                    </label>
                  )}

                  {branchError && (
                    <p className="text-xs font-semibold text-rose-600">{branchError}</p>
                  )}

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setIsAddBranchOpen(false)}
                      disabled={creatingBranch}
                      className="px-4 py-2.5 rounded-xl border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={creatingBranch}
                      className="flex-1 py-2.5 rounded-xl bg-[#E46254] hover:bg-[#c84d40] text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      {creatingBranch ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
                      <span>{creatingBranch ? "Creating Branch..." : "Create Branch & Generate PIN"}</span>
                    </button>
                  </div>
                </form>
              </>
            )}
          </div>
        </div>
      )}

      <LiveBillingQrModal
        surface="ADMIN"
        restaurantId={restaurant?.id}
        restaurantName={restaurant?.name}
        popup={liveBillingPopup}
        onClearPopup={handleClearLivePopup}
      />
    </div>
  );
}
