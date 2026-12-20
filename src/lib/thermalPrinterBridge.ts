/**
 * Direct Thermal Printing & Hardware Bridge for TableTapy POS
 * 
 * Works seamlessly in both:
 * 1. Desktop / Native Tauri App (Direct raw ESC/POS via Windows spooler winspool.drv & Network TCP socket - zero dialogs)
 * 2. Localhost Web Browser Mode (Via Next.js local host hardware API `/api/hardware/*` - zero dialogs, instant WinSpool)
 * 3. Multi-Station Printing: Intelligently routes Customer Bills, Takeaway Tokens, and Category-specific Kitchen KOTs (e.g. Bar, Hot Kitchen, Dessert) to multiple printers in parallel!
 */

export interface ThermalPrintChitData {
  restaurantName?: string;
  restaurantAddress?: string;
  restaurantPhone?: string;
  gstin?: string;
  fssai?: string;
  type: 'KOT' | 'BILL' | 'TOKEN' | 'Z_REPORT';
  title?: string;
  orderNumber?: string | number;
  tableName?: string;
  orderType?: 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY';
  serverName?: string;
  timestamp?: string;
  customerName?: string;
  reportLines?: Array<{ label: string; value: string; bold?: boolean }>;
  kickDrawer?: boolean;
  items: Array<{
    name: string;
    quantity: number;
    price?: number;
    total?: number;
    variant?: string;
    notes?: string;
    category?: string;
  }>;
  subtotal?: number;
  discount?: number;
  packagingCharge?: number;
  serviceCharge?: number;
  cgst?: number;
  sgst?: number;
  totalGst?: number;
  grandTotal?: number;
  paymentMode?: string;
  amountReceived?: number;
  changeDue?: number;
  paperWidth?: '80MM' | '58MM';
  footerMessage?: string;
}

export interface PrinterDevice {
  id: string;
  name: string; // e.g. "Counter Billing", "Main Kitchen KOT", "Bar Counter"
  type: 'USB' | 'NETWORK';
  windowsPrinterName?: string;
  ip?: string;
  port?: number;
  roles: Array<'BILL' | 'KOT' | 'TOKEN'>;
  categories?: string[]; // e.g. ['Drinks', 'Beverages']. Empty or ['ALL'] means all items.
  paperWidth?: '80MM' | '58MM';
  enabled: boolean;
  isDefaultBill?: boolean;
  isDefaultKot?: boolean;
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs: number = 4000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** Check if running inside the Tauri native desktop wrapper */
export function isTauriEnvironment(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(
    (window as any).__TAURI_INTERNALS__ !== undefined ||
    (window as any).__TAURI__ !== undefined ||
    (window as any).isTauri === true
  );
}

const VIRTUAL_PRINTER_PATTERNS = [
  'microsoft print to pdf',
  'microsoft xps document writer',
  'onenote',
  'send to onenote',
  'fax',
];

export function isVirtualWindowsPrinter(name?: string): boolean {
  if (!name) return false;
  const lower = name.trim().toLowerCase();
  return VIRTUAL_PRINTER_PATTERNS.some((p) => lower.includes(p));
}

function sortPrintersThermalFirst(printers: string[]): string[] {
  const thermalHints = ['epson', 'tm-', 'tvs', 'rp', 'rugtek', 'bixolon', 'xprinter', 'pos', 'thermal', 'receipt', '80mm', '58mm', 'bill', 'kot', 'star', 'citizen', 'everycom', 'rongta'];
  return [...printers].sort((a, b) => {
    const aVirt = isVirtualWindowsPrinter(a) ? 2 : 0;
    const bVirt = isVirtualWindowsPrinter(b) ? 2 : 0;
    const aTherm = thermalHints.some((h) => a.toLowerCase().includes(h)) ? -1 : 0;
    const bTherm = thermalHints.some((h) => b.toLowerCase().includes(h)) ? -1 : 0;
    return (aVirt + aTherm) - (bVirt + bTherm);
  });
}

// Per-physical-endpoint async mutex queue:
// - Different printers dispatch 100% in parallel.
// - Two chits hitting the SAME USB driver or SAME IP:Port (e.g. Bill + KOT on one printer)
//   serialize cleanly so Port 9100 never rejects concurrent sockets.
const endpointQueues = new Map<string, Promise<any>>();

function getDeviceEndpointKey(device: PrinterDevice): string {
  if (device.type === 'NETWORK') {
    const ip = (device.ip || '127.0.0.1').trim();
    const port = device.port || 9100;
    return `net:${ip}:${port}`;
  }
  const winName = (device.windowsPrinterName || '').trim().toLowerCase() || '__default__';
  return `usb:${winName}`;
}

function enqueueDeviceJob<T>(endpointKey: string, task: () => Promise<T>): Promise<T> {
  const prev = endpointQueues.get(endpointKey) || Promise.resolve();
  const next = prev
    .catch(() => {})
    .then(async () => {
      try {
        return await task();
      } finally {
        // Brief settle gap so hardware Port 9100 / WinSpool finishes closing cleanly before next job
        await new Promise((r) => setTimeout(r, 70));
      }
    });
  endpointQueues.set(endpointKey, next);
  return next;
}

/**
 * List installed printers on the Windows machine.
 * 1. Checks native Tauri IPC if running as desktop app.
 * 2. Falls back to local host hardware API (/api/hardware/printers) if running in browser on localhost.
 */
export async function getInstalledPrinters(): Promise<string[]> {
  // 1. Try native Tauri IPC if inside Tauri window
  if (isTauriEnvironment()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const printers = await invoke<string[]>('list_printers');
      if (Array.isArray(printers) && printers.length > 0) {
        return sortPrintersThermalFirst(printers);
      }
    } catch (err) {
      console.warn('[Thermal Bridge] Tauri list_printers notice, checking local hardware API:', err);
    }
  }

