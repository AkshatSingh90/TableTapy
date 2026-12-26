import { describe, expect, it } from "vitest";
import {
  allocateUniquePaiseAmount,
  buildFamAppUpiLinks,
  isAllowedFamSender,
  parseFamAppCreditEmail,
} from "@/lib/famappParser";
import { isEmailValidForOrder } from "@/lib/famappGateway";
import { buildPlainUpiQrValue, extractLiveBillingPopup } from "@/lib/liveBillingPopup";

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
      upiId: "8073459074@fam",
      merchantName: "Tabletapy",
      amount: alloc.amount,
      orderId: "FAM_1234ABCD",
    });
    expect(links.upiLink).toContain("upi://pay?");
    expect(links.upiLink).toContain("pa=8073459074%40fam");
    expect(links.upiLink).toContain("am=1.02");
    expect(links.upiLink).toContain("tn=FAM_1234ABCD");
    expect(links.gpayLink).toContain("tez://upi/pay?");
  });

  it("extracts live billing popup only for matching target surface and valid recovery window", () => {
    const future = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    const past = new Date(Date.now() - 60 * 1000).toISOString();

    const makeRow = (target: "ADMIN" | "POS" | "BOTH", recoveryUntil = future) => ({
      bg_image: JSON.stringify({
        liveBillingPopup: {
          token: "tok123",
          orderId: "FAM_ABCD1234",
          planId: "test_1",
          planLabel: "Test ₹1",
          durationDays: 30,
          baseAmount: 1,
          amount: 1.01,
          upiId: "8073459074@fam",
          upiLink: "upi://pay?pa=8073459074%40fam&am=1.01",
          plainQrValue: buildPlainUpiQrValue("8073459074@fam"),
          target,
          pushedAt: new Date().toISOString(),
          expiresAt: future,
          recoveryUntil,
        },
      }),
    });

    expect(extractLiveBillingPopup(makeRow("ADMIN"), "ADMIN")?.orderId).toBe("FAM_ABCD1234");
    expect(extractLiveBillingPopup(makeRow("ADMIN"), "POS")).toBeNull();
    expect(extractLiveBillingPopup(makeRow("POS"), "POS")?.orderId).toBe("FAM_ABCD1234");
    expect(extractLiveBillingPopup(makeRow("POS"), "ADMIN")).toBeNull();
    expect(extractLiveBillingPopup(makeRow("BOTH"), "ADMIN")).not.toBeNull();
    expect(extractLiveBillingPopup(makeRow("BOTH"), "POS")).not.toBeNull();
    expect(extractLiveBillingPopup(makeRow("BOTH", past), "ADMIN")).toBeNull();

    const plainQr = buildPlainUpiQrValue("8073459074@fam");
    expect(plainQr).toContain("pa=8073459074%40fam");
    expect(plainQr).not.toContain("am=");
  });

  it("extracts sender name from real FamX emails, rejects Keeper Vault auto-save, and blocks old pre-order emails", () => {
    const famXCredit = parseFamAppCreditEmail({
      subject: "You received ₹1.0 in your FamX account",
      body: "Hey Akshat Singh, You have successfully received ₹1.0 from Santino Rocio at 11:08 AM IST, 26 December 2026 with transaction id FMPIB7276635683. Your updated balance is ₹5.8. UTR: 228701116132.",
    });
    expect(famXCredit?.amountPaise).toBe(100);
    expect(famXCredit?.sender).toBe("Santino Rocio");
    expect(famXCredit?.utr).toBe("228701116132");

    const keeperAutoSave = parseFamAppCreditEmail({
      subject: "Keeper just saved ₹0.2 for you!",
      body: "Hey Akshat Singh, As per your auto-save instructions, a transaction of amount ₹0.2 is added to your Keeper Vault at 11:16 AM IST with transaction id FMPIB7276679832.",
    });
    expect(keeperAutoSave).toBeNull();

    // Order created at 12:25 PM cannot match an email received at 11:16 AM!
    expect(
      isEmailValidForOrder("2026-12-26T05:46:32.000Z", {
        created_at: "2026-12-26T06:55:43.000Z",
      })
    ).toBe(false);

    // Order created at 12:25:43 PM matches email received at 12:26:10 PM!
    expect(
      isEmailValidForOrder("2026-12-26T06:56:10.000Z", {
        created_at: "2026-12-26T06:55:43.000Z",
      })
    ).toBe(true);
  });
});
