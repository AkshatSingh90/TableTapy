import type { Gstr1SummaryResult } from "./gstr1Engine";

export interface GstinValidationResult {
  normalized: string;
  isEmpty: boolean;
  isFormatValid: boolean;
  isChecksumValid: boolean;
  errorMessage: string;
  checksumWarning: string;
}

const GSTIN_CHARSET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const GSTIN_FORMAT_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/**
 * Computes the official Indian GSTIN 15th check digit using weighted Mod-36 Luhn-like checksum.
 */
export function computeGstinCheckDigit(first14: string): string | null {
  if (!/^[0-9A-Z]{14}$/.test(first14)) return null;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const codePoint = GSTIN_CHARSET.indexOf(first14[i]);
    if (codePoint < 0) return null;
    const factor = i % 2 === 0 ? 1 : 2;
    const product = codePoint * factor;
    const quotient = Math.floor(product / 36);
    const remainder = product % 36;
    sum += quotient + remainder;
  }
  const checkCodePoint = (36 - (sum % 36)) % 36;
  return GSTIN_CHARSET[checkCodePoint] ?? null;
}

/**
 * Validates Indian 15-character GSTIN format, state code range, and Mod-36 check digit.
 */
export function validateGstin(rawGstin?: string | null): GstinValidationResult {
  const normalized = String(rawGstin || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");

  if (!normalized) {
    return {
      normalized: "",
      isEmpty: true,
      isFormatValid: false,
      isChecksumValid: false,
      errorMessage: "",
      checksumWarning: "",
    };
  }

  if (normalized.length !== 15) {
    return {
      normalized,
      isEmpty: false,
      isFormatValid: false,
      isChecksumValid: false,
      errorMessage: `GSTIN must be 15 characters (${normalized.length}/15 entered).`,
      checksumWarning: "",
    };
  }

  const stateNum = Number(normalized.slice(0, 2));
  const validState = (stateNum >= 1 && stateNum <= 38) || (stateNum >= 97 && stateNum <= 99);
  if (!validState || !GSTIN_FORMAT_REGEX.test(normalized)) {
    return {
      normalized,
      isEmpty: false,
      isFormatValid: false,
      isChecksumValid: false,
      errorMessage: "Invalid GSTIN format (example: 29AAACB1234C1Z9).",
      checksumWarning: "",
    };
  }

  const expectedCheck = computeGstinCheckDigit(normalized.slice(0, 14));
  const isChecksumValid = expectedCheck === normalized[14];

  return {
    normalized,
    isEmpty: false,
    isFormatValid: true,
    isChecksumValid,
    errorMessage: "",
    checksumWarning: isChecksumValid
      ? ""
      : "15th check digit mismatch — double check for a typo before filing.",
  };
}

const B2B_TAG_BRACKETED_REGEX = /\[B2B_GSTIN:([A-Z0-9]{15})(?:\|COMPANY:([^|\]\n]*))?\]/gi;
const B2B_TAG_LEGACY_REGEX = /B2B_GSTIN:([A-Z0-9]{15})(?:\|COMPANY:([^|\[\]\n]+))?\|?/gi;

export function extractB2BFromOrder(ord: any): { gstin: string; company: string } {
  if (ord?.customer_gstin || ord?.buyer_gstin) {
    const clean = String(ord.customer_gstin || ord.buyer_gstin).trim().toUpperCase();
    return {
      gstin: clean,
      company: String(ord?.customer_company || ord?.b2b_company || "").trim(),
    };
  }
  const note = String(ord?.note || "");
  if (!note) return { gstin: "", company: "" };

  const bracketed = /\[B2B_GSTIN:([A-Z0-9]{15})(?:\|COMPANY:([^|\]\n]*))?\]/i.exec(note);
  if (bracketed) {
    return {
      gstin: bracketed[1].toUpperCase(),
      company: (bracketed[2] || "").trim(),
    };
  }

  const legacy = /B2B_GSTIN:([A-Z0-9]{15})(?:\|COMPANY:([^|\[\]\n]+))?/i.exec(note);
  if (legacy) {
    return {
      gstin: legacy[1].toUpperCase(),
      company: (legacy[2] || "").trim(),
    };
  }
  return { gstin: "", company: "" };
}

