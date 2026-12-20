import { getCanonicalRestaurantId } from "@/lib/localSqliteStore";

export function formatInr(amount: number): string {
  return `₹${Math.round(amount || 0).toLocaleString("en-IN")}`;
}

export function extractPatternToken(pattern: string | null | undefined, key: string): string {
  if (!pattern || !key) return "";
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = pattern.match(new RegExp(`(?:^|\\|)${escaped}:([^|]*)`));
  return match?.[1]?.trim() || "";
}

export function formatRestaurantCode(restId: string, bgPattern?: string | null): string {
  const existingCode = extractPatternToken(bgPattern, "CODE");
  if (existingCode) {
    return existingCode.toUpperCase();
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
  role: "CAPTAIN" | "WAITER" | "STEWARD" | "CHEF" | "MANAGER";
  phone?: string;
  assigned_tables: string[];
  created_at?: string;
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
  if (!restId) return [];
  const { data: staffData, error: staffErr } = await supabase
    .from("inventory_items")
    .select("*")
    .eq("category", "STAFF_ROSTER")
    .or(`restaurant_id.eq.${restId},and(restaurant_id.is.null,name.ilike.%${restId}%)`)
    .order("created_at", { ascending: false });

  let roster: AdminStaffRecord[] = [];
  if (!staffErr && staffData && staffData.length > 0) {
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
          name: meta.name || String(item.name || "").replace("STAFF:", "").trim() || "Staff Member",
          role: (meta.role || "CAPTAIN") as AdminStaffRecord["role"],
          phone: meta.phone || "",
          assigned_tables: Array.isArray(meta.assigned_tables) && meta.assigned_tables.length > 0
            ? meta.assigned_tables
            : ["ALL"],
          created_at: meta.created_at || item.created_at || new Date().toISOString(),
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
          const isUnsyncedOrOffline = Boolean(staffErr) || String(ls.id || "").startsWith("stf_");
          if (isUnsyncedOrOffline && !isLegacyMockStaff(ls) && !existingIds.has(ls.id)) {
            roster.push({
              id: ls.id,
              name: ls.name,
              role: ls.role || "CAPTAIN",
              phone: ls.phone || "",
              assigned_tables: ls.assigned_tables || ["ALL"],
              created_at: ls.created_at,
            });
          }
        });
      }
      if (!staffErr) {
        localStorage.setItem(`tabletapy_custom_staff_${restId}`, JSON.stringify(roster));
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

const POS_UID_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const WEAK_PINS = new Set([
  "0000", "1111", "2222", "3333", "4444", "5555", "6666", "7777", "8888", "9999",
  "1234", "4321", "0123", "3210", "1212", "2121", "1010", "2020", "2580", "1122",
]);

function randomCryptoIndex(max: number): number {
  if (typeof globalThis !== "undefined" && globalThis.crypto?.getRandomValues) {
    const arr = new Uint32Array(1);
    globalThis.crypto.getRandomValues(arr);
    return arr[0] % max;
  }
  return Math.floor(Math.random() * max);
}

/**
 * Generates a short, memorable, non-guessable POS Terminal UID tied to the restaurant name
 * (e.g. "Kuch Bhi" -> "KUCH-7M4K").
 */
export function generateRestaurantPosUid(restaurantName?: string | null): string {
  const words = (restaurantName || "")
    .replace(/[^a-zA-Z0-9\s]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const meaningful = words.filter((w) => !["the", "a", "an"].includes(w.toLowerCase()));
  const baseWord = (meaningful[0] || words[0] || "REST").replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
  let prefix = baseWord.slice(0, 4);
  while (prefix.length < 3) {
    prefix += POS_UID_ALPHABET[randomCryptoIndex(POS_UID_ALPHABET.length)];
  }
  let suffix = "";
  for (let i = 0; i < 4; i++) {
    suffix += POS_UID_ALPHABET[randomCryptoIndex(POS_UID_ALPHABET.length)];
  }
  return `${prefix}-${suffix}`;
}

export function isWeakPosPin(pin: string): boolean {
  return !/^\d{4}$/.test(pin) || WEAK_PINS.has(pin);
}

/**
 * Generates a cryptographically random 4-digit PIN (never 1234, 0000, or repeating digits).
 */
export function generateRandomFourDigitPin(): string {
  for (let attempt = 0; attempt < 25; attempt++) {
    const num = randomCryptoIndex(10000);
    const pin = String(num).padStart(4, "0");
    if (!WEAK_PINS.has(pin)) return pin;
  }
  return "4829";
}

export function extractPosTerminalCredentials(restaurant?: {
  bg_pattern?: string | null;
  bg_image?: any;
} | null): { uid: string; pin: string } {
  let uid = "";
  let pin = "";

  const pattern = restaurant?.bg_pattern || "";
  const uidToken = extractPatternToken(pattern, "POS_UID");
  if (uidToken) uid = uidToken.toUpperCase();
  const pinToken = extractPatternToken(pattern, "POS_PIN");
  if (/^\d{4}$/.test(pinToken)) pin = pinToken;

  if ((!uid || !pin) && restaurant?.bg_image) {
    try {
      const parsed =
        typeof restaurant.bg_image === "string"
          ? JSON.parse(restaurant.bg_image)
          : restaurant.bg_image;
      const access = parsed?.posTerminalAccess;
      if (!uid && access?.uid) uid = String(access.uid).trim().toUpperCase();
      if (!pin && access?.pin && /^\d{4}$/.test(String(access.pin))) {
        pin = String(access.pin);
      }
    } catch {}
  }

  return { uid, pin };
}

export function mergePatternTokens(
  existingPattern: string | null | undefined,
  updates: Record<string, string>
): string {
  const keysToReplace = new Set(Object.keys(updates).map((k) => `${k}:`));
  const preserved = (existingPattern || "")
    .split("|")
    .map((t) => t.trim())
    .filter((t) => t && !Array.from(keysToReplace).some((prefix) => t.startsWith(prefix)));

  const nextTokens = [
    ...preserved,
    ...Object.entries(updates).map(([k, v]) => `${k}:${v}`),
  ];
  return nextTokens.join("|");
}

/**
 * Ensures the restaurant has both a short non-guessable POS Terminal UID and a random 4-digit PIN.
 * Persists automatically if missing (never defaulting to 1234).
 */
export async function ensureRestaurantPosCredentials(
  supabase: any,
  restaurant: any
): Promise<{ uid: string; pin: string; bg_pattern: string }> {
  const existing = extractPosTerminalCredentials(restaurant);
  if (existing.uid && existing.pin) {
    return {
      uid: existing.uid,
      pin: existing.pin,
      bg_pattern: restaurant?.bg_pattern || "",
    };
  }

  const uid = existing.uid || generateRestaurantPosUid(restaurant?.name);
  const pin = existing.pin || generateRandomFourDigitPin();
  const nextPattern = mergePatternTokens(restaurant?.bg_pattern, {
    POS_UID: uid,
    POS_PIN: pin,
  });

  if (restaurant?.id) {
    await Promise.all([
      supabase.from("restaurants").update({ bg_pattern: nextPattern }).eq("id", restaurant.id),
      patchRestaurantBgConfig(supabase, restaurant.id, {
        posTerminalAccess: { uid, pin, updatedAt: new Date().toISOString() },
      }),
    ]);
  }

  return { uid, pin, bg_pattern: nextPattern };
}

export async function saveRestaurantPosPin(
  supabase: any,
  restaurant: any,
  uid: string,
  newPin: string
): Promise<{ error: any | null; bg_pattern: string }> {
  const nextPattern = mergePatternTokens(restaurant?.bg_pattern, {
    POS_UID: uid,
    POS_PIN: newPin,
  });

  const [{ error: patErr }, { error: bgErr }] = await Promise.all([
    supabase.from("restaurants").update({ bg_pattern: nextPattern }).eq("id", restaurant.id),
    patchRestaurantBgConfig(supabase, restaurant.id, {
      posTerminalAccess: { uid, pin: newPin, updatedAt: new Date().toISOString() },
    }),
  ]);

  return { error: patErr || bgErr || null, bg_pattern: nextPattern };
}
