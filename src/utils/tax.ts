import {
  GeoFenceActionMode,
  GeoFenceRadiusMeters,
  normalizeGeoActionMode,
  normalizeGeoRadiusMeters,
  sanitizeCoordinate,
} from './venueGeolocation';

export interface TaxSettings {
  gstType: "REGULAR" | "COMPOSITION" | "CUSTOM";
  pricingType: "EXCLUSIVE" | "INCLUSIVE";
  cgstRate: number; // default 2.5
  sgstRate: number; // default 2.5
  customGstRate: number; // default 18 (9% CGST + 9% SGST)
  serviceChargeEnabled: boolean;
  serviceChargeRate: number; // default 5.0
  alcoholVatEnabled: boolean;
  alcoholVatRate: number; // default 10.0
  gstin: string;
  fssai: string;
  receiptAddress: string;
  receiptFooter: string;
  upiId?: string;
}

export const DEFAULT_TAX_SETTINGS: TaxSettings = {
  gstType: "REGULAR",
  pricingType: "EXCLUSIVE",
  cgstRate: 2.5,
  sgstRate: 2.5,
  customGstRate: 18.0,
  serviceChargeEnabled: false,
  serviceChargeRate: 5.0,
  alcoholVatEnabled: false,
  alcoholVatRate: 10.0,
  gstin: "",
  fssai: "",
  receiptAddress: "",
  receiptFooter: "Thank you for dining with us! Visit again.",
  upiId: "",
};

export interface RestaurantConfig {
  taxSettings: TaxSettings;
  qrOrderMode: 'PIN_DIRECT_FIRE' | 'OPEN_STAFF_APPROVAL';
  qrApprovalScope?: 'FIRST_ORDER_ONLY' | 'EVERY_ORDER';
  billingMode: 'STAFF_ASSISTED' | 'SELF_PAY';
  paperWidth: '80MM' | '58MM';
  printCopies: 1 | 2;
  autoPrintOnSettle: boolean;
  kitchenRoutingMode?: 'KOT_ONLY' | 'KDS_ONLY' | 'BOTH';
  dineInSettleMode?: 'ONE_CLICK_FREE' | 'TWO_STEP_HOLD';
  takeawayFlowMode?: 'EXPRESS' | 'PICKUP_QUEUE';
  takeawayTokenStart?: 1 | 101;
  autoPrintTakeawayKot?: boolean;
  takeawayPackagingMode?: 'FLAT' | 'PER_ITEM';
  takeawayBagPrice?: number;
  takeawayBoxPrice?: number;
  defaultPosMode?: 'DINE_IN' | 'TAKEAWAY';
  shiftRequireOpen?: boolean;
  shiftBlindClose?: boolean;
  shiftDefaultFloat?: number;
  upiId?: string;
  geoFenceEnabled?: boolean;
  geoFenceLat?: number | null;
  geoFenceLng?: number | null;
  geoFenceRadiusMeters?: GeoFenceRadiusMeters;
  geoFenceAction?: GeoFenceActionMode;
  geoFenceAddress?: string;
}

export const DEFAULT_RESTAURANT_CONFIG: RestaurantConfig = {
  taxSettings: DEFAULT_TAX_SETTINGS,
  qrOrderMode: 'PIN_DIRECT_FIRE',
  qrApprovalScope: 'FIRST_ORDER_ONLY',
  billingMode: 'STAFF_ASSISTED',
  paperWidth: '80MM',
  printCopies: 1,
  autoPrintOnSettle: false,
  kitchenRoutingMode: 'BOTH',
  dineInSettleMode: 'ONE_CLICK_FREE',
  takeawayFlowMode: 'EXPRESS',
  takeawayTokenStart: 1,
  autoPrintTakeawayKot: true,
  takeawayPackagingMode: 'FLAT',
  takeawayBagPrice: 5,
  takeawayBoxPrice: 15,
  defaultPosMode: 'DINE_IN',
  shiftRequireOpen: false,
  shiftBlindClose: true,
  shiftDefaultFloat: 1500,
  upiId: "",
  geoFenceEnabled: false,
  geoFenceLat: null,
  geoFenceLng: null,
  geoFenceRadiusMeters: 80,
  geoFenceAction: 'SMART_CONFIRM',
  geoFenceAddress: "",
};

