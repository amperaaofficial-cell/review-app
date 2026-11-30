import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useState } from "react";
import { BellOff, CalendarCheck, ShoppingBag, Volume2 } from "lucide-react";
import ServiceItems from "./ServiceItems";

export default function ServiceAlertPopup({ alarm, onAcknowledge, onAction, canManage = () => false, busy = false }) {
  const [note, setNote] = useState("");
  const { alerts, silence } = alarm;
  useEffect(() => { if (!alerts.length) setNote(""); }, [alerts.length]);
  const cancelled = alerts.some((a) => a.status === "cancelled");
  const silent = alerts.every((a) => a.silenced) || !alarm.soundEnabled || alarm.blocked;
  return <Dialog.Root open={alerts.length > 0}>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-[80] bg-slate-950/45 backdrop-blur-sm" />
      <Dialog.Content onInteractOutside={(e) => e.preventDefault()} onEscapeKeyDown={(e) => e.preventDefault()} className={`service-alert-popup fixed left-1/2 top-1/2 z-[90] w-[calc(100%_-_2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 max-h-[90dvh] overflow-y-auto rounded-2xl border bg-white text-slate-900 shadow-2xl ${cancelled ? "border-rose-300" : "border-green-300"}`} data-testid="service-sound-alert">
        <div className={`px-6 pt-6 pb-5 border-b ${cancelled ? "bg-rose-50 border-rose-100" : "bg-green-50 border-green-100"}`}>
          <div className="flex items-center gap-3 mb-3">
            <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl ${cancelled ? "bg-rose-100 text-rose-700" : "bg-green-100 text-green-800"}`}><ShoppingBag size={23} /></span>
            <div>
              <p className={`text-xs font-bold uppercase tracking-wider ${cancelled ? "text-rose-700" : "text-green-800"}`}>Live service alert</p>
              <Dialog.Title className="mt-1 text-xl font-bold">{alerts.length === 1 ? (cancelled ? "Customer cancellation" : alerts[0].kind === "room" ? "New room booking" : "New table order") : `${alerts.length} service updates`}</Dialog.Title>
            </div>
          </div>
          <Dialog.Description className="text-sm text-slate-600">{cancelled ? "A customer cancelled a request. Review the update below." : "A new request has arrived. Your team can review it now."}</Dialog.Description>
        </div>
        <div className="max-h-[45dvh] overflow-y-auto p-5 space-y-3">
          {alerts.map((a) => <article key={`${a.kind}:${a.id}:${a.status}`} className={`rounded-xl border p-4 ${a.status === "cancelled" ? "border-rose-200 bg-rose-50/40" : "border-green-200 bg-green-50/30"}`}>
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2 min-w-0">{a.kind === "room" ? <CalendarCheck size={18} className="mt-0.5 shrink-0 text-green-700" /> : <ShoppingBag size={18} className="mt-0.5 shrink-0 text-green-700" />}<div className="min-w-0"><p className="font-bold break-words">{a.number}</p><p className="text-sm text-slate-600 break-words">{a.table || a.items?.[0]?.name || (a.kind === "room" ? "Room booking" : "Table order")}</p></div></div>
              <span className={`shrink-0 rounded-full px-2 py-1 text-xs font-semibold ${a.status === "cancelled" ? "bg-rose-100 text-rose-800" : "bg-green-100 text-green-800"}`}>{a.status === "cancelled" ? "Customer cancelled" : "New request"}</span>
            </div>
            {a.name && <p className="mt-3 text-sm font-medium break-words">{a.name}</p>}
            {a.kind === "room" && a.check_in && <p className="mt-1 text-sm text-slate-600">{a.check_in} to {a.check_out}{a.guests ? ` · ${a.guests} guests` : ""}</p>}
            <div className="mt-3"><ServiceItems items={a.items} room={a.kind === "room"} /></div>
            {a.status !== "cancelled" && a.currentStatus === "requested" && canManage(a.kind) && <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" className="btn-primary flex-1" disabled={busy} onClick={() => onAction(a, a.kind === "room" ? "confirmed" : "accepted", note)}>{a.kind === "room" ? "Confirm booking" : "Accept order"}</button>
              <button type="button" className="btn-danger" disabled={busy} onClick={() => onAction(a, "cancelled", note)}>Cancel</button>
            </div>}
            <button type="button" className="btn-outline btn-sm mt-3" disabled={busy} onClick={() => onAcknowledge(a)}>View {a.kind === "room" ? "booking" : "order"}</button>
          </article>)}
        </div>
        <div className="border-t border-slate-100 bg-slate-50 px-5 py-4 space-y-3">
          {alerts.some((a) => a.status !== "cancelled" && a.currentStatus === "requested" && canManage(a.kind)) && <label className="block text-sm font-medium">Message for the guest (optional)<input className="inp mt-2" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} disabled={busy} /></label>}
          <p className="text-xs text-slate-500" role="status">{alerts.length} unacknowledged {alerts.length === 1 ? "alert" : "alerts"}{cancelled ? " (includes cancellation)" : ""} · {silent ? "Sound is silent" : "Sound is playing"}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-outline flex-1" onClick={silence} disabled={silent} data-testid="silence-service-sound"><BellOff size={16} /> {silent ? "Silenced" : "Silence sound"}</button>
            {(!alarm.soundEnabled || alarm.blocked) && <button type="button" className="btn-outline" onClick={alarm.enableSound} disabled={alarm.enabling}><Volume2 size={16} /> {alarm.blocked ? "Resume sound" : "Enable sound"}</button>}
            <button type="button" className="btn-primary flex-1" disabled={busy} onClick={() => onAcknowledge(alerts.find((a) => a.status === "cancelled") || alerts[0])} data-testid="stop-service-sound">{cancelled ? "Mark as read & view" : "Acknowledge & view"}</button>
          </div>
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
