import { describe, it, expect } from "vitest";
import { buildOwnerEodDigestText, buildTallyPrimeXml, buildZohoBooksCsv } from "../accountingExport";

describe("Accounting & CA Exports", () => {
  it("generates valid TallyPrime Sales and Credit Note XML vouchers", () => {
    const xml = buildTallyPrimeXml({
      companyName: "Bistro <Test> & Co",
      records: [
        {
          invoiceNumber: "TT/26-27/0001",
          dateIso: "2026-12-23T12:00:00Z",
          customerName: "Rohan",
          paymentMethod: "UPI",
          subtotal: 200,
          discountAmount: 0,
          taxableAmount: 200,
          cgstAmount: 5,
          sgstAmount: 5,
          roundOff: 0,
          grandTotal: 210,
        },
        {
          invoiceNumber: "CN/26-27/0001",
          dateIso: "2026-12-23T14:00:00Z",
          customerName: "Rohan",
          paymentMethod: "UPI",
          subtotal: 100,
          discountAmount: 0,
          taxableAmount: 100,
          cgstAmount: 2.5,
          sgstAmount: 2.5,
          roundOff: 0,
          grandTotal: 105,
          isCreditNote: true,
          reason: "Order cancelled after billing",
        },
      ],
    });
    expect(xml).toContain("<SVCURRENTCOMPANY>Bistro &lt;Test&gt; &amp; Co</SVCURRENTCOMPANY>");
    expect(xml).toContain('VCHTYPE="Sales"');
    expect(xml).toContain('VCHTYPE="Credit Note"');
    expect(xml).toContain("TT/26-27/0001");
    expect(xml).toContain("CN/26-27/0001");
  });

  it("formats Zoho Books CSV and EOD WhatsApp digest cleanly", () => {
    const csv = buildZohoBooksCsv([
      {
        invoiceNumber: "TT/26-27/0002",
        dateIso: "2026-12-23T12:00:00Z",
        customerName: "Walk-in",
        paymentMethod: "CASH",
        subtotal: 100,
        discountAmount: 0,
        taxableAmount: 100,
        cgstAmount: 2.5,
        sgstAmount: 2.5,
        roundOff: 0,
        grandTotal: 105,
      },
    ]);
    expect(csv).toContain("TT/26-27/0002,Tax Invoice,Walk-in");
    const msg = buildOwnerEodDigestText({
      restaurantName: "Cafe Mocha",
      dateLabel: "23 Dec 2026",
      grossSales: 25000,
      creditNotesTotal: 500,
      netSales: 24500,
      ordersCount: 42,
      upiTotal: 15000,
      cashTotal: 6500,
      cardTotal: 3000,
      totalGst: 1200,
      voidCount: 1,
    });
    expect(msg).toContain("Net Sales: *₹24,500*");
    expect(msg).toContain("Credit Notes / Refunds: -₹500");
  });
});
