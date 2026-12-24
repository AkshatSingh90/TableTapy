"use client";

import React, { useEffect, useMemo, useState } from "react";
import { createClient } from "@/utils/supabase/client";
import { getCanonicalRestaurantId } from "@/lib/localSqliteStore";
import { fetchAllSettledOrders } from "@/utils/invoiceLedger";
import { Loader2, MessageSquare, Star } from "lucide-react";

interface FeedbackItem {
  id: string;
  tableNo: string;
  customerName: string;
  rating: number | null;
  comment: string;
  createdAt: string;
  total: number;
}

export default function FeedbackPage() {
  const supabase = createClient();
  const [loading, setLoading] = useState(true);
  const [entries, setEntries] = useState<FeedbackItem[]>([]);

  useEffect(() => {
    const load = async () => {
      const restId = await getCanonicalRestaurantId(supabase);
      if (restId) {
        const orders = await fetchAllSettledOrders(supabase, restId, 2000);
        const extracted: FeedbackItem[] = [];
        for (const o of orders) {
          const note = String(o.note || "");
          const starMatch = note.match(/\[(?:Rating|FeedbackStars|Stars):\s*([1-5])\]/i);
          const commentMatch = note.match(/\[Feedback:\s*([^\]]+)\]/i);
          const guestNote = note
            .replace(/\[[^\]]+\]/g, "")
            .trim();
          if (starMatch || commentMatch || guestNote) {
            extracted.push({
              id: o.id,
              tableNo: o.table_no || "Counter",
              customerName: o.customer_name || "Guest",
              rating: starMatch ? Number(starMatch[1]) : null,
              comment: commentMatch ? commentMatch[1].trim() : guestNote,
              createdAt: o.created_at,
              total: Number(o.total || 0),
            });
          }
        }
        setEntries(extracted);
      }
      setLoading(false);
    };
    load();
  }, []);

  const stats = useMemo(() => {
    const rated = entries.filter((e) => e.rating !== null);
    const avg = rated.length > 0 ? rated.reduce((s, e) => s + (e.rating || 0), 0) / rated.length : 0;
    return { total: entries.length, ratedCount: rated.length, avg };
  }, [entries]);

  if (loading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center text-zinc-400">
        <Loader2 className="animate-spin" size={24} />
      </div>
    );
  }

  return (
    <div className="p-5 sm:p-8 max-w-5xl mx-auto space-y-5">
      <div>
        <h1 className="text-lg font-bold text-zinc-900 tracking-tight flex items-center gap-2">
          <MessageSquare size={18} className="text-[#E46254]" />
          <span>Guest Notes &amp; Feedback</span>
        </h1>
        <p className="text-xs text-zinc-500 mt-0.5">
          Live diner notes, requests, and ratings captured from orders and QR checkouts.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <div className="bg-white border border-zinc-200/80 rounded-2xl p-4">
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-zinc-400">Guest Notes Logged</span>
          <p className="text-2xl font-extrabold text-zinc-900 mt-1">{stats.total}</p>
        </div>
        <div className="bg-white border border-zinc-200/80 rounded-2xl p-4">
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-zinc-400">Star Ratings Recorded</span>
          <p className="text-2xl font-extrabold text-zinc-900 mt-1">{stats.ratedCount}</p>
        </div>
        <div className="bg-white border border-zinc-200/80 rounded-2xl p-4">
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-zinc-400">Average Rating</span>
          <p className="text-2xl font-extrabold text-zinc-900 mt-1 flex items-center gap-1.5">
            <span>{stats.ratedCount > 0 ? stats.avg.toFixed(1) : "—"}</span>
            <Star size={16} className="text-amber-400 fill-amber-400" />
          </p>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-zinc-200/80 overflow-hidden shadow-2xs">
        {entries.length === 0 ? (
          <div className="p-12 text-center text-sm text-zinc-500">
            No guest notes or ratings recorded yet. Diner notes from QR orders will appear here automatically.
          </div>
        ) : (
          <div className="divide-y divide-zinc-100">
            {entries.slice(0, 80).map((f) => (
              <div key={f.id} className="px-5 py-4 flex items-start justify-between gap-4 hover:bg-zinc-50/50">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-zinc-900">{f.customerName}</span>
                    <span className="px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-600 text-[10.5px] font-semibold">
                      {f.tableNo}
                    </span>
                    {f.rating !== null && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 text-[10.5px] font-bold flex items-center gap-1">
                        {f.rating} <Star size={10} className="fill-amber-500 text-amber-500" />
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-zinc-600">{f.comment || "Order note recorded"}</p>
                </div>
                <div className="text-right text-[11px] text-zinc-400 shrink-0">
                  <div>{new Date(f.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</div>
                  <div className="font-mono font-semibold text-zinc-700">₹{Math.round(f.total)}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
