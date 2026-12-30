/**
 * Direct Thermal Printing & Hardware Bridge for TableTapy POS
 * 
 * Works seamlessly in both:
 * 1. Desktop / Native Tauri App (Direct raw ESC/POS via Windows spooler winspool.drv & Network TCP socket - zero dialogs)
 * 2. Localhost Web Browser Mode (Via Next.js local host hardware API `/api/hardware/*` - zero dialogs, instant WinSpool)
 * 3. Multi-Station Printing: Intelligently routes Customer Bills, Takeaway Tokens, and Category-specific Kitchen KOTs (e.g. Bar, Hot Kitchen, Dessert) to multiple printers in parallel!
 */

import { buildEscposByteArray, buildPlainTextSlip } from './escposBuilder';
import { patchRestaurantBgConfig } from '@/utils/adminConfig';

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
  roundOff?: number;
  taxableValue?: number;
  cgstRate?: number;
  sgstRate?: number;
  isComposition?: boolean;
  isInclusive?: boolean;
  sacCode?: string;
  b2bGstin?: string;
  b2bCompany?: string;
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
  type: 'USB' | 'NETWORK' | 'BLUETOOTH';
  windowsPrinterName?: string;
  ip?: string;
  port?: number;
  bluetoothName?: string;
  serialPort?: string; // e.g. "COM4" for Windows paired Bluetooth SPP / USB Serial printers
  baudRate?: number; // e.g. 9600 or 115200
  roles: Array<'BILL' | 'KOT' | 'TOKEN'>;
  categories?: string[]; // e.g. ['Drinks', 'Beverages']. Empty or ['ALL'] means all items.
  paperWidth?: '80MM' | '58MM';
  enabled: boolean;
  isDefaultBill?: boolean;
  isDefaultKot?: boolean;
  gdiMode?: boolean; // Forces Windows GDI text printing for budget non-RAW USB printers
}

export interface SerialPortInfo {
  port: string;
  label: string;
}

const PRINT_BRIDGE_URL_KEY = 'tabletapy_local_print_bridge_url';

