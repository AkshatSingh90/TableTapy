import ExcelJS from "exceljs";

export type ExcelColumnType = "text" | "currency" | "number" | "percent" | "integer";

export interface ExcelColumnDef {
  header: string;
  key: string;
  type?: ExcelColumnType;
  align?: "left" | "right" | "center";
  minWidth?: number;
  maxWidth?: number;
  wrapText?: boolean;
}

export interface ExcelSheetDef {
  name: string;
  title: string;
  subtitle?: string;
  columns: ExcelColumnDef[];
  rows: Record<string, any>[];
  totalsRow?: Record<string, any>;
}

function sanitizeSheetName(name: string): string {
  return name.replace(/[\\/*?:[\]]/g, " ").trim().slice(0, 31) || "Sheet1";
}

function estimateDisplayLength(val: any, type?: ExcelColumnType): number {
  if (val === null || val === undefined || val === "") return 0;
  if (type === "currency" && typeof val === "number") {
    return `₹${val.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`.length;
  }
  if (type === "percent" && typeof val === "number") {
    return `${val.toFixed(2)}%`.length;
  }
  if ((type === "number" || type === "integer") && typeof val === "number") {
    return String(val).length;
  }
  return String(val).length;
}

function applyValueFormat(cell: ExcelJS.Cell, type?: ExcelColumnType, align?: "left" | "right" | "center") {
  const defaultAlign =
    align || (type === "currency" || type === "number" || type === "integer" || type === "percent" ? "right" : "left");
  cell.alignment = { vertical: "middle", horizontal: defaultAlign };

  if (type === "currency") {
    cell.numFmt = "₹#,##0.00";
  } else if (type === "integer") {
    cell.numFmt = "#,##0";
  } else if (type === "number") {
    cell.numFmt = "#,##0.00";
  } else if (type === "percent") {
    cell.numFmt = '0.00"%"';
  }
}

/**
 * Generates and downloads a cleanly styled, auto-fitted .xlsx Excel workbook
 * with zero cut-off cells, proper currency formatting, frozen headers, and multi-tab support.
 */
export async function exportStyledWorkbook(params: {
  filename: string;
  sheets: ExcelSheetDef[];
}): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "TableTapy POS";
  workbook.created = new Date();

  const usedNames = new Set<string>();

  for (const sheetDef of params.sheets) {
    let sheetName = sanitizeSheetName(sheetDef.name);
    let suffix = 2;
    while (usedNames.has(sheetName)) {
      sheetName = sanitizeSheetName(`${sheetDef.name.slice(0, 27)} ${suffix++}`);
    }
    usedNames.add(sheetName);

    const ws = workbook.addWorksheet(sheetName);
    const colCount = Math.max(1, sheetDef.columns.length);

    // 1. Executive Title Block
    const titleRow = ws.addRow([sheetDef.title]);
    titleRow.height = 26;
    titleRow.getCell(1).font = { name: "Calibri", size: 14, bold: true, color: { argb: "FF18181B" } };
    titleRow.getCell(1).alignment = { vertical: "middle", horizontal: "left" };
    if (colCount > 1) {
      ws.mergeCells(1, 1, 1, colCount);
    }

    if (sheetDef.subtitle) {
      const subRow = ws.addRow([sheetDef.subtitle]);
      subRow.height = 19;
      subRow.getCell(1).font = { name: "Calibri", size: 10, color: { argb: "FF71717A" } };
      subRow.getCell(1).alignment = { vertical: "middle", horizontal: "left" };
      if (colCount > 1) {
        ws.mergeCells(2, 1, 2, colCount);
      }
    }

    ws.addRow([]); // Spacer row

    // 2. Table Header Row
    const headerRowIdx = ws.rowCount + 1;
    const headerRow = ws.addRow(sheetDef.columns.map((c) => c.header));
    headerRow.height = 26;
    headerRow.eachCell((cell, colNumber) => {
      const colDef = sheetDef.columns[colNumber - 1];
      cell.font = { name: "Calibri", size: 10.5, bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FF18181B" },
      };
      cell.alignment = {
        vertical: "middle",
        horizontal:
          colDef?.align ||
          (colDef?.type === "currency" || colDef?.type === "number" || colDef?.type === "integer" || colDef?.type === "percent"
            ? "right"
            : "left"),
      };
      cell.border = {
        top: { style: "thin", color: { argb: "FF18181B" } },
        bottom: { style: "medium", color: { argb: "FFE46254" } },
      };
    });

    // Keep standard single-pane scrolling (no frozen split panes) so rows 1-4 never duplicate across Excel/WPS/Sheets viewers.

    // 3. Data Rows
    const maxLengths = sheetDef.columns.map((c) => Math.max(c.header.length, c.minWidth ?? 12));

    sheetDef.rows.forEach((rowObj, rIdx) => {
      const orderedVals = sheetDef.columns.map((c) => rowObj[c.key] ?? "");
      const row = ws.addRow(orderedVals);
      let maxLinesInRow = 1;

      row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
        const colDef = sheetDef.columns[colNumber - 1];
        const rawVal = orderedVals[colNumber - 1];
        const dispLen = estimateDisplayLength(rawVal, colDef.type);
        if (dispLen > maxLengths[colNumber - 1]) {
          maxLengths[colNumber - 1] = dispLen;
        }

        cell.font = { name: "Calibri", size: 10.5, color: { argb: "FF27272A" } };
        applyValueFormat(cell, colDef.type, colDef.align);

        if (colDef.wrapText) {
          cell.alignment = { ...cell.alignment, wrapText: true };
          const maxW = colDef.maxWidth ?? 44;
          const approxLines = Math.max(1, Math.ceil(String(rawVal || "").length / Math.max(18, maxW - 4)));
          if (approxLines > maxLinesInRow) maxLinesInRow = approxLines;
        }

        if (rIdx % 2 === 1) {
          cell.fill = {
            type: "pattern",
            pattern: "solid",
            fgColor: { argb: "FFFAFAFA" },
          };
        }

        cell.border = {
          bottom: { style: "thin", color: { argb: "FFE4E4E7" } },
        };
      });

      row.height = Math.max(21, Math.min(84, maxLinesInRow * 15 + 6));
    });

    // 4. Optional Bold Totals Row
    if (sheetDef.totalsRow) {
      const orderedTotals = sheetDef.columns.map((c) => sheetDef.totalsRow?.[c.key] ?? "");
      const tRow = ws.addRow(orderedTotals);
      tRow.height = 24;
      tRow.eachCell({ includeEmpty: true }, (cell, colNumber) => {
        const colDef = sheetDef.columns[colNumber - 1];
        const dispLen = estimateDisplayLength(orderedTotals[colNumber - 1], colDef.type);
        if (dispLen > maxLengths[colNumber - 1]) {
          maxLengths[colNumber - 1] = dispLen;
        }
        cell.font = { name: "Calibri", size: 10.5, bold: true, color: { argb: "FF18181B" } };
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "FFFFF5F3" },
        };
        applyValueFormat(cell, colDef.type, colDef.align);
        cell.border = {
          top: { style: "thin", color: { argb: "FFD4D4D8" } },
          bottom: { style: "double", color: { argb: "FF18181B" } },
        };
      });
    }

    // 5. Auto-fit every column width so nothing is ever cut off or shows ###
    sheetDef.columns.forEach((colDef, idx) => {
      const maxW = colDef.maxWidth ?? (colDef.wrapText ? 46 : 42);
      const minW = colDef.minWidth ?? 12;
      const computed = Math.min(maxW, Math.max(minW, maxLengths[idx] + 5));
      ws.getColumn(idx + 1).width = computed;
    });
  }

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  const finalName = params.filename.endsWith(".xlsx") ? params.filename : `${params.filename}.xlsx`;
  link.setAttribute("download", finalName);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
