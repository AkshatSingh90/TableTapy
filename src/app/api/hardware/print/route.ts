import { NextRequest, NextResponse } from 'next/server';
import { buildEscposBinaryBuffer, buildPlainTextSlip } from '@/lib/escposBuilder';
import { authorizeHardwareRequest } from '@/utils/hardwareAuth';
import net from 'net';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { exec, execFile } from 'child_process';
import { promisify } from 'util';

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);

const CACHED_RAW_PRINT_EXE = path.join(os.tmpdir(), 'tabletapy_rawprint_v1.exe');
let compileExePromise: Promise<string | null> | null = null;

async function ensureCompiledRawPrinterExe(): Promise<string | null> {
  if (fs.existsSync(CACHED_RAW_PRINT_EXE)) {
    return CACHED_RAW_PRINT_EXE;
  }
  if (compileExePromise) {
    return compileExePromise;
  }
  compileExePromise = (async () => {
    try {
      const csCode = `
using System;
using System.IO;
using System.Runtime.InteropServices;

public class TableTapyRawPrinterCli {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public class DOCINFOA {
        [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
        [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
        [MarshalAs(UnmanagedType.LPWStr)] public string pDataType;
    }

    [DllImport("winspool.Drv", EntryPoint = "OpenPrinterW", SetLastError = true, CharSet = CharSet.Unicode, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
    public static extern bool OpenPrinter(string src, out IntPtr hPrinter, IntPtr pd);

    [DllImport("winspool.Drv", EntryPoint = "ClosePrinter", SetLastError = true, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
    public static extern bool ClosePrinter(IntPtr hPrinter);

    [DllImport("winspool.Drv", EntryPoint = "StartDocPrinterW", SetLastError = true, CharSet = CharSet.Unicode, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
    public static extern bool StartDocPrinter(IntPtr hPrinter, Int32 level, [In, MarshalAs(UnmanagedType.LPStruct)] DOCINFOA di);

    [DllImport("winspool.Drv", EntryPoint = "EndDocPrinter", SetLastError = true, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
    public static extern bool EndDocPrinter(IntPtr hPrinter);

    [DllImport("winspool.Drv", EntryPoint = "StartPagePrinter", SetLastError = true, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
    public static extern bool StartPagePrinter(IntPtr hPrinter);

    [DllImport("winspool.Drv", EntryPoint = "EndPagePrinter", SetLastError = true, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
    public static extern bool EndPagePrinter(IntPtr hPrinter);

    [DllImport("winspool.Drv", EntryPoint = "WritePrinter", SetLastError = true, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
    public static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, Int32 dwCount, out Int32 dwWritten);

    [DllImport("winspool.Drv", EntryPoint = "GetDefaultPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern bool GetDefaultPrinter(System.Text.StringBuilder pszBuffer, ref int pcchBuffer);

    public static int Main(string[] args) {
        if (args.Length < 2) return 1;
        string printerName = args[0];
        string filePath = args[1];
        if (string.IsNullOrWhiteSpace(printerName)) {
            int pcch = 0;
            GetDefaultPrinter(null, ref pcch);
            if (pcch > 0) {
                var sb = new System.Text.StringBuilder(pcch);
                if (GetDefaultPrinter(sb, ref pcch)) printerName = sb.ToString();
            }
        }
        if (string.IsNullOrWhiteSpace(printerName) || !File.Exists(filePath)) return 2;
        byte[] pBytes = File.ReadAllBytes(filePath);
        IntPtr pUnmanagedBytes = Marshal.AllocCoTaskMem(pBytes.Length);
        Marshal.Copy(pBytes, 0, pUnmanagedBytes, pBytes.Length);
        IntPtr hPrinter;
        DOCINFOA di = new DOCINFOA { pDocName = "TableTapy Chit", pDataType = "RAW" };
        bool success = false;
        if (OpenPrinter(printerName, out hPrinter, IntPtr.Zero)) {
            if (StartDocPrinter(hPrinter, 1, di)) {
                if (StartPagePrinter(hPrinter)) {
                    int dwWritten = 0;
                    success = WritePrinter(hPrinter, pUnmanagedBytes, pBytes.Length, out dwWritten);
                    EndPagePrinter(hPrinter);
                }
                EndDocPrinter(hPrinter);
            }
            ClosePrinter(hPrinter);
        }
        Marshal.FreeCoTaskMem(pUnmanagedBytes);
        return success ? 0 : 3;
    }
}`;
      const csPath = path.join(os.tmpdir(), `tabletapy_rawprint_${Date.now()}.cs`);
      fs.writeFileSync(csPath, csCode, 'utf8');
      const compileCmd = `powershell -NoProfile -ExecutionPolicy Bypass -Command "$src = Get-Content -Raw '${csPath.replace(/'/g, "''")}'; Add-Type -TypeDefinition $src -OutputAssembly '${CACHED_RAW_PRINT_EXE.replace(/'/g, "''")}' -OutputType ConsoleApplication"`;
      await execAsync(compileCmd, { timeout: 10000 });
      try { fs.unlinkSync(csPath); } catch {}
      if (fs.existsSync(CACHED_RAW_PRINT_EXE)) {
        return CACHED_RAW_PRINT_EXE;
      }
    } catch (compileErr) {
      console.warn('[API Print] Fast native helper compile skipped, using PowerShell fallback:', compileErr);
    } finally {
      compileExePromise = null;
    }
    return null;
  })();
  return compileExePromise;
}

