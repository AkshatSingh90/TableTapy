import { describe, expect, it } from "vitest";
import {
  allocateGrandTotalAcrossOrders,
  buildUpiLinks,
  classifyOrderTenderBreakdown,
  computeSingleRoundTotal,
  computeTablePayableSummary,
  extractCoinsRedeemedFromNotes,
  extractDiscountFromNotes,
  extractGuestUtrFromNotes,
  resolveMerchantUpiId,
  upsertDiscountTag,
  upsertGuestUtrTag,
} from "@/utils/paymentHelpers";
import { DEFAULT_PROMOTIONS_CONFIG, hasFreeRewardInOrders, isFreeRewardCartEntry } from "@/utils/promotionsEngine";
import { extractUserNote } from "@/utils/orderSession";
import { DEFAULT_TAX_SETTINGS } from "@/utils/tax";

describe("Payment Helpers, UPI Links & Tender Classification", () => {
  it("resolves merchant UPI ID without falling back to fake payments@tabletapy", () => {
    expect(
      resolveMerchantUpiId({
        taxUpiId: "",
        configUpiId: "payments@tabletapy",
        rowUpiId: null,
        rowVpa: "payments@tabletapy",
      })
    ).toBe("");

    expect(
      resolveMerchantUpiId({
        taxUpiId: "  mycafe@okaxis ",
        configUpiId: "old@ybl",
        rowUpiId: "older@paytm",
      })
    ).toBe("mycafe@okaxis");

    expect(
      resolveMerchantUpiId({
        taxUpiId: "",
        configUpiId: "bistro@ybl",
        rowVpa: "fallback@okicici",
      })
    ).toBe("bistro@ybl");
  });

  it("builds standard UPI URI and GPay/PhonePe/Paytm Android package intent URIs", () => {
    const links = buildUpiLinks({
      vpa: "cafe@okhdfcbank",
      merchantName: "Kuch Bhi Cafe",
      amount: 840,
      tableNo: "Table 4",
      txRef: "ORD12345",
      fallbackUrl: "https://tabletapy.online/r/t4",
    });

    expect(links.standardUri).toContain("upi://pay?pa=cafe%40okhdfcbank");
    expect(links.standardUri).toContain("am=840");
    expect(links.standardUri).toContain("tr=ORD12345");
    expect(links.gpayIntentUri).toContain("package=com.google.android.apps.nbu.paisa.user");
    expect(links.phonepeIntentUri).toContain("package=com.phonepe.app");
    expect(links.paytmIntentUri).toContain("package=net.one97.paytm");
    expect(links.gpayIntentUri).toContain("S.browser_fallback_url=");
  });

  it("upserts discount & UTR tags idempotently without double-counting", () => {
    let note = "[SESSION:s1] Less spicy";
    note = upsertDiscountTag(note, 50, 50);
    expect(note).toContain("[Discount: ₹50]");
    expect(note).toContain("[CoinsRedeemed:50]");

    // Updating discount again must replace, not accumulate 50 + 80
    note = upsertDiscountTag(note, 80, 30);
    expect(extractDiscountFromNotes([{ note }])).toBe(80);
    expect(note).not.toContain("₹50");

    // Resetting discount strips both discount & coin tags
    note = upsertDiscountTag(note, 0, 0);
    expect(extractDiscountFromNotes([{ note }])).toBe(0);
    expect(note).not.toContain("CoinsRedeemed");

    // UTR tag round-trip & clear
    note = upsertGuestUtrTag(note, "utr-9942a!");
    expect(extractGuestUtrFromNotes([{ note }])).toBe("UTR9942A");
    note = upsertGuestUtrTag(note, "");
    expect(extractGuestUtrFromNotes([{ note }])).toBe("");
    expect(note).toBe("[SESSION:s1] Less spicy");
  });

  it("strips internal coin, UTR, bill-request & split-transferred tags from kitchen user note", () => {
    const cleaned = extractUserNote(
      "[SESSION:abc] [CoinsRedeemed:50] [GuestUTR:4829] [SPLIT_TRANSFERRED] [BILL REQUESTED - ₹800] No onions please"
    );
    expect(cleaned).toBe("No onions please");
  });

  it("computes tax-inclusive table payable summary across multi-round orders with guest discount", () => {
    const summary = computeTablePayableSummary(
      [
        {
          status: "PREPARING",
          total: 400,
          note: "[Discount: ₹100] [CoinsRedeemed:100]",
          items_json: [
            { item: { name: "Paneer Tikka", basePrice: 200 }, price: 200, quantity: 2 },
            { item: { name: "Voided Cola", basePrice: 50 }, price: 50, quantity: 1, isVoided: true },
          ],
        },
        {
          status: "SERVED",
          total: 200,
          note: "",
          items_json: [{ item: { name: "Naan", basePrice: 100 }, price: 100, quantity: 2 }],
        },
        {
          status: "CANCELLED",
          total: 999,
          items_json: [{ item: { name: "Wrong Order", basePrice: 999 }, price: 999, quantity: 1 }],
        },
      ],
      {
        ...DEFAULT_TAX_SETTINGS,
        gstType: "REGULAR",
        pricingType: "EXCLUSIVE",
        cgstRate: 2.5,
        sgstRate: 2.5,
        serviceChargeEnabled: false,
      }
    );

    // Food subtotal = 400 + 200 = 600 (voided & cancelled excluded), discount = 100 -> taxable 500 + 5% GST = 525
    expect(summary.subtotal).toBe(600);
    expect(summary.discountAmount).toBe(100);
    expect(summary.grandTotal).toBe(525);
  });

  it("produces identical table payable summary across multi-round promos, boosters, voided items, and mixed GST", () => {
    const promoCfg = {
      ...DEFAULT_PROMOTIONS_CONFIG,
      cartBoosterEnabled: true,
      cartBoosterType: "FLAT_OFF" as const,
      cartBoosterMinSpend: 1000,
      cartBoosterDiscount: 100,
      couponsEnabled: true,
      coupons: [
        {
          id: "c1",
          code: "SAVE100",
          discountType: "FLAT" as const,
          discountValue: 100,
          minSpend: 500,
          maxDiscount: 0,
          maxUses: 0,
          active: true,
        },
      ],
    };

    const menuItems = [
      { id: "m1", name: "Pasta", description: "" },
      { id: "m2", name: "Sparkling Water", description: "[META_B64:" + Buffer.from(JSON.stringify({ gstRate: 18, hsnCode: "220210" })).toString("base64") + "]" },
    ];

    const multiRoundOrders = [
      {
        id: "r1",
        status: "SERVED",
        total: 800,
        note: "[PROMO:SAVE100:-₹100] [BOOSTER:FLAT:-₹100]",
        items_json: [
          { item: { id: "m1", name: "Pasta", basePrice: 800 }, price: 800, quantity: 1 },
          { item: { id: "m9", name: "Voided Soup", basePrice: 200 }, price: 200, quantity: 1, isVoided: true },
        ],
      },
      {
        id: "r2",
        status: "PREPARING",
        total: 236,
        // Duplicated promo & booster tag from a second round must NOT double-discount
        note: "[PROMO:SAVE100:-₹100] [BOOSTER:FLAT:-₹100] [FREE_REWARD:Brownie]",
        items_json: [
          { item: { id: "m2", name: "Sparkling Water", basePrice: 200 }, price: 200, quantity: 1 },
          { item: { id: "free_reward_brownie", name: "Brownie (Free Reward)", basePrice: 250, isFreeReward: true }, price: 250, quantity: 1, isFreeReward: true },
        ],
      },
    ];

    const summary = computeTablePayableSummary(multiRoundOrders, DEFAULT_TAX_SETTINGS, undefined, {
      promotionsConfig: promoCfg,
      menuItems,
      isDineIn: true,
    });

    // Free reward forced to 0, voided item excluded -> subtotal = 800 + 200 = 1000
    // Deduplicated SAVE100 (100) + 1x Flat Booster (100) = 200 discount -> net = 800
    expect(summary.subtotal).toBe(1000);
    expect(summary.promoDiscount).toBe(100);
    expect(summary.boosterDiscount).toBe(100);
    expect(summary.discountAmount).toBe(200);
    expect(hasFreeRewardInOrders(multiRoundOrders)).toBe(true);
    expect(isFreeRewardCartEntry(multiRoundOrders[1].items_json[1])).toBe(true);

    // Proportional allocation keeps multi-round order totals summing exactly to settled grandTotal
    const allocated = allocateGrandTotalAcrossOrders(multiRoundOrders, summary.grandTotal);
    expect(allocated.reduce((s, a) => s + a.nextTotal, 0)).toBe(summary.grandTotal);
    expect(allocated.every((a) => a.nextTotal >= 0)).toBe(true);

    // Single round helper excludes voided items and forces free reward items to ₹0
    const singleRound = computeSingleRoundTotal(multiRoundOrders[1].items_json, DEFAULT_TAX_SETTINGS, { menuItems });
    expect(singleRound).toBe(236);
    expect(extractCoinsRedeemedFromNotes([{ note: "[CoinsRedeemed:40]" }, { status: "CANCELLED", note: "[CoinsRedeemed:99]" }])).toBe(40);
  });

  it("classifies NC, COUNTER, PAY_LATER+UPI, and SPLIT tenders without misattribution", () => {
    expect(
      classifyOrderTenderBreakdown(
        [{ payment_method: "NC", note: "[COMPLIMENTARY_NC]", total: 0 }],
        0
      )
    ).toEqual({ paymentMethod: "NC", upiAmount: 0, cashAmount: 0, cardAmount: 0 });

    expect(
      classifyOrderTenderBreakdown([{ payment_method: "COUNTER", note: "", total: 500 }], 500)
    ).toEqual({ paymentMethod: "CASH", upiAmount: 0, cashAmount: 500, cardAmount: 0 });

    // QR PAY_LATER round combined with UPI verification round must not turn into false SPLIT
    expect(
      classifyOrderTenderBreakdown(
        [
          { payment_method: "PAY_LATER", payment_status: "PAID", note: "", total: 300 },
          { payment_method: "UPI", payment_status: "PAID", note: "[VerifiedUPI]", total: 200 },
        ],
        525
      )
    ).toEqual({ paymentMethod: "UPI", upiAmount: 525, cashAmount: 0, cardAmount: 0 });

    expect(
      classifyOrderTenderBreakdown(
        [{ payment_method: "SPLIT", note: "[Split: Cash ₹300 + UPI ₹540]", total: 840 }],
        840
      )
    ).toEqual({ paymentMethod: "SPLIT", upiAmount: 540, cashAmount: 300, cardAmount: 0 });

    expect(
      classifyOrderTenderBreakdown(
        [
          { payment_method: "CARD", total: 400 },
          { payment_method: "UPI", total: 600 },
        ],
        1050
      )
    ).toEqual({ paymentMethod: "SPLIT", upiAmount: 630, cashAmount: 0, cardAmount: 420 });
  });
});
