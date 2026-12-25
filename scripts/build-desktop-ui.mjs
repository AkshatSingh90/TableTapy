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
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";

export default function DesktopRootRedirect() {
  const router = useRouter();

  useEffect(() => {
    try {
      const restId =
        localStorage.getItem("tabletapy_restaurant_id") ||
        localStorage.getItem("tabletapy_last_active_restaurant_id") ||
        "";
      router.replace(restId ? "/dashboard/pos" : "/login");
    } catch {
      router.replace("/login");
    }
  }, [router]);

  return (
    <main className="min-h-screen bg-[#FCFBFA] flex flex-col items-center justify-center gap-3 text-zinc-700">
      <Loader2 size={24} className="animate-spin text-[#E46254]" />
      <p className="text-xs font-semibold tracking-wide text-zinc-500">
        Launching TableTapy POS Terminal...
      </p>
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
