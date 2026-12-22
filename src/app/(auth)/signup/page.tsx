"use client";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/utils/supabase/client";
import { Loader2, AlertCircle, CheckCircle2, ArrowLeft } from "lucide-react";

export default function SignupPage() {
  const router = useRouter();
  const supabase = createClient();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [confirmationMessage, setConfirmationMessage] = useState("");
  const [isLoading, setIsLoading] = useState(false);

  const isLengthValid = password.length >= 6;

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isLengthValid) return;

    setError("");
    setConfirmationMessage("");
    setIsLoading(true);

    // Clear any prior logged-in session & cached restaurant ID before creating a new account
    if (typeof window !== "undefined") {
      localStorage.removeItem("tabletapy_restaurant_id");
      localStorage.removeItem("tabletapy_last_active_restaurant_id");
      localStorage.removeItem("tabletapy_admin_rest_id");
      localStorage.removeItem("tabletapy_pos_terminal_uid");
    }
    await supabase.auth.signOut().catch(() => {});

    const { data, error: authError } = await supabase.auth.signUp({
      email: email.trim(),
      password,
    });

    if (authError) {
      setError(authError.message);
      setIsLoading(false);
    } else if (data?.user && !data?.session) {
      setConfirmationMessage("Account created! Check your email to verify your address, then sign in.");
      setIsLoading(false);
    } else {
      router.push("/admin");
      router.refresh();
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
              14-Day Free Trial · No Upfront Payment
            </p>
            <h1 className="text-2xl font-bold text-zinc-950 tracking-tight mt-1.5">Create owner account</h1>
            <p className="text-sm text-zinc-500 mt-1">
              Set up your digital menu, QR tables, and Owner Admin in 2 minutes.
            </p>
          </div>

          <form onSubmit={handleSignup} className="space-y-4 mt-6">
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

            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1.5">Password</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 6 characters"
                required
                className="w-full bg-zinc-50 focus:bg-white border border-zinc-200 text-zinc-900 rounded-xl px-3.5 py-3 text-sm outline-none focus:ring-2 focus:ring-[#E46254]/15 focus:border-[#E46254] transition-all"
              />
              {password.length > 0 && (
                <div className="mt-2 flex items-center gap-1.5 text-xs font-medium">
                  <CheckCircle2 size={14} className={isLengthValid ? "text-emerald-600" : "text-zinc-300"} />
                  <span className={isLengthValid ? "text-emerald-700" : "text-zinc-500"}>At least 6 characters</span>
                </div>
              )}
            </div>

            {error && (
              <div className="flex items-center gap-2 p-3 bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium rounded-xl">
                <AlertCircle size={15} className="shrink-0" />
                <p>{error}</p>
              </div>
            )}

            {confirmationMessage && (
              <div className="flex items-center gap-2 p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium rounded-xl">
                <CheckCircle2 size={15} className="shrink-0" />
                <p>{confirmationMessage}</p>
              </div>
            )}

            <button
              type="submit"
              disabled={isLoading || (password.length > 0 && !isLengthValid)}
              className="w-full flex items-center justify-center py-3.5 bg-[#E46254] hover:bg-[#d55446] text-white rounded-xl text-sm font-semibold transition-colors disabled:opacity-50 cursor-pointer"
            >
              {isLoading ? <Loader2 size={18} className="animate-spin" /> : "Start Free Trial"}
            </button>
          </form>

          <p className="text-center text-xs text-zinc-500 mt-6">
            Already have an account?{" "}
            <Link href="/login" className="text-zinc-900 hover:underline font-semibold">
              Sign in instead
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