export function getLocalPrintBridgeUrl(): string {
  if (typeof window === 'undefined') return '';
  try {
    return (localStorage.getItem(PRINT_BRIDGE_URL_KEY) || '').trim().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function setLocalPrintBridgeUrl(url: string): void {
  if (typeof window === 'undefined') return;
  try {
    const clean = (url || '').trim().replace(/\/+$/, '');
    if (!clean) localStorage.removeItem(PRINT_BRIDGE_URL_KEY);
    else localStorage.setItem(PRINT_BRIDGE_URL_KEY, clean);
  } catch {}
}

// Active Web Bluetooth GATT characteristic cache for Chrome / Android mobile thermal printing
const bluetoothCharCache = new Map<string, any>();

export async function pairBluetoothThermalPrinter(): Promise<{
  success: boolean;
  deviceName?: string;
  error?: string;
}> {
  if (typeof navigator === 'undefined' || !(navigator as any).bluetooth) {
    return {
      success: false,
      error: 'Web Bluetooth requires Chrome/Edge on HTTPS or localhost (not supported in Safari/iOS).',
    };
  }
  try {
    const bt = (navigator as any).bluetooth;
    const commonServices = [
      '000018f0-0000-1000-8000-00805f9b34fb',
      '49535343-fe7d-4ae5-8fa9-9fafd205e455',
      'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
      '0000ff00-0000-1000-8000-00805f9b34fb',
    ];
    const device = await bt.requestDevice({
      acceptAllDevices: true,
      optionalServices: commonServices,
    });
    const server = await device.gatt.connect();
    const services = await server.getPrimaryServices();
    for (const svc of services) {
      const chars = await svc.getCharacteristics();
      const writable = chars.find(
        (c: any) => c.properties?.write || c.properties?.writeWithoutResponse
      );
      if (writable) {
        const label = device.name || 'Bluetooth Thermal Printer';
        bluetoothCharCache.set(label.toLowerCase(), writable);
        return { success: true, deviceName: label };
      }
    }
    return { success: false, error: 'Paired Bluetooth device has no writable thermal print channel.' };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Bluetooth pairing cancelled.' };
  }
}

async function printEscposViaBluetooth(
  deviceLabel: string,
  bytes: number[],
  copies: number
): Promise<{ success: boolean; error?: string }> {
  const key = (deviceLabel || 'bluetooth').toLowerCase();
  const char = bluetoothCharCache.get(key) || Array.from(bluetoothCharCache.values())[0];
  if (!char) {
    return {
      success: false,
      error: `Bluetooth printer "${deviceLabel}" needs pairing in Settings -> Re-Pair Bluetooth before printing.`,
    };
  }
  try {
    const chunkSize = 180;
    for (let c = 0; c < Math.max(1, copies); c++) {
      for (let i = 0; i < bytes.length; i += chunkSize) {
        const chunk = new Uint8Array(bytes.slice(i, i + chunkSize));
        if (char.properties?.writeWithoutResponse && typeof char.writeValueWithoutResponse === 'function') {
          await char.writeValueWithoutResponse(chunk);
        } else {
          await char.writeValue(chunk);
        }
      }
    }
    return { success: true };
  } catch (err: any) {
    bluetoothCharCache.delete(key);
    return { success: false, error: err?.message || 'Bluetooth print write failed.' };
  }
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

const THERMAL_PRINTER_HINTS = [
  'epson', 'tm-', 'tvs', 'rp', 'rugtek', 'bixolon', 'xprinter', 'pos',
  'thermal', 'receipt', '80mm', '58mm', 'bill', 'kot', 'star', 'citizen',
  'everycom', 'rongta', 'goojprt', 'retsol', 'shreyans', 'bluetooth',
];

export function isThermalPrinterHint(name?: string): boolean {
  if (!name) return false;
  const lower = name.trim().toLowerCase();
  return THERMAL_PRINTER_HINTS.some((h) => lower.includes(h));
}

export function normalizeWindowsPrinterName(name?: string): string {
  if (!name) return '';
  return name
    .trim()
    .toLowerCase()
    .replace(/\s*\(copy\s+\d+\)\s*$/i, '')
    .replace(/\s+/g, ' ');
}

export function findMatchingInstalledPrinter(configured: string, installed: string[]): string | null {
  const trimmed = (configured || '').trim();
  if (!trimmed || !Array.isArray(installed) || installed.length === 0) return null;

  const exact = installed.find((p) => p.trim().toLowerCase() === trimmed.toLowerCase());
  if (exact) return exact;

  const physical = installed.filter((p) => !isVirtualWindowsPrinter(p));
  const normTarget = normalizeWindowsPrinterName(trimmed);
  if (!normTarget) return null;

  const normMatch = physical.find((p) => normalizeWindowsPrinterName(p) === normTarget);
  if (normMatch) return normMatch;

  const partial = physical.find((p) => {
    const normP = normalizeWindowsPrinterName(p);
    return Boolean(normP) && (normP.includes(normTarget) || normTarget.includes(normP));
  });
  return partial || null;
}

/**
 * Preserve per-PC local hardware bindings (USB Windows driver / COM serial port) when syncing
 * shared station rules from Supabase across multiple terminals.
 */
export function mergeCloudAndLocalPrinterDevices(
  cloudDevices: PrinterDevice[],
  localDevices: PrinterDevice[]
): PrinterDevice[] {
  if (!Array.isArray(localDevices) || localDevices.length === 0) {
    return cloudDevices;
  }
  const localById = new Map(localDevices.map((d) => [d.id, d]));
  const localUsbOnly = localDevices.filter((d) => d.type === 'USB');
  const cloudUsbOnly = cloudDevices.filter((d) => d.type === 'USB');

  return cloudDevices.map((cloudDev) => {
    if (cloudDev.type !== 'USB' && cloudDev.type !== 'BLUETOOTH') {
      return cloudDev;
    }
    const matchedLocal =
      localById.get(cloudDev.id) ||
      (cloudDev.type === 'USB' && localUsbOnly.length === 1 && cloudUsbOnly.length === 1
        ? localUsbOnly[0]
        : undefined);

    if (!matchedLocal || matchedLocal.type !== cloudDev.type) {
      return cloudDev;
    }

    const hasLocalBinding = Boolean(
      (matchedLocal.windowsPrinterName && matchedLocal.windowsPrinterName.trim()) ||
        (matchedLocal.serialPort && matchedLocal.serialPort.trim())
    );
    if (!hasLocalBinding) {
      return cloudDev;
    }

    return {
      ...cloudDev,
      windowsPrinterName: matchedLocal.windowsPrinterName || '',
      serialPort: matchedLocal.serialPort,
      baudRate: matchedLocal.baudRate ?? cloudDev.baudRate,
      gdiMode: typeof matchedLocal.gdiMode === 'boolean' ? matchedLocal.gdiMode : cloudDev.gdiMode,
    };
  });
}

/**
 * Reconcile USB printer bindings against the Windows printers & COM ports physically present
 * on this PC so stale cloud names, "(Copy N)" renames, or blank first-boot defaults bind automatically.
 */
export function reconcilePrinterDevicesWithInstalled(
  devices: PrinterDevice[],
  installedPrinters: string[],
  serialPorts: SerialPortInfo[] = []
): { devices: PrinterDevice[]; changed: boolean; boundLabels: string[] } {
  if (!Array.isArray(devices) || devices.length === 0) {
    return { devices: devices || [], changed: false, boundLabels: [] };
  }

  const physical = sortPrintersThermalFirst(installedPrinters).filter((p) => !isVirtualWindowsPrinter(p));
  const thermalPhysical = physical.filter((p) => isThermalPrinterHint(p));
  const usbSerials = serialPorts.filter((sp) => sp.label.toLowerCase().includes('usb'));
  const singleFallbackPrinter =
    physical.length === 1
      ? physical[0]
      : thermalPhysical.length === 1
        ? thermalPhysical[0]
        : '';

  let changed = false;
  const boundLabels: string[] = [];

  const next = devices.map((dev) => {
    if (dev.type !== 'USB' || dev.enabled === false) {
      return dev;
    }

    if (dev.serialPort && dev.serialPort.trim()) {
      return dev;
    }

    const currentWin = (dev.windowsPrinterName || '').trim();
    const matched = currentWin ? findMatchingInstalledPrinter(currentWin, installedPrinters) : null;

    if (matched) {
      if (matched !== dev.windowsPrinterName) {
        changed = true;
        boundLabels.push(`${dev.name} -> ${matched}`);
        return { ...dev, windowsPrinterName: matched };
      }
      return dev;
    }

    // Blank / unconfigured default station: auto-bind best physical thermal printer or single USB COM port
    if (!currentWin) {
      if (physical.length > 0) {
        changed = true;
        boundLabels.push(`${dev.name} -> ${physical[0]}`);
        return { ...dev, windowsPrinterName: physical[0] };
      }
      if (usbSerials.length === 1) {
        changed = true;
        boundLabels.push(`${dev.name} -> ${usbSerials[0].port}`);
        return { ...dev, serialPort: usbSerials[0].port, baudRate: dev.baudRate || 9600 };
      }
      return dev;
    }

    // Stale cloud/other-PC printer name missing on this PC: auto-rescue if unambiguous physical printer exists
    if (singleFallbackPrinter) {
      changed = true;
      boundLabels.push(`${dev.name} -> ${singleFallbackPrinter}`);
      return { ...dev, windowsPrinterName: singleFallbackPrinter };
    }

    return dev;
  });

  return { devices: next, changed, boundLabels };
}

function sortPrintersThermalFirst(printers: string[]): string[] {
  return [...printers].sort((a, b) => {
    const aVirt = isVirtualWindowsPrinter(a) ? 2 : 0;
    const bVirt = isVirtualWindowsPrinter(b) ? 2 : 0;
    const aTherm = isThermalPrinterHint(a) ? -1 : 0;
    const bTherm = isThermalPrinterHint(b) ? -1 : 0;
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
    const port = Math.max(1, Math.min(65535, Math.floor(Number(device.port) || 9100)));
    return `net:${ip}:${port}`;
  }
  if (device.serialPort && device.serialPort.trim()) {
    return `com:${device.serialPort.trim().toUpperCase()}`;
  }
  if (device.type === 'BLUETOOTH') {
    if (device.windowsPrinterName) return `usb:${device.windowsPrinterName.trim().toLowerCase()}`;
    return `bt:${(device.bluetoothName || device.name || 'ble').trim().toLowerCase()}`;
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
      if (Array.isArray(printers)) {
        return sortPrintersThermalFirst(printers);
      }
    } catch (err) {
      console.warn('[Thermal Bridge] Tauri list_printers error:', err);
    }
    if (!getLocalPrintBridgeUrl()) {
      return [];
    }
  }

  // 2. Query local Next.js hardware host API (or configured Local Print Bridge URL on LAN)
  if (typeof window !== 'undefined') {
    const bridgeBase = getLocalPrintBridgeUrl();
    const printersUrl = bridgeBase
      ? `${bridgeBase}/api/hardware/printers?_t=${Date.now()}`
      : `/api/hardware/printers?_t=${Date.now()}`;
    try {
      const res = await fetchWithTimeout(printersUrl, {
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

/** List paired Windows COM / Bluetooth Serial ports via native Tauri registry query */
export async function getSerialComPorts(): Promise<SerialPortInfo[]> {
  if (!isTauriEnvironment()) return [];
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const ports = await invoke<SerialPortInfo[]>('list_serial_ports');
    return Array.isArray(ports) ? ports : [];
  } catch (err) {
    console.warn('[Thermal Bridge] list_serial_ports error:', err);
    return [];
  }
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
export function saveStoredPrinterDevices(devices: PrinterDevice[], updatedAtIso?: string): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem('tabletapy_printer_devices', JSON.stringify(devices));
    localStorage.setItem('tabletapy_printer_devices_updated_at', updatedAtIso || new Date().toISOString());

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

export async function savePrinterDevicesToCloud(
  supabase: any,
  restaurantId: string,
  devices: PrinterDevice[]
): Promise<string> {
  const updatedAt = new Date().toISOString();
  saveStoredPrinterDevices(devices, updatedAt);
  if (!supabase || !restaurantId) return updatedAt;
  try {
    await patchRestaurantBgConfig(supabase, restaurantId, {
      printerSettings: {
        printerDevices: devices,
        printerDevicesUpdatedAt: updatedAt,
      },
    });
  } catch (err) {
    console.warn('[Thermal Bridge] Cloud printer sync save warning:', err);
  }
  return updatedAt;
}

export async function syncPrinterDevicesFromCloud(
  supabase: any,
  restaurantId: string
): Promise<PrinterDevice[]> {
  if (typeof window === 'undefined') return [];
  const localRaw = localStorage.getItem('tabletapy_printer_devices');
  const localDevices: PrinterDevice[] = (() => {
    try {
      const parsed = localRaw ? JSON.parse(localRaw) : null;
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  })();

  if (!supabase || !restaurantId) return localDevices;

  try {
    const { data } = await supabase
      .from('restaurants')
      .select('bg_image')
      .eq('id', restaurantId)
      .maybeSingle();

    if (data?.bg_image) {
      const parsedBg = typeof data.bg_image === 'string' ? JSON.parse(data.bg_image) : data.bg_image;
      const cloudDevices = parsedBg?.printerSettings?.printerDevices;
      const cloudUpdatedAt = String(parsedBg?.printerSettings?.printerDevicesUpdatedAt || '');
      const localUpdatedAt = localStorage.getItem('tabletapy_printer_devices_updated_at') || '';

      if (Array.isArray(cloudDevices) && cloudDevices.length > 0) {
        const cloudIsNewer =
          !localRaw ||
          localDevices.length === 0 ||
          (cloudUpdatedAt && (!localUpdatedAt || cloudUpdatedAt > localUpdatedAt));

        if (cloudIsNewer) {
          const merged = mergeCloudAndLocalPrinterDevices(cloudDevices, localDevices);
          saveStoredPrinterDevices(merged, cloudUpdatedAt || new Date().toISOString());
          void reconcileLocalUsbPrinters();
          return merged;
        }
      } else if (localDevices.length > 0) {
        await savePrinterDevicesToCloud(supabase, restaurantId, localDevices);
      }
    }
  } catch (err) {
    console.warn('[Thermal Bridge] Could not hydrate printer devices from Supabase:', err);
  }

  void reconcileLocalUsbPrinters();
  return localDevices.length > 0 ? localDevices : getStoredPrinterDevices();
}

let activeReconcilePromise: Promise<{
  devices: PrinterDevice[];
  changed: boolean;
  boundLabels: string[];
}> | null = null;

/**
 * Inspect Windows printers & COM ports on this PC and repair empty or stale USB bindings locally.
 */
export async function reconcileLocalUsbPrinters(
  devicesInput?: PrinterDevice[]
): Promise<{ devices: PrinterDevice[]; changed: boolean; boundLabels: string[] }> {
  const current = devicesInput || getStoredPrinterDevices();
  if (typeof window === 'undefined' || (!isTauriEnvironment() && !getLocalPrintBridgeUrl())) {
    const isLocalHost =
      typeof window !== 'undefined' &&
      (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
    if (!isLocalHost) {
      return { devices: current, changed: false, boundLabels: [] };
    }
  }

  if (!devicesInput && activeReconcilePromise) {
    return activeReconcilePromise;
  }

  const run = async () => {
    try {
      const [installed, ports] = await Promise.all([
        getInstalledPrinters(),
        getSerialComPorts(),
      ]);
      const result = reconcilePrinterDevicesWithInstalled(current, installed, ports);
      if (result.changed) {
        saveStoredPrinterDevices(result.devices);
      }
      return result;
    } catch {
      return { devices: current, changed: false, boundLabels: [] };
    } finally {
      if (!devicesInput) activeReconcilePromise = null;
    }
  };

  if (!devicesInput) {
    activeReconcilePromise = run();
    return activeReconcilePromise;
  }
  return run();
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
  const cleanPort = port > 0 && port <= 65535 ? Math.floor(Number(port)) : 9100;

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
      return { printers: [], subnets: [] };
    } catch (err: any) {
      console.warn('[Thermal Bridge] Tauri scan_lan_printers error:', err);
      if (!getLocalPrintBridgeUrl()) {
        throw new Error(typeof err === 'string' ? err : err?.message || 'Could not scan LAN printers from desktop app.');
      }
    }
  }

  if (typeof window !== 'undefined') {
    const bridgeBase = getLocalPrintBridgeUrl();
    const scanUrl = bridgeBase
      ? `${bridgeBase}/api/hardware/scan-lan?port=${cleanPort}&_t=${Date.now()}`
      : `/api/hardware/scan-lan?port=${cleanPort}&_t=${Date.now()}`;
    const res = await fetchWithTimeout(scanUrl, {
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
  const cleanPort = Math.max(1, Math.min(65535, Math.floor(Number(port) || 9100)));

  // 1. Try Tauri native socket
  if (isTauriEnvironment()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('test_network_printer', { ip: cleanIp, port: cleanPort });
      return { success: true, message: `Connected successfully to Printer at ${cleanIp}:${cleanPort}` };
    } catch (err: any) {
      const msg = typeof err === 'string' ? err : err?.message || `Could not connect to ${cleanIp}:${cleanPort}`;
      if (!getLocalPrintBridgeUrl()) {
        return { success: false, message: msg };
      }
    }
  }

  // 2. Localhost Next.js Socket Test
  try {
    const bridgeBase = getLocalPrintBridgeUrl();
    const pingUrl = bridgeBase ? `${bridgeBase}/api/hardware/ping` : '/api/hardware/ping';
    const res = await fetchWithTimeout(pingUrl, {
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
    const ip = (device.ip || '127.0.0.1').trim();
    const port = Math.max(1, Math.min(65535, Math.floor(Number(device.port) || 9100)));
    return testNetworkPrinter(ip, port);
  }
  if (device.type === 'BLUETOOTH') {
    if (isTauriEnvironment()) {
      if (device.serialPort) {
        const ports = await getSerialComPorts();
        const found = ports.some((p) => p.port.toUpperCase() === device.serialPort?.trim().toUpperCase());
        return found
          ? { success: true, message: `Bluetooth COM port ${device.serialPort} is ready` }
          : { success: false, message: `Serial port ${device.serialPort} not active. Power on Bluetooth printer and pair in Windows.` };
      }
      if (device.windowsPrinterName) {
        const installed = await getInstalledPrinters();
        const found = installed.some((p) => p.toLowerCase().includes(device.windowsPrinterName!.toLowerCase()));
        return found
          ? { success: true, message: `Bluetooth Windows driver "${device.windowsPrinterName}" ready` }
          : { success: false, message: `Driver "${device.windowsPrinterName}" not found in Windows printers.` };
      }
      return { success: false, message: 'Select a Bluetooth COM Port or Windows Printer driver in Settings.' };
    }
    const key = (device.bluetoothName || device.name || 'bluetooth').toLowerCase();
    const paired = bluetoothCharCache.has(key) || bluetoothCharCache.size > 0;
    return paired
      ? { success: true, message: `BLE Bluetooth device "${device.bluetoothName || device.name}" paired` }
      : { success: false, message: 'Click Pair BLE Printer in Settings first.' };
  }

  // USB: check COM port or Windows driver on this PC
  if (device.serialPort && device.serialPort.trim()) {
    const ports = await getSerialComPorts();
    const found = ports.some((p) => p.port.toUpperCase() === device.serialPort?.trim().toUpperCase());
    return found
      ? { success: true, message: `USB Serial COM port ${device.serialPort} is ready` }
      : { success: false, message: `USB COM port ${device.serialPort} is not active. Check USB cable and power.` };
  }

  const installed = await getInstalledPrinters();
  const target = device.windowsPrinterName || '';
  if (isVirtualWindowsPrinter(target)) {
    return {
      success: false,
      message: `"${target}" is a Windows virtual document printer (not an ESC/POS thermal printer). Select your USB POS printer driver.`,
    };
  }
  const physical = sortPrintersThermalFirst(installed).filter((p) => !isVirtualWindowsPrinter(p));
  if (!target) {
    if (physical.length > 0) {
      return { success: true, message: `Physical USB printer detected ("${physical[0]}")` };
    }
    return {
      success: false,
      message: isTauriEnvironment()
        ? `No physical USB thermal printer detected in Windows. Install its driver (or Generic / Text Only on USB001) and click Scan USB.`
        : `USB printer detection requires TableTapy Desktop (.exe) or configuring a Local Print Bridge URL in Settings.`,
    };
  }
  const matched = findMatchingInstalledPrinter(target, installed);
  if (matched) {
    return { success: true, message: `Connected to Windows printer driver "${matched}"` };
  }
  if (physical.length === 1) {
    return { success: true, message: `Fallback physical USB printer ready ("${physical[0]}") — click Scan USB to update binding.` };
  }
  return { success: false, message: `Printer "${target}" not found on this PC. Click Scan USB in Settings.` };
}

/** Check if at least one enabled Kitchen KOT printer is configured */
export function hasConfiguredKotPrinter(): boolean {
  const devices = getStoredPrinterDevices();
  return devices.some(d => d.enabled && d.roles.includes('KOT'));
}

function isSpoolerRawRejection(errMsg: string): boolean {
  const lower = errMsg.toLowerCase();
  return (
    lower.includes('writeprinter') ||
    lower.includes('startdocprinter') ||
    lower.includes('startpageprinter') ||
    lower.includes('rejected raw') ||
    lower.includes('datatype') ||
    lower.includes('1804')
  );
}

async function printViaTauriWinSpoolWithFallback(
  invoke: <T = any>(cmd: string, args?: Record<string, any>) => Promise<T>,
  deviceName: string,
  winName: string,
  gdiMode: boolean,
  rawBytes: number[],
  plainText: string,
  paperWidth: '80MM' | '58MM',
  totalCopies: number
): Promise<void> {
  if (gdiMode) {
    await invoke('print_gdi_text', {
      printerName: winName,
      plainText,
      paperWidth,
      copies: totalCopies,
    });
    return;
  }

  try {
    await invoke('print_raw_escpos', {
      printerName: winName,
      data: rawBytes,
      copies: totalCopies,
    });
  } catch (rawErr: any) {
    const rawMsg = typeof rawErr === 'string' ? rawErr : rawErr?.message || '';
    if (isSpoolerRawRejection(rawMsg)) {
      console.warn(`[Thermal Bridge] RAW rejected by "${deviceName}", falling back natively to Windows GDI...`);
      await invoke('print_gdi_text', {
        printerName: winName,
        plainText,
        paperWidth,
        copies: totalCopies,
      });
      return;
    }
    throw rawErr;
  }
}

/**
 * Low-level single device print attempt (uses unified escposBuilder.ts for both Tauri & Web API).
 */
async function attemptPrintOnce(
  payloadChit: ThermalPrintChitData,
  device: PrinterDevice,
  totalCopies: number
): Promise<{ success: boolean; error?: string; transient?: boolean }> {
  const plainText = buildPlainTextSlip(payloadChit);
  const paperWidth = payloadChit.paperWidth || device.paperWidth || '80MM';

  // 0. Bluetooth Printing:
  //    - Windows Tauri Desktop: native COM serial port (SPP) or Bluetooth Windows Spooler driver
  //    - Browser (Chrome/Android): Web Bluetooth GATT
  if (device.type === 'BLUETOOTH') {
    const rawBytes = buildEscposByteArray(payloadChit);
    if (isTauriEnvironment()) {
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        if (device.serialPort && device.serialPort.trim()) {
          await invoke('print_serial_escpos', {
            portName: device.serialPort.trim().toUpperCase(),
            baudRate: Math.max(1200, Math.floor(Number(device.baudRate) || 9600)),
            data: rawBytes,
            copies: totalCopies,
          });
          return { success: true };
        }
        if (device.windowsPrinterName && device.windowsPrinterName.trim()) {
          await printViaTauriWinSpoolWithFallback(
            invoke,
            device.name,
            device.windowsPrinterName.trim(),
            Boolean(device.gdiMode),
            rawBytes,
            plainText,
            paperWidth,
            totalCopies
          );
          return { success: true };
        }
        return {
          success: false,
          error: `Bluetooth printer "${device.name}" needs a COM Port (e.g. COM4) or Windows Printer Driver selected in Settings -> POS & Hardware.`,
          transient: false,
        };
      } catch (err: any) {
        const msg = typeof err === 'string' ? err : err?.message || `Bluetooth print failed for ${device.name}`;
        return { success: false, error: msg, transient: true };
      }
    }

    const btRes = await printEscposViaBluetooth(
      device.bluetoothName || device.name || 'Bluetooth Printer',
      rawBytes,
      totalCopies
    );
    return { ...btRes, transient: false };
  }

  // 1. Native Desktop Tauri Engine (handles COM Serial USB, RAW ESC/POS, automatic GDI fallback, and Network TCP natively)
  if (isTauriEnvironment()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');

      if (device.type === 'NETWORK') {
        const ip = (device.ip || '127.0.0.1').trim();
        const port = Math.max(1, Math.min(65535, Math.floor(Number(device.port) || 9100)));
        const rawBytes = buildEscposByteArray(payloadChit);
        await invoke('print_network_escpos', {
          ip,
          port,
          data: rawBytes,
          copies: totalCopies,
        });
        return { success: true };
      }

      const rawBytes = buildEscposByteArray(payloadChit);
      if (device.serialPort && device.serialPort.trim()) {
        await invoke('print_serial_escpos', {
          portName: device.serialPort.trim().toUpperCase(),
          baudRate: Math.max(1200, Math.floor(Number(device.baudRate) || 9600)),
          data: rawBytes,
          copies: totalCopies,
        });
        return { success: true };
      }

      const winName = (device.windowsPrinterName || '').trim();
      await printViaTauriWinSpoolWithFallback(
        invoke,
        device.name,
        winName,
        Boolean(device.gdiMode),
        rawBytes,
        plainText,
        paperWidth,
        totalCopies
      );
      return { success: true };
    } catch (err: any) {
      const msg = typeof err === 'string' ? err : err?.message || `Desktop print error for ${device.name}`;
      console.warn(`[Thermal Bridge] Tauri print error for "${device.name}":`, msg);
      if (!getLocalPrintBridgeUrl()) {
        return { success: false, error: msg, transient: true };
      }
    }
  }

  // 2. Next.js Localhost Hardware API (or configured Local Print Bridge URL from cloud browser)
  try {
    const bridgeBase = getLocalPrintBridgeUrl();
    const printEndpoint = bridgeBase ? `${bridgeBase}/api/hardware/print` : '/api/hardware/print';
    const networkConfig =
      device.type === 'NETWORK'
        ? {
            ip: (device.ip || '127.0.0.1').trim(),
            port: Math.max(1, Math.min(65535, Math.floor(Number(device.port) || 9100))),
          }
        : undefined;

    const res = await fetchWithTimeout(
      printEndpoint,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chit: payloadChit,
          plainText,
          gdiMode: Boolean(device.type === 'USB' && device.gdiMode),
          printerName: device.windowsPrinterName || '',
          network: networkConfig,
          copies: totalCopies,
        }),
      },
      5500
    );

    const data = await res.json();
    if (data.success) {
      return { success: true };
    }
    return {
      success: false,
      error: data.error || `Failed printing to ${device.name}`,
      transient: res.status >= 500,
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || `Print dispatch failed for ${device.name}`,
      transient: true,
    };
  }
}

/**
 * Low-level single device print execution (serialized per physical endpoint, with 1x transient retry).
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

    const first = await attemptPrintOnce(payloadChit, device, totalCopies);
    if (first.success) return { success: true };

    // Immediate 1x retry after 300ms for Wi-Fi/LAN packet blips or brief spooler contention
    if (first.transient !== false) {
      await new Promise((r) => setTimeout(r, 300));
      const second = await attemptPrintOnce(payloadChit, device, totalCopies);
      if (second.success) return { success: true };
      return { success: false, error: second.error || first.error };
    }

    return { success: false, error: first.error };
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// PERSISTENT PRINT-RETRY QUEUE (Survives Page Reloads & Wi-Fi Printer Reboots)
// ─────────────────────────────────────────────────────────────────────────────
const PENDING_PRINT_QUEUE_KEY = 'tabletapy_pending_print_jobs';
const MAX_PENDING_PRINT_JOBS = 25;
const MAX_PRINT_JOB_AGE_MS = 2 * 60 * 60 * 1000; // 2 hours

export interface PendingPrintJob {
  id: string;
  chit: ThermalPrintChitData;
  device: PrinterDevice;
  copies: number;
  attempts: number;
  maxAttempts: number;
  lastError: string;
  createdAt: number;
  nextRetryAt: number;
}

function writePendingPrintJobs(jobs: PendingPrintJob[]): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(PENDING_PRINT_QUEUE_KEY, JSON.stringify(jobs.slice(0, MAX_PENDING_PRINT_JOBS)));
    window.dispatchEvent(
      new CustomEvent('tabletapy_print_queue_updated', {
        detail: { count: jobs.length, jobs },
      })
    );
  } catch {}
}

export function getPendingPrintJobs(): PendingPrintJob[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(PENDING_PRINT_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    return parsed.filter(
      (j: any) => j && j.chit && j.device && now - Number(j.createdAt || 0) < MAX_PRINT_JOB_AGE_MS
    );
  } catch {
    return [];
  }
}

export function removePendingPrintJob(jobId: string): void {
  const remaining = getPendingPrintJobs().filter((j) => j.id !== jobId);
  writePendingPrintJobs(remaining);
}

export function clearPendingPrintJobs(): void {
  writePendingPrintJobs([]);
}

export function enqueuePendingPrintJob(
  chit: ThermalPrintChitData,
  device: PrinterDevice,
  copies: number,
  lastError: string
): void {
  if (typeof window === 'undefined') return;
  if (device.type === 'USB' && isVirtualWindowsPrinter(device.windowsPrinterName)) return;

  const current = getPendingPrintJobs();
  const signature = `${device.id}|${chit.type}|${chit.tableName || ''}|${chit.orderNumber || ''}|${(chit.items || []).length}`;
  const duplicate = current.some(
    (j) =>
      `${j.device.id}|${j.chit.type}|${j.chit.tableName || ''}|${j.chit.orderNumber || ''}|${(j.chit.items || []).length}` === signature &&
      Date.now() - j.createdAt < 5000
  );
  if (duplicate) return;

  const job: PendingPrintJob = {
    id: `pq_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    chit,
    device,
    copies: Math.min(5, Math.max(1, copies || 1)),
    attempts: 1,
    maxAttempts: 6,
    lastError,
    createdAt: Date.now(),
    nextRetryAt: Date.now() + 12000,
  };
  writePendingPrintJobs([job, ...current]);
}

let isDrainingPrintQueue = false;
let printQueueListenersAttached = false;
let printQueueInterval: any = null;

export async function drainPendingPrintJobs(forceAll: boolean = false): Promise<{ printed: number; remaining: number }> {
  if (typeof window === 'undefined' || isDrainingPrintQueue) {
    return { printed: 0, remaining: getPendingPrintJobs().length };
  }
  const jobs = getPendingPrintJobs();
  if (jobs.length === 0) return { printed: 0, remaining: 0 };

  isDrainingPrintQueue = true;
  let printed = 0;
  const nextJobs: PendingPrintJob[] = [];
  const now = Date.now();

  try {
    for (const job of jobs) {
      if (!forceAll && job.nextRetryAt > now) {
        nextJobs.push(job);
        continue;
      }

      const res = await executePrintToDevice(job.chit, job.device, job.copies);
      if (res.success) {
        printed++;
        continue;
      }

      const nextAttempts = (job.attempts || 1) + 1;
      if (nextAttempts < (job.maxAttempts || 6)) {
        nextJobs.push({
          ...job,
          attempts: nextAttempts,
          lastError: res.error || job.lastError,
          nextRetryAt: Date.now() + nextAttempts * 15000,
        });
      }
    }
    writePendingPrintJobs(nextJobs);
    return { printed, remaining: nextJobs.length };
  } finally {
    isDrainingPrintQueue = false;
  }
}

export function startPrintQueueAutoDrain(): () => void {
  if (typeof window === 'undefined') return () => {};
  if (printQueueListenersAttached) return () => {};
  printQueueListenersAttached = true;

  const trigger = () => {
    if (getPendingPrintJobs().length > 0) {
      void drainPendingPrintJobs(false);
    }
  };

  window.addEventListener('online', trigger);
  window.addEventListener('focus', trigger);
  printQueueInterval = setInterval(trigger, 15000);
  setTimeout(trigger, 2000);

  return () => {
    window.removeEventListener('online', trigger);
    window.removeEventListener('focus', trigger);
    if (printQueueInterval) {
      clearInterval(printQueueInterval);
      printQueueInterval = null;
    }
    printQueueListenersAttached = false;
  };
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
    allowDesktopDialogFallback?: boolean;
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
        targetDevices.map(async (dev) => {
          const res = await executePrintToDevice(chit, dev, totalCopies);
          if (!res.success) {
            enqueuePendingPrintJob(chit, dev, totalCopies, res.error || 'Printer unreachable');
          }
          return res;
        })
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
        kotDevices.map(async (dev) => {
          const res = await executePrintToDevice(chit, dev, 1);
          if (!res.success) {
            enqueuePendingPrintJob(chit, dev, 1, res.error || 'Kitchen KOT printer unreachable');
          }
          return res;
        })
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
        if (!fallbackRes.success) {
          enqueuePendingPrintJob(
            fallbackChit,
            primaryKotDevice,
            1,
            fallbackRes.error || `${device.name} & failover offline`
          );
        }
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

    const allowDesktopBackup =
      options?.allowDesktopDialogFallback === true ||
      (chit.type !== 'KOT' &&
        typeof window !== 'undefined' &&
        localStorage.getItem('tabletapy_desktop_dialog_fallback') === 'true');

    if (options?.fallbackCallback && (!isTauriEnvironment() || allowDesktopBackup)) {
      options.fallbackCallback();
      return { success: true, method: 'web_fallback' };
    }

    return { success: false, method: 'failed', error: err?.message || 'Printing failed' };
  }
}
