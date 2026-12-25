"use client";

import React, { useEffect, useRef, useState } from "react";
import { Download, Loader2, RefreshCw, X } from "lucide-react";
import { isTauriEnvironment } from "@/lib/thermalPrinterBridge";

type UpdaterStatus = "IDLE" | "DOWNLOADING" | "READY" | "INSTALLING";

const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;

/**
 * Quiet background updater for the packaged Windows Tauri POS terminal.
 * Downloads signed releases silently and only restarts when staff click "Restart".
 */
export function DesktopUpdaterPill() {
  const [status, setStatus] = useState<UpdaterStatus>("IDLE");
  const [readyVersion, setReadyVersion] = useState<string>("");
  const [dismissed, setDismissed] = useState(false);
  const updateRef = useRef<any>(null);
  const checkingRef = useRef(false);
  const statusRef = useRef<UpdaterStatus>("IDLE");

  const updateStatus = (next: UpdaterStatus) => {
    statusRef.current = next;
    setStatus(next);
  };

  useEffect(() => {
    if (!isTauriEnvironment()) return;
    let cancelled = false;

    const closePendingHandle = async () => {
      if (updateRef.current && typeof updateRef.current.close === "function") {
        try {
          await updateRef.current.close();
        } catch {}
      }
      updateRef.current = null;
    };

    const runCheck = async () => {
      if (
        cancelled ||
        checkingRef.current ||
        statusRef.current === "READY" ||
        statusRef.current === "INSTALLING"
      ) {
        return;
      }
      if (typeof navigator !== "undefined" && !navigator.onLine) return;

      checkingRef.current = true;
      try {
        const { check } = await import("@tauri-apps/plugin-updater");
        const update = await check({ timeout: 10000 });
        if (!update || cancelled) {
          if (update && typeof update.close === "function") {
            await update.close().catch(() => {});
          }
          return;
        }

        await closePendingHandle();
        updateRef.current = update;
        updateStatus("DOWNLOADING");

        await update.download();
        if (cancelled) return;

        setReadyVersion(String(update.version || ""));
        updateStatus("READY");
        setDismissed(false);
      } catch {
        // Offline, local dev without release manifest, or transient network drop: stay silent
        if (!cancelled && statusRef.current === "DOWNLOADING") {
          updateStatus("IDLE");
        }
      } finally {
        checkingRef.current = false;
      }
    };

    const startupTimer = setTimeout(() => {
      void runCheck();
    }, 4500);
    const interval = setInterval(() => {
      void runCheck();
    }, CHECK_INTERVAL_MS);

    return () => {
      cancelled = true;
      clearTimeout(startupTimer);
      clearInterval(interval);
      void closePendingHandle();
    };
  }, []);

  const handleInstallAndRestart = async () => {
    if (!updateRef.current || statusRef.current === "INSTALLING") return;
    updateStatus("INSTALLING");
    try {
      await updateRef.current.install({ restartAfterInstall: true });
      const { relaunch } = await import("@tauri-apps/plugin-process");
      await relaunch();
    } catch {
      updateStatus("READY");
    }
  };

  if (dismissed || status === "IDLE") return null;

  if (status === "DOWNLOADING") {
    return (
      <div
        className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-zinc-100 border border-zinc-200/70 text-[11px] font-medium text-zinc-600 select-none"
        title="Downloading POS update quietly in background"
      >
        <Download size={11} className="text-[#E46254] animate-bounce" />
        <span>Downloading update…</span>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-1 bg-[#E46254]/10 border border-[#E46254]/25 rounded-full pl-2.5 pr-1 py-0.5 text-[11px] font-semibold text-[#C2410C]">
      <button
        type="button"
        onClick={handleInstallAndRestart}
        disabled={status === "INSTALLING"}
        className="flex items-center gap-1.5 hover:text-[#9a3107] transition-colors cursor-pointer disabled:opacity-60"
        title="Install downloaded POS update and restart"
      >
        {status === "INSTALLING" ? (
          <Loader2 size={11} className="animate-spin" />
        ) : (
          <RefreshCw size={11} />
        )}
        <span>
          {status === "INSTALLING"
            ? "Restarting POS…"
            : `v${readyVersion} ready · Restart`}
        </span>
      </button>
      {status === "READY" && (
        <button
          type="button"
          onClick={() => setDismissed(true)}
          className="p-0.5 rounded-full text-[#C2410C]/60 hover:text-[#C2410C] hover:bg-[#E46254]/15 cursor-pointer"
          title="Remind me later"
        >
          <X size={11} />
        </button>
      )}
    </div>
  );
}
