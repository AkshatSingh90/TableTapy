export type AccountStatus = "TRIAL" | "ACTIVE" | "BLOCKED" | "EXPIRED";

export interface AccountGateInfo {
  status: AccountStatus;
  plan: string;
  trialEndsAt: string | null;
  daysLeft: number | null;
  isLocked: boolean;
  reason: string;
}

const DEFAULT_TRIAL_DAYS = 14;

/**
 * Resolves account billing/trial status from Supabase `restaurants` row.
 * Supports both dedicated SQL columns (`account_status`, `trial_ends_at`, `blocked_reason`,
 * `subscription_plan`) and a fallback `saasAccount` object stored inside `bg_image` JSON
 * so gating works even before optional schema migrations are executed.
 */
export function evaluateRestaurantAccount(restaurant: any): AccountGateInfo {
  if (!restaurant) {
    return {
      status: "TRIAL",
      plan: "14-Day Free Trial",
      trialEndsAt: null,
      daysLeft: DEFAULT_TRIAL_DAYS,
      isLocked: false,
      reason: "",
    };
  }

  let parsedBgConfig: any = null;
  if (restaurant.bg_image) {
    try {
      parsedBgConfig =
        typeof restaurant.bg_image === "string"
          ? JSON.parse(restaurant.bg_image)
          : restaurant.bg_image;
    } catch {
      parsedBgConfig = null;
    }
  }

  const embedded = parsedBgConfig?.saasAccount || {};

  const rawStatus = String(
    restaurant.account_status || embedded.status || ""
  )
    .trim()
    .toUpperCase();

  const trialEndsAt: string | null =
    embedded.subscriptionEndsAt || restaurant.trial_ends_at || embedded.trialEndsAt || null;

  const plan: string =
    restaurant.subscription_plan ||
    embedded.plan ||
    (rawStatus === "ACTIVE" ? "Pro Active" : "14-Day Free Trial");

  const customReason: string =
    restaurant.blocked_reason || embedded.reason || "";

  let status: AccountStatus;
  if (
    rawStatus === "BLOCKED" ||
    rawStatus === "EXPIRED" ||
    rawStatus === "ACTIVE" ||
    rawStatus === "TRIAL"
  ) {
    status = rawStatus as AccountStatus;
  } else if (trialEndsAt) {
    status = "TRIAL";
  } else {
    // Existing legacy accounts without trial metadata stay active until updated
    status = "ACTIVE";
  }

  let daysLeft: number | null = null;
  const paidExpiryIso: string | null = embedded.subscriptionEndsAt || null;
  const effectiveEndIso = status === "TRIAL" ? trialEndsAt : status === "ACTIVE" ? paidExpiryIso : null;

  if (effectiveEndIso && (status === "TRIAL" || status === "ACTIVE")) {
    const msRemaining = new Date(effectiveEndIso).getTime() - Date.now();
    if (!Number.isNaN(msRemaining)) {
      if (msRemaining <= 0) {
        status = "EXPIRED";
        daysLeft = 0;
      } else {
        daysLeft = Math.max(1, Math.ceil(msRemaining / (1000 * 60 * 60 * 24)));
      }
    }
  }

  const isLocked = status === "BLOCKED" || status === "EXPIRED";

  const reason =
    customReason ||
    (status === "BLOCKED"
      ? "This restaurant account has been paused by TableTapy administration."
      : status === "EXPIRED"
      ? paidExpiryIso
        ? "Your TableTapy subscription has expired. Renew your plan to continue service."
        : "Your 14-day TableTapy trial has ended. Activate a plan to continue service."
      : "");

  return {
    status,
    plan,
    trialEndsAt,
    daysLeft,
    isLocked,
    reason,
  };
}

export function buildNewTrialSaasMetadata(days: number = DEFAULT_TRIAL_DAYS) {
  const trialEndsAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
  return {
    status: "TRIAL" as AccountStatus,
    plan: `${days}-Day Free Trial`,
    trialEndsAt,
    reason: "",
  };
}

export function isFounderEmail(email?: string | null): boolean {
  if (!email) return false;
  const configured = (process.env.NEXT_PUBLIC_FOUNDER_EMAIL || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  if (configured.length === 0) return false;
  return configured.includes(email.trim().toLowerCase());
}