export function stripB2BNoteTag(note?: string | null): string {
  if (!note) return "";
  return note
    .replace(B2B_TAG_BRACKETED_REGEX, " ")
    .replace(B2B_TAG_LEGACY_REGEX, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function formatB2BNoteTag(gstin?: string | null, company?: string | null): string {
  const cleanGstin = validateGstin(gstin).normalized;
  if (cleanGstin.length !== 15) return "";
  const cleanCompany = String(company || "")
    .replace(/[|\[\]\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleanCompany
    ? `[B2B_GSTIN:${cleanGstin}|COMPANY:${cleanCompany}]`
    : `[B2B_GSTIN:${cleanGstin}]`;
}

export function upsertB2BInNote(
  existingNote: string | null | undefined,
  gstin?: string | null,
  company?: string | null
): string {
  const base = stripB2BNoteTag(existingNote);
  const tag = formatB2BNoteTag(gstin, company);
  return [base, tag].filter(Boolean).join(" ").trim();
}

export interface CompositionQuarterRange {
  fyLabel: string;
  quarterIndex: 1 | 2 | 3 | 4;
  quarterLabel: string;
  startDate: Date;
  endDate: Date;
  dueDateLabel: string;
  smsPeriodCode: string; // MMYYYY of quarter ending month
}

/**
 * Resolves Indian GST Financial Year Quarter (Q1 Apr-Jun .. Q4 Jan-Mar) for CMP-08 filing.
 */
export function resolveCompositionQuarterRange(gstMonth: string): CompositionQuarterRange {
  const [yrRaw, moRaw] = (gstMonth || new Date().toISOString().slice(0, 7)).split("-");
  const year = Number(yrRaw) || new Date().getFullYear();
  const month1Based = Math.max(1, Math.min(12, Number(moRaw) || 1));

  let quarterIndex: 1 | 2 | 3 | 4;
  let startYear = year;
  let startMonthIdx = 0; // 0-based
  let endYear = year;
  let endMonthIdx = 0;
  let dueDateLabel = "";

  if (month1Based >= 4 && month1Based <= 6) {
    quarterIndex = 1;
    startMonthIdx = 3; // Apr
    endMonthIdx = 5; // Jun
    dueDateLabel = `18 Jul ${year}`;
  } else if (month1Based >= 7 && month1Based <= 9) {
    quarterIndex = 2;
    startMonthIdx = 6; // Jul
    endMonthIdx = 8; // Sep
    dueDateLabel = `18 Oct ${year}`;
  } else if (month1Based >= 10 && month1Based <= 12) {
    quarterIndex = 3;
    startMonthIdx = 9; // Oct
    endMonthIdx = 11; // Dec
    dueDateLabel = `18 Jan ${year + 1}`;
  } else {
    quarterIndex = 4;
    startYear = year - 1;
    startMonthIdx = 0; // Jan (calendar `year`)
    endMonthIdx = 2; // Mar
    dueDateLabel = `18 Apr ${year}`;
  }

  const fyStartYear = month1Based >= 4 ? year : startYear;
  const fyLabel = `FY ${String(fyStartYear).slice(2)}-${String(fyStartYear + 1).slice(2)}`;
  const startDate = new Date(month1Based >= 4 ? year : endYear, startMonthIdx, 1, 0, 0, 0, 0);
  const endDate = new Date(endYear, endMonthIdx + 1, 0, 23, 59, 59, 999);
  const smsPeriodCode = `${String(endMonthIdx + 1).padStart(2, "0")}${endYear}`;
  const quarterNames: Record<1 | 2 | 3 | 4, string> = {
    1: `Q1 Apr–Jun ${endYear}`,
    2: `Q2 Jul–Sep ${endYear}`,
    3: `Q3 Oct–Dec ${endYear}`,
    4: `Q4 Jan–Mar ${endYear}`,
  };

  return {
    fyLabel,
    quarterIndex,
    quarterLabel: quarterNames[quarterIndex],
    startDate,
    endDate,
    dueDateLabel,
    smsPeriodCode,
  };
}

export interface Cmp08QuarterlySummary {
  quarter: CompositionQuarterRange;
  invoiceCount: number;
  creditNoteCount: number;
  grossSales: number;
  creditNoteTotal: number;
  netTurnover: number;
  compositionRate: number;
  cgstPayable: number;
  sgstPayable: number;
  totalPayable: number;
  nilSmsCommand: string;
}

const round2 = (n: number): number => Math.round((Number(n) || 0) * 100) / 100;

export function buildQuarterlyCmp08Summary(params: {
  gstMonth: string;
  supplierGstin: string;
  invoices: Array<{ settledAt: string; grandTotal: number }>;
  creditNotes?: Array<{ createdAt: string; refundTotal: number }>;
  compositionRate?: number;
}): Cmp08QuarterlySummary {
  const { gstMonth, supplierGstin, invoices, creditNotes = [], compositionRate = 5 } = params;
  const quarter = resolveCompositionQuarterRange(gstMonth);

  const qInvoices = invoices.filter((inv) => {
    const d = new Date(inv.settledAt);
    return !Number.isNaN(d.getTime()) && d >= quarter.startDate && d <= quarter.endDate;
  });
  const qCreditNotes = creditNotes.filter((cn) => {
    const d = new Date(cn.createdAt);
    return !Number.isNaN(d.getTime()) && d >= quarter.startDate && d <= quarter.endDate;
  });

  const grossSales = round2(qInvoices.reduce((s, i) => s + (Number(i.grandTotal) || 0), 0));
  const creditNoteTotal = round2(qCreditNotes.reduce((s, c) => s + (Number(c.refundTotal) || 0), 0));
  const netTurnover = round2(Math.max(0, grossSales - creditNoteTotal));
  const halfRate = compositionRate / 2;
  const cgstPayable = round2((netTurnover * halfRate) / 100);
  const sgstPayable = round2((netTurnover * halfRate) / 100);
  const totalPayable = round2(cgstPayable + sgstPayable);
  const gstinDisplay = validateGstin(supplierGstin).normalized || "<YOUR_15_DIGIT_GSTIN>";

  return {
    quarter,
    invoiceCount: qInvoices.length,
    creditNoteCount: qCreditNotes.length,
    grossSales,
    creditNoteTotal,
    netTurnover,
    compositionRate,
    cgstPayable,
    sgstPayable,
    totalPayable,
    nilSmsCommand: `NIL C8 ${gstinDisplay} ${quarter.smsPeriodCode}`,
  };
}

export interface SoloGstMonthGuide {
  periodMmYyyy: string;
  gstr1DueDate: string;
  gstr3bDueDate: string;
  nilGstr1Sms: string;
  nilGstr3bSms: string;
  table31aTaxable: number;
  table31aCgst: number;
  table31aSgst: number;
  challanTotalPayable: number;
  isZeroSales: boolean;
}

export function buildSoloRegularGstGuide(params: {
  gstMonth: string;
  supplierGstin: string;
  summary: Gstr1SummaryResult;
}): SoloGstMonthGuide {
  const { gstMonth, supplierGstin, summary } = params;
  const [yrRaw, moRaw] = (gstMonth || new Date().toISOString().slice(0, 7)).split("-");
  const year = Number(yrRaw) || new Date().getFullYear();
  const month1Based = Math.max(1, Math.min(12, Number(moRaw) || 1));

  const nextMonthYear = month1Based === 12 ? year + 1 : year;
  const nextMonth1Based = month1Based === 12 ? 1 : month1Based + 1;
  const nextMonthShort = new Date(nextMonthYear, nextMonth1Based - 1, 1).toLocaleDateString("en-IN", {
    month: "short",
    year: "numeric",
  });

  const periodMmYyyy = summary.periodFp || `${String(month1Based).padStart(2, "0")}${year}`;
  const gstinDisplay = validateGstin(supplierGstin).normalized || "<YOUR_15_DIGIT_GSTIN>";

  return {
    periodMmYyyy,
    gstr1DueDate: `11 ${nextMonthShort}`,
    gstr3bDueDate: `20 ${nextMonthShort}`,
    nilGstr1Sms: `NIL R1 ${gstinDisplay} ${periodMmYyyy}`,
    nilGstr3bSms: `NIL 3B ${gstinDisplay} ${periodMmYyyy}`,
    table31aTaxable: summary.totalTaxable,
    table31aCgst: summary.totalCgst,
    table31aSgst: summary.totalSgst,
    challanTotalPayable: summary.totalGst,
    isZeroSales: summary.netIssued === 0 && summary.totalTaxable === 0,
  };
}