function extractGeoConfigFields(raw?: any) {
  const lat = sanitizeCoordinate(raw?.geoFenceLat, 'lat');
  const lng = sanitizeCoordinate(raw?.geoFenceLng, 'lng');
  return {
    geoFenceEnabled: Boolean(raw?.geoFenceEnabled),
    geoFenceLat: lat,
    geoFenceLng: lng,
    geoFenceRadiusMeters: normalizeGeoRadiusMeters(raw?.geoFenceRadiusMeters),
    geoFenceAction: normalizeGeoActionMode(raw?.geoFenceAction),
    geoFenceAddress: typeof raw?.geoFenceAddress === 'string' ? raw.geoFenceAddress.trim() : '',
  };
}

export function parseConfigFromRestaurant(restaurantRecord?: any): RestaurantConfig {
  if (restaurantRecord && restaurantRecord.bg_image) {
    try {
      const parsed = typeof restaurantRecord.bg_image === 'string'
        ? JSON.parse(restaurantRecord.bg_image)
        : restaurantRecord.bg_image;
      if (parsed && typeof parsed === 'object') {
        const rawTax = parsed.taxSettings || (parsed.gstType ? parsed : null);
        const resolvedUpi = parsed.upiId || parsed.taxSettings?.upiId || restaurantRecord.upi_id || restaurantRecord.upi_vpa || '';
        const kMode = parsed.kitchenRoutingMode === 'KOT_ONLY' || parsed.kitchenRoutingMode === 'KDS_ONLY' ? parsed.kitchenRoutingMode : 'BOTH';
        return {
          taxSettings: {
            ...DEFAULT_TAX_SETTINGS,
            ...(rawTax || {}),
            upiId: resolvedUpi
          },
          qrOrderMode: parsed.qrOrderMode === 'OPEN_STAFF_APPROVAL' ? 'OPEN_STAFF_APPROVAL' : 'PIN_DIRECT_FIRE',
          qrApprovalScope: parsed.qrApprovalScope === 'EVERY_ORDER' ? 'EVERY_ORDER' : 'FIRST_ORDER_ONLY',
          billingMode: parsed.billingMode === 'SELF_PAY' ? 'SELF_PAY' : 'STAFF_ASSISTED',
          paperWidth: parsed.paperWidth === '58MM' ? '58MM' : '80MM',
          printCopies: parsed.printCopies === 2 ? 2 : 1,
          autoPrintOnSettle: !!parsed.autoPrintOnSettle,
          kitchenRoutingMode: kMode,
          dineInSettleMode: parsed.dineInSettleMode === 'TWO_STEP_HOLD' ? 'TWO_STEP_HOLD' : 'ONE_CLICK_FREE',
          takeawayFlowMode: parsed.takeawayFlowMode === 'PICKUP_QUEUE' ? 'PICKUP_QUEUE' : 'EXPRESS',
          takeawayTokenStart: parsed.takeawayTokenStart === 101 ? 101 : 1,
          autoPrintTakeawayKot: parsed.autoPrintTakeawayKot !== false,
          takeawayPackagingMode: parsed.takeawayPackagingMode === 'PER_ITEM' ? 'PER_ITEM' : 'FLAT',
          takeawayBagPrice: typeof parsed.takeawayBagPrice === 'number' && parsed.takeawayBagPrice >= 0 ? parsed.takeawayBagPrice : 5,
          takeawayBoxPrice: typeof parsed.takeawayBoxPrice === 'number' && parsed.takeawayBoxPrice >= 0 ? parsed.takeawayBoxPrice : 15,
          defaultPosMode: parsed.defaultPosMode === 'TAKEAWAY' ? 'TAKEAWAY' : 'DINE_IN',
          shiftRequireOpen: Boolean(parsed.shiftRequireOpen),
          shiftBlindClose: parsed.shiftBlindClose !== false,
          shiftDefaultFloat: typeof parsed.shiftDefaultFloat === 'number' && parsed.shiftDefaultFloat >= 0 ? parsed.shiftDefaultFloat : 1500,
          upiId: resolvedUpi,
          ...extractGeoConfigFields(parsed),
        };
      }
    } catch {}
  }
  return DEFAULT_RESTAURANT_CONFIG;
}