  // 2. Query local Next.js hardware host API
  if (typeof window !== 'undefined') {
    try {
      const res = await fetchWithTimeout(`/api/hardware/printers?_t=${Date.now()}`, {
        cache: 'no-store',
        headers: { 'Cache-Control': 'no-cache' }
      }, 3000);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.printers) && data.printers.length > 0) {
          return sortPrintersThermalFirst(data.printers);
        }
      }
    } catch (err) {
      console.warn('[Thermal Bridge] Local hardware API printers fetch error:', err);
    }
  }

  return [];
}

/**
 * Retrieve all configured printer devices from local storage or cloud preferences.
 * Automatically migrates legacy single/dual printer configurations seamlessly.
 */
export function getStoredPrinterDevices(): PrinterDevice[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem('tabletapy_printer_devices');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {}

  // Fallback migration from legacy single/dual printer settings
  const selectedPrinter = localStorage.getItem('tabletapy_selected_printer') || '';
  const kotType = localStorage.getItem('tabletapy_kot_printer_type') || 'same';
  const kotName = localStorage.getItem('tabletapy_kot_printer_name') || '';
  const kotIp = localStorage.getItem('tabletapy_kot_printer_ip') || '127.0.0.1';
  const kotPort = parseInt(localStorage.getItem('tabletapy_kot_printer_port') || '9100', 10);
  const paperWidth = (localStorage.getItem('tabletapy_paper_width') || '80MM') as '80MM' | '58MM';

  // Single-printer mode ("Same as Counter"): create 1 unified printer handling Bills, Tokens, and KOTs
  if (kotType === 'same') {
    return [
      {
        id: 'printer-counter-all',
        name: 'Counter Thermal Printer',
        type: 'USB',
        windowsPrinterName: selectedPrinter,
        roles: ['BILL', 'TOKEN', 'KOT'],
        categories: ['ALL'],
        paperWidth,
        enabled: true,
        isDefaultBill: true,
        isDefaultKot: true,
      },
    ];
  }

  const defaultBilling: PrinterDevice = {
    id: 'printer-bill-main',
    name: 'Counter Billing',
    type: 'USB',
    windowsPrinterName: selectedPrinter,
    roles: ['BILL', 'TOKEN'],
    paperWidth,
    enabled: true,
    isDefaultBill: true,
  };

  const defaultKot: PrinterDevice = {
    id: 'printer-kot-main',
    name: kotType === 'network' ? 'Hot Kitchen KOT (LAN)' : 'Hot Kitchen KOT (USB)',
    type: kotType === 'network' ? 'NETWORK' : 'USB',
    ip: kotIp,
    port: isNaN(kotPort) ? 9100 : kotPort,
    windowsPrinterName: kotName || selectedPrinter,
    roles: ['KOT'],
    categories: ['ALL'],
    paperWidth,
    enabled: true,
    isDefaultKot: true,
  };

  return [defaultBilling, defaultKot];
}

