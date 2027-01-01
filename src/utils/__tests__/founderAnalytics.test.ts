import { describe, expect, it } from "vitest";
import {
  ALLOWED_EXPLORER_TABLES,
  buildDailyTrendSeries,
  buildRestaurantXrayAnalytics,
  computeRestaurantTelemetry,
  extractFeatureFlags,
  rowsToCsv,
} from "@/lib/founderAnalytics";
import { BILLING_PLANS, resolveBillingPlan } from "@/lib/billingPlans";

describe("Founder Analytics & God-Mode Helpers", () => {
  const fixedNow = new Date("2026-12-31T10:00:00+05:30").getTime();

  it("computes revenue, orders, QR scans, and conversion while ignoring cancelled orders", () => {
    const summary = computeRestaurantTelemetry({
      nowMs: fixedNow,
      locations: [
        { id: "loc1", name: "Table 1", secure_code: "t1", type: "TABLE" },
        { id: "loc2", name: "Table 2", secure_code: "t2", type: "TABLE" },
      ],
      menuItems: [{ id: "m1" }, { id: "m2" }, { id: "m3" }],
      staffRows: [{ id: "s1" }],
      qrScans: [
        { id: "q1", location_id: "loc1", table_name: "Table 1", scanned_at: "2026-12-31T08:00:00+05:30" },
        { id: "q2", location_id: "loc1", table_name: "Table 1", scanned_at: "2026-12-31T09:15:00+05:30" },
        { id: "q3", location_id: "loc2", table_name: "Table 2", scanned_at: "2026-12-28T13:00:00+05:30" },
        { id: "q4", location_id: "loc2", table_name: "Table 2", scanned_at: "2026-12-20T13:00:00+05:30" },
      ],
      orders: [
        {
          id: "o1",
          total: 500,
          status: "COMPLETED",
          source: "QR",
          table_no: "Table 1",
          payment_method: "UPI",
          created_at: "2026-12-31T09:30:00+05:30",
        },
        {
          id: "o2",
          total: 300,
          status: "CANCELLED",
          source: "QR",
          table_no: "Table 2",
          payment_method: "CASH",
          created_at: "2026-12-31T09:40:00+05:30",
        },
        {
          id: "o3",
          total: 1200,
          status: "COMPLETED",
          source: "POS",
          table_no: "Table 2",
          payment_method: "CASH",
          created_at: "2026-12-10T20:00:00+05:30",
        },
      ],
    });

    expect(summary.ordersToday).toBe(1);
    expect(summary.ordersTotal).toBe(2);
    expect(summary.revenueToday).toBe(500);
    expect(summary.revenueMonth).toBe(1700);
    expect(summary.revenueTotal).toBe(1700);
    expect(summary.scansToday).toBe(2);
    expect(summary.scans7d).toBe(3);
    expect(summary.scansTotal).toBe(4);
    expect(summary.conversionPct).toBe(25);
    expect(summary.dishesCount).toBe(3);
    expect(summary.tablesCount).toBe(2);
    expect(summary.staffCount).toBe(1);
  });

  it("builds 14-day trend, hourly rush buckets, top dishes, and per-table performance", () => {
    const locations = [{ id: "loc1", name: "Table 1", secure_code: "t1", type: "TABLE" }];
    const qrScans = [
      { id: "q1", location_id: "loc1", table_name: "Table 1", scanned_at: "2026-12-31T09:05:00+05:30" },
    ];
    const orders = [
      {
        id: "o1",
        total: 420,
        status: "COMPLETED",
        table_no: "Table 1",
        payment_method: "UPI",
        created_at: "2026-12-31T09:10:00+05:30",
        items_json: [
          { name: "Masala Dosa", qty: 2, price: 120 },
          { name: "Filter Coffee", qty: 3, price: 60 },
        ],
      },
    ];

    const series = buildDailyTrendSeries({ orders, scans: qrScans, days: 7, nowMs: fixedNow });
    expect(series).toHaveLength(7);
    expect(series[6].revenue).toBe(420);
    expect(series[6].orders).toBe(1);
    expect(series[6].scans).toBe(1);

    const xray = buildRestaurantXrayAnalytics({ orders, locations, qrScans, days: 7, nowMs: fixedNow });
    expect(xray.hourlyBuckets[9].orders).toBe(1);
    expect(xray.hourlyBuckets[9].scans).toBe(1);
    expect(xray.paymentSplit[0]).toEqual({ method: "UPI", count: 1, amount: 420 });
    expect(xray.topDishes[0].name).toBe("Masala Dosa");
    expect(xray.tablePerformance[0].scans).toBe(1);
    expect(xray.tablePerformance[0].revenue).toBe(420);
  });

  it("extracts Base ₹699 vs Full feature flags and explicit overrides cleanly", () => {
    const baseFlags = extractFeatureFlags({ subscription_plan: "Base Billing (₹699)" });
    expect(baseFlags.reports).toBe(true);
    expect(baseFlags.qrOrdering).toBe(false);
    expect(baseFlags.kds).toBe(false);

    const customFlags = extractFeatureFlags({
      subscription_plan: "Base Billing (₹699)",
      bg_image: JSON.stringify({ featureFlags: { qrOrdering: true } }),
    });
    expect(customFlags.qrOrdering).toBe(true);
    expect(customFlags.kds).toBe(false);
  });

  it("validates explorer allowlist, CSV escaping, and custom billing plan overrides", () => {
    expect(ALLOWED_EXPLORER_TABLES.qr_scans.table).toBe("qr_scans");
    expect(ALLOWED_EXPLORER_TABLES.invoices.deletable).toBe(false);

    const csv = rowsToCsv([{ name: 'Paneer "Special", Gravy', total: 250 }]);
    expect(csv).toContain('"Paneer ""Special"", Gravy"');

    expect(BILLING_PLANS.base_monthly.amount).toBe(699);
    expect(BILLING_PLANS.full_monthly.amount).toBe(999);
    const custom = resolveBillingPlan("base_monthly", 1499, "Multi-Branch Custom", 45);
    expect(custom.amount).toBe(1499);
    expect(custom.durationDays).toBe(45);
    expect(custom.label).toBe("Multi-Branch Custom");
  });
});
