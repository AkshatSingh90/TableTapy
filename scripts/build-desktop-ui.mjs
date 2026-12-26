import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const ROOT = process.cwd();
const BACKUP_DIR = path.join(ROOT, ".tauri-desktop-stage-bak");

const WEB_ONLY_PATHS = [
  "src/middleware.ts",
  "src/app/api",
  "src/app/admin",
  "src/app/founder",
  "src/app/sites",
  "src/app/bill",
  "src/app/r",
  "src/app/test",
  "src/app/designer",
  "src/app/designer_app",
  "src/app/orders_app",
  "src/app/captain",
  "src/app/download",
  "src/app/pay",
  "src/app/privacy",
  "src/app/terms",
  "src/app/(auth)/signup",
  "src/app/(auth)/actions.ts",
  "src/app/page.tsx",
];

const DESKTOP_ENTRY_PAGE = `"use client";

import { useEffect } from "react";

export default function DesktopRootRedirect() {
  useEffect(() => {
    let target = "/login/";
    try {
      const restId =
        localStorage.getItem("tabletapy_restaurant_id") ||
        localStorage.getItem("tabletapy_last_active_restaurant_id") ||
        "";
      if (restId) target = "/dashboard/pos/";
    } catch {}
    window.location.replace(target);
  }, []);

  return (
    <main
      style={{
        minHeight: "100vh",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: "12px",
        backgroundColor: "#FCFBFA",
        color: "#52525B",
        fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
      }}
    >
      <div
        style={{
          width: "24px",
          height: "24px",
          borderRadius: "9999px",
          border: "2.5px solid #E4E4E7",
          borderTopColor: "#E46254",
          animation: "ttspin 0.8s linear infinite",
        }}
      />
      <p style={{ fontSize: "12px", fontWeight: 600, letterSpacing: "0.02em", margin: 0 }}>
        Launching TableTapy POS Terminal...
      </p>
      <style>{"@keyframes ttspin { to { transform: rotate(360deg); } }"}</style>
    </main>
  );
}
`;

const movedEntries = [];
let restored = false;

function movePath(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.renameSync(src, dest);
}

function restoreAll() {
  if (restored) return;
  restored = true;

  const entryPage = path.join(ROOT, "src/app/page.tsx");
  if (fs.existsSync(entryPage)) {
    fs.rmSync(entryPage, { force: true });
  }

  for (let i = movedEntries.length - 1; i >= 0; i--) {
    const { original, backup } = movedEntries[i];
    if (fs.existsSync(backup)) {
      if (fs.existsSync(original)) {
        fs.rmSync(original, { recursive: true, force: true });
      }
      movePath(backup, original);
    }
  }

  if (fs.existsSync(BACKUP_DIR)) {
    fs.rmSync(BACKUP_DIR, { recursive: true, force: true });
  }
}

process.on("SIGINT", () => {
  restoreAll();
  process.exit(130);
});
process.on("SIGTERM", () => {
  restoreAll();
  process.exit(143);
});

if (fs.existsSync(BACKUP_DIR)) {
  throw new Error(
    `Backup directory ${BACKUP_DIR} already exists from an interrupted build. Please inspect and remove it first.`
  );
}

try {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });

  for (const relPath of WEB_ONLY_PATHS) {
    const original = path.join(ROOT, relPath);
    if (!fs.existsSync(original)) continue;
    const backup = path.join(BACKUP_DIR, relPath);
    movePath(original, backup);
    movedEntries.push({ original, backup });
  }

  fs.writeFileSync(path.join(ROOT, "src/app/page.tsx"), DESKTOP_ENTRY_PAGE, "utf8");

  const nextDir = path.join(ROOT, ".next");
  if (fs.existsSync(nextDir)) {
    fs.rmSync(nextDir, { recursive: true, force: true });
  }

  const npxCmd = process.platform === "win32" ? "npx.cmd" : "npx";
  const result = spawnSync(npxCmd, ["next", "build"], {
    cwd: ROOT,
    stdio: "inherit",
    shell: process.platform === "win32",
    env: {
      ...process.env,
      TAURI_DESKTOP_BUILD: "1",
    },
  });

  if (result.status !== 0) {
    process.exitCode = result.status ?? 1;
  }
} finally {
  restoreAll();
}
