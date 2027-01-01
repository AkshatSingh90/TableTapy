import { calculateMixedBillTaxes, getFinancialYearLabel, TaxSettings, TaxSlabBreakdown } from "./tax";
import { isFreeRewardCartEntry } from "./promotionsEngine";

export interface IssuedInvoiceRow {
  id?: string;
  restaurant_id: string;
  order_id: string;
  invoice_number: string;
  financial_year: string;
  sequence_number: number;
  invoice_date: string;
  table_no?: string;
  channel: "DINE_IN" | "TAKEAWAY";
  customer_name?: string;
  customer_phone?: string;
  buyer_gstin?: string;
  payment_method: string;
  subtotal: number;
  discount_amount: number;
  service_charge: number;
  packaging_amount: number;
  taxable_amount: number;
  cgst_amount: number;
  sgst_amount: number;
  alcohol_vat: number;
  round_off: number;
  grand_total: number;
  tax_slabs_json?: TaxSlabBreakdown[];
  items_json?: any[];
  status?: string;
  created_at?: string;
}

export interface CreditNoteRow {
  id: string;
  restaurant_id: string;
  invoice_id?: string | null;
  order_id: string;
  original_invoice_number: string;
  credit_note_number: string;
  financial_year: string;
  reason: string;
  refund_method: string;
  refund_taxable: number;
  refund_cgst: number;
  refund_sgst: number;
  refund_total: number;
  items_json?: any[];
  issued_by?: string;
  created_at: string;
}

const LOCAL_CREDIT_NOTES_PREFIX = "tabletapy_credit_notes_v1_";
const LOCAL_INVOICES_PREFIX = "tabletapy_issued_invoices_v1_";

