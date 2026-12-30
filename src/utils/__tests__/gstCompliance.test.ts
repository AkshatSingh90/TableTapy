import { describe, expect, it } from "vitest";
import {
  buildQuarterlyCmp08Summary,
  buildSoloRegularGstGuide,
  computeGstinCheckDigit,
  extractB2BFromOrder,
  resolveCompositionQuarterRange,
  stripB2BNoteTag,
  upsertB2BInNote,
  validateGstin,
} from "@/utils/gstCompliance";
import { extractUserNote } from "@/utils/orderSession";
import { buildMonthlyGstr1Summary } from "@/utils/gstr1Engine";
import { buildEscposByteArray, buildPlainTextSlip, resolveReceiptTitle } from "@/lib/escposBuilder";

describe("Solo GST Compliance, B2B Capture & Thermal Bill Guard", () => {
  it("validates GSTIN format, state bounds, and official Mod-36 check digit", () => {
    const prefix14 = "29AAACB1234C1Z";
    const check = computeGstinCheckDigit(prefix14);
    expect(check).not.toBeNull();
    const validGstin = `${prefix14}${check}`;

    const ok = validateGstin(` ${validGstin.toLowerCase()} `);
    expect(ok.isEmpty).toBe(false);
    expect(ok.isFormatValid).toBe(true);
    expect(ok.isChecksumValid).toBe(true);
    expect(ok.errorMessage).toBe("");

    // Tamper 15th char -> format still valid, checksum warns immediately
    const wrongDigit = check === "5" ? "6" : "5";
    const badCheck = validateGstin(`${prefix14}${wrongDigit}`);
    expect(badCheck.isFormatValid).toBe(true);
    expect(badCheck.isChecksumValid).toBe(false);
    expect(badCheck.checksumWarning).toContain("check digit");

    // Wrong length or invalid state
    expect(validateGstin("29ABC").isFormatValid).toBe(false);
    expect(validateGstin("00AAACB1234C1Z5").isFormatValid).toBe(false);
    expect(validateGstin("").isEmpty).toBe(true);
  });

  it("upserts, extracts, updates, and strips B2B GSTIN note metadata without polluting cooking notes", () => {
    const gstin1 = "29AAACB1234C1Z5";
    const gstin2 = "27AABCU9603R1ZM";

    const initialNote = upsertB2BInNote("[SESSION:sess_1] [PIN:1234] Less spicy", gstin1, "Acme Tech Pvt Ltd");
    expect(initialNote).toContain("[B2B_GSTIN:29AAACB1234C1Z5|COMPANY:Acme Tech Pvt Ltd]");
    expect(extractB2BFromOrder({ note: initialNote })).toEqual({
      gstin: gstin1,
      company: "Acme Tech Pvt Ltd",
    });

    // Updating GSTIN replaces old tag cleanly rather than duplicating
    const updatedNote = upsertB2BInNote(initialNote, gstin2, "Blueberry Hospitality");
    expect(updatedNote.match(/B2B_GSTIN:/g)).toHaveLength(1);
    expect(extractB2BFromOrder({ note: updatedNote })).toEqual({
      gstin: gstin2,
      company: "Blueberry Hospitality",
    });

    // Clearing GSTIN leaves original kitchen instruction intact
    const clearedNote = upsertB2BInNote(updatedNote, "", "");
    expect(extractB2BFromOrder({ note: clearedNote })).toEqual({ gstin: "", company: "" });
    expect(stripB2BNoteTag(updatedNote)).toBe("[SESSION:sess_1] [PIN:1234] Less spicy");
    expect(extractUserNote(updatedNote)).toBe("Less spicy");
  });

  it("computes Composition quarterly CMP-08 turnover, 5% tax split, and NIL SMS code across FY boundaries", () => {
    // Feb 2027 belongs to Q4 Jan-Mar 2027 of FY 26-27 (Due 18 Apr 2027)
    const q4 = resolveCompositionQuarterRange("2027-02");
    expect(q4.quarterIndex).toBe(4);
    expect(q4.fyLabel).toBe("FY 26-27");
    expect(q4.quarterLabel).toBe("Q4 Jan–Mar 2027");
    expect(q4.dueDateLabel).toBe("18 Apr 2027");
    expect(q4.smsPeriodCode).toBe("032027");

    // Dec 2026 belongs to Q3 Oct-Dec 2026 (Due 18 Jan 2027)
    const cmp08 = buildQuarterlyCmp08Summary({
      gstMonth: "2026-12",
      supplierGstin: "29AAACB1234C1Z5",
      invoices: [
        { settledAt: "2026-10-15T10:00:00Z", grandTotal: 50000 },
        { settledAt: "2026-12-10T10:00:00Z", grandTotal: 60000 },
        { settledAt: "2026-09-29T10:00:00Z", grandTotal: 99999 }, // Q2, excluded
      ],
      creditNotes: [{ createdAt: "2026-12-20T10:00:00Z", refundTotal: 10000 }],
    });

    expect(cmp08.invoiceCount).toBe(2);
    expect(cmp08.netTurnover).toBe(100000);
    expect(cmp08.cgstPayable).toBe(2500);
    expect(cmp08.sgstPayable).toBe(2500);
    expect(cmp08.totalPayable).toBe(5000);
    expect(cmp08.nilSmsCommand).toBe("NIL C8 29AAACB1234C1Z5 122026");
  });

  it("builds solo Regular GSTR-1/3B guide and NIL return SMS reminders", () => {
    const emptySummary = buildMonthlyGstr1Summary({
      monthLabel: "December 2026",
      gstMonth: "2026-12",
      supplierGstin: "29AAACB1234C1Z5",
      invoices: [],
      creditNotes: [],
      cancelledCount: 0,
    });
    const guide = buildSoloRegularGstGuide({
      gstMonth: "2026-12",
      supplierGstin: "29AAACB1234C1Z5",
      summary: emptySummary,
    });
    expect(guide.isZeroSales).toBe(true);
    expect(guide.gstr1DueDate).toBe("11 Jan 2027");
    expect(guide.gstr3bDueDate).toBe("20 Jan 2027");
    expect(guide.nilGstr1Sms).toBe("NIL R1 29AAACB1234C1Z5 122026");
    expect(guide.nilGstr3bSms).toBe("NIL 3B 29AAACB1234C1Z5 122026");
  });

  it("prints BILL OF SUPPLY for Composition bills and Buyer GSTIN + rates for Regular B2B thermal prints", () => {
    const compChit = {
      restaurantName: "Filter Kaapi House",
      gstin: "29AAACB1234C1Z5",
      type: "BILL" as const,
      orderType: "TAKEAWAY" as const,
      tableName: "Token #12",
      isComposition: true,
      items: [{ name: "Filter Coffee", quantity: 2, price: 40, total: 80 }],
      subtotal: 80,
      grandTotal: 80,
    };

    expect(resolveReceiptTitle(compChit)).toBe("BILL OF SUPPLY");
    const compText = buildPlainTextSlip({ ...compChit, paperWidth: "58MM" });
    expect(compText).toContain("*** BILL OF SUPPLY ***");
    expect(compText).toContain("Composition Taxable Person");
    expect(compText).toContain("Not Eligible To Collect Tax");
    const compEscPosAscii = String.fromCharCode(...buildEscposByteArray(compChit));
    expect(compEscPosAscii).toContain("*** BILL OF SUPPLY ***");

    const b2bChit = {
      restaurantName: "Filter Kaapi House",
      gstin: "29AAACB1234C1Z5",
      sacCode: "996331",
      type: "BILL" as const,
      orderType: "DINE_IN" as const,
      tableName: "Table 3",
      orderNumber: "TT/26-27/0042",
      b2bGstin: "29AABCU9603R1ZM",
      b2bCompany: "Blueberry Hospitality",
      taxableValue: 400,
      cgstRate: 2.5,
      sgstRate: 2.5,
      cgst: 10,
      sgst: 10,
      totalGst: 20,
      grandTotal: 420,
      items: [{ name: "Cold Brew", quantity: 2, price: 200, total: 400 }],
    };

    expect(resolveReceiptTitle(b2bChit)).toBe("TAX INVOICE");
    const b2bText = buildPlainTextSlip(b2bChit);
    expect(b2bText).toContain("Buyer GSTIN: 29AABCU9603R1ZM");
    expect(b2bText).toContain("Company: Blueberry Hospitality");
    expect(b2bText).toContain("CGST (2.5%): Rs 10.00");
    expect(b2bText).toContain("SGST (2.5%): Rs 10.00");
  });
});