/**
 * Save the complete list of configured printer devices to local storage and dispatch events.
 */
export function saveStoredPrinterDevices(devices: PrinterDevice[]): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem('tabletapy_printer_devices', JSON.stringify(devices));

    // Also sync backwards to legacy storage keys so older components stay 100% functional
    const billDev = devices.find(d => d.roles.includes('BILL') && d.enabled) || devices[0];
    if (billDev) {
      if (billDev.type === 'USB') {
        localStorage.setItem('tabletapy_selected_printer', billDev.windowsPrinterName || '');
      }
    }
    const kotDev = devices.find(d => d.roles.includes('KOT') && d.enabled) || devices.find(d => d.roles.includes('KOT'));
    if (kotDev) {
      localStorage.setItem('tabletapy_kot_printer_type', kotDev.type === 'NETWORK' ? 'network' : (kotDev.windowsPrinterName ? 'windows' : 'same'));
      if (kotDev.ip) localStorage.setItem('tabletapy_kot_printer_ip', kotDev.ip);
      if (kotDev.port) localStorage.setItem('tabletapy_kot_printer_port', kotDev.port.toString());
      if (kotDev.windowsPrinterName) localStorage.setItem('tabletapy_kot_printer_name', kotDev.windowsPrinterName);
    }
    window.dispatchEvent(new Event('storage'));
  } catch (err) {
    console.error('[Thermal Bridge] Failed to save printer devices:', err);
  }
}

/**
 * Send raw ESC/POS byte array directly to a printer
 */
export async function printDirectRaw(printerName: string, rawBytes: number[]): Promise<boolean> {
  if (isTauriEnvironment()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('print_raw_escpos', {
        printerName,
        data: rawBytes
      });
      return true;
    } catch (err) {
      console.warn('[Thermal Bridge] Tauri raw print error, falling back to local host API:', err);
    }
  }

  try {
    const res = await fetchWithTimeout('/api/hardware/print', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        printerName,
        rawBytes
      })
    }, 4000);
    return res.ok;
  } catch {
    return false;
  }
}

export interface DiscoveredLanPrinter {
  ip: string;
  port: number;
  subnet: string;
  latencyMs: number;
}

export interface LanScanResult {
  printers: DiscoveredLanPrinter[];
  subnets: string[];
}

/**
 * Scan active local subnets for Ethernet/LAN thermal printers listening on Port 9100.
 * Uses native Rust async TCP probing in Desktop App, or `/api/hardware/scan-lan` on localhost.
 */
export async function discoverLanPrinters(port: number = 9100): Promise<LanScanResult> {
  const cleanPort = port > 0 && port <= 65535 ? port : 9100;

  if (isTauriEnvironment()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const res = await invoke<LanScanResult>('scan_lan_printers', { port: cleanPort });
      if (res && Array.isArray(res.printers)) {
        return {
          printers: res.printers,
          subnets: Array.isArray(res.subnets) ? res.subnets : [],
        };
      }
    } catch (err) {
      console.warn('[Thermal Bridge] Tauri scan_lan_printers fallback to local API:', err);
    }
  }

  if (typeof window !== 'undefined') {
    const res = await fetchWithTimeout(`/api/hardware/scan-lan?port=${cleanPort}&_t=${Date.now()}`, {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache' },
    }, 12000);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error || 'Could not scan local network for printers');
    }
    return {
      printers: Array.isArray(data.printers) ? data.printers : [],
      subnets: Array.isArray(data.subnets) ? data.subnets : [],
    };
  }

  return { printers: [], subnets: [] };
}

/**
 * Test connectivity to a Network printer (Port 9100)
 */
