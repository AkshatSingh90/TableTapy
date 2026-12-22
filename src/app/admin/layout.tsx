"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createClient } from "@/utils/supabase/client";
import { evaluateRestaurantAccount, isFounderEmail, AccountGateInfo } from "@/utils/accountGate";
import { resolveOwnerSessionAndRestaurant } from "@/utils/adminConfig";
import { AccountLockedScreen } from "@/components/AccountLockedScreen";
import {
  BarChart3,
  ChevronDown,
  ExternalLink,
  LayoutDashboard,
  LogOut,
  Menu as MenuIcon,
  MonitorDown,
  QrCode,
  Settings,
  ShieldCheck,
  Sparkles,
  Users,
  UtensilsCrossed,
  X,
} from "lucide-react";

const PAGE_TITLES: Array<{ prefix: string; title: string; subtitle: string }> = [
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
  const profileRef = useRef<HTMLDivElement>(null);

  const [userEmail, setUserEmail] = useState<string>("");
  const [restaurant, setRestaurant] = useState<any>(null);
  const [hasRestaurant, setHasRestaurant] = useState<boolean | null>(null);
  const [accountGate, setAccountGate] = useState<AccountGateInfo | null>(null);

  useEffect(() => {
    setMobileNavOpen(false);
    setProfileOpen(false);
  }, [pathname]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) {
        setProfileOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  useEffect(() => {
    let channel: any = null;
    let mounted = true;

    const loadOwnerShell = async () => {
      const { user, restaurantId, restaurant: restRow } = await resolveOwnerSessionAndRestaurant(supabase);
      if (!mounted) return;

      if (!user) {
        router.push("/login");
        return;
      }

      setUserEmail(user.email || "");

      if (!restaurantId || !restRow) {
        setHasRestaurant(false);
        return;
      }

      setHasRestaurant(true);
      setRestaurant(restRow);
      setAccountGate(evaluateRestaurantAccount(restRow));

      channel = supabase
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
    };

    loadOwnerShell();
    return () => {
      mounted = false;
      if (channel) supabase.removeChannel(channel);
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

  if (accountGate?.isLocked) {
    return (
      <AccountLockedScreen
        restaurantName={restaurant?.name}
        gate={accountGate}
        onSignOut={handleSignOut}
        isFounder={isFounderEmail(userEmail)}
        contextLabel="Owner Admin Portal"
      />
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

          {/* Right: Plan Pill & Profile Dropdown */}
          <div className="flex items-center gap-2.5 shrink-0">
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
    </div>
  );
}
