import { describe, it, expect } from "vitest";
import { buildByItemSplitPlan, splitAmountEvenly } from "../posSplitCheck";

describe("POS Check Splitting", () => {
  it("extracts selected items cleanly into a sub-check and shrinks or cancels source rounds", () => {
    const plan = buildByItemSplitPlan({
      orders: [
        {
          id: "ord-1",
          table_no: "T1",
          total: 500,
          items_json: [
            { name: "Burger", quantity: 1, price: 200 },
            { name: "Pasta", quantity: 1, price: 300 },
          ],
        },
        {
          id: "ord-2",
          table_no: "T1",
          total: 120,
          items_json: [{ name: "Lime Soda", quantity: 1, price: 120 }],
        },
      ],
      selectedKeys: new Set(["ord-1-0", "ord-2-0"]),
    });

    expect(plan.movedItems).toHaveLength(2);
    expect(plan.movedSubtotal).toBe(320);
    expect(plan.ordersToShrink).toHaveLength(1);
    expect(plan.ordersToShrink[0]).toMatchObject({ id: "ord-1", nextTotal: 300 });
    expect(plan.ordersToCancel).toHaveLength(1);
    expect(plan.ordersToCancel[0].id).toBe("ord-2");
  });

  it("splits bill totals evenly without losing paise", () => {
    const shares = splitAmountEvenly(100, 3);
    expect(shares).toEqual([33.34, 33.33, 33.33]);
    const total = shares.reduce((s, n) => s + n, 0);
    expect(Math.round(total * 100) / 100).toBe(100);
  });
});
