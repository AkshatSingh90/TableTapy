import { describe, it, expect } from "vitest";
import {
  appendCatalogMetaTag,
  extractCatalogMeta,
  isItemActiveForDaypart,
  parseMenuCsv,
  resolveChannelPrice,
  serializeMenuToCsv,
} from "../menuCatalogMeta";

describe("Menu Catalog Extensions", () => {
  it("packs and extracts takeaway price, per-item GST, HSN and dayparts safely", () => {
    const desc = appendCatalogMetaTag("Fresh woodfired pizza", {
      takeawayPrice: 320,
      gstRate: 18,
      hsnCode: "210690",
      dayparts: ["LUNCH", "DINNER"],
    });
    const parsed = extractCatalogMeta({ description: desc });
    expect(parsed.cleanDescription).toBe("Fresh woodfired pizza");
    expect(parsed.meta.takeawayPrice).toBe(320);
    expect(parsed.meta.gstRate).toBe(18);
    expect(parsed.meta.hsnCode).toBe("210690");
    expect(parsed.meta.dayparts).toEqual(["LUNCH", "DINNER"]);
  });

  it("evaluates dayparts accurately including overnight wrap", () => {
    const morning = new Date("2026-12-23T08:30:00");
    const night = new Date("2026-12-23T23:45:00");
    expect(isItemActiveForDaypart(["BREAKFAST"], morning)).toBe(true);
    expect(isItemActiveForDaypart(["BREAKFAST"], night)).toBe(false);
    expect(isItemActiveForDaypart(["LATE_NIGHT"], night)).toBe(true);
    expect(isItemActiveForDaypart([], night)).toBe(true);
  });

  it("parses and serializes menu CSV rows with channel pricing and GST", () => {
    const csv = serializeMenuToCsv([
      {
        name: "Truffle Fries, Large",
        category: "Starters",
        base_price: 220,
        takeaway_price: 240,
        gst_rate: 5,
        hsn_code: "996331",
        is_veg: true,
        is_available: true,
        daypart_tags: ["LUNCH", "DINNER"],
        description: "Crispy fries",
      },
    ]);
    const parsed = parseMenuCsv(csv);
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0].name).toBe("Truffle Fries, Large");
    expect(parsed.rows[0].takeaway_price).toBe(240);
    expect(parsed.rows[0].dayparts).toEqual(["LUNCH", "DINNER"]);
    expect(resolveChannelPrice(220, 240, "TAKEAWAY")).toBe(240);
    expect(resolveChannelPrice(220, 240, "DINE_IN")).toBe(220);
  });
});
