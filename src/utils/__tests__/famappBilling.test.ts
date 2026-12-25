import { describe, expect, it } from "vitest";
import {
  allocateUniquePaiseAmount,
  buildFamAppUpiLinks,
  isAllowedFamSender,
  parseFamAppCreditEmail,
} from "@/lib/famappParser";

describe("FamApp SaaS Billing Parser & Matching Helpers", () => {
  it("verifies official FamPay sender and rejects spoofed display names", () => {
    expect(isAllowedFamSender("FamApp <no-reply@famapp.in>")).toBe(true);
    expect(isAllowedFamSender("no-reply@famapp.in")).toBe(true);
    expect(isAllowedFamSender("no-reply@famapp.in <scammer@evil-domain.com>")).toBe(false);
    expect(isAllowedFamSender("alerts@random-spam.com")).toBe(false);
  });

  it("parses real incoming FamApp credit email without confusing Updated Balance", () => {
    const parsed = parseFamAppCreditEmail({
      subject: "Money received on FamApp",
      body: `Hey Akshat Singh, You have successfully received ₹200.0 from SNEHA SINGH Transaction ID : FMPIB7124080490 Date : 02:08 PM IST, 04 December 2026 Updated Balance : ₹205.0 UTR : 670430179247`,
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.amount).toBe(200);
    expect(parsed?.amountPaise).toBe(20000);
    expect(parsed?.sender).toBe("SNEHA SINGH");
    expect(parsed?.famTxId).toBe("FMPIB7124080490");
    expect(parsed?.utr).toBe("670430179247");
  });

  it("parses ₹1 test payment with unique paise and rejects outgoing debit emails", () => {
    const oneRupee = parseFamAppCreditEmail({
      subject: "Received ₹1.03",
      body: "Hey Akshat Singh, You have successfully received ₹1.03 from TEST CAFE Updated Balance : ₹206.03 UTR : 998877665544",
    });
    expect(oneRupee?.amount).toBe(1.03);
    expect(oneRupee?.amountPaise).toBe(103);

    const debit = parseFamAppCreditEmail({
      subject: "Your payment of ₹100.00 is successful",
      body: "Hey Akshat Singh, You have successfully paid ₹100.00 to Prince Star Transaction ID : FMPU01a26aaa",
    });
    expect(debit).toBeNull();
  });

  it("allocates collision-free uniquePaise across occupied amounts and builds UPI links", () => {
    const occupied = new Set<number>([100, 101]);
    const alloc = allocateUniquePaiseAmount(1, occupied);
    expect(alloc.amountPaise).toBe(102);
    expect(alloc.amount).toBe(1.02);

    const links = buildFamAppUpiLinks({
      upiId: "9380985390@fam",
      merchantName: "Tabletapy",
      amount: alloc.amount,
      orderId: "FAM_1234ABCD",
    });
    expect(links.upiLink).toContain("upi://pay?");
    expect(links.upiLink).toContain("pa=9380985390%40fam");
    expect(links.upiLink).toContain("am=1.02");
    expect(links.upiLink).toContain("tn=FAM_1234ABCD");
    expect(links.gpayLink).toContain("tez://upi/pay?");
  });
});
