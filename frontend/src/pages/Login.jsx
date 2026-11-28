import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { ShieldCheck, Lock, Mail, ArrowRight } from "lucide-react";
import { api, errMsg } from "@/lib/api";
import { GoogleButton } from "@/storefront/hooks";

const schema = z.object({
  email: z.string().email("Enter a valid email"),
  password: z.string().min(1, "Password is required"),
});

export default function Login() {
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const [err, setErr] = useState("");
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({ resolver: zodResolver(schema) });

  const onSubmit = async (values) => {
    setErr("");
    try {
      const { data } = await api.post("/auth/login", values);
      const next = sp.get("next");
      if (data.role === "super_admin")
        nav(next?.startsWith("/super") ? next : "/super");
      else if (data.role === "store_admin")
        nav(next?.startsWith("/admin") ? next : "/admin");
      else setErr("Customer accounts sign in from a business page.");
    } catch (e) {
      setErr(errMsg(e));
    }
  };

  return (
    <div className="min-h-screen app-bg grid lg:grid-cols-[1.1fr_1fr]">
      <div className="hidden lg:flex flex-col justify-between p-12 border-r border-[#DFE7F2]">
        <div className="flex items-center gap-2 font-extrabold text-[#0F172A]">
          <span className="h-8 w-8 rounded-[4px] bg-[#2563EB] grid place-items-center text-white text-sm">
            A
          </span>{" "}
          Amperaa Review
        </div>
        <div className="max-w-md fade-up">
          <h1 className="text-4xl xl:text-5xl font-extrabold tracking-tight text-[#0F172A] leading-[1.1]">
            Engagement console for every business you run.
          </h1>
          <p className="mt-4 text-[#64748B]">
            Branded customer pages, honest review assistance, QR codes, catalogs
            and loyalty — managed from one secure place.
          </p>
        </div>
        <p className="text-xs text-[#94A3B8]">
          Store owners and Super Admins sign in here.
        </p>
      </div>
      <div className="flex items-center justify-center p-4 sm:p-8">
        <form
          onSubmit={handleSubmit(onSubmit)}
          className="w-full max-w-sm card glass p-6 sm:p-8 fade-up"
          data-testid="login-form"
          noValidate
        >
          <div className="lg:hidden mb-6 flex items-center gap-2 font-extrabold">
            <span className="h-8 w-8 rounded-[4px] bg-[#2563EB] grid place-items-center text-white text-sm">
              A
            </span>{" "}
            Amperaa Review
          </div>
          <ShieldCheck className="text-[#2563EB]" size={22} />
          <h2 className="text-xl font-bold mt-3 text-[#0F172A]">
            Sign in to console
          </h2>
          <p className="text-sm text-[#64748B] mt-1">
            Use your Super Admin or store owner account.
          </p>
          <div className="mt-6 space-y-4">
            <div>
              <label className="lbl" htmlFor="email">
                Email
              </label>
              <div className="relative">
                <Mail
                  size={15}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-[#94A3B8]"
                />
                <input
                  id="email"
                  className="inp h-10 pl-9"
                  autoComplete="email"
                  {...register("email")}
                  data-testid="login-email-input"
                />
              </div>
              {errors.email && (
                <p className="text-xs text-[#B91C1C] mt-1">
                  {errors.email.message}
                </p>
              )}
            </div>
            <div>
              <label className="lbl" htmlFor="password">
                Password
              </label>
              <div className="relative">
                <Lock
                  size={15}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-[#94A3B8]"
                />
                <input
                  id="password"
                  type="password"
                  className="inp h-10 pl-9"
                  autoComplete="current-password"
                  {...register("password")}
                  data-testid="login-password-input"
                />
              </div>
              {errors.password && (
                <p className="text-xs text-[#B91C1C] mt-1">
                  {errors.password.message}
                </p>
              )}
            </div>
            {err && (
              <p
                className="text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#FCD5D5] rounded-[4px] px-3 py-2"
                data-testid="login-error"
              >
                {err}
              </p>
            )}
            <button
              className="btn-primary w-full h-10"
              disabled={isSubmitting}
              data-testid="login-submit-button"
            >
              {isSubmitting ? (
                "Signing in…"
              ) : (
                <>
                  Sign in <ArrowRight />
                </>
              )}
            </button>
            <p className="text-center text-[11px] text-[#94A3B8]">
              or, if you linked Google to your account
            </p>
            <GoogleButton
              onDone={async () => {
                const { data } = await api.get("/auth/me");
                if (data.role === "super_admin") nav("/super");
                else if (data.role === "store_admin") nav("/admin");
                else setErr("Customer accounts sign in from a business page.");
              }}
            />
          </div>
        </form>
      </div>
    </div>
  );
}
