"use client";

import React, { useEffect, useMemo, useState } from "react";
import { createClient } from "@/utils/supabase/client";
import { formatInr, resolveOwnerSessionAndRestaurant } from "@/utils/adminConfig";
import { Loader2, MessageCircle, Search, Users } from "lucide-react";

interface CustomerAgg {
  phone: string;
  name: string;
  visits: number;
  totalSpend: number;
  lastVisit: string;
  topDish: string;
}

export default function AdminCustomersPage() {
  const supabase = createClient();
  const [loading, setLoading] = useState(true);
  const [restaurantName, setRestaurantName] = useState("");
  const [orders, setOrders] = useState<any[]>([]);
  const [search, setSearch] = useState("");
  const [segment, setSegment] = useState<"ALL" | "REPEAT" | "VIP" | "MISSING_VIP">("ALL");

  useEffect(() => {
    const init = async () => {
      const { restaurantId, restaurant } = await resolveOwnerSessionAndRestaurant(supabase);
      if (restaurant?.name) setRestaurantName(restaurant.name);
      if (restaurantId) {
        const { data } = await supabase
          .from("orders")
          .select("id, customer_name, customer_phone, total, items_json, created_at, status")
          .eq("restaurant_id", restaurantId)
          .neq("status", "CANCELLED")
          .order("created_at", { ascending: false })
          .limit(2000);
        setOrders(data || []);
      }
      setLoading(false);
    };
    init();
  }, []);

  const customers = useMemo(() => {
    const map = new Map<
      string,
      { name: string; visits: number; totalSpend: number; lastVisit: string; dishes: Map<string, number> }
    >();

    orders.forEach((o) => {
      const cleanPhone = String(o.customer_phone || "").replace(/\D/g, "");
      if (cleanPhone.length < 10) return;

      const cur = map.get(cleanPhone) || {
        name: "Guest",
        visits: 0,
        totalSpend: 0,
        lastVisit: o.created_at,
        dishes: new Map<string, number>(),
      };

      cur.visits += 1;
      cur.totalSpend += Number(o.total) || 0;
      if (new Date(o.created_at) > new Date(cur.lastVisit)) {
        cur.lastVisit = o.created_at;
      }
      if (o.customer_name && !String(o.customer_name).startsWith("Captain:") && o.customer_name !== "Dine-in Guest") {
        cur.name = o.customer_name;
      }
      (o.items_json || []).forEach((it: any) => {
        const dName = it.item?.name || it.name;
        if (dName) cur.dishes.set(dName, (cur.dishes.get(dName) || 0) + (it.quantity || 1));
      });
      map.set(cleanPhone, cur);
    });

    const list: CustomerAgg[] = Array.from(map.entries()).map(([phone, data]) => {
      let topDish = "—";
      let maxCnt = 0;
      data.dishes.forEach((cnt, dName) => {
        if (cnt > maxCnt) {
          maxCnt = cnt;
          topDish = dName;
        }
      });
      return {
        phone,
        name: data.name,
        visits: data.visits,
        totalSpend: data.totalSpend,
        lastVisit: data.lastVisit,
        topDish,
      };
    });

    return list.sort((a, b) => b.totalSpend - a.totalSpend);
  }, [orders]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const twentyOneDaysAgo = Date.now() - 21 * 86400000;
    return customers.filter((c) => {
      const matchSearch =
        !q || c.name.toLowerCase().includes(q) || c.phone.includes(q) || c.topDish.toLowerCase().includes(q);
      const isMissingVip = c.visits >= 2 && new Date(c.lastVisit).getTime() < twentyOneDaysAgo;
      const matchSeg =
        segment === "ALL" ||
        (segment === "REPEAT" && c.visits >= 2) ||
        (segment === "VIP" && (c.visits >= 4 || c.totalSpend >= 3000)) ||
        (segment === "MISSING_VIP" && isMissingVip);
      return matchSearch && matchSeg;
    });
  }, [customers, search, segment]);

  const missingVipCount = useMemo(() => {
    const twentyOneDaysAgo = Date.now() - 21 * 86400000;
    return customers.filter((c) => c.visits >= 2 && new Date(c.lastVisit).getTime() < twentyOneDaysAgo).length;
  }, [customers]);

  if (loading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center text-zinc-400">
        <Loader2 className="animate-spin" size={26} />
      </div>
    );
  }

  return (
    <div className="px-4 sm:px-7 py-6 max-w-6xl mx-auto space-y-5">
      <div className="grid grid-cols-3 gap-3.5">
        <div className="bg-white border border-zinc-200/80 rounded-2xl p-4">
          <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">Known Diners</span>
          <p className="text-2xl font-bold text-zinc-950 mt-1 tabular-nums">{customers.length}</p>
        </div>
        <div className="bg-white border border-zinc-200/80 rounded-2xl p-4">
          <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">Repeat Guests</span>
          <p className="text-2xl font-bold text-[#C85346] mt-1 tabular-nums">
            {customers.filter((c) => c.visits >= 2).length}
          </p>
        </div>
        <div className="bg-white border border-zinc-200/80 rounded-2xl p-4">
          <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">VIPs (₹3k+ / 4+ visits)</span>
          <p className="text-2xl font-bold text-emerald-700 mt-1 tabular-nums">
            {customers.filter((c) => c.visits >= 4 || c.totalSpend >= 3000).length}
          </p>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by guest name, phone, or favorite dish..."
            className="w-full bg-white border border-zinc-200 rounded-xl pl-9 pr-3 py-2 text-[13px] outline-none focus:border-[#E46254]"
          />
        </div>
        <div className="inline-flex p-1 bg-white border border-zinc-200 rounded-xl">
          {(
            [
              ["ALL", "All Diners"],
              ["REPEAT", "Repeat (2+)"],
              ["VIP", "VIPs"],
              ["MISSING_VIP", `Missing 21d+ (${missingVipCount})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setSegment(key)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                segment === key ? "bg-zinc-900 text-white" : "text-zinc-500"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="bg-white border border-zinc-200/80 rounded-2xl overflow-hidden shadow-2xs">
        {filtered.length === 0 ? (
          <div className="p-10 text-center text-sm text-zinc-500 flex flex-col items-center gap-2">
            <Users size={22} className="text-zinc-300" />
            <span>No customer phone records match this filter yet.</span>
          </div>
        ) : (
          <div className="divide-y divide-zinc-100">
            {filtered.map((cust) => (
              <div key={cust.phone} className="px-4 sm:px-5 py-3.5 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="text-[13.5px] font-bold text-zinc-900 truncate">{cust.name}</p>
                    <span className="text-[11px] font-mono text-zinc-500">{cust.phone}</span>
                    {cust.visits >= 2 && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
                        {cust.visits} visits
                      </span>
                    )}
                  </div>
                  <p className="text-[11.5px] text-zinc-500 mt-0.5">
                    Favorite: <span className="font-medium text-zinc-700">{cust.topDish}</span> · Last visit{" "}
                    {new Date(cust.lastVisit).toLocaleDateString()}
                  </p>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <span className="text-[13.5px] font-bold text-zinc-950 tabular-nums">
                    {formatInr(cust.totalSpend)}
                  </span>
                  <a
                    href={`https://wa.me/91${cust.phone.slice(-10)}?text=${encodeURIComponent(
                      segment === "MISSING_VIP"
                        ? `Hi ${cust.name}, we miss seeing you at ${
                            restaurantName || "our restaurant"
                          }! Come enjoy your favorite ${
                            cust.topDish !== "—" ? cust.topDish : "dishes"
                          } with 10% off on your next visit.`
                        : `Hi ${cust.name}, thank you for dining at ${restaurantName || "our restaurant"}!`
                    )}`}
                    target="_blank"
                    rel="noreferrer"
                    className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold flex items-center gap-1"
                  >
                    <MessageCircle size={12} />
                    <span>{segment === "MISSING_VIP" ? "Win Back" : "Message"}</span>
                  </a>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