export function getStoredRestaurantConfig(restaurantId?: string): RestaurantConfig {
  if (typeof window === "undefined") return DEFAULT_RESTAURANT_CONFIG;
  try {
    const key = restaurantId
      ? `tabletapy_full_config_${restaurantId}`
      : "tabletapy_full_config_default";
    const raw = localStorage.getItem(key) || localStorage.getItem("tabletapy_full_config_default");
    if (raw) {
      const parsed = JSON.parse(raw);
      const kMode = parsed.kitchenRoutingMode === 'KOT_ONLY' || parsed.kitchenRoutingMode === 'KDS_ONLY' ? parsed.kitchenRoutingMode : 'BOTH';
      return {
        ...DEFAULT_RESTAURANT_CONFIG,
        ...parsed,
        qrApprovalScope: parsed.qrApprovalScope === 'EVERY_ORDER' ? 'EVERY_ORDER' : 'FIRST_ORDER_ONLY',
        kitchenRoutingMode: kMode,
        dineInSettleMode: parsed.dineInSettleMode === 'TWO_STEP_HOLD' ? 'TWO_STEP_HOLD' : 'ONE_CLICK_FREE',
        takeawayFlowMode: parsed.takeawayFlowMode === 'PICKUP_QUEUE' ? 'PICKUP_QUEUE' : 'EXPRESS',
        takeawayTokenStart: parsed.takeawayTokenStart === 101 ? 101 : 1,
        autoPrintTakeawayKot: parsed.autoPrintTakeawayKot !== false,
        takeawayPackagingMode: parsed.takeawayPackagingMode === 'PER_ITEM' ? 'PER_ITEM' : 'FLAT',
        takeawayBagPrice: typeof parsed.takeawayBagPrice === 'number' && parsed.takeawayBagPrice >= 0 ? parsed.takeawayBagPrice : 5,
        takeawayBoxPrice: typeof parsed.takeawayBoxPrice === 'number' && parsed.takeawayBoxPrice >= 0 ? parsed.takeawayBoxPrice : 15,
        shiftRequireOpen: Boolean(parsed.shiftRequireOpen),
        shiftBlindClose: parsed.shiftBlindClose !== false,
        shiftDefaultFloat: typeof parsed.shiftDefaultFloat === 'number' && parsed.shiftDefaultFloat >= 0 ? parsed.shiftDefaultFloat : 1500,
        taxSettings: { ...DEFAULT_TAX_SETTINGS, ...(parsed.taxSettings || {}) },
        ...extractGeoConfigFields(parsed),
      };
    }
  } catch {}
  
  // Fallback to legacy individual keys
  const taxes = getStoredTaxSettings(restaurantId);
  const qrMode = (localStorage.getItem(`tabletapy_qr_order_mode_${restaurantId}`) || localStorage.getItem('tabletapy_qr_order_mode_default') || 'PIN_DIRECT_FIRE') as any;
  const qrApprovalScopeRaw = localStorage.getItem(`tabletapy_qr_approval_scope_${restaurantId}`) || localStorage.getItem('tabletapy_qr_approval_scope_default') || 'FIRST_ORDER_ONLY';
  const billing = (localStorage.getItem(`tabletapy_billing_mode_${restaurantId}`) || localStorage.getItem('tabletapy_billing_mode_default') || 'STAFF_ASSISTED') as any;
  const paper = (localStorage.getItem(`tabletapy_paper_width_${restaurantId}`) || localStorage.getItem('tabletapy_paper_width_default') || '80MM') as any;
  const copies = parseInt(localStorage.getItem(`tabletapy_print_copies_${restaurantId}`) || localStorage.getItem('tabletapy_print_copies_default') || '1', 10) as any;
  const autoPrint = (localStorage.getItem(`tabletapy_autoprint_${restaurantId}`) || localStorage.getItem('tabletapy_autoprint_default')) === 'true';
  const kModeRaw = localStorage.getItem(`tabletapy_kitchen_routing_${restaurantId}`) || localStorage.getItem('tabletapy_kitchen_routing_default') || 'BOTH';
  const kMode = kModeRaw === 'KOT_ONLY' || kModeRaw === 'KDS_ONLY' ? kModeRaw : 'BOTH';
  const dineInSettleRaw = localStorage.getItem(`tabletapy_dine_in_settle_mode_${restaurantId}`) || localStorage.getItem('tabletapy_dine_in_settle_mode_default') || 'ONE_CLICK_FREE';
  const takeawayMode = localStorage.getItem(`tabletapy_takeaway_mode_${restaurantId}`) || localStorage.getItem('tabletapy_takeaway_mode_default') || 'EXPRESS';
  const takeawayStart = parseInt(localStorage.getItem(`tabletapy_takeaway_token_start_${restaurantId}`) || localStorage.getItem('tabletapy_takeaway_token_start_default') || '1', 10);
  const takeawayAutoKotRaw = localStorage.getItem(`tabletapy_takeaway_auto_kot_${restaurantId}`) ?? localStorage.getItem('tabletapy_takeaway_auto_kot_default');
  const takeawayAutoKot = takeawayAutoKotRaw !== 'false';
  const pkgModeRaw = localStorage.getItem(`tabletapy_takeaway_pkg_mode_${restaurantId}`) || localStorage.getItem('tabletapy_takeaway_pkg_mode_default') || 'FLAT';
  const bagPriceRaw = parseFloat(localStorage.getItem(`tabletapy_takeaway_bag_price_${restaurantId}`) || localStorage.getItem('tabletapy_takeaway_bag_price_default') || '5');
  const boxPriceRaw = parseFloat(localStorage.getItem(`tabletapy_takeaway_box_price_${restaurantId}`) || localStorage.getItem('tabletapy_takeaway_box_price_default') || '15');
  const defaultPosRaw = localStorage.getItem(`tabletapy_default_pos_mode_${restaurantId}`) || localStorage.getItem('tabletapy_default_pos_mode_default') || 'DINE_IN';

  return {
    ...DEFAULT_RESTAURANT_CONFIG,
    taxSettings: taxes,
    qrOrderMode: qrMode === 'OPEN_STAFF_APPROVAL' ? 'OPEN_STAFF_APPROVAL' : 'PIN_DIRECT_FIRE',
    qrApprovalScope: qrApprovalScopeRaw === 'EVERY_ORDER' ? 'EVERY_ORDER' : 'FIRST_ORDER_ONLY',
    billingMode: billing === 'SELF_PAY' ? 'SELF_PAY' : 'STAFF_ASSISTED',
    paperWidth: paper === '58MM' ? '58MM' : '80MM',
    printCopies: copies === 2 ? 2 : 1,
    autoPrintOnSettle: autoPrint,
    kitchenRoutingMode: kMode,
    dineInSettleMode: dineInSettleRaw === 'TWO_STEP_HOLD' ? 'TWO_STEP_HOLD' : 'ONE_CLICK_FREE',
    takeawayFlowMode: takeawayMode === 'PICKUP_QUEUE' ? 'PICKUP_QUEUE' : 'EXPRESS',
    takeawayTokenStart: takeawayStart === 101 ? 101 : 1,
    autoPrintTakeawayKot: takeawayAutoKot,
    takeawayPackagingMode: pkgModeRaw === 'PER_ITEM' ? 'PER_ITEM' : 'FLAT',
    takeawayBagPrice: !isNaN(bagPriceRaw) && bagPriceRaw >= 0 ? bagPriceRaw : 5,
    takeawayBoxPrice: !isNaN(boxPriceRaw) && boxPriceRaw >= 0 ? boxPriceRaw : 15,
    defaultPosMode: defaultPosRaw === 'TAKEAWAY' ? 'TAKEAWAY' : 'DINE_IN',
  };
}

