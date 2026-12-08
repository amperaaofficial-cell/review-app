import { useTablePage } from "@/console/TablePagination";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, X, Plus, Gift } from "lucide-react";
import { toast } from "sonner";
import { api, get, errMsg, uid, fmtDateTime, fmtDate } from "@/lib/api";
import { usePerms } from "@/console/v3/kitv3";
import {
  Loading,
  Empty,
  Field,
  Toggle,
  Badge,
  TableWrap,
} from "@/console/kit";

function Program({ storeId, program, onSaved, disabled }) {
  const [f, setF] = useState({
    target: 10,
    reward_description: "",
    conditions: "",
    expiry_days: "",
    active_from: "",
    active_to: "",
    active: true,
  });
  useEffect(() => {
    if (program)
      setF({
        ...program,
        expiry_days: program.expiry_days ?? "",
        active_from: program.active_from?.slice(0, 10) || "",
        active_to: program.active_to?.slice(0, 10) || "",
      });
  }, [program]);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const save = async (e) => {
    e.preventDefault();
    if (disabled) return;
    try {
      await api.put(`/stores/${storeId}/stamps/program`, {
        target: Number(f.target),
        reward_description: f.reward_description,
        conditions: f.conditions,
        active: f.active,
        expiry_days: f.expiry_days ? Number(f.expiry_days) : null,
        active_from: f.active_from
          ? new Date(f.active_from).toISOString()
          : null,
        active_to: f.active_to ? new Date(f.active_to).toISOString() : null,
      });
      toast.success("Program saved");
      onSaved();
    } catch (err) {
      toast.error(errMsg(err));
    }
  };
  return (
    <form
      onSubmit={save}
      className="card p-5 space-y-4"
      data-testid="stamp-program-form"
    >
      <fieldset disabled={disabled} className="space-y-4">
      <p className="text-sm font-bold">Program settings</p>
      <div className="grid sm:grid-cols-2 gap-4">
        <Field label="Stamps required">
          <input
            type="number"
            min="1"
            max="50"
            className="inp"
            value={f.target}
            onChange={(e) => set("target", e.target.value)}
            data-testid="stamp-target-input"
          />
        </Field>
        <Field label="Card validity (days)" hint="Blank = no expiry">
          <input
            type="number"
            min="1"
            className="inp"
            value={f.expiry_days}
            onChange={(e) => set("expiry_days", e.target.value)}
            data-testid="stamp-expiry-input"
          />
        </Field>
        <Field label="Active from">
          <input
            type="date"
            className="inp"
            value={f.active_from}
            onChange={(e) => set("active_from", e.target.value)}
            data-testid="stamp-from-input"
          />
        </Field>
        <Field label="Active until">
          <input
            type="date"
            className="inp"
            value={f.active_to}
            onChange={(e) => set("active_to", e.target.value)}
            data-testid="stamp-to-input"
          />
        </Field>
      </div>
      <Field label="Reward">
        <input
          className="inp"
          required
          value={f.reward_description}
          onChange={(e) => set("reward_description", e.target.value)}
          data-testid="stamp-reward-input"
        />
      </Field>
      <Field label="Conditions">
        <textarea
          rows={2}
          className="inp"
          value={f.conditions || ""}
          onChange={(e) => set("conditions", e.target.value)}
          data-testid="stamp-conditions-input"
        />
      </Field>
      <Toggle
        label="Program active"
        checked={f.active}
        onChange={(v) => set("active", v)}
        testid="stamp-active-toggle"
      />
      <button className="btn-primary" data-testid="stamp-program-save">
        Save program
      </button>
      </fieldset>
    </form>
  );
}

