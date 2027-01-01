export interface BillingPlanSpec {
  id: string;
  label: string;
  amount: number;
  durationDays: number;
  badge: string;
}

export const BILLING_PLANS: Record<string, BillingPlanSpec> = {
  test_1: {
    id: "test_1",
    label: "Test Activation (₹1)",
    amount: 1,
    durationDays: 30,
    badge: "Live Test",
  },
  base_monthly: {
    id: "base_monthly",
    label: "Base Billing Monthly",
    amount: 699,
    durationDays: 30,
    badge: "Base",
  },
  base_annual: {
    id: "base_annual",
    label: "Base Billing Annual",
    amount: 6999,
    durationDays: 365,
    badge: "Annual",
  },
  full_monthly: {
    id: "full_monthly",
    label: "Full Suite Monthly",
    amount: 999,
    durationDays: 30,
    badge: "Popular",
  },
  full_annual: {
    id: "full_annual",
    label: "Full Suite Annual",
    amount: 9999,
    durationDays: 365,
    badge: "Best Value",
  },
  starter_monthly: {
    id: "starter_monthly",
    label: "Starter Monthly",
    amount: 999,
    durationDays: 30,
    badge: "Monthly",
  },
  starter_annual: {
    id: "starter_annual",
    label: "Starter Annual",
    amount: 9999,
    durationDays: 365,
    badge: "Annual",
  },
  pro_monthly: {
    id: "pro_monthly",
    label: "Pro Monthly",
    amount: 1999,
    durationDays: 30,
    badge: "Legacy",
  },
  pro_annual: {
    id: "pro_annual",
    label: "Pro Annual",
    amount: 19999,
    durationDays: 365,
    badge: "Legacy",
  },
};

export const BILLING_PLAN_LIST: BillingPlanSpec[] = [
  BILLING_PLANS.test_1,
  BILLING_PLANS.base_monthly,
  BILLING_PLANS.base_annual,
  BILLING_PLANS.full_monthly,
  BILLING_PLANS.full_annual,
];

export function resolveBillingPlan(
  planId: string,
  customAmount?: number,
  customLabel?: string,
  customDurationDays?: number
): BillingPlanSpec {
  const preset = BILLING_PLANS[planId];
  if (
    preset &&
    (!customAmount || customAmount === preset.amount) &&
    (!customDurationDays || customDurationDays === preset.durationDays)
  ) {
    return preset;
  }

  const cleanAmount = Math.round(Number(customAmount || preset?.amount || 999) * 100) / 100;
  return {
    id: preset ? preset.id : "custom",
    label: (customLabel || preset?.label || "TableTapy Subscription").trim(),
    amount: Number.isFinite(cleanAmount) && cleanAmount >= 1 ? cleanAmount : 1,
    durationDays: Math.max(1, Math.round(Number(customDurationDays || preset?.durationDays || 30))),
    badge: preset?.badge || "Custom",
  };
}
