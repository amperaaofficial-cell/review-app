import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Gift, LogOut, Clock, XCircle, CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { api, errMsg } from "@/lib/api";
import { GoogleButton } from "@/storefront/hooks";

export function AuthForm({ onDone, t }) {
  const [mode, setMode] = useState("login");
  const [f, setF] = useState({ name: "", email: "", password: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const qc = useQueryClient();
  const done = () => {
    qc.invalidateQueries({ queryKey: ["me"] });
    onDone?.();
  };
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      await api.post(
        `/auth/${mode === "login" ? "login" : "register"}`,
        mode === "login" ? { email: f.email, password: f.password } : f,
      );
      done();
    } catch (e2) {
      setErr(errMsg(e2));
    } finally {
      setBusy(false);
    }
  };
  const forgot = async () => {
    if (!f.email) return setErr(t("email"));
    try {
      const { data } = await api.post("/auth/forgot", { email: f.email });
      toast.success(data.message);
    } catch (e2) {
      setErr(errMsg(e2));
    }
  };
  return (
    <form
      onSubmit={submit}
      className="card p-4 space-y-3 rounded-[20px]"
      data-testid="customer-auth-form"
    >
      <div className="grid grid-cols-2 p-1 bg-[#F1F5F9] rounded-full">
        {["login", "register"].map((m) => (
          <button
            type="button"
            key={m}
            onClick={() => setMode(m)}
            data-testid={`customer-auth-tab-${m}`}
            className={`h-9 text-xs font-semibold rounded-full ${mode === m ? "bg-white shadow-sm text-[#0F172A]" : "text-[#64748B]"}`}
          >
            {t(m)}
          </button>
        ))}
      </div>
      <GoogleButton t={t} onDone={onDone} />
      <p className="text-center text-[11px] text-[#94A3B8]">{t("or")}</p>
      {mode === "register" && (
        <input
          className="inp h-11"
          placeholder={t("name")}
          required
          value={f.name}
          onChange={(e) => setF({ ...f, name: e.target.value })}
          data-testid="customer-name-input"
        />
      )}
      <input
        className="inp h-11"
        type="email"
        placeholder={t("email")}
        required
        autoComplete="email"
        value={f.email}
        onChange={(e) => setF({ ...f, email: e.target.value })}
        data-testid="customer-email-input"
      />
      <input
        className="inp h-11"
        type="password"
        placeholder={t("password")}
        required
        minLength={mode === "register" ? 8 : 1}
        autoComplete={mode === "login" ? "current-password" : "new-password"}
        value={f.password}
        onChange={(e) => setF({ ...f, password: e.target.value })}
        data-testid="customer-password-input"
      />
      {err && (
        <p className="text-xs text-[#B91C1C]" data-testid="customer-auth-error">
          {err}
        </p>
      )}
      <button
        className="btn h-11 w-full rounded-full bg-[var(--brand)] text-white"
        disabled={busy}
        data-testid="customer-auth-submit"
      >
        {busy ? t("pleaseWait") : t(mode)}
      </button>
      {mode === "login" && (
        <button
          type="button"
          onClick={forgot}
          className="block mx-auto text-xs text-[#64748B] underline"
          data-testid="customer-forgot-btn"
        >
          {t("forgot")}
        </button>
      )}
    </form>
  );
}

export function StampGrid({ stamps, target }) {
  return (
    <div className="grid grid-cols-5 gap-2" data-testid="stamp-grid">
      {Array.from({ length: target }).map((_, i) => (
        <div
          key={i}
          className={`aspect-square rounded-full grid place-items-center border-2 transition-colors ${i < stamps ? "bg-[var(--brand)] border-[var(--brand)] text-white" : "border-dashed border-[#CBD5E1] text-[#CBD5E1]"}`}
        >
          <CheckCircle2 size={18} />
        </div>
      ))}
    </div>
  );
}

function Card({ card, rewardsEnabled, onClaim, t }) {
  return (
    <div className="card p-4 space-y-4 rounded-[20px]" data-testid="stamp-card">
      <div className="flex items-center justify-between">
        <p className="text-sm font-bold">{t("yourCard")}</p>
        <p
          className="text-sm font-extrabold text-[var(--brand)]"
          data-testid="stamp-count"
        >
          {card.stamps}/{card.target}
        </p>
      </div>
      <StampGrid stamps={card.stamps} target={card.target} />
      <div className="flex gap-2 items-start text-xs text-[#475569]">
        <Gift size={16} className="text-[var(--brand)] shrink-0" />{" "}
        {card.reward_description}
      </div>
      {card.status === "reward_ready" &&
        rewardsEnabled &&
        (card.claim_requested_at ? (
          <p
            className="text-sm font-semibold text-[#15803D] bg-[#F0FDF4] p-3 rounded-[12px]"
            data-testid="reward-claim-pending"
          >
            {t("rewardReady")}
          </p>
        ) : (
          <button
            onClick={onClaim}
            className="btn h-11 w-full rounded-full bg-[var(--brand)] text-white"
            data-testid="reward-claim-btn"
          >
            <Gift /> {t("claimReward")}
          </button>
        ))}
      {card.expires_at && (
        <p className="text-[11px] text-[#64748B]">
          {t("cardValid")} {new Date(card.expires_at).toLocaleDateString()}
        </p>
      )}
    </div>
  );
}

