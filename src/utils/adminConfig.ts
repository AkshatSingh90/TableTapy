import { getCanonicalRestaurantId } from "@/lib/localSqliteStore";

export function formatInr(amount: number): string {
  return `₹${Math.round(amount || 0).toLocaleString("en-IN")}`;
}

export function formatRestaurantCode(restId: string, bgPattern?: string | null): string {
  if (bgPattern && bgPattern.includes("CODE:")) {
    return bgPattern.split("CODE:")[1].split("|")[0].trim().toUpperCase();
  }
  const chars = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  let hash = 0;
  for (let i = 0; i < restId.length; i++) {
    hash = (hash * 31 + restId.charCodeAt(i)) >>> 0;
  }
  let code = "";
  for (let i = 0; i < 5; i++) {
    code += chars[hash % chars.length];
    hash = Math.floor(hash / chars.length) ^ (i * 7);
  }
  return code;
}

export async function resolveOwnerSessionAndRestaurant(supabase: any): Promise<{
  user: any | null;
  restaurantId: string | null;
  restaurant: any | null;
}> {
  let activeUser: any = null;
  try {
    const { data: sessionData } = await supabase.auth.getSession();
    activeUser = sessionData?.session?.user || null;
  } catch {}

  if (!activeUser && typeof navigator !== "undefined" && navigator.onLine) {
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      activeUser = user || null;
    } catch {}
  }

  let restId: string | null = await getCanonicalRestaurantId(supabase);
  if (!restId && typeof window !== "undefined") {
    restId = localStorage.getItem("tabletapy_admin_rest_id");
  }

  if (!restId) {
    return { user: activeUser, restaurantId: null, restaurant: null };
  }

  if (typeof window !== "undefined") {
    localStorage.setItem("tabletapy_restaurant_id", restId);
    localStorage.setItem("tabletapy_admin_rest_id", restId);
  }

  // Keep auth user_metadata.restaurant_id in sync so RLS policies on audit/shift/expense tables match cleanly
  if (activeUser && activeUser.user_metadata?.restaurant_id !== restId) {
    try {
      await supabase.auth.updateUser({ data: { restaurant_id: restId } });
    } catch {}
  }

  const { data: rest } = await supabase.from("restaurants").select("*").eq("id", restId).maybeSingle();
  return { user: activeUser, restaurantId: restId, restaurant: rest || null };
}

export interface AdminTableRecord {
  id: string;
  restaurant_id: string;
  name: string;
  secure_code: string;
  type?: string;
}

/**
 * Queries `locations` using `select("*")` (never selecting non-existent columns like `capacity`)
 * so tables configured via the existing app load reliably.
 */
export async function loadRestaurantTables(supabase: any, restId: string): Promise<AdminTableRecord[]> {
  const { data, error } = await supabase
    .from("locations")
    .select("*")
    .eq("restaurant_id", restId)
    .order("name", { ascending: true });

  if (error || !data) return [];
  return data as AdminTableRecord[];
}

export interface AdminStaffRecord {
  id: string;
  name: string;
  role: "CAPTAIN" | "WAITER" | "STEWARD";
  phone?: string;
  assigned_tables: string[];
}

const isLegacyMockStaff = (s: any) =>
  s.id === "stf_1" ||
  s.id === "stf_2" ||
  s.id === "stf_3" ||
  s.id === "stf_4" ||
  s.id === "stf_5" ||
  s.name === "Rahul Sharma" ||
  s.name === "Vikram Singh" ||
  s.name === "Amit Patel" ||
  s.name === "Suresh Kumar" ||
  s.name === "Manager on Duty";

/**
 * Loads floor staff matching both `inventory_items` (`STAFF_ROSTER`) and any legacy
 * restaurant-scoped entries in `tabletapy_custom_staff_${restId}`.
 */
export async function loadRestaurantStaffRoster(supabase: any, restId: string): Promise<AdminStaffRecord[]> {
  const { data: staffData } = await supabase
    .from("inventory_items")
    .select("*")
    .eq("category", "STAFF_ROSTER")
    .order("created_at", { ascending: false });

  let roster: AdminStaffRecord[] = [];
  if (staffData && staffData.length > 0) {
    roster = staffData
      .map((item: any) => {
        let meta: any = {};
        try {
          if (item.name && item.name.startsWith("STAFF:")) {
            meta = JSON.parse(item.name.replace("STAFF:", ""));
          }
        } catch {}
        return {
          id: item.id,
          name: meta.name || String(item.name || "").replace("STAFF:", ""),
          role: (meta.role || "CAPTAIN") as AdminStaffRecord["role"],
          phone: meta.phone || "",
          assigned_tables: meta.assigned_tables || ["ALL"],
          _restId: item.restaurant_id || meta.restaurant_id || null,
        };
      })
      .filter((s: any) => s._restId === restId && !isLegacyMockStaff(s))
      .map(({ _restId, ...rest }: any) => rest);
  }

  if (typeof window !== "undefined") {
    try {
      const localRaw = localStorage.getItem(`tabletapy_custom_staff_${restId}`);
      if (localRaw) {
        const localList: any[] = JSON.parse(localRaw);
        const existingIds = new Set(roster.map((s) => s.id));
        localList.forEach((ls) => {
          if (!isLegacyMockStaff(ls) && !existingIds.has(ls.id)) {
            roster.push({
              id: ls.id,
              name: ls.name,
              role: ls.role || "CAPTAIN",
              phone: ls.phone || "",
              assigned_tables: ls.assigned_tables || ["ALL"],
            });
          }
        });
      }
    } catch {}
  }

  return roster;
}

/**
 * Reads the latest `restaurants.bg_image` JSON before writing a partial patch
 * so saving zones, taxes, promotions, or account state never clobbers sibling keys.
 */
export async function patchRestaurantBgConfig(
  supabase: any,
  restaurantId: string,
  patch: Record<string, any>
): Promise<{ error: any | null; mergedConfig: Record<string, any> }> {
  const { data: latestRow, error: readErr } = await supabase
    .from("restaurants")
    .select("bg_image")
    .eq("id", restaurantId)
    .maybeSingle();

  if (readErr) {
    return { error: readErr, mergedConfig: {} };
  }

  let currentBg: Record<string, any> = {};
  if (latestRow?.bg_image) {
    try {
      currentBg =
        typeof latestRow.bg_image === "string"
          ? JSON.parse(latestRow.bg_image)
          : latestRow.bg_image;
    } catch {
      currentBg = {};
    }
  }

  const mergedConfig = {
    ...currentBg,
    ...patch,
  };

  const { error: writeErr } = await supabase
    .from("restaurants")
    .update({ bg_image: JSON.stringify(mergedConfig) })
    .eq("id", restaurantId);

  return { error: writeErr, mergedConfig };
}