export function saveRestaurantConfig(config: RestaurantConfig, restaurantId?: string): void {
  if (typeof window === "undefined") return;
  try {
    const kMode = config.kitchenRoutingMode === 'KOT_ONLY' || config.kitchenRoutingMode === 'KDS_ONLY' ? config.kitchenRoutingMode : 'BOTH';
    const dSettleMode = config.dineInSettleMode === 'TWO_STEP_HOLD' ? 'TWO_STEP_HOLD' : 'ONE_CLICK_FREE';
    const pkgMode = config.takeawayPackagingMode === 'PER_ITEM' ? 'PER_ITEM' : 'FLAT';
    const bagPrice = typeof config.takeawayBagPrice === 'number' && !isNaN(config.takeawayBagPrice) && config.takeawayBagPrice >= 0 ? config.takeawayBagPrice : 5;
    const boxPrice = typeof config.takeawayBoxPrice === 'number' && !isNaN(config.takeawayBoxPrice) && config.takeawayBoxPrice >= 0 ? config.takeawayBoxPrice : 15;
    const normalizedConfig: RestaurantConfig = {
      ...DEFAULT_RESTAURANT_CONFIG,
      ...config,
      qrApprovalScope: config.qrApprovalScope === 'EVERY_ORDER' ? 'EVERY_ORDER' : 'FIRST_ORDER_ONLY',
      kitchenRoutingMode: kMode,
      dineInSettleMode: dSettleMode,
      takeawayFlowMode: config.takeawayFlowMode === 'PICKUP_QUEUE' ? 'PICKUP_QUEUE' : 'EXPRESS',
      takeawayTokenStart: config.takeawayTokenStart === 101 ? 101 : 1,
      autoPrintTakeawayKot: config.autoPrintTakeawayKot !== false,
      takeawayPackagingMode: pkgMode,
      takeawayBagPrice: bagPrice,
      takeawayBoxPrice: boxPrice,
      defaultPosMode: config.defaultPosMode === 'TAKEAWAY' ? 'TAKEAWAY' : 'DINE_IN',
      ...extractGeoConfigFields(config),
    };
    const serialized = JSON.stringify(normalizedConfig);
    if (restaurantId) {
      localStorage.setItem(`tabletapy_full_config_${restaurantId}`, serialized);
    }
    localStorage.setItem("tabletapy_full_config_default", serialized);

    // Also sync legacy keys for backwards-compatibility
    saveTaxSettings(normalizedConfig.taxSettings, restaurantId);
    if (restaurantId) {
      localStorage.setItem(`tabletapy_qr_order_mode_${restaurantId}`, normalizedConfig.qrOrderMode);
      localStorage.setItem(`tabletapy_qr_approval_scope_${restaurantId}`, normalizedConfig.qrApprovalScope || 'FIRST_ORDER_ONLY');
      localStorage.setItem(`tabletapy_billing_mode_${restaurantId}`, normalizedConfig.billingMode);
      localStorage.setItem(`tabletapy_paper_width_${restaurantId}`, normalizedConfig.paperWidth);
      localStorage.setItem(`tabletapy_print_copies_${restaurantId}`, String(normalizedConfig.printCopies));
      localStorage.setItem(`tabletapy_autoprint_${restaurantId}`, String(normalizedConfig.autoPrintOnSettle));
      localStorage.setItem(`tabletapy_kitchen_routing_${restaurantId}`, kMode);
      localStorage.setItem(`tabletapy_dine_in_settle_mode_${restaurantId}`, dSettleMode);
      localStorage.setItem(`tabletapy_takeaway_mode_${restaurantId}`, normalizedConfig.takeawayFlowMode || 'EXPRESS');
      localStorage.setItem(`tabletapy_takeaway_token_start_${restaurantId}`, String(normalizedConfig.takeawayTokenStart || 1));
      localStorage.setItem(`tabletapy_takeaway_auto_kot_${restaurantId}`, String(normalizedConfig.autoPrintTakeawayKot !== false));
      localStorage.setItem(`tabletapy_takeaway_pkg_mode_${restaurantId}`, pkgMode);
      localStorage.setItem(`tabletapy_takeaway_bag_price_${restaurantId}`, String(bagPrice));
      localStorage.setItem(`tabletapy_takeaway_box_price_${restaurantId}`, String(boxPrice));
      localStorage.setItem(`tabletapy_default_pos_mode_${restaurantId}`, normalizedConfig.defaultPosMode || 'DINE_IN');
    }
    localStorage.setItem('tabletapy_qr_order_mode_default', normalizedConfig.qrOrderMode);
    localStorage.setItem('tabletapy_qr_approval_scope_default', normalizedConfig.qrApprovalScope || 'FIRST_ORDER_ONLY');
    localStorage.setItem('tabletapy_billing_mode_default', normalizedConfig.billingMode);
    localStorage.setItem('tabletapy_paper_width_default', normalizedConfig.paperWidth);
    localStorage.setItem('tabletapy_print_copies_default', String(normalizedConfig.printCopies));
    localStorage.setItem('tabletapy_autoprint_default', String(normalizedConfig.autoPrintOnSettle));
    localStorage.setItem('tabletapy_kitchen_routing_default', kMode);
    localStorage.setItem('tabletapy_dine_in_settle_mode_default', dSettleMode);
    localStorage.setItem('tabletapy_takeaway_mode_default', normalizedConfig.takeawayFlowMode || 'EXPRESS');
    localStorage.setItem('tabletapy_takeaway_token_start_default', String(normalizedConfig.takeawayTokenStart || 1));
    localStorage.setItem('tabletapy_takeaway_auto_kot_default', String(normalizedConfig.autoPrintTakeawayKot !== false));
    localStorage.setItem('tabletapy_takeaway_pkg_mode_default', pkgMode);
    localStorage.setItem('tabletapy_takeaway_bag_price_default', String(bagPrice));
    localStorage.setItem('tabletapy_takeaway_box_price_default', String(boxPrice));
    localStorage.setItem('tabletapy_default_pos_mode_default', normalizedConfig.defaultPosMode || 'DINE_IN');
  } catch (err) {
    console.error("Error saving restaurant config:", err);
  }
}

