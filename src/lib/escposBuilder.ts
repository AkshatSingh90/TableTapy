import { ThermalPrintChitData } from './thermalPrinterBridge';

/**
 * Encodes text string to ASCII / UTF-8 byte array for thermal ESC/POS printers
 */
function textBytes(str: string): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code <= 127) {
      bytes.push(code);
    } else {
      const ch = str[i];
      if (ch === '₹') {
        bytes.push(0x52, 0x73, 0x2E, 0x20); // "Rs. "
      } else if (ch === '—' || ch === '–' || ch === '−') {
        bytes.push(0x2D); // '-'
      } else if (ch === '•' || ch === '·') {
        bytes.push(0x2A); // '*'
      } else if (ch === '×') {
        bytes.push(0x78); // 'x'
      } else if (ch === '’' || ch === '‘') {
        bytes.push(0x27); // '\''
      } else if (ch === '“' || ch === '”') {
        bytes.push(0x22); // '"'
      } else {
        bytes.push(0x3F); // '?'
      }
    }
  }
  return bytes;
}

export function buildEscposBinaryBuffer(chit: ThermalPrintChitData): Buffer {
  const bytes: number[] = [];

  // 1. ESC @ -> Initialize printer
  bytes.push(0x1B, 0x40);

  const isKot = chit.type === 'KOT';
  const isZReport = chit.type === 'Z_REPORT';
  const is58mm = (chit.paperWidth || '80MM').toUpperCase() === '58MM';
  const dashLine = is58mm
    ? "--------------------------------\n"
    : "------------------------------------------\n";
  const eqLine = is58mm
    ? "================================\n"
    : "==========================================\n";

  if (isZReport) {
    bytes.push(0x1B, 0x61, 0x01); // Center
    bytes.push(0x1B, 0x45, 0x01);
    bytes.push(0x1D, 0x21, 0x01);
    bytes.push(...textBytes(`${(chit.restaurantName || 'RESTAURANT').toUpperCase()}\n`));
    bytes.push(0x1D, 0x21, 0x00);
    bytes.push(...textBytes(`${chit.title || 'SHIFT Z-REPORT'}\n`));
    bytes.push(0x1B, 0x45, 0x00);

    bytes.push(0x1B, 0x61, 0x00); // Left
    bytes.push(...textBytes(dashLine));
    if (chit.serverName) bytes.push(...textBytes(`Staff: ${chit.serverName}\n`));
    if (chit.timestamp) bytes.push(...textBytes(`Printed: ${chit.timestamp}\n`));
    bytes.push(...textBytes(eqLine));

    const totalCols = is58mm ? 32 : 42;
    for (const line of chit.reportLines || []) {
      const left = String(line.label || '').slice(0, totalCols - 12);
      const right = String(line.value || '');
      if (!left && !right) {
        bytes.push(...textBytes(dashLine));
        continue;
      }
      const gap = Math.max(1, totalCols - left.length - right.length);
      if (line.bold) bytes.push(0x1B, 0x45, 0x01);
      bytes.push(...textBytes(`${left}${' '.repeat(gap)}${right}\n`));
      if (line.bold) bytes.push(0x1B, 0x45, 0x00);
    }

    bytes.push(...textBytes(eqLine));
    bytes.push(0x1B, 0x61, 0x01);
    if (chit.footerMessage) bytes.push(...textBytes(`${chit.footerMessage}\n`));
    bytes.push(...textBytes("Powered by TableTapy\n\n\n\n"));
    bytes.push(0x1D, 0x56, 0x41, 0x00); // Cut
    if (chit.kickDrawer) {
      bytes.push(0x1B, 0x70, 0x00, 0x19, 0xFA);
    }
    return Buffer.from(bytes);
  }

  if (isKot) {
    // ─────────────────────────────────────────────────────────────
    // KITCHEN ORDER TICKET (KOT) LAYOUT (HIGH VISIBILITY FOR CHEF)
    // ─────────────────────────────────────────────────────────────
    const kotTitle = (chit.title || '').trim() || '*** KITCHEN ORDER (KOT) ***';

    // Center Align (ESC a 1)
    bytes.push(0x1B, 0x61, 0x01);
    bytes.push(0x1B, 0x45, 0x01); // Bold ON
    bytes.push(0x1D, 0x21, 0x01); // Double height (fits cleanly on 80mm & 58mm)
    bytes.push(...textBytes(`${kotTitle}\n`));
    bytes.push(0x1D, 0x21, 0x00); // Normal size
    bytes.push(0x1B, 0x45, 0x00); // Bold OFF

    // Left Align (ESC a 0)
    bytes.push(0x1B, 0x61, 0x00);
    bytes.push(...textBytes(dashLine));

    // Table or Takeaway Token (Double Size + Bold)
    if (chit.tableName) {
      const cleanTableLabel = chit.orderType === 'TAKEAWAY'
        ? (chit.orderNumber !== undefined ? `TAKEAWAY #${chit.orderNumber}` : chit.tableName.toUpperCase())
        : `TABLE: ${chit.tableName}`;
      bytes.push(0x1B, 0x45, 0x01);
      bytes.push(0x1D, 0x21, 0x11);
      bytes.push(...textBytes(`${cleanTableLabel}\n`));
      bytes.push(0x1D, 0x21, 0x00);
      bytes.push(0x1B, 0x45, 0x00);
    }

    if (chit.orderNumber && chit.orderType !== 'TAKEAWAY') {
      bytes.push(...textBytes(`ROUND / TOKEN: #${chit.orderNumber}\n`));
    }

    if (chit.orderType) {
      bytes.push(...textBytes(`TYPE: ${chit.orderType}\n`));
    }

    if (chit.serverName) {
      bytes.push(...textBytes(`CAPTAIN: ${chit.serverName}\n`));
    }

    if (chit.timestamp) {
      bytes.push(...textBytes(`TIME: ${chit.timestamp}\n`));
    }

    bytes.push(...textBytes(eqLine));
    bytes.push(...textBytes(is58mm ? "ITEM                     QTY   \n" : "ITEM                                QTY   \n"));
    bytes.push(...textBytes(eqLine));

    const kotNameWidth = is58mm ? 24 : 28;
    const kotQtyWidth = is58mm ? 7 : 6;

    for (const item of chit.items || []) {
      const name = (item.name || 'Item').slice(0, kotNameWidth);
      const paddedName = name.padEnd(kotNameWidth, ' ');
      const qtyStr = String(item.quantity || 1).padStart(kotQtyWidth, ' ');

      bytes.push(0x1B, 0x45, 0x01); // Bold ON
      bytes.push(0x1D, 0x21, 0x01); // Double height
      bytes.push(...textBytes(`${paddedName} ${qtyStr}\n`));
      bytes.push(0x1D, 0x21, 0x00);
      bytes.push(0x1B, 0x45, 0x00);

      if (item.variant) {
        bytes.push(...textBytes(`   Variant: ${item.variant}\n`));
      }

      if (item.notes) {
        bytes.push(0x1B, 0x45, 0x01);
        bytes.push(...textBytes(`   >> NOTE: ${item.notes}\n`));
        bytes.push(0x1B, 0x45, 0x00);
      }
    }

    bytes.push(...textBytes(dashLine));
    if (chit.customerName) {
      bytes.push(...textBytes(`Guest: ${chit.customerName}\n`));
    }

    bytes.push(...textBytes("\n\n\n"));
    // Paper Cut (GS V 65 0)
    bytes.push(0x1D, 0x56, 0x41, 0x00);
    // Buzzer / Acoustic Alarm (ESC B 3 2)
    bytes.push(0x1B, 0x42, 0x03, 0x02);

  } else {
    // ─────────────────────────────────────────────────────────────
    // CUSTOMER BILL / RECEIPT / TOKEN LAYOUT
    // ─────────────────────────────────────────────────────────────
    // Center Align (ESC a 1)
    bytes.push(0x1B, 0x61, 0x01);

    // Bold & Double Size Header
    bytes.push(0x1B, 0x45, 0x01);
    bytes.push(0x1D, 0x21, 0x11);
    bytes.push(...textBytes(`${chit.restaurantName || 'TABLETAPY'}\n`));

    // Normal size
    bytes.push(0x1D, 0x21, 0x00);
    bytes.push(0x1B, 0x45, 0x00);

    if (chit.restaurantAddress) {
      bytes.push(...textBytes(`${chit.restaurantAddress}\n`));
    }

    if (chit.restaurantPhone) {
      bytes.push(...textBytes(`Ph: ${chit.restaurantPhone}\n`));
    }

    if (chit.gstin) {
      bytes.push(...textBytes(`GSTIN: ${chit.gstin}\n`));
    }

    if (chit.fssai) {
      bytes.push(...textBytes(`FSSAI: ${chit.fssai}\n`));
    }

    bytes.push(...textBytes(dashLine));

    const isTakeawayOrToken = chit.type === 'TOKEN' || chit.orderType === 'TAKEAWAY';
    const defaultTitle = isTakeawayOrToken
      ? (chit.type === 'BILL' ? (chit.gstin ? 'TAX INVOICE' : 'TAKEAWAY BILL') : 'TAKEAWAY TOKEN')
      : 'TAX INVOICE';
    const title = chit.title || defaultTitle;
    bytes.push(0x1B, 0x45, 0x01);
    bytes.push(...textBytes(`*** ${title} ***\n`));
    bytes.push(0x1B, 0x45, 0x00);

    if (isTakeawayOrToken && (chit.orderNumber !== undefined || chit.tableName)) {
      const rawToken = chit.orderNumber !== undefined
        ? String(chit.orderNumber)
        : String(chit.tableName || '').replace(/takeaway|token|#/gi, '').trim();
      const tokenDisplay = rawToken ? `#${rawToken.replace(/^#+/, '')}` : '';
      if (tokenDisplay) {
        bytes.push(0x1B, 0x45, 0x01);
        bytes.push(0x1D, 0x21, 0x11);
        bytes.push(...textBytes(`TOKEN ${tokenDisplay}\n`));
        bytes.push(0x1D, 0x21, 0x00);
        bytes.push(0x1B, 0x45, 0x00);
      }
    }

    // Left Align
    bytes.push(0x1B, 0x61, 0x00);

    if (isTakeawayOrToken) {
      bytes.push(...textBytes(`Order Type: TAKEAWAY\n`));
    } else if (chit.tableName) {
      bytes.push(0x1B, 0x45, 0x01);
      bytes.push(...textBytes(`TABLE: ${chit.tableName}\n`));
      bytes.push(0x1B, 0x45, 0x00);
    }

    if (!isTakeawayOrToken && chit.orderNumber) {
      bytes.push(...textBytes(`INVOICE: #${chit.orderNumber}\n`));
    }

    if (chit.serverName) {
      bytes.push(...textBytes(`Server: ${chit.serverName}\n`));
    }

    if (chit.timestamp) {
      bytes.push(...textBytes(`Date & Time: ${chit.timestamp}\n`));
    }

    bytes.push(...textBytes(dashLine));
    bytes.push(...textBytes(is58mm ? "ITEM             QTY      AMOUNT\n" : "ITEM                     QTY        AMOUNT\n"));
    bytes.push(...textBytes(dashLine));

    const billNameWidth = is58mm ? 15 : 24;
    const billAmtWidth = is58mm ? 11 : 12;

    for (const item of chit.items || []) {
      const name = (item.name || 'Item').slice(0, billNameWidth);
      const paddedName = name.padEnd(billNameWidth, ' ');
      const qtyStr = String(item.quantity || 1).padStart(4, ' ');
      const totalNum = item.total ?? ((item.price || 0) * (item.quantity || 1));
      const amountStr = totalNum.toFixed(2).padStart(billAmtWidth, ' ');
      bytes.push(...textBytes(`${paddedName} ${qtyStr} ${amountStr}\n`));
    }

    bytes.push(...textBytes(dashLine));

    // Right Align for Subtotal / Taxes / Grand Total
    bytes.push(0x1B, 0x61, 0x02);

    if (chit.subtotal !== undefined) {
      bytes.push(...textBytes(`Subtotal: Rs ${chit.subtotal.toFixed(2)}\n`));
    }

    if (chit.packagingCharge && chit.packagingCharge > 0) {
      bytes.push(...textBytes(`Packaging: Rs ${chit.packagingCharge.toFixed(2)}\n`));
    }

    if (chit.serviceCharge && chit.serviceCharge > 0) {
      bytes.push(...textBytes(`Service Charge: Rs ${chit.serviceCharge.toFixed(2)}\n`));
    }

    if (chit.discount && chit.discount > 0) {
      bytes.push(...textBytes(`Discount: -Rs ${chit.discount.toFixed(2)}\n`));
    }

    if (chit.cgst && chit.cgst > 0) {
      bytes.push(...textBytes(`CGST: Rs ${chit.cgst.toFixed(2)}\n`));
    }

    if (chit.sgst && chit.sgst > 0) {
      bytes.push(...textBytes(`SGST: Rs ${chit.sgst.toFixed(2)}\n`));
    }

    if (chit.totalGst && chit.totalGst > 0 && chit.cgst === undefined) {
      bytes.push(...textBytes(`GST: Rs ${chit.totalGst.toFixed(2)}\n`));
    }

    if (chit.grandTotal !== undefined) {
      bytes.push(0x1B, 0x45, 0x01); // Bold ON
      bytes.push(0x1D, 0x21, 0x01); // Double height
      bytes.push(...textBytes(`GRAND TOTAL: Rs ${chit.grandTotal.toFixed(2)}\n`));
      bytes.push(0x1D, 0x21, 0x00);
      bytes.push(0x1B, 0x45, 0x00);
    }

    if (chit.paymentMode) {
      bytes.push(...textBytes(`Payment Mode: ${chit.paymentMode}\n`));
    }

    if (chit.amountReceived && chit.amountReceived > 0) {
      bytes.push(...textBytes(`Cash Tendered: Rs ${chit.amountReceived.toFixed(2)}\n`));
    }

    if (chit.changeDue && chit.changeDue > 0) {
      bytes.push(...textBytes(`Change Returned: Rs ${chit.changeDue.toFixed(2)}\n`));
    }

    // Center Align for Footer
    bytes.push(0x1B, 0x61, 0x01);
    bytes.push(...textBytes(dashLine));
    bytes.push(...textBytes(`${chit.footerMessage || 'Thank you! Visit again.'}\n`));
    bytes.push(...textBytes("Powered by TableTapy\n\n\n\n"));

    // Paper Cut (GS V 65 0)
    bytes.push(0x1D, 0x56, 0x41, 0x00);

    // Cash drawer kick pulse (ESC p 0 25 250)
    // Only kick cash drawer open when payment was made in CASH or cash was tendered
    const isCashPayment = !chit.paymentMode || chit.paymentMode.toUpperCase().includes('CASH') || Boolean(chit.amountReceived && chit.amountReceived > 0);
    if (isCashPayment) {
      bytes.push(0x1B, 0x70, 0x00, 0x19, 0xFA);
    }
  }

  return Buffer.from(bytes);
}
