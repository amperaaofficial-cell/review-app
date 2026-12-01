import { useTablePage, usePagedTableQuery } from "@/console/TablePagination";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Send, Play, Pause, Eye, Download } from "lucide-react";
import { toast } from "sonner";
import { api, get, fmtDateTime, API_BASE, uid } from "@/lib/api";
import { Badge, TableWrap, Empty } from "@/console/kit";
import { Crud, Guard, run, dt, toIso } from "@/console/v3/kitv3";

const FB = [
  "new",
  "open",
  "in_progress",
  "awaiting_customer",
  "resolved",
  "closed",
];

export function FeedbackInbox({ storeId }) {
  const qc = useQueryClient();
  const [status, setStatus] = useState("");
  const [sel, setSel] = useState(null);
  const [text, setText] = useState("");
  const q = useQuery({
    queryKey: ["fb", storeId, status],
    queryFn: () => get(`/stores/${storeId}/feedback`, { status }),
  });
  const upd = async (body) => {
    const r = await run(() =>
      api.patch(`/stores/${storeId}/feedback/${sel.id}`, body),
    );
    if (r) {
      setSel(r.data);
      setText("");
      qc.invalidateQueries({ queryKey: ["fb", storeId] });
    }
  };
  const exportCsv = () => {
    const rows = (q.data?.items || []).map((t) => [
      t.number,
      t.category,
      t.status,
      t.name,
      t.contact,
      (t.messages?.[0]?.text || "").replace(/[\n,]/g, " "),
      t.created_at,
    ]);
    const blob = new Blob(
      [
        [
          "number,category,status,name,contact,message,created_at",
          ...rows.map((r) => r.join(",")),
        ].join("\n"),
      ],
      { type: "text/csv" },
    );
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "feedback.csv";
    a.click();
  };
  return (
    <Guard storeId={storeId} module="feedback">
      {(p) => (
        <div
          className="grid lg:grid-cols-[1fr_1.2fr] gap-4"
          data-testid="feedback-inbox"
        >
          <div className="space-y-2">
            <div className="flex gap-2 flex-wrap">
              <select
                className="inp h-9 w-auto"
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                data-testid="fb-status-filter"
              >
                <option value="">All statuses</option>
                {FB.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
              <button
                className="btn-outline btn-sm"
                onClick={exportCsv}
                disabled={!p.can("feedback", "export")}
                data-testid="fb-export"
              >
                <Download /> Export
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(q.data?.categories || {}).map(([c, n]) => (
                <Badge key={c} s="on">
                  {c}: {n}
                </Badge>
              ))}
            </div>
            {(q.data?.items || []).length === 0 ? (
              <div className="card">
                <Empty title="No feedback yet" />
              </div>
            ) : (
              q.data.items.map((t) => (
                <button
                  key={t.id}
                  onClick={() => setSel(t)}
                  className={`card p-3 w-full text-left ${sel?.id === t.id ? "border-[#2563EB]" : ""}`}
                  data-testid={`fb-ticket-${t.id}`}
                >
                  <div className="flex justify-between text-xs">
                    <b>
                      #{t.number} · {t.category}
                    </b>
                    <Badge
                      s={
                        t.status === "resolved"
                          ? "active"
                          : t.status === "new"
                            ? "pending"
                            : "on"
                      }
                    >
                      {t.status}
                    </Badge>
                  </div>
                  <p className="text-sm mt-1 line-clamp-2">
                    {t.messages?.[0]?.text}
                  </p>
                  <p className="text-[11px] text-[#64748B]">
                    {t.name || "Guest"} · {fmtDateTime(t.created_at)}
                  </p>
                </button>
              ))
            )}
          </div>
          {sel && (
            <div className="card p-4 space-y-3 h-fit" data-testid="fb-detail">
              <div className="flex gap-2 flex-wrap">
                <select
                  className="inp h-9 w-auto"
                  value={sel.status}
                  disabled={!p.can("feedback", "manage")}
                  onChange={(e) => upd({ status: e.target.value })}
                  data-testid="fb-status-select"
                >
                  {FB.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
                <input
                  className="inp h-9 w-48"
                  placeholder="Assign to (name/email)"
                  defaultValue={sel.assigned_to || ""}
                  onBlur={(e) =>
                    e.target.value !== (sel.assigned_to || "") &&
                    upd({ assigned_to: e.target.value })
                  }
                  data-testid="fb-assign"
                />
              </div>
              <p className="text-xs text-[#64748B]">
                Contact: {sel.contact || "—"}
              </p>
              {sel.images?.length > 0 && (
                <div className="flex gap-2">
                  {sel.images.map((u) => (
                    <img
                      key={u}
                      src={
                        u.startsWith("/")
                          ? `${API_BASE.replace(/\/api$/, "")}${u}`
                          : u
                      }
                      alt=""
                      className="h-16 w-16 rounded-[4px] object-cover"
                    />
                  ))}
                </div>
              )}
              {sel.messages?.map((m, i) => (
                <div
                  key={i}
                  className={`text-sm p-2.5 rounded-[4px] ${m.internal ? "bg-[#FFFBEB]" : m.by === "store" ? "bg-[#EFF6FF]" : "bg-[#F1F5F9]"}`}
                >
                  {m.internal && <b className="text-[10px]">INTERNAL · </b>}
                  {m.text}
                  <p className="text-[10px] text-[#94A3B8]">
                    {m.name || m.by} · {fmtDateTime(m.at)}
                  </p>
                </div>
              ))}
              <textarea
                className="inp"
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Write a reply or an internal note"
                data-testid="fb-reply-text"
              />
              <div className="flex gap-2">
                <button
                  className="btn-primary"
                  disabled={!text || !p.can("feedback", "manage")}
                  onClick={() => upd({ reply: text })}
                  data-testid="fb-reply-btn"
                >
                  <Send /> Reply to customer
                </button>
                <button
                  className="btn-outline"
                  disabled={!text || !p.can("feedback", "manage")}
                  onClick={() => upd({ note: text })}
                  data-testid="fb-note-btn"
                >
                  Add internal note
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </Guard>
  );
}

function RedeemBox({ storeId, disabled }) {
  const [code, setCode] = useState("");
  return (
    <div
      className="card p-4 flex gap-2 items-end"
      data-testid="offer-redeem-box"
    >
      <label className="flex-1">
        <span className="lbl">Validate a customer's offer code</span>
        <input
          className="inp uppercase"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          data-testid="offer-redeem-input"
        />
      </label>
      <button
        className="btn-primary"
        disabled={disabled || code.length < 4}
        onClick={async () => {
          const r = await run(
            () => api.post(`/stores/${storeId}/offers/redeem`, { code }),
            "Offer redeemed",
          );
          if (r) setCode("");
        }}
        data-testid="offer-redeem-btn"
      >
        Redeem
      </button>
    </div>
  );
}

export function Offers({ storeId }) {
  return (
    <Guard storeId={storeId} module="offers">
      {(p) => (
        <div className="space-y-4">
          <RedeemBox storeId={storeId} disabled={!p.can("offers", "manage")} />
          <Crud
            title="Offers"
            testid="offers"
            qkey={["offers", storeId]}
            url={`/stores/${storeId}/offers`}
            canCreate={p.can("offers", "create")}
            canEdit={p.can("offers", "edit")}
            canDelete={p.can("offers", "delete")}
            fields={[
              { k: "title", l: "Title", req: true },
              { k: "description", l: "Description", type: "text" },
              {
                k: "kind",
                l: "Type",
                type: "select",
                opts: ["percent", "fixed", "freebie", "package"],
                def: "percent",
              },
              { k: "value", l: "Value", type: "number", def: 10 },
              {
                k: "eligibility",
                l: "Who can claim",
                type: "select",
                opts: ["all", "loyalty", "returning", "birthday", "specific"],
                def: "all",
              },
              { k: "emails", l: "Specific customer emails (comma separated)" },
              { k: "starts", l: "Starts", type: "datetime-local" },
              { k: "ends", l: "Ends", type: "datetime-local" },
              { k: "max_redemptions", l: "Max total claims", type: "number" },
              {
                k: "per_customer_limit",
                l: "Per customer",
                type: "number",
                def: 1,
              },
              { k: "image_url", l: "Image URL" },
              { k: "terms", l: "Terms", type: "text" },
              { k: "active", l: "Active", type: "bool" },
            ]}
            toBody={(x) => ({
              title: x.title,
              description: x.description || "",
              kind: x.kind,
              value: Number(x.value || 0),
              eligibility: x.eligibility,
              customer_emails: String(
                x.emails || (x.customer_emails || []).join(","),
              )
                .split(",")
                .map((e) => e.trim())
                .filter(Boolean),
              starts_at: toIso(x.starts || dt(x.starts_at)),
              ends_at: toIso(x.ends || dt(x.ends_at)),
              max_redemptions: x.max_redemptions
                ? Number(x.max_redemptions)
                : null,
              per_customer_limit: Number(x.per_customer_limit || 1),
              terms: x.terms || "",
              image_url: x.image_url || null,
              active: !!x.active,
              translations: x.translations || {},
            })}
            columns={[
              { k: "title", l: "Offer" },
              { k: "kind", l: "Type", r: (r) => `${r.kind} ${r.value}` },
              { k: "eligibility", l: "Eligibility" },
              { k: "claimed", l: "Claimed" },
              { k: "redeemed", l: "Redeemed" },
              {
                k: "active",
                l: "Status",
                r: (r) => (r.active ? "Active" : "Off"),
              },
            ]}
          />
        </div>
      )}
    </Guard>
  );
}

export function Campaigns({ storeId }) {
  const qc = useQueryClient();
  const act = async (c, a) => {
    const r = await run(
      () => api.post(`/stores/${storeId}/campaigns/${c.id}/${a}`),
      null,
    );
    if (r) {
      toast.success(
        a === "run"
          ? `Delivered ${r.data.delivered} · not delivered ${r.data.not_delivered}`
          : "Updated",
      );
      qc.invalidateQueries({ queryKey: ["campaigns", storeId] });
    }
  };
  const preview = async (c) => {
    const r = await run(
      () => api.get(`/stores/${storeId}/campaigns/${c.id}/preview`),
      null,
    );
    if (r)
      toast(
        `${r.data.audience} consenting customers · channel ${r.data.channel_ready ? "ready" : "NOT configured"}`,
      );
  };
  return (
    <Guard storeId={storeId} module="marketing">
      {(p) => (
        <div className="space-y-3">
          <p className="text-xs text-[#64748B]">
            Only customers who opted in for the channel are reached. In-app
            messages are delivered now; email, WhatsApp and SMS are logged as
            “provider not configured” until their keys are added — nothing is
            reported as sent when it wasn't.
          </p>
          <Crud
            title="Smart revisit journeys"
            testid="campaigns"
            qkey={["campaigns", storeId]}
            url={`/stores/${storeId}/campaigns`}
            canCreate={p.can("marketing", "create")}
            canEdit={false}
            fields={[
              { k: "name", l: "Name", req: true },
              {
                k: "type",
                l: "Journey",
                type: "select",
                opts: [
                  "welcome",
                  "enroll_followup",
                  "birthday",
                  "reward_expiry",
                  "service_followup",
                  "new_product",
                  "inactive",
                  "milestone",
                  "custom",
                ],
                def: "welcome",
              },
              {
                k: "channel",
                l: "Channel",
                type: "select",
                opts: ["in_app", "email", "whatsapp", "sms"],
                def: "in_app",
              },
              {
                k: "segment",
                l: "Audience",
                type: "select",
                opts: ["all", "loyalty", "inactive", "birthday_month", "new"],
                def: "all",
              },
              {
                k: "inactive_days",
                l: "Inactive for (days)",
                type: "number",
                def: 30,
              },
              { k: "title", l: "Message title", req: true },
              { k: "body", l: "Message", type: "text" },
              {
                k: "schedule",
                l: "Schedule (optional)",
                type: "datetime-local",
              },
            ]}
            toBody={(x) => ({
              name: x.name,
              type: x.type,
              channel: x.channel,
              segment: x.segment,
              inactive_days: Number(x.inactive_days || 30),
              title: x.title,
              body: x.body,
              schedule_at: toIso(x.schedule),
            })}
            columns={[
              { k: "name", l: "Name" },
              { k: "type", l: "Journey" },
              { k: "channel", l: "Channel" },
              {
                k: "status",
                l: "Status",
                r: (r) => (
                  <Badge s={r.status === "completed" ? "active" : "pending"}>
                    {r.status}
                  </Badge>
                ),
              },
              {
                k: "stats",
                l: "Result",
                r: (r) =>
                  r.stats
                    ? `${r.stats.delivered}/${r.stats.audience} delivered`
                    : "—",
              },
            ]}
            extraRow={(r) => (
              <>
                <button
                  className="btn-icon"
                  onClick={() => preview(r)}
                  aria-label="Preview audience"
                  data-testid={`campaign-preview-${r.id}`}
                >
                  <Eye />
                </button>
                <button
                  className="btn-icon"
                  disabled={!p.can("marketing", "publish")}
                  onClick={() => act(r, "run")}
                  aria-label="Send now"
                  data-testid={`campaign-run-${r.id}`}
                >
                  <Play />
                </button>
                <button
                  className="btn-icon"
                  disabled={!p.can("marketing", "unpublish")}
                  onClick={() =>
                    act(r, r.status === "paused" ? "resume" : "pause")
                  }
                  aria-label="Pause"
                  data-testid={`campaign-pause-${r.id}`}
                >
                  <Pause />
                </button>
              </>
            )}
          />
        </div>
      )}
    </Guard>
  );
}

export function Bookings({ storeId }) {
  const qc = useQueryClient();
  const q = usePagedTableQuery({
    queryKey: ["bookings", storeId],
    url: `/stores/${storeId}/bookings`,
  });
  const set = async (b, status) => {
    if (
      await run(() =>
        api.patch(`/stores/${storeId}/bookings/${b.id}`, { status }),
      )
    )
      qc.invalidateQueries({ queryKey: ["bookings", storeId] });
  };
  return (
    <Guard storeId={storeId} module="bookings">
      {(p) => (
        <TableWrap pagination={q.paging}>
          {!q.data?.length ? (
            <Empty title="No booking requests yet" />
          ) : (
            <table className="tbl" data-testid="bookings-table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Service</th>
                  <th>Customer</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {q.data.map((b) => (
                  <tr key={b.id}>
                    <td>{String(b.preferred_at).slice(0, 10)}</td>
                    <td>
                      {b.service}
                      <p className="text-[11px] text-[#64748B]">{b.notes}</p>
                    </td>
                    <td>
                      {b.name} · {b.phone}
                    </td>
                    <td>
                      <select
                        className="inp h-8"
                        value={b.status}
                        disabled={!p.can("bookings", "manage")}
                        onChange={(e) => set(b, e.target.value)}
                        data-testid={`booking-status-${b.id}`}
                      >
                        {[
                          "requested",
                          "confirmed",
                          "declined",
                          "completed",
                          "cancelled",
                        ].map((s) => (
                          <option key={s}>{s}</option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </TableWrap>
      )}
    </Guard>
  );
}

export function Loyalty({ storeId }) {
  const qc = useQueryClient();
  const paging = useTablePage(storeId);
  const q = useQuery({
    queryKey: ["loyalty", storeId, paging.page, paging.size],
    queryFn: () => get(`/stores/${storeId}/loyalty`, { page: paging.page, size: paging.size }),
  });
  const [f, setF] = useState({ customer_email: "", kind: "visit", amount: "" });
  const [cfg, setCfg] = useState(null);
  const c = cfg || q.data?.config;
  const award = async (e) => {
    e.preventDefault();
    const r = await run(
      () =>
        api.post(`/stores/${storeId}/loyalty/award`, {
          ...f,
          amount: Number(f.amount || 0),
          idempotency_key: uid(),
        }),
      null,
    );
    if (r) {
      toast.success(`+${r.data.points_added} points`);
      qc.invalidateQueries({ queryKey: ["loyalty", storeId] });
    }
  };
  return (
    <Guard storeId={storeId} module="points">
      {(p) => (
        <div className="space-y-4" data-testid="loyalty-admin">
          <form
            onSubmit={award}
            className="card p-4 grid sm:grid-cols-4 gap-2 items-end"
          >
            <label className="sm:col-span-2">
              <span className="lbl">Customer email</span>
              <input
                className="inp"
                type="email"
                required
                value={f.customer_email}
                onChange={(e) => setF({ ...f, customer_email: e.target.value })}
                data-testid="award-email"
              />
            </label>
            <label>
              <span className="lbl">Verified</span>
              <select
                className="inp"
                value={f.kind}
                onChange={(e) => setF({ ...f, kind: e.target.value })}
                data-testid="award-kind"
              >
                <option value="visit">Visit</option>
                <option value="purchase">Purchase (amount)</option>
                <option value="adjust">Adjust points</option>
              </select>
            </label>
            <label>
              <span className="lbl">Amount / points</span>
              <input
                className="inp"
                type="number"
                value={f.amount}
                onChange={(e) => setF({ ...f, amount: e.target.value })}
                data-testid="award-amount"
              />
            </label>
            <button
              className="btn-primary sm:col-span-4"
              disabled={!p.can("points", "manage")}
              data-testid="award-btn"
            >
              Record verified transaction
            </button>
          </form>
          {c && (
            <div className="card p-4 grid sm:grid-cols-3 gap-3">
              {[
                ["points_per_visit", "Points per visit"],
                ["points_per_100", "Points per ₹100"],
                ["birthday_points", "Birthday points"],
              ].map(([k, l]) => (
                <label key={k}>
                  <span className="lbl">{l}</span>
                  <input
                    className="inp"
                    type="number"
                    value={c[k]}
                    onChange={(e) =>
                      setCfg({ ...c, [k]: Number(e.target.value) })
                    }
                    data-testid={`loyalty-cfg-${k}`}
                  />
                </label>
              ))}
              <label className="sm:col-span-3">
                <span className="lbl">Tiers (name:min points, …)</span>
                <input
                  className="inp"
                  value={(c.tiers || [])
                    .map((t) => `${t.name}:${t.min}`)
                    .join(", ")}
                  onChange={(e) =>
                    setCfg({
                      ...c,
                      tiers: e.target.value
                        .split(",")
                        .map((x) => {
                          const [n, m] = x.split(":");
                          return {
                            name: (n || "").trim(),
                            min: Number(m || 0),
                          };
                        })
                        .filter((x) => x.name),
                    })
                  }
                  data-testid="loyalty-cfg-tiers"
                />
              </label>
              <label className="sm:col-span-3">
                <span className="lbl">Milestones (visits:bonus, …)</span>
                <input
                  className="inp"
                  value={(c.milestones || [])
                    .map((t) => `${t.visits}:${t.points}`)
                    .join(", ")}
                  onChange={(e) =>
                    setCfg({
                      ...c,
                      milestones: e.target.value
                        .split(",")
                        .map((x) => {
                          const [v, pt] = x.split(":");
                          return {
                            visits: Number(v || 0),
                            points: Number(pt || 0),
                          };
                        })
                        .filter((x) => x.visits),
                    })
                  }
                  data-testid="loyalty-cfg-milestones"
                />
              </label>
              <button
                className="btn-outline"
                disabled={!p.can("points", "configure")}
                onClick={() =>
                  run(() =>
                    api.put(`/stores/${storeId}/loyalty/config`, {
                      points_enabled: true,
                      ...c,
                    }),
                  )
                }
                data-testid="loyalty-cfg-save"
              >
                Save rules
              </button>
            </div>
          )}
          <TableWrap pagination={{ ...paging, total: q.data?.total, busy: q.isFetching }}>
            <table className="tbl">
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Points</th>
                  <th>Visits</th>
                  <th>Level</th>
                  <th>Last visit</th>
                </tr>
              </thead>
              <tbody>
                {(q.data?.accounts || []).map((a) => (
                  <tr key={a.id}>
                    <td>
                      {a.name} <span className="text-[#64748B]">{a.email}</span>
                    </td>
                    <td>{a.points}</td>
                    <td>{a.visits || 0}</td>
                    <td>{a.tier || "—"}</td>
                    <td>{fmtDateTime(a.last_visit_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
          <a
            className="btn-outline btn-sm"
            href={`${API_BASE}/stores/${storeId}/customers?export=1`}
            data-testid="customers-export"
          >
            <Download /> Export customers CSV
          </a>
        </div>
      )}
    </Guard>
  );
}