export function getStoredTaxSettings(restaurantId?: string): TaxSettings {
  if (typeof window === "undefined") return DEFAULT_TAX_SETTINGS;
  try {
    const key = restaurantId
      ? `tabletapy_tax_settings_${restaurantId}`
      : "tabletapy_tax_settings_default";
    const raw = localStorage.getItem(key) || localStorage.getItem("tabletapy_tax_settings_default");
    if (raw) {
      const parsed = JSON.parse(raw);
      return { ...DEFAULT_TAX_SETTINGS, ...parsed };
    }
  } catch (err) {
    console.error("Error reading stored tax settings:", err);
  }
  return DEFAULT_TAX_SETTINGS;
}

export function saveTaxSettings(settings: TaxSettings, restaurantId?: string): void {
  if (typeof window === "undefined") return;
  try {
    const serialized = JSON.stringify(settings);
    if (restaurantId) {
      localStorage.setItem(`tabletapy_tax_settings_${restaurantId}`, serialized);
    }
    localStorage.setItem("tabletapy_tax_settings_default", serialized);
  } catch (err) {
    console.error("Error saving tax settings:", err);
  }
}

export interface BillTaxCalculation {
  subtotal: number;
  discountAmount: number;
  netFoodSubtotal: number;
  serviceChargeAmount: number;
  taxableAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  totalGst: number;
  effectiveCgstRate: number;
  effectiveSgstRate: number;
  alcoholVatAmount: number;
  packagingAmount: number;
  exactTotal: number;
  grandTotal: number;
  roundOff: number;
  isInclusive: boolean;
  isComposition: boolean;
}

