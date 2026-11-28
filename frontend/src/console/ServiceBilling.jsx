import { toast } from "sonner";
import { useState } from "react";
import { api, errMsg } from "@/lib/api";
import { money } from "@/storefront/hooks";

export function billingAmounts(r) {
  const charge = ["cancelled", "declined"].includes(r.status) ? 0 : r.total;
  const paid = r.paid_amount || 0;
  return { charge, paid, due: Math.max(0, charge - paid), refund: Math.max(0, paid - charge) };
}

export default function ServiceBilling({ request: r, storeId, store, onSaved, onBusy }) {
  const canAdjust = r.kind === "room" && ["confirmed", "checked_in", "completed"].includes(r.status);
  const [charge, setCharge] = useState(String(r.total));
  const [paid, setPaid] = useState(String(r.paid_amount || 0));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const changedCharge = canAdjust && Number(charge) !== r.total;
  const changedPaid = Number(paid) !== (r.paid_amount || 0);
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); onBusy(true); setError("");
    try {
      await api.patch(`/stores/${storeId}/service-requests/${r.id}/billing`, {
        version: r.version, note: reason.trim(),
        ...(changedCharge && { total: charge }),
        ...(changedPaid && { paid_amount: paid }),
      });
      await onSaved();
    } catch (e) { setError(errMsg(e)); toast.error(errMsg(e)); await onSaved(false); }
    finally { setBusy(false); onBusy(false); }
  };
  return <form onSubmit={submit} className="rounded-xl border border-[#DFE7F2] p-4 space-y-3" data-testid="service-billing-form">
    <div><h3 className="font-bold text-sm">Charges & payments</h3>
      <p className="hint">Original quote: {money(store, r.original_total ?? r.total)}. Record payments received outside this app.</p></div>
    <div className="grid sm:grid-cols-2 gap-3">
      {canAdjust && <label><span className="lbl">Agreed room charge (total stay)</span>
        <input aria-label="Agreed room charge" className="inp" type="number" min="0" max="9999999999.99" step="0.01" required value={charge} disabled={busy} onChange={(e) => setCharge(e.target.value)} /></label>}
      <label><span className="lbl">Net amount paid by customer</span>
        <input aria-label="Net amount paid" className="inp" type="number" min="0" max="9999999999.99" step="0.01" required value={paid} disabled={busy} onChange={(e) => setPaid(e.target.value)} /></label>
    </div>
    <p className="hint">Enter the cumulative amount received, less any refunds already issued. A lower payment amount records a refund or correction. This does not transfer money.</p>
    <label className="block"><span className="lbl">Reason / payment reference</span>
      <input aria-label="Billing reason" className="inp" required minLength={3} maxLength={500} value={reason} disabled={busy} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Agreed discount; cash received at reception" /></label>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    <button className="btn-primary" disabled={busy || (!changedCharge && !changedPaid) || reason.trim().length < 3}>{busy ? "Saving..." : "Save billing update"}</button>
  </form>;
}
