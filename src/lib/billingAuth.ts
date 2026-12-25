import { createClient } from "@/utils/supabase/server";
import { isFounderEmail } from "@/utils/accountGate";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";

export async function requireFounderAuth() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user || !isFounderEmail(user.email)) {
    return null;
  }
  return user;
}

export async function requireOwnerOrFounderForRestaurant(restaurantId: string) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return null;
  if (isFounderEmail(user.email)) {
    return { user, isFounder: true };
  }

  const metaRestId = String(user.user_metadata?.restaurant_id || "").trim();
  if (metaRestId && metaRestId === restaurantId) {
    return { user, isFounder: false };
  }

  const admin = getSupabaseAdmin();
  const { data: rest } = await admin
    .from("restaurants")
    .select("id, owner_id, slug")
    .eq("id", restaurantId)
    .maybeSingle();

  if (!rest) return null;
  const metaSlug = String(user.user_metadata?.slug || "").trim().toLowerCase();
  const isOwner =
    (rest.owner_id && rest.owner_id === user.id) ||
    (metaSlug && rest.slug && rest.slug.toLowerCase() === metaSlug);

  if (!isOwner) return null;
  return { user, isFounder: false };
}
