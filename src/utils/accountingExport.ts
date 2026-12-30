/**
 * Accounting & CA Integration Exports:
 * - TallyPrime Sales & Credit Note XML Vouchers (importable via Gateway of Tally -> Import Vouchers)
 * - Zoho Books Invoice & Credit Note CSV format
 * - Owner EOD Summary Digest formatter
 */

export interface AccountingInvoiceRecord {
  invoiceNumber: string;
  dateIso: string;
  customerName: string;
  buyerGstin?: string;
  hsnCode?: string;
  paymentMethod: string;
  subtotal: number;
  discountAmount: number;
  taxableAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  roundOff: number;
  grandTotal: number;
  isCreditNote?: boolean;
  reason?: string;
}

function escapeXml(str: string): string {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function formatTallyDate(dateIso: string): string {
  const d = new Date(dateIso);
  if (Number.isNaN(d.getTime())) return "20260401";
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}${m}${day}`;
}

export function buildTallyPrimeXml(params: {
  companyName: string;
  records: AccountingInvoiceRecord[];
}): string {
  const { companyName, records } = params;
  const messages = records
    .map((rec) => {
      const tallyDate = formatTallyDate(rec.dateIso);
      const vchType = rec.isCreditNote ? "Credit Note" : "Sales";
      const partyLedger =
        rec.buyerGstin && rec.customerName
          ? `${rec.customerName} (${rec.buyerGstin})`
          : rec.paymentMethod === "CASH"
            ? "Cash"
            : rec.paymentMethod === "CARD"
              ? "Card Receivable"
              : "UPI / Bank Settlement";

      const narration = rec.isCreditNote
        ? `TableTapy GST Credit Note ${rec.invoiceNumber} (${rec.reason || "Refund"})`
        : `TableTapy Tax Invoice ${rec.invoiceNumber} · Mode: ${rec.paymentMethod}`;

      // Tally sign convention: Debit negative, Credit positive
      const partySign = rec.isCreditNote ? "" : "-";
      const salesSign = rec.isCreditNote ? "-" : "";

      return `    <TALLYMESSAGE xmlns:UDF="TallyUDF">
      <VOUCHER VCHTYPE="${vchType}" ACTION="Create">
        <DATE>${tallyDate}</DATE>
        <VOUCHERTYPENAME>${vchType}</VOUCHERTYPENAME>
        <VOUCHERNUMBER>${escapeXml(rec.invoiceNumber)}</VOUCHERNUMBER>
        <PARTYLEDGERNAME>${escapeXml(partyLedger)}</PARTYLEDGERNAME>
        <PERSISTEDVIEW>Invoice Voucher View</PERSISTEDVIEW>
        <NARRATION>${escapeXml(narration)}</NARRATION>
        <ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>${escapeXml(partyLedger)}</LEDGERNAME>
          <ISDEEMEDPOSITIVE>${rec.isCreditNote ? "No" : "Yes"}</ISDEEMEDPOSITIVE>
          <AMOUNT>${partySign}${rec.grandTotal.toFixed(2)}</AMOUNT>
        </ALLLEDGERENTRIES.LIST>
        <ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>Restaurant Sales</LEDGERNAME>
          <ISDEEMEDPOSITIVE>${rec.isCreditNote ? "Yes" : "No"}</ISDEEMEDPOSITIVE>
          <AMOUNT>${salesSign}${rec.taxableAmount.toFixed(2)}</AMOUNT>
        </ALLLEDGERENTRIES.LIST>${
          rec.cgstAmount > 0
            ? `
        <ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>Output CGST</LEDGERNAME>
          <ISDEEMEDPOSITIVE>${rec.isCreditNote ? "Yes" : "No"}</ISDEEMEDPOSITIVE>
          <AMOUNT>${salesSign}${rec.cgstAmount.toFixed(2)}</AMOUNT>
        </ALLLEDGERENTRIES.LIST>`
            : ""
        }${
          rec.sgstAmount > 0
            ? `
        <ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>Output SGST</LEDGERNAME>
          <ISDEEMEDPOSITIVE>${rec.isCreditNote ? "Yes" : "No"}</ISDEEMEDPOSITIVE>
          <AMOUNT>${salesSign}${rec.sgstAmount.toFixed(2)}</AMOUNT>
        </ALLLEDGERENTRIES.LIST>`
            : ""
        }
      </VOUCHER>
    </TALLYMESSAGE>`;
    })
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Import Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>Vouchers</REPORTNAME>
        <STATICVARIABLES>
          <SVCURRENTCOMPANY>${escapeXml(companyName || "TableTapy Restaurant")}</SVCURRENTCOMPANY>
        </STATICVARIABLES>
      </REQUESTDESC>
      <REQUESTDATA>
${messages}
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;
}

export function buildZohoBooksCsv(records: AccountingInvoiceRecord[]): string {
  const esc = (v: string | number) => {
    const str = String(v ?? "");
    return /[,"\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
  };
  const header = [
    "Invoice Date",
    "Invoice Number",
    "Type",
    "Customer Name",
    "Customer GSTIN",
    "Payment Mode",
    "SAC/HSN",
    "Taxable Amount",
    "CGST",
    "SGST",
    "Round Off",
    "Total",
  ].join(",");

  const rows = records.map((r) =>
    [
      esc(r.dateIso.slice(0, 10)),
      esc(r.invoiceNumber),
      esc(r.isCreditNote ? "Credit Note" : "Tax Invoice"),
      esc(r.customerName || "Walk-in Guest"),
      esc(r.buyerGstin || ""),
      esc(r.paymentMethod),
      esc(r.hsnCode || "996331"),
      r.isCreditNote ? -r.taxableAmount.toFixed(2) : r.taxableAmount.toFixed(2),
      r.isCreditNote ? -r.cgstAmount.toFixed(2) : r.cgstAmount.toFixed(2),
      r.isCreditNote ? -r.sgstAmount.toFixed(2) : r.sgstAmount.toFixed(2),
      r.roundOff.toFixed(2),
      r.isCreditNote ? -r.grandTotal.toFixed(2) : r.grandTotal.toFixed(2),
    ].join(",")
  );
  return [header, ...rows].join("\n");
}

export function buildOwnerEodDigestText(params: {
  restaurantName: string;
  dateLabel: string;
  grossSales: number;
  creditNotesTotal: number;
  netSales: number;
  ordersCount: number;
  upiTotal: number;
  cashTotal: number;
  cardTotal: number;
  totalGst: number;
  voidCount: number;
  wastageCost?: number;
}): string {
  return [
    `*${params.restaurantName} — EOD Summary (${params.dateLabel})*`,
    `Orders Settled: ${params.ordersCount}`,
    `Gross Sales: ₹${Math.round(params.grossSales).toLocaleString("en-IN")}`,
    params.creditNotesTotal > 0
      ? `Credit Notes / Refunds: -₹${Math.round(params.creditNotesTotal).toLocaleString("en-IN")}`
      : null,
    `Net Sales: *₹${Math.round(params.netSales).toLocaleString("en-IN")}* (GST: ₹${params.totalGst.toFixed(2)})`,
    `Tender Split -> UPI: ₹${Math.round(params.upiTotal)} | Cash: ₹${Math.round(params.cashTotal)} | Card: ₹${Math.round(params.cardTotal)}`,
    `Audit Watch -> Voids/Cancels: ${params.voidCount}${
      params.wastageCost ? ` | Stock Wastage: ₹${Math.round(params.wastageCost)}` : ""
    }`,
  ]
    .filter(Boolean)
    .join("\n");
}