export async function testNetworkPrinter(ip: string, port: number = 9100): Promise<{ success: boolean; message: string }> {
  const cleanIp = ip.trim();
  const cleanPort = port || 9100;

  // 1. Try Tauri native socket
  if (isTauriEnvironment()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('test_network_printer', { ip: cleanIp, port: cleanPort });
      return { success: true, message: `Connected successfully to Printer at ${cleanIp}:${cleanPort}` };
    } catch (err: any) {
      const msg = typeof err === 'string' ? err : err?.message || '';
      if (msg && (msg.includes('unreachable') || msg.includes('resolve') || msg.includes('timed out'))) {
        return { success: false, message: msg };
      }
      // Fall through to local API only if IPC transport itself wasn't available
    }
  }

  // 2. Localhost Next.js Socket Test
  try {
    const res = await fetchWithTimeout('/api/hardware/ping', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ip: cleanIp, port: cleanPort })
    }, 3500);
    const data = await res.json();
    return data;
  } catch (err: any) {
    return { success: false, message: `Could not connect to ${cleanIp}:${cleanPort}: ${err.message}` };
  }
}

/**
 * Ping and check connectivity for a specific configured printer device
 */
export async function testPingSpecificDevice(device: PrinterDevice): Promise<{ success: boolean; message: string }> {
  if (device.type === 'NETWORK') {
    const ip = device.ip || '127.0.0.1';
    const port = device.port || 9100;
    return testNetworkPrinter(ip, port);
  } else {
    // USB: check if Windows driver is reachable in installed printers
    const installed = await getInstalledPrinters();
    const target = device.windowsPrinterName || '';
    if (!target) {
      const firstReal = installed.find((p) => !isVirtualWindowsPrinter(p));
      if (firstReal) {
        return { success: true, message: `Windows default spooler active (detected "${firstReal}")` };
      }
      return { success: true, message: `Using Windows default spooler printer` };
    }
    if (isVirtualWindowsPrinter(target)) {
      return {
        success: false,
        message: `"${target}" is a Windows virtual document printer (not an ESC/POS thermal printer). Select your USB POS printer driver.`,
      };
    }
    const found = installed.some(p => p.toLowerCase().includes(target.toLowerCase()));
    if (found) {
      return { success: true, message: `Connected to Windows printer driver "${target}"` };
    }
    return { success: false, message: `Printer "${target}" not found in Windows installed printers. Run Scan USB.` };
  }
}

/** Check if at least one enabled Kitchen KOT printer is configured */
export function hasConfiguredKotPrinter(): boolean {
  const devices = getStoredPrinterDevices();
  return devices.some(d => d.enabled && d.roles.includes('KOT'));
}

/**
 * Low-level single device print execution (automatically serialized per physical endpoint).
 */
export async function executePrintToDevice(
  chit: ThermalPrintChitData,
  device: PrinterDevice,
  copies: number = 1
): Promise<{ success: boolean; error?: string }> {
  const endpointKey = getDeviceEndpointKey(device);

  return enqueueDeviceJob(endpointKey, async () => {
    const totalCopies = Math.min(5, Math.max(1, copies));
    const storedPaperWidth = typeof window !== 'undefined'
      ? (localStorage.getItem('tabletapy_paper_width') as '80MM' | '58MM' | null)
      : null;

    const payloadChit: ThermalPrintChitData = {
      ...chit,
      paperWidth: chit.paperWidth || device.paperWidth || storedPaperWidth || '80MM',
    };

    if (device.type === 'USB' && isVirtualWindowsPrinter(device.windowsPrinterName)) {
      return {
        success: false,
        error: `"${device.windowsPrinterName}" is a Windows virtual printer and cannot print raw ESC/POS receipts. Select your USB thermal printer in Settings.`,
      };
    }

    // 1. Native Desktop Tauri Engine
    if (isTauriEnvironment()) {
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        if (device.type === 'NETWORK') {
          const ip = (device.ip || '127.0.0.1').trim();
          const port = device.port || 9100;
          await invoke('print_network_receipt', {
            ip,
            port,
            chitJson: JSON.stringify(payloadChit),
            copies: totalCopies
          });
          return { success: true };
        } else {
          await invoke('print_receipt', {
            printerName: device.windowsPrinterName || '',
            chitJson: JSON.stringify(payloadChit),
            copies: totalCopies
          });
          return { success: true };
        }
      } catch (err: any) {
        const msg = typeof err === 'string' ? err : err?.message || '';
        console.warn(`[Thermal Bridge] Tauri print error for "${device.name}":`, msg || err);
        // If Rust actually ran and reported a hardware/network error, return immediately instead of double-waiting on API
        if (
          msg &&
          (msg.includes('printer') ||
            msg.includes('winspool') ||
            msg.includes('WritePrinter') ||
            msg.includes('StartDocPrinter') ||
            msg.includes('resolve') ||
            msg.includes('reach'))
        ) {
          return { success: false, error: msg };
        }
      }
    }

    // 2. Next.js Localhost Hardware API (Browser mode or Tauri IPC fallback)
    try {
      const networkConfig = device.type === 'NETWORK'
        ? { ip: (device.ip || '127.0.0.1').trim(), port: device.port || 9100 }
        : undefined;

      const res = await fetchWithTimeout('/api/hardware/print', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chit: payloadChit,
          printerName: device.windowsPrinterName || '',
          network: networkConfig,
          copies: totalCopies
        })
      }, 4500);

      const data = await res.json();
      if (data.success) {
        return { success: true };
      }
      return { success: false, error: data.error || `Failed printing to ${device.name}` };
    } catch (err: any) {
      return { success: false, error: err?.message || `Print dispatch failed for ${device.name}` };
    }
  });
}