export function calculateBillTaxes(params: {
  subtotal: number;
  discountAmount?: number;
  packagingAmount?: number;
  isDineIn: boolean;
  hasAlcohol?: boolean;
  alcoholSubtotal?: number;
  settings: TaxSettings;
}): BillTaxCalculation {
  const {
    subtotal,
    discountAmount = 0,
    packagingAmount = 0,
    isDineIn,
    hasAlcohol = false,
    alcoholSubtotal = 0,
    settings,
  } = params;

  const netFoodSubtotal = Math.max(0, subtotal - discountAmount - alcoholSubtotal);
  const netAlcoholSubtotal = Math.max(0, alcoholSubtotal);

  // 1. Service Charge (Dine-In only, CCPA compliant)
  const serviceChargeAmount =
    isDineIn && settings.serviceChargeEnabled
      ? Math.round((netFoodSubtotal + netAlcoholSubtotal) * (settings.serviceChargeRate / 100))
      : 0;

  // 2. Alcohol VAT (State specific, outside GST)
  const alcoholVatAmount =
    hasAlcohol && settings.alcoholVatEnabled
      ? Math.round(netAlcoholSubtotal * (settings.alcoholVatRate / 100))
      : 0;

  const isComposition = settings.gstType === "COMPOSITION";
  const isInclusive = settings.pricingType === "INCLUSIVE" && !isComposition;

  let effectiveCgstRate = 0;
  let effectiveSgstRate = 0;

  if (settings.gstType === "REGULAR") {
    effectiveCgstRate = settings.cgstRate;
    effectiveSgstRate = settings.sgstRate;
  } else if (settings.gstType === "CUSTOM") {
    effectiveCgstRate = settings.customGstRate / 2;
    effectiveSgstRate = settings.customGstRate / 2;
  }

  const combinedGstRate = effectiveCgstRate + effectiveSgstRate;

  let taxableAmount = 0;
  let cgstAmount = 0;
  let sgstAmount = 0;
  let totalGst = 0;
  let exactTotal = 0;
  let grandTotal = 0;

  if (isComposition) {
    taxableAmount = netFoodSubtotal + serviceChargeAmount;
    cgstAmount = 0;
    sgstAmount = 0;
    totalGst = 0;
    exactTotal =
      netFoodSubtotal + netAlcoholSubtotal + serviceChargeAmount + alcoholVatAmount + packagingAmount;
    grandTotal = Math.round(exactTotal);
  } else if (isInclusive) {
    // Inclusive: Tax is already baked into menu item price
    const rateFactor = combinedGstRate / 100;
    const baseFood = rateFactor > 0 ? netFoodSubtotal / (1 + rateFactor) : netFoodSubtotal;
    totalGst = netFoodSubtotal - baseFood;
    cgstAmount = totalGst / 2;
    sgstAmount = totalGst / 2;
    taxableAmount = baseFood + serviceChargeAmount;

    exactTotal =
      netFoodSubtotal + netAlcoholSubtotal + serviceChargeAmount + alcoholVatAmount + packagingAmount;
    grandTotal = Math.round(exactTotal);
  } else {
    // Exclusive: Tax added on top of food + service charge
    taxableAmount = netFoodSubtotal + serviceChargeAmount;
    if (combinedGstRate > 0) {
      cgstAmount = Math.round((taxableAmount * (effectiveCgstRate / 100)) * 100) / 100;
      sgstAmount = Math.round((taxableAmount * (effectiveSgstRate / 100)) * 100) / 100;
      totalGst = cgstAmount + sgstAmount;
    }
    exactTotal =
      taxableAmount + netAlcoholSubtotal + totalGst + alcoholVatAmount + packagingAmount;
    grandTotal = Math.round(exactTotal);
  }

  const roundOff = Math.round((grandTotal - exactTotal) * 100) / 100;

  return {
    subtotal,
    discountAmount,
    netFoodSubtotal,
    serviceChargeAmount,
    taxableAmount,
    cgstAmount,
    sgstAmount,
    totalGst,
    effectiveCgstRate,
    effectiveSgstRate,
    alcoholVatAmount,
    packagingAmount,
    exactTotal,
    grandTotal,
    roundOff,
    isInclusive,
    isComposition,
  };
}

