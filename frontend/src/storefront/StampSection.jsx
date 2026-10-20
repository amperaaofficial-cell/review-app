import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Gift, LogOut, Clock, XCircle, CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { api, errMsg } from "@/lib/api";

function AuthForm({ onDone }) {
  const [mode, setMode] = useState("login");
  const [f, setF] = useState({ name: "", email: "", password: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      await api.post(`/auth/${mode === "login" ? "login" : "register"}`, mode === "login" ? { email: f.email, password: f.password } : f);
      onDone();
    } catch (e2) {
      setErr(errMsg(e2));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="card p-4 space-y-3" data-testid="customer-auth-form">
      <div className="grid grid-cols-2 p-1 bg-[#F1F5F9] rounded-[4px]">
        {["login", "register"].map((m) => (
          <button type="button" key={m} onClick={() => setMode(m)} data-testid={`customer-auth-tab-${m}`}
            className={`h-9 text-xs font-semibold rounded-[3px] ${mode === m ? "bg-white shadow-sm text-[#0F172A]" : "text-[#64748B]"}`}>
            {m === "login" ? "Log in" : "Create account"}
          </button>
        ))}
      </div>
      {mode === "register" && <input className="inp h-11" placeholder="Your name" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} data-testid="customer-name-input" />}
      <input className="inp h-11" type="email" placeholder="Email" required autoComplete="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} data-testid="customer-email-input" />
      <input className="inp h-11" type="password" placeholder="Password (min 8 characters)" required minLength={mode === "register" ? 8 : 1} autoComplete={mode === "login" ? "current-password" : "new-password"} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} data-testid="customer-password-input" />
      {err && <p className="text-xs text-[#B91C1C]" data-testid="customer-auth-error">{err}</p>}
      <button className="btn h-11 w-full bg-[var(--brand)] text-white" disabled={busy} data-testid="customer-auth-submit">{busy ? "Please wait…" : mode === "login" ? "Log in" : "Create account"}</button>
    </form>
  );
}

export function StampGrid({ stamps, target }) {
  return (
    <div className="grid grid-cols-5 gap-2" data-testid="stamp-grid">
      {Array.from({ length: target }).map((_, i) => (
        <div key={i} className={`aspect-square rounded-full grid place-items-center border-2 transition-colors ${i < stamps ? "bg-[var(--brand)] border-[var(--brand)] text-white" : "border-dashed border-[#CBD5E1] text-[#CBD5E1]"}`}>
          <CheckCircle2 size={18} />
        </div>
      ))}
    </div>
  );
}

function Card({ card, rewardsEnabled, onClaim }) {
  return (
    <div className="card p-4 space-y-4" data-testid="stamp-card">
      <div className="flex items-center justify-between">
        <p className="text-sm font-bold">Your stamp card</p>
        <p className="text-sm font-extrabold text-[var(--brand)]" data-testid="stamp-count">{card.stamps}/{card.target}</p>
      </div>
      <StampGrid stamps={card.stamps} target={card.target} />
      <div className="flex gap-2 items-start text-xs text-[#475569]"><Gift size={16} className="text-[var(--brand)] shrink-0" /> {card.reward_description}</div>
      {card.status === "reward_ready" && rewardsEnabled && (
        card.claim_requested_at ? (
          <p className="text-sm font-semibold text-[#15803D] bg-[#F0FDF4] p-3 rounded-[4px]" data-testid="reward-claim-pending">Reward ready — show this screen to staff to redeem.</p>
        ) : (
          <button onClick={onClaim} className="btn h-11 w-full bg-[var(--brand)] text-white" data-testid="reward-claim-btn"><Gift /> Claim reward</button>
        )
      )}
      {card.expires_at && <p className="text-[11px] text-[#64748B]">Card valid until {new Date(card.expires_at).toLocaleDateString()}</p>}
    </div>
  );
}

export function StampSection({ store, preview }) {
  const qc = useQueryClient();
  const key = ["stamps-me", store.slug];
  const q = useQuery({ queryKey: key, queryFn: () => api.get(`/public/stores/${store.slug}/stamps/me`).then((r) => r.data), retry: false, enabled: !preview });
  const program = store.stamp_program;
  const refresh = () => qc.invalidateQueries({ queryKey: key });

  if (preview) {
    return (
      <section className="px-4 fade-up"><Card card={{ stamps: 3, target: program?.target || 8, reward_description: program?.reward_description || "Reward description", status: "active" }} /></section>
    );
  }
  if (!program || !program.active) return <section className="px-4"><div className="card p-6 text-sm text-center text-[#64748B]" data-testid="stamp-program-inactive">The stamp program is not active right now.</div></section>;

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
    <section className="px-4 space-y-4 fade-up" data-testid="stamp-section">
      <div className="card p-4" style={{ background: "linear-gradient(135deg, color-mix(in srgb, var(--brand) 8%, white), white)" }}>
        <p className="text-xs font-semibold uppercase tracking-wider text-[var(--brand)]">Loyalty program</p>
        <p className="text-base font-bold mt-1">Collect {program.target} stamps · {program.reward_description}</p>
        {program.conditions && <p className="text-xs text-[#64748B] mt-1.5">{program.conditions}</p>}
        <p className="text-[11px] text-[#64748B] mt-2">Stamps are given for verified visits or purchases only and never depend on leaving a review.</p>
      </div>
      {q.isLoading ? <div className="skel h-40" /> : q.isError ? (
        q.error?.response?.status === 401 ? <AuthForm onDone={refresh} /> : <div className="card p-4 text-sm text-[#B91C1C]">{errMsg(q.error)}</div>
      ) : (
        <>
          {d.user.role !== "customer" ? (
            <div className="card p-4 text-sm text-[#64748B]">You're signed in as staff. Use a customer account to join.</div>
          ) : d.card ? (
            <Card card={d.card} rewardsEnabled={d.rewards_enabled} onClaim={() => act(() => api.post(`/public/stores/${store.slug}/stamps/claim`), "Reward claim sent to staff")} />
          ) : d.request?.status === "pending" ? (
            <div className="card p-4 flex gap-3 text-sm" data-testid="stamp-request-pending"><Clock size={18} className="text-[#F59E0B]" /> Your request is waiting for approval by the store.</div>
          ) : (
            <div className="card p-4 space-y-3">
              {d.request?.status === "rejected" && <p className="flex gap-2 text-sm text-[#B91C1C]"><XCircle size={16} /> Your previous request was declined.</p>}
              <button className="btn h-11 w-full bg-[var(--brand)] text-white" data-testid="stamp-enroll-btn"
                onClick={() => act(() => api.post(`/public/stores/${store.slug}/stamps/enroll`), "Request sent to the store")}>Join stamp program</button>
            </div>
          )}
          <button className="btn-ghost btn-sm" onClick={async () => { await api.post("/auth/logout"); qc.removeQueries({ queryKey: key }); refresh(); }} data-testid="customer-logout-btn">
            <LogOut /> Sign out ({d.user.email})
          </button>
        </>
      )}
    </section>
  );
}
