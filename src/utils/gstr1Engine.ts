/**
 * Unified Indian GST / GSTR-1 Calculation & Portal Export Engine
 *
 * Implements GSTN-compliant monthly/range aggregation:
 * - Table 4A: B2B Registered Corporate Invoices (GSTIN-level, multi-slab safe)
 * - Table 7: B2CS Consolidated Unregistered Supplies (Place-of-Supply x Rate, net of B2C Credit Notes)
 * - Table 9B: CDNR (Registered B2B Credit Notes / Refunds)
 * - Table 12: Separate B2B HSN/SAC & B2C HSN/SAC Summary (11 official GSTN columns incl. UQC)
 * - Table 13: Documents Issued (Invoice serial range + Credit Note serial range + Cancelled count)
 * - GSTN Offline Tool JSON serializer (`buildGstr1PortalJson`)
 */

import { TaxSlabBreakdown } from "./tax";

export const GST_STATE_CODES: Record<string, string> = {
  "01": "Jammu & Kashmir",
  "02": "Himachal Pradesh",
  "03": "Punjab",
  "04": "Chandigarh",
  "05": "Uttarakhand",
  "06": "Haryana",
  "07": "Delhi",
  "08": "Rajasthan",
  "09": "Uttar Pradesh",
  "10": "Bihar",
  "11": "Sikkim",
  "12": "Arunachal Pradesh",
  "13": "Nagaland",
  "14": "Manipur",
  "15": "Mizoram",
  "16": "Tripura",
  "17": "Meghalaya",
  "18": "Assam",
  "19": "West Bengal",
  "20": "Jharkhand",
  "21": "Odisha",
  "22": "Chhattisgarh",
  "23": "Madhya Pradesh",
  "24": "Gujarat",
  "26": "Dadra & Nagar Haveli and Daman & Diu",
  "27": "Maharashtra",
  "29": "Karnataka",
  "30": "Goa",
  "31": "Lakshadweep",
  "32": "Kerala",
  "33": "Tamil Nadu",
  "34": "Puducherry",
  "35": "Andaman & Nicobar",
  "36": "Telangana",
  "37": "Andhra Pradesh",
  "38": "Ladakh",
};

interface HsnCatalogEntry {
  description: string;
  uqc: string;
}

const HSN_SAC_MASTER: Array<{ prefix: string; entry: HsnCatalogEntry }> = [
  { prefix: "996331", entry: { description: "Restaurant, cafe & eating house services", uqc: "NA" } },
  { prefix: "996332", entry: { description: "Outdoor catering food & beverage services", uqc: "NA" } },
  { prefix: "996333", entry: { description: "Hotel restaurant & accommodation dining services", uqc: "NA" } },
  { prefix: "996334", entry: { description: "Food & beverage preparation & serving services", uqc: "NA" } },
  { prefix: "9963", entry: { description: "Accommodation, food & beverage services (SAC)", uqc: "NA" } },
  { prefix: "2201", entry: { description: "Packaged mineral & drinking water", uqc: "NOS" } },
  { prefix: "2202", entry: { description: "Aerated, flavored & non-alcoholic beverages", uqc: "NOS" } },
  { prefix: "1905", entry: { description: "Bakery, bread, cakes & pastry items", uqc: "PCS" } },
  { prefix: "2105", entry: { description: "Ice cream & frozen desserts", uqc: "PCS" } },
  { prefix: "2106", entry: { description: "Packaged food preparations & confectionery", uqc: "PCS" } },
  { prefix: "0901", entry: { description: "Coffee beans & roasted coffee", uqc: "KGS" } },
  { prefix: "0902", entry: { description: "Tea leaves & packaged tea", uqc: "KGS" } },
  { prefix: "2009", entry: { description: "Fruit & vegetable juices", uqc: "NOS" } },
];

export function normalizeHsnCode(raw?: string | null): string {
  const cleaned = String(raw || "")
    .replace(/[^0-9A-Za-z]/g, "")
    .trim();
  return cleaned || "996331";
}

