"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/utils/supabase/client";
import {
  APP_DEFAULT_PATH,
  APP_ONBOARDING_PATH,
  WEBSITE_DEFAULT_PATH,
  getCloudApiUrl,
  isDesktopAppRuntime,
  isWebsiteOnlyPath,
} from "@/utils/appRuntime";
import { Loader2, AlertCircle, CheckCircle2, ArrowLeft, KeyRound, Mail } from "lucide-react";

export default function LoginPage() {
  const router = useRouter();
  const supabase = createClient();

  const [isAppMode, setIsAppMode] = useState(false);
  const [loginMethod, setLoginMethod] = useState<"TERMINAL" | "EMAIL">("EMAIL");
  const [checkingExistingSession, setCheckingExistingSession] = useState(true);
  const [terminalId, setTerminalId] = useState("");
  const [terminalPin, setTerminalPin] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [isResetMode, setIsResetMode] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    const appRuntime = isDesktopAppRuntime();
    setIsAppMode(appRuntime);
    if (appRuntime) {
      setLoginMethod("TERMINAL");
    }

    if (!appRuntime) {
      setCheckingExistingSession(false);
      return;
    }

    let cancelled = false;
    const resumeAppSession = async () => {
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        const user = sessionData?.session?.user || null;
        const cachedRestId =
          typeof window !== "undefined"
            ? localStorage.getItem("tabletapy_restaurant_id") ||
              localStorage.getItem("tabletapy_last_active_restaurant_id") ||
              ""
            : "";
        const restId = user?.user_metadata?.restaurant_id || cachedRestId;

        if (cancelled) return;
        if (restId) {
          localStorage.setItem("tabletapy_restaurant_id", restId);
          localStorage.setItem("tabletapy_last_active_restaurant_id", restId);
          router.replace(APP_DEFAULT_PATH);
          return;
        }
        if (user && !restId) {
          router.replace(APP_ONBOARDING_PATH);
          return;
        }
      } catch {}
      if (!cancelled) {
        setCheckingExistingSession(false);
      }
    };

    resumeAppSession();
    return () => {
      cancelled = true;
    };
  }, [router, supabase]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setNotice("");
    setIsLoading(true);

    if (isAppMode && loginMethod === "TERMINAL") {
      try {
        const res = await fetch(getCloudApiUrl("/api/pos/terminal-auth"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            terminalId: terminalId.trim().toUpperCase(),
            pin: terminalPin.trim(),
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.restaurant?.id) {
          setError(data?.error || "Invalid Terminal ID or PIN.");
          setIsLoading(false);
          return;
        }

        // Clear any prior owner Supabase Auth session so another outlet's email never overrides this terminal
        await supabase.auth.signOut().catch(() => {});
        if (typeof window !== "undefined") {
          localStorage.setItem("tabletapy_restaurant_id", data.restaurant.id);
          localStorage.setItem("tabletapy_last_active_restaurant_id", data.restaurant.id);
          localStorage.setItem("tabletapy_pos_terminal_uid", data.terminalUid || terminalId.trim().toUpperCase());
          localStorage.removeItem("tabletapy_admin_rest_id");
        }
        router.replace(APP_DEFAULT_PATH);
        router.refresh();
        return;
      } catch (err: any) {
        setError(err?.message || "Could not verify Terminal ID. Check your internet connection.");
        setIsLoading(false);
        return;
      }
    }

    if (isResetMode) {
      const { error: resetErr } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: typeof window !== "undefined" ? `${window.location.origin}/login` : undefined,
      });
      if (resetErr) {
        setError(resetErr.message);
      } else {
        setNotice("Password reset link sent. Check your email inbox.");
        setIsResetMode(false);
      }
      setIsLoading(false);
      return;
    }

    const { data, error: authError } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });

    if (authError) {
      setError(authError.message);
      setIsLoading(false);
      return;
    }

    const signedInRestId = data?.user?.user_metadata?.restaurant_id || "";
    if (typeof window !== "undefined") {
      if (signedInRestId) {
        localStorage.setItem("tabletapy_restaurant_id", signedInRestId);
        localStorage.setItem("tabletapy_last_active_restaurant_id", signedInRestId);
        localStorage.setItem("tabletapy_admin_rest_id", signedInRestId);
      } else {
        localStorage.removeItem("tabletapy_restaurant_id");
        localStorage.removeItem("tabletapy_last_active_restaurant_id");
        localStorage.removeItem("tabletapy_admin_rest_id");
        localStorage.removeItem("tabletapy_pos_terminal_uid");
      }
    }

    const urlParams = new URLSearchParams(window.location.search);
    const nextUrl = urlParams.get("next");

    if (isAppMode || isDesktopAppRuntime()) {
      if (nextUrl && nextUrl.startsWith("/dashboard") && !isWebsiteOnlyPath(nextUrl)) {
        window.location.href = nextUrl;
        return;
      }
      if (signedInRestId) {
        router.replace(APP_DEFAULT_PATH);
      } else {
        router.replace(APP_ONBOARDING_PATH);
      }
      router.refresh();
      return;
    }

    if (nextUrl && !nextUrl.startsWith("//")) {
      window.location.href = nextUrl;
    } else {
      router.push(WEBSITE_DEFAULT_PATH);
      router.refresh();
    }
  };

  if (checkingExistingSession) {
    return (
      <div className="min-h-screen bg-[#FCFBFA] flex items-center justify-center text-zinc-500">
        <Loader2 size={22} className="animate-spin text-[#E46254]" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#FCFBFA] text-zinc-900 flex flex-col justify-center items-center px-4 py-10">
      <div className="w-full max-w-md space-y-6">
        <div className={`flex items-center ${isAppMode ? "justify-center" : "justify-between"}`}>
          {!isAppMode && (
            <Link href="/" className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-500 hover:text-zinc-900">
              <ArrowLeft size={14} />
              <span>Back to home</span>
            </Link>
          )}
          <img
            src="/logo-header.png"
            alt="TableTapy"
            className="h-7 w-auto object-contain"
            style={{ imageRendering: "-webkit-optimize-contrast" }}
          />
        </div>

        <div className="bg-white border border-zinc-200/90 rounded-3xl p-6 sm:p-8 shadow-sm">
          <div>
            <p className="text-[10.5px] font-bold uppercase tracking-[0.16em] text-[#C85346]">
              {isAppMode ? "TableTapy POS Terminal" : "Owner Admin Portal"}
            </p>
            <h1 className="text-2xl font-bold text-zinc-950 tracking-tight mt-1.5">
              {isResetMode
                ? "Reset your password"
                : isAppMode
                  ? "Counter Terminal Sign In"
                  : "Sign in to your outlet"}
            </h1>
            <p className="text-sm text-zinc-500 mt-1">
              {isResetMode
                ? "Enter your owner email to receive a password reset link."
                : isAppMode
                  ? "Sign in with your Terminal ID & 4-digit PIN, or use your owner email."
                  : "Monitor live sales, cash drawer Z-reports, menus, and QR tables."}
            </p>
          </div>

          {isAppMode && !isResetMode && (
            <div className="mt-5 grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-zinc-100 border border-zinc-200/70">
              <button
                type="button"
                onClick={() => {
                  setLoginMethod("TERMINAL");
                  setError("");
                  setNotice("");
                }}
                className={`py-2 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  loginMethod === "TERMINAL"
                    ? "bg-white text-zinc-950 shadow-2xs"
                    : "text-zinc-500 hover:text-zinc-800"
                }`}
              >
                <KeyRound size={13} className={loginMethod === "TERMINAL" ? "text-[#E46254]" : ""} />
                <span>Terminal ID &amp; PIN</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setLoginMethod("EMAIL");
                  setError("");
                  setNotice("");
                }}
                className={`py-2 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  loginMethod === "EMAIL"
                    ? "bg-white text-zinc-950 shadow-2xs"
                    : "text-zinc-500 hover:text-zinc-800"
                }`}
              >
                <Mail size={13} className={loginMethod === "EMAIL" ? "text-[#E46254]" : ""} />
                <span>Owner Email</span>
              </button>
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-4 mt-5">
            {isAppMode && loginMethod === "TERMINAL" && !isResetMode ? (
              <>
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1.5">Terminal ID</label>
                  <input
                    type="text"
                    value={terminalId}
                    onChange={(e) => setTerminalId(e.target.value.toUpperCase())}
                    placeholder="e.g. KUCH-7M4K"
                    required
                    autoFocus
                    className="w-full bg-zinc-50 focus:bg-white border border-zinc-200 text-zinc-900 rounded-xl px-3.5 py-3 text-sm font-mono font-bold uppercase tracking-wider outline-none focus:ring-2 focus:ring-[#E46254]/15 focus:border-[#E46254] transition-all"
                  />
                  <p className="text-[11px] text-zinc-400 mt-1">
                    Found on your Owner Admin Overview under Counter POS Terminal Access
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1.5">4-Digit Counter PIN</label>
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={4}
                    value={terminalPin}
                    onChange={(e) => setTerminalPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                    placeholder="••••"
                    required
                    className="w-full bg-zinc-50 focus:bg-white border border-zinc-200 text-zinc-900 rounded-xl px-3.5 py-3 text-base font-mono font-bold tracking-[0.35em] outline-none focus:ring-2 focus:ring-[#E46254]/15 focus:border-[#E46254] transition-all"
                  />
                </div>
              </>
            ) : (
              <>
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1.5">Work Email</label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="owner@restaurant.com"
                    required
                    autoFocus
                    className="w-full bg-zinc-50 focus:bg-white border border-zinc-200 text-zinc-900 rounded-xl px-3.5 py-3 text-sm outline-none focus:ring-2 focus:ring-[#E46254]/15 focus:border-[#E46254] transition-all"
                  />
                </div>

                {!isResetMode ? (
                  <div>
                    <div className="flex justify-between items-center mb-1.5">
                      <label className="block text-xs font-semibold text-zinc-700">Password</label>
                      <button
                        type="button"
                        onClick={() => {
                          setError("");
                          setNotice("");
                          setIsResetMode(true);
                        }}
                        className="text-xs text-[#C85346] hover:underline font-semibold cursor-pointer"
                      >
                        Forgot password?
                      </button>
                    </div>
                    <input
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      required
                      minLength={6}
                      className="w-full bg-zinc-50 focus:bg-white border border-zinc-200 text-zinc-900 rounded-xl px-3.5 py-3 text-sm outline-none focus:ring-2 focus:ring-[#E46254]/15 focus:border-[#E46254] transition-all"
                    />
                  </div>
                ) : (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        setError("");
                        setIsResetMode(false);
                      }}
                      className="text-xs text-[#C85346] hover:underline font-semibold cursor-pointer"
                    >
                      Back to sign in
                    </button>
                  </div>
                )}
              </>
            )}

            {error && (
              <div className="flex items-center gap-2 p-3 bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium rounded-xl">
                <AlertCircle size={15} className="shrink-0" />
                <p>{error}</p>
              </div>
            )}

            {notice && (
              <div className="flex items-center gap-2 p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium rounded-xl">
                <CheckCircle2 size={15} className="shrink-0" />
                <p>{notice}</p>
              </div>
            )}

            <button
              type="submit"
              disabled={isLoading}
              className="w-full flex items-center justify-center py-3.5 bg-[#E46254] hover:bg-[#d55446] text-white rounded-xl text-sm font-semibold transition-colors disabled:opacity-60 cursor-pointer"
            >
              {isLoading ? (
                <Loader2 size={18} className="animate-spin" />
              ) : isResetMode ? (
                "Send Reset Link"
              ) : isAppMode ? (
                "Open POS Terminal"
              ) : (
                "Sign In"
              )}
            </button>
          </form>

          {!isAppMode && (
            <p className="text-center text-xs text-zinc-500 mt-6">
              New to TableTapy?{" "}
              <Link href="/signup" className="text-zinc-900 hover:underline font-semibold">
                Start 14-day free trial
              </Link>
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
