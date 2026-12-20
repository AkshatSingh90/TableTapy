export interface MaterialCostInput {
  costPerVendorUnit?: number;
  vendorToStorage?: number;
  yieldPercentage?: number;
  storageUnit?: string;
  recipeUnit?: string;
}

export interface MaterialEconomics {
  conversionFactor: number;
  rawCostPerStorage: number;
  yieldPct: number;
  prepLossPct: number;
  usableCostPerStorage: number;
  costPerRecipeUnit: number;
}

/**
 * Single source of truth for material unit conversion, trim-yield inflation,
 * and per-recipe-unit plate costing.
 */
export function computeMaterialEconomics(inv: MaterialCostInput): MaterialEconomics {
  const conversionFactor = inv.vendorToStorage && inv.vendorToStorage > 0 ? inv.vendorToStorage : 1;
  const rawCostPerStorage = (inv.costPerVendorUnit || 0) / conversionFactor;
  const yieldPct = inv.yieldPercentage && inv.yieldPercentage > 0 ? Math.min(100, inv.yieldPercentage) : 100;
  const prepLossPct = Math.max(0, Number((100 - yieldPct).toFixed(2)));
  const usableCostPerStorage = yieldPct > 0 ? rawCostPerStorage / (yieldPct / 100) : rawCostPerStorage;

  let costPerRecipeUnit = usableCostPerStorage;
  const storageLower = (inv.storageUnit || '').toLowerCase();
  const recipeLower = (inv.recipeUnit || '').toLowerCase();
  if (storageLower === 'kg' && recipeLower === 'g') costPerRecipeUnit /= 1000;
  else if (storageLower === 'g' && recipeLower === 'mg') costPerRecipeUnit /= 1000;
  else if (storageLower === 'l' && recipeLower === 'ml') costPerRecipeUnit /= 1000;

  return {
    conversionFactor,
    rawCostPerStorage,
    yieldPct,
    prepLossPct,
    usableCostPerStorage,
    costPerRecipeUnit,
  };
}

/**
 * Formats numbers cleanly without trailing zeroes (e.g. 10.00 -> "10", 19.900 -> "19.9").
 */
export function formatCleanNumber(val: number, maxDecimals = 2): string {
  if (!isFinite(val) || isNaN(val)) return '0';
  const factor = Math.pow(10, maxDecimals);
  const rounded = Math.round(val * factor) / factor;
  return Number(rounded.toFixed(maxDecimals)).toString();
}

/**
 * Formats storage stock/ledger deltas into natural kitchen units:
 * - Values < 1 kg automatically display in grams (e.g. -0.1 kg -> "-100 g")
 * - Values < 1 L automatically display in ml (e.g. -0.25 L -> "-250 ml")
 * - Larger values strip ugly trailing zeroes (e.g. 19.9000 kg -> "19.9 kg")
 */
export function formatStockQty(
  amount: number,
  storageUnit?: string,
  options?: { signed?: boolean }
): string {
  const safeVal = Number(amount || 0);
  if (!isFinite(safeVal) || isNaN(safeVal)) return `0 ${storageUnit || ''}`.trim();

  const unit = (storageUnit || '').trim();
  const unitLower = unit.toLowerCase();
  const abs = Math.abs(safeVal);
  const sign = safeVal < 0 ? '-' : options?.signed && safeVal > 0 ? '+' : '';

  if (abs > 0 && abs < 1) {
    if (unitLower === 'kg') {
      const grams = Math.round(abs * 1000 * 10) / 10;
      return `${sign}${formatCleanNumber(grams, 1)} g`;
    }
    if (unitLower === 'l' || unitLower === 'ltr' || unitLower === 'liter' || unitLower === 'litre') {
      const ml = Math.round(abs * 1000 * 10) / 10;
      return `${sign}${formatCleanNumber(ml, 1)} ml`;
    }
  }

  return `${sign}${formatCleanNumber(abs, 2)}${unit ? ` ${unit}` : ''}`;
}

/**
 * Formats recipe portion quantities cleanly (e.g. 100 g, 1200 g -> 1.2 kg).
 */
export function formatRecipeQty(amount: number, recipeUnit?: string): string {
  const safeVal = Number(amount || 0);
  const unit = (recipeUnit || '').trim();
  const unitLower = unit.toLowerCase();
  if (safeVal >= 1000 && unitLower === 'g') {
    return `${formatCleanNumber(safeVal / 1000, 2)} kg`;
  }
  if (safeVal >= 1000 && unitLower === 'ml') {
    return `${formatCleanNumber(safeVal / 1000, 2)} L`;
  }
  return `${formatCleanNumber(safeVal, 2)}${unit ? ` ${unit}` : ''}`;
}

/**
 * Formats INR values cleanly without noisy decimals for whole rupee amounts.
 */
export function formatCleanInr(amount: number, forceDecimals = false): string {
  if (!isFinite(amount) || isNaN(amount)) return '₹0';
  const isWhole = Math.abs(amount - Math.round(amount)) < 0.005;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: forceDecimals && !isWhole ? 2 : 0,
    maximumFractionDigits: isWhole && !forceDecimals ? 0 : 2,
  }).format(amount);
}

/**
 * Human-readable unit rate for Menu Recipe pickers:
 * Shows "₹26.67 / 100g" instead of confusing "₹0.27 / g".
 */
export function formatReadableRecipeRate(inv: MaterialCostInput): string {
  const { costPerRecipeUnit, usableCostPerStorage, prepLossPct } = computeMaterialEconomics(inv);
  const recipeLower = (inv.recipeUnit || '').toLowerCase();

  let rateText = '';
  if (recipeLower === 'g' || recipeLower === 'ml') {
    rateText = `${formatCleanInr(costPerRecipeUnit * 100, true)} / 100${recipeLower}`;
  } else {
    rateText = `${formatCleanInr(usableCostPerStorage, true)} / ${inv.recipeUnit || inv.storageUnit || 'unit'}`;
  }

  return prepLossPct > 0 ? `${rateText} (incl. ${formatCleanNumber(prepLossPct, 1)}% trim)` : rateText;
}