export function resolveHsnDescriptor(hsnCode?: string | null): HsnCatalogEntry {
  const code = normalizeHsnCode(hsnCode);
  for (const row of HSN_SAC_MASTER) {
    if (code === row.prefix || code.startsWith(row.prefix)) {
      return row.entry;
    }
  }
  if (code.startsWith("99")) {
    return { description: "Hospitality & food service (SAC)", uqc: "NA" };
  }
  return { description: "Packaged food & beverage goods (HSN)", uqc: "PCS" };
}

export function resolvePlaceOfSupplyLabel(gstin?: string | null): string {
  const code = String(gstin || "").trim().slice(0, 2);
  if (/^\d{2}$/.test(code) && GST_STATE_CODES[code]) {
    return `${code}-${GST_STATE_CODES[code]}`;
  }
  return /^\d{2}$/.test(code) ? code : "29-Karnataka (Default Local)";
}

export function resolveStateCodeFromGstin(gstin?: string | null): string {
  const code = String(gstin || "").trim().slice(0, 2);
  return /^\d{2}$/.test(code) && GST_STATE_CODES[code] ? code : "29";
}

export interface Gstr1LineItemInput {
  name: string;
  hsnCode?: string | null;
  gstRate?: number | null;
  count: number;
  unitPrice: number;
  totalPrice: number;
}

export interface Gstr1InvoiceInput {
  invoiceNumber: string;
  settledAt: string;
  customerName: string;
  b2bGstin?: string;
  b2bCompany?: string;
  taxableValue: number;
  cgstRate: number;
  sgstRate: number;
  taxRate: number;
  cgst: number;
  sgst: number;
  grandTotal: number;
  isComposition?: boolean;
  items: Gstr1LineItemInput[];
  slabs?: TaxSlabBreakdown[];
}

export interface Gstr1CreditNoteInput {
  creditNoteNumber: string;
  originalInvoiceNumber: string;
  createdAt: string;
  buyerGstin?: string;
  reason?: string;
  refundTaxable: number;
  refundCgst: number;
  refundSgst: number;
  refundTotal: number;
  hsnCode?: string;
  gstRate?: number;
}

export interface B2csSummaryRow {
  pos: string;
  supplyType: "Intra-State";
  rate: number;
  bills: number;
  grossTaxable: number;
  creditNoteTaxable: number;
  taxable: number;
  igst: number;
  cgst: number;
  sgst: number;
  cess: number;
  totalGst: number;
  grand: number;
}

export interface B2bTable4ARow {
  gstin: string;
  company: string;
  invoiceNumber: string;
  invoiceDateIso: string;
  placeOfSupply: string;
  reverseCharge: "N";
  invoiceType: "R";
  rate: number;
  taxableValue: number;
  igst: number;
  cgst: number;
  sgst: number;
  cess: number;
  invoiceValue: number;
}

export interface CdnrTable9BRow {
  gstin: string;
  company: string;
  creditNoteNumber: string;
  creditNoteDateIso: string;
  originalInvoiceNumber: string;
  originalInvoiceDateIso: string;
  placeOfSupply: string;
  noteType: "C";
  reason: string;
  rate: number;
  taxableValue: number;
  igst: number;
  cgst: number;
  sgst: number;
  cess: number;
  noteValue: number;
}

export interface HsnTable12Row {
  segment: "B2B" | "B2C";
  hsnCode: string;
  description: string;
  uqc: string;
  totalQty: number;
  totalValue: number;
  taxableValue: number;
  rate: number;
  igst: number;
  cgst: number;
  sgst: number;
  cess: number;
}

export interface DocsIssuedTable13Row {
  natureOfDocument: string;
  fromSerial: string;
  toSerial: string;
  totalNumber: number;
  cancelled: number;
  netIssued: number;
}

