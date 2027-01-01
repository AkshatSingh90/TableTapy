import { describe, expect, it } from "vitest";
import {
  computePaidItemsSubtotal,
  extractFlatBoosterTagFromOrders,
  extractSessionCouponCodes,
  hasFreeRewardInOrders,
  isFreeRewardCartEntry,
} from "@/utils/promotionsEngine";

describe("Promotions & Free-Reward Guardrails", () => {
  it("identifies free reward entries reliably by flag, id prefix, or label", () => {
    expect(isFreeRewardCartEntry({ item: { id: "free_reward_brownie", name: "Brownie" }, isFreeReward: true })).toBe(true);
    expect(isFreeRewardCartEntry({ item: { id: "free_reward_123", name: "Cold Coffee" } })).toBe(true);
    expect(isFreeRewardCartEntry({ item: { id: "m1", name: "Brownie (Free Reward)" } })).toBe(true);
    expect(isFreeRewardCartEntry({ item: { id: "m1", name: "Brownie" }, price: 180 })).toBe(false);
  });

  it("detects whether a complimentary reward was already claimed on active rounds while ignoring cancelled/voided", () => {
    expect(
      hasFreeRewardInOrders([
        {
          status: "CANCELLED",
          note: "[FREE_REWARD:Brownie]",
          items_json: [{ item: { id: "free_reward_brownie", isFreeReward: true }, price: 0, quantity: 1 }],
        },
      ])
    ).toBe(false);

    expect(
      hasFreeRewardInOrders([
        {
          status: "SERVED",
          note: "[SESSION:s1]",
          items_json: [{ item: { id: "free_reward_brownie", isFreeReward: true }, price: 0, quantity: 1, isVoided: true }],
        },
      ])
    ).toBe(false);

    expect(
      hasFreeRewardInOrders([
        {
          status: "SERVED",
          note: "[FREE_REWARD:Brownie]",
          items_json: [{ item: { id: "m1", name: "Pasta" }, price: 400, quantity: 1 }],
        },
      ])
    ).toBe(true);
  });

  it("computes strictly paid subtotal excluding voided dishes, cancelled rounds, and free rewards", () => {
    const paid = computePaidItemsSubtotal(
      [
        {
          status: "PREPARING",
          items_json: [
            { item: { id: "m1", name: "Pasta" }, price: 450, quantity: 2 },
            { item: { id: "m2", name: "Soup" }, price: 200, quantity: 1, isVoided: true },
            { item: { id: "free_reward_1", name: "Dessert (Free Reward)", isFreeReward: true }, price: 250, quantity: 1, isFreeReward: true },
          ],
        },
        {
          status: "CANCELLED",
          items_json: [{ item: { id: "m3", name: "Cancelled Steak" }, price: 900, quantity: 1 }],
        },
      ],
      [{ item: { id: "free_reward_2", isFreeReward: true }, price: 999 }]
    );

    expect(paid).toBe(900);
  });

  it("deduplicates coupon codes & flat booster tags across multi-round orders", () => {
    const orders = [
      { status: "SERVED", note: "[PROMO:WELCOME10:-₹50] [BOOSTER:FLAT:-₹100]" },
      { status: "PREPARING", note: "[PROMO:WELCOME10:-₹50] [BOOSTER:FLAT:-₹100]" },
      { status: "CANCELLED", note: "[PROMO:GHOST:-₹999] [BOOSTER:FLAT:-₹500]" },
    ];
    expect(extractSessionCouponCodes(orders)).toEqual([{ code: "WELCOME10", discountAmount: 50 }]);
    expect(extractFlatBoosterTagFromOrders(orders)).toBe(100);
  });
});
