import { useState } from "react";
import { toast } from "sonner";
import { KeyRound } from "lucide-react";
import { api, errMsg } from "@/lib/api";
import { PageHeader, Field } from "@/console/kit";
import { useAuth } from "@/lib/auth";

export default function Account() {
  const { user } = useAuth();
  const [f, setF] = useState({
    current_password: "",
    new_password: "",
    confirm: "",
  });
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (f.new_password !== f.confirm)
      return toast.error("Passwords do not match");
    setBusy(true);
    try {
      await api.post("/auth/change-password", {
        current_password: f.current_password,
        new_password: f.new_password,
      });
      toast.success("Password updated. Other sessions were signed out.");
      setF({ current_password: "", new_password: "", confirm: "" });
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="max-w-xl">
      <PageHeader title="Account" desc={user?.email} />
      <form
        onSubmit={submit}
        className="card p-5 space-y-4"
        data-testid="change-password-form"
      >
        <p className="text-sm font-bold flex items-center gap-2">
          <KeyRound size={16} className="text-[#2563EB]" /> Change password
        </p>
        <Field label="Current password">
          <input
            type="password"
            className="inp"
            required
            value={f.current_password}
            onChange={(e) => setF({ ...f, current_password: e.target.value })}
            data-testid="current-password-input"
          />
        </Field>
        <Field label="New password" hint="At least 8 characters.">
          <input
            type="password"
            className="inp"
            required
            minLength={8}
            value={f.new_password}
            onChange={(e) => setF({ ...f, new_password: e.target.value })}
            data-testid="new-password-input"
          />
        </Field>
        <Field label="Confirm new password">
          <input
            type="password"
            className="inp"
            required
            value={f.confirm}
            onChange={(e) => setF({ ...f, confirm: e.target.value })}
            data-testid="confirm-password-input"
          />
        </Field>
        <button
          className="btn-primary"
          disabled={busy}
          data-testid="change-password-submit"
        >
          {busy ? "Saving…" : "Update password"}
        </button>
      </form>
    </div>
  );
}
