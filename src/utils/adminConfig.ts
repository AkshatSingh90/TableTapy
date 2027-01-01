import { getCanonicalRestaurantId } from "@/lib/localSqliteStore";
import { buildNewTrialSaasMetadata } from "@/utils/accountGate";

export const ADMIN_OUTLET_CHANGED_EVENT = "tabletapy_admin_outlet_changed";
export const ADMIN_SCOPE_STORAGE_KEY = "tabletapy_admin_scope";
export const FOUNDER_SUPPORT_REST_ID_KEY = "tabletapy_founder_support_rest_id";
export const FOUNDER_SUPPORT_REST_NAME_KEY = "tabletapy_founder_support_rest_name";
export const FOUNDER_SUPPORT_REST_SLUG_KEY = "tabletapy_founder_support_rest_slug";
export const FOUNDER_SUPPORT_PREV_META_KEY = "tabletapy_founder_support_prev_meta";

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

export function getOwnerOutletIdsFromUser(user: any): string[] {
  const ids: string[] = [];
  const rawList = user?.user_metadata?.restaurant_ids;
  if (Array.isArray(rawList)) {
    for (const id of rawList) {
      const clean = String(id || "").trim();
      if (clean && !ids.includes(clean)) ids.push(clean);
    }
  }
  const primary = String(user?.user_metadata?.restaurant_id || "").trim();
  if (primary && !ids.includes(primary)) {
    ids.unshift(primary);
  }
  return ids;
}

export async function loadOwnerRestaurants(
  supabase: any,
  userOverride?: any
): Promise<{ user: any | null; outlets: any[]; activeOutletId: string }> {
  let activeUser = userOverride || null;
  if (!activeUser) {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      activeUser = sessionData?.session?.user || null;
    } catch {}
    if (!activeUser && typeof navigator !== "undefined" && navigator.onLine) {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        activeUser = user || null;
      } catch {}
    }
  }

  const ids = getOwnerOutletIdsFromUser(activeUser);
  if (typeof window !== "undefined") {
    const adminLocal = localStorage.getItem("tabletapy_admin_rest_id");
    if (adminLocal && !ids.includes(adminLocal) && ids.length === 0) {
      ids.push(adminLocal);
    }
  }

  if (ids.length === 0) {
    return { user: activeUser, outlets: [], activeOutletId: "" };
  }

  const { data: rows } = await supabase
    .from("restaurants")
    .select("*")
    .in("id", ids)
    .order("created_at", { ascending: true });

  const outlets = Array.isArray(rows) ? rows : [];
  const primaryId = String(activeUser?.user_metadata?.restaurant_id || "");
  const activeOutletId =
    outlets.find((o: any) => o.id === primaryId)?.id || outlets[0]?.id || ids[0] || "";

  // Ensure multi-outlet array is persisted cleanly on auth user_metadata for cross-device access
  if (activeUser && outlets.length > 0) {
    const existingArr = Array.isArray(activeUser.user_metadata?.restaurant_ids)
      ? activeUser.user_metadata.restaurant_ids
      : [];
    const mergedIds = Array.from(new Set([...ids, ...outlets.map((o: any) => o.id)]));
    if (existingArr.length !== mergedIds.length) {
      try {
        await supabase.auth.updateUser({ data: { restaurant_ids: mergedIds } });
      } catch {}
    }
  }

  return { user: activeUser, outlets, activeOutletId };
}

export async function switchActiveOutlet(
  supabase: any,
  outlet: { id: string; slug?: string | null },
  options?: { scope?: string }
): Promise<void> {
  if (!outlet?.id) return;

  try {
    const { data: sessionData } = await supabase.auth.getSession();
    const user = sessionData?.session?.user;
    const existingIds = getOwnerOutletIdsFromUser(user);
    const mergedIds = Array.from(new Set([...existingIds, outlet.id]));

    await supabase.auth.updateUser({
      data: {
        restaurant_id: outlet.id,
        slug: outlet.slug || undefined,
        restaurant_ids: mergedIds,
      },
    });
    await supabase.auth.refreshSession().catch(() => {});
  } catch {}

  if (typeof window !== "undefined") {
    localStorage.setItem("tabletapy_restaurant_id", outlet.id);
    localStorage.setItem("tabletapy_last_active_restaurant_id", outlet.id);
    localStorage.setItem("tabletapy_admin_rest_id", outlet.id);
    localStorage.setItem(ADMIN_SCOPE_STORAGE_KEY, options?.scope || outlet.id);
    window.dispatchEvent(
      new CustomEvent(ADMIN_OUTLET_CHANGED_EVENT, {
        detail: { outletId: outlet.id, scope: options?.scope || outlet.id },
      })
    );
  }
}

