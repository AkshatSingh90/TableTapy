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
    badge: "Popular",
  },
  pro_annual: {
    id: "pro_annual",
    label: "Pro Annual",
    amount: 19999,
    durationDays: 365,
    badge: "Annual",
  },
};

export const BILLING_PLAN_LIST: BillingPlanSpec[] = [
  BILLING_PLANS.test_1,
  BILLING_PLANS.starter_monthly,
  BILLING_PLANS.starter_annual,
  BILLING_PLANS.pro_monthly,
  BILLING_PLANS.pro_annual,
];

export function resolveBillingPlan(
  planId: string,
  customAmount?: number,
  customLabel?: string,
  customDurationDays?: number
): BillingPlanSpec {
  const preset = BILLING_PLANS[planId];
  if (preset && (!customAmount || customAmount === preset.amount)) {
    return preset;
  }

  const cleanAmount = Math.round(Number(customAmount || preset?.amount || 1999) * 100) / 100;
  return {
    id: preset ? preset.id : "custom",
    label: (customLabel || preset?.label || "TableTapy Subscription").trim(),
    amount: Number.isFinite(cleanAmount) && cleanAmount >= 1 ? cleanAmount : 1,
    durationDays: Math.max(1, Math.round(Number(customDurationDays || preset?.durationDays || 30))),
    badge: preset?.badge || "Custom",
  };
}
