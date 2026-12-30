import { describe, it, expect } from "vitest";
import {
  PrinterDevice,
  findMatchingInstalledPrinter,
  mergeCloudAndLocalPrinterDevices,
  normalizeWindowsPrinterName,
  reconcilePrinterDevicesWithInstalled,
} from "@/lib/thermalPrinterBridge";

describe("USB Thermal Printer Binding & Reconciliation", () => {
  it("normalizes Windows port-replug (Copy N) suffixes cleanly", () => {
    expect(normalizeWindowsPrinterName("POS-80 (Copy 1)")).toBe("pos-80");
    expect(normalizeWindowsPrinterName("EPSON TM-T82  Receipt (Copy 2)")).toBe("epson tm-t82 receipt");
  });

  it("matches installed printers across (Copy N) renames while skipping virtual PDF drivers", () => {
    const installed = [
      "Microsoft Print to PDF",
      "OneNote (Desktop)",
      "Everycom-80 Thermal (Copy 1)",
    ];
    expect(findMatchingInstalledPrinter("Everycom-80 Thermal", installed)).toBe(
      "Everycom-80 Thermal (Copy 1)"
    );
    expect(findMatchingInstalledPrinter("Microsoft Print to PDF", installed)).toBe(
      "Microsoft Print to PDF"
    );
    expect(findMatchingInstalledPrinter("PDF", installed)).toBeNull();
  });

  it("auto-binds blank default USB stations and repairs stale cloud printer names", () => {
    const blankDefault: PrinterDevice[] = [
      {
        id: "printer-counter-all",
        name: "Counter Thermal Printer",
        type: "USB",
        windowsPrinterName: "",
        roles: ["BILL", "TOKEN", "KOT"],
        categories: ["ALL"],
        paperWidth: "80MM",
        enabled: true,
        isDefaultBill: true,
        isDefaultKot: true,
      },
    ];

    const res1 = reconcilePrinterDevicesWithInstalled(blankDefault, [
      "Microsoft Print to PDF",
      "HP DeskJet Ink",
      "Retsol TP806 POS",
    ]);
    expect(res1.changed).toBe(true);
    expect(res1.devices[0].windowsPrinterName).toBe("Retsol TP806 POS");

    const staleFromOtherPc: PrinterDevice[] = [
      {
        ...blankDefault[0],
        windowsPrinterName: "Developer-Laptop-Printer",
      },
    ];
    const res2 = reconcilePrinterDevicesWithInstalled(staleFromOtherPc, [
      "Microsoft Print to PDF",
      "HP DeskJet 2300",
      "TVS RP-3200 STAR",
    ]);
    expect(res2.changed).toBe(true);
    expect(res2.devices[0].windowsPrinterName).toBe("TVS RP-3200 STAR");
  });

  it("binds single USB Serial COM port automatically when no Windows printer driver is present", () => {
    const usbDefault: PrinterDevice[] = [
      {
        id: "printer-counter-all",
        name: "Counter Thermal Printer",
        type: "USB",
        windowsPrinterName: "",
        roles: ["BILL", "TOKEN", "KOT"],
        enabled: true,
      },
    ];

    const res = reconcilePrinterDevicesWithInstalled(
      usbDefault,
      ["Microsoft Print to PDF"],
      [{ port: "COM4", label: "COM4 (USB Serial)" }]
    );
    expect(res.changed).toBe(true);
    expect(res.devices[0].serialPort).toBe("COM4");
    expect(res.devices[0].baudRate).toBe(9600);
  });

  it("preserves local PC USB binding while syncing new LAN stations from cloud", () => {
    const localDevices: PrinterDevice[] = [
      {
        id: "printer-counter-all",
        name: "Counter Thermal Printer",
        type: "USB",
        windowsPrinterName: "Client-Counter-POS80",
        gdiMode: true,
        roles: ["BILL", "TOKEN", "KOT"],
        enabled: true,
      },
    ];
    const cloudDevices: PrinterDevice[] = [
      {
        id: "printer-counter-all",
        name: "Counter Thermal Printer",
        type: "USB",
        windowsPrinterName: "Dev-Laptop-Everycom",
        gdiMode: false,
        roles: ["BILL", "TOKEN", "KOT"],
        enabled: true,
      },
      {
        id: "printer-kitchen-lan",
        name: "Kitchen KOT",
        type: "NETWORK",
        ip: "192.168.1.201",
        port: 9100,
        roles: ["KOT"],
        enabled: true,
      },
    ];

    const merged = mergeCloudAndLocalPrinterDevices(cloudDevices, localDevices);
    expect(merged[0].windowsPrinterName).toBe("Client-Counter-POS80");
    expect(merged[0].gdiMode).toBe(true);
    expect(merged[1].ip).toBe("192.168.1.201");
  });
});