export default function StampsManager({ storeId, store }) {
  const qc = useQueryClient();
  const perms = usePerms(storeId);
  const enabled = !!store?.features?.stamp_cards && perms.can("loyalty");
  const requestsPaging = useTablePage(storeId);
  const cardsPaging = useTablePage(storeId);
  const q = useQuery({
    queryKey: ["stamps", storeId, requestsPaging.page, requestsPaging.size, cardsPaging.page, cardsPaging.size],
    queryFn: () => get(`/stores/${storeId}/stamps`, { status: "pending", requests_page: requestsPaging.page, requests_size: requestsPaging.size, cards_page: cardsPaging.page, cards_size: cardsPaging.size }),
    enabled,
  });
  const [busy, setBusy] = useState(null);
  if (!perms.ready) return <Loading rows={6} />;
  if (!enabled) return null;
  if (q.isLoading) return <Loading rows={6} />;
  const refresh = () => qc.invalidateQueries({ queryKey: ["stamps", storeId] });
  const act = async (id, fn, msg) => {
    setBusy(id);
    try {
      await fn();
      toast.success(msg);
      refresh();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
    }
  };
  const { program, requests, cards, transactions } = q.data;
  const pending = requests.filter((r) => r.status === "pending");
  const rewards = !!store.features?.rewards;

  return (
    <div className="space-y-4">
      {!store.features?.customer_auth && (
        <div className="card p-3 text-sm text-[#B45309] bg-[#FFFBEB]">
          Customer login is disabled, so customers cannot join from the public
          page.
        </div>
      )}
      <div className="grid xl:grid-cols-[minmax(0,1fr)_380px] gap-4">
        <div className="space-y-4 min-w-0">
          <TableWrap pagination={{ ...requestsPaging, total: q.data?.requests_total, busy: q.isFetching }}>
            <div className="px-4 py-3 border-b border-[#DFE7F2] flex items-center justify-between">
              <p className="text-sm font-bold">Enrollment requests</p>
              <Badge s="pending">{pending.length} pending</Badge>
            </div>
            {pending.length === 0 ? (
              <Empty
                title="No pending requests"
                testid="stamp-requests-empty"
              />
            ) : (
              <table className="tbl">
                <tbody>
                  {pending.map((r) => (
                    <tr key={r.id} data-testid={`stamp-request-row-${r.id}`}>
                      <td>
                        <p className="font-semibold">{r.customer_name}</p>
                        <p className="text-xs text-[#64748B]">
                          {r.customer_email}
                        </p>
                      </td>
                      <td className="text-xs text-[#64748B] whitespace-nowrap">
                        {fmtDateTime(r.requested_at)}
                      </td>
                      <td className="text-right whitespace-nowrap">
                        <button
                          className="btn-primary btn-sm"
                          disabled={busy === r.id || !perms.can("loyalty", "manage")}
                          onClick={() =>
                            act(
                              r.id,
                              () =>
                                api.post(
                                  `/stores/${storeId}/stamps/requests/${r.id}/approve`,
                                ),
                              "Approved — card issued",
                            )
                          }
                          data-testid={`stamp-approve-${r.id}`}
                        >
                          <Check /> Approve
                        </button>{" "}
                        <button
                          className="btn-danger btn-sm"
                          disabled={busy === r.id || !perms.can("loyalty", "manage")}
                          onClick={() =>
                            act(
                              r.id,
                              () =>
                                api.post(
                                  `/stores/${storeId}/stamps/requests/${r.id}/reject`,
                                ),
                              "Request rejected",
                            )
                          }
                          data-testid={`stamp-reject-${r.id}`}
                        >
                          <X /> Reject
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </TableWrap>
          <TableWrap pagination={{ ...cardsPaging, total: q.data?.cards_total, busy: q.isFetching }}>
            <div className="px-4 py-3 border-b border-[#DFE7F2]">
              <p className="text-sm font-bold">Stamp cards</p>
            </div>
            {cards.length === 0 ? (
              <Empty title="No cards issued yet" />
            ) : (
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Customer</th>
                    <th>Progress</th>
                    <th>Status</th>
                    <th className="text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {cards.map((c) => (
                    <tr key={c.id} data-testid={`stamp-card-row-${c.id}`}>
                      <td>
                        <p className="font-semibold">{c.customer_name}</p>
                        <p className="text-xs text-[#64748B]">
                          {c.customer_email}
                        </p>
                      </td>
                      <td className="whitespace-nowrap">
                        <span
                          className="font-bold tabular-nums"
                          data-testid={`stamp-card-count-${c.id}`}
                        >
                          {c.stamps}/{c.target}
                        </span>
                        <span className="text-xs text-[#64748B] ml-2">
                          cycle {c.cycle}
                        </span>
                      </td>
                      <td className="whitespace-nowrap">
                        <Badge
                          s={c.status}
                          testid={`stamp-card-status-${c.id}`}
                        />
                        {c.claim_requested_at && (
                          <span className="block text-[10px] text-[#1D4ED8] mt-1">
                            Customer claimed
                          </span>
                        )}
                      </td>
                      <td className="text-right whitespace-nowrap">
                        {c.status === "active" && (
                          <button
                            className="btn-outline btn-sm"
                            disabled={busy === c.id || !perms.can("loyalty", "manage")}
                            onClick={() =>
                              act(
                                c.id,
                                () =>
                                  api.post(
                                    `/stores/${storeId}/stamps/cards/${c.id}/stamp`,
                                    { idempotency_key: uid() },
                                  ),
                                "Stamp added",
                              )
                            }
                            data-testid={`stamp-grant-${c.id}`}
                          >
                            <Plus /> Stamp
                          </button>
                        )}
                        {c.status === "reward_ready" && rewards && (
                          <button
                            className="btn-primary btn-sm"
                            disabled={busy === c.id || !perms.can("loyalty", "manage") || !perms.can("rewards", "manage")}
                            onClick={() =>
                              window.confirm(
                                "Confirm reward handed over to the customer?",
                              ) &&
                              act(
                                c.id,
                                () =>
                                  api.post(
                                    `/stores/${storeId}/stamps/cards/${c.id}/redeem`,
                                    { idempotency_key: uid() },
                                  ),
                                "Reward redeemed",
                              )
                            }
                            data-testid={`stamp-redeem-${c.id}`}
                          >
                            <Gift /> Redeem
                          </button>
                        )}
                        {c.status === "reward_ready" && !rewards && (
                          <span className="text-xs text-[#64748B]">
                            Rewards module off
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </TableWrap>
        </div>
        <div className="space-y-4">
          <Program storeId={storeId} program={program} onSaved={refresh} disabled={!perms.can("loyalty", "configure")} />
          <div className="card p-4">
            <p className="text-sm font-bold mb-2">Transaction history</p>
            {transactions.length === 0 ? (
              <p className="text-xs text-[#64748B]">No transactions yet.</p>
            ) : (
              <ul
                className="divide-y divide-[#EEF2F8]"
                data-testid="stamp-transactions"
              >
                {transactions.map((t) => (
                  <li
                    key={t.id}
                    className="py-2 flex justify-between gap-2 text-xs"
                  >
                    <span>
                      <Badge
                        s={t.type === "redeem" ? "reward_ready" : "active"}
                      >
                        {t.type}
                      </Badge>{" "}
                      <span className="text-[#64748B]">by {t.by_email}</span>
                    </span>
                    <span className="text-[#64748B] whitespace-nowrap">
                      {fmtDate(t.created_at)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
