import { describe, expect, it } from "vitest";
import {
  buildGstr1PortalJson,
  buildMonthlyGstr1Summary,
  resolveHsnDescriptor,
  resolvePlaceOfSupplyLabel,
} from "@/utils/gstr1Engine";
import { calculateMixedBillTaxes, DEFAULT_TAX_SETTINGS } from "@/utils/tax";

describe("GSTR-1 B2B / B2C / HSN-SAC Engine", () => {
  it("resolves Indian state POS labels and HSN/SAC descriptors accurately", () => {
    expect(resolvePlaceOfSupplyLabel("29ABCDE1234F1Z5")).toBe("29-Karnataka");
    expect(resolveHsnDescriptor("996331")).toEqual({
      description: "Restaurant, cafe & eating house services",
      uqc: "NA",
    });
    expect(resolveHsnDescriptor("22011010")).toEqual({
      description: "Packaged mineral & drinking water",
      uqc: "NOS",
    });
  });

  it("splits Table 4A B2B, Table 7 B2CS, and separate Table 12 B2B/B2C HSN tabs across mixed slabs", () => {
    const b2bCalc = calculateMixedBillTaxes({
      items: [
        { name: "Butter Chicken", quantity: 2, unitPrice: 300, gstRate: 5, hsnCode: "996331" },
        { name: "Sparkling Water", quantity: 2, unitPrice: 100, gstRate: 18, hsnCode: "22011010" },
      ],
      isDineIn: true,
      settings: DEFAULT_TAX_SETTINGS,
    });

    const b2cCalc = calculateMixedBillTaxes({
      items: [
        { name: "Masala Dosa", quantity: 4, unitPrice: 100, gstRate: 5, hsnCode: "996331" },
      ],
      isDineIn: false,
      settings: DEFAULT_TAX_SETTINGS,
    });

    const summary = buildMonthlyGstr1Summary({
      monthLabel: "December 2026",
      gstMonth: "2026-12",
      supplierGstin: "29ABCDE1234F1Z5",
      invoices: [
        {
          invoiceNumber: "TT/26-27/0001",
          settledAt: "2026-12-10T13:30:00.000Z",
          customerName: "Acme Corp",
          b2bGstin: "29AAACB1234C1Z9",
          b2bCompany: "Acme Technologies Pvt Ltd",
          taxableValue: b2bCalc.taxableAmount,
          cgstRate: b2bCalc.effectiveCgstRate,
          sgstRate: b2bCalc.effectiveSgstRate,
          taxRate: 5,
          cgst: b2bCalc.cgstAmount,
          sgst: b2bCalc.sgstAmount,
          grandTotal: b2bCalc.grandTotal,
          items: [
            { name: "Butter Chicken", hsnCode: "996331", gstRate: 5, count: 2, unitPrice: 300, totalPrice: 600 },
            { name: "Sparkling Water", hsnCode: "22011010", gstRate: 18, count: 2, unitPrice: 100, totalPrice: 200 },
          ],
          slabs: b2bCalc.slabs,
        },
        {
          invoiceNumber: "TT/26-27/0002",
          settledAt: "2026-12-12T10:00:00.000Z",
          customerName: "Walk-in Guest",
          taxableValue: b2cCalc.taxableAmount,
          cgstRate: b2cCalc.effectiveCgstRate,
          sgstRate: b2cCalc.effectiveSgstRate,
          taxRate: 5,
          cgst: b2cCalc.cgstAmount,
          sgst: b2cCalc.sgstAmount,
          grandTotal: b2cCalc.grandTotal,
          items: [
            { name: "Masala Dosa", hsnCode: "996331", gstRate: 5, count: 4, unitPrice: 100, totalPrice: 400 },
          ],
          slabs: b2cCalc.slabs,
        },
      ],
      creditNotes: [],
      cancelledCount: 1,
    });

    // Mixed-rate B2B invoice emits 2 Table 4A rate lines (5% & 18%) sharing invoice value
    expect(summary.b2bInvoices).toHaveLength(1);
    expect(summary.b2bRateRows).toHaveLength(2);
    expect(summary.b2bRateRows.map((r) => r.rate)).toEqual([5, 18]);

    // Separate B2B HSN rows (996331 + 22011010) and B2C HSN row (996331)
    expect(summary.hsnB2bRows).toHaveLength(2);
    expect(summary.hsnB2bRows.find((r) => r.hsnCode === "22011010")?.totalQty).toBe(2);
    expect(summary.hsnB2bRows.find((r) => r.hsnCode === "22011010")?.uqc).toBe("NOS");
    expect(summary.hsnB2cRows).toHaveLength(1);
    expect(summary.hsnB2cRows[0].hsnCode).toBe("996331");
    expect(summary.hsnB2cRows[0].totalQty).toBe(4);
    expect(summary.hsnB2cRows[0].taxableValue).toBe(400);

    // Table 7 B2CS & Table 13 Serial Range
    expect(summary.b2csRows).toHaveLength(1);
    expect(summary.b2csRows[0].taxable).toBe(400);
    expect(summary.docsIssuedRows[0]).toMatchObject({
      fromSerial: "TT/26-27/0001",
      toSerial: "TT/26-27/0002",
      totalNumber: 3,
      cancelled: 1,
      netIssued: 2,
    });

    const portalJson = buildGstr1PortalJson(summary);
    expect(portalJson.fp).toBe("122026");
    expect(portalJson.b2b).toHaveLength(1);
    expect(portalJson.hsn.hsn_b2b).toHaveLength(2);
    expect(portalJson.hsn.hsn_b2c).toHaveLength(1);
  });

  it("routes B2B vs B2C Credit Notes accurately into Table 9B CDNR vs net B2CS & HSN deductions", () => {
    const summary = buildMonthlyGstr1Summary({
      monthLabel: "December 2026",
      gstMonth: "2026-12",
      supplierGstin: "29ABCDE1234F1Z5",
      invoices: [
        {
          invoiceNumber: "TT/26-27/0010",
          settledAt: "2026-12-05T12:00:00.000Z",
          customerName: "TechPark India",
          b2bGstin: "29AABCT1234D1Z1",
          taxableValue: 1000,
          cgstRate: 2.5,
          sgstRate: 2.5,
          taxRate: 5,
          cgst: 25,
          sgst: 25,
          grandTotal: 1050,
          items: [{ name: "Lunch Combo", hsnCode: "996331", gstRate: 5, count: 4, unitPrice: 250, totalPrice: 1000 }],
        },
        {
          invoiceNumber: "TT/26-27/0011",
          settledAt: "2026-12-06T12:00:00.000Z",
          customerName: "Walk-in",
          taxableValue: 500,
          cgstRate: 2.5,
          sgstRate: 2.5,
          taxRate: 5,
          cgst: 12.5,
          sgst: 12.5,
          grandTotal: 525,
          items: [{ name: "Coffee", hsnCode: "996331", gstRate: 5, count: 2, unitPrice: 250, totalPrice: 500 }],
        },
      ],
      creditNotes: [
        {
          creditNoteNumber: "CN/26-27/0001",
          originalInvoiceNumber: "TT/26-27/0010",
          createdAt: "2026-12-05T13:00:00.000Z",
          reason: "Overcharged platter",
          refundTaxable: 200,
          refundCgst: 5,
          refundSgst: 5,
          refundTotal: 210,
        },
        {
          creditNoteNumber: "CN/26-27/0002",
          originalInvoiceNumber: "TT/26-27/0011",
          createdAt: "2026-12-06T13:00:00.000Z",
          reason: "Spilled coffee",
          refundTaxable: 100,
          refundCgst: 2.5,
          refundSgst: 2.5,
          refundTotal: 105,
        },
      ],
      cancelledCount: 0,
    });

    // Registered credit note goes to CDNR Table 9B & adjusts B2B HSN down to 800
    expect(summary.cdnrRows).toHaveLength(1);
    expect(summary.cdnrRows[0].gstin).toBe("29AABCT1234D1Z1");
    expect(summary.hsnB2bRows[0].taxableValue).toBe(800);

    // Unregistered credit note nets down Table 7 B2CS & B2C HSN to 400
    expect(summary.b2csRows[0].grossTaxable).toBe(500);
    expect(summary.b2csRows[0].creditNoteTaxable).toBe(100);
    expect(summary.b2csRows[0].taxable).toBe(400);
    expect(summary.hsnB2cRows[0].taxableValue).toBe(400);
  });
});
