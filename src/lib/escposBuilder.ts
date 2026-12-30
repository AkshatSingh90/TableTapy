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

/**
 * Resolves the statutory receipt title (Bill of Supply for Composition, Tax Invoice for Regular).
 */
export function resolveReceiptTitle(chit: ThermalPrintChitData): string {
  if (chit.title) return chit.title;
  const isTakeawayOrToken = chit.type === 'TOKEN' || chit.orderType === 'TAKEAWAY';
  if (chit.type === 'BILL') {
    if (chit.isComposition) return 'BILL OF SUPPLY';
    if (isTakeawayOrToken && !chit.gstin) return 'TAKEAWAY BILL';
    return 'TAX INVOICE';
  }
  return isTakeawayOrToken ? 'TAKEAWAY TOKEN' : 'BILL';
}

/**
 * Builds ESC/POS byte array (single source of truth for both Web API & Tauri Desktop).
 */
export function buildEscposByteArray(chit: ThermalPrintChitData): number[] {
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
    return bytes;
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

    if (chit.sacCode) {
      bytes.push(...textBytes(`SAC: ${chit.sacCode}\n`));
    }

    bytes.push(...textBytes(dashLine));

    const isTakeawayOrToken = chit.type === 'TOKEN' || chit.orderType === 'TAKEAWAY';
    const title = resolveReceiptTitle(chit);
    bytes.push(0x1B, 0x45, 0x01);
    bytes.push(...textBytes(`*** ${title} ***\n`));
    bytes.push(0x1B, 0x45, 0x00);

    if (chit.type === 'BILL' && chit.isComposition) {
      bytes.push(...textBytes('Composition Taxable Person\n'));
      bytes.push(...textBytes('Not Eligible To Collect Tax\n'));
    }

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

    if (chit.orderNumber && (!isTakeawayOrToken || (chit.type === 'BILL' && typeof chit.orderNumber === 'string'))) {
      bytes.push(...textBytes(`INVOICE: #${chit.orderNumber}\n`));
    }

    if (chit.serverName) {
      bytes.push(...textBytes(`Server: ${chit.serverName}\n`));
    }

    if (chit.timestamp) {
      bytes.push(...textBytes(`Date & Time: ${chit.timestamp}\n`));
    }

    if (chit.b2bGstin) {
      bytes.push(...textBytes(`Buyer GSTIN: ${chit.b2bGstin}\n`));
      if (chit.b2bCompany) {
        bytes.push(...textBytes(`Company: ${chit.b2bCompany}\n`));
      }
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

    if (chit.taxableValue !== undefined && !chit.isComposition) {
      bytes.push(...textBytes(`Taxable Value: Rs ${chit.taxableValue.toFixed(2)}\n`));
    }

    if (chit.isComposition) {
      bytes.push(...textBytes(`Composition Scheme (Tax Not Collected)\n`));
    } else {
      const cLbl = chit.cgstRate !== undefined ? `CGST (${chit.cgstRate}%${chit.isInclusive ? ' incl.' : ''})` : 'CGST';
      const sLbl = chit.sgstRate !== undefined ? `SGST (${chit.sgstRate}%${chit.isInclusive ? ' incl.' : ''})` : 'SGST';
      if (chit.cgst && chit.cgst > 0) {
        bytes.push(...textBytes(`${cLbl}: Rs ${chit.cgst.toFixed(2)}\n`));
      }
      if (chit.sgst && chit.sgst > 0) {
        bytes.push(...textBytes(`${sLbl}: Rs ${chit.sgst.toFixed(2)}\n`));
      }
      if (chit.totalGst && chit.totalGst > 0 && chit.cgst === undefined) {
        bytes.push(...textBytes(`GST: Rs ${chit.totalGst.toFixed(2)}\n`));
      }
    }

    if (chit.roundOff !== undefined && Math.abs(chit.roundOff) >= 0.005) {
      const sign = chit.roundOff >= 0 ? '+' : '-';
      bytes.push(...textBytes(`Round Off: ${sign}Rs ${Math.abs(chit.roundOff).toFixed(2)}\n`));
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

  return bytes;
}

export function buildEscposBinaryBuffer(chit: ThermalPrintChitData): Buffer {
  return Buffer.from(buildEscposByteArray(chit));
}

/**
 * Generates a clean monospace plain-text slip for GDI-only budget Windows printers
 * that reject RAW ESC/POS control sequences.
 */
export function buildPlainTextSlip(chit: ThermalPrintChitData): string {
  const is58mm = (chit.paperWidth || '80MM').toUpperCase() === '58MM';
  const width = is58mm ? 32 : 42;
  const dash = '-'.repeat(width);
  const eq = '='.repeat(width);
  const lines: string[] = [];

  const center = (txt: string) => {
    const clean = txt.trim().slice(0, width);
    const pad = Math.max(0, Math.floor((width - clean.length) / 2));
    return `${' '.repeat(pad)}${clean}`;
  };

  if (chit.type === 'Z_REPORT') {
    lines.push(center((chit.restaurantName || 'RESTAURANT').toUpperCase()));
    lines.push(center(chit.title || 'SHIFT Z-REPORT'));
    lines.push(dash);
    if (chit.serverName) lines.push(`Staff: ${chit.serverName}`);
    if (chit.timestamp) lines.push(`Printed: ${chit.timestamp}`);
    lines.push(eq);
    for (const line of chit.reportLines || []) {
      const left = String(line.label || '').slice(0, width - 12);
      const right = String(line.value || '');
      if (!left && !right) {
        lines.push(dash);
        continue;
      }
      const gap = Math.max(1, width - left.length - right.length);
      lines.push(`${left}${' '.repeat(gap)}${right}`);
    }
    lines.push(eq);
    if (chit.footerMessage) lines.push(center(chit.footerMessage));
    lines.push(center('Powered by TableTapy'));
    return lines.join('\n');
  }

  if (chit.type === 'KOT') {
    lines.push(center((chit.title || '').trim() || '*** KITCHEN ORDER (KOT) ***'));
    lines.push(dash);
    if (chit.tableName) {
      const lbl =
        chit.orderType === 'TAKEAWAY'
          ? chit.orderNumber !== undefined
            ? `TAKEAWAY #${chit.orderNumber}`
            : chit.tableName.toUpperCase()
          : `TABLE: ${chit.tableName}`;
      lines.push(lbl);
    }
    if (chit.orderNumber && chit.orderType !== 'TAKEAWAY') lines.push(`ROUND / TOKEN: #${chit.orderNumber}`);
    if (chit.orderType) lines.push(`TYPE: ${chit.orderType}`);
    if (chit.serverName) lines.push(`CAPTAIN: ${chit.serverName}`);
    if (chit.timestamp) lines.push(`TIME: ${chit.timestamp}`);
    lines.push(eq);
    const nameW = width - 6;
    for (const item of chit.items || []) {
      const nm = (item.name || 'Item').slice(0, nameW).padEnd(nameW, ' ');
      const qty = String(item.quantity || 1).padStart(5, ' ');
      lines.push(`${nm} ${qty}`);
      if (item.variant) lines.push(`  Variant: ${item.variant}`);
      if (item.notes) lines.push(`  >> NOTE: ${item.notes}`);
    }
    lines.push(dash);
    if (chit.customerName) lines.push(`Guest: ${chit.customerName}`);
    return lines.join('\n');
  }

  lines.push(center(chit.restaurantName || 'TABLETAPY'));
  if (chit.restaurantAddress) lines.push(center(chit.restaurantAddress));
  if (chit.restaurantPhone) lines.push(center(`Ph: ${chit.restaurantPhone}`));
  if (chit.gstin) lines.push(center(`GSTIN: ${chit.gstin}`));
  if (chit.fssai) lines.push(center(`FSSAI: ${chit.fssai}`));
  if (chit.sacCode) lines.push(center(`SAC: ${chit.sacCode}`));
  lines.push(dash);

  const isTakeawayOrToken = chit.type === 'TOKEN' || chit.orderType === 'TAKEAWAY';
  lines.push(center(`*** ${resolveReceiptTitle(chit)} ***`));
  if (chit.type === 'BILL' && chit.isComposition) {
    lines.push(center('Composition Taxable Person'));
    lines.push(center('Not Eligible To Collect Tax'));
  }
  if (isTakeawayOrToken) {
    lines.push('Order Type: TAKEAWAY');
  } else if (chit.tableName) {
    lines.push(`TABLE: ${chit.tableName}`);
  }
  if (chit.orderNumber && (!isTakeawayOrToken || (chit.type === 'BILL' && typeof chit.orderNumber === 'string'))) lines.push(`INVOICE: #${chit.orderNumber}`);
  if (chit.serverName) lines.push(`Server: ${chit.serverName}`);
  if (chit.timestamp) lines.push(`Date & Time: ${chit.timestamp}`);
  if (chit.b2bGstin) {
    lines.push(`Buyer GSTIN: ${chit.b2bGstin}`);
    if (chit.b2bCompany) lines.push(`Company: ${chit.b2bCompany}`);
  }
  lines.push(dash);

  const billNameW = is58mm ? 15 : 24;
  const billAmtW = is58mm ? 11 : 12;
  for (const item of chit.items || []) {
    const nm = (item.name || 'Item').slice(0, billNameW).padEnd(billNameW, ' ');
    const qty = String(item.quantity || 1).padStart(4, ' ');
    const totalNum = item.total ?? (item.price || 0) * (item.quantity || 1);
    const amt = totalNum.toFixed(2).padStart(billAmtW, ' ');
    lines.push(`${nm} ${qty} ${amt}`);
  }

  lines.push(dash);
  if (chit.subtotal !== undefined) lines.push(`Subtotal: Rs ${chit.subtotal.toFixed(2)}`);
  if (chit.packagingCharge && chit.packagingCharge > 0) lines.push(`Packaging: Rs ${chit.packagingCharge.toFixed(2)}`);
  if (chit.serviceCharge && chit.serviceCharge > 0) lines.push(`Service Charge: Rs ${chit.serviceCharge.toFixed(2)}`);
  if (chit.discount && chit.discount > 0) lines.push(`Discount: -Rs ${chit.discount.toFixed(2)}`);
  if (chit.taxableValue !== undefined && !chit.isComposition) lines.push(`Taxable Value: Rs ${chit.taxableValue.toFixed(2)}`);
  if (chit.isComposition) {
    lines.push('Composition Scheme (Tax Not Collected)');
  } else {
    const cLbl = chit.cgstRate !== undefined ? `CGST (${chit.cgstRate}%${chit.isInclusive ? ' incl.' : ''})` : 'CGST';
    const sLbl = chit.sgstRate !== undefined ? `SGST (${chit.sgstRate}%${chit.isInclusive ? ' incl.' : ''})` : 'SGST';
    if (chit.cgst && chit.cgst > 0) lines.push(`${cLbl}: Rs ${chit.cgst.toFixed(2)}`);
    if (chit.sgst && chit.sgst > 0) lines.push(`${sLbl}: Rs ${chit.sgst.toFixed(2)}`);
    if (chit.totalGst && chit.totalGst > 0 && chit.cgst === undefined) lines.push(`GST: Rs ${chit.totalGst.toFixed(2)}`);
  }
  if (chit.roundOff !== undefined && Math.abs(chit.roundOff) >= 0.005) {
    const sign = chit.roundOff >= 0 ? '+' : '-';
    lines.push(`Round Off: ${sign}Rs ${Math.abs(chit.roundOff).toFixed(2)}`);
  }
  if (chit.grandTotal !== undefined) lines.push(`GRAND TOTAL: Rs ${chit.grandTotal.toFixed(2)}`);
  if (chit.paymentMode) lines.push(`Payment Mode: ${chit.paymentMode}`);
  lines.push(dash);
  lines.push(center(chit.footerMessage || 'Thank you! Visit again.'));
  lines.push(center('Powered by TableTapy'));
  return lines.join('\n');
}
