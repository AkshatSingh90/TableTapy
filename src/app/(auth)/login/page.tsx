"use client";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/utils/supabase/client";
import { Loader2, AlertCircle, CheckCircle2, ArrowLeft } from "lucide-react";

export default function LoginPage() {
  const router = useRouter();
  const supabase = createClient();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [isResetMode, setIsResetMode] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setNotice("");
    setIsLoading(true);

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

    const { error: authError } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });

    if (authError) {
      setError(authError.message);
      setIsLoading(false);
    } else {
      const urlParams = new URLSearchParams(window.location.search);
      const nextUrl = urlParams.get("next");
      if (nextUrl) {
        window.location.href = nextUrl;
      } else {
        router.push("/admin");
        router.refresh();
      }
    }
  };

  return (
    <div className="min-h-screen bg-[#FCFBFA] text-zinc-900 flex flex-col justify-center items-center px-4 py-10">
      <div className="w-full max-w-md space-y-6">
        <div className="flex items-center justify-between">
          <Link href="/" className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-500 hover:text-zinc-900">
            <ArrowLeft size={14} />
            <span>Back to home</span>
          </Link>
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
              Owner Admin Portal
            </p>
            <h1 className="text-2xl font-bold text-zinc-950 tracking-tight mt-1.5">
              {isResetMode ? "Reset your password" : "Sign in to your outlet"}
            </h1>
            <p className="text-sm text-zinc-500 mt-1">
              {isResetMode
                ? "Enter your owner email to receive a password reset link."
                : "Monitor live sales, cash drawer Z-reports, menus, and QR tables."}
            </p>
          </div>

          <form onSubmit={handleLogin} className="space-y-4 mt-6">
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
              {isLoading ? <Loader2 size={18} className="animate-spin" /> : isResetMode ? "Send Reset Link" : "Sign In"}
            </button>
          </form>

          <p className="text-center text-xs text-zinc-500 mt-6">
            New to TableTapy?{" "}
            <Link href="/signup" className="text-zinc-900 hover:underline font-semibold">
              Start 14-day free trial
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