export function StampSection({ store, preview, t }) {
  const qc = useQueryClient();
  const key = ["stamps-me", store.slug];
  const q = useQuery({
    queryKey: key,
    queryFn: () =>
      api.get(`/public/stores/${store.slug}/stamps/me`).then((r) => r.data),
    retry: false,
    enabled: !preview,
  });
  const program = store.stamp_program;
  const refresh = () => qc.invalidateQueries({ queryKey: key });
  if (preview)
    return (
      <Card
        t={t}
        card={{
          stamps: 3,
          target: program?.target || 8,
          reward_description:
            program?.reward_description || "Reward description",
          status: "active",
        }}
      />
    );
  if (!program || !program.active)
    return (
      <div
        className="card p-6 text-sm text-center text-[#64748B]"
        data-testid="stamp-program-inactive"
      >
        {t("programInactive")}
      </div>
    );
  const act = async (fn, msg) => {
    try {
      await fn();
      toast.success(msg);
      refresh();
    } catch (e) {
      toast.error(errMsg(e));
    }
  };
  const d = q.data;
  return (
    <div className="space-y-4" data-testid="stamp-section">
      <div
        className="card p-4 rounded-[20px]"
        style={{
          background:
            "linear-gradient(135deg, color-mix(in srgb, var(--brand) 10%, white), white)",
        }}
      >
        <p className="text-xs font-semibold uppercase tracking-wider text-[var(--brand)]">
          {t("loyaltyProgram")}
        </p>
        <p className="text-base font-bold mt-1">
          {t("collectN", { n: program.target })} · {program.reward_description}
        </p>
        {program.conditions && (
          <p className="text-xs text-[#64748B] mt-1.5">{program.conditions}</p>
        )}
        <p className="text-[11px] text-[#64748B] mt-2">{t("stampsVerified")}</p>
      </div>
      {q.isLoading ? (
        <div className="skel h-40" />
      ) : q.isError ? (
        q.error?.response?.status === 401 ? (
          <AuthForm onDone={refresh} t={t} />
        ) : (
          <div className="card p-4 text-sm text-[#B91C1C]">
            {errMsg(q.error)}
          </div>
        )
      ) : (
        <>
          {d.user.role !== "customer" ? (
            <div className="card p-4 text-sm text-[#64748B]">
              {t("staffAccount")}
            </div>
          ) : d.card ? (
            <Card
              t={t}
              card={d.card}
              rewardsEnabled={d.rewards_enabled}
              onClaim={() =>
                act(
                  () => api.post(`/public/stores/${store.slug}/stamps/claim`),
                  t("claimSent"),
                )
              }
            />
          ) : d.request?.status === "pending" ? (
            <div
              className="card p-4 flex gap-3 text-sm"
              data-testid="stamp-request-pending"
            >
              <Clock size={18} className="text-[#F59E0B]" />{" "}
              {t("requestPending")}
            </div>
          ) : (
            <div className="card p-4 space-y-3">
              {d.request?.status === "rejected" && (
                <p className="flex gap-2 text-sm text-[#B91C1C]">
                  <XCircle size={16} /> {t("requestDeclined")}
                </p>
              )}
              <button
                className="btn h-11 w-full rounded-full bg-[var(--brand)] text-white"
                data-testid="stamp-enroll-btn"
                onClick={() =>
                  act(
                    () =>
                      api.post(`/public/stores/${store.slug}/stamps/enroll`),
                    t("requestSent"),
                  )
                }
              >
                {t("joinProgram")}
              </button>
            </div>
          )}
          <button
            className="btn-ghost btn-sm"
            onClick={async () => {
              await api.post("/auth/logout");
              qc.removeQueries({ queryKey: key });
              qc.setQueryData(["me"], null);
              refresh();
            }}
            data-testid="customer-logout-btn"
          >
            <LogOut /> {t("signOut")} ({d.user.email})
          </button>
        </>
      )}
    </div>
  );
}