export interface TaxableLineItem {
  name: string;
  quantity: number;
  unitPrice: number;
  gstRate?: number | null; // e.g. 5, 12, 18, 0. If null/undefined uses store default
  hsnCode?: string | null;
  isAlcohol?: boolean;
}

export interface TaxSlabBreakdown {
  gstRate: number;
  hsnCode: string;
  taxableAmount: number;
  cgstRate: number;
  sgstRate: number;
  cgstAmount: number;
  sgstAmount: number;
  totalTax: number;
}

export interface MixedBillTaxCalculation extends BillTaxCalculation {
  slabs: TaxSlabBreakdown[];
}

export function getFinancialYearLabel(dateInput: Date | string = new Date()): string {
  const d = typeof dateInput === "string" ? new Date(dateInput) : dateInput;
  const safe = Number.isNaN(d.getTime()) ? new Date() : d;
  // Evaluate in IST (+05:30) so FY boundaries at midnight April 1 India time stay exact on UTC servers
  const ist = new Date(safe.getTime() + 330 * 60 * 1000);
  const yr = ist.getUTCFullYear();
  const mon = ist.getUTCMonth() + 1;
  const startYr = mon >= 4 ? yr : yr - 1;
  const endShort = String((startYr + 1) % 100).padStart(2, "0");
  return `${String(startYr % 100).padStart(2, "0")}-${endShort}`;
}

/**
 * Computes GST across mixed per-item GST slabs (e.g. 5% food + 18% bottled drinks on the same check).
 * Automatically collapses cleanly into a single slab when all items share the restaurant default rate.
 */
