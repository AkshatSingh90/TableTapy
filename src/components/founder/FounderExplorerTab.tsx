"use client";

import React, { useEffect, useState } from "react";
import { ALLOWED_EXPLORER_TABLES, ExplorerTableMeta } from "@/lib/founderAnalytics";
import { Database, Download, Edit3, Loader2, RefreshCw, Search, Trash2, X } from "lucide-react";

export function FounderExplorerTab({
  restaurants,
  onBanner,
}: {
  restaurants: any[];
  onBanner: (msg: string) => void;
}) {
  const tablesList = Object.values(ALLOWED_EXPLORER_TABLES);
  const [selectedTable, setSelectedTable] = useState<string>("restaurants");
  const [restaurantFilter, setRestaurantFilter] = useState<string>("");
  const [searchText, setSearchText] = useState<string>("");
  const [rows, setRows] = useState<any[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [tableMeta, setTableMeta] = useState<ExplorerTableMeta>(ALLOWED_EXPLORER_TABLES.restaurants);
  const [missingTable, setMissingTable] = useState(false);
  const [loading, setLoading] = useState(false);
  const [editingRow, setEditingRow] = useState<any | null>(null);
  const [editJson, setEditJson] = useState("");
  const [savingRow, setSavingRow] = useState(false);

  const loadRows = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        table: selectedTable,
        limit: "60",
        offset: "0",
      });
      if (restaurantFilter) qs.set("restaurantId", restaurantFilter);
      if (searchText.trim()) qs.set("q", searchText.trim());
      const res = await fetch(`/api/founder/explorer?${qs.toString()}`, { cache: "no-store" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) {
        onBanner(json?.error || "Failed loading explorer rows.");
        setRows([]);
        return;
      }
      setRows(json.rows || []);
      setTotalCount(Number(json.totalCount || 0));
      setTableMeta(json.table || ALLOWED_EXPLORER_TABLES[selectedTable]);
      setMissingTable(Boolean(json.missingTable));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadRows();
  }, [selectedTable, restaurantFilter]);

  const handleSaveRow = async () => {
    if (!editingRow) return;
    setSavingRow(true);
    try {
      const parsed = JSON.parse(editJson);
      const pk = tableMeta.primaryKey || "id";
      const res = await fetch("/api/founder/explorer", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          table: selectedTable,
          id: editingRow[pk],
          updates: parsed,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) {
        onBanner(json?.error || "Update failed.");
        return;
      }
      onBanner(`Updated ${tableMeta.label} row cleanly.`);
      setEditingRow(null);
      void loadRows();
    } catch (err: any) {
      onBanner(`Invalid JSON: ${err?.message || "Check syntax"}`);
    } finally {
      setSavingRow(false);
    }
  };

  const handleDeleteRow = async (row: any) => {
    const pk = tableMeta.primaryKey || "id";
    const rowId = row[pk];
    if (!window.confirm(`Delete row ${rowId} from ${tableMeta.label}?`)) return;
    const qs = new URLSearchParams({ table: selectedTable, id: String(rowId) });
    const res = await fetch(`/api/founder/explorer?${qs.toString()}`, { method: "DELETE" });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json?.ok) {
      onBanner(json?.error || "Could not delete row.");
      return;
    }
    onBanner(`Deleted row from ${tableMeta.label}.`);
    void loadRows();
  };

  const columns =
    rows.length > 0
      ? Object.keys(rows[0]).slice(0, 7)
      : ["id"];

  const csvUrl = `/api/founder/explorer?table=${encodeURIComponent(selectedTable)}&format=csv${
    restaurantFilter ? `&restaurantId=${encodeURIComponent(restaurantFilter)}` : ""
  }${searchText.trim() ? `&q=${encodeURIComponent(searchText.trim())}` : ""}`;

  return (
    <div className="space-y-4">
      <div className="bg-white border border-zinc-200/80 rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {tablesList.map((t) => (
            <button
              key={t.table}
              type="button"
              onClick={() => setSelectedTable(t.table)}
              className={`px-3 py-1.5 rounded-xl text-[12px] font-semibold cursor-pointer transition-colors ${
                selectedTable === t.table
                  ? "bg-zinc-950 text-white"
                  : "bg-zinc-50 border border-zinc-200 text-zinc-700 hover:bg-zinc-100"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex flex-col md:flex-row items-stretch md:items-center gap-2.5">
          {tableMeta.restaurantIdColumn && (
            <select
              value={restaurantFilter}
              onChange={(e) => setRestaurantFilter(e.target.value)}
              className="px-3 py-2 rounded-xl border border-zinc-200 bg-zinc-50 text-xs font-semibold text-zinc-800 outline-none"
            >
              <option value="">All Restaurants</option>
              {restaurants.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} ({r.slug})
                </option>
              ))}
            </select>
          )}

          <div className="relative flex-1">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
            <input
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void loadRows();
              }}
              placeholder={`Search ${tableMeta.label}...`}
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-zinc-200 bg-white text-xs outline-none focus:border-[#E46254]"
            />
          </div>

          <button
            type="button"
            onClick={() => void loadRows()}
            className="px-3.5 py-2 rounded-xl bg-zinc-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
            <span>Query</span>
          </button>

          <a
            href={csvUrl}
            className="px-3.5 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Download size={13} />
            <span>CSV</span>
          </a>
        </div>
      </div>

      {missingTable ? (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-5 text-xs text-amber-900">
          Table <code className="font-mono font-bold">{tableMeta.table}</code> has not been created in Supabase yet. Run{" "}
          <code className="font-mono font-bold">supabase_founder_godmode.sql</code> in Supabase SQL Editor.
        </div>
      ) : (
        <div className="bg-white border border-zinc-200/80 rounded-2xl overflow-hidden">
          <div className="px-4 py-3 border-b border-zinc-100 flex items-center justify-between text-xs">
            <div className="flex items-center gap-2 font-bold text-zinc-900">
              <Database size={14} className="text-[#E46254]" />
              <span>
                {tableMeta.table} ({totalCount} rows)
              </span>
            </div>
            {loading && <Loader2 size={14} className="animate-spin text-zinc-400" />}
          </div>

          {rows.length === 0 ? (
            <p className="p-8 text-center text-xs text-zinc-500">No matching rows found.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[11.5px]">
                <thead>
                  <tr className="bg-zinc-50 border-b border-zinc-200 text-zinc-500 font-bold uppercase tracking-wider text-[10px]">
                    {columns.map((col) => (
                      <th key={col} className="px-3 py-2.5 whitespace-nowrap">
                        {col}
                      </th>
                    ))}
                    <th className="px-3 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {rows.map((row, idx) => {
                    const pk = tableMeta.primaryKey || "id";
                    return (
                      <tr key={row[pk] || idx} className="hover:bg-zinc-50/70">
                        {columns.map((col) => {
                          const raw = row[col];
                          const disp =
                            raw === null || raw === undefined
                              ? "—"
                              : typeof raw === "object"
                              ? JSON.stringify(raw)
                              : String(raw);
                          return (
                            <td
                              key={col}
                              className="px-3 py-2 font-mono text-zinc-700 max-w-[200px] truncate"
                              title={disp}
                            >
                              {disp}
                            </td>
                          );
                        })}
                        <td className="px-3 py-2 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingRow(row);
                                setEditJson(JSON.stringify(row, null, 2));
                              }}
                              className="px-2 py-1 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Edit3 size={11} />
                              <span>{tableMeta.writable ? "Edit" : "View"}</span>
                            </button>
                            {tableMeta.deletable && (
                              <button
                                type="button"
                                onClick={() => void handleDeleteRow(row)}
                                className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 cursor-pointer"
                                title="Delete row"
                              >
                                <Trash2 size={11} />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {editingRow && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="w-full max-w-2xl bg-white rounded-3xl border border-zinc-200 shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
            <div className="px-5 py-3.5 bg-[#FCFBFA] border-b border-zinc-100 flex items-center justify-between">
              <span className="text-sm font-bold text-zinc-950">
                {tableMeta.writable ? "Inspect & Edit Row" : "Inspect Row"} · {tableMeta.table}
              </span>
              <button
                type="button"
                onClick={() => setEditingRow(null)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-800 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <div className="p-5 flex-1 overflow-y-auto">
              <textarea
                value={editJson}
                readOnly={!tableMeta.writable}
                onChange={(e) => setEditJson(e.target.value)}
                rows={16}
                className="w-full p-3.5 rounded-xl border border-zinc-200 bg-zinc-950 text-emerald-300 font-mono text-xs leading-relaxed outline-none"
              />
            </div>
            <div className="px-5 py-3.5 border-t border-zinc-100 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingRow(null)}
                className="px-4 py-2 rounded-xl border border-zinc-200 text-xs font-semibold text-zinc-700 cursor-pointer"
              >
                Close
              </button>
              {tableMeta.writable && (
                <button
                  type="button"
                  disabled={savingRow}
                  onClick={() => void handleSaveRow()}
                  className="px-4 py-2 rounded-xl bg-[#E46254] hover:bg-[#d55446] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {savingRow ? "Saving..." : "Save JSON Updates"}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
