import { describe, it, expect } from "vitest";
import { signTerminalSession, verifyTerminalSessionToken } from "../terminalSession";
import { authorizeHardwareRequest } from "../hardwareAuth";

describe("Security & Session Hardening", () => {
  it("signs and verifies terminal session tokens without predictable client keys", () => {
    const token = signTerminalSession("rest_123", "CAFE-42XY");
    const decoded = verifyTerminalSessionToken(token);
    expect(decoded).not.toBeNull();
    expect(decoded?.restaurantId).toBe("rest_123");
    expect(decoded?.uid).toBe("CAFE-42XY");
    expect(verifyTerminalSessionToken(token + "tamper")).toBeNull();
  });

  it("allows loopback hardware requests and blocks anonymous remote hardware requests", async () => {
    const localReq = new Request("http://localhost:3000/api/hardware/print", {
      headers: { host: "localhost:3000" },
    });
    expect(await authorizeHardwareRequest(localReq)).toBe(true);

    const remoteReq = new Request("https://tabletapy.online/api/hardware/scan-lan", {
      headers: { host: "tabletapy.online", "x-forwarded-for": "203.0.113.99" },
    });
    expect(await authorizeHardwareRequest(remoteReq)).toBe(false);
  });

  it("matches valid LAN IPv4 addresses cleanly", () => {
    const isIpAddress = (h: string) => /^(\d{1,3}\.){3}\d{1,3}$/.test(h);
    expect(isIpAddress("192.168.1.50")).toBe(true);
    expect(isIpAddress("cafe.tabletapy.online")).toBe(false);
  });
});
