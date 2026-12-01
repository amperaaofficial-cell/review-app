import { useState } from "react";
import { KeyRound } from "lucide-react";
import { Modal } from "@/console/kit";
import { api, errMsg } from "@/lib/api";
import { toast } from "sonner";

export default function PasswordResetButton({ endpoint, name }) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const close = () => { if (!busy) { setOpen(false); setPassword(""); setConfirm(""); } };
  return <>
    <button type="button" className="btn-outline btn-sm" onClick={() => setOpen(true)}><KeyRound size={16} /> Reset password</button>
    <Modal open={open} onClose={close} title="Reset account password">
      <form className="space-y-4" onSubmit={async e => {
        e.preventDefault();
        if (password !== confirm) return toast.error("Passwords do not match");
        setBusy(true);
        try { await api.post(endpoint, {password}); toast.success("Password updated. Existing sessions have been signed out."); setOpen(false); setPassword(""); setConfirm(""); }
        catch(error) { toast.error(errMsg(error)); } finally { setBusy(false); }
      }}>
        <p className="text-sm text-slate-600">Set a new password for <strong>{name}</strong>. This account signs in across stores, so existing sessions will be signed out.</p>
        <label className="block"><span className="lbl">New password</span><input className="inp" type="password" autoComplete="new-password" minLength={8} maxLength={200} required value={password} onChange={e=>setPassword(e.target.value)} /></label>
        <label className="block"><span className="lbl">Confirm new password</span><input className="inp" type="password" autoComplete="new-password" minLength={8} maxLength={200} required value={confirm} onChange={e=>setConfirm(e.target.value)} /></label>
        <div className="flex justify-end gap-2"><button type="button" className="btn-outline" disabled={busy} onClick={close}>Cancel</button><button className="btn-primary" disabled={busy}>{busy ? "Updating..." : "Update password"}</button></div>
      </form>
    </Modal>
  </>;
}