async function printViaWindowsGdi(
  printerName: string,
  slipText: string,
  paperWidth: '58MM' | '80MM' = '80MM',
  copies: number = 1
): Promise<void> {
  const txtPath = path.join(os.tmpdir(), `chit_gdi_${Date.now()}_${Math.random().toString(36).substring(7)}.txt`);
  const psPath = path.join(os.tmpdir(), `chit_gdi_${Date.now()}_${Math.random().toString(36).substring(7)}.ps1`);
  fs.writeFileSync(txtPath, slipText, 'utf8');

  const fontSize = paperWidth === '58MM' ? 7.0 : 8.0;
  const psContent = `
param([string]$PrinterName, [string]$TextFile, [int]$Copies)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$lines = Get-Content -Path $TextFile -Encoding UTF8
for ($c = 0; $c -lt $Copies; $c++) {
  $doc = New-Object System.Drawing.Printing.PrintDocument
  $doc.PrintController = New-Object System.Drawing.Printing.StandardPrintController
  $doc.OriginAtMargins = $false
  $doc.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(0, 0, 2, 2)
  if ($PrinterName -and $PrinterName.Trim().Length -gt 0) {
    $doc.PrinterSettings.PrinterName = $PrinterName.Trim()
  }
  if (-not $doc.PrinterSettings.IsValid) {
    throw "Windows printer '$PrinterName' is invalid or unavailable."
  }
  $font = New-Object System.Drawing.Font("Consolas", ${fontSize})
  $script:lineIdx = 0
  $doc.add_PrintPage({
    param($sender, $ev)
    $y = 4
    $lineHeight = $font.GetHeight($ev.Graphics) + 1
    $pageBottom = [Math]::Max(200, $ev.PageBounds.Height - 12)
    while ($script:lineIdx -lt $lines.Count) {
      $ev.Graphics.DrawString($lines[$script:lineIdx], $font, [System.Drawing.Brushes]::Black, 2, $y)
      $y += $lineHeight
      $script:lineIdx++
      if ($y -gt $pageBottom -and $script:lineIdx -lt $lines.Count) {
        $ev.HasMorePages = $true
        return
      }
    }
    $ev.HasMorePages = $false
  })
  $doc.Print()
  $font.Dispose()
  $doc.Dispose()
}
`;
  fs.writeFileSync(psPath, psContent, 'utf8');

  try {
    await execFileAsync(
      'powershell',
      ['-NoLogo', '-NonInteractive', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', psPath, '-PrinterName', printerName, '-TextFile', txtPath, '-Copies', String(copies)],
      { timeout: 10000 }
    );
  } finally {
    try { fs.unlinkSync(txtPath); } catch {}
    try { fs.unlinkSync(psPath); } catch {}
  }
}

export async function POST(req: NextRequest) {
  if (!(await authorizeHardwareRequest(req))) {
    return NextResponse.json({ success: false, error: 'Unauthorized hardware print request' }, { status: 401 });
  }
  try {
    const { chit, rawBytes, printerName, network, copies, plainText, gdiMode } = await req.json();

    if (!chit && (!Array.isArray(rawBytes) || rawBytes.length === 0)) {
      return NextResponse.json({ success: false, error: 'Chit payload missing' }, { status: 400 });
    }

    const singleBuffer = Array.isArray(rawBytes) && rawBytes.length > 0
      ? Buffer.from(rawBytes)
      : buildEscposBinaryBuffer(chit);
    const copyCount = Math.min(5, Math.max(1, Number(copies) || 1));
    const binaryBuffer = copyCount > 1
      ? Buffer.concat(Array.from({ length: copyCount }, () => singleBuffer))
      : singleBuffer;

    // 1. Network IP Printer (Kitchen KOT Ethernet / Wi-Fi or Emulator)
    if (network && network.ip) {
      const ip = network.ip.trim();
      const port = Number(network.port) || 9100;

      const result = await new Promise<{ ok: boolean; reason?: string }>((resolve) => {
        let finished = false;
        const socket = net.createConnection({ host: ip, port: port, timeout: 2500 }, () => {
          socket.write(binaryBuffer, () => {
            if (!finished) {
              finished = true;
              socket.end(() => socket.destroy());
              resolve({ ok: true });
            }
          });
        });

        socket.on('error', (err) => {
          console.error('[API Print] Network socket error:', err);
          if (!finished) {
            finished = true;
            socket.destroy();
            resolve({ ok: false, reason: err.message });
          }
        });

        socket.on('timeout', () => {
          console.error('[API Print] Network socket timed out');
          if (!finished) {
            finished = true;
            socket.destroy();
            resolve({ ok: false, reason: 'Connection timed out (2.5s)' });
          }
        });
      });

      if (result.ok) {
        return NextResponse.json({ success: true, method: 'network_socket' });
      } else {
        return NextResponse.json({
          success: false,
          error: `Could not reach printer at ${ip}:${port}${result.reason ? ` (${result.reason})` : ''}`
        }, { status: 500 });
      }
    }

    // 2. Windows Spooler Thermal Printer (Precompiled Win32 Helper < 30ms + GDI budget printer fallback)
    if (process.platform === 'win32') {
      const targetPrinter = (printerName || '').trim();
      const resolvedPlainText =
        typeof plainText === 'string' && plainText.trim().length > 0
          ? plainText
          : chit
          ? buildPlainTextSlip(chit)
          : '';
      const widthMode: '58MM' | '80MM' =
        String(chit?.paperWidth || '80MM').toUpperCase() === '58MM' ? '58MM' : '80MM';

      if (gdiMode && resolvedPlainText) {
        try {
          await printViaWindowsGdi(targetPrinter, resolvedPlainText, widthMode, copyCount);
          return NextResponse.json({ success: true, method: 'winspool_gdi_direct' });
        } catch (gdiErr: any) {
          return NextResponse.json(
            { success: false, error: gdiErr?.message || 'GDI printing failed' },
            { status: 500 }
          );
        }
      }

      const tempPath = path.join(os.tmpdir(), `chit_escpos_${Date.now()}_${Math.random().toString(36).substring(7)}.bin`);
      fs.writeFileSync(tempPath, binaryBuffer);

      try {
        const cachedExe = await ensureCompiledRawPrinterExe();
        if (cachedExe) {
          await execFileAsync(cachedExe, [targetPrinter, tempPath], { timeout: 3500 });
          try { fs.unlinkSync(tempPath); } catch {}
          return NextResponse.json({ success: true, method: 'winspool_native_exe' });
        }

        const scriptPath = path.resolve(process.cwd(), 'src', 'lib', 'raw_print_helper.ps1');
        const cmd = `powershell -NoProfile -ExecutionPolicy Bypass -File "${scriptPath}" -PrinterName "${targetPrinter.replace(/"/g, '`"')}" -FilePath "${tempPath.replace(/"/g, '`"')}"`;
        const { stdout, stderr } = await execAsync(cmd, { timeout: 6000 });

        try { fs.unlinkSync(tempPath); } catch {}

        if (stderr && !stdout.includes('SUCCESS')) {
          console.warn('[API Print] WinSpool script warning:', stderr);
        }

        return NextResponse.json({ success: true, method: 'winspool_helper' });
      } catch (err: any) {
        try { fs.unlinkSync(tempPath); } catch {}
        const code = err?.code;

        // If RAW spooler rejected the job (common on cheap GDI-only printers or raw_print_helper fallback), fall back to Windows GDI PrintDocument
        if ((code === 3 || code === 1) && resolvedPlainText) {
          try {
            await printViaWindowsGdi(targetPrinter, resolvedPlainText, widthMode, copyCount);
            return NextResponse.json({ success: true, method: 'winspool_gdi_fallback' });
          } catch (gdiErr) {
            console.warn('[API Print] GDI fallback also failed:', gdiErr);
          }
        }

        const label = targetPrinter || 'Default Windows Printer';
        const friendly = code === 2
          ? `Windows printer "${label}" was not found. Re-scan USB printers in Settings.`
          : code === 3
            ? `Windows spooler could not write RAW ESC/POS to "${label}". Check USB cable, power, and paper.`
            : (err?.message || 'USB printing failed');
        console.error('[API Print] WinSpool execution error:', err);
        return NextResponse.json({ success: false, error: friendly }, { status: 500 });
      }
    }

    // Unix / Hosted Cloud Environment without local Windows spooler
    return NextResponse.json({
      success: false,
      error: 'Direct USB/Windows spooler printing requires running locally on Windows. For remote cloud access, connect an Ethernet/Wi-Fi network printer or use the TableTapy Desktop app.'
    }, { status: 400 });
  } catch (err: any) {
    console.error('[API Print] General error:', err);
    return NextResponse.json({ success: false, error: err?.message || 'Print dispatch failed' }, { status: 500 });
  }
}
