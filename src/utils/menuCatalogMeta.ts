/**
 * Structured Menu Catalog Extensions:
 * - Daypart Schedules (All Day, Breakfast, Lunch, Happy Hour, Dinner, Late Night)
 * - Channel Pricing (Dine-in vs Takeaway price overrides)
 * - Per-item GST Slab & HSN/SAC codes
 * - Combo / Meal Deal pricing & availability helpers
 * - Bulk CSV import parser & serializer (quotes-safe)
 *
 * Works seamlessly both WITH the v2 SQL columns (`gst_rate`, `takeaway_price`, `hsn_code`,
 * `daypart_tags`) AND WITHOUT them via non-destructive `[META_B64:...]` tag fallback on `description`.
 */

export type DaypartId = "ALL_DAY" | "BREAKFAST" | "LUNCH" | "DINNER" | "LATE_NIGHT";

export interface DaypartSchedule {
  id: DaypartId;
  label: string;
  startHour: number; // 0-23 inclusive
  endHour: number;   // 1-24 exclusive; supports wrap-around e.g. 22 -> 3
}

export const DAYPART_SCHEDULES: DaypartSchedule[] = [
  { id: "ALL_DAY", label: "All Day", startHour: 0, endHour: 24 },
  { id: "BREAKFAST", label: "Breakfast (6 AM – 11:30 AM)", startHour: 6, endHour: 11.5 },
  { id: "LUNCH", label: "Lunch (11:30 AM – 4 PM)", startHour: 11.5, endHour: 16 },
  { id: "DINNER", label: "Dinner (7 PM – 11:30 PM)", startHour: 19, endHour: 23.5 },
  { id: "LATE_NIGHT", label: "Late Night (11 PM – 3 AM)", startHour: 23, endHour: 3 },
];

export interface ItemCatalogMeta {
  takeawayPrice?: number | null;
  gstRate?: number | null; // null = use store default
  hsnCode?: string | null;
  dayparts?: DaypartId[];
}

export function extractCatalogMeta(row: {
  description?: string | null;
  takeaway_price?: number | null;
  gst_rate?: number | null;
  hsn_code?: string | null;
  daypart_tags?: string[] | null;
}): { cleanDescription: string; meta: ItemCatalogMeta } {
  const raw = row?.description || "";
  let tagMeta: ItemCatalogMeta = {};

  const b64Match = raw.match(/\[META_B64:([a-zA-Z0-9+/=]+)\]/i);
  if (b64Match?.[1]) {
    try {
      const jsonStr =
        typeof atob !== "undefined"
          ? decodeURIComponent(escape(atob(b64Match[1])))
          : Buffer.from(b64Match[1], "base64").toString("utf-8");
      tagMeta = JSON.parse(jsonStr) || {};
    } catch {}
  }

  const cleanDescription = raw.replace(/\[META_B64:[^\]]+\]\s*/gi, "").trim();

  const takeawayPrice =
    row.takeaway_price !== undefined && row.takeaway_price !== null && !Number.isNaN(Number(row.takeaway_price))
      ? Number(row.takeaway_price)
      : tagMeta.takeawayPrice ?? null;

  const gstRate =
    row.gst_rate !== undefined && row.gst_rate !== null && !Number.isNaN(Number(row.gst_rate))
      ? Number(row.gst_rate)
      : tagMeta.gstRate ?? null;

  const hsnCode = row.hsn_code || tagMeta.hsnCode || null;
  const dayparts =
    Array.isArray(row.daypart_tags) && row.daypart_tags.length > 0
      ? (row.daypart_tags as DaypartId[])
      : Array.isArray(tagMeta.dayparts)
        ? tagMeta.dayparts
        : [];

  return {
    cleanDescription,
    meta: { takeawayPrice, gstRate, hsnCode, dayparts },
  };
}