export async function createBranchOutlet(
  supabase: any,
  params: {
    branchName: string;
    slug: string;
    businessType?: "RESTAURANT" | "HOTEL";
    address?: string;
    cloneFromRestaurantId?: string;
    primaryRestaurant?: any;
  }
): Promise<{ restaurant: any; clonedDishesCount: number; posUid: string; posPin: string }> {
  const cleanName = params.branchName.trim();
  const cleanSlug = params.slug.toLowerCase().trim().replace(/[^a-z0-9-]/g, "-").replace(/^-+|-+$/g, "");
  if (!cleanName || !cleanSlug) {
    throw new Error("Branch name and URL slug are required.");
  }

  const posUid = generateRestaurantPosUid(cleanName);
  const posPin = generateRandomFourDigitPin();
  const initialBgPattern = `POS_UID:${posUid}|POS_PIN:${posPin}`;

  const primary = params.primaryRestaurant;
  const trialMeta = buildNewTrialSaasMetadata(14);
  const inheritedStatus = primary?.account_status || trialMeta.status;
  const inheritedTrial = primary?.trial_ends_at || trialMeta.trialEndsAt;
  const inheritedPlan = primary?.subscription_plan || trialMeta.plan;

  const initialBgImage = JSON.stringify({
    saasAccount: {
      status: inheritedStatus,
      plan: inheritedPlan,
      trialEndsAt: inheritedTrial,
      reason: "",
    },
    posTerminalAccess: { uid: posUid, pin: posPin, updatedAt: new Date().toISOString() },
  });

  let createdRow: any = null;
  const { data: withCols, error: colErr } = await supabase
    .from("restaurants")
    .insert({
      name: cleanName,
      slug: cleanSlug,
      address: params.address?.trim() || primary?.address || "",
      primary_color: primary?.primary_color || "#111827",
      font: primary?.font || "Inter, sans-serif",
      radius: primary?.radius || "rounded",
      business_type: params.businessType || primary?.business_type || "RESTAURANT",
      account_status: inheritedStatus,
      trial_ends_at: inheritedTrial,
      subscription_plan: inheritedPlan,
      bg_pattern: initialBgPattern,
      bg_image: initialBgImage,
    })
    .select()
    .single();

  if (!colErr && withCols) {
    createdRow = withCols;
  } else {
    const { data: basicRow, error: insertError } = await supabase
      .from("restaurants")
      .insert({
        name: cleanName,
        slug: cleanSlug,
        primary_color: primary?.primary_color || "#111827",
        font: primary?.font || "Inter, sans-serif",
        radius: primary?.radius || "rounded",
        business_type: params.businessType || primary?.business_type || "RESTAURANT",
        bg_pattern: initialBgPattern,
        bg_image: initialBgImage,
      })
      .select()
      .single();
    if (insertError) throw new Error(insertError.message);
    createdRow = basicRow;
  }

  // Activate the new branch on auth JWT immediately so RLS allows cloning menu items into it
  await switchActiveOutlet(supabase, createdRow);

  let clonedDishesCount = 0;
  if (params.cloneFromRestaurantId) {
    try {
      const { data: sourceMenu } = await supabase
        .from("menu_items_v2")
        .select("name, category, base_price, is_veg, is_available, description")
        .eq("restaurant_id", params.cloneFromRestaurantId);

      if (Array.isArray(sourceMenu) && sourceMenu.length > 0) {
        const clonedPayload = sourceMenu.map((m: any) => ({
          restaurant_id: createdRow.id,
          name: m.name,
          category: m.category,
          base_price: m.base_price,
          is_veg: m.is_veg,
          is_available: m.is_available,
          description: m.description,
        }));
        const { error: cloneErr } = await supabase.from("menu_items_v2").insert(clonedPayload);
        if (!cloneErr) {
          clonedDishesCount = clonedPayload.length;
        }
      }
    } catch {}
  }

  return { restaurant: createdRow, clonedDishesCount, posUid, posPin };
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

  // Keep auth user_metadata.restaurant_id & restaurant_ids in sync so RLS matches cleanly (skip polluting restaurant_ids when inspecting a client store as Founder)
  const isFounderSupport =
    typeof window !== "undefined" && localStorage.getItem(FOUNDER_SUPPORT_REST_ID_KEY) === restId;
  const existingIds = getOwnerOutletIdsFromUser(activeUser);
  const nextIds = Array.from(new Set([...existingIds, restId]));
  if (
    !isFounderSupport &&
    activeUser &&
    (activeUser.user_metadata?.restaurant_id !== restId ||
      !Array.isArray(activeUser.user_metadata?.restaurant_ids) ||
      activeUser.user_metadata.restaurant_ids.length !== nextIds.length)
  ) {
    try {
      await supabase.auth.updateUser({ data: { restaurant_id: restId, restaurant_ids: nextIds } });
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

const bgPatchChains = new Map<string, Promise<any>>();

/**
 * Serialized atomic patch for `restaurants.bg_image` JSON per restaurantId.
 * Prevents concurrent callers (zones, tax, promotions, founder, designer) from
 * clobbering sibling keys in read-modify-write races.
 */
export function patchRestaurantBgConfig(
  supabase: any,
  restaurantId: string,
  patch: Record<string, any>
): Promise<{ error: any | null; mergedConfig: Record<string, any> }> {
  const prev = bgPatchChains.get(restaurantId) || Promise.resolve();
  const next = prev.catch(() => {}).then(async () => {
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
  });

  bgPatchChains.set(restaurantId, next);
  return next;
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

export function readFounderSupportContext(): { id: string; name: string; slug: string } | null {
  if (typeof window === "undefined") return null;
  try {
    const id = String(localStorage.getItem(FOUNDER_SUPPORT_REST_ID_KEY) || "").trim();
    if (!id) return null;
    return {
      id,
      name: String(localStorage.getItem(FOUNDER_SUPPORT_REST_NAME_KEY) || "Selected Restaurant").trim(),
      slug: String(localStorage.getItem(FOUNDER_SUPPORT_REST_SLUG_KEY) || "").trim(),
    };
  } catch {
    return null;
  }
}

export async function enterFounderStoreContext(
  supabase: any,
  outlet: { id: string; name?: string | null; slug?: string | null }
): Promise<void> {
  if (!outlet?.id) return;
  if (typeof window !== "undefined") {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const user = sessionData?.session?.user;
      if (!localStorage.getItem(FOUNDER_SUPPORT_PREV_META_KEY) && user) {
        localStorage.setItem(
          FOUNDER_SUPPORT_PREV_META_KEY,
          JSON.stringify({
            restaurant_id: user.user_metadata?.restaurant_id || "",
            slug: user.user_metadata?.slug || "",
          })
        );
      }
      localStorage.setItem(FOUNDER_SUPPORT_REST_ID_KEY, outlet.id);
      localStorage.setItem(FOUNDER_SUPPORT_REST_NAME_KEY, String(outlet.name || "Restaurant"));
      localStorage.setItem(FOUNDER_SUPPORT_REST_SLUG_KEY, String(outlet.slug || ""));
      localStorage.setItem("tabletapy_restaurant_id", outlet.id);
      localStorage.setItem("tabletapy_last_active_restaurant_id", outlet.id);
      localStorage.setItem("tabletapy_admin_rest_id", outlet.id);
      localStorage.setItem(ADMIN_SCOPE_STORAGE_KEY, outlet.id);
    } catch {}
  }

  try {
    await supabase.auth.updateUser({
      data: {
        restaurant_id: outlet.id,
        slug: outlet.slug || "",
      },
    });
    await supabase.auth.refreshSession().catch(() => {});
  } catch {}
}

export async function exitFounderStoreContext(supabase: any): Promise<void> {
  let prevRestId = "";
  let prevSlug = "";
  if (typeof window !== "undefined") {
    try {
      const rawPrev = localStorage.getItem(FOUNDER_SUPPORT_PREV_META_KEY);
      if (rawPrev) {
        const parsed = JSON.parse(rawPrev);
        prevRestId = String(parsed?.restaurant_id || "");
        prevSlug = String(parsed?.slug || "");
      }
      localStorage.removeItem(FOUNDER_SUPPORT_REST_ID_KEY);
      localStorage.removeItem(FOUNDER_SUPPORT_REST_NAME_KEY);
      localStorage.removeItem(FOUNDER_SUPPORT_REST_SLUG_KEY);
      localStorage.removeItem(FOUNDER_SUPPORT_PREV_META_KEY);
      if (prevRestId) {
        localStorage.setItem("tabletapy_restaurant_id", prevRestId);
        localStorage.setItem("tabletapy_last_active_restaurant_id", prevRestId);
        localStorage.setItem("tabletapy_admin_rest_id", prevRestId);
      } else {
        localStorage.removeItem("tabletapy_restaurant_id");
        localStorage.removeItem("tabletapy_last_active_restaurant_id");
        localStorage.removeItem("tabletapy_admin_rest_id");
      }
    } catch {}
  }

  try {
    await supabase.auth.updateUser({
      data: {
        restaurant_id: prevRestId || null,
        slug: prevSlug || null,
      },
    });
    await supabase.auth.refreshSession().catch(() => {});
  } catch {}
}