export function readLocalCreditNotes(restaurantId: string): CreditNoteRow[] {
  if (typeof window === "undefined" || !restaurantId) return [];
  try {
    const raw = localStorage.getItem(`${LOCAL_CREDIT_NOTES_PREFIX}${restaurantId}`);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function saveLocalCreditNote(restaurantId: string, note: CreditNoteRow) {
  if (typeof window === "undefined" || !restaurantId) return;
  try {
    const existing = readLocalCreditNotes(restaurantId).filter((n) => n.id !== note.id);
    localStorage.setItem(
      `${LOCAL_CREDIT_NOTES_PREFIX}${restaurantId}`,
      JSON.stringify([note, ...existing].slice(0, 500))
    );
  } catch {}
}

export function readLocalIssuedInvoices(restaurantId: string): IssuedInvoiceRow[] {
  if (typeof window === "undefined" || !restaurantId) return [];
  try {
    const raw = localStorage.getItem(`${LOCAL_INVOICES_PREFIX}${restaurantId}`);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveLocalIssuedInvoice(restaurantId: string, inv: IssuedInvoiceRow) {
  if (typeof window === "undefined" || !restaurantId) return;
  try {
    const existing = readLocalIssuedInvoices(restaurantId).filter((x) => x.order_id !== inv.order_id);
    localStorage.setItem(
      `${LOCAL_INVOICES_PREFIX}${restaurantId}`,
      JSON.stringify([inv, ...existing].slice(0, 1000))
    );
  } catch {}
}

/**
 * Fetches paginated `orders` rows without capping silently at 600 or 3000.
 */
export async function fetchAllSettledOrders(
  supabase: any,
  restaurantId: string,
  maxRows: number = 10000
): Promise<any[]> {
  const pageSize = 1000;
  const allRows: any[] = [];
  let offset = 0;

  while (allRows.length < maxRows) {
    const { data, error } = await supabase
      .from("orders")
      .select("*")
      .eq("restaurant_id", restaurantId)
      .order("created_at", { ascending: false })
      .range(offset, offset + pageSize - 1);

    if (error || !data || data.length === 0) break;
    allRows.push(...data);
    if (data.length < pageSize) break;
    offset += pageSize;
  }

  return allRows;
}

/**
 * Persists an immutable invoice row in Supabase `invoices` table (with local fallback
 * if `supabase_enterprise_v2.sql` has not been executed yet).
 */
export async function persistImmutableInvoice(params: {
  supabase: any;
  restaurantId: string;
  orderId: string;
  tableNo?: string;
  channel: "DINE_IN" | "TAKEAWAY";
  customerName?: string;
  customerPhone?: string;
  buyerGstin?: string;
  paymentMethod: string;
  items: any[];
  discountAmount?: number;
  packagingAmount?: number;
  settings: TaxSettings;
}): Promise<IssuedInvoiceRow | null> {
  const {
    supabase,
    restaurantId,
    orderId,
    tableNo,
    channel,
    customerName,
    customerPhone,
    buyerGstin,
    paymentMethod,
    items,
    discountAmount = 0,
    packagingAmount = 0,
    settings,
  } = params;

  if (!restaurantId || !orderId) return null;

  const fy = getFinancialYearLabel(new Date());
  const taxableItems = (items || [])
    .filter((it: any) => it && !(it?.isVoided || it?.is_voided || it?.voided))
    .map((it: any) => ({
      name: String(it.name || it.item?.name || "Item"),
      quantity: Math.max(1, Number(it.quantity || 1)),
      unitPrice: isFreeRewardCartEntry(it)
        ? 0
        : Math.max(0, Number(it.price ?? it.item?.basePrice ?? 0)),
      gstRate: it.gstRate ?? it.item?.gstRate ?? null,
      hsnCode: it.hsnCode ?? it.item?.hsnCode ?? "996331",
      isAlcohol: Boolean(it.isAlcohol),
    }));

  const calc = calculateMixedBillTaxes({
    items: taxableItems,
    discountAmount,
    packagingAmount,
    isDineIn: channel === "DINE_IN",
    settings,
  });

  // Determine next sequence safely
  let nextSeq = 1;
  try {
    const { data: latest } = await supabase
      .from("invoices")
      .select("sequence_number")
      .eq("restaurant_id", restaurantId)
      .eq("financial_year", fy)
      .order("sequence_number", { ascending: false })
      .limit(1);

    if (latest && latest.length > 0) {
      nextSeq = Number(latest[0].sequence_number || 0) + 1;
    } else {
      const locals = readLocalIssuedInvoices(restaurantId).filter((x) => x.financial_year === fy);
      if (locals.length > 0) {
        nextSeq = Math.max(...locals.map((l) => l.sequence_number || 0)) + 1;
      }
    }
  } catch {
    const locals = readLocalIssuedInvoices(restaurantId).filter((x) => x.financial_year === fy);
    if (locals.length > 0) {
      nextSeq = Math.max(...locals.map((l) => l.sequence_number || 0)) + 1;
    }
  }

  const invoiceNumber = `TT/${fy}/${String(nextSeq).padStart(4, "0")}`;
  const row: IssuedInvoiceRow = {
    restaurant_id: restaurantId,
    order_id: orderId,
    invoice_number: invoiceNumber,
    financial_year: fy,
    sequence_number: nextSeq,
    invoice_date: new Date().toISOString().slice(0, 10),
    table_no: tableNo || "Counter",
    channel,
    customer_name: customerName || "Walk-in Guest",
    customer_phone: customerPhone || "",
    buyer_gstin: buyerGstin || "",
    payment_method: paymentMethod || "UPI",
    subtotal: calc.subtotal,
    discount_amount: calc.discountAmount,
    service_charge: calc.serviceChargeAmount,
    packaging_amount: calc.packagingAmount,
    taxable_amount: calc.taxableAmount,
    cgst_amount: calc.cgstAmount,
    sgst_amount: calc.sgstAmount,
    alcohol_vat: calc.alcoholVatAmount,
    round_off: calc.roundOff,
    grand_total: calc.grandTotal,
    tax_slabs_json: calc.slabs,
    items_json: items || [],
    status: "ISSUED",
    created_at: new Date().toISOString(),
  };

  saveLocalIssuedInvoice(restaurantId, row);

  try {
    const { data, error } = await supabase.from("invoices").insert(row).select().single();
    if (!error && data) return data as IssuedInvoiceRow;
  } catch {}

  return row;
}

export async function fetchInvoicesAndCreditNotes(
  supabase: any,
  restaurantId: string
): Promise<{
  serverInvoices: IssuedInvoiceRow[];
  creditNotes: CreditNoteRow[];
}> {
  let serverInvoices: IssuedInvoiceRow[] = [];
  let creditNotes: CreditNoteRow[] = readLocalCreditNotes(restaurantId);

  try {
    const { data: invRows, error } = await supabase
      .from("invoices")
      .select("*")
      .eq("restaurant_id", restaurantId)
      .order("created_at", { ascending: false })
      .limit(5000);
    if (!error && Array.isArray(invRows)) {
      serverInvoices = invRows as IssuedInvoiceRow[];
    }
  } catch {}

  if (serverInvoices.length === 0) {
    serverInvoices = readLocalIssuedInvoices(restaurantId);
  }

  try {
    const { data: cnRows, error: cnErr } = await supabase
      .from("credit_notes")
      .select("*")
      .eq("restaurant_id", restaurantId)
      .order("created_at", { ascending: false })
      .limit(2000);
    if (!cnErr && Array.isArray(cnRows)) {
      const mergedMap = new Map<string, CreditNoteRow>();
      for (const cn of [...cnRows, ...creditNotes]) {
        if (cn?.credit_note_number) mergedMap.set(cn.credit_note_number, cn as CreditNoteRow);
      }
      creditNotes = Array.from(mergedMap.values()).sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      );
    }
  } catch {}

  return { serverInvoices, creditNotes };
}