export interface Gstr1SummaryResult {
  monthLabel: string;
  periodFp: string; // MMYYYY e.g. 122026
  supplierGstin: string;
  placeOfSupply: string;
  b2bInvoices: Gstr1InvoiceInput[];
  b2bRateRows: B2bTable4ARow[];
  b2csRows: B2csSummaryRow[];
  cdnrRows: CdnrTable9BRow[];
  hsnB2bRows: HsnTable12Row[];
  hsnB2cRows: HsnTable12Row[];
  docsIssuedRows: DocsIssuedTable13Row[];
  fromSerial: string;
  toSerial: string;
  cancelledCount: number;
  netIssued: number;
  totalIssued: number;
  b2bTaxable: number;
  b2csTaxable: number;
  totalTaxable: number;
  totalCgst: number;
  totalSgst: number;
  totalGst: number;
  totalGrand: number;
  cnTaxable: number;
  cnCgst: number;
  cnSgst: number;
  cnTotal: number;
}

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function resolveInvoiceSlabs(inv: Gstr1InvoiceInput): TaxSlabBreakdown[] {
  if (Array.isArray(inv.slabs) && inv.slabs.length > 0) {
    return inv.slabs;
  }
  const rate = inv.isComposition ? 0 : round2(inv.taxRate || 0);
  const half = round2(rate / 2);

  // If items specify distinct HSN/GST metadata without precomputed slabs, allocate invoice totals proportionally.
  if (Array.isArray(inv.items) && inv.items.length > 0) {
    const bucketGross = new Map<string, { hsnCode: string; gstRate: number; gross: number }>();
    let totalGross = 0;
    for (const it of inv.items) {
      const hsnCode = normalizeHsnCode(it.hsnCode);
      const itemRate = inv.isComposition
        ? 0
        : it.gstRate !== undefined && it.gstRate !== null && !Number.isNaN(Number(it.gstRate))
          ? Number(it.gstRate)
          : rate;
      const lineGross = Math.max(0, Number(it.totalPrice || it.unitPrice * it.count || 0));
      const key = `${hsnCode}::${itemRate}`;
      const cur = bucketGross.get(key) || { hsnCode, gstRate: itemRate, gross: 0 };
      cur.gross += lineGross;
      bucketGross.set(key, cur);
      totalGross += lineGross;
    }

    if (bucketGross.size > 1 && totalGross > 0) {
      const entries = Array.from(bucketGross.values());
      let remTaxable = inv.taxableValue;
      let remCgst = inv.cgst;
      let remSgst = inv.sgst;
      return entries.map((b, idx) => {
        const isLast = idx === entries.length - 1;
        const share = b.gross / totalGross;
        const slabTaxable = isLast ? round2(remTaxable) : round2(inv.taxableValue * share);
        const slabCgst = isLast ? round2(remCgst) : round2(inv.cgst * share);
        const slabSgst = isLast ? round2(remSgst) : round2(inv.sgst * share);
        remTaxable -= slabTaxable;
        remCgst -= slabCgst;
        remSgst -= slabSgst;
        return {
          gstRate: b.gstRate,
          hsnCode: b.hsnCode,
          taxableAmount: slabTaxable,
          cgstRate: round2(b.gstRate / 2),
          sgstRate: round2(b.gstRate / 2),
          cgstAmount: slabCgst,
          sgstAmount: slabSgst,
          totalTax: round2(slabCgst + slabSgst),
        };
      });
    }

    const dominantHsn = normalizeHsnCode(inv.items[0]?.hsnCode);
    return [
      {
        gstRate: rate,
        hsnCode: dominantHsn,
        taxableAmount: round2(inv.taxableValue),
        cgstRate: inv.cgstRate || half,
        sgstRate: inv.sgstRate || half,
        cgstAmount: round2(inv.cgst),
        sgstAmount: round2(inv.sgst),
        totalTax: round2(inv.cgst + inv.sgst),
      },
    ];
  }

  return [
    {
      gstRate: rate,
      hsnCode: "996331",
      taxableAmount: round2(inv.taxableValue),
      cgstRate: inv.cgstRate || half,
      sgstRate: inv.sgstRate || half,
      cgstAmount: round2(inv.cgst),
      sgstAmount: round2(inv.sgst),
      totalTax: round2(inv.cgst + inv.sgst),
    },
  ];
}

