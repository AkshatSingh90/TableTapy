"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import { 
  Receipt, 
  CreditCard, 
  Sparkles, 
  Check, 
  Loader2, 
  Percent, 
  Wine, 
  Store, 
  Printer,
  ShieldCheck,
  KeyRound,
  UserCheck,
  Smartphone,
  Monitor,
  Info,
  CheckCircle2,
  RefreshCw,
  Wifi,
  WifiOff,
  Volume2,
  AlertCircle,
  ChefHat,
  CheckCircle,
  Radio,
  Plus,
  Trash2,
  Edit3,
  Cable,
  Tag,
  X,
  Sliders,
  Layers,
  Eye,
  EyeOff,
  QrCode,
  ArrowRight,
  MapPin,
  Crosshair,
  Navigation,
  ExternalLink
} from "lucide-react";
import Link from "next/link";
import { createClient } from "@/utils/supabase/client";
import { LocalSqliteStore, getCanonicalRestaurantId } from "@/lib/localSqliteStore";
import { SyncBus } from "@/utils/syncBus";
import { OfflineSyncEngine } from "@/lib/offlineSyncEngine";
import { showDashboardAlert } from "@/utils/toastAlert";
import {
  fetchAdminPinFromCloud,
  lockAdminPinSession,
  saveAdminPinCloudAndLocal,
} from "@/utils/roleAccess";
import { 
  getInstalledPrinters, 
  isTauriEnvironment, 
  testNetworkPrinter, 
  testPrintBillingPrinter, 
  testPrintKitchenPrinter,
  PrinterDevice,
  DiscoveredLanPrinter,
  discoverLanPrinters,
  getStoredPrinterDevices,
  saveStoredPrinterDevices,
  savePrinterDevicesToCloud,
  syncPrinterDevicesFromCloud,
  testPrintSpecificDevice,
  testPingSpecificDevice,
  isVirtualWindowsPrinter,
  findMatchingInstalledPrinter,
  reconcilePrinterDevicesWithInstalled,
  pairBluetoothThermalPrinter,
  getLocalPrintBridgeUrl,
  setLocalPrintBridgeUrl,
  getSerialComPorts,
  SerialPortInfo
} from "@/lib/thermalPrinterBridge";
import { getLanHubUrl, setLanHubUrl, getTauriLanHubInfo } from "@/lib/lanSyncRelay";
import { 
  TaxSettings, 
  DEFAULT_TAX_SETTINGS, 
  RestaurantConfig,
  DEFAULT_RESTAURANT_CONFIG,
  parseConfigFromRestaurant,
  getStoredRestaurantConfig,
  saveRestaurantConfig,
  calculateBillTaxes 
} from "@/utils/tax";
import { validateGstin } from "@/utils/gstCompliance";
import {
  GEO_RADIUS_PRESETS,
  GeoFenceActionMode,
  GeoFenceRadiusMeters,
  captureBrowserLocation,
  normalizeGeoActionMode,
  normalizeGeoRadiusMeters,
  parseCoordinatesInput,
  sanitizeCoordinate,
} from "@/utils/venueGeolocation";