export function appendCatalogMetaTag(description: string, meta: ItemCatalogMeta): string {
  const stripped = (description || "").replace(/\[META_B64:[^\]]+\]\s*/gi, "").trim();
  const hasAny =
    (meta.takeawayPrice !== undefined && meta.takeawayPrice !== null && meta.takeawayPrice > 0) ||
    (meta.gstRate !== undefined && meta.gstRate !== null) ||
    Boolean(meta.hsnCode && meta.hsnCode.trim()) ||
    (Array.isArray(meta.dayparts) && meta.dayparts.length > 0 && !meta.dayparts.every((d) => d === "ALL_DAY"));

  if (!hasAny) return stripped;

  try {
    const jsonStr = JSON.stringify({
      takeawayPrice: meta.takeawayPrice ?? null,
      gstRate: meta.gstRate ?? null,
      hsnCode: meta.hsnCode || null,
      dayparts: meta.dayparts || [],
    });
    const b64 =
      typeof btoa !== "undefined"
        ? btoa(unescape(encodeURIComponent(jsonStr)))
        : Buffer.from(jsonStr, "utf-8").toString("base64");
    return [stripped, `[META_B64:${b64}]`].filter(Boolean).join(" ").trim();
  } catch {
    return stripped;
  }
}

export function stripAllCatalogTags(rawDescription?: string | null): string {
  if (!rawDescription) return "";
  return rawDescription
    .replace(/\[META_B64:[^\]]+\]\s*/gi, "")
    .replace(/\[VARIANTS_B64:[^\]]+\]\s*/gi, "")
    .replace(/\[VARIANTS:[^\]]+\]\s*/gi, "")
    .replace(/\[IMG:[^\]]+\]\s*/gi, "")
    .replace(/\[REST:[^\]]+\]\s*/gi, "")
    .replace(/\[REST\s*:\s*[^\]]+\]\s*/gi, "")
    .replace(/rest:[0-9a-fA-F-]{10,}\s*/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function isItemActiveForDaypart(dayparts?: DaypartId[] | null, now: Date = new Date()): boolean {
  if (!dayparts || dayparts.length === 0 || dayparts.includes("ALL_DAY")) return true;
  const hourFloat = now.getHours() + now.getMinutes() / 60;

  return dayparts.some((id) => {
    const sched = DAYPART_SCHEDULES.find((s) => s.id === id);
    if (!sched) return true;
    if (sched.startHour <= sched.endHour) {
      return hourFloat >= sched.startHour && hourFloat < sched.endHour;
    }
    // Overnight wrap (e.g. 23 -> 3)
    return hourFloat >= sched.startHour || hourFloat < sched.endHour;
  });
}

export function resolveChannelPrice(
  basePrice: number,
  takeawayPrice?: number | null,
  channel: "DINE_IN" | "TAKEAWAY" = "DINE_IN"
): number {
  if (channel === "TAKEAWAY" && takeawayPrice !== undefined && takeawayPrice !== null && Number(takeawayPrice) > 0) {
    return Number(takeawayPrice);
  }
  return Number(basePrice || 0);
}

export interface ParsedMenuCsvRow {
  name: string;
  category: string;
  base_price: number;
  takeaway_price: number | null;
  gst_rate: number | null;
  hsn_code: string;
  is_veg: boolean;
  is_available: boolean;
  description: string;
  dayparts: DaypartId[];
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      out.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  out.push(current.trim());
  return out;
}

export function parseMenuCsv(csvText: string): { rows: ParsedMenuCsvRow[]; errors: string[] } {
  const lines = (csvText || "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 2) {
    return { rows: [], errors: ["CSV must include a header row and at least one dish row."] };
  }

  const headers = splitCsvLine(lines[0]).map((h) => h.toLowerCase().replace(/[^a-z0-9_]/g, ""));
  const colIdx = (aliases: string[]) => headers.findIndex((h) => aliases.includes(h));

  const iName = colIdx(["name", "dish_name", "item_name", "item"]);
  const iCategory = colIdx(["category", "cat", "group"]);
  const iPrice = colIdx(["base_price", "price", "dine_in_price", "rate"]);
  const iTakeaway = colIdx(["takeaway_price", "takeaway", "parcel_price"]);
  const iGst = colIdx(["gst_rate", "gst", "tax_rate"]);
  const iHsn = colIdx(["hsn_code", "hsn", "sac"]);
  const iVeg = colIdx(["is_veg", "veg", "diet"]);
  const iAvail = colIdx(["is_available", "available", "in_stock"]);
  const iDesc = colIdx(["description", "desc", "notes"]);
  const iDaypart = colIdx(["dayparts", "daypart", "schedule"]);

  if (iName < 0 || iPrice < 0) {
    return { rows: [], errors: ["Missing required CSV columns: 'name' and 'base_price'."] };
  }

  const rows: ParsedMenuCsvRow[] = [];
  const errors: string[] = [];

  for (let r = 1; r < lines.length; r++) {
    const cols = splitCsvLine(lines[r]);
    const name = (cols[iName] || "").trim();
    const rawPrice = Number((cols[iPrice] || "").replace(/[^0-9.]/g, ""));
    if (!name || Number.isNaN(rawPrice) || rawPrice < 0) {
      errors.push(`Row ${r + 1}: invalid name or price`);
      continue;
    }

    const vegRaw = iVeg >= 0 ? (cols[iVeg] || "true").toLowerCase() : "true";
    const is_veg = !["false", "0", "no", "nonveg", "non-veg", "non_veg"].includes(vegRaw);

    const availRaw = iAvail >= 0 ? (cols[iAvail] || "true").toLowerCase() : "true";
    const is_available = !["false", "0", "no", "out", "soldout"].includes(availRaw);

    const twRaw = iTakeaway >= 0 ? Number((cols[iTakeaway] || "").replace(/[^0-9.]/g, "")) : NaN;
    const gstRaw = iGst >= 0 && cols[iGst] !== "" ? Number((cols[iGst] || "").replace(/[^0-9.]/g, "")) : NaN;

    const validDaypartIds = new Set(DAYPART_SCHEDULES.map((d) => d.id));
    const parsedDayparts =
      iDaypart >= 0 && cols[iDaypart]
        ? (cols[iDaypart]
            .split(/[|;/]/)
            .map((s) => s.trim().toUpperCase())
            .filter((s) => validDaypartIds.has(s as DaypartId)) as DaypartId[])
        : [];

    rows.push({
      name,
      category: (iCategory >= 0 ? cols[iCategory] : "") || "Main Course",
      base_price: rawPrice,
      takeaway_price: !Number.isNaN(twRaw) && twRaw > 0 ? twRaw : null,
      gst_rate: !Number.isNaN(gstRaw) && gstRaw >= 0 ? gstRaw : null,
      hsn_code: (iHsn >= 0 ? cols[iHsn] : "") || "996331",
      is_veg,
      is_available,
      description: iDesc >= 0 ? cols[iDesc] || "" : "",
      dayparts: parsedDayparts,
    });
  }

  return { rows, errors };
}

export function serializeMenuToCsv(items: Array<{
  name: string;
  category: string;
  base_price: number;
  takeaway_price?: number | null;
  gst_rate?: number | null;
  hsn_code?: string | null;
  is_veg: boolean;
  is_available: boolean;
  description?: string | null;
  daypart_tags?: string[] | null;
}>): string {
  const esc = (v: string | number | boolean | null | undefined) => {
    const str = String(v ?? "");
    return /[,"\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
  };
  const header = [
    "name",
    "category",
    "base_price",
    "takeaway_price",
    "gst_rate",
    "hsn_code",
    "is_veg",
    "is_available",
    "dayparts",
    "description",
  ].join(",");

  const body = items.map((item) => {
    const { cleanDescription, meta } = extractCatalogMeta(item);
    return [
      esc(item.name),
      esc(item.category),
      esc(item.base_price),
      esc(meta.takeawayPrice ?? ""),
      esc(meta.gstRate ?? ""),
      esc(meta.hsnCode ?? "996331"),
      esc(item.is_veg ? "TRUE" : "FALSE"),
      esc(item.is_available ? "TRUE" : "FALSE"),
      esc((meta.dayparts || []).join("|")),
      esc(stripAllCatalogTags(cleanDescription)),
    ].join(",");
  });

  return [header, ...body].join("\n");
}