function accumulateHsnBucket(
  map: Map<string, HsnTable12Row>,
  segment: "B2B" | "B2C",
  hsnCode: string,
  rate: number,
  qty: number,
  taxable: number,
  cgst: number,
  sgst: number
) {
  const normHsn = normalizeHsnCode(hsnCode);
  const desc = resolveHsnDescriptor(normHsn);
  const key = `${normHsn}::${desc.uqc}::${rate}`;
  const cur = map.get(key) || {
    segment,
    hsnCode: normHsn,
    description: desc.description,
    uqc: desc.uqc,
    totalQty: 0,
    totalValue: 0,
    taxableValue: 0,
    rate,
    igst: 0,
    cgst: 0,
    sgst: 0,
    cess: 0,
  };
  cur.totalQty += qty;
  cur.taxableValue = round2(cur.taxableValue + taxable);
  cur.cgst = round2(cur.cgst + cgst);
  cur.sgst = round2(cur.sgst + sgst);
  cur.totalValue = round2(cur.taxableValue + cur.cgst + cur.sgst + cur.igst + cur.cess);
  map.set(key, cur);
}

function deductCreditNoteFromHsnMap(
  map: Map<string, HsnTable12Row>,
  hsnCode: string,
  rate: number,
  cnTaxable: number,
  cnCgst: number,
  cnSgst: number
) {
  const normHsn = normalizeHsnCode(hsnCode);
  const desc = resolveHsnDescriptor(normHsn);
  const exactKey = `${normHsn}::${desc.uqc}::${rate}`;
  const target =
    map.get(exactKey) ||
    Array.from(map.values()).find((r) => Math.abs(r.rate - rate) < 0.01) ||
    Array.from(map.values())[0];

  if (!target) return;
  target.taxableValue = round2(Math.max(0, target.taxableValue - cnTaxable));
  target.cgst = round2(Math.max(0, target.cgst - cnCgst));
  target.sgst = round2(Math.max(0, target.sgst - cnSgst));
  target.totalValue = round2(target.taxableValue + target.cgst + target.sgst + target.igst + target.cess);
}