export function calculateMixedBillTaxes(params: {
  items: TaxableLineItem[];
  discountAmount?: number;
  packagingAmount?: number;
  isDineIn: boolean;
  settings: TaxSettings;
}): MixedBillTaxCalculation {
  const { items, discountAmount = 0, packagingAmount = 0, isDineIn, settings } = params;
  const isComposition = settings.gstType === "COMPOSITION";
  const isInclusive = settings.pricingType === "INCLUSIVE" && !isComposition;

  const defaultCombinedRate =
    settings.gstType === "COMPOSITION"
      ? 0
      : settings.gstType === "CUSTOM"
        ? Number(settings.customGstRate || 0)
        : Number(settings.cgstRate || 0) + Number(settings.sgstRate || 0);

  const nonAlcoholItems = items.filter((it) => !it.isAlcohol);
  const alcoholItems = items.filter((it) => Boolean(it.isAlcohol));

  const subtotal = Math.round(
    items.reduce((s, it) => s + Math.max(0, Number(it.unitPrice || 0)) * Math.max(0, Number(it.quantity || 0)), 0) * 100
  ) / 100;
  const alcoholSubtotal = Math.round(
    alcoholItems.reduce((s, it) => s + Math.max(0, Number(it.unitPrice || 0)) * Math.max(0, Number(it.quantity || 0)), 0) * 100
  ) / 100;
  const foodGross = Math.max(0, subtotal - alcoholSubtotal);
  const appliedDiscount = Math.min(Math.max(0, discountAmount), subtotal);
  const netFoodSubtotal = Math.max(0, foodGross - appliedDiscount);
  const discountRatio = foodGross > 0 ? netFoodSubtotal / foodGross : 0;

  const serviceChargeAmount =
    isDineIn && settings.serviceChargeEnabled
      ? Math.round((netFoodSubtotal + alcoholSubtotal) * (settings.serviceChargeRate / 100))
      : 0;

  const alcoholVatAmount =
    alcoholItems.length > 0 && settings.alcoholVatEnabled
      ? Math.round(alcoholSubtotal * (settings.alcoholVatRate / 100))
      : 0;

  // Group non-alcohol items by (gstRate, hsnCode)
  const slabBuckets = new Map<string, { gstRate: number; hsnCode: string; gross: number }>();
  for (const item of nonAlcoholItems) {
    const lineGross = Math.max(0, Number(item.unitPrice || 0)) * Math.max(0, Number(item.quantity || 0)) * discountRatio;
    const rate = isComposition
      ? 0
      : item.gstRate !== undefined && item.gstRate !== null && !Number.isNaN(Number(item.gstRate))
        ? Math.max(0, Number(item.gstRate))
        : defaultCombinedRate;
    const hsn = (item.hsnCode || "996331").trim() || "996331";
    const key = `${rate}::${hsn}`;
    const prev = slabBuckets.get(key) || { gstRate: rate, hsnCode: hsn, gross: 0 };
    prev.gross += lineGross;
    slabBuckets.set(key, prev);
  }

  // Proportionally distribute service charge onto non-alcohol taxable slabs when applicable
  const slabs: TaxSlabBreakdown[] = [];
  let totalTaxable = 0;
  let totalCgst = 0;
  let totalSgst = 0;

  if (slabBuckets.size === 0 && serviceChargeAmount > 0) {
    slabBuckets.set(`${defaultCombinedRate}::996331`, {
      gstRate: isComposition ? 0 : defaultCombinedRate,
      hsnCode: "996331",
      gross: 0,
    });
  }

  const totalBucketGross = Array.from(slabBuckets.values()).reduce((s, b) => s + b.gross, 0);

  for (const bucket of slabBuckets.values()) {
    const scShare =
      totalBucketGross > 0
        ? serviceChargeAmount * (bucket.gross / totalBucketGross)
        : serviceChargeAmount / Math.max(1, slabBuckets.size);

    let slabTaxable = 0;
    let cgst = 0;
    let sgst = 0;
    const halfRate = bucket.gstRate / 2;

    if (isComposition || bucket.gstRate <= 0) {
      slabTaxable = bucket.gross + scShare;
    } else if (isInclusive) {
      const base = bucket.gross / (1 + bucket.gstRate / 100);
      const itemTax = bucket.gross - base;
      cgst = Math.round((itemTax / 2) * 100) / 100;
      sgst = Math.round((itemTax / 2) * 100) / 100;
      slabTaxable = base + scShare;
    } else {
      slabTaxable = bucket.gross + scShare;
      cgst = Math.round((slabTaxable * (halfRate / 100)) * 100) / 100;
      sgst = Math.round((slabTaxable * (halfRate / 100)) * 100) / 100;
    }

    slabTaxable = Math.round(slabTaxable * 100) / 100;
    totalTaxable += slabTaxable;
    totalCgst += cgst;
    totalSgst += sgst;

    slabs.push({
      gstRate: bucket.gstRate,
      hsnCode: bucket.hsnCode,
      taxableAmount: slabTaxable,
      cgstRate: halfRate,
      sgstRate: halfRate,
      cgstAmount: cgst,
      sgstAmount: sgst,
      totalTax: Math.round((cgst + sgst) * 100) / 100,
    });
  }

  totalTaxable = Math.round(totalTaxable * 100) / 100;
  totalCgst = Math.round(totalCgst * 100) / 100;
  totalSgst = Math.round(totalSgst * 100) / 100;
  const totalGst = Math.round((totalCgst + totalSgst) * 100) / 100;

  const exactTotal = isInclusive
    ? netFoodSubtotal + alcoholSubtotal + serviceChargeAmount + alcoholVatAmount + packagingAmount
    : totalTaxable + alcoholSubtotal + totalGst + alcoholVatAmount + packagingAmount;

  const grandTotal = Math.round(exactTotal);
  const roundOff = Math.round((grandTotal - exactTotal) * 100) / 100;

  const weightedRate = totalTaxable > 0 ? (totalGst / totalTaxable) * 100 : defaultCombinedRate;

  return {
    subtotal,
    discountAmount: appliedDiscount,
    netFoodSubtotal,
    serviceChargeAmount,
    taxableAmount: totalTaxable,
    cgstAmount: totalCgst,
    sgstAmount: totalSgst,
    totalGst,
    effectiveCgstRate: Math.round((weightedRate / 2) * 100) / 100,
    effectiveSgstRate: Math.round((weightedRate / 2) * 100) / 100,
    alcoholVatAmount,
    packagingAmount,
    exactTotal: Math.round(exactTotal * 100) / 100,
    grandTotal,
    roundOff,
    isInclusive,
    isComposition,
    slabs: slabs.sort((a, b) => a.gstRate - b.gstRate),
  };
}