/**
 * Test print a sample chit specifically tailored to a single Printer Device
 */
export async function testPrintSpecificDevice(
  device: PrinterDevice, 
  restaurantName: string = 'TABLETAPY POS'
): Promise<{ success: boolean; error?: string }> {
  const isKot = device.roles.includes('KOT');
  const assignedCats = (device.categories && device.categories.length > 0 && !device.categories.includes('ALL'))
    ? device.categories
    : ['All Categories'];

  const testChit: ThermalPrintChitData = isKot
    ? {
        restaurantName: restaurantName || 'TABLETAPY POS',
        type: 'KOT',
        title: `*** ${device.name.toUpperCase()} ***`,
        tableName: 'TABLE 04',
        orderNumber: 'TEST-01',
        orderType: 'DINE_IN',
        serverName: 'Captain Aman',
        paperWidth: device.paperWidth || '80MM',
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        items: [
          { name: `${assignedCats[0] || 'Chef Special'} Item`, quantity: 2, notes: 'Less spicy, test ticket' },
          { name: 'Fresh Lime Soda (Sweet)', quantity: 1, notes: 'With ice' }
        ],
        footerMessage: `Station: ${device.name} (${device.type === 'NETWORK' ? `${device.ip}:${device.port}` : (device.windowsPrinterName || 'USB Windows Spooler')})`
      }
    : {
        restaurantName: restaurantName || 'TABLETAPY POS',
        type: 'BILL',
        title: 'TEST RECEIPT',
        tableName: 'TABLE 04',
        orderNumber: 'TEST-001',
        serverName: 'Admin',
        paperWidth: device.paperWidth || '80MM',
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        items: [
          { name: 'Cold Brew Coffee', quantity: 2, price: 180, total: 360 },
          { name: 'Almond Croissant', quantity: 1, price: 140, total: 140 }
        ],
        subtotal: 500,
        cgst: 12.5,
        sgst: 12.5,
        totalGst: 25,
        grandTotal: 525,
        paymentMode: 'CASH',
        amountReceived: 600,
        changeDue: 75,
        footerMessage: `Station: ${device.name} (${device.type === 'NETWORK' ? `${device.ip}:${device.port}` : (device.windowsPrinterName || 'USB Windows Spooler')})`
      };

  return executePrintToDevice(testChit, device, 1);
}

/** Legacy wrapper for testing Counter Billing printer */
export async function testPrintBillingPrinter(): Promise<{ success: boolean; error?: string }> {
  const devices = getStoredPrinterDevices();
  const billDev = devices.find(d => d.roles.includes('BILL') && d.enabled) || devices[0];
  if (!billDev) return { success: false, error: 'No billing printer configured' };
  return testPrintSpecificDevice(billDev);
}

