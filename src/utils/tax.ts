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
  shiftRequireOpen?: boolean;
  shiftBlindClose?: boolean;
  shiftDefaultFloat?: number;
  upiId?: string;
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
  shiftRequireOpen: false,
  shiftBlindClose: true,
  shiftDefaultFloat: 1500,
  upiId: "",
};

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
          shiftRequireOpen: Boolean(parsed.shiftRequireOpen),
          shiftBlindClose: parsed.shiftBlindClose !== false,
          shiftDefaultFloat: typeof parsed.shiftDefaultFloat === 'number' && parsed.shiftDefaultFloat >= 0 ? parsed.shiftDefaultFloat : 1500,
          upiId: resolvedUpi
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
        taxSettings: { ...DEFAULT_TAX_SETTINGS, ...(parsed.taxSettings || {}) }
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

  return {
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