export default function SettingsPage() {
  const supabase = createClient();
  const [activeTab, setActiveTab] = useState<'TAXES' | 'SECURITY' | 'HARDWARE' | 'BRAND'>('TAXES');
  
  // General & Brand Settings
  const [primaryColor, setPrimaryColor] = useState('#E46254');
  const [restaurantName, setRestaurantName] = useState('The Daily Café');
  const [restaurantSlug, setRestaurantSlug] = useState('dailycafe');
  const [upiId, setUpiId] = useState('');
  const [restaurantId, setRestaurantId] = useState<string>('');
  const [phone, setPhone] = useState('');
  
  // QR Menu Order Security Mode: 'PIN_DIRECT_FIRE' vs 'OPEN_STAFF_APPROVAL'
  const [qrOrderMode, setQrOrderMode] = useState<'PIN_DIRECT_FIRE' | 'OPEN_STAFF_APPROVAL'>('PIN_DIRECT_FIRE');
  const [qrApprovalScope, setQrApprovalScope] = useState<'FIRST_ORDER_ONLY' | 'EVERY_ORDER'>('FIRST_ORDER_ONLY');

  // Venue Geolocation Guard
  const [geoFenceEnabled, setGeoFenceEnabled] = useState<boolean>(false);
  const [geoFenceLat, setGeoFenceLat] = useState<string>('');
  const [geoFenceLng, setGeoFenceLng] = useState<string>('');
  const [geoFenceRadiusMeters, setGeoFenceRadiusMeters] = useState<GeoFenceRadiusMeters>(80);
  const [geoFenceAction, setGeoFenceAction] = useState<GeoFenceActionMode>('SMART_CONFIRM');
  const [geoFenceAddress, setGeoFenceAddress] = useState<string>('');
  const [geoPasteInput, setGeoPasteInput] = useState<string>('');
  const [locatingVenue, setLocatingVenue] = useState<boolean>(false);
  const [geoPinFeedback, setGeoPinFeedback] = useState<{ type: 'success' | 'warning' | 'error'; message: string } | null>(null);

  // Billing & Settlement Mode: 'STAFF_ASSISTED' or 'SELF_PAY'
  const [billingMode, setBillingMode] = useState<'STAFF_ASSISTED' | 'SELF_PAY'>('STAFF_ASSISTED');

  // Hardware & Printing
  const [paperWidth, setPaperWidth] = useState<'80MM' | '58MM'>('80MM');
  const [printCopies, setPrintCopies] = useState<1 | 2>(1);
  const [autoPrintOnSettle, setAutoPrintOnSettle] = useState(false);
  const [kitchenRoutingMode, setKitchenRoutingMode] = useState<'KOT_ONLY' | 'KDS_ONLY' | 'BOTH'>('BOTH');
  const [dineInSettleMode, setDineInSettleMode] = useState<'ONE_CLICK_FREE' | 'TWO_STEP_HOLD'>('ONE_CLICK_FREE');
  const [takeawayFlowMode, setTakeawayFlowMode] = useState<'EXPRESS' | 'PICKUP_QUEUE'>('EXPRESS');
  const [takeawayTokenStart, setTakeawayTokenStart] = useState<1 | 101>(1);
  const [autoPrintTakeawayKot, setAutoPrintTakeawayKot] = useState(true);
  const [takeawayPackagingMode, setTakeawayPackagingMode] = useState<'FLAT' | 'PER_ITEM'>('FLAT');
  const [takeawayBagPrice, setTakeawayBagPrice] = useState<number>(5);
  const [takeawayBoxPrice, setTakeawayBoxPrice] = useState<number>(15);
  const [shiftRequireOpen, setShiftRequireOpen] = useState<boolean>(false);
  const [shiftBlindClose, setShiftBlindClose] = useState<boolean>(true);
  const [shiftDefaultFloat, setShiftDefaultFloat] = useState<number>(1500);
  const [defaultPosMode, setDefaultPosMode] = useState<'DINE_IN' | 'TAKEAWAY'>('DINE_IN');
  
  // Thermal Hardware & KOT Configuration
  const [installedPrinters, setInstalledPrinters] = useState<string[]>([]);
  const [serialPorts, setSerialPorts] = useState<SerialPortInfo[]>([]);
  const [loadingPrinters, setLoadingPrinters] = useState(false);
  const [selectedPrinter, setSelectedPrinter] = useState<string>('');
  const [kotPrinterType, setKotPrinterType] = useState<'same' | 'windows' | 'network'>('same');
  const [kotPrinterName, setKotPrinterName] = useState<string>('');
  const [kotPrinterIp, setKotPrinterIp] = useState<string>('192.168.1.200');
  const [kotPrinterPort, setKotPrinterPort] = useState<number>(9100);
  const [autoKotPrint, setAutoKotPrint] = useState<boolean>(true);
  const [testingBill, setTestingBill] = useState(false);
  const [testingKot, setTestingKot] = useState(false);
  const [testingPing, setTestingPing] = useState(false);
  const [printerFeedback, setPrinterFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [isDesktopApp, setIsDesktopApp] = useState(false);
  const [isLoopbackOrigin, setIsLoopbackOrigin] = useState(true);
  const [desktopDialogFallback, setDesktopDialogFallback] = useState(false);

  // Multi-Printer Station Manager State
  const [printerDevices, setPrinterDevices] = useState<PrinterDevice[]>([]);
  const [isPrinterModalOpen, setIsPrinterModalOpen] = useState(false);
  const [editingDeviceId, setEditingDeviceId] = useState<string | null>(null);
  const [deviceTestingId, setDeviceTestingId] = useState<string | null>(null);
  const [devicePingingId, setDevicePingingId] = useState<string | null>(null);
  const [modalPingResult, setModalPingResult] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [scanningLan, setScanningLan] = useState(false);
  const [lanPrintersFound, setLanPrintersFound] = useState<DiscoveredLanPrinter[] | null>(null);
  const [lanScanSubnets, setLanScanSubnets] = useState<string[]>([]);
  const [showLanBanner, setShowLanBanner] = useState(false);
  const [showUsbBanner, setShowUsbBanner] = useState(false);
  const [availableCategories, setAvailableCategories] = useState<string[]>([
    'Starters', 'Main Course', 'Beverages', 'Bar', 'Drinks', 'Desserts', 'Breads & Tandoor', 'Chinese', 'Continental', 'Snacks'
  ]);
  const [customCategoryInput, setCustomCategoryInput] = useState('');
  const [modalForm, setModalForm] = useState<{
    id: string;
    name: string;
    type: 'USB' | 'NETWORK' | 'BLUETOOTH';
    windowsPrinterName: string;
    ip: string;
    port: number;
    bluetoothName?: string;
    serialPort?: string;
    baudRate?: number;
    roles: Array<'BILL' | 'KOT' | 'TOKEN'>;
    routeAllCategories: boolean;
    categories: string[];
    paperWidth: '80MM' | '58MM';
    enabled: boolean;
    isDefaultBill: boolean;
    isDefaultKot: boolean;
    gdiMode?: boolean;
  }>({
    id: '',
    name: '',
    type: 'NETWORK',
    windowsPrinterName: '',
    ip: '127.0.0.1',
    port: 9100,
    bluetoothName: '',
    serialPort: '',
    baudRate: 9600,
    roles: ['KOT'],
    routeAllCategories: true,
    categories: [],
    paperWidth: '80MM',
    enabled: true,
    isDefaultBill: false,
    isDefaultKot: true,
  });
  const [localBridgeInput, setLocalBridgeInput] = useState('');
  const [lanHubInput, setLanHubInput] = useState('');
  const [embeddedLanHubUrl, setEmbeddedLanHubUrl] = useState('');
  const [pairingBt, setPairingBt] = useState(false);

  // Tax & Receipt Settings
  const [taxSettings, setTaxSettings] = useState<TaxSettings>(DEFAULT_TAX_SETTINGS);

  // Admin Page Lock PIN State
  const [adminPinCurrent, setAdminPinCurrent] = useState('');
  const [adminPinDraft, setAdminPinDraft] = useState('');
  const [showAdminPinDraft, setShowAdminPinDraft] = useState(false);
  const [savingAdminPin, setSavingAdminPin] = useState(false);

  const [saving, setSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const isLoadedRef = useRef(false);

  const applyGeoFromConfig = (cfg: RestaurantConfig) => {
    setGeoFenceEnabled(Boolean(cfg.geoFenceEnabled));
    setGeoFenceLat(typeof cfg.geoFenceLat === 'number' ? String(cfg.geoFenceLat) : '');
    setGeoFenceLng(typeof cfg.geoFenceLng === 'number' ? String(cfg.geoFenceLng) : '');
    setGeoFenceRadiusMeters(normalizeGeoRadiusMeters(cfg.geoFenceRadiusMeters));
    setGeoFenceAction(normalizeGeoActionMode(cfg.geoFenceAction));
    setGeoFenceAddress(cfg.geoFenceAddress || '');
  };

  useEffect(() => {
    if (isLoadedRef.current) return;

    async function loadSettings() {
      try {
        const { data: { user } } = await supabase.auth.getUser().catch(() => ({ data: { user: null } }));
        let restId =
          (await getCanonicalRestaurantId(supabase)) ||
          user?.user_metadata?.restaurant_id ||
          undefined;

        if (!restId && typeof window !== "undefined") {
          restId = localStorage.getItem("tabletapy_restaurant_id") || undefined;
        }

        if (!restId && user?.id) {
          restId = user.id;
        }

        if (restId) {
          setRestaurantId(restId);
          if (typeof window !== "undefined") {
            localStorage.setItem("tabletapy_restaurant_id", restId);
          }
          fetchAdminPinFromCloud(supabase, restId).then((pin) => {
            if (pin) setAdminPinCurrent(pin);
          }).catch(() => {});
          let loadedFromCloud = false;
          const { data: rest } = await supabase.from('restaurants').select('*').eq('id', restId).single();
          if (rest) {
            if (rest.name) setRestaurantName(rest.name);
            if (rest.slug) setRestaurantSlug(rest.slug);
            if (rest.primary_color) setPrimaryColor(rest.primary_color);
            if (rest.phone) setPhone(rest.phone);

            // Populate settings from Supabase if present
            if (rest.bg_image) {
              let hasCloudConfig = false;
              let parsedBg: any = null;
              try {
                parsedBg = typeof rest.bg_image === 'string' ? JSON.parse(rest.bg_image) : rest.bg_image;
                if (
                  parsedBg &&
                  (parsedBg.taxSettings ||
                    parsedBg.gstType ||
                    parsedBg.qrOrderMode ||
                    typeof parsedBg.geoFenceEnabled === 'boolean')
                ) {
                  hasCloudConfig = true;
                }
                if (parsedBg?.upiId) {
                  setUpiId(parsedBg.upiId);
                } else if (parsedBg?.taxSettings?.upiId) {
                  setUpiId(parsedBg.taxSettings.upiId);
                }
              } catch {}

              const cloudConfig = parseConfigFromRestaurant(rest);
              if (hasCloudConfig) {
                loadedFromCloud = true;
                setTaxSettings(cloudConfig.taxSettings);
                setQrOrderMode(cloudConfig.qrOrderMode);
                setQrApprovalScope(cloudConfig.qrApprovalScope === 'EVERY_ORDER' ? 'EVERY_ORDER' : 'FIRST_ORDER_ONLY');
                setBillingMode(cloudConfig.billingMode);
                setPaperWidth(cloudConfig.paperWidth);
                setPrintCopies(cloudConfig.printCopies);
                setAutoPrintOnSettle(cloudConfig.autoPrintOnSettle);
                setKitchenRoutingMode(cloudConfig.kitchenRoutingMode || 'BOTH');
                setDineInSettleMode(cloudConfig.dineInSettleMode === 'TWO_STEP_HOLD' ? 'TWO_STEP_HOLD' : 'ONE_CLICK_FREE');
                setTakeawayFlowMode(cloudConfig.takeawayFlowMode || 'EXPRESS');
                setTakeawayTokenStart(cloudConfig.takeawayTokenStart === 101 ? 101 : 1);
                setAutoPrintTakeawayKot(cloudConfig.autoPrintTakeawayKot !== false);
                setTakeawayPackagingMode(cloudConfig.takeawayPackagingMode === 'PER_ITEM' ? 'PER_ITEM' : 'FLAT');
                setTakeawayBagPrice(typeof cloudConfig.takeawayBagPrice === 'number' ? cloudConfig.takeawayBagPrice : 5);
                setTakeawayBoxPrice(typeof cloudConfig.takeawayBoxPrice === 'number' ? cloudConfig.takeawayBoxPrice : 15);
                setShiftRequireOpen(Boolean(cloudConfig.shiftRequireOpen));
                setShiftBlindClose(cloudConfig.shiftBlindClose !== false);
                setShiftDefaultFloat(typeof cloudConfig.shiftDefaultFloat === 'number' ? cloudConfig.shiftDefaultFloat : 1500);
                setDefaultPosMode(cloudConfig.defaultPosMode === 'TAKEAWAY' ? 'TAKEAWAY' : 'DINE_IN');
                applyGeoFromConfig(cloudConfig);
                saveRestaurantConfig(cloudConfig, restId);
                if (parsedBg?.printerSettings) {
                  const ps = parsedBg.printerSettings;
                  if (ps.selectedPrinter) setSelectedPrinter(ps.selectedPrinter);
                  if (ps.kotPrinterType) setKotPrinterType(ps.kotPrinterType);
                  if (ps.kotPrinterName) setKotPrinterName(ps.kotPrinterName);
                  if (ps.kotPrinterIp) setKotPrinterIp(ps.kotPrinterIp);
                  if (ps.kotPrinterPort) setKotPrinterPort(ps.kotPrinterPort);
                  if (typeof ps.autoKotPrint === 'boolean') setAutoKotPrint(ps.autoKotPrint);
                  if (typeof ps.autoPrintTakeawayKot === 'boolean') setAutoPrintTakeawayKot(ps.autoPrintTakeawayKot);
                  if (
                    typeof window !== 'undefined' &&
                    Array.isArray(ps.printerDevices) &&
                    ps.printerDevices.length > 0
                  ) {
                    const localRaw = localStorage.getItem('tabletapy_printer_devices');
                    const localTs = localStorage.getItem('tabletapy_printer_devices_updated_at') || '';
                    const cloudTs = String(ps.printerDevicesUpdatedAt || '');
                    if (!localRaw || (cloudTs && (!localTs || cloudTs > localTs))) {
                      saveStoredPrinterDevices(ps.printerDevices, cloudTs || new Date().toISOString());
                      setPrinterDevices(ps.printerDevices);
                    }
                  }
                }
              }
            }
          }

          // Fallback to local stored config only when cloud config isn't present
          if (!loadedFromCloud) {
            const localConfig = getStoredRestaurantConfig(restId);
            setTaxSettings(localConfig.taxSettings);
            setQrOrderMode(localConfig.qrOrderMode);
            setQrApprovalScope(localConfig.qrApprovalScope === 'EVERY_ORDER' ? 'EVERY_ORDER' : 'FIRST_ORDER_ONLY');
            setBillingMode(localConfig.billingMode);
            setPaperWidth(localConfig.paperWidth);
            setPrintCopies(localConfig.printCopies);
            setAutoPrintOnSettle(localConfig.autoPrintOnSettle);
            setKitchenRoutingMode(localConfig.kitchenRoutingMode || 'BOTH');
            setDineInSettleMode(localConfig.dineInSettleMode === 'TWO_STEP_HOLD' ? 'TWO_STEP_HOLD' : 'ONE_CLICK_FREE');
            setTakeawayFlowMode(localConfig.takeawayFlowMode || 'EXPRESS');
            setTakeawayTokenStart(localConfig.takeawayTokenStart === 101 ? 101 : 1);
            setAutoPrintTakeawayKot(localConfig.autoPrintTakeawayKot !== false);
            setTakeawayPackagingMode(localConfig.takeawayPackagingMode === 'PER_ITEM' ? 'PER_ITEM' : 'FLAT');
            setTakeawayBagPrice(typeof localConfig.takeawayBagPrice === 'number' ? localConfig.takeawayBagPrice : 5);
            setTakeawayBoxPrice(typeof localConfig.takeawayBoxPrice === 'number' ? localConfig.takeawayBoxPrice : 15);
            setShiftRequireOpen(Boolean(localConfig.shiftRequireOpen));
            setShiftBlindClose(localConfig.shiftBlindClose !== false);
            setShiftDefaultFloat(typeof localConfig.shiftDefaultFloat === 'number' ? localConfig.shiftDefaultFloat : 1500);
            setDefaultPosMode(localConfig.defaultPosMode === 'TAKEAWAY' ? 'TAKEAWAY' : 'DINE_IN');
            applyGeoFromConfig(localConfig);
          }
          isLoadedRef.current = true;
        } else {
          const genericConfig = getStoredRestaurantConfig();
          setTaxSettings(genericConfig.taxSettings);
          setQrOrderMode(genericConfig.qrOrderMode);
          setQrApprovalScope(genericConfig.qrApprovalScope === 'EVERY_ORDER' ? 'EVERY_ORDER' : 'FIRST_ORDER_ONLY');
          setBillingMode(genericConfig.billingMode);
          setPaperWidth(genericConfig.paperWidth);
          setPrintCopies(genericConfig.printCopies);
          setAutoPrintOnSettle(genericConfig.autoPrintOnSettle);
          setKitchenRoutingMode(genericConfig.kitchenRoutingMode || 'BOTH');
          setDineInSettleMode(genericConfig.dineInSettleMode === 'TWO_STEP_HOLD' ? 'TWO_STEP_HOLD' : 'ONE_CLICK_FREE');
          setTakeawayFlowMode(genericConfig.takeawayFlowMode || 'EXPRESS');
          setTakeawayTokenStart(genericConfig.takeawayTokenStart === 101 ? 101 : 1);
          setAutoPrintTakeawayKot(genericConfig.autoPrintTakeawayKot !== false);
          setTakeawayPackagingMode(genericConfig.takeawayPackagingMode === 'PER_ITEM' ? 'PER_ITEM' : 'FLAT');
          setTakeawayBagPrice(typeof genericConfig.takeawayBagPrice === 'number' ? genericConfig.takeawayBagPrice : 5);
          setTakeawayBoxPrice(typeof genericConfig.takeawayBoxPrice === 'number' ? genericConfig.takeawayBoxPrice : 15);
          setShiftRequireOpen(Boolean(genericConfig.shiftRequireOpen));
          setShiftBlindClose(genericConfig.shiftBlindClose !== false);
          setShiftDefaultFloat(typeof genericConfig.shiftDefaultFloat === 'number' ? genericConfig.shiftDefaultFloat : 1500);
          setDefaultPosMode(genericConfig.defaultPosMode === 'TAKEAWAY' ? 'TAKEAWAY' : 'DINE_IN');
          applyGeoFromConfig(genericConfig);
          isLoadedRef.current = true;
        }

        // Load local hardware printer preferences
        if (typeof window !== "undefined") {
          setIsDesktopApp(isTauriEnvironment());
          const host = window.location.hostname;
          setIsLoopbackOrigin(host === 'localhost' || host === '127.0.0.1' || host === '::1');
          setDesktopDialogFallback(localStorage.getItem('tabletapy_desktop_dialog_fallback') === 'true');
          const localPrinter = localStorage.getItem('tabletapy_selected_printer');
          if (localPrinter) setSelectedPrinter(localPrinter);
          const localKotType = localStorage.getItem('tabletapy_kot_printer_type') as any;
          if (localKotType) setKotPrinterType(localKotType);
          const localKotName = localStorage.getItem('tabletapy_kot_printer_name');
          if (localKotName) setKotPrinterName(localKotName);
          const localKotIp = localStorage.getItem('tabletapy_kot_printer_ip');
          if (localKotIp) setKotPrinterIp(localKotIp);
          const localKotPort = parseInt(localStorage.getItem('tabletapy_kot_printer_port') || '', 10);
          if (localKotPort) setKotPrinterPort(localKotPort);
          const localAutoKot = localStorage.getItem('tabletapy_auto_kot_print');
          if (localAutoKot !== null) setAutoKotPrint(localAutoKot !== 'false');

          // Multi-printer stations
          const devices = getStoredPrinterDevices();
          setPrinterDevices(devices);
          setLocalBridgeInput(getLocalPrintBridgeUrl());
          setLanHubInput(getLanHubUrl());
          void getTauriLanHubInfo().then((info) => {
            if (info?.url) setEmbeddedLanHubUrl(info.url);
          });
        }

        // Fetch scoped menu categories from live menu_items_v2 for KOT station routing
        try {
          if (restId) {
            const { data: menuCats } = await supabase
              .from('menu_items_v2')
              .select('category')
              .eq('restaurant_id', restId);
            if (menuCats && menuCats.length > 0) {
              const set = new Set<string>();
              menuCats.forEach((m: any) => {
                if (m.category && typeof m.category === 'string' && m.category.trim()) {
                  set.add(m.category.trim());
                }
              });
              if (set.size > 0) {
                setAvailableCategories(prev => Array.from(new Set([...prev, ...Array.from(set)])));
              }
            }
          }
        } catch {}

        // Query installed Windows printers & COM serial ports from desktop bridge
        try {
          const [list, ports] = await Promise.all([
            getInstalledPrinters(),
            getSerialComPorts(),
          ]);
          setInstalledPrinters(list);
          setSerialPorts(ports);
          const currentLocal = getStoredPrinterDevices();
          const reconciled = reconcilePrinterDevicesWithInstalled(currentLocal, list, ports);
          if (reconciled.changed) {
            saveStoredPrinterDevices(reconciled.devices);
            setPrinterDevices(reconciled.devices);
          }
        } catch {}
      } catch (err) {
        console.error("Failed to load settings:", err);
      }
    }

    loadSettings();
  }, []);

  const refreshPrinters = async () => {
    setLoadingPrinters(true);
    setShowUsbBanner(true);
    try {
      const [list, ports] = await Promise.all([
        getInstalledPrinters(),
        getSerialComPorts(),
      ]);
      setInstalledPrinters(list);
      setSerialPorts(ports);
      const physical = list.filter((p) => !isVirtualWindowsPrinter(p));
      const usbComPorts = ports.filter((p) => p.label.toLowerCase().includes('usb'));
      const currentDevices = printerDevices.length > 0 ? printerDevices : getStoredPrinterDevices();
      const reconciled = reconcilePrinterDevicesWithInstalled(currentDevices, list, ports);

      if (reconciled.changed) {
        setPrinterDevices(reconciled.devices);
        if (restaurantId) {
          void savePrinterDevicesToCloud(supabase, restaurantId, reconciled.devices);
        } else {
          saveStoredPrinterDevices(reconciled.devices);
        }
      }

      const hasUsableUsb = physical.length > 0 || usbComPorts.length > 0 || ports.length > 0;
      const canTalkLocal = isTauriEnvironment() || Boolean(getLocalPrintBridgeUrl()) || isLoopbackOrigin;

      setPrinterFeedback({
        type: hasUsableUsb ? 'success' : 'error',
        message: reconciled.changed
          ? `Auto-bound USB printer (${reconciled.boundLabels.join(', ')}). Click Test Print to verify!`
          : !canTalkLocal
            ? 'You are on the cloud web browser without a Local Print Bridge. Open TableTapy Desktop (.exe) or enter Local Print Bridge URL below for USB printing.'
            : hasUsableUsb
              ? `Detected ${physical.length} physical printer(s)${ports.length > 0 ? ` and ${ports.length} COM port(s)` : ''}.`
              : list.length > 0
                ? `Only virtual PDF/XPS drivers found (${list.length}). Plug in USB, install your printer's Windows driver (or Generic / Text Only on USB001), then scan again.`
                : 'No USB printers or COM ports detected. Check USB cable, power, and Windows Printers & Scanners.',
      });
    } catch (err: any) {
      setPrinterFeedback({ type: 'error', message: err?.message || 'Failed to detect printers' });
    } finally {
      setLoadingPrinters(false);
      setTimeout(() => setPrinterFeedback(null), 8000);
    }
  };

  const handleTestBillPrint = async () => {
    setTestingBill(true);
    setPrinterFeedback(null);
    try {
      if (typeof window !== "undefined") {
        localStorage.setItem('tabletapy_selected_printer', selectedPrinter);
        localStorage.setItem('tabletapy_kot_printer_type', kotPrinterType);
        localStorage.setItem('tabletapy_kot_printer_name', kotPrinterName);
        localStorage.setItem('tabletapy_kot_printer_ip', kotPrinterIp);
        localStorage.setItem('tabletapy_kot_printer_port', kotPrinterPort.toString());
      }
      const res = await testPrintBillingPrinter();
      if (res.success) {
        const dest = !selectedPrinter && kotPrinterType === 'network' ? `Virtual Network Printer (${kotPrinterIp}:${kotPrinterPort})` : `"${selectedPrinter || 'Windows Default Printer'}"`;
        setPrinterFeedback({ type: 'success', message: `Test receipt printed to ${dest}!` });
      } else {
        setPrinterFeedback({ type: 'error', message: res.error || 'Failed to print test receipt. Check printer power & connection.' });
      }
    } catch (err: any) {
      setPrinterFeedback({ type: 'error', message: err.message || 'Error executing test print' });
    } finally {
      setTestingBill(false);
      setTimeout(() => setPrinterFeedback(null), 6000);
    }
  };

  const handleTestKotPrint = async () => {
    setTestingKot(true);
    setPrinterFeedback(null);
    try {
      if (typeof window !== "undefined") {
        localStorage.setItem('tabletapy_kot_printer_type', kotPrinterType);
        localStorage.setItem('tabletapy_kot_printer_name', kotPrinterName);
        localStorage.setItem('tabletapy_kot_printer_ip', kotPrinterIp);
        localStorage.setItem('tabletapy_kot_printer_port', kotPrinterPort.toString());
      }
      const res = await testPrintKitchenPrinter();
      if (res.success) {
        const dest = kotPrinterType === 'network' ? `${kotPrinterIp}:${kotPrinterPort}` : (kotPrinterName || selectedPrinter || 'Counter Printer');
        setPrinterFeedback({ type: 'success', message: `Test KOT ticket sent to kitchen printer (${dest})!` });
      } else {
        setPrinterFeedback({ type: 'error', message: res.error || 'Failed to print test KOT ticket. Verify IP address or printer driver.' });
      }
    } catch (err: any) {
      setPrinterFeedback({ type: 'error', message: err.message || 'Error executing kitchen test print' });
    } finally {
      setTestingKot(false);
      setTimeout(() => setPrinterFeedback(null), 6000);
    }
  };

  const handlePingNetworkPrinter = async () => {
    setTestingPing(true);
    setPrinterFeedback(null);
    try {
      const res = await testNetworkPrinter(kotPrinterIp, kotPrinterPort);
      if (res.success) {
        setPrinterFeedback({ type: 'success', message: res.message });
      } else {
        setPrinterFeedback({ type: 'error', message: res.message });
      }
    } catch (err: any) {
      setPrinterFeedback({ type: 'error', message: err.message || 'Could not reach printer' });
    } finally {
      setTestingPing(false);
      setTimeout(() => setPrinterFeedback(null), 6000);
    }
  };

  // ── Multi-Printer Station Handlers ──
  const pickFirstPhysicalPrinter = () =>
    installedPrinters.find((p) => !isVirtualWindowsPrinter(p)) || '';

  const handleOpenAddModal = (initialConfig?: {
    ip?: string;
    port?: number;
    windowsPrinterName?: string;
    serialPort?: string;
    type?: 'USB' | 'NETWORK';
  }) => {
    setEditingDeviceId(null);
    setModalPingResult(
      initialConfig?.ip
        ? { type: 'success', message: `Ready on ${initialConfig.ip}:${initialConfig.port || 9100}` }
        : null
    );
    const preferUsb =
      initialConfig?.type === 'USB' ||
      Boolean(initialConfig?.windowsPrinterName) ||
      Boolean(initialConfig?.serialPort) ||
      (!initialConfig?.ip && printerDevices.length === 0);

    setModalForm({
      id: `printer_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      name: initialConfig?.ip
        ? 'Kitchen KOT Printer'
        : preferUsb
          ? 'Counter Thermal Printer'
          : '',
      type: preferUsb ? 'USB' : 'NETWORK',
      windowsPrinterName: initialConfig?.windowsPrinterName ?? pickFirstPhysicalPrinter(),
      ip: initialConfig?.ip || '127.0.0.1',
      port: initialConfig?.port || 9100,
      serialPort: initialConfig?.serialPort || '',
      baudRate: 9600,
      roles: preferUsb ? ['BILL', 'TOKEN', 'KOT'] : ['KOT'],
      routeAllCategories: true,
      categories: [],
      paperWidth: paperWidth || '80MM',
      enabled: true,
      isDefaultBill: preferUsb || printerDevices.filter(d => d.roles.includes('BILL')).length === 0,
      isDefaultKot: preferUsb || printerDevices.filter(d => d.roles.includes('KOT')).length === 0,
    });
    setCustomCategoryInput('');
    setIsPrinterModalOpen(true);
  };

  const handleQuickBindUsbPrinter = (candidate: { windowsPrinterName?: string; serialPort?: string }) => {
    const existingUsbIdx = printerDevices.findIndex(
      (d) => d.type === 'USB' && (d.isDefaultBill || d.roles.includes('BILL') || d.id === 'printer-counter-all')
    );
    const targetLabel = candidate.serialPort || candidate.windowsPrinterName || 'USB Thermal Printer';
    let updated: PrinterDevice[];
    if (existingUsbIdx >= 0) {
      updated = printerDevices.map((d, idx) =>
        idx === existingUsbIdx
          ? {
              ...d,
              enabled: true,
              windowsPrinterName: candidate.windowsPrinterName || '',
              serialPort: candidate.serialPort,
              baudRate: candidate.serialPort ? d.baudRate || 9600 : d.baudRate,
            }
          : d
      );
    } else {
      const hasBill = printerDevices.some((d) => d.roles.includes('BILL'));
      const hasKot = printerDevices.some((d) => d.roles.includes('KOT'));
      const newDevice: PrinterDevice = {
        id: printerDevices.length === 0 ? 'printer-counter-all' : `printer_${Date.now()}_usb`,
        name: 'Counter Thermal Printer',
        type: 'USB',
        windowsPrinterName: candidate.windowsPrinterName || '',
        serialPort: candidate.serialPort,
        baudRate: candidate.serialPort ? 9600 : undefined,
        roles: ['BILL', 'TOKEN', 'KOT'],
        categories: ['ALL'],
        paperWidth: paperWidth || '80MM',
        enabled: true,
        isDefaultBill: !hasBill,
        isDefaultKot: !hasKot,
      };
      updated = [...printerDevices, newDevice];
    }

    setPrinterDevices(updated);
    if (restaurantId) {
      void savePrinterDevicesToCloud(supabase, restaurantId, updated);
    } else {
      saveStoredPrinterDevices(updated);
    }
    setPrinterFeedback({
      type: 'success',
      message: `Counter printer bound to "${targetLabel}". Click Test Print to confirm receipt output!`,
    });
    setTimeout(() => setPrinterFeedback(null), 6000);
  };

  const handleScanLan = async (fromModal: boolean = false) => {
    setScanningLan(true);
    if (!fromModal) setShowLanBanner(true);
    try {
      const scanPort = fromModal ? (modalForm.port || 9100) : 9100;
      const result = await discoverLanPrinters(scanPort);
      setLanPrintersFound(result.printers);
      setLanScanSubnets(result.subnets);

      if (fromModal) {
        if (result.printers.length === 1) {
          const first = result.printers[0];
          setModalForm((prev) => ({ ...prev, ip: first.ip, port: first.port }));
          setModalPingResult({
            type: 'success',
            message: `Detected and selected ${first.ip}:${first.port} (${first.latencyMs}ms)`,
          });
        } else if (result.printers.length > 1) {
          setModalPingResult({
            type: 'success',
            message: `Found ${result.printers.length} network printer(s). Select one below.`,
          });
        }
      } else {
        setPrinterFeedback({
          type: result.printers.length > 0 ? 'success' : 'error',
          message:
            result.printers.length > 0
              ? `Found ${result.printers.length} LAN printer(s) listening on port 9100.`
              : `No port-9100 LAN printers detected${result.subnets.length ? ` on ${result.subnets.join(', ')}` : ''}.`,
        });
        setTimeout(() => setPrinterFeedback(null), 5000);
      }
    } catch (err: any) {
      const msg = err?.message || 'LAN printer scan failed';
      if (fromModal) {
        setModalPingResult({ type: 'error', message: msg });
      } else {
        setPrinterFeedback({ type: 'error', message: msg });
        setTimeout(() => setPrinterFeedback(null), 5000);
      }
    } finally {
      setScanningLan(false);
    }
  };

  const handleApplyPreset = (presetType: 'BILLING' | 'KITCHEN' | 'BAR' | 'DESSERT') => {
    setEditingDeviceId(null);
    setModalPingResult(null);
    const defaultUsb = pickFirstPhysicalPrinter();
    if (presetType === 'BILLING') {
      setModalForm({
        id: `printer_${Date.now()}_bill`,
        name: 'Counter Billing',
        type: 'USB',
        windowsPrinterName: defaultUsb,
        ip: '127.0.0.1',
        port: 9100,
        roles: ['BILL', 'TOKEN'],
        routeAllCategories: true,
        categories: ['ALL'],
        paperWidth: '80MM',
        enabled: true,
        isDefaultBill: true,
        isDefaultKot: false,
      });
    } else if (presetType === 'KITCHEN') {
      setModalForm({
        id: `printer_${Date.now()}_kot`,
        name: 'Hot Kitchen KOT',
        type: 'NETWORK',
        windowsPrinterName: defaultUsb,
        ip: '192.168.1.201',
        port: 9100,
        roles: ['KOT'],
        routeAllCategories: false,
        categories: ['Starters', 'Main Course', 'Breads & Tandoor', 'Chinese'],
        paperWidth: '80MM',
        enabled: true,
        isDefaultBill: false,
        isDefaultKot: true,
      });
    } else if (presetType === 'BAR') {
      setModalForm({
        id: `printer_${Date.now()}_bar`,
        name: 'Bar KOT',
        type: 'NETWORK',
        windowsPrinterName: defaultUsb,
        ip: '192.168.1.202',
        port: 9100,
        roles: ['KOT'],
        routeAllCategories: false,
        categories: ['Drinks', 'Beverages', 'Bar', 'Cocktails', 'Coffee'],
        paperWidth: '80MM',
        enabled: true,
        isDefaultBill: false,
        isDefaultKot: false,
      });
    } else if (presetType === 'DESSERT') {
      setModalForm({
        id: `printer_${Date.now()}_dessert`,
        name: 'Dessert Station',
        type: 'NETWORK',
        windowsPrinterName: defaultUsb,
        ip: '192.168.1.203',
        port: 9100,
        roles: ['KOT'],
        routeAllCategories: false,
        categories: ['Desserts', 'Ice Creams', 'Bakery'],
        paperWidth: '80MM',
        enabled: true,
        isDefaultBill: false,
        isDefaultKot: false,
      });
    }
    setCustomCategoryInput('');
    setIsPrinterModalOpen(true);
  };

  const handleOpenEditModal = (dev: PrinterDevice) => {
    setEditingDeviceId(dev.id);
    setModalPingResult(null);
    const isAll = !dev.categories || dev.categories.length === 0 || dev.categories.includes('ALL');
    setModalForm({
      id: dev.id,
      name: dev.name,
      type: dev.type,
      windowsPrinterName: dev.windowsPrinterName || pickFirstPhysicalPrinter(),
      ip: dev.ip || '127.0.0.1',
      port: dev.port || 9100,
      bluetoothName: dev.bluetoothName || '',
      serialPort: dev.serialPort || '',
      baudRate: dev.baudRate || 9600,
      roles: dev.roles.length > 0 ? dev.roles : ['KOT'],
      routeAllCategories: isAll,
      categories: isAll ? [] : (dev.categories || []),
      paperWidth: dev.paperWidth || '80MM',
      enabled: dev.enabled !== false,
      isDefaultBill: !!dev.isDefaultBill,
      isDefaultKot: !!dev.isDefaultKot,
      gdiMode: !!dev.gdiMode,
    });
    setCustomCategoryInput('');
    setIsPrinterModalOpen(true);
  };

  const handleSaveModalPrinter = () => {
    if (!modalForm.name.trim()) {
      showDashboardAlert("Please provide a name for this printer station (e.g. 'Bar Counter' or 'Kitchen Line').", "warning");
      return;
    }
    if (modalForm.type === 'NETWORK' && !modalForm.ip.trim()) {
      showDashboardAlert("Please provide a valid IP address for this network printer.", "warning");
      return;
    }
    if (modalForm.roles.length === 0) {
      showDashboardAlert("Please assign at least one job role (BILL, KOT, or TOKEN) to this printer.", "warning");
      return;
    }

    const deviceToSave: PrinterDevice = {
      id: modalForm.id,
      name: modalForm.name.trim(),
      type: modalForm.type,
      windowsPrinterName:
        (modalForm.type === 'USB' || modalForm.type === 'BLUETOOTH') && !modalForm.serialPort
          ? modalForm.windowsPrinterName
          : undefined,
      ip: modalForm.type === 'NETWORK' ? modalForm.ip.trim() : undefined,
      port: modalForm.type === 'NETWORK' ? (Math.max(1, Math.min(65535, Math.floor(Number(modalForm.port) || 9100)))) : undefined,
      bluetoothName: modalForm.type === 'BLUETOOTH' ? (modalForm.bluetoothName || modalForm.name.trim()) : undefined,
      serialPort:
        (modalForm.type === 'USB' || modalForm.type === 'BLUETOOTH') && modalForm.serialPort
          ? modalForm.serialPort.trim().toUpperCase()
          : undefined,
      baudRate:
        (modalForm.type === 'USB' || modalForm.type === 'BLUETOOTH') && modalForm.serialPort
          ? (modalForm.baudRate || 9600)
          : undefined,
      roles: modalForm.roles,
      categories: modalForm.routeAllCategories || modalForm.categories.length === 0 ? ['ALL'] : modalForm.categories,
      paperWidth: modalForm.paperWidth,
      enabled: modalForm.enabled,
      isDefaultBill: modalForm.isDefaultBill,
      isDefaultKot: modalForm.isDefaultKot,
      gdiMode: modalForm.type === 'USB' ? Boolean(modalForm.gdiMode) : undefined,
    };

    let updated: PrinterDevice[];
    if (editingDeviceId) {
      updated = printerDevices.map(d => d.id === editingDeviceId ? deviceToSave : d);
    } else {
      updated = [...printerDevices, deviceToSave];
    }

    if (deviceToSave.isDefaultBill) {
      updated = updated.map(d => d.id === deviceToSave.id ? d : { ...d, isDefaultBill: false });
    }
    if (deviceToSave.isDefaultKot) {
      updated = updated.map(d => d.id === deviceToSave.id ? d : { ...d, isDefaultKot: false });
    }

    setPrinterDevices(updated);
    if (restaurantId) {
      void savePrinterDevicesToCloud(supabase, restaurantId, updated);
    } else {
      saveStoredPrinterDevices(updated);
    }
    setIsPrinterModalOpen(false);
    setPrinterFeedback({
      type: 'success',
      message: `Station "${deviceToSave.name}" configured and saved successfully.`
    });
    setTimeout(() => setPrinterFeedback(null), 4000);
  };

  const handleDeleteDevice = (id: string, name: string) => {
    if (confirm(`Remove station "${name}" from printer routing?`)) {
      const updated = printerDevices.filter(d => d.id !== id);
      setPrinterDevices(updated);
      if (restaurantId) {
        void savePrinterDevicesToCloud(supabase, restaurantId, updated);
      } else {
        saveStoredPrinterDevices(updated);
      }
      setPrinterFeedback({
        type: 'success',
        message: `Station "${name}" removed.`
      });
      setTimeout(() => setPrinterFeedback(null), 4000);
    }
  };

  const handleToggleDeviceEnabled = (id: string) => {
    const updated = printerDevices.map(d => d.id === id ? { ...d, enabled: !d.enabled } : d);
    setPrinterDevices(updated);
    if (restaurantId) {
      void savePrinterDevicesToCloud(supabase, restaurantId, updated);
    } else {
      saveStoredPrinterDevices(updated);
    }
  };

  const handleTestDevicePrint = async (device: PrinterDevice) => {
    setDeviceTestingId(device.id);
    setPrinterFeedback(null);
    try {
      const res = await testPrintSpecificDevice(device, restaurantName || "TableTapy");
      if (res.success) {
        setPrinterFeedback({
          type: 'success',
          message: `Test ticket dispatched successfully to "${device.name}"!`
        });
      } else {
        setPrinterFeedback({
          type: 'error',
          message: res.error || `Failed to print to "${device.name}". Check connection & paper.`
        });
      }
    } catch (err: any) {
      setPrinterFeedback({
        type: 'error',
        message: err.message || `Error testing "${device.name}"`
      });
    } finally {
      setDeviceTestingId(null);
      setTimeout(() => setPrinterFeedback(null), 6000);
    }
  };

  const handleTestDevicePing = async (device: PrinterDevice) => {
    if (device.type !== 'NETWORK' || !device.ip) return;
    setDevicePingingId(device.id);
    setPrinterFeedback(null);
    try {
      const res = await testPingSpecificDevice(device);
      if (res.success) {
        setPrinterFeedback({
          type: 'success',
          message: `Reachable: ${device.name} (${device.ip}:${device.port || 9100}) responded!`
        });
      } else {
        setPrinterFeedback({
          type: 'error',
          message: res.message || `Cannot connect to ${device.name} on ${device.ip}:${device.port || 9100}`
        });
      }
    } catch (err: any) {
      setPrinterFeedback({
        type: 'error',
        message: err.message || `Ping failed for "${device.name}"`
      });
    } finally {
      setDevicePingingId(null);
      setTimeout(() => setPrinterFeedback(null), 6000);
    }
  };

  const handleModalPing = async () => {
    if (!modalForm.ip) return;
    setTestingPing(true);
    setModalPingResult(null);
    try {
      const res = await testNetworkPrinter(modalForm.ip.trim(), modalForm.port || 9100);
      setModalPingResult({
        type: res.success ? 'success' : 'error',
        message: res.message
      });
    } catch (err: any) {
      setModalPingResult({
        type: 'error',
        message: err.message || 'Ping failed'
      });
    } finally {
      setTestingPing(false);
    }
  };

  const handleCaptureVenueLocation = async () => {
    setLocatingVenue(true);
    setGeoPinFeedback(null);
    try {
      const res = await captureBrowserLocation({ enableHighAccuracy: true, timeoutMs: 8500, maximumAgeMs: 0 });
      if (!res.ok || res.lat === undefined || res.lng === undefined) {
        const msg =
          res.errorStatus === 'DENIED'
            ? 'Browser blocked location access. Allow Location in browser site settings or paste your Google Maps coordinates below.'
            : res.errorStatus === 'TIMEOUT'
            ? 'GPS took too long indoors. Step near the entrance or paste your Google Maps pin below.'
            : 'Location services unavailable on this device. Paste your Google Maps coordinates below.';
        setGeoPinFeedback({ type: 'error', message: msg });
        return;
      }
      setGeoFenceLat(res.lat.toFixed(6));
      setGeoFenceLng(res.lng.toFixed(6));
      if (!geoFenceEnabled) setGeoFenceEnabled(true);
      const acc = res.accuracyMeters ?? 999;
      if (acc > 100) {
        setGeoPinFeedback({
          type: 'warning',
          message: `Captured (±${acc}m laptop/Wi-Fi drift). Verify on Google Maps below or paste exact Google Maps coordinates for pinpoint accuracy.`,
        });
      } else {
        setGeoPinFeedback({
          type: 'success',
          message: `Venue location pinned accurately (±${acc}m accuracy). Click Save Settings to apply.`,
        });
      }
    } finally {
      setLocatingVenue(false);
    }
  };

  const handleApplyGeoPaste = (raw: string) => {
    setGeoPasteInput(raw);
    const parsed = parseCoordinatesInput(raw);
    if (parsed) {
      setGeoFenceLat(parsed.lat.toFixed(6));
      setGeoFenceLng(parsed.lng.toFixed(6));
      setGeoPinFeedback({
        type: 'success',
        message: `Parsed coordinates (${parsed.lat.toFixed(6)}, ${parsed.lng.toFixed(6)}). Click Save Settings to lock them in.`,
      });
    }
  };

  const handleSave = async () => {
    const cleanLat = sanitizeCoordinate(geoFenceLat, 'lat');
    const cleanLng = sanitizeCoordinate(geoFenceLng, 'lng');
    if (geoFenceEnabled && (cleanLat === null || cleanLng === null)) {
      setActiveTab('SECURITY');
      setGeoPinFeedback({
        type: 'error',
        message: 'Pin or paste valid Latitude & Longitude before saving with Location Guard enabled.',
      });
      showDashboardAlert('Please pin or paste restaurant coordinates before saving Location Guard.', 'error');
      return;
    }

    setSaving(true);
    try {
      // Persist local thermal hardware preferences
      if (typeof window !== "undefined") {
        saveStoredPrinterDevices(printerDevices);
        localStorage.setItem('tabletapy_selected_printer', selectedPrinter);
        localStorage.setItem('tabletapy_kot_printer_type', kotPrinterType);
        localStorage.setItem('tabletapy_kot_printer_name', kotPrinterName);
        localStorage.setItem('tabletapy_kot_printer_ip', kotPrinterIp);
        localStorage.setItem('tabletapy_kot_printer_port', kotPrinterPort.toString());
        localStorage.setItem('tabletapy_auto_kot_print', autoKotPrint ? 'true' : 'false');
        localStorage.setItem('tabletapy_paper_width', paperWidth);
        localStorage.setItem('tabletapy_print_copies', printCopies.toString());
        localStorage.setItem('tabletapy_auto_bill_print', autoPrintOnSettle ? 'true' : 'false');
      }

      const fullConfig: RestaurantConfig = {
        taxSettings: {
          ...taxSettings,
          upiId: upiId || taxSettings.upiId || ''
        },
        qrOrderMode,
        qrApprovalScope,
        billingMode,
        paperWidth,
        printCopies,
        autoPrintOnSettle,
        kitchenRoutingMode,
        dineInSettleMode,
        takeawayFlowMode,
        takeawayTokenStart,
        autoPrintTakeawayKot,
        takeawayPackagingMode,
        takeawayBagPrice,
        takeawayBoxPrice,
        defaultPosMode,
        shiftRequireOpen,
        shiftBlindClose,
        shiftDefaultFloat,
        upiId: upiId || taxSettings.upiId || '',
        geoFenceEnabled,
        geoFenceLat: cleanLat,
        geoFenceLng: cleanLng,
        geoFenceRadiusMeters: normalizeGeoRadiusMeters(geoFenceRadiusMeters),
        geoFenceAction: normalizeGeoActionMode(geoFenceAction),
        geoFenceAddress: geoFenceAddress.trim(),
      };

      // 1. Resolve restaurant id reliably
      let targetRestId = restaurantId;
      if (!targetRestId && typeof window !== "undefined") {
        targetRestId = localStorage.getItem("tabletapy_restaurant_id") || '';
      }
      if (!targetRestId && restaurantId) {
        targetRestId = restaurantId;
      }

      if (targetRestId && typeof window !== "undefined") {
        localStorage.setItem("tabletapy_restaurant_id", targetRestId);
      }

      // 2. Save full config to localStorage & cross-tab sync
      saveRestaurantConfig(fullConfig, targetRestId || undefined);

      // 3. Update Supabase Restaurant Record (synced across all devices in real-time)
      if (targetRestId) {
        let existingCfg: any = {};
        try {
          const { data: r } = await supabase.from('restaurants').select('bg_image').eq('id', targetRestId).maybeSingle();
          if (r?.bg_image) {
            existingCfg = typeof r.bg_image === 'string' ? JSON.parse(r.bg_image) : r.bg_image;
          }
        } catch (fetchErr) {
          console.warn("Could not fetch existing bg_image:", fetchErr);
        }

        const mergedBgImage = JSON.stringify({
          ...existingCfg,
          ...fullConfig,
          upiId,
          printerSettings: {
            selectedPrinter,
            kotPrinterType,
            kotPrinterName,
            kotPrinterIp,
            kotPrinterPort,
            autoKotPrint,
            paperWidth,
            printCopies,
            autoPrintOnSettle,
            printerDevices,
            printerDevicesUpdatedAt: new Date().toISOString(),
          },
          taxSettings: {
            ...DEFAULT_TAX_SETTINGS,
            ...taxSettings,
            upiId: upiId || taxSettings.upiId || ''
          }
        });

        const updatePayload: Record<string, any> = {
          name: restaurantName,
          slug: restaurantSlug,
          primary_color: primaryColor,
          bg_image: mergedBgImage
        };

        // Instant 0ms Local SQLite persistence
        LocalSqliteStore.saveSettings({
          restaurant_id: targetRestId,
          business_name: restaurantName,
          upi_id: upiId,
          tax_settings_json: JSON.stringify(taxSettings),
        }).catch(() => {});

        // Instant cross-tab sync
        SyncBus.emit("SETTINGS_UPDATED", targetRestId, { config: fullConfig });

        // Cloud sync with offline fallback
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          await LocalSqliteStore.queueMutation({
            id: 'mut_' + Date.now(),
            restaurant_id: targetRestId,
            entity: 'SETTINGS',
            action: 'UPDATE',
            payload: updatePayload,
            created_at: new Date().toISOString()
          });
          OfflineSyncEngine.triggerSync();
        } else {
          const { error: updateErr } = await supabase.from('restaurants').update(updatePayload).eq('id', targetRestId);
          if (updateErr) {
            console.warn("Database update deferred, queued offline:", updateErr);
            await LocalSqliteStore.queueMutation({
              id: 'mut_' + Date.now(),
              restaurant_id: targetRestId,
              entity: 'SETTINGS',
              action: 'UPDATE',
              payload: updatePayload,
              created_at: new Date().toISOString()
            });
            OfflineSyncEngine.triggerSync();
          }
        }

        // 4. Realtime broadcast instant update to active POS terminals and customer tables
        try {
          const chScoped = supabase.channel(`restaurant_config_${targetRestId}`);
          chScoped.subscribe((status: string) => {
            if (status === 'SUBSCRIBED') {
              chScoped.send({
                type: 'broadcast',
                event: 'config_updated',
                payload: { config: fullConfig, restaurantId: targetRestId, timestamp: Date.now() }
              });
              setTimeout(() => supabase.removeChannel(chScoped), 2000);
            }
          });

          const chGlobal = supabase.channel(`restaurant_config_global`);
          chGlobal.subscribe((status: string) => {
            if (status === 'SUBSCRIBED') {
              chGlobal.send({
                type: 'broadcast',
                event: 'config_updated',
                payload: { config: fullConfig, restaurantId: targetRestId, timestamp: Date.now() }
              });
              setTimeout(() => supabase.removeChannel(chGlobal), 2000);
            }
          });
        } catch {}
      }

      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("tabletapy_config_updated", { detail: { config: fullConfig, restaurantId: targetRestId } }));
        window.dispatchEvent(new Event("storage"));
      }

      setSaveSuccess(true);
      showDashboardAlert("Store settings & hardware config saved!", "success");
      setTimeout(() => setSaveSuccess(false), 3000);
    } catch (err: any) {
      console.error("Save error:", err);
      showDashboardAlert("Failed to save settings: " + (err.message || "Please check your network."), "error");
    } finally {
      setSaving(false);
    }
  };

  // Live Sample Calculation for Receipt Preview
  const sampleCalc = useMemo(() => {
    const foodSubtotal = 400; // 180 + 220
    const alcoholSubtotal = taxSettings.alcoholVatEnabled ? 350 : 0;
    return calculateBillTaxes({
      subtotal: foodSubtotal + alcoholSubtotal,
      discountAmount: 0,
      packagingAmount: 0,
      isDineIn: true,
      hasAlcohol: taxSettings.alcoholVatEnabled,
      alcoholSubtotal: alcoholSubtotal,
      settings: taxSettings,
    });
  }, [taxSettings]);

  return (
    <div className="bg-[#FAFAFA] text-zinc-900 font-sans pb-24 min-h-screen">
      
      {/* ── STICKY TOP NAVIGATION DOCK (APPLE STYLE) ── */}
      <header className="sticky top-0 z-30 bg-[#FAFAFA]/90 backdrop-blur-2xl border-b border-zinc-200/80 px-4 sm:px-8 py-3.5 transition-all">
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          
          <div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-zinc-900">
              Settings
            </h1>
            <p className="text-zinc-500 text-xs sm:text-sm mt-0.5">
              Taxes, order security, POS hardware, and restaurant branding.
            </p>
          </div>

          <div className="flex items-center gap-3 self-end sm:self-auto">
            
            {saveSuccess && (
              <span className="text-xs font-medium text-emerald-600 flex items-center gap-1.5 animate-in fade-in">
                <CheckCircle2 size={14} />
                <span>Saved successfully</span>
              </span>
            )}
            <button 
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="px-5 py-2 bg-[#E46254] hover:bg-[#d04e41] text-white font-medium rounded-xl text-xs sm:text-sm transition-all shadow-xs flex items-center justify-center gap-2 cursor-pointer active:scale-95 disabled:opacity-60"
            >
              {saving ? (
                <>
                  <Loader2 size={14} className="animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                <span>Save Changes</span>
              )}
            </button>
          </div>

        </div>

        {/* Apple-Style Segmented Tab Pills */}
        <div className="max-w-6xl mx-auto mt-3">
          <div className="inline-flex p-1.5 bg-zinc-200/60 border border-transparent backdrop-blur-2xl rounded-2xl overflow-x-auto max-w-full">
            <button
              type="button"
              onClick={() => setActiveTab('TAXES')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-2 cursor-pointer shrink-0 ${
                activeTab === 'TAXES'
                  ? 'bg-white text-[#E46254] shadow-xs '
                  : 'text-zinc-600 hover:text-zinc-900 hover:bg-white/[0.04]'
              }`}
            >
              <Receipt size={13} strokeWidth={1.75} />
              <span>Taxes & Thermal Bill</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('SECURITY')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-2 cursor-pointer shrink-0 ${
                activeTab === 'SECURITY'
                  ? 'bg-white text-[#E46254] shadow-xs '
                  : 'text-zinc-600 hover:text-zinc-900 hover:bg-white/[0.04]'
              }`}
            >
              <ShieldCheck size={13} strokeWidth={1.75} />
              <span>QR Menu & Security</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('HARDWARE')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-2 cursor-pointer shrink-0 ${
                activeTab === 'HARDWARE'
                  ? 'bg-white text-[#E46254] shadow-xs '
                  : 'text-zinc-600 hover:text-zinc-900 hover:bg-white/[0.04]'
              }`}
            >
              <Printer size={13} strokeWidth={1.75} />
              <span>POS & Hardware</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('BRAND')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-2 cursor-pointer shrink-0 ${
                activeTab === 'BRAND'
                  ? 'bg-white text-[#E46254] shadow-xs '
                  : 'text-zinc-600 hover:text-zinc-900 hover:bg-white/[0.04]'
              }`}
            >
              <Store size={13} strokeWidth={1.75} />
              <span>Brand Profile</span>
            </button>
          </div>
        </div>
      </header>

      {/* ── MAIN CONTENT CONTAINER ── */}
      <main className="max-w-6xl mx-auto px-4 sm:px-8 mt-8">

        {/* ══════════════════════════════════════════════════════════════════════ */}
        {/* ── TAB 1: TAXES, GST & THERMAL RECEIPT ── */}
        {/* ══════════════════════════════════════════════════════════════════════ */}
        {activeTab === 'TAXES' && (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-8 items-start">
            
            {/* Left Column (7 cols): Clean Questionnaire */}
            <div className="xl:col-span-7 space-y-6">

              {/* 1. GST Registration Status */}
              <section className="bg-white rounded-2xl border border-zinc-200/80 p-6 shadow-xs shadow-xs space-y-5">
                <div>
                  <h2 className="text-base font-bold text-zinc-900 tracking-tight">
                    GST Registration Scheme
                  </h2>
                  <p className="text-zinc-500 text-xs mt-1">
                    Select your cafe or restaurant taxation category under Indian GST law.
                  </p>
                </div>

                {/* 2 Focused Cards (Regular 5% vs Composition 0%) */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  
                  {/* Regular GST (5%) */}
                  <div
                    onClick={() => setTaxSettings(prev => ({ ...prev, gstType: 'REGULAR', cgstRate: 2.5, sgstRate: 2.5 }))}
                    className={`p-4 rounded-xl border-2 transition-all cursor-pointer flex flex-col justify-between ${
                      taxSettings.gstType === 'REGULAR'
                        ? 'border-[#E46254] bg-[#E46254]/5'
                        : 'border-zinc-200 bg-white hover:border-zinc-300'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-zinc-900">Regular GST (5%)</span>
                        {taxSettings.gstType === 'REGULAR' && (
                          <div className="w-4 h-4 rounded-full bg-[#E46254] flex items-center justify-center">
                            <Check size={10} className="text-white" strokeWidth={3} />
                          </div>
                        )}
                      </div>
                      <p className="text-[11px] text-zinc-500 mt-2 leading-relaxed">
                        2.5% CGST + 2.5% SGST. Standard scheme for independent restaurants and cafes.
                      </p>
                    </div>
                    <span className="text-[10.5px] font-mono font-semibold text-zinc-600 mt-3 pt-2 border-t border-zinc-100">
                      Standard 5% Rate
                    </span>
                  </div>

                  {/* Composition Scheme (0%) */}
                  <div
                    onClick={() => setTaxSettings(prev => ({ ...prev, gstType: 'COMPOSITION', cgstRate: 0, sgstRate: 0 }))}
                    className={`p-4 rounded-xl border-2 transition-all cursor-pointer flex flex-col justify-between ${
                      taxSettings.gstType === 'COMPOSITION'
                        ? 'border-[#E46254] bg-[#E46254]/5'
                        : 'border-zinc-200 bg-white hover:border-zinc-300'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-zinc-900">Composition (0%)</span>
                        {taxSettings.gstType === 'COMPOSITION' && (
                          <div className="w-4 h-4 rounded-full bg-[#E46254] flex items-center justify-center">
                            <Check size={10} className="text-white" strokeWidth={3} />
                          </div>
                        )}
                      </div>
                      <p className="text-[11px] text-zinc-500 mt-2 leading-relaxed">
                        Zero tax collected on guest bills. Issues statutory "Bill of Supply" per GST section 10.
                      </p>
                    </div>
                    <span className="text-[10.5px] font-mono font-semibold text-zinc-600 mt-3 pt-2 border-t border-zinc-100">
                      0% on Guest Bill
                    </span>
                  </div>

                </div>

                {/* Exclusive vs Inclusive Pricing Mode */}
                {taxSettings.gstType === 'REGULAR' && (
                  <div className="pt-4 border-t border-zinc-100">
                    <label className="text-xs font-semibold text-zinc-700 block mb-2">
                      Menu Price Display Mode
                    </label>
                    <div className="grid grid-cols-2 gap-2 bg-zinc-100 p-1 rounded-xl">
                      <button
                        type="button"
                        onClick={() => setTaxSettings(prev => ({ ...prev, pricingType: 'EXCLUSIVE' }))}
                        className={`py-2 px-3 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                          taxSettings.pricingType === 'EXCLUSIVE'
                            ? 'bg-white text-[#E46254] shadow-xs font-semibold'
                            : 'text-zinc-600 hover:text-zinc-900 '
                        }`}
                      >
                        Exclusive (Add tax on top)
                      </button>
                      <button
                        type="button"
                        onClick={() => setTaxSettings(prev => ({ ...prev, pricingType: 'INCLUSIVE' }))}
                        className={`py-2 px-3 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                          taxSettings.pricingType === 'INCLUSIVE'
                            ? 'bg-white text-[#E46254] shadow-xs font-semibold'
                            : 'text-zinc-600 hover:text-zinc-900 '
                        }`}
                      >
                        Inclusive (Tax baked into MRP)
                      </button>
                    </div>
                  </div>
                )}

                {/* Statutory Identifiers */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-zinc-100">
                  <div>
                    <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                      GSTIN (15 Digits)
                    </label>
                    <input
                      type="text"
                      maxLength={15}
                      placeholder="e.g. 29AAAAA0000A1Z5"
                      value={taxSettings.gstin}
                      onChange={(e) => setTaxSettings(prev => ({ ...prev, gstin: e.target.value.toUpperCase() }))}
                      className="w-full px-3.5 py-2.5 bg-zinc-50 border border-zinc-200 rounded-xl text-xs font-mono text-zinc-900 outline-none focus:bg-white focus:border-zinc-900 transition-all uppercase placeholder:text-zinc-400"
                    />
                    {(() => {
                      const check = validateGstin(taxSettings.gstin);
                      if (check.isEmpty) {
                        return (
                          <p className="text-[11px] text-zinc-400 mt-1">
                            Optional if unregistered under GST threshold; required on Tax Invoices & GSTR-1.
                          </p>
                        );
                      }
                      if (!check.isFormatValid) {
                        return (
                          <p className="text-[11px] text-red-600 font-medium mt-1 flex items-center gap-1">
                            <AlertCircle size={12} />
                            {check.errorMessage}
                          </p>
                        );
                      }
                      if (!check.isChecksumValid) {
                        return (
                          <p className="text-[11px] text-amber-600 font-medium mt-1 flex items-center gap-1">
                            <AlertCircle size={12} />
                            {check.checksumWarning}
                          </p>
                        );
                      }
                      return (
                        <p className="text-[11px] text-emerald-600 font-medium mt-1 flex items-center gap-1">
                          <CheckCircle2 size={12} />
                          Valid GSTIN format & check digit verified
                        </p>
                      );
                    })()}
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                      FSSAI License (14 Digits)
                    </label>
                    <input
                      type="text"
                      maxLength={14}
                      placeholder="e.g. 11223344556677"
                      value={taxSettings.fssai}
                      onChange={(e) => setTaxSettings(prev => ({ ...prev, fssai: e.target.value.replace(/\D/g, '') }))}
                      className="w-full px-3.5 py-2.5 bg-zinc-50 border border-zinc-200 rounded-xl text-xs font-mono text-zinc-900 outline-none focus:bg-white focus:border-zinc-900 transition-all placeholder:text-zinc-400"
                    />
                  </div>
                </div>
              </section>

              {/* 2. Dine-In Service Charge */}
              <section className="bg-white rounded-2xl border border-zinc-200/80 p-6 shadow-xs shadow-xs space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-base font-bold text-zinc-900 tracking-tight">
                      Dine-In Service Charge
                    </h2>
                    <p className="text-zinc-500 text-xs mt-0.5">
                      Optional staff fee strictly applied on Dine-In orders. Never charged on Takeaway.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => setTaxSettings(prev => ({ ...prev, serviceChargeEnabled: !prev.serviceChargeEnabled }))}
                    className={`w-11 h-6 rounded-full transition-colors cursor-pointer relative p-0.5 ${
                      taxSettings.serviceChargeEnabled ? 'bg-[#E46254]' : 'bg-zinc-200'
                    }`}
                  >
                    <div className={`w-5 h-5 rounded-full bg-white transition-transform ${
                      taxSettings.serviceChargeEnabled ? 'translate-x-5' : 'translate-x-0'
                    }`} />
                  </button>
                </div>

                {taxSettings.serviceChargeEnabled && (
                  <div className="pt-3 border-t border-zinc-100 flex items-center gap-2">
                    <span className="text-xs font-medium text-zinc-600">Rate:</span>
                    {[5, 7, 10].map(rate => (
                      <button
                        key={rate}
                        type="button"
                        onClick={() => setTaxSettings(prev => ({ ...prev, serviceChargeRate: rate }))}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-all ${
                          taxSettings.serviceChargeRate === rate
                            ? 'bg-[#E46254] text-white font-semibold'
                            : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200'
                        }`}
                      >
                        {rate}%
                      </button>
                    ))}
                    <div className="relative flex items-center">
                      <input
                        type="number"
                        min={0}
                        max={25}
                        value={taxSettings.serviceChargeRate}
                        onChange={(e) => setTaxSettings(prev => ({ ...prev, serviceChargeRate: Math.max(0, parseFloat(e.target.value) || 0) }))}
                        className="w-16 px-2.5 py-1.5 bg-zinc-50 border border-zinc-200 rounded-lg text-xs font-mono text-zinc-900 outline-none focus:bg-white focus:border-zinc-900"
                      />
                      <span className="text-xs text-zinc-400 ml-1.5 font-mono">%</span>
                    </div>
                  </div>
                )}
              </section>

              {/* 3. Alcohol Liquor VAT */}
              <section className="bg-white rounded-2xl border border-zinc-200/80 p-6 shadow-xs shadow-xs space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-base font-bold text-zinc-900 tracking-tight">
                      Alcohol & Liquor State VAT
                    </h2>
                    <p className="text-zinc-500 text-xs mt-0.5">
                      State alcohol tax billed separately from GST if serving beer, cocktails, or spirits.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => setTaxSettings(prev => ({ ...prev, alcoholVatEnabled: !prev.alcoholVatEnabled }))}
                    className={`w-11 h-6 rounded-full transition-colors cursor-pointer relative p-0.5 ${
                      taxSettings.alcoholVatEnabled ? 'bg-[#E46254]' : 'bg-zinc-200'
                    }`}
                  >
                    <div className={`w-5 h-5 rounded-full bg-white transition-transform ${
                      taxSettings.alcoholVatEnabled ? 'translate-x-5' : 'translate-x-0'
                    }`} />
                  </button>
                </div>

                {taxSettings.alcoholVatEnabled && (
                  <div className="pt-3 border-t border-zinc-100 flex items-center gap-2">
                    <span className="text-xs font-medium text-zinc-600">VAT Rate:</span>
                    {[10, 18, 20].map(rate => (
                      <button
                        key={rate}
                        type="button"
                        onClick={() => setTaxSettings(prev => ({ ...prev, alcoholVatRate: rate }))}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-all ${
                          taxSettings.alcoholVatRate === rate
                            ? 'bg-[#E46254] text-white font-semibold'
                            : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200'
                        }`}
                      >
                        {rate}%
                      </button>
                    ))}
                    <div className="relative flex items-center">
                      <input
                        type="number"
                        min={0}
                        max={40}
                        value={taxSettings.alcoholVatRate}
                        onChange={(e) => setTaxSettings(prev => ({ ...prev, alcoholVatRate: Math.max(0, parseFloat(e.target.value) || 0) }))}
                        className="w-16 px-2.5 py-1.5 bg-zinc-50 border border-zinc-200 rounded-lg text-xs font-mono text-zinc-900 outline-none focus:bg-white focus:border-zinc-900"
                      />
                      <span className="text-xs text-zinc-400 ml-1.5 font-mono">%</span>
                    </div>
                  </div>
                )}
              </section>

              {/* 4. Thermal Receipt Content */}
              <section className="bg-white rounded-2xl border border-zinc-200/80 p-6 shadow-xs shadow-xs space-y-4">
                <div>
                  <h2 className="text-base font-bold text-zinc-900 tracking-tight">
                    Thermal Chit Header & Footer
                  </h2>
                  <p className="text-zinc-500 text-xs mt-0.5">
                    Printed address, phone number, and closing message on thermal slips.
                  </p>
                </div>

                <div className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                      Store Address & Contact (Header)
                    </label>
                    <textarea
                      rows={2}
                      placeholder="e.g. 104 Indiranagar 100ft Road, Bengaluru&#10;Ph: +91 98765 43210"
                      value={taxSettings.receiptAddress}
                      onChange={(e) => setTaxSettings(prev => ({ ...prev, receiptAddress: e.target.value }))}
                      className="w-full px-3.5 py-2.5 bg-zinc-50 border border-zinc-200 rounded-xl text-xs text-zinc-900 outline-none focus:bg-white focus:border-zinc-900 transition-all placeholder:text-zinc-400"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                      Custom Footer Greeting
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. Thank you for dining with us! Tag @yourcafe on Instagram"
                      value={taxSettings.receiptFooter}
                      onChange={(e) => setTaxSettings(prev => ({ ...prev, receiptFooter: e.target.value }))}
                      className="w-full px-3.5 py-2.5 bg-zinc-50 border border-zinc-200 rounded-xl text-xs text-zinc-900 outline-none focus:bg-white focus:border-zinc-900 transition-all placeholder:text-zinc-400"
                    />
                  </div>
                </div>
              </section>

            </div>

            {/* Right Column (5 cols): Live 80mm Thermal Receipt Preview */}
            <div className="xl:col-span-5 sticky top-28">
              <div className="bg-[#FFFDF9] border border-zinc-300 rounded-2xl p-6 shadow-sm text-zinc-900 font-mono text-xs relative">
                
                {/* Paper Header Pin */}
                <div className="text-center pb-3 border-b border-dashed border-zinc-300 space-y-1">
                  <h3 className="font-bold text-sm tracking-wider uppercase text-zinc-900">
                    {restaurantName}
                  </h3>
                  {taxSettings.receiptAddress ? (
                    <p className="text-[10px] text-zinc-600 whitespace-pre-line leading-tight">
                      {taxSettings.receiptAddress}
                    </p>
                  ) : (
                    <p className="text-[10px] text-zinc-400 italic">Address printed here</p>
                  )}

                  {taxSettings.gstin && (
                    <div className="text-[10px] font-bold text-zinc-800 pt-0.5">
                      GSTIN: {taxSettings.gstin}
                    </div>
                  )}

                  {taxSettings.fssai && (
                    <div className="text-[9.5px] text-zinc-600">
                      FSSAI: {taxSettings.fssai}
                    </div>
                  )}

                  <div className="pt-1.5">
                    <span className="font-bold text-xs uppercase tracking-wide">
                      {taxSettings.gstType === 'COMPOSITION' ? '*** BILL OF SUPPLY ***' : '*** TAX INVOICE ***'}
                    </span>
                    {taxSettings.gstType === 'COMPOSITION' && (
                      <p className="text-[8.5px] text-zinc-600 uppercase font-sans mt-0.5">
                        Composition Taxable Person, Not Eligible To Collect Tax On Supplies
                      </p>
                    )}
                  </div>

                  <div className="flex justify-between text-[10px] text-zinc-600 pt-1 font-sans">
                    <span>Table 04 (Dine-In)</span>
                    <span>12:45 PM</span>
                  </div>
                </div>

                {/* Sample Items Table */}
                <div className="py-2.5 border-b border-dashed border-zinc-300 space-y-1.5">
                  <div className="flex justify-between text-[11px]">
                    <span>1x Truffle Pasta</span>
                    <span className="font-semibold">₹220.00</span>
                  </div>
                  <div className="flex justify-between text-[11px]">
                    <span>1x Artisan Cold Brew</span>
                    <span className="font-semibold">₹180.00</span>
                  </div>
                  {taxSettings.alcoholVatEnabled && (
                    <div className="flex justify-between text-[11px]">
                      <span>1x Craft Draught Pint</span>
                      <span className="font-semibold">₹350.00</span>
                    </div>
                  )}
                </div>

                {/* Calculation Breakdown */}
                <div className="py-2.5 border-b border-dashed border-zinc-300 space-y-1 text-[11px]">
                  <div className="flex justify-between">
                    <span>Subtotal</span>
                    <span>₹{sampleCalc.subtotal.toFixed(2)}</span>
                  </div>

                  {taxSettings.serviceChargeEnabled && sampleCalc.serviceChargeAmount > 0 && (
                    <div className="flex justify-between">
                      <span>Service Charge ({taxSettings.serviceChargeRate}%)</span>
                      <span>₹{sampleCalc.serviceChargeAmount.toFixed(2)}</span>
                    </div>
                  )}

                  {sampleCalc.isComposition ? (
                    <div className="flex justify-between text-[10px] italic text-zinc-500">
                      <span>GST (Composition 0%)</span>
                      <span>₹0.00</span>
                    </div>
                  ) : sampleCalc.isInclusive ? (
                    <>
                      <div className="flex justify-between text-[10px] text-zinc-600">
                        <span>GST ({sampleCalc.effectiveCgstRate + sampleCalc.effectiveSgstRate}%)</span>
                        <span className="font-sans font-medium text-zinc-600">Included in Price</span>
                      </div>
                      <div className="text-[9.5px] text-zinc-500 pl-2">
                        (CGST {sampleCalc.effectiveCgstRate}%: ₹{sampleCalc.cgstAmount.toFixed(2)} + SGST {sampleCalc.effectiveSgstRate}%: ₹{sampleCalc.sgstAmount.toFixed(2)})
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="flex justify-between">
                        <span>CGST ({sampleCalc.effectiveCgstRate}%)</span>
                        <span>₹{sampleCalc.cgstAmount.toFixed(2)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span>SGST ({sampleCalc.effectiveSgstRate}%)</span>
                        <span>₹{sampleCalc.sgstAmount.toFixed(2)}</span>
                      </div>
                    </>
                  )}

                  {sampleCalc.alcoholVatAmount > 0 && (
                    <div className="flex justify-between text-zinc-700">
                      <span>State Alcohol VAT ({taxSettings.alcoholVatRate}%)</span>
                      <span>₹{sampleCalc.alcoholVatAmount.toFixed(2)}</span>
                    </div>
                  )}

                  {sampleCalc.roundOff !== 0 && (
                    <div className="flex justify-between text-[10px] text-zinc-500">
                      <span>Round-off</span>
                      <span>{sampleCalc.roundOff > 0 ? `+₹${sampleCalc.roundOff}` : `-₹${Math.abs(sampleCalc.roundOff)}`}</span>
                    </div>
                  )}
                </div>

                {/* Grand Total */}
                <div className="pt-2 flex justify-between items-baseline font-bold text-sm">
                  <span>Grand Total</span>
                  <span className="text-base font-black">₹{sampleCalc.grandTotal}</span>
                </div>

                {/* Footer Message */}
                <div className="text-center pt-4 text-[10px] text-zinc-600 font-sans leading-tight">
                  {taxSettings.receiptFooter || "Thank you for dining with us! Visit again."}
                </div>

                {/* Paper Tear Serration Visual */}
                <div className="mt-4 pt-2 border-t border-dotted border-zinc-300 flex justify-center text-[9px] text-zinc-400 font-sans tracking-widest uppercase">
                  80mm Live Thermal Preview
                </div>
              </div>
            </div>

          </div>
        )}

        {/* ══════════════════════════════════════════════════════════════════════ */}
        {/* ── TAB 2: QR MENU & ORDER SECURITY ── */}
        {/* ══════════════════════════════════════════════════════════════════════ */}
        {activeTab === 'SECURITY' && (
          <div className="max-w-3xl space-y-6">
            
            {/* 1. Menu Ordering Mode: PIN vs Staff Approval */}
            <section className="bg-white rounded-2xl border border-zinc-200/80 p-6 shadow-xs sm:p-7 shadow-xs space-y-5">
              <div>
                <h2 className="text-base font-bold text-zinc-900 tracking-tight">
                  QR Menu Ordering & Prank-Protection Mode
                </h2>
                <p className="text-zinc-500 text-xs mt-1">
                  Choose how guest table orders are verified before items reach the kitchen.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                
                {/* Option 1: 4-Digit Table PIN (Direct Fire) */}
                <div
                  onClick={() => setQrOrderMode('PIN_DIRECT_FIRE')}
                  className={`p-5 rounded-2xl border-2 transition-all cursor-pointer flex flex-col justify-between ${
                    qrOrderMode === 'PIN_DIRECT_FIRE'
                      ? 'border-[#E46254] bg-[#E46254]/5 shadow-xs'
                      : 'border-zinc-200 bg-white hover:border-zinc-300'
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="w-8 h-8 rounded-xl bg-zinc-100 flex items-center justify-center text-zinc-800">
                        <KeyRound size={16} strokeWidth={2} />
                      </div>
                      {qrOrderMode === 'PIN_DIRECT_FIRE' && (
                        <div className="w-4 h-4 rounded-full bg-[#E46254] flex items-center justify-center">
                          <Check size={10} className="text-white" strokeWidth={3} />
                        </div>
                      )}
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-zinc-900">
                        4-Digit Table PIN
                      </h3>
                      <span className="inline-block mt-0.5 text-[10.5px] font-semibold text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded-md">
                        Direct Kitchen Fire
                      </span>
                    </div>
                    <p className="text-xs text-zinc-500 leading-relaxed">
                      Guests enter the 4-digit PIN printed on their table stand. Confirms physical presence and fires items instantly to Kitchen KDS with zero staff delay.
                    </p>
                  </div>

                  <div className="mt-4 pt-3 border-t border-zinc-100 text-[11px] font-medium text-zinc-600">
                    Recommended for busy dining rush
                  </div>
                </div>

                {/* Option 2: Open Menu (Staff Approval Queue) */}
                <div
                  onClick={() => setQrOrderMode('OPEN_STAFF_APPROVAL')}
                  className={`p-5 rounded-2xl border-2 transition-all cursor-pointer flex flex-col justify-between ${
                    qrOrderMode === 'OPEN_STAFF_APPROVAL'
                      ? 'border-[#E46254] bg-[#E46254]/5 shadow-xs'
                      : 'border-zinc-200 bg-white hover:border-zinc-300'
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="w-8 h-8 rounded-xl bg-zinc-100 flex items-center justify-center text-zinc-800">
                        <UserCheck size={16} strokeWidth={2} />
                      </div>
                      {qrOrderMode === 'OPEN_STAFF_APPROVAL' && (
                        <div className="w-4 h-4 rounded-full bg-[#E46254] flex items-center justify-center">
                          <Check size={10} className="text-white" strokeWidth={3} />
                        </div>
                      )}
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-zinc-900">
                        Open Menu
                      </h3>
                      <span className="inline-block mt-0.5 text-[10.5px] font-semibold text-[#E46254] bg-[#E46254]/10 px-2 py-0.5 rounded-md">
                        1-Tap Staff Confirmation
                      </span>
                    </div>
                    <p className="text-xs text-zinc-500 leading-relaxed">
                      Guests order right away without typing a PIN. Orders highlight the table card for a quick 1-tap Confirm before cooking starts.
                    </p>
                  </div>

                  <div className="mt-4 pt-3 border-t border-zinc-100 text-[11px] font-medium text-zinc-600">
                    Fastest zero-PIN guest experience
                  </div>
                </div>

              </div>

              {qrOrderMode === 'OPEN_STAFF_APPROVAL' && (
                <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-zinc-100 animate-in fade-in duration-150">
                  <div>
                    <span className="text-xs font-bold text-zinc-900 block">
                      Confirmation Rule
                    </span>
                    <span className="text-[11px] text-zinc-500">
                      {qrApprovalScope === 'FIRST_ORDER_ONLY'
                        ? 'Verify 1st order only — repeat add-ons on the same table fire to kitchen automatically.'
                        : 'Require staff confirmation for every round.'}
                    </span>
                  </div>
                  <div className="inline-flex p-1 rounded-xl bg-zinc-100 border border-zinc-200/70 shrink-0 self-start sm:self-auto">
                    <button
                      type="button"
                      onClick={() => setQrApprovalScope('FIRST_ORDER_ONLY')}
                      className={`px-3 py-1.5 rounded-lg text-[11.5px] font-semibold transition-all cursor-pointer ${
                        qrApprovalScope === 'FIRST_ORDER_ONLY'
                          ? 'bg-white text-zinc-900 shadow-2xs'
                          : 'text-zinc-500 hover:text-zinc-800'
                      }`}
                    >
                      1st Order Only
                    </button>
                    <button
                      type="button"
                      onClick={() => setQrApprovalScope('EVERY_ORDER')}
                      className={`px-3 py-1.5 rounded-lg text-[11.5px] font-semibold transition-all cursor-pointer ${
                        qrApprovalScope === 'EVERY_ORDER'
                          ? 'bg-white text-zinc-900 shadow-2xs'
                          : 'text-zinc-500 hover:text-zinc-800'
                      }`}
                    >
                      Every Order
                    </button>
                  </div>
                </div>
              )}
            </section>

            {/* 1b. Venue Geolocation Guard (Anti-Prank Geofence) */}
            <section className="bg-white rounded-2xl border border-zinc-200/80 p-6 shadow-xs sm:p-7 space-y-5">
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-base font-bold text-zinc-900 tracking-tight">
                      Geolocation Ordering Menu (Anti-Prank Guard)
                    </h2>
                    <span
                      className={`text-[10.5px] font-bold px-2 py-0.5 rounded-full border ${
                        geoFenceEnabled
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-zinc-100 text-zinc-500 border-zinc-200/80'
                      }`}
                    >
                      {geoFenceEnabled ? 'Active' : 'Off'}
                    </span>
                  </div>
                  <p className="text-zinc-500 text-xs leading-relaxed max-w-xl">
                    Confirms the customer is physically inside your venue before Round 1 enters the kitchen.
                    Menu browsing is never blocked, and Round 2+ on active tables fire immediately.
                  </p>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={geoFenceEnabled}
                  aria-label="Enable Geolocation Ordering Guard"
                  onClick={() => setGeoFenceEnabled((prev) => !prev)}
                  className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 focus:outline-none ${
                    geoFenceEnabled ? 'bg-[#E46254]' : 'bg-zinc-200'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ${
                      geoFenceEnabled ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {geoFenceEnabled && (
                <div className="space-y-5 pt-4 border-t border-zinc-100 animate-in fade-in duration-150">
                  {/* Step 1: Venue Pin Coordinates */}
                  <div className="p-4 rounded-2xl bg-zinc-50/80 border border-zinc-200/80 space-y-3.5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <h3 className="text-xs font-bold text-zinc-900 flex items-center gap-1.5">
                          <MapPin size={14} className="text-[#E46254]" />
                          <span>1. Pin Your Restaurant Location</span>
                        </h3>
                        <p className="text-[11px] text-zinc-500 mt-0.5">
                          Stand near the dining area or paste coordinates directly from Google Maps.
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={locatingVenue}
                        onClick={handleCaptureVenueLocation}
                        className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-60 text-white text-xs font-semibold transition-all cursor-pointer shrink-0 active:scale-95"
                      >
                        {locatingVenue ? (
                          <Loader2 size={13} className="animate-spin" />
                        ) : (
                          <Crosshair size={13} />
                        )}
                        <span>{locatingVenue ? 'Getting GPS...' : 'Use Current Location'}</span>
                      </button>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-zinc-600 mb-1">
                        Quick Paste (Google Maps Link or &quot;Lat, Lng&quot;)
                      </label>
                      <input
                        type="text"
                        value={geoPasteInput}
                        onChange={(e) => handleApplyGeoPaste(e.target.value)}
                        placeholder="e.g. 19.076090, 72.877426 or paste Google Maps URL"
                        className="w-full px-3 py-2 text-xs bg-white border border-zinc-200 rounded-xl focus:outline-none focus:ring-1 focus:ring-zinc-900 font-medium"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-[11px] font-semibold text-zinc-600 mb-1">
                          Latitude
                        </label>
                        <input
                          type="text"
                          value={geoFenceLat}
                          onChange={(e) => setGeoFenceLat(e.target.value)}
                          placeholder="e.g. 19.076090"
                          className="w-full px-3 py-2 text-xs font-mono bg-white border border-zinc-200 rounded-xl focus:outline-none focus:ring-1 focus:ring-zinc-900"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-zinc-600 mb-1">
                          Longitude
                        </label>
                        <input
                          type="text"
                          value={geoFenceLng}
                          onChange={(e) => setGeoFenceLng(e.target.value)}
                          placeholder="e.g. 72.877426"
                          className="w-full px-3 py-2 text-xs font-mono bg-white border border-zinc-200 rounded-xl focus:outline-none focus:ring-1 focus:ring-zinc-900"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-zinc-600 mb-1">
                          Landmark Label (Optional)
                        </label>
                        <input
                          type="text"
                          value={geoFenceAddress}
                          onChange={(e) => setGeoFenceAddress(e.target.value)}
                          placeholder="e.g. Ground Floor Dining"
                          className="w-full px-3 py-2 text-xs bg-white border border-zinc-200 rounded-xl focus:outline-none focus:ring-1 focus:ring-zinc-900"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                      {geoPinFeedback ? (
                        <span
                          className={`text-[11px] font-medium flex items-center gap-1.5 ${
                            geoPinFeedback.type === 'error'
                              ? 'text-rose-600'
                              : geoPinFeedback.type === 'warning'
                              ? 'text-amber-700'
                              : 'text-emerald-700'
                          }`}
                        >
                          <Info size={12} className="shrink-0" />
                          <span>{geoPinFeedback.message}</span>
                        </span>
                      ) : (
                        <span className="text-[11px] text-zinc-500">
                          {sanitizeCoordinate(geoFenceLat, 'lat') !== null && sanitizeCoordinate(geoFenceLng, 'lng') !== null
                            ? `Active Pin: ${Number(geoFenceLat).toFixed(5)}, ${Number(geoFenceLng).toFixed(5)}`
                            : 'No venue coordinates pinned yet.'}
                        </span>
                      )}

                      {sanitizeCoordinate(geoFenceLat, 'lat') !== null &&
                        sanitizeCoordinate(geoFenceLng, 'lng') !== null && (
                          <a
                            href={`https://www.google.com/maps?q=${encodeURIComponent(
                              `${Number(geoFenceLat).toFixed(6)},${Number(geoFenceLng).toFixed(6)}`
                            )}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#E46254] hover:underline shrink-0"
                          >
                            <span>Verify Pin on Maps</span>
                            <ExternalLink size={11} />
                          </a>
                        )}
                    </div>
                  </div>

                  {/* Step 2: Realistic Venue Radius */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div>
                        <h3 className="text-xs font-bold text-zinc-900 flex items-center gap-1.5">
                          <Navigation size={13} className="text-[#E46254]" />
                          <span>2. Dining Area Radius</span>
                        </h3>
                        <p className="text-[11px] text-zinc-500 mt-0.5">
                          Realistic restaurant footprint (automatically tolerates up to ±40m indoor signal drift).
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      {GEO_RADIUS_PRESETS.map((preset) => {
                        const isSelected = geoFenceRadiusMeters === preset.meters;
                        return (
                          <button
                            key={preset.meters}
                            type="button"
                            onClick={() => setGeoFenceRadiusMeters(preset.meters)}
                            className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                              isSelected
                                ? 'border-[#E46254] bg-[#E46254]/5 ring-1 ring-[#E46254]/20'
                                : 'border-zinc-200 bg-white hover:border-zinc-300'
                            }`}
                          >
                            <div className="flex items-center justify-between">
                              <span className="text-sm font-black text-zinc-900 font-mono">
                                {preset.label}
                              </span>
                              {isSelected && (
                                <span className="w-4 h-4 rounded-full bg-[#E46254] text-white flex items-center justify-center">
                                  <Check size={10} strokeWidth={3} />
                                </span>
                              )}
                            </div>
                            <span className="text-[11px] text-zinc-500 font-medium block mt-0.5">
                              {preset.subtitle}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Step 3: Fallback Behavior when GPS Fails or Outside Radius */}
                  <div className="space-y-2.5">
                    <div>
                      <h3 className="text-xs font-bold text-zinc-900 flex items-center gap-1.5">
                        <ShieldCheck size={13} className="text-[#E46254]" />
                        <span>3. If Guest Is Outside Range or GPS Is Blocked</span>
                      </h3>
                      <p className="text-[11px] text-zinc-500 mt-0.5">
                        Choose how real-world indoor GPS failures, denied permissions, or remote orders behave.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      {[
                        {
                          mode: 'SMART_CONFIRM' as GeoFenceActionMode,
                          title: 'Smart Staff Confirm',
                          badge: 'Recommended',
                          desc: 'Holds order out of kitchen and alerts Captain & POS with distance/reason for 1-tap Confirm or Decline.',
                        },
                        {
                          mode: 'PIN_OR_CONFIRM' as GeoFenceActionMode,
                          title: 'Table Code + Confirm',
                          badge: 'Hybrid',
                          desc: 'Asks for the 4-digit Table Code when GPS fails, or lets guest send a confirmation request to Captain.',
                        },
                        {
                          mode: 'STRICT_BLOCK' as GeoFenceActionMode,
                          title: 'Strict Dine-In Lock',
                          badge: 'Strict',
                          desc: 'Blocks QR ordering when outside radius or GPS is denied; guest must retry GPS or call server.',
                        },
                      ].map((opt) => {
                        const active = geoFenceAction === opt.mode;
                        return (
                          <button
                            key={opt.mode}
                            type="button"
                            onClick={() => setGeoFenceAction(opt.mode)}
                            className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between ${
                              active
                                ? 'border-[#E46254] bg-[#E46254]/5 ring-1 ring-[#E46254]/20'
                                : 'border-zinc-200 bg-white hover:border-zinc-300'
                            }`}
                          >
                            <div>
                              <div className="flex items-center justify-between gap-2 mb-1">
                                <span className="text-xs font-bold text-zinc-900">{opt.title}</span>
                                <span
                                  className={`text-[9.5px] font-bold px-1.5 py-0.5 rounded ${
                                    active
                                      ? 'bg-[#E46254] text-white'
                                      : 'bg-zinc-100 text-zinc-600'
                                  }`}
                                >
                                  {opt.badge}
                                </span>
                              </div>
                              <p className="text-[11px] text-zinc-500 leading-relaxed">
                                {opt.desc}
                              </p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </section>

            {/* 2. Guest Payment & Settlement Flow */}
            <section className="bg-white rounded-2xl border border-zinc-200/80 p-6 shadow-xs sm:p-7 shadow-xs space-y-5">
              <div>
                <h2 className="text-base font-bold text-zinc-900 tracking-tight">
                  Guest Billing & Payment Workflow
                </h2>
                <p className="text-zinc-500 text-xs mt-1">
                  Choose how table guests settle their check.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                
                {/* Staff-Assisted */}
                <div
                  onClick={() => setBillingMode('STAFF_ASSISTED')}
                  className={`p-5 rounded-2xl border-2 transition-all cursor-pointer flex flex-col justify-between ${
                    billingMode === 'STAFF_ASSISTED'
                      ? 'border-[#E46254] bg-[#E46254]/5 shadow-xs'
                      : 'border-zinc-200 bg-white hover:border-zinc-300'
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="w-8 h-8 rounded-xl bg-zinc-100 flex items-center justify-center text-zinc-800">
                        <CreditCard size={16} strokeWidth={2} />
                      </div>
                      {billingMode === 'STAFF_ASSISTED' && (
                        <div className="w-4 h-4 rounded-full bg-[#E46254] flex items-center justify-center">
                          <Check size={10} className="text-white" strokeWidth={3} />
                        </div>
                      )}
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-zinc-900">
                        Staff-Assisted Checkout
                      </h3>
                      <p className="text-xs text-zinc-500 mt-1 leading-relaxed">
                        Guest taps "Request Bill" from their phone. Floor captain brings the paper check or collects Cash / Card / UPI at the counter.
                      </p>
                    </div>
                  </div>
                </div>

                {/* Self-Pay UPI */}
                <div
                  onClick={() => setBillingMode('SELF_PAY')}
                  className={`p-5 rounded-2xl border-2 transition-all cursor-pointer flex flex-col justify-between ${
                    billingMode === 'SELF_PAY'
                      ? 'border-[#E46254] bg-[#E46254]/5 shadow-xs'
                      : 'border-zinc-200 bg-white hover:border-zinc-300'
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="w-8 h-8 rounded-xl bg-zinc-100 flex items-center justify-center text-zinc-800">
                        <Smartphone size={16} strokeWidth={2} />
                      </div>
                      {billingMode === 'SELF_PAY' && (
                        <div className="w-4 h-4 rounded-full bg-[#E46254] flex items-center justify-center">
                          <Check size={10} className="text-white" strokeWidth={3} />
                        </div>
                      )}
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-zinc-900">
                        Self-Pay Digital UPI
                      </h3>
                      <p className="text-xs text-zinc-500 mt-1 leading-relaxed">
                        Guest scans dynamic UPI QR from their phone via Google Pay or PhonePe. Order auto-clears once payment is verified.
                      </p>
                    </div>
                  </div>
                </div>

              </div>
            </section>

            {/* 3. Floor Tables, Zones & Printable QR Codes */}
            <section className="bg-white rounded-2xl border border-zinc-200/80 p-6 sm:p-7 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3.5">
                <div className="w-10 h-10 rounded-2xl bg-[#E46254]/10 text-[#E46254] flex items-center justify-center shrink-0">
                  <QrCode size={18} strokeWidth={2} />
                </div>
                <div>
                  <h2 className="text-base font-bold text-zinc-900 tracking-tight">
                    Floor Tables, Zones &amp; QR Setup
                  </h2>
                  <p className="text-zinc-500 text-xs mt-1 leading-relaxed">
                    Add or remove dining tables, organize floor zones, and download table QR codes right from this terminal.
                  </p>
                </div>
              </div>
              <Link
                href="/dashboard/locations"
                className="px-4 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 transition-all active:scale-95 shrink-0"
              >
                <span>Manage Tables &amp; QRs</span>
                <ArrowRight size={14} />
              </Link>
            </section>

          </div>
        )}

        {/* ══════════════════════════════════════════════════════════════════════ */}
        {/* ── TAB 3: POS & HARDWARE (PRINTERS & RECEIPT SETUP) ── */}
        {/* ══════════════════════════════════════════════════════════════════════ */}
        {activeTab === 'HARDWARE' && (
          <div className="max-w-5xl space-y-6">

            {/* Notification / Feedback Banner */}
            {printerFeedback && (
              <div className={`px-4 py-3 rounded-xl flex items-center gap-2.5 border text-xs font-medium animate-in fade-in duration-150 ${
                printerFeedback.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}>
                {printerFeedback.type === 'success' ? (
                  <CheckCircle size={15} className="shrink-0 text-emerald-600" />
                ) : (
                  <AlertCircle size={15} className="shrink-0 text-rose-600" />
                )}
                <span>{printerFeedback.message}</span>
              </div>
            )}

            {/* 1. Printers Table */}
            <section className="bg-white rounded-2xl border border-zinc-200/80 shadow-xs overflow-hidden">
              <div className="px-6 py-5 border-b border-zinc-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2 className="text-base font-bold text-zinc-900 tracking-tight">
                      Printers
                    </h2>
                      {isDesktopApp ? (
                        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200/70">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                          Windows Spooler Ready
                        </span>
                      ) : Boolean(localBridgeInput.trim()) || isLoopbackOrigin ? (
                        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200/70">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                          Local Bridge Ready
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-50 text-amber-700 border border-amber-200/70">
                          <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                          Cloud Browser (Use Desktop .exe for USB)
                        </span>
                      )}
                  </div>
                  <p className="text-xs text-zinc-500 mt-1">
                    Add your counter and kitchen thermal printers. Bills and KOTs automatically go to the assigned station.
                  </p>
                </div>

                <div className="flex items-center gap-2 self-start sm:self-auto shrink-0">
                  <button
                    type="button"
                    onClick={refreshPrinters}
                    disabled={loadingPrinters}
                    className="px-3 py-2 bg-zinc-100 hover:bg-zinc-200 text-zinc-700 text-xs font-medium rounded-xl flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
                  >
                    <RefreshCw size={13} className={loadingPrinters ? 'animate-spin' : ''} />
                    <span>Scan USB</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleScanLan(false)}
                    disabled={scanningLan}
                    className="px-3 py-2 bg-zinc-100 hover:bg-zinc-200 text-zinc-700 text-xs font-medium rounded-xl flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
                  >
                    {scanningLan ? <Loader2 size={13} className="animate-spin" /> : <Wifi size={13} />}
                    <span>{scanningLan ? 'Scanning...' : 'Scan LAN'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleOpenAddModal()}
                    className="px-4 py-2 bg-[#E46254] hover:bg-[#d04e41] text-white text-xs font-semibold rounded-xl flex items-center gap-1.5 transition-all shadow-xs cursor-pointer active:scale-95"
                  >
                    <Plus size={14} strokeWidth={2.5} />
                    <span>Add Printer</span>
                  </button>
                </div>
              </div>

              {showUsbBanner && (
                <div className="px-6 py-3.5 bg-zinc-50/80 border-b border-zinc-100 flex flex-col gap-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-xs font-semibold text-zinc-800">
                      {loadingPrinters ? (
                        <>
                          <Loader2 size={13} className="animate-spin text-zinc-500" />
                          <span>Scanning Windows USB printers &amp; COM ports...</span>
                        </>
                      ) : !isDesktopApp && !localBridgeInput.trim() && !isLoopbackOrigin ? (
                        <>
                          <AlertCircle size={13} className="text-amber-600 shrink-0" />
                          <span className="text-amber-800 font-medium">
                            Cloud browsers cannot talk to USB printers directly. Open the TableTapy Desktop app (.exe) on Windows or set a Local Print Bridge URL below.
                          </span>
                        </>
                      ) : (installedPrinters.some((p) => !isVirtualWindowsPrinter(p)) || serialPorts.length > 0) ? (
                        <>
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                          <span>
                            {installedPrinters.filter((p) => !isVirtualWindowsPrinter(p)).length} physical USB printer(s)
                            {serialPorts.length > 0 ? ` · ${serialPorts.length} COM port(s)` : ''} detected on Windows
                          </span>
                        </>
                      ) : (
                        <>
                          <AlertCircle size={13} className="text-rose-500 shrink-0" />
                          <span className="text-rose-700 font-medium">
                            No physical USB thermal printer driver found in Windows (only virtual PDF/XPS). Connect USB cable, turn printer ON, and install its Windows driver (or Generic / Text Only on USB001).
                          </span>
                        </>
                      )}
                    </div>
                    {!loadingPrinters && (
                      <button
                        type="button"
                        onClick={() => setShowUsbBanner(false)}
                        className="text-[11px] font-medium text-zinc-400 hover:text-zinc-700 cursor-pointer shrink-0"
                      >
                        Dismiss
                      </button>
                    )}
                  </div>

                  {!loadingPrinters && (installedPrinters.some((p) => !isVirtualWindowsPrinter(p)) || serialPorts.length > 0) && (
                    <div className="flex flex-wrap gap-2">
                      {installedPrinters
                        .filter((p) => !isVirtualWindowsPrinter(p))
                        .map((printerName) => {
                          const bound = printerDevices.some(
                            (d) =>
                              d.type === 'USB' &&
                              !d.serialPort &&
                              findMatchingInstalledPrinter(d.windowsPrinterName || '', [printerName]) !== null
                          );
                          return (
                            <div
                              key={printerName}
                              className="inline-flex items-center gap-2.5 px-3 py-1.5 bg-white border border-zinc-200 rounded-xl text-xs shadow-2xs"
                            >
                              <span className="font-mono font-semibold text-zinc-900">{printerName}</span>
                              {bound ? (
                                <span className="text-[11px] font-medium text-emerald-700">Bound</span>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => handleQuickBindUsbPrinter({ windowsPrinterName: printerName })}
                                    className="text-[11px] font-semibold text-[#E46254] hover:underline cursor-pointer"
                                  >
                                    Use for Counter
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleOpenAddModal({ type: 'USB', windowsPrinterName: printerName })}
                                    className="text-[11px] font-medium text-zinc-600 hover:text-zinc-900 cursor-pointer"
                                  >
                                    + Configure
                                  </button>
                                </>
                              )}
                            </div>
                          );
                        })}
                      {serialPorts.map((sp) => {
                        const bound = printerDevices.some(
                          (d) => d.serialPort?.toUpperCase() === sp.port.toUpperCase()
                        );
                        return (
                          <div
                            key={sp.port}
                            className="inline-flex items-center gap-2.5 px-3 py-1.5 bg-white border border-zinc-200 rounded-xl text-xs shadow-2xs"
                          >
                            <span className="font-mono font-semibold text-zinc-900">{sp.label}</span>
                            {bound ? (
                              <span className="text-[11px] font-medium text-emerald-700">Bound</span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleQuickBindUsbPrinter({ serialPort: sp.port })}
                                className="text-[11px] font-semibold text-[#E46254] hover:underline cursor-pointer"
                              >
                                Use for Counter
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {showLanBanner && (
                <div className="px-6 py-3.5 bg-zinc-50/80 border-b border-zinc-100 flex flex-col gap-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-xs font-semibold text-zinc-800">
                      {scanningLan ? (
                        <>
                          <Loader2 size={13} className="animate-spin text-zinc-500" />
                          <span>Scanning local network on port 9100...</span>
                        </>
                      ) : lanPrintersFound && lanPrintersFound.length > 0 ? (
                        <>
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                          <span>
                            {lanPrintersFound.length} LAN printer{lanPrintersFound.length === 1 ? '' : 's'} detected
                            {lanScanSubnets.length > 0 ? ` (${lanScanSubnets.join(', ')})` : ''}
                          </span>
                        </>
                      ) : (
                        <>
                          <AlertCircle size={13} className="text-zinc-400" />
                          <span className="text-zinc-600 font-medium">
                            No port-9100 printers found{lanScanSubnets.length > 0 ? ` on ${lanScanSubnets.join(', ')}` : ''}. Verify Ethernet cable, power, and same router.
                          </span>
                        </>
                      )}
                    </div>
                    {!scanningLan && (
                      <button
                        type="button"
                        onClick={() => setShowLanBanner(false)}
                        className="text-[11px] font-medium text-zinc-400 hover:text-zinc-700 cursor-pointer"
                      >
                        Dismiss
                      </button>
                    )}
                  </div>

                  {!scanningLan && lanPrintersFound && lanPrintersFound.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {lanPrintersFound.map((candidate) => {
                        const alreadyAdded = printerDevices.some(
                          (d) => d.type === 'NETWORK' && d.ip === candidate.ip && (d.port || 9100) === candidate.port
                        );
                        return (
                          <div
                            key={`${candidate.ip}:${candidate.port}`}
                            className="inline-flex items-center gap-3 px-3 py-1.5 bg-white border border-zinc-200 rounded-xl text-xs shadow-2xs"
                          >
                            <span className="font-mono font-semibold text-zinc-900">
                              {candidate.ip}:{candidate.port}
                            </span>
                            <span className="text-[11px] text-zinc-400">{candidate.latencyMs}ms</span>
                            {alreadyAdded ? (
                              <span className="text-[11px] font-medium text-emerald-700">Configured</span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleOpenAddModal({ ip: candidate.ip, port: candidate.port })}
                                className="text-[11px] font-semibold text-[#E46254] hover:underline cursor-pointer"
                              >
                                + Configure
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-zinc-50/70 border-b border-zinc-100 text-[11px] font-semibold text-zinc-500">
                      <th className="py-3 px-6">Printer Name</th>
                      <th className="py-3 px-4">Connection</th>
                      <th className="py-3 px-4">IP / Port / Driver</th>
                      <th className="py-3 px-4">Assigned Job</th>
                      <th className="py-3 px-4">Categories</th>
                      <th className="py-3 px-6 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 text-xs">
                    {printerDevices.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-12 px-6 text-center">
                          <Printer size={24} className="mx-auto text-zinc-300 mb-2" />
                          <p className="text-sm font-semibold text-zinc-800">No printers added yet</p>
                          <p className="text-xs text-zinc-500 mt-1 mb-4">
                            Add your counter printer for bills or a kitchen LAN printer for KOT tickets.
                          </p>
                          <button
                            type="button"
                            onClick={() => handleOpenAddModal()}
                            className="px-4 py-2 bg-[#E46254] hover:bg-[#d04e41] text-white text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 transition-all shadow-xs cursor-pointer"
                          >
                            <Plus size={14} strokeWidth={2.5} />
                            <span>Add First Printer</span>
                          </button>
                        </td>
                      </tr>
                    ) : (
                      printerDevices.map((dev) => {
                        const isAllCats = !dev.categories || dev.categories.length === 0 || dev.categories.includes('ALL');
                        const isTestingThis = deviceTestingId === dev.id;
                        const isPingingThis = devicePingingId === dev.id;

                        const jobLabels: string[] = [];
                        if (dev.roles.includes('BILL') && dev.roles.includes('TOKEN')) {
                          jobLabels.push('Guest Bill & Tokens');
                        } else if (dev.roles.includes('BILL')) {
                          jobLabels.push('Guest Bill');
                        } else if (dev.roles.includes('TOKEN')) {
                          jobLabels.push('Takeaway Token');
                        }
                        if (dev.roles.includes('KOT')) {
                          jobLabels.push('Kitchen Ticket (KOT)');
                        }

                        return (
                          <tr
                            key={dev.id}
                            className={`transition-colors hover:bg-zinc-50/70 ${
                              dev.enabled === false ? 'opacity-50' : ''
                            }`}
                          >
                            {/* Printer Name */}
                            <td className="py-3.5 px-6">
                              <div className="font-semibold text-zinc-900">
                                {dev.name}
                              </div>
                              <div className="text-[11px] text-zinc-400 mt-0.5">
                                {dev.paperWidth === '58MM' ? '58mm roll' : '80mm roll'}
                                {dev.enabled === false ? ' · Paused' : ''}
                              </div>
                            </td>

                            {/* Connection */}
                            <td className="py-3.5 px-4 whitespace-nowrap text-zinc-700 font-medium">
                              <span className="inline-flex items-center gap-1.5">
                                {dev.type === 'USB' ? (
                                  <>
                                    <Cable size={13} className="text-zinc-400" />
                                    <span>USB (OS Spooler)</span>
                                  </>
                                ) : dev.type === 'BLUETOOTH' ? (
                                  <>
                                    <Radio size={13} className="text-blue-500" />
                                    <span>Bluetooth BLE</span>
                                  </>
                                ) : (
                                  <>
                                    <Wifi size={13} className="text-[#E46254]" />
                                    <span>Network IP (LAN)</span>
                                  </>
                                )}
                              </span>
                            </td>

                            {/* IP / Port / Driver */}
                            <td className="py-3.5 px-4">
                              <div className="flex items-center gap-2">
                                <span className="font-mono text-xs text-zinc-800">
                                  {dev.type === 'NETWORK'
                                    ? `${dev.ip || '127.0.0.1'}:${dev.port || 9100}`
                                    : dev.type === 'BLUETOOTH'
                                      ? (dev.serialPort
                                          ? `${dev.serialPort} (${dev.baudRate || 9600} baud)`
                                          : dev.windowsPrinterName || dev.bluetoothName || dev.name || 'Bluetooth Printer')
                                      : dev.serialPort
                                        ? `${dev.serialPort} (${dev.baudRate || 9600} baud)`
                                        : `${dev.windowsPrinterName || 'Auto Thermal / Default'}${dev.gdiMode ? ' (GDI)' : ''}`}
                                </span>
                                {dev.type === 'NETWORK' && (
                                  <button
                                    type="button"
                                    onClick={() => handleTestDevicePing(dev)}
                                    disabled={isPingingThis}
                                    className="text-[11px] font-medium text-[#E46254] hover:underline cursor-pointer disabled:opacity-50"
                                  >
                                    {isPingingThis ? 'Pinging...' : 'Ping'}
                                  </button>
                                )}
                              </div>
                            </td>

                            {/* Assigned Job */}
                            <td className="py-3.5 px-4 text-zinc-800 font-medium">
                              {jobLabels.join(', ') || 'Unassigned'}
                            </td>

                            {/* Categories */}
                            <td className="py-3.5 px-4 text-zinc-600">
                              {dev.roles.includes('KOT')
                                ? (isAllCats ? 'All Kitchen Items' : dev.categories?.join(', '))
                                : 'All (Final Receipt)'}
                            </td>

                            {/* Actions */}
                            <td className="py-3.5 px-6 text-right whitespace-nowrap">
                              <div className="inline-flex items-center justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => handleTestDevicePrint(dev)}
                                  disabled={isTestingThis}
                                  className="px-2.5 py-1.5 bg-white hover:bg-zinc-50 border border-zinc-200 text-zinc-800 text-[11px] font-semibold rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs disabled:opacity-50"
                                >
                                  {isTestingThis ? <Loader2 size={11} className="animate-spin" /> : <Printer size={11} />}
                                  <span>Test Print</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() => handleOpenEditModal(dev)}
                                  title="Edit Printer"
                                  className="p-1.5 text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 rounded-lg transition-colors cursor-pointer"
                                >
                                  <Edit3 size={14} />
                                </button>

                                <button
                                  type="button"
                                  onClick={() => handleDeleteDevice(dev.id, dev.name)}
                                  title="Remove Printer"
                                  className="p-1.5 text-zinc-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                                >
                                  <Trash2 size={14} />
                                </button>

                                <button
                                  type="button"
                                  onClick={() => handleToggleDeviceEnabled(dev.id)}
                                  title={dev.enabled !== false ? 'Enabled (Click to pause)' : 'Paused (Click to enable)'}
                                  className={`w-9 h-5 rounded-full transition-colors cursor-pointer relative p-0.5 shrink-0 ${
                                    dev.enabled !== false ? 'bg-[#E46254]' : 'bg-zinc-200'
                                  }`}
                                >
                                  <div className={`w-4 h-4 rounded-full bg-white transition-transform ${
                                    dev.enabled !== false ? 'translate-x-4' : 'translate-x-0'
                                  }`} />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            {/* 1B. Cloud-to-Local Print Bridge & Multi-Terminal LAN Relay */}
            <section className="bg-white rounded-2xl border border-zinc-200/80 p-6 shadow-xs space-y-4">
              <div>
                <h2 className="text-base font-bold text-zinc-900 tracking-tight">
                  Local Print Bridge &amp; Offline LAN Sync
                </h2>
                <p className="text-zinc-500 text-xs mt-0.5">
                  Optional: point cloud browser tablets to your counter POS PC IP so USB/LAN printing and Counter-KDS-Captain order sync keep running even if internet drops.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-zinc-700 mb-1">
                    Local Print Bridge URL
                  </label>
                  <input
                    type="url"
                    value={localBridgeInput}
                    onChange={(e) => setLocalBridgeInput(e.target.value)}
                    onBlur={() => setLocalPrintBridgeUrl(localBridgeInput)}
                    placeholder="e.g. http://192.168.1.50:3000"
                    className="w-full px-3 py-2 bg-zinc-50 border border-zinc-200 rounded-xl text-xs font-mono text-zinc-900 outline-none focus:bg-white focus:border-zinc-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-zinc-700 mb-1">
                    LAN Order Sync Host URL
                  </label>
                  <input
                    type="url"
                    value={lanHubInput}
                    onChange={(e) => setLanHubInput(e.target.value)}
                    onBlur={() => setLanHubUrl(lanHubInput)}
                    placeholder="e.g. http://192.168.1.50:3942"
                    className="w-full px-3 py-2 bg-zinc-50 border border-zinc-200 rounded-xl text-xs font-mono text-zinc-900 outline-none focus:bg-white focus:border-zinc-900"
                  />
                  {embeddedLanHubUrl && (
                    <p className="mt-1 text-[10.5px] text-emerald-700 font-semibold">
                      Desktop Embedded LAN Hub active on <span className="font-mono">{embeddedLanHubUrl}</span>
                    </p>
                  )}
                </div>
              </div>
            </section>

            {/* 2. Printing Preferences */}
            <section className="bg-white rounded-2xl border border-zinc-200/80 p-6 shadow-xs space-y-5">
              <div>
                <h2 className="text-base font-bold text-zinc-900 tracking-tight">
                  Receipt &amp; KOT Preferences
                </h2>
                <p className="text-zinc-500 text-xs mt-0.5">
                  Default paper roll size, copies, and automatic printing behavior in the POS.
                </p>
              </div>

              {/* Default Paper Width */}
              <div className="space-y-2">
                <label className="text-xs font-semibold text-zinc-800 block">Default Roll Width</label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div
                    onClick={() => setPaperWidth('80MM')}
                    className={`p-3.5 rounded-xl border-2 transition-all cursor-pointer flex items-center justify-between ${
                      paperWidth === '80MM' ? 'border-[#E46254] bg-[#E46254]/5' : 'border-zinc-200 bg-white hover:border-zinc-300'
                    }`}
                  >
                    <div>
                      <span className="text-xs font-bold text-zinc-900 block">80mm (3-Inch Standard)</span>
                      <span className="text-[11px] text-zinc-500">Standard desktop receipt printers (Epson TM-T82, TVS, Rugtek)</span>
                    </div>
                    {paperWidth === '80MM' && (
                      <div className="w-4 h-4 rounded-full bg-[#E46254] flex items-center justify-center shrink-0">
                        <Check size={10} className="text-white" strokeWidth={3} />
                      </div>
                    )}
                  </div>

                  <div
                    onClick={() => setPaperWidth('58MM')}
                    className={`p-3.5 rounded-xl border-2 transition-all cursor-pointer flex items-center justify-between ${
                      paperWidth === '58MM' ? 'border-[#E46254] bg-[#E46254]/5' : 'border-zinc-200 bg-white hover:border-zinc-300'
                    }`}
                  >
                    <div>
                      <span className="text-xs font-bold text-zinc-900 block">58mm (2-Inch Compact)</span>
                      <span className="text-[11px] text-zinc-500">Compact portable or small desktop thermal printers</span>
                    </div>
                    {paperWidth === '58MM' && (
                      <div className="w-4 h-4 rounded-full bg-[#E46254] flex items-center justify-center shrink-0">
                        <Check size={10} className="text-white" strokeWidth={3} />
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Print Copies */}
              <div className="pt-3 border-t border-zinc-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div>
                  <span className="text-xs font-semibold text-zinc-800 block">Bill Print Copies</span>
                  <span className="text-[11px] text-zinc-500">Number of receipt copies printed per table settlement</span>
                </div>

                <div className="flex items-center gap-1.5 bg-zinc-100 p-1 rounded-xl self-start sm:self-auto">
                  <button
                    type="button"
                    onClick={() => setPrintCopies(1)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                      printCopies === 1 ? 'bg-white text-[#E46254] shadow-xs' : 'text-zinc-600 hover:text-zinc-900'
                    }`}
                  >
                    1 Copy (Guest Bill)
                  </button>
                  <button
                    type="button"
                    onClick={() => setPrintCopies(2)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                      printCopies === 2 ? 'bg-white text-[#E46254] shadow-xs' : 'text-zinc-600 hover:text-zinc-900'
                    }`}
                  >
                    2 Copies (Guest + Store)
                  </button>
                </div>
              </div>

              {/* Auto-print Bill Toggle */}
              <div className="pt-3 border-t border-zinc-100 flex items-center justify-between">
                <div>
                  <span className="text-xs font-semibold text-zinc-800 block">Auto-Print Bill on Settle</span>
                  <span className="text-[11px] text-zinc-500">Automatically trigger thermal print when cashier marks order as PAID</span>
                </div>

                <button
                  type="button"
                  onClick={() => setAutoPrintOnSettle(!autoPrintOnSettle)}
                  className={`w-11 h-6 rounded-full transition-colors cursor-pointer relative p-0.5 ${
                    autoPrintOnSettle ? 'bg-[#E46254]' : 'bg-zinc-200'
                  }`}
                >
                  <div className={`w-5 h-5 rounded-full bg-white transition-transform ${
                    autoPrintOnSettle ? 'translate-x-5' : 'translate-x-0'
                  }`} />
                </button>
              </div>

              {/* Auto-print KOT Toggle */}
              <div className="pt-3 border-t border-zinc-100 flex items-center justify-between">
                <div>
                  <span className="text-xs font-semibold text-zinc-800 block">Auto-Print KOT on Punch / Fire</span>
                  <span className="text-[11px] text-zinc-500">
                    Immediately print KOT ticket to kitchen and station printers when order is placed or fired
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => setAutoKotPrint(!autoKotPrint)}
                  className={`w-11 h-6 rounded-full transition-colors cursor-pointer relative p-0.5 ${
                    autoKotPrint ? 'bg-[#E46254]' : 'bg-zinc-200'
                  }`}
                >
                  <div className={`w-5 h-5 rounded-full bg-white transition-transform ${
                    autoKotPrint ? 'translate-x-5' : 'translate-x-0'
                  }`} />
                </button>
              </div>

              {/* Desktop Windows Print Dialog Fallback Toggle */}
              <div className="pt-3 border-t border-zinc-100 flex items-center justify-between">
                <div>
                  <span className="text-xs font-semibold text-zinc-800 block">Windows Print Dialog Backup (Bills / Invoices)</span>
                  <span className="text-[11px] text-zinc-500">
                    On the Desktop app, open the Windows Print Dialog automatically for bills if direct USB printing fails
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    const next = !desktopDialogFallback;
                    setDesktopDialogFallback(next);
                    if (typeof window !== 'undefined') {
                      localStorage.setItem('tabletapy_desktop_dialog_fallback', next ? 'true' : 'false');
                    }
                  }}
                  className={`w-11 h-6 rounded-full transition-colors cursor-pointer relative p-0.5 ${
                    desktopDialogFallback ? 'bg-[#E46254]' : 'bg-zinc-200'
                  }`}
                >
                  <div className={`w-5 h-5 rounded-full bg-white transition-transform ${
                    desktopDialogFallback ? 'translate-x-5' : 'translate-x-0'
                  }`} />
                </button>
              </div>

              {/* Kitchen Routing & Takeaway Workflow */}
              <div className="pt-4 border-t border-zinc-100 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div>
                    <span className="text-xs font-bold text-zinc-900 block">Default POS Startup Screen</span>
                    <span className="text-[11px] text-zinc-500">
                      Open Floor Map for table-service cafés or Takeaway counter directly for QSR/Darshini shops
                    </span>
                  </div>
                  <div className="inline-flex bg-zinc-100 p-1 rounded-xl border border-zinc-200/70">
                    <button
                      type="button"
                      onClick={() => setDefaultPosMode('DINE_IN')}
                      className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                        defaultPosMode === 'DINE_IN'
                          ? 'bg-white text-zinc-900 shadow-2xs'
                          : 'text-zinc-500 hover:text-zinc-800'
                      }`}
                    >
                      Floor Map
                    </button>
                    <button
                      type="button"
                      onClick={() => setDefaultPosMode('TAKEAWAY')}
                      className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                        defaultPosMode === 'TAKEAWAY'
                          ? 'bg-white text-[#E46254] shadow-2xs'
                          : 'text-zinc-500 hover:text-zinc-800'
                      }`}
                    >
                      Takeaway Counter
                    </button>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div>
                    <span className="text-xs font-bold text-zinc-900 block">Kitchen Workflow (KOT vs KDS)</span>
                    <span className="text-[11px] text-zinc-500">
                      Turn KDS off completely if your kitchen only uses paper KOT tickets
                    </span>
                  </div>
                  <div className="inline-flex bg-zinc-100 p-1 rounded-xl border border-zinc-200/70">
                    {(
                      [
                        { id: 'KOT_ONLY', label: 'KOT Only' },
                        { id: 'KDS_ONLY', label: 'KDS Only' },
                        { id: 'BOTH', label: 'Both KOT + KDS' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setKitchenRoutingMode(opt.id)}
                        className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                          kitchenRoutingMode === opt.id
                            ? 'bg-white text-zinc-900 shadow-2xs'
                            : 'text-zinc-500 hover:text-zinc-800'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div>
                    <span className="text-xs font-bold text-zinc-900 block">Dine-In Table Settlement Flow</span>
                    <span className="text-[11px] text-zinc-500">
                      1-Click frees table immediately on payment (Petpooja style); 2-Step keeps table Green Paid until guests leave
                    </span>
                  </div>
                  <div className="inline-flex bg-zinc-100 p-1 rounded-xl border border-zinc-200/70">
                    <button
                      type="button"
                      onClick={() => setDineInSettleMode('ONE_CLICK_FREE')}
                      className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                        dineInSettleMode === 'ONE_CLICK_FREE'
                          ? 'bg-white text-zinc-900 shadow-2xs'
                          : 'text-zinc-500 hover:text-zinc-800'
                      }`}
                    >
                      1-Click Free Table
                    </button>
                    <button
                      type="button"
                      onClick={() => setDineInSettleMode('TWO_STEP_HOLD')}
                      className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                        dineInSettleMode === 'TWO_STEP_HOLD'
                          ? 'bg-white text-[#E46254] shadow-2xs'
                          : 'text-zinc-500 hover:text-zinc-800'
                      }`}
                    >
                      2-Step (Paid → Clear)
                    </button>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div>
                    <span className="text-xs font-bold text-zinc-900 block">Takeaway Counter Mode</span>
                    <span className="text-[11px] text-zinc-500">
                      Normal POS completes immediately on Save &amp; Print; Queue holds tokens until handed over
                    </span>
                  </div>
                  <div className="inline-flex bg-zinc-100 p-1 rounded-xl border border-zinc-200/70">
                    <button
                      type="button"
                      onClick={() => setTakeawayFlowMode('EXPRESS')}
                      className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                        takeawayFlowMode === 'EXPRESS'
                          ? 'bg-white text-zinc-900 shadow-2xs'
                          : 'text-zinc-500 hover:text-zinc-800'
                      }`}
                    >
                      Normal POS (Instant)
                    </button>
                    <button
                      type="button"
                      onClick={() => setTakeawayFlowMode('PICKUP_QUEUE')}
                      className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                        takeawayFlowMode === 'PICKUP_QUEUE'
                          ? 'bg-white text-[#E46254] shadow-2xs'
                          : 'text-zinc-500 hover:text-zinc-800'
                      }`}
                    >
                      Pickup Queue
                    </button>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div>
                    <span className="text-xs font-semibold text-zinc-800 block">Daily Token Reset Starting Number</span>
                    <span className="text-[11px] text-zinc-500">
                      Sequential daily tokens reset automatically every morning
                    </span>
                  </div>
                  <div className="inline-flex bg-zinc-100 p-1 rounded-xl border border-zinc-200/70">
                    <button
                      type="button"
                      onClick={() => setTakeawayTokenStart(1)}
                      className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer font-mono ${
                        takeawayTokenStart === 1
                          ? 'bg-white text-zinc-900 shadow-2xs'
                          : 'text-zinc-500 hover:text-zinc-800'
                      }`}
                    >
                      #1, #2, #3
                    </button>
                    <button
                      type="button"
                      onClick={() => setTakeawayTokenStart(101)}
                      className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer font-mono ${
                        takeawayTokenStart === 101
                          ? 'bg-white text-zinc-900 shadow-2xs'
                          : 'text-zinc-500 hover:text-zinc-800'
                      }`}
                    >
                      #101, #102
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between">
                  <div>
                    <span className="text-xs font-semibold text-zinc-800 block">Print Kitchen KOT on Takeaway Orders</span>
                    <span className="text-[11px] text-zinc-500">
                      Prints a Kitchen KOT alongside the Takeaway Customer Bill (turn OFF only if counter prints 1 slip)
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAutoPrintTakeawayKot(!autoPrintTakeawayKot)}
                    className={`w-11 h-6 rounded-full transition-colors cursor-pointer relative p-0.5 ${
                      autoPrintTakeawayKot ? 'bg-[#E46254]' : 'bg-zinc-200'
                    }`}
                  >
                    <div className={`w-5 h-5 rounded-full bg-white transition-transform ${
                      autoPrintTakeawayKot ? 'translate-x-5' : 'translate-x-0'
                    }`} />
                  </button>
                </div>

                {/* Takeaway Packaging Configuration (Mode + Custom Prices) */}
                <div className="pt-3 border-t border-zinc-200/70 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                    <div>
                      <span className="text-xs font-semibold text-zinc-800 block">Takeaway Packaging Charge Mode</span>
                      <span className="text-[11px] text-zinc-500">
                        Choose flat fee per order or multiply automatically by total dishes packed
                      </span>
                    </div>
                    <div className="inline-flex bg-zinc-100 p-1 rounded-xl border border-zinc-200/70">
                      <button
                        type="button"
                        onClick={() => setTakeawayPackagingMode('FLAT')}
                        className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                          takeawayPackagingMode === 'FLAT'
                            ? 'bg-white text-zinc-900 shadow-2xs'
                            : 'text-zinc-500 hover:text-zinc-800'
                        }`}
                      >
                        Flat per Order
                      </button>
                      <button
                        type="button"
                        onClick={() => setTakeawayPackagingMode('PER_ITEM')}
                        className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                          takeawayPackagingMode === 'PER_ITEM'
                            ? 'bg-white text-[#E46254] shadow-2xs'
                            : 'text-zinc-500 hover:text-zinc-800'
                        }`}
                      >
                        Per Item Qty
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="bg-white rounded-xl border border-zinc-200/80 p-3 flex items-center justify-between gap-3">
                      <div>
                        <label className="text-xs font-semibold text-zinc-800 block">Paper Bag Rate (₹)</label>
                        <span className="text-[10.5px] text-zinc-400">Set ₹0 for free</span>
                      </div>
                      <div className="flex items-center gap-1">
                        <span className="text-xs font-mono text-zinc-400">₹</span>
                        <input
                          type="number"
                          min={0}
                          max={500}
                          value={takeawayBagPrice}
                          onChange={(e) => setTakeawayBagPrice(Math.max(0, Number(e.target.value) || 0))}
                          className="w-20 px-2.5 py-1.5 bg-zinc-50 border border-zinc-200 rounded-lg text-xs font-mono font-bold text-right outline-none focus:border-[#E46254]"
                        />
                      </div>
                    </div>

                    <div className="bg-white rounded-xl border border-zinc-200/80 p-3 flex items-center justify-between gap-3">
                      <div>
                        <label className="text-xs font-semibold text-zinc-800 block">Container / Box Rate (₹)</label>
                        <span className="text-[10.5px] text-zinc-400">Set ₹0 for free</span>
                      </div>
                      <div className="flex items-center gap-1">
                        <span className="text-xs font-mono text-zinc-400">₹</span>
                        <input
                          type="number"
                          min={0}
                          max={500}
                          value={takeawayBoxPrice}
                          onChange={(e) => setTakeawayBoxPrice(Math.max(0, Number(e.target.value) || 0))}
                          className="w-20 px-2.5 py-1.5 bg-zinc-50 border border-zinc-200 rounded-lg text-xs font-mono font-bold text-right outline-none focus:border-[#E46254]"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* 4. Touchscreen Monitor & On-Screen Numpad */}
            <section className="bg-white rounded-2xl border border-zinc-200/80 p-6 shadow-xs space-y-5">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-base font-bold text-zinc-900 tracking-tight">
                      Touchscreen Monitor & On-Screen Numpad
                    </h2>
                    <span className="text-[10px] font-semibold tracking-wide uppercase px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-600 border border-zinc-200">
                      Touch Ergonomics
                    </span>
                  </div>
                  <p className="text-zinc-500 text-xs mt-1 leading-relaxed">
                    Designed for touch all-in-one monitors where cashiers don't use a physical keyboard. Automatically opens an on-screen touch dial for entering quantities, table numbers, phone digits, and cash tender amounts.
                  </p>
                </div>

                <div className="w-10 h-10 rounded-2xl bg-zinc-100 flex items-center justify-center text-zinc-700 shrink-0">
                  <Monitor size={20} strokeWidth={1.75} />
                </div>
              </div>

              <div className="bg-zinc-50 border border-zinc-200/80 rounded-2xl p-5 flex flex-col sm:flex-row items-center justify-between gap-6">
                <div className="space-y-2 text-left">
                  <div className="text-xs font-semibold text-zinc-800">
                    Touch Keypad Ergonomics
                  </div>
                  <p className="text-[11.5px] text-zinc-500 max-w-sm leading-relaxed">
                    Clicking numeric quantity or cash fields instantly launches the large floating touch dial to eliminate keyboard reach.
                  </p>
                  <div className="pt-2 flex items-center gap-2 text-[11px] font-medium text-emerald-600">
                    <CheckCircle2 size={13} />
                    <span>Enabled in TableTapy Terminal</span>
                  </div>
                </div>

                <div className="bg-white border border-zinc-200 rounded-2xl p-3 shadow-xs shrink-0 w-48 space-y-2 select-none pointer-events-none opacity-85">
                  <div className="bg-zinc-50 border border-zinc-100 rounded-lg px-2.5 py-1.5 text-right font-mono font-bold text-xs text-zinc-800">
                    Qty: 2
                  </div>
                  <div className="grid grid-cols-3 gap-1.5 text-xs font-semibold font-mono text-zinc-700">
                    {['1','2','3','4','5','6','7','8','9','C','0','00'].map((btn) => (
                      <div
                        key={btn}
                        className="h-8 rounded-lg bg-zinc-50 border border-zinc-100 flex items-center justify-center shadow-2xs"
                      >
                        {btn}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </section>

            {/* 3. Admin Page Lock PIN (Protects Reports, Menu Designer, Invoices & Settings) */}
            <section className="bg-white rounded-2xl border border-zinc-200/80 p-6 sm:p-7 shadow-xs space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-zinc-900 tracking-tight">
                    Admin Security PIN
                  </h2>
                  <p className="text-zinc-500 text-xs mt-1">
                    Required to unlock Dashboard, Reports, Invoices, Menu Designer, Inventory &amp; Settings. Automatically re-locks when returning to POS.
                  </p>
                </div>
                {adminPinCurrent && (
                  <button
                    type="button"
                    onClick={() => {
                      if (restaurantId) lockAdminPinSession(restaurantId);
                      showDashboardAlert("Admin pages locked.", "info");
                    }}
                    className="px-3 py-1.5 rounded-xl border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 cursor-pointer self-start sm:self-auto shrink-0"
                  >
                    Lock Now
                  </button>
                )}
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-1">
                <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-zinc-50 border border-zinc-200 text-xs font-mono font-bold text-zinc-800 w-fit">
                  <span>Current:</span>
                  <span>{adminPinCurrent ? (showAdminPinDraft ? adminPinCurrent : "••••") : "Not set"}</span>
                  {adminPinCurrent && (
                    <button
                      type="button"
                      onClick={() => setShowAdminPinDraft((v) => !v)}
                      className="text-zinc-400 hover:text-zinc-700 cursor-pointer ml-1"
                    >
                      {showAdminPinDraft ? <EyeOff size={13} /> : <Eye size={13} />}
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type={showAdminPinDraft ? "text" : "password"}
                    inputMode="numeric"
                    maxLength={4}
                    value={adminPinDraft}
                    onChange={(e) => setAdminPinDraft(e.target.value.replace(/\D/g, "").slice(0, 4))}
                    placeholder="New 4-digit PIN"
                    className="w-36 px-3 py-2 rounded-xl border border-zinc-200 bg-zinc-50 focus:bg-white focus:border-[#E46254] text-xs font-bold tracking-[0.25em] text-center outline-none tabular-nums"
                  />
                  <button
                    type="button"
                    disabled={savingAdminPin || adminPinDraft.length !== 4 || !restaurantId}
                    onClick={async () => {
                      if (!restaurantId) return;
                      setSavingAdminPin(true);
                      const { error } = await saveAdminPinCloudAndLocal(supabase, restaurantId, adminPinDraft);
                      setSavingAdminPin(false);
                      if (error) {
                        showDashboardAlert(error.message || "Could not update Admin PIN", "error");
                      } else {
                        setAdminPinCurrent(adminPinDraft);
                        setAdminPinDraft("");
                        showDashboardAlert("Admin Security PIN updated cleanly.", "success");
                      }
                    }}
                    className="px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-45 text-white text-xs font-semibold cursor-pointer transition-colors"
                  >
                    {savingAdminPin ? "Saving..." : adminPinCurrent ? "Update PIN" : "Set PIN"}
                  </button>
                </div>
              </div>
            </section>

            {/* 4. Cash Drawer & Day-End Rules (Reports & Admin Back-Office) */}
            <section className="bg-white rounded-2xl border border-zinc-200/80 p-6 sm:p-7 shadow-xs space-y-5">
              <div>
                <h2 className="text-base font-bold text-zinc-900 tracking-tight">
                  Cash Drawer &amp; Day-End Rules
                </h2>
                <p className="text-zinc-500 text-xs mt-1">
                  Business days start and roll over automatically on app open. Configure cash float and reconciliation in Admin &amp; Reports.
                </p>
              </div>

              <div className="space-y-4">
                <div className="flex items-center justify-between gap-4 py-2 border-b border-zinc-100">
                  <div>
                    <p className="text-xs font-bold text-zinc-900">Blind Cash Close in Reports &amp; Admin (Recommended)</p>
                    <p className="text-[11px] text-zinc-500 mt-0.5">
                      Hide Expected Cash until the manager counts physical notes in the Z-Report drawer.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShiftBlindClose((v) => !v)}
                    className={`w-11 h-6 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 ${
                      shiftBlindClose ? 'bg-[#E46254]' : 'bg-zinc-200'
                    }`}
                  >
                    <span
                      className={`block w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                        shiftBlindClose ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                  <div>
                    <p className="text-xs font-bold text-zinc-900">Default Opening Cash Float (₹)</p>
                    <p className="text-[11px] text-zinc-500 mt-0.5">
                      Tracked silently in Reports &amp; Admin if no prior day left cash in drawer.
                    </p>
                  </div>
                  <input
                    type="number"
                    min={0}
                    value={shiftDefaultFloat}
                    onChange={(e) => setShiftDefaultFloat(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                    className="w-32 px-3 py-2 rounded-xl border border-zinc-200 bg-zinc-50 focus:bg-white focus:border-[#E46254] text-sm font-bold text-right outline-none tabular-nums"
                  />
                </div>
              </div>
            </section>

          </div>
        )}

        {/* ══════════════════════════════════════════════════════════════════════ */}
        {/* ── TAB 4: BRAND & PROFILE ── */}
        {/* ══════════════════════════════════════════════════════════════════════ */}
        {activeTab === 'BRAND' && (
          <div className="max-w-2xl bg-white rounded-2xl border border-zinc-200/80 p-6 shadow-xs sm:p-7 shadow-xs space-y-6">
            <div>
              <h2 className="text-base font-bold text-zinc-900 tracking-tight">
                Restaurant Brand Identity
              </h2>
              <p className="text-zinc-500 text-xs mt-1">
                Name, menu slug, accent color, and UPI settlement details.
              </p>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                  Restaurant Display Name
                </label>
                <input
                  type="text"
                  value={restaurantName}
                  onChange={(e) => setRestaurantName(e.target.value)}
                  placeholder="e.g. The Daily Café"
                  className="w-full px-3.5 py-2.5 bg-zinc-50 border border-zinc-200 rounded-xl text-xs sm:text-sm text-zinc-900 outline-none focus:bg-white focus:border-zinc-900 transition-all"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                  Digital Menu Slug URL
                </label>
                <div className="flex items-center">
                  <span className="px-3.5 py-2.5 bg-zinc-100 border border-r-0 border-zinc-200 rounded-l-xl text-xs text-zinc-500 select-none font-mono">
                    tabletapy.online/r/
                  </span>
                  <input
                    type="text"
                    value={restaurantSlug}
                    onChange={(e) => setRestaurantSlug(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''))}
                    placeholder="dailycafe"
                    className="flex-1 px-3.5 py-2.5 bg-zinc-50 border border-zinc-200 rounded-r-xl text-xs sm:text-sm text-zinc-900 outline-none focus:bg-white focus:border-zinc-900 transition-all font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                  Merchant UPI VPA ID (For Direct Payments)
                </label>
                <input
                  type="text"
                  value={upiId}
                  onChange={(e) => setUpiId(e.target.value)}
                  placeholder="e.g. businessname@okaxis or merchant@hdfcbank"
                  className="w-full px-3.5 py-2.5 bg-zinc-50 border border-zinc-200 rounded-xl text-xs sm:text-sm text-zinc-900 outline-none focus:bg-white focus:border-zinc-900 transition-all font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                  Theme Brand Color
                </label>
                <div className="flex items-center gap-3">
                  <div 
                    className="w-9 h-9 rounded-xl border border-zinc-300 shadow-2xs shrink-0 cursor-pointer overflow-hidden relative"
                    style={{ backgroundColor: primaryColor }}
                  >
                    <input 
                      type="color" 
                      value={primaryColor} 
                      onChange={(e) => setPrimaryColor(e.target.value)}
                      className="opacity-0 absolute inset-0 w-full h-full cursor-pointer"
                    />
                  </div>
                  <input
                    type="text"
                    value={primaryColor}
                    onChange={(e) => setPrimaryColor(e.target.value)}
                    className="w-32 px-3 py-2 bg-zinc-50 border border-zinc-200 rounded-xl text-xs font-mono text-zinc-900 outline-none focus:bg-white focus:border-zinc-900 transition-all uppercase"
                  />
                  <div className="flex items-center gap-1.5">
                    {['#E46254', '#2563EB', '#16A34A', '#D97706', '#9333EA', '#18181B'].map(c => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setPrimaryColor(c)}
                        className={`w-6 h-6 rounded-lg transition-transform cursor-pointer border ${
                          primaryColor === c ? 'scale-110 border-zinc-900 ring-2 ring-zinc-400/30' : 'border-zinc-200'
                        }`}
                        style={{ backgroundColor: c }}
                      />
                    ))}
                  </div>
                </div>
              </div>

              
            </div>
          </div>
        )}

      </main>

      {/* ── ADD / EDIT PRINTER MODAL ── */}
      {isPrinterModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl border border-zinc-200/90 shadow-2xl max-w-lg w-full p-6 space-y-5 animate-in zoom-in-95 duration-150 max-h-[90vh] overflow-y-auto">
            
            {/* Modal Header */}
            <div className="flex items-start justify-between gap-4 pb-3 border-b border-zinc-100">
              <div>
                <h3 className="text-base font-bold text-zinc-900 tracking-tight">
                  {editingDeviceId ? 'Edit Printer' : 'Add Printer'}
                </h3>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Connect a USB or LAN thermal printer and choose what it prints.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsPrinterModalOpen(false)}
                className="w-8 h-8 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-zinc-500 flex items-center justify-center transition-colors cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>

            {/* 1. Printer Name */}
            <div>
              <label className="block text-xs font-semibold text-zinc-800 mb-1.5">
                Printer Name
              </label>
              <input
                type="text"
                placeholder="e.g. Counter Billing, Hot Kitchen KOT, Bar KOT"
                value={modalForm.name}
                onChange={(e) => setModalForm(prev => ({ ...prev, name: e.target.value }))}
                className="w-full px-3.5 py-2.5 bg-zinc-50 border border-zinc-200 rounded-xl text-xs sm:text-sm font-medium text-zinc-900 outline-none focus:bg-white focus:border-zinc-900 transition-all placeholder:text-zinc-400"
              />
              {!editingDeviceId && (
                <div className="flex flex-wrap items-center gap-1.5 mt-2">
                  <span className="text-[11px] text-zinc-400 mr-0.5">Presets:</span>
                  {[
                    { key: 'BILLING' as const, label: 'Counter Billing' },
                    { key: 'KITCHEN' as const, label: 'Hot Kitchen KOT' },
                    { key: 'BAR' as const, label: 'Bar KOT' },
                    { key: 'DESSERT' as const, label: 'Dessert Station' },
                  ].map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => handleApplyPreset(item.key)}
                      className="px-2 py-0.5 rounded-md bg-zinc-100 hover:bg-zinc-200 text-zinc-700 text-[11px] font-medium transition-colors cursor-pointer"
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* 2. Connection Type */}
            <div>
              <label className="block text-xs font-semibold text-zinc-800 mb-1.5">
                Connection Type
              </label>
              <div className="grid grid-cols-3 gap-2.5">
                <button
                  type="button"
                  onClick={() => setModalForm(prev => ({ ...prev, type: 'USB' }))}
                  className={`p-3 rounded-xl border-2 transition-all flex items-center justify-between text-left cursor-pointer ${
                    modalForm.type === 'USB'
                      ? 'border-[#E46254] bg-[#E46254]/5 text-zinc-900'
                      : 'border-zinc-200 bg-white text-zinc-600 hover:border-zinc-300'
                  }`}
                >
                  <div>
                    <span className="text-xs font-bold block text-zinc-900">USB Cable</span>
                    <span className="text-[11px] text-zinc-500">Win / Mac / Linux</span>
                  </div>
                  {modalForm.type === 'USB' && (
                    <div className="w-4 h-4 rounded-full bg-[#E46254] flex items-center justify-center shrink-0">
                      <Check size={10} className="text-white" strokeWidth={3} />
                    </div>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setModalForm(prev => ({ ...prev, type: 'NETWORK' }))}
                  className={`p-3 rounded-xl border-2 transition-all flex items-center justify-between text-left cursor-pointer ${
                    modalForm.type === 'NETWORK'
                      ? 'border-[#E46254] bg-[#E46254]/5 text-zinc-900'
                      : 'border-zinc-200 bg-white text-zinc-600 hover:border-zinc-300'
                  }`}
                >
                  <div>
                    <span className="text-xs font-bold block text-zinc-900">Network LAN</span>
                    <span className="text-[11px] text-zinc-500">Ethernet / Wi-Fi</span>
                  </div>
                  {modalForm.type === 'NETWORK' && (
                    <div className="w-4 h-4 rounded-full bg-[#E46254] flex items-center justify-center shrink-0">
                      <Check size={10} className="text-white" strokeWidth={3} />
                    </div>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setModalForm(prev => ({ ...prev, type: 'BLUETOOTH' }))}
                  className={`p-3 rounded-xl border-2 transition-all flex items-center justify-between text-left cursor-pointer ${
                    modalForm.type === 'BLUETOOTH'
                      ? 'border-[#E46254] bg-[#E46254]/5 text-zinc-900'
                      : 'border-zinc-200 bg-white text-zinc-600 hover:border-zinc-300'
                  }`}
                >
                  <div>
                    <span className="text-xs font-bold block text-zinc-900">Bluetooth BLE</span>
                    <span className="text-[11px] text-zinc-500">Tablet / Pocket</span>
                  </div>
                  {modalForm.type === 'BLUETOOTH' && (
                    <div className="w-4 h-4 rounded-full bg-[#E46254] flex items-center justify-center shrink-0">
                      <Check size={10} className="text-white" strokeWidth={3} />
                    </div>
                  )}
                </button>
              </div>
            </div>

            {/* 3. Driver or IP & Port */}
            {modalForm.type === 'BLUETOOTH' ? (
              <div className="p-4 bg-zinc-50 rounded-xl border border-zinc-200/80 space-y-3">
                {isDesktopApp ? (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <span className="text-xs font-semibold text-zinc-800 block">
                          Windows Bluetooth Printer (COM Port or Driver)
                        </span>
                        <span className="text-[11px] text-zinc-500">
                          Pair the printer in Windows Settings → Bluetooth first, then select its COM port or Windows driver below.
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={refreshPrinters}
                        disabled={loadingPrinters}
                        className="px-2.5 py-1.5 bg-white hover:bg-zinc-100 border border-zinc-200 rounded-lg text-[11px] font-medium text-zinc-700 flex items-center gap-1 cursor-pointer shrink-0"
                      >
                        <RefreshCw size={11} className={loadingPrinters ? 'animate-spin' : ''} />
                        <span>Scan Ports</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-3 gap-2.5">
                      <div className="col-span-2">
                        <label className="block text-[11px] font-medium text-zinc-600 mb-1">
                          Bluetooth / Serial COM Port
                        </label>
                        <select
                          value={modalForm.serialPort || ''}
                          onChange={(e) => setModalForm((prev) => ({ ...prev, serialPort: e.target.value }))}
                          className="w-full px-3 py-2 bg-white border border-zinc-200 rounded-xl text-xs font-mono text-zinc-900 outline-none focus:border-zinc-900"
                        >
                          <option value="">-- Or use Windows Driver below --</option>
                          {serialPorts.map((sp) => (
                            <option key={sp.port} value={sp.port}>
                              {sp.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-zinc-600 mb-1">
                          Baud Rate
                        </label>
                        <select
                          value={modalForm.baudRate || 9600}
                          onChange={(e) => setModalForm((prev) => ({ ...prev, baudRate: parseInt(e.target.value, 10) || 9600 }))}
                          disabled={!modalForm.serialPort}
                          className="w-full px-3 py-2 bg-white border border-zinc-200 rounded-xl text-xs font-mono text-zinc-900 outline-none disabled:opacity-50"
                        >
                          <option value={9600}>9600</option>
                          <option value={19200}>19200</option>
                          <option value={38400}>38400</option>
                          <option value={115200}>115200</option>
                        </select>
                      </div>
                    </div>

                    {!modalForm.serialPort && (
                      <div>
                        <label className="block text-[11px] font-medium text-zinc-600 mb-1">
                          Bluetooth Windows Printer Driver (if not COM port)
                        </label>
                        <select
                          value={modalForm.windowsPrinterName}
                          onChange={(e) => setModalForm((prev) => ({ ...prev, windowsPrinterName: e.target.value }))}
                          className="w-full px-3 py-2 bg-white border border-zinc-200 rounded-xl text-xs font-medium text-zinc-900 outline-none focus:border-zinc-900"
                        >
                          <option value="">(Select Bluetooth Windows Driver)</option>
                          {installedPrinters.map((p) => (
                            <option key={p} value={p}>
                              {p}{isVirtualWindowsPrinter(p) ? ' (Virtual / Non-Thermal)' : ''}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <span className="text-xs font-semibold text-zinc-800 block">Bluetooth Thermal Pairing</span>
                        <span className="text-[11px] text-zinc-500">Works on Chrome / Edge / Android tablets directly over BLE.</span>
                      </div>
                      <button
                        type="button"
                        disabled={pairingBt}
                        onClick={async () => {
                          setPairingBt(true);
                          const res = await pairBluetoothThermalPrinter();
                          setPairingBt(false);
                          if (res.success && res.deviceName) {
                            setModalForm((prev) => ({ ...prev, bluetoothName: res.deviceName }));
                            setModalPingResult({ type: 'success', message: `Paired with ${res.deviceName}` });
                          } else {
                            setModalPingResult({ type: 'error', message: res.error || 'Bluetooth pairing failed' });
                          }
                        }}
                        className="px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-black text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                      >
                        {pairingBt ? 'Pairing...' : 'Pair BLE Printer'}
                      </button>
                    </div>
                    {modalForm.bluetoothName && (
                      <p className="text-xs font-mono text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-2 rounded-lg">
                        Paired Device: {modalForm.bluetoothName}
                      </p>
                    )}
                  </>
                )}
              </div>
            ) : modalForm.type === 'NETWORK' ? (
              <div className="p-4 bg-zinc-50 rounded-xl border border-zinc-200/80 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-zinc-800">Network Address</span>
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => handleScanLan(true)}
                      disabled={scanningLan}
                      className="px-2.5 py-1 bg-white hover:bg-zinc-100 border border-zinc-200 text-zinc-700 text-[11px] font-medium rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {scanningLan ? <Loader2 size={11} className="animate-spin" /> : <Wifi size={11} />}
                      <span>{scanningLan ? 'Scanning...' : 'Scan LAN'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleModalPing}
                      disabled={testingPing || !modalForm.ip}
                      className="text-[11px] font-semibold text-[#E46254] hover:underline flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      {testingPing ? <Loader2 size={11} className="animate-spin" /> : <Radio size={11} />}
                      <span>Test Ping</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div className="col-span-2">
                    <label className="block text-[11px] font-medium text-zinc-600 mb-1">
                      IP Address
                    </label>
                    <input
                      type="text"
                      placeholder="192.168.1.201"
                      value={modalForm.ip}
                      onChange={(e) => setModalForm(prev => ({ ...prev, ip: e.target.value.trim() }))}
                      className="w-full px-3 py-2 bg-white border border-zinc-200 rounded-xl text-xs font-mono text-zinc-900 outline-none focus:border-zinc-900 transition-all placeholder:text-zinc-400"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-zinc-600 mb-1">
                      Port
                    </label>
                    <input
                      type="number"
                      placeholder="9100"
                      value={modalForm.port}
                      onChange={(e) => setModalForm(prev => ({ ...prev, port: parseInt(e.target.value, 10) || 9100 }))}
                      className="w-full px-3 py-2 bg-white border border-zinc-200 rounded-xl text-xs font-mono text-zinc-900 outline-none focus:border-zinc-900 transition-all"
                    />
                  </div>
                </div>

                {lanPrintersFound !== null && (
                  <div className="pt-1 space-y-1.5">
                    {lanPrintersFound.length === 0 ? (
                      <p className="text-[11px] text-zinc-500">
                        No port-9100 thermal printers detected{lanScanSubnets.length ? ` on ${lanScanSubnets.join(', ')}` : ''}. Check LAN cable, power, or enter IP from the printer self-test sheet.
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        <span className="block text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                          Detected on Network
                        </span>
                        <div className="grid grid-cols-1 gap-1.5 max-h-28 overflow-y-auto">
                          {lanPrintersFound.map((candidate) => {
                            const isSelected = modalForm.ip === candidate.ip && modalForm.port === candidate.port;
                            return (
                              <button
                                key={`${candidate.ip}:${candidate.port}`}
                                type="button"
                                onClick={() => {
                                  setModalForm((prev) => ({ ...prev, ip: candidate.ip, port: candidate.port }));
                                  setModalPingResult({
                                    type: 'success',
                                    message: `Selected ${candidate.ip}:${candidate.port} (${candidate.latencyMs}ms)`,
                                  });
                                }}
                                className={`w-full px-3 py-2 rounded-xl border text-left flex items-center justify-between transition-colors cursor-pointer ${
                                  isSelected
                                    ? 'bg-white border-zinc-900 text-zinc-900'
                                    : 'bg-white border-zinc-200 hover:border-zinc-300 text-zinc-700'
                                }`}
                              >
                                <span className="inline-flex items-center gap-2 font-mono text-xs font-medium">
                                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                                  {candidate.ip}:{candidate.port}
                                </span>
                                <span className="text-[11px] text-zinc-400">
                                  {isSelected ? 'Selected' : `${candidate.latencyMs}ms · Select`}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {modalPingResult && (
                  <p className={`text-[11px] font-medium flex items-center gap-1.5 pt-1 ${
                    modalPingResult.type === 'success' ? 'text-emerald-700' : 'text-rose-600'
                  }`}>
                    {modalPingResult.type === 'success' ? <CheckCircle size={12} /> : <AlertCircle size={12} />}
                    <span>{modalPingResult.message}</span>
                  </p>
                )}
              </div>
            ) : (
              <div className="p-4 bg-zinc-50 rounded-xl border border-zinc-200/80 space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-zinc-800">
                    Windows Printer Driver
                  </label>
                  <button
                    type="button"
                    onClick={refreshPrinters}
                    disabled={loadingPrinters}
                    className="text-[11px] font-medium text-zinc-600 hover:text-zinc-900 flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw size={11} className={loadingPrinters ? 'animate-spin' : ''} />
                    <span>Refresh</span>
                  </button>
                </div>
                <select
                  value={modalForm.windowsPrinterName}
                  disabled={Boolean(modalForm.serialPort)}
                  onChange={(e) => setModalForm(prev => ({ ...prev, windowsPrinterName: e.target.value }))}
                  className="w-full px-3.5 py-2.5 bg-white border border-zinc-200 rounded-xl text-xs font-medium text-zinc-900 outline-none focus:border-zinc-900 transition-all cursor-pointer disabled:opacity-50"
                >
                  <option value="">(Auto-Pick Physical Thermal Printer)</option>
                  {installedPrinters.map((p) => (
                    <option key={p} value={p}>
                      {p}{isVirtualWindowsPrinter(p) ? ' (Virtual / Non-Thermal)' : ''}
                    </option>
                  ))}
                </select>
                {installedPrinters.every((p) => isVirtualWindowsPrinter(p)) && serialPorts.length === 0 && (
                  <p className="text-[11px] text-amber-700 flex items-center gap-1.5 pt-0.5">
                    <AlertCircle size={12} className="shrink-0" />
                    <span>No physical USB printer driver detected in Windows yet. Install your printer&apos;s Windows driver (or Generic / Text Only on USB001) and click Refresh.</span>
                  </p>
                )}
                {isVirtualWindowsPrinter(modalForm.windowsPrinterName) && (
                  <p className="text-[11px] text-amber-700 flex items-center gap-1.5 pt-0.5">
                    <AlertCircle size={12} className="shrink-0" />
                    <span>Virtual PDF/XPS printers cannot print thermal ESC/POS receipts. Pick your USB POS printer driver instead.</span>
                  </p>
                )}
                {(serialPorts.length > 0 || modalForm.serialPort) && (
                  <div className="grid grid-cols-3 gap-2.5 pt-2 border-t border-zinc-200/70">
                    <div className="col-span-2">
                      <label className="block text-[11px] font-medium text-zinc-600 mb-1">
                        Or Direct USB Serial COM Port (if no Windows Driver)
                      </label>
                      <select
                        value={modalForm.serialPort || ''}
                        onChange={(e) => setModalForm((prev) => ({ ...prev, serialPort: e.target.value }))}
                        className="w-full px-3 py-2 bg-white border border-zinc-200 rounded-xl text-xs font-mono text-zinc-900 outline-none focus:border-zinc-900"
                      >
                        <option value="">-- Use Windows Driver above --</option>
                        {serialPorts.map((sp) => (
                          <option key={sp.port} value={sp.port}>
                            {sp.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-zinc-600 mb-1">
                        Baud Rate
                      </label>
                      <select
                        value={modalForm.baudRate || 9600}
                        onChange={(e) => setModalForm((prev) => ({ ...prev, baudRate: parseInt(e.target.value, 10) || 9600 }))}
                        disabled={!modalForm.serialPort}
                        className="w-full px-3 py-2 bg-white border border-zinc-200 rounded-xl text-xs font-mono text-zinc-900 outline-none disabled:opacity-50"
                      >
                        <option value={9600}>9600</option>
                        <option value={19200}>19200</option>
                        <option value={38400}>38400</option>
                        <option value={115200}>115200</option>
                      </select>
                    </div>
                  </div>
                )}
                <label className="flex items-start gap-2.5 pt-2 border-t border-zinc-200/70 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(modalForm.gdiMode)}
                    onChange={(e) => setModalForm(prev => ({ ...prev, gdiMode: e.target.checked }))}
                    className="mt-0.5 w-3.5 h-3.5 rounded border-zinc-300 accent-[#E46254] cursor-pointer"
                  />
                  <span>
                    <span className="text-[11.5px] font-semibold text-zinc-800 block">
                      Budget GDI USB Mode (Non-RAW Fallback)
                    </span>
                    <span className="text-[10.5px] text-zinc-500 block leading-snug">
                      Enable for low-cost USB printers that reject RAW ESC/POS jobs. (TableTapy also auto-falls back if RAW fails.)
                    </span>
                  </span>
                </label>
              </div>
            )}

            {/* 4. Assigned Job */}
            <div>
              <label className="block text-xs font-semibold text-zinc-800 mb-1.5">
                What should this printer print?
              </label>
              <div className="grid grid-cols-3 gap-2.5">
                {[
                  { key: 'BILL' as const, label: 'Guest Bills' },
                  { key: 'TOKEN' as const, label: 'Tokens' },
                  { key: 'KOT' as const, label: 'Kitchen KOT' },
                ].map((role) => {
                  const isChecked = modalForm.roles.includes(role.key);
                  return (
                    <button
                      key={role.key}
                      type="button"
                      onClick={() => {
                        setModalForm(prev => {
                          const exists = prev.roles.includes(role.key);
                          const nextRoles = exists
                            ? prev.roles.filter(r => r !== role.key)
                            : [...prev.roles, role.key];
                          return { ...prev, roles: nextRoles };
                        });
                      }}
                      className={`px-3 py-2.5 rounded-xl border-2 text-xs font-semibold transition-all cursor-pointer flex items-center justify-between ${
                        isChecked
                          ? 'border-[#E46254] bg-[#E46254]/5 text-zinc-900'
                          : 'border-zinc-200 bg-white text-zinc-600 hover:border-zinc-300'
                      }`}
                    >
                      <span>{role.label}</span>
                      {isChecked && <Check size={13} className="text-[#E46254]" strokeWidth={2.5} />}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 5. Categories (only for KOT) */}
            {modalForm.roles.includes('KOT') && (
              <div className="p-4 bg-zinc-50 rounded-xl border border-zinc-200/80 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-zinc-800">Kitchen Categories</span>
                  <div className="inline-flex bg-zinc-200/70 p-0.5 rounded-lg text-[11px] font-semibold">
                    <button
                      type="button"
                      onClick={() => setModalForm(prev => ({ ...prev, routeAllCategories: true }))}
                      className={`px-2.5 py-1 rounded-md transition-all cursor-pointer ${
                        modalForm.routeAllCategories ? 'bg-white text-zinc-900 shadow-2xs' : 'text-zinc-600'
                      }`}
                    >
                      All Items
                    </button>
                    <button
                      type="button"
                      onClick={() => setModalForm(prev => ({ ...prev, routeAllCategories: false }))}
                      className={`px-2.5 py-1 rounded-md transition-all cursor-pointer ${
                        !modalForm.routeAllCategories ? 'bg-white text-zinc-900 shadow-2xs' : 'text-zinc-600'
                      }`}
                    >
                      Specific
                    </button>
                  </div>
                </div>

                {!modalForm.routeAllCategories && (
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap gap-1.5">
                      {availableCategories.map((cat) => {
                        const isCatSelected = modalForm.categories.some(c => c.toLowerCase() === cat.toLowerCase());
                        return (
                          <button
                            key={cat}
                            type="button"
                            onClick={() => {
                              setModalForm(prev => {
                                const exists = prev.categories.some(c => c.toLowerCase() === cat.toLowerCase());
                                const next = exists
                                  ? prev.categories.filter(c => c.toLowerCase() !== cat.toLowerCase())
                                  : [...prev.categories, cat];
                                return { ...prev, categories: next };
                              });
                            }}
                            className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-all cursor-pointer flex items-center gap-1 ${
                              isCatSelected
                                ? 'bg-[#E46254] text-white'
                                : 'bg-white border border-zinc-200 text-zinc-700 hover:border-zinc-300'
                            }`}
                          >
                            {isCatSelected && <Check size={11} strokeWidth={2.5} />}
                            <span>{cat}</span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        placeholder="Add custom category (e.g. Drinks, Bakery)"
                        value={customCategoryInput}
                        onChange={(e) => setCustomCategoryInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            const val = customCategoryInput.trim();
                            if (val && !modalForm.categories.some(c => c.toLowerCase() === val.toLowerCase())) {
                              setModalForm(prev => ({ ...prev, categories: [...prev.categories, val] }));
                              setAvailableCategories(prev => Array.from(new Set([...prev, val])));
                              setCustomCategoryInput('');
                            }
                          }
                        }}
                        className="flex-1 px-3 py-1.5 bg-white border border-zinc-200 rounded-lg text-xs text-zinc-900 outline-none focus:border-zinc-900 placeholder:text-zinc-400"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const val = customCategoryInput.trim();
                          if (val && !modalForm.categories.some(c => c.toLowerCase() === val.toLowerCase())) {
                            setModalForm(prev => ({ ...prev, categories: [...prev.categories, val] }));
                            setAvailableCategories(prev => Array.from(new Set([...prev, val])));
                            setCustomCategoryInput('');
                          }
                        }}
                        className="px-3 py-1.5 bg-white border border-zinc-200 hover:bg-zinc-100 text-zinc-700 text-xs font-semibold rounded-lg cursor-pointer"
                      >
                        Add
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 6. Paper Width */}
            <div className="flex items-center justify-between pt-1">
              <span className="text-xs font-semibold text-zinc-800">Paper Roll Size</span>
              <div className="inline-flex bg-zinc-100 p-1 rounded-xl">
                <button
                  type="button"
                  onClick={() => setModalForm(prev => ({ ...prev, paperWidth: '80MM' }))}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                    modalForm.paperWidth === '80MM' ? 'bg-white text-[#E46254] shadow-xs' : 'text-zinc-600'
                  }`}
                >
                  80mm (3-Inch)
                </button>
                <button
                  type="button"
                  onClick={() => setModalForm(prev => ({ ...prev, paperWidth: '58MM' }))}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                    modalForm.paperWidth === '58MM' ? 'bg-white text-[#E46254] shadow-xs' : 'text-zinc-600'
                  }`}
                >
                  58mm (2-Inch)
                </button>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="pt-4 border-t border-zinc-100 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setIsPrinterModalOpen(false)}
                className="px-4 py-2 bg-zinc-100 hover:bg-zinc-200 text-zinc-700 text-xs font-semibold rounded-xl transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveModalPrinter}
                className="px-5 py-2 bg-[#E46254] hover:bg-[#d04e41] text-white text-xs font-semibold rounded-xl transition-all shadow-xs cursor-pointer active:scale-95"
              >
                {editingDeviceId ? 'Save Changes' : 'Save Printer'}
              </button>
            </div>

          </div>
        </div>
      )}

    </div>
  );
}