/** Legacy wrapper for testing Kitchen KOT printer */
export async function testPrintKitchenPrinter(): Promise<{ success: boolean; error?: string }> {
  const devices = getStoredPrinterDevices();
  const kotDev = devices.find(d => d.roles.includes('KOT') && d.enabled) || devices.find(d => d.roles.includes('KOT'));
  if (!kotDev) return { success: false, error: 'No kitchen printer configured' };
  return testPrintSpecificDevice(kotDev);
}

/**
 * Master Print Dispatcher: Routes any chit (KOT, Bill, or Token) to one or multiple printers.
 * - Intelligently splits KOTs by category (e.g., drinks to Bar printer, food to Main Kitchen printer).
 * - Runs different printers in parallel, while serializing jobs targeting the SAME physical printer so Port 9100 & WinSpool never drop tickets.
 * - Automatic failover rerouting if a satellite station printer is offline.
 */
export async function printThermalChit(
  chit: ThermalPrintChitData,
  options?: {
    printerName?: string;
    fallbackCallback?: () => void;
  }
): Promise<{ success: boolean; method: 'tauri_direct' | 'web_fallback' | 'failed'; error?: string }> {
  try {
    const devices = getStoredPrinterDevices();
    const enabledDevices = devices.filter(d => d.enabled);

    if (enabledDevices.length === 0) {
      throw new Error('No enabled thermal printers configured in Settings');
    }

    const isKot = chit.type === 'KOT';
    const isToken = chit.type === 'TOKEN';
    const isZReport = chit.type === 'Z_REPORT';
    const copies = !isKot && !isZReport && typeof window !== 'undefined'
      ? parseInt(localStorage.getItem('tabletapy_print_copies') || '1', 10)
      : 1;
    const totalCopies = Math.min(5, Math.max(1, isNaN(copies) ? 1 : copies));

    // ─────────────────────────────────────────────────────────────────────────────
    // 1. BILL / TOKEN DISPATCH (Sent to all designated Billing / Token stations)
    // ─────────────────────────────────────────────────────────────────────────────
    if (!isKot) {
      const targetRole = isToken ? 'TOKEN' : 'BILL';
      let targetDevices = enabledDevices.filter(d => d.roles.includes(targetRole));
      if (targetDevices.length === 0) {
        targetDevices = enabledDevices.filter(d => d.roles.includes('BILL'));
      }
      if (targetDevices.length === 0) {
        targetDevices = [enabledDevices[0]];
      }

      const results = await Promise.allSettled(
        targetDevices.map(dev => executePrintToDevice(chit, dev, totalCopies))
      );

      const hasSuccess = results.some(r => r.status === 'fulfilled' && r.value.success);
      if (hasSuccess) {
        return { success: true, method: 'tauri_direct' };
      }

      const firstError = results.find(r => r.status === 'fulfilled' && !r.value.success) as any;
      const errMsg = firstError?.value?.error || 'All billing printers failed to print';
      throw new Error(errMsg);
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // 2. KITCHEN KOT DISPATCH (Smart Multi-Station Category Splitting & Failover)
    // ─────────────────────────────────────────────────────────────────────────────
    const kotDevices = enabledDevices.filter(d => d.roles.includes('KOT'));
    if (kotDevices.length === 0) {
      throw new Error('No Kitchen KOT printers enabled in Settings');
    }

    // Check if any KOT device has specific category filtering (e.g. Bar, Bakery, Tandoor)
    const hasCategoryFiltering = kotDevices.some(
      d => d.categories && d.categories.length > 0 && !d.categories.includes('ALL')
    );

    // Case A: Single KOT printer or no category splitting configured -> print unified KOT
    if (!hasCategoryFiltering || kotDevices.length === 1) {
      const results = await Promise.allSettled(
        kotDevices.map(dev => executePrintToDevice(chit, dev, 1))
      );
      const hasSuccess = results.some(r => r.status === 'fulfilled' && r.value.success);
      if (hasSuccess) {
        return { success: true, method: 'tauri_direct' };
      }
      const firstError = results.find(r => r.status === 'fulfilled' && !r.value.success) as any;
      throw new Error(firstError?.value?.error || 'Kitchen KOT printer failed to respond');
    }

    // Case B: Multi-Station Category Splitting
    // Find primary fallback KOT device (accepts ALL or isDefaultKot or first KOT device)
    const primaryKotDevice =
      kotDevices.find(d => d.isDefaultKot) ||
      kotDevices.find(d => !d.categories || d.categories.includes('ALL')) ||
      kotDevices[0];

    const stationDispatches: Array<{ device: PrinterDevice; items: typeof chit.items }> = [];
    const assignedItemIndices = new Set<number>();

    for (const dev of kotDevices) {
      const cats = dev.categories?.map(c => c.toLowerCase().trim()).filter(Boolean) || [];
      if (cats.length === 0 || cats.includes('all')) continue;

      const matchingItems: typeof chit.items = [];
      chit.items.forEach((item, idx) => {
        const itemCat = (item.category || '').toLowerCase().trim();
        const itemName = item.name.toLowerCase();
        const matches = cats.some(c => itemCat.includes(c) || itemName.includes(c));
        if (matches) {
          matchingItems.push(item);
          assignedItemIndices.add(idx);
        }
      });

      if (matchingItems.length > 0) {
        stationDispatches.push({ device: dev, items: matchingItems });
      }
    }

    // Unassigned items route to primary Kitchen KOT printer
    const unassignedItems = chit.items.filter((_, idx) => !assignedItemIndices.has(idx));
    if (unassignedItems.length > 0) {
      stationDispatches.push({ device: primaryKotDevice, items: unassignedItems });
    }

    // If no specific stations matched, send full ticket to primary KOT
    if (stationDispatches.length === 0) {
      stationDispatches.push({ device: primaryKotDevice, items: chit.items });
    }

    // Dispatch all station tickets (serialized per physical endpoint automatically)
    const printPromises = stationDispatches.map(async ({ device, items }) => {
      const stationTitle = device.name.toUpperCase().includes('BAR')
        ? '*** BAR ORDER TICKET ***'
        : (device.name.toUpperCase().includes('KITCHEN') ? '*** KITCHEN ORDER (KOT) ***' : `*** ${device.name.toUpperCase()} ***`);

      const stationChit: ThermalPrintChitData = {
        ...chit,
        title: stationTitle,
        items
      };

      const res = await executePrintToDevice(stationChit, device, 1);
      if (!res.success && device.id !== primaryKotDevice.id) {
        // FAILOVER: Reroute failed station items to primary kitchen printer!
        console.warn(`[Thermal Bridge] Station "${device.name}" failed. Auto-rerouting to ${primaryKotDevice.name}...`);
        const fallbackChit: ThermalPrintChitData = {
          ...stationChit,
          title: `*** REROUTED: ${device.name.toUpperCase()} (OFFLINE) ***`
        };
        const fallbackRes = await executePrintToDevice(fallbackChit, primaryKotDevice, 1);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('tabletapy_print_failed', {
            detail: {
              chit: stationChit,
              error: fallbackRes.success
                ? `${device.name} offline — items rerouted to ${primaryKotDevice.name}.`
                : `${device.name} offline and failover to ${primaryKotDevice.name} also failed.`
            }
          }));
        }
        return fallbackRes;
      }
      return res;
    });

    const results = await Promise.allSettled(printPromises);
    const hasAnySuccess = results.some(r => r.status === 'fulfilled' && r.value.success);
    if (hasAnySuccess) {
      return { success: true, method: 'tauri_direct' };
    }

    const firstKotErr = results.find(r => r.status === 'fulfilled' && !r.value.success) as any;
    throw new Error(firstKotErr?.value?.error || 'All kitchen station printers failed to print');
  } catch (err: any) {
    console.warn('[Thermal Bridge] Direct thermal spool error:', err);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('tabletapy_print_failed', {
        detail: { chit, error: err?.message || 'Printer offline or paper out' }
      }));
    }

    if (options?.fallbackCallback && !isTauriEnvironment()) {
      options.fallbackCallback();
      return { success: true, method: 'web_fallback' };
    }

    return { success: false, method: 'failed', error: err?.message || 'Printing failed' };
  }
}
