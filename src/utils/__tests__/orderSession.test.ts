import { describe, it, expect } from "vitest";
import { extractUserNote } from "../orderSession";

describe("orderSession.extractUserNote", () => {
  it("strips Supabase and internal system tags while keeping real cooking instructions", () => {
    const raw =
      "[SESSION:sess_123_abc] Note: No onion, extra spicy [PAX:4] [Server:Rahul] [tid:tbl-uuid-99] [KDS_SKIP] [SettledBy:Vikram]";
    expect(extractUserNote(raw)).toBe("No onion, extra spicy");
  });

  it("returns empty string when note only contains internal metadata", () => {
    const raw =
      "[SESSION:sess_abc] Party: 2 Guests · Server: Amit [tid:t1] [QR_PENDING_APPROVAL] [VOID_ITEM:Fries|₹120|Amit|PREPARING]";
    expect(extractUserNote(raw)).toBe("");
  });
});
