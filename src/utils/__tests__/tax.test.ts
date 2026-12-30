import { describe, it, expect } from "vitest";
import {
  DEFAULT_TAX_SETTINGS,
  calculateBillTaxes,
  calculateMixedBillTaxes,
  getFinancialYearLabel,
  parseConfigFromRestaurant,
} from "../tax";

describe("Tax & Mixed GST Slab Engine", () => {
  it("computes standard 5% exclusive restaurant GST with round-off", () => {
    const res = calculateBillTaxes({
      subtotal: 233,
      discountAmount: 0,
      isDineIn: true,
      settings: { ...DEFAULT_TAX_SETTINGS, serviceChargeEnabled: false },
    });
    expect(res.cgstAmount).toBe(5.83);
    expect(res.sgstAmount).toBe(5.83);
    expect(res.grandTotal).toBe(245);
    expect(res.roundOff).toBe(0.34);
  });

  it("computes mixed slabs (5% food + 18% aerated drink) accurately on the same bill", () => {
    const res = calculateMixedBillTaxes({
      items: [
        { name: "Paneer Tikka", quantity: 1, unitPrice: 200, gstRate: 5, hsnCode: "996331" },
        { name: "Canned Diet Coke", quantity: 1, unitPrice: 100, gstRate: 18, hsnCode: "220210" },
      ],
      isDineIn: true,
      settings: { ...DEFAULT_TAX_SETTINGS, serviceChargeEnabled: false },
    });
    expect(res.slabs).toHaveLength(2);
    expect(res.slabs[0].gstRate).toBe(5);
    expect(res.slabs[0].totalTax).toBe(10);
    expect(res.slabs[1].gstRate).toBe(18);
    expect(res.slabs[1].totalTax).toBe(18);
    expect(res.totalGst).toBe(28);
    expect(res.grandTotal).toBe(328);
  });

  it("handles Indian FY label transition across March 31 and April 1 IST", () => {
    expect(getFinancialYearLabel("2026-03-31T18:20:00Z")).toBe("25-26");
    expect(getFinancialYearLabel("2026-03-31T18:40:00Z")).toBe("26-27");
  });

  it("parses defaultPosMode safely from restaurant config JSON", () => {
    expect(parseConfigFromRestaurant({ bg_image: JSON.stringify({ defaultPosMode: "TAKEAWAY" }) }).defaultPosMode).toBe("TAKEAWAY");
    expect(parseConfigFromRestaurant({ bg_image: JSON.stringify({ defaultPosMode: "INVALID" }) }).defaultPosMode).toBe("DINE_IN");
  });
});
