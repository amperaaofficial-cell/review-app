import SearchableSelect from "@/console/SearchableSelect";
import PasswordResetButton from "./PasswordResetButton";
import { TableWrap, useTablePage } from "./TablePagination";
import { useState } from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, get, errMsg, fmtDateTime } from "@/lib/api";
import { toast } from "sonner";
import { Guard, usePerms } from "@/console/v3/kitv3";
import { money } from "@/storefront/hooks";
import { Modal } from "@/console/kit";

export default function Customers({ storeId, global = false }) {
  return global ? <Directory global /> : <Guard storeId={storeId} module="customers">{() => <Directory storeId={storeId} />}</Guard>;
}

function Directory({ storeId, global = false }) {
  const perms = usePerms(storeId);
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [segment, setSegment] = useState("all");
  const [sid, setSid] = useState("");
  const [dates, setDates] = useState({ start: "", end: "" });
  const [accountStatus, setAccountStatus] = useState("all");
  const [active, setActive] = useState("all");
  const [selected, setSelected] = useState(null);
  const [edit, setEdit] = useState(null);
  const [busy, setBusy] = useState(false);
  const stores = useQuery({ queryKey: ["all-stores"], queryFn: () => get("/super/stores/all"), enabled: global });
  const endpoint = global ? "/super/customer-contacts" : `/stores/${storeId}/customer-contacts`;
  const paging = useTablePage([storeId, global, search, segment, sid, active, accountStatus, dates]);
  const q = useQuery({ queryKey: ["customer-contacts", storeId, global, search, segment, sid, active, accountStatus, dates, paging.page, paging.size],
    queryFn: () => get(endpoint, { page: paging.page, size: paging.size, search, segment, ...(dates.start ? { start: dates.start } : {}), ...(dates.end ? { end: dates.end } : {}), ...(global ? { store_id: sid, active, account_status: accountStatus } : {}) }),
  });
  const rows = q.data?.items || [];
  const detail = useInfiniteQuery({ queryKey: ["contact-detail", selected?.store_id, selected?.id], initialPageParam: 1,
    queryFn: ({ pageParam }) => get(global ? `/super/customer-contacts/${selected.store_id}/${selected.id}` : `/stores/${storeId}/customer-contacts/${selected.id}`, { page: pageParam }),
    getNextPageParam: (last, pages) => pages.reduce((n, p) => n + p.items.length, 0) < last.total ? pages.length + 1 : undefined, enabled: !!selected,
  });
  const contact = detail.data?.pages[0]?.customer || selected;
  const refresh = () => { qc.invalidateQueries({ queryKey: ["customer-contacts"] }); qc.invalidateQueries({ queryKey: ["contact-detail"] }); };
  const access = async () => {
    const reason = window.prompt(`Reason to ${contact.active === false ? "reactivate" : "deactivate"} this store relationship:`);
    if (!reason || reason.trim().length < 3) return;
    setBusy(true);
    try { await api.patch(`/super/customer-contacts/${contact.store_id}/${contact.id}/access`, { active: contact.active === false, version: contact.version, reason }); refresh(); }
    catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  const storeList = Array.isArray(stores.data) ? stores.data : stores.data?.items || [];
  return <div className="space-y-4">
    <div className="card p-4 flex flex-wrap gap-3 items-end">
      <label className="flex-1"><span className="lbl">Search customers</span><input className="inp" maxLength={120} placeholder="Name, phone or email" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
      {global && <><label><span className="lbl">Store</span><SearchableSelect className="inp" value={sid} onChange={(e) => setSid(e.target.value)}><option value="">All stores</option>{storeList.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</SearchableSelect></label><label><span className="lbl">Store access</span><SearchableSelect className="inp" value={active} onChange={(e) => setActive(e.target.value)}>{["all", "active", "inactive"].map((s) => <option key={s}>{s}</option>)}</SearchableSelect></label></>}
      {global && <label><span className="lbl">Account status</span><SearchableSelect className="inp" value={accountStatus} onChange={(e) => setAccountStatus(e.target.value)}>{["all", "active", "inactive", "guest"].map((s) => <option key={s}>{s}</option>)}</SearchableSelect></label>}
      <label><span className="lbl">Activity</span><SearchableSelect className="inp" value={segment} onChange={(e) => setSegment(e.target.value)}>{[["all", "All customers"], ["recent", "Added in last 30 days"], ["returning", "Returning customers"], ["orders", "With orders"], ["bookings", "With room bookings"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</SearchableSelect></label>
      {[["start", "Created from (UTC)"], ["end", "Created through (UTC)"]].map(([key, title]) => <label key={key}><span className="lbl">{title}</span><input className="inp" type="date" value={dates[key]} onChange={(e) => setDates({ ...dates, [key]: e.target.value })} /></label>)}
      {!global && perms.can("customers", "create") && <button className="btn-primary" onClick={() => setEdit({ name: "", phone: "", email: "", notes: "" })}>Add Customer</button>}
    </div>
    {q.isError && <p role="alert">{errMsg(q.error)}</p>}
    <TableWrap pagination={{ ...paging, total: q.data?.total, busy: q.isFetching }}><table className="service-table w-full text-sm text-left"><thead className="bg-slate-50"><tr>{[...(global ? ["Store"] : []), "Customer", "Contact", "Orders / bookings", "Last activity", "Created", "Access", "Actions"].map((h) => <th className="p-3" key={h}>{h}</th>)}</tr></thead><tbody>{rows.map((r) => <tr className="border-t" key={r.id}>
      {global && <td className="p-3" data-label="Store">{r.store_name}</td>}
      <td className="p-3" data-label="Customer">{r.name}</td><td className="p-3" data-label="Contact">{r.phone}<small className="block">{r.email}</small></td>
      <td className="p-3" data-label="Orders / bookings">{r.total_orders || 0} / {r.total_bookings || 0}</td><td className="p-3" data-label="Last activity">{r.last_activity_at ? fmtDateTime(r.last_activity_at) : "—"}</td><td className="p-3" data-label="Created">{fmtDateTime(r.created_at)}</td><td className="p-3" data-label="Access">{r.active === false ? "Inactive" : "Active"}{<small className="block">{r.customer_id ? r.account_active === true ? "Account active" : r.account_active === false ? "Account disabled" : "Account unavailable" : "Guest contact"}</small>}</td>
      <td className="p-3" data-label="Actions"><button className="btn-outline btn-sm" onClick={() => setSelected(r)}>View</button>{!global && perms.can("customers", "edit") && <button className="btn-ghost btn-sm" onClick={() => setEdit(r)}>Edit</button>}</td>
    </tr>)}</tbody></table>{!q.isLoading && !rows.length && <p className="p-4 hint">No matching customers.</p>}</TableWrap>

    <Modal open={!!edit} onClose={() => !busy && setEdit(null)} title={edit?.id ? "Edit customer" : "Add customer"}>
      {edit && <form className="space-y-3" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true);
        const payload = { name: edit.name, phone: edit.phone, email: edit.email || null, notes: edit.notes || "", version: edit.version || 1 };
        try { if (edit.id) await api.patch(`/stores/${storeId}/customer-contacts/${edit.id}`, payload); else await api.post(`/stores/${storeId}/customer-contacts`, payload); setEdit(null); refresh(); toast.success("Customer saved"); }
        catch (error) { toast.error(errMsg(error)); } finally { setBusy(false); }
      }}>{[["name", "Full name", "text"], ["phone", "Phone", "tel"], ["email", "Email (optional)", "email"], ["notes", "Internal note (optional)", "text"]].map(([key, title, type]) => <label className="block" key={key}><span className="lbl">{title}</span><input className="inp" required={["name", "phone"].includes(key)} type={type} maxLength={key === "notes" ? 500 : key === "name" ? 80 : key === "phone" ? 30 : 254} value={edit[key] || ""} onChange={(e) => setEdit({ ...edit, [key]: e.target.value })} /></label>)}<button className="btn-primary" disabled={busy}>Save customer</button></form>}
    </Modal>
    <Modal open={!!selected} onClose={() => setSelected(null)} title={contact?.name || "Customer"}>
      {detail.isError && <p role="alert">{errMsg(detail.error)}</p>}
      {contact && <div className="space-y-3">
        {(detail.data?.pages[0]?.activity || []).map((a) => <p key={a._id} className="hint">{a._id === "order" ? "Orders" : "Room bookings"}: {a.count} | First visit {fmtDateTime(a.first)} | Last {a._id === "order" ? "order" : "booking"} {fmtDateTime(a.last)}</p>)}
        <p>{contact.phone} · {contact.email}</p><p className="hint">{contact.notes}</p>
        {global && <button className="btn-outline" disabled={busy} onClick={access}>{contact.active === false ? "Reactivate" : "Deactivate"} store access</button>}
        {global && contact.customer_id && <AccountActions customerId={contact.customer_id} onChanged={refresh} />}
        {contact.customer_id && (global || perms.can("customers", "edit")) && <PasswordResetButton endpoint={`/stores/${global ? contact.store_id : storeId}/customer-contacts/${contact.id}/password`} name={contact.name || contact.email} />}
        <h3 className="font-bold">Orders and bookings</h3>
        {(detail.data?.pages || []).flatMap((p) => p.items).map((r) => <div key={r.id} className="border rounded-lg p-3 text-sm"><b>{r.number}</b> · {r.status}<p>{r.table || r.items[0]?.name}</p><p>{fmtDateTime(r.created_at)}</p>{r.check_in && <p>{r.check_in} → {r.check_out}</p>}<p>{money(r, r.total)} · Paid {money(r, r.paid_amount || 0)}</p></div>)}
        {detail.hasNextPage && <button className="btn-outline" onClick={() => detail.fetchNextPage()}>Load 20 More</button>}
        <details><summary className="font-bold cursor-pointer">Customer audit history</summary>{(detail.data?.pages[0]?.audit || []).map((a) => <p className="hint py-1" key={a.id}>{a.action} · {a.actor_email} · {fmtDateTime(a.created_at)}</p>)}</details>
      </div>}
    </Modal>
    {global && <AssistanceRequests />}
  </div>;
}

function AccountActions({ customerId, onChanged }) {
  const [busy, setBusy] = useState(false);
  const apply = async (action) => {
    if (action === "anonymize" && !window.confirm("Anonymize this account and linked contact profiles? This cannot be undone. Financial, booking and audit records are retained for separate retention review.")) return;
    const reason = window.prompt(`Reason for account ${action}:`);
    if (!reason || reason.trim().length < 3) return;
    const anonymizeHistory = action === "anonymize" && window.confirm("Has retention eligibility been reviewed for historical contact details? Choose OK to also redact customer names, phones, emails and notes from this account?s order and booking snapshots. Financial values and records remain intact.");
    setBusy(true);
    try { await api.post(`/super/customer-accounts/${customerId}/action`, { action, reason, anonymize_history: anonymizeHistory }); toast.success("Account updated"); onChanged(); }
    catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  return <details><summary className="cursor-pointer text-sm font-semibold">Global customer account actions</summary><p className="hint my-2">Applies across all stores. Review retention requirements before anonymizing.</p><div className="flex gap-2 flex-wrap">{["deactivate", "reactivate", "anonymize"].map((a) => <button key={a} className="btn-outline capitalize" disabled={busy} onClick={() => apply(a)}>{a}</button>)}</div></details>;
}

function AssistanceRequests() {
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ["account-assistance", page], queryFn: () => get("/super/account-assistance", { page }) });
  return <section className="card p-4 space-y-3"><h2 className="font-bold">Account assistance and privacy requests</h2>{q.isError && <p role="alert">{errMsg(q.error)}</p>}
    {(q.data?.items || []).map((r) => <article className="border rounded-xl p-3 space-y-2" key={r.id}><p className="font-semibold">{r.account.name} · {r.account.email}</p><p className="text-sm whitespace-pre-wrap">{r.body}</p><p className="hint">{r.status} · {fmtDateTime(r.created_at)}</p>{r.review_note && <p className="hint">{r.review_note}</p>}<AccountActions customerId={r.customer_id} onChanged={() => q.refetch()} /><button className="btn-outline btn-sm" onClick={async () => {
      const note = window.prompt("Support review note:"); if (!note || note.trim().length < 3) return;
      try { await api.patch(`/super/account-assistance/${r.id}`, { status: r.status === "pending" ? "reviewing" : "completed", note }); q.refetch(); }
      catch (e) { toast.error(errMsg(e)); }
    }}>{r.status === "pending" ? "Start review" : "Mark reviewed"}</button></article>)}
    <div className="flex gap-2"><button className="btn-outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button><button className="btn-outline" disabled={page * 20 >= (q.data?.total || 0)} onClick={() => setPage(page + 1)}>Next 20</button></div>
  </section>;
}