export function buildMonthlyGstr1Summary(params: {
  monthLabel: string;
  gstMonth: string; // YYYY-MM
  supplierGstin: string;
  invoices: Gstr1InvoiceInput[];
  creditNotes: Gstr1CreditNoteInput[];
  cancelledCount: number;
  historicalInvoices?: Gstr1InvoiceInput[];
}): Gstr1SummaryResult {
  const { monthLabel, gstMonth, supplierGstin, invoices, creditNotes, cancelledCount, historicalInvoices } = params;
  const cleanSupplierGstin = String(supplierGstin || "").trim().toUpperCase();
  const placeOfSupply = resolvePlaceOfSupplyLabel(cleanSupplierGstin);

  const [yrStr, moStr] = (gstMonth || new Date().toISOString().slice(0, 7)).split("-");
  const periodFp = `${String(Number(moStr) || 1).padStart(2, "0")}${yrStr || new Date().getFullYear()}`;

  const invByNo = new Map<string, Gstr1InvoiceInput>();
  (historicalInvoices || invoices).forEach((inv) => invByNo.set(inv.invoiceNumber, inv));
  invoices.forEach((inv) => invByNo.set(inv.invoiceNumber, inv));

  const b2bInvoices = invoices.filter((inv) => Boolean(inv.b2bGstin && inv.b2bGstin.trim()));
  const b2cInvoices = invoices.filter((inv) => !inv.b2bGstin || !inv.b2bGstin.trim());

  const b2bRateRows: B2bTable4ARow[] = [];
  const hsnB2bMap = new Map<string, HsnTable12Row>();
  const hsnB2cMap = new Map<string, HsnTable12Row>();
  const b2csMap = new Map<string, B2csSummaryRow>();

  // 1. Aggregate B2B Invoices (Table 4A + Table 12 B2B HSN)
  for (const inv of b2bInvoices) {
    const slabs = resolveInvoiceSlabs(inv);
    const gstin = String(inv.b2bGstin || "").trim().toUpperCase();
    const company = inv.b2bCompany || inv.customerName || "Corporate Guest";

    // Sum quantities matching each (hsnCode, rate)
    const qtyByHsnRate = new Map<string, number>();
    for (const it of inv.items || []) {
      const hsn = normalizeHsnCode(it.hsnCode);
      const r = inv.isComposition
        ? 0
        : it.gstRate !== undefined && it.gstRate !== null && !Number.isNaN(Number(it.gstRate))
          ? Number(it.gstRate)
          : inv.taxRate || 0;
      const k = `${hsn}::${r}`;
      qtyByHsnRate.set(k, (qtyByHsnRate.get(k) || 0) + Math.max(0, Number(it.count || 0)));
    }

    // Group Table 4A rows by rate per invoice
    const rateBuckets = new Map<number, { taxable: number; cgst: number; sgst: number }>();
    for (const slab of slabs) {
      const curR = rateBuckets.get(slab.gstRate) || { taxable: 0, cgst: 0, sgst: 0 };
      curR.taxable = round2(curR.taxable + slab.taxableAmount);
      curR.cgst = round2(curR.cgst + slab.cgstAmount);
      curR.sgst = round2(curR.sgst + slab.sgstAmount);
      rateBuckets.set(slab.gstRate, curR);

      const qtyKey = `${normalizeHsnCode(slab.hsnCode)}::${slab.gstRate}`;
      const qty = qtyByHsnRate.get(qtyKey) || (slabs.length === 1 ? inv.items?.reduce((s, x) => s + x.count, 0) || 1 : 1);
      accumulateHsnBucket(
        hsnB2bMap,
        "B2B",
        slab.hsnCode,
        slab.gstRate,
        qty,
        slab.taxableAmount,
        slab.cgstAmount,
        slab.sgstAmount
      );
    }

    for (const [rate, sums] of Array.from(rateBuckets.entries()).sort((a, b) => a[0] - b[0])) {
      b2bRateRows.push({
        gstin,
        company,
        invoiceNumber: inv.invoiceNumber,
        invoiceDateIso: inv.settledAt,
        placeOfSupply,
        reverseCharge: "N",
        invoiceType: "R",
        rate,
        taxableValue: sums.taxable,
        igst: 0,
        cgst: sums.cgst,
        sgst: sums.sgst,
        cess: 0,
        invoiceValue: round2(inv.grandTotal),
      });
    }
  }

  // 2. Aggregate B2C Invoices (Table 7 B2CS + Table 12 B2C HSN)
  for (const inv of b2cInvoices) {
    const slabs = resolveInvoiceSlabs(inv);
    const qtyByHsnRate = new Map<string, number>();
    for (const it of inv.items || []) {
      const hsn = normalizeHsnCode(it.hsnCode);
      const r = inv.isComposition
        ? 0
        : it.gstRate !== undefined && it.gstRate !== null && !Number.isNaN(Number(it.gstRate))
          ? Number(it.gstRate)
          : inv.taxRate || 0;
      const k = `${hsn}::${r}`;
      qtyByHsnRate.set(k, (qtyByHsnRate.get(k) || 0) + Math.max(0, Number(it.count || 0)));
    }

    const countedRatesThisInv = new Set<string>();
    for (const slab of slabs) {
      const key = `${placeOfSupply}_${slab.gstRate}`;
      const cur = b2csMap.get(key) || {
        pos: placeOfSupply,
        supplyType: "Intra-State",
        rate: slab.gstRate,
        bills: 0,
        grossTaxable: 0,
        creditNoteTaxable: 0,
        taxable: 0,
        igst: 0,
        cgst: 0,
        sgst: 0,
        cess: 0,
        totalGst: 0,
        grand: 0,
      };
      if (!countedRatesThisInv.has(key)) {
        cur.bills += 1;
        countedRatesThisInv.add(key);
      }
      cur.grossTaxable = round2(cur.grossTaxable + slab.taxableAmount);
      cur.taxable = round2(cur.taxable + slab.taxableAmount);
      cur.cgst = round2(cur.cgst + slab.cgstAmount);
      cur.sgst = round2(cur.sgst + slab.sgstAmount);
      cur.totalGst = round2(cur.cgst + cur.sgst);
      cur.grand = round2(cur.taxable + cur.totalGst);
      b2csMap.set(key, cur);

      const qtyKey = `${normalizeHsnCode(slab.hsnCode)}::${slab.gstRate}`;
      const qty = qtyByHsnRate.get(qtyKey) || (slabs.length === 1 ? inv.items?.reduce((s, x) => s + x.count, 0) || 1 : 1);
      accumulateHsnBucket(
        hsnB2cMap,
        "B2C",
        slab.hsnCode,
        slab.gstRate,
        qty,
        slab.taxableAmount,
        slab.cgstAmount,
        slab.sgstAmount
      );
    }
  }

  // 3. Apply Credit Notes cleanly (B2B -> Table 9B CDNR + HSN B2B deduction; B2C -> Table 7 net + HSN B2C deduction)
  const cdnrRows: CdnrTable9BRow[] = [];
  let cnTaxable = 0;
  let cnCgst = 0;
  let cnSgst = 0;
  let cnTotal = 0;

  for (const cn of creditNotes) {
    const orig = invByNo.get(cn.originalInvoiceNumber);
    const buyerGstin = String(cn.buyerGstin || orig?.b2bGstin || "").trim().toUpperCase();
    const origSlabs = orig ? resolveInvoiceSlabs(orig) : [];
    const primarySlab = origSlabs[0];
    const resolvedHsn = normalizeHsnCode(cn.hsnCode || primarySlab?.hsnCode || "996331");
    const inferredRate =
      cn.gstRate !== undefined
        ? cn.gstRate
        : primarySlab?.gstRate ??
          (cn.refundTaxable > 0
            ? round2(((cn.refundCgst + cn.refundSgst) / cn.refundTaxable) * 100)
            : 5);

    cnTaxable = round2(cnTaxable + cn.refundTaxable);
    cnCgst = round2(cnCgst + cn.refundCgst);
    cnSgst = round2(cnSgst + cn.refundSgst);
    cnTotal = round2(cnTotal + cn.refundTotal);

    if (buyerGstin) {
      cdnrRows.push({
        gstin: buyerGstin,
        company: orig?.b2bCompany || orig?.customerName || "Corporate Guest",
        creditNoteNumber: cn.creditNoteNumber,
        creditNoteDateIso: cn.createdAt,
        originalInvoiceNumber: cn.originalInvoiceNumber,
        originalInvoiceDateIso: orig?.settledAt || cn.createdAt,
        placeOfSupply,
        noteType: "C",
        reason: cn.reason || "Order Refund",
        rate: inferredRate,
        taxableValue: round2(cn.refundTaxable),
        igst: 0,
        cgst: round2(cn.refundCgst),
        sgst: round2(cn.refundSgst),
        cess: 0,
        noteValue: round2(cn.refundTotal),
      });
      deductCreditNoteFromHsnMap(
        hsnB2bMap,
        resolvedHsn,
        inferredRate,
        cn.refundTaxable,
        cn.refundCgst,
        cn.refundSgst
      );
    } else {
      // B2C credit notes net directly into B2CS (Table 7) and B2C HSN (Table 12)
      const exactB2csKey = `${placeOfSupply}_${inferredRate}`;
      const targetRow =
        b2csMap.get(exactB2csKey) ||
        Array.from(b2csMap.values()).find((r) => Math.abs(r.rate - inferredRate) < 0.01) ||
        Array.from(b2csMap.values())[0];

      if (targetRow) {
        targetRow.creditNoteTaxable = round2(targetRow.creditNoteTaxable + cn.refundTaxable);
        targetRow.taxable = round2(Math.max(0, targetRow.taxable - cn.refundTaxable));
        targetRow.cgst = round2(Math.max(0, targetRow.cgst - cn.refundCgst));
        targetRow.sgst = round2(Math.max(0, targetRow.sgst - cn.refundSgst));
        targetRow.totalGst = round2(targetRow.cgst + targetRow.sgst);
        targetRow.grand = round2(targetRow.taxable + targetRow.totalGst);
      }

      deductCreditNoteFromHsnMap(
        hsnB2cMap,
        resolvedHsn,
        inferredRate,
        cn.refundTaxable,
        cn.refundCgst,
        cn.refundSgst
      );
    }
  }

  const b2csRows = Array.from(b2csMap.values()).sort((a, b) => a.rate - b.rate);
  const hsnB2bRows = Array.from(hsnB2bMap.values()).sort(
    (a, b) => a.hsnCode.localeCompare(b.hsnCode) || a.rate - b.rate
  );
  const hsnB2cRows = Array.from(hsnB2cMap.values()).sort(
    (a, b) => a.hsnCode.localeCompare(b.hsnCode) || a.rate - b.rate
  );

  // 4. Table 13 Documents Issued
  const ascInvs = [...invoices].sort((a, b) => a.invoiceNumber.localeCompare(b.invoiceNumber));
  const fromSerial = ascInvs[0]?.invoiceNumber || "—";
  const toSerial = ascInvs[ascInvs.length - 1]?.invoiceNumber || "—";
  const netIssued = invoices.length;
  const totalIssued = netIssued + cancelledCount;

  const docsIssuedRows: DocsIssuedTable13Row[] = [
    {
      natureOfDocument: "Invoices for outward supply",
      fromSerial,
      toSerial,
      totalNumber: totalIssued,
      cancelled: cancelledCount,
      netIssued,
    },
  ];
  if (creditNotes.length > 0) {
    const ascCns = [...creditNotes].sort((a, b) => a.creditNoteNumber.localeCompare(b.creditNoteNumber));
    docsIssuedRows.push({
      natureOfDocument: "Credit Note",
      fromSerial: ascCns[0]?.creditNoteNumber || "—",
      toSerial: ascCns[ascCns.length - 1]?.creditNoteNumber || "—",
      totalNumber: creditNotes.length,
      cancelled: 0,
      netIssued: creditNotes.length,
    });
  }

  const b2bTaxableRaw = b2bRateRows.reduce((s, r) => s + r.taxableValue, 0);
  const b2bCnTaxable = cdnrRows.reduce((s, r) => s + r.taxableValue, 0);
  const b2bTaxable = round2(Math.max(0, b2bTaxableRaw - b2bCnTaxable));
  const b2csTaxable = round2(b2csRows.reduce((s, r) => s + r.taxable, 0));

  const b2bNetCgst = Math.max(0, b2bRateRows.reduce((s, r) => s + r.cgst, 0) - cdnrRows.reduce((s, r) => s + r.cgst, 0));
  const b2bNetSgst = Math.max(0, b2bRateRows.reduce((s, r) => s + r.sgst, 0) - cdnrRows.reduce((s, r) => s + r.sgst, 0));
  const totalCgst = round2(b2csRows.reduce((s, r) => s + r.cgst, 0) + b2bNetCgst);
  const totalSgst = round2(b2csRows.reduce((s, r) => s + r.sgst, 0) + b2bNetSgst);
  const totalTaxable = round2(b2csTaxable + b2bTaxable);
  const totalGst = round2(totalCgst + totalSgst);
  const totalGrand = round2(Math.max(0, invoices.reduce((s, i) => s + i.grandTotal, 0) - cnTotal));

  return {
    monthLabel,
    periodFp,
    supplierGstin: cleanSupplierGstin,
    placeOfSupply,
    b2bInvoices,
    b2bRateRows,
    b2csRows,
    cdnrRows,
    hsnB2bRows,
    hsnB2cRows,
    docsIssuedRows,
    fromSerial,
    toSerial,
    cancelledCount,
    netIssued,
    totalIssued,
    b2bTaxable,
    b2csTaxable,
    totalTaxable,
    totalCgst,
    totalSgst,
    totalGst,
    totalGrand,
    cnTaxable,
    cnCgst,
    cnSgst,
    cnTotal,
  };
}

function formatGstnDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "01-04-2026";
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear();
  return `${dd}-${mm}-${yyyy}`;
}

/**
 * Serializes monthly GSTR-1 summary into GSTN Offline Utility compatible JSON structure
 * (separating B2B Table 4A, B2CS Table 7, CDNR Table 9B, HSN Table 12 B2B/B2C split, and Table 13).
 */
export function buildGstr1PortalJson(summary: Gstr1SummaryResult): Record<string, any> {
  const posCode = resolveStateCodeFromGstin(summary.supplierGstin);

  // Group Table 4A rows by receiver GSTIN -> invoice
  const b2bByGstin = new Map<string, Map<string, B2bTable4ARow[]>>();
  for (const row of summary.b2bRateRows) {
    if (!b2bByGstin.has(row.gstin)) b2bByGstin.set(row.gstin, new Map());
    const invMap = b2bByGstin.get(row.gstin)!;
    if (!invMap.has(row.invoiceNumber)) invMap.set(row.invoiceNumber, []);
    invMap.get(row.invoiceNumber)!.push(row);
  }

  const b2b = Array.from(b2bByGstin.entries()).map(([ctin, invMap]) => ({
    ctin,
    inv: Array.from(invMap.entries()).map(([inum, items]) => ({
      inum,
      idt: formatGstnDate(items[0].invoiceDateIso),
      val: round2(items[0].invoiceValue),
      pos: posCode,
      rchrg: "N",
      inv_typ: "R",
      itms: items.map((it, idx) => ({
        num: Number(`${it.rate * 100 || 0}${idx + 1}`),
        itm_det: {
          txval: round2(it.taxableValue),
          rt: it.rate,
          camt: round2(it.cgst),
          samt: round2(it.sgst),
          iamt: 0,
          csamt: 0,
        },
      })),
    })),
  }));

  const b2cs = summary.b2csRows.map((r) => ({
    sply_ty: "INTRA",
    rt: r.rate,
    typ: "OE",
    pos: posCode,
    txval: round2(r.taxable),
    camt: round2(r.cgst),
    samt: round2(r.sgst),
    iamt: 0,
    csamt: 0,
  }));

  const cdnrByGstin = new Map<string, CdnrTable9BRow[]>();
  for (const cn of summary.cdnrRows) {
    if (!cdnrByGstin.has(cn.gstin)) cdnrByGstin.set(cn.gstin, []);
    cdnrByGstin.get(cn.gstin)!.push(cn);
  }

  const cdnr = Array.from(cdnrByGstin.entries()).map(([ctin, notes]) => ({
    ctin,
    nt: notes.map((n) => ({
      nt_num: n.creditNoteNumber,
      nt_dt: formatGstnDate(n.creditNoteDateIso),
      ntty: "C",
      val: round2(n.noteValue),
      pos: posCode,
      rchrg: "N",
      itms: [
        {
          num: 1,
          itm_det: {
            txval: round2(n.taxableValue),
            rt: n.rate,
            camt: round2(n.cgst),
            samt: round2(n.sgst),
            iamt: 0,
            csamt: 0,
          },
        },
      ],
    })),
  }));

  const mapHsnList = (rows: HsnTable12Row[]) =>
    rows.map((r, idx) => ({
      num: idx + 1,
      hsn_sc: r.hsnCode,
      desc: r.description,
      uqc: r.uqc,
      qty: Number(r.totalQty.toFixed(2)),
      val: round2(r.totalValue),
      txval: round2(r.taxableValue),
      rt: r.rate,
      iamt: round2(r.igst),
      camt: round2(r.cgst),
      samt: round2(r.sgst),
      csamt: round2(r.cess),
    }));

  const doc_issue = {
    doc_det: summary.docsIssuedRows.map((d, idx) => ({
      doc_num: idx + 1,
      docs: [
        {
          num: 1,
          from: d.fromSerial,
          to: d.toSerial,
          totnum: d.totalNumber,
          cancel: d.cancelled,
          net_issue: d.netIssued,
        },
      ],
    })),
  };

  return {
    gstin: summary.supplierGstin || "UNREGISTERED",
    fp: summary.periodFp,
    version: "GST3.1.6",
    hash: "hash",
    b2b,
    b2cs,
    cdnr,
    hsn: {
      hsn_b2b: mapHsnList(summary.hsnB2bRows),
      hsn_b2c: mapHsnList(summary.hsnB2cRows),
    },
    doc_issue,
  };
}
