import { useTablePage, usePagedTableQuery } from "@/console/TablePagination";
import { useState, useEffect } from "react";
import { ServiceTeamForm } from "@/console/ServiceDesk";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { QRCodeCanvas } from "qrcode.react";
import {
  ArrowUp,
  ArrowDown,
  Copy,
  Download,
  RefreshCw,
  Link2,
} from "lucide-react";
import { toast } from "sonner";
import { api, get, errMsg, PUBLIC_ORIGIN, API_BASE, fmtDate } from "@/lib/api";
import { copyText } from "@/lib/clipboard";
import { Stat, Badge, TableWrap, Empty } from "@/console/kit";
import { useRange, DateFilter } from "@/console/Analytics";
import { Crud, Guard, run } from "@/console/v3/kitv3";

export function AiSettings({ storeId }) {
  const q = useQuery({
    queryKey: ["ai", storeId],
    queryFn: () => get(`/stores/${storeId}/ai`),
  });
  const [s, setS] = useState(null);
  useEffect(() => {
    if (q.data)
      setS({
        mode: "manual",
        daily_limit: 100,
        monthly_limit: 1500,
        monthly_budget_usd: 5,
        max_regenerations: 3,
        max_tokens: 350,
        ...q.data.settings,
      });
  }, [q.data]);
  return (
    <Guard storeId={storeId} module="ai">
      {(p) =>
        s && (
          <div className="space-y-4" data-testid="ai-settings">
            <div className="grid sm:grid-cols-4 gap-3">
              <Stat
                label="AI drafts this month"
                value={q.data.usage.n}
                testid="ai-usage-month"
              />
              <Stat label="Today" value={q.data.usage.today} />
              <Stat
                label="Est. cost (USD)"
                value={Number(q.data.usage.cost || 0).toFixed(3)}
              />
              <Stat
                label="Model"
                value={q.data.configured ? q.data.model : "Not configured"}
              />
            </div>
            <div className="card p-4 grid sm:grid-cols-3 gap-3">
              <label>
                <span className="lbl">Assistance mode</span>
                <select
                  className="inp"
                  value={s.mode}
                  onChange={(e) => setS({ ...s, mode: e.target.value })}
                  data-testid="ai-mode-select"
                >
                  {["manual", "ai", "hybrid", "disabled"].map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
              </label>
              {[
                ["daily_limit", "Daily request limit"],
                ["monthly_limit", "Monthly request limit"],
                ["monthly_budget_usd", "Monthly budget (USD)"],
                ["max_regenerations", "Drafts per visitor per day"],
                ["max_tokens", "Max tokens per draft"],
              ].map(([k, l]) => (
                <label key={k}>
                  <span className="lbl">{l}</span>
                  <input
                    type="number"
                    className="inp"
                    value={s[k]}
                    onChange={(e) =>
                      setS({ ...s, [k]: Number(e.target.value) })
                    }
                    data-testid={`ai-${k}`}
                  />
                </label>
              ))}
              <button
                className="btn-primary sm:col-span-3"
                disabled={!p.can("ai", "configure")}
                onClick={() => run(() => api.put(`/stores/${storeId}/ai`, s))}
                data-testid="ai-save-btn"
              >
                Save AI settings
              </button>
            </div>
            <div className="card p-4">
              <p className="text-sm font-bold mb-2">
                Review topics available to customers
              </p>
              <div className="flex flex-wrap gap-2">
                {q.data.topics.map((t) => (
                  <Badge key={t.id} s={t.active ? "on" : "off"}>
                    {t.labels.en} · {t.labels.hi || "—"} · {t.labels.gu || "—"}
                  </Badge>
                ))}
              </div>
              <p className="hint mt-2">Topics are managed by Super Admin.</p>
            </div>
          </div>
        )
      }
    </Guard>
  );
}

const SECTIONS = [
  "offers",
  "featured",
  "catalogs",
  "review_cta",
  "loyalty",
  "booking",
  "gallery",
  "info",
];

export function HomepageBuilder({ storeId, store }) {
  const qc = useQueryClient();
  const [secs, setSecs] = useState(() => {
    const cur =
      store.home_sections ||
      SECTIONS.map((k) => ({ key: k, visible: k !== "gallery" }));
    return [
      ...cur,
      ...SECTIONS.filter((k) => !cur.some((c) => c.key === k)).map((k) => ({
        key: k,
        visible: false,
      })),
    ];
  });
  const mv = (i, d) => {
    const xs = [...secs];
    [xs[i], xs[i + d]] = [xs[i + d], xs[i]];
    setSecs(xs);
  };
  const links = [
    ["Store home", ""],
    ["Reviews", "review"],
    ["Menu / catalog", "explore"],
    ["Loyalty", "rewards"],
    ["Feedback", "feedback"],
    ["Offers", "offers"],
    ["Contact", "info"],
    ["Booking", "book"],
    ["Account", "account"],
  ];
  return (
    <Guard storeId={storeId} module="homepage">
      {(p) => (
        <div className="grid lg:grid-cols-2 gap-4">
          <div className="card p-4 space-y-2" data-testid="homepage-builder">
            <p className="text-sm font-bold">Homepage sections</p>
            {secs.map((s, i) => (
              <div
                key={s.key}
                className="flex items-center gap-2 border border-[#DFE7F2] rounded-[4px] p-2"
                data-testid={`section-${s.key}`}
              >
                <input
                  type="checkbox"
                  checked={s.visible}
                  onChange={(e) =>
                    setSecs(
                      secs.map((x) =>
                        x.key === s.key
                          ? { ...x, visible: e.target.checked }
                          : x,
                      ),
                    )
                  }
                  data-testid={`section-toggle-${s.key}`}
                />
                <span className="flex-1 text-sm">
                  {s.key.replace("_", " ")}
                </span>
                <button
                  className="btn-icon"
                  disabled={!i}
                  onClick={() => mv(i, -1)}
                  aria-label="Up"
                  data-testid={`section-up-${s.key}`}
                >
                  <ArrowUp />
                </button>
                <button
                  className="btn-icon"
                  disabled={i === secs.length - 1}
                  onClick={() => mv(i, 1)}
                  aria-label="Down"
                >
                  <ArrowDown />
                </button>
              </div>
            ))}
            <button
              className="btn-primary w-full"
              disabled={!p.can("homepage", "edit")}
              onClick={async () => {
                if (
                  await run(() =>
                    api.put(`/stores/${storeId}/homepage`, { sections: secs }),
                  )
                )
                  qc.invalidateQueries({ queryKey: ["store", storeId] });
              }}
              data-testid="homepage-save"
            >
              Save layout
            </button>
          </div>
          <div className="card p-4 space-y-2" data-testid="share-links">
            <p className="text-sm font-bold flex items-center gap-2">
              <Link2 size={16} /> Direct links (also usable on NFC cards)
            </p>
            {links.map(([l, path]) => {
              const url = `${PUBLIC_ORIGIN}/s/${store.slug}${path ? `/${path}` : ""}`;
              return (
                <div key={l} className="flex items-center gap-2 text-xs">
                  <span className="w-28 font-semibold">{l}</span>
                  <code className="flex-1 truncate text-[#475569]">{url}</code>
                  <button
                    className="btn-icon"
                    disabled={!p.can("sharing", "share")}
                    onClick={async () =>
                      (await copyText(url)) && toast.success("Copied")
                    }
                    aria-label="Copy"
                    data-testid={`share-copy-${path || "home"}`}
                  >
                    <Copy />
                  </button>
                  <a
                    className="btn-icon"
                    href={p.can("sharing", "share") ? `https://wa.me/?text=${encodeURIComponent(url)}` : undefined}
                    aria-disabled={!p.can("sharing", "share")}
                    target="_blank"
                    rel="noreferrer"
                    aria-label="WhatsApp"
                  >
                    WA
                  </a>
                </div>
              );
            })}
            {store.features?.widgets && p.can("widgets") && (
              <>
                <p className="text-sm font-bold pt-3">Embeddable widgets</p>
                {["menu", "offers", "contact"].map((m) => (
                  <div key={m} className="flex items-center gap-2 text-xs">
                    <code className="flex-1 truncate">{`<iframe src="${PUBLIC_ORIGIN}/embed/${store.slug}/${m}" width="100%" height="480" style="border:0"></iframe>`}</code>
                    <button
                      className="btn-icon"
                      onClick={async () =>
                        (await copyText(
                          `<iframe src="${PUBLIC_ORIGIN}/embed/${store.slug}/${m}" width="100%" height="480" style="border:0"></iframe>`,
                        )) && toast.success("Copied")
                      }
                      data-testid={`widget-copy-${m}`}
                      disabled={!p.can("widgets", "share")}
                    >
                      <Copy />
                    </button>
                  </div>
                ))}
              </>
            )}
          </div>
        </div>
      )}
    </Guard>
  );
}

function QrDownload({ code, label, template, disabled }) {
  const id = `qr-${code}`;
  const fg = template === "bold" ? "#2563EB" : "#0F172A";
  const dl = () => {
    const c = document.getElementById(id);
    const a = document.createElement("a");
    a.download = `${label}.png`;
    a.href = c.toDataURL("image/png");
    a.click();
  };
  return (
    <>
      <QRCodeCanvas
        id={id}
        value={`${PUBLIC_ORIGIN}/q/${code}`}
        size={720}
        level="H"
        marginSize={4}
        fgColor={fg}
        style={{ display: "none" }}
      />
      <a className="btn-icon" href={`${PUBLIC_ORIGIN}/q/${code}`} target="_blank" rel="noreferrer" aria-label="Open QR link" title="Open permanent QR link"><Link2 /></a>
      <button
        className="btn-icon"
        onClick={dl}
        aria-label="Download QR"
        disabled={disabled}
        data-testid={`qr-dl-${code}`}
      >
        <Download />
      </button>
    </>
  );
}

export function DynamicQr({ storeId, defaultKind = "store" }) {
  return (
    <Guard storeId={storeId} module="qr">
      {(p) => (
        <Crud
          title="Dynamic QR codes"
          testid="qr-links"
          qkey={["qr-links", storeId]}
          url={`/stores/${storeId}/qr-links`}
          canCreate={p.can("qr", "create")}
          canEdit={p.can("qr", "edit")}
          canDelete={p.can("qr", "delete")}
          fields={[
            { k: "label", l: "Label (e.g. Table 4)", req: true },
            {
              k: "kind",
              l: "Type",
              type: "select",
              opts: [
                "store",
                "review",
                "menu",
                "catalog",
                "product",
                "feedback",
                "offer",
                "loyalty",
                "table",
                "counter",
                "campaign",
                "booking",
              ],
              def: defaultKind,
            },
            {
              k: "target",
              l: "Destination path (e.g. review, item/<id>, catalog/<id>) — change anytime without reprinting",
            },
            { k: "source", l: "Source tag" },
            { k: "campaign", l: "Campaign" },
            {
              k: "template",
              l: "Template",
              type: "select",
              opts: ["classic", "bold", "minimal"],
              def: "classic",
            },
            { k: "active", l: "Active", type: "bool" },
          ]}
          toBody={(x) => ({
            label: x.label,
            kind: x.kind,
            target: (x.target || "").toLowerCase(),
            source: x.source || "",
            campaign: x.campaign || "",
            template: x.template || "classic",
            active: !!x.active,
          })}
          columns={[
            { k: "label", l: "Label" },
            { k: "kind", l: "Type" },
            { k: "target", l: "Goes to", r: (r) => `/${r.target || ({ store: "", table: "explore", menu: "explore", catalog: "explore", product: "explore", booking: "book", offer: "rewards", loyalty: "rewards", counter: "", campaign: "" }[r.kind] ?? r.kind)}` },
            { k: "scans", l: "Scans" },
            { k: "code", l: "Code" },
            {
              k: "active",
              l: "Status",
              r: (r) => (r.active ? "Active" : "Disabled"),
            },
          ]}
          extraRow={(r) => (
            <QrDownload code={r.code} label={r.label} template={r.template} disabled={!p.can("qr", "export")} />
          )}
        />
      )}
    </Guard>
  );
}

export function Billing({ storeId }) {
  const paging = useTablePage(storeId);
  const q = useQuery({
    queryKey: ["billing", storeId, paging.page, paging.size],
    queryFn: () => get(`/stores/${storeId}/billing`, { page: paging.page, size: paging.size }),
  });
  const pay = async (plan, cycle) => {
    const r = await run(
      () =>
        api.post(`/stores/${storeId}/billing/razorpay/order`, {
          plan_key: plan.key,
          cycle,
        }),
      null,
    );
    if (!r) return;
    const s = document.createElement("script");
    s.src = "https://checkout.razorpay.com/v1/checkout.js";
    s.onload = () =>
      new window.Razorpay({
        key: r.data.key_id,
        order_id: r.data.order_id,
        amount: r.data.amount,
        currency: r.data.currency,
        name: "Amperaa",
        description: r.data.name,
        handler: async (resp) => {
          if (
            await run(
              () =>
                api.post(`/stores/${storeId}/billing/razorpay/verify`, resp),
              "Payment verified",
            )
          )
            q.refetch();
        },
      }).open();
    document.body.appendChild(s);
  };
  const d = q.data;
  return (
    <Guard storeId={storeId} module="subscription">
      {(p) =>
        d && (
          <div className="space-y-4" data-testid="billing">
            <div className="card p-4 flex flex-wrap gap-4 items-center">
              <div>
                <p className="text-xs text-[#64748B]">Current plan</p>
                <p
                  className="text-lg font-extrabold"
                  data-testid="billing-plan"
                >
                  {d.subscription.plan_name || "Legacy"}
                </p>
              </div>
              <Badge
                s={
                  d.state === "expired"
                    ? "expired"
                    : d.state === "grace"
                      ? "pending"
                      : "active"
                }
                testid="billing-state"
              >
                {d.state}
              </Badge>
              {d.subscription.ends_at && (
                <p className="text-sm">
                  Renews / ends {fmtDate(d.subscription.ends_at)}
                </p>
              )}
              {!d.razorpay_ready && (
                <p
                  className="text-xs text-[#B45309]"
                  data-testid="razorpay-pending"
                >
                  Online payment activation pending (Razorpay keys not
                  configured). Payments can be recorded manually by Amperaa.
                </p>
              )}
            </div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {d.plans
                .filter((x) => x.key !== "custom")
                .map((pl) => (
                  <div
                    key={pl.key}
                    className="card p-4 space-y-2"
                    data-testid={`plan-${pl.key}`}
                  >
                    <p className="font-bold">{pl.name}</p>
                    <p className="text-2xl font-extrabold">
                      ₹{pl.monthly_price}
                      <span className="text-xs font-medium">/mo</span>
                    </p>
                    <p className="text-xs text-[#64748B]">
                      ₹{pl.annual_price}/yr · AI {pl.limits?.ai_monthly ?? 0}/mo
                    </p>
                    <div className="flex gap-1">
                      <button
                        className="btn-primary btn-sm"
                        disabled={
                          !d.razorpay_ready || !p.can("subscription", "manage")
                        }
                        onClick={() => pay(pl, "monthly")}
                        data-testid={`pay-${pl.key}-monthly`}
                      >
                        Monthly
                      </button>
                      <button
                        className="btn-outline btn-sm"
                        disabled={
                          !d.razorpay_ready || !p.can("subscription", "manage")
                        }
                        onClick={() => pay(pl, "annual")}
                      >
                        Annual
                      </button>
                    </div>
                  </div>
                ))}
            </div>
            <TableWrap pagination={{ ...paging, total: q.data?.total, busy: q.isFetching }}>
              {!d.invoices.length ? (
                <Empty title="No invoices yet" />
              ) : (
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Invoice</th>
                      <th>Date</th>
                      <th>Amount</th>
                      <th>Method</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {d.invoices.map((i) => (
                      <tr key={i.id}>
                        <td>{i.number}</td>
                        <td>{fmtDate(i.created_at)}</td>
                        <td>₹{i.amount}</td>
                        <td>{i.method}</td>
                        <td>
                          <a
                            className="text-[#2563EB] underline text-xs"
                            href={`${API_BASE}/stores/${storeId}/invoices/${i.id}`}
                            target="_blank"
                            rel="noreferrer"
                          >
                            View / print
                          </a>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </TableWrap>
          </div>
        )
      }
    </Guard>
  );
}

export function GoogleBusiness({ storeId }) {
  const q = useQuery({
    queryKey: ["gbp", storeId],
    queryFn: () => get(`/stores/${storeId}/gbp`),
  });
  const [locs, setLocs] = useState(null);
  const [drafts, setDrafts] = useState({});
  const d = q.data;
  const connect = async () => {
    const r = await run(
      () =>
        api.get(`/stores/${storeId}/gbp/connect`, {
          params: { origin: window.location.origin },
        }),
      null,
    );
    if (r) window.location.href = r.data.url;
  };
  return (
    <Guard storeId={storeId} module="business_profile">
      {(p) =>
        d && (
          <div className="space-y-4" data-testid="gbp">
            {!d.configured ? (
              <div
                className="card p-4 text-sm text-[#B45309]"
                data-testid="gbp-not-configured"
              >
                Google Business Profile connection needs Google OAuth
                credentials (client ID + secret) and Google's Business Profile
                API access approval. Everything else is ready; this activates
                once those are added.
              </div>
            ) : (
              <div className="card p-4 flex flex-wrap gap-2 items-center">
                <p className="flex-1 text-sm">
                  {d.connection
                    ? `Connected · ${d.connection.title || "choose a location"} · last sync ${fmtDate(d.connection.last_sync_at)}`
                    : "Not connected"}
                </p>
                {!d.connection ? (
                  <button
                    className="btn-primary"
                    disabled={!p.can("business_profile", "configure")}
                    onClick={connect}
                    data-testid="gbp-connect"
                  >
                    Connect Google Business
                  </button>
                ) : (
                  <>
                    <button
                      className="btn-outline"
                      onClick={async () => {
                        const r = await run(
                          () => api.get(`/stores/${storeId}/gbp/locations`),
                          null,
                        );
                        if (r) setLocs(r.data);
                      }}
                      data-testid="gbp-locations"
                    >
                      Choose location
                    </button>
                    <button
                      className="btn-outline"
                      onClick={async () => {
                        if (
                          await run(
                            () => api.post(`/stores/${storeId}/gbp/sync`),
                            "Synced",
                          )
                        )
                          q.refetch();
                      }}
                      data-testid="gbp-sync"
                    >
                      <RefreshCw /> Sync reviews
                    </button>
                    <button
                      className="btn-ghost"
                      onClick={async () => {
                        if (
                          await run(
                            () => api.delete(`/stores/${storeId}/gbp`),
                            "Disconnected",
                          )
                        )
                          q.refetch();
                      }}
                      data-testid="gbp-disconnect"
                    >
                      Disconnect
                    </button>
                  </>
                )}
              </div>
            )}
            {locs &&
              locs.map((l) => (
                <button
                  key={l.location}
                  className="card p-3 w-full text-left text-sm"
                  onClick={async () => {
                    if (
                      await run(() =>
                        api.put(`/stores/${storeId}/gbp/location`, l),
                      )
                    ) {
                      setLocs(null);
                      q.refetch();
                    }
                  }}
                >
                  {l.title}
                </button>
              ))}
            {d.reviews.map((r) => (
              <div
                key={r.id}
                className="card p-4 space-y-2"
                data-testid={`gbp-review-${r.review_id}`}
              >
                <p className="text-sm font-bold">
                  {r.reviewer} · {r.star_rating}
                </p>
                <p className="text-sm">{r.comment}</p>
                {r.reply ? (
                  <p className="text-xs bg-[#EFF6FF] p-2 rounded-[4px]">
                    Reply: {r.reply}
                  </p>
                ) : (
                  <>
                    <textarea
                      className="inp"
                      value={drafts[r.review_id] || ""}
                      onChange={(e) =>
                        setDrafts({ ...drafts, [r.review_id]: e.target.value })
                      }
                      placeholder="Owner reply"
                    />
                    <div className="flex gap-2">
                      <button
                        className="btn-outline btn-sm"
                        onClick={async () => {
                          const x = await run(
                            () =>
                              api.post(
                                `/stores/${storeId}/gbp/reviews/${r.review_id}/draft`,
                              ),
                            null,
                          );
                          if (x)
                            setDrafts({
                              ...drafts,
                              [r.review_id]: x.data.text,
                            });
                        }}
                      >
                        AI draft
                      </button>
                      <button
                        className="btn-primary btn-sm"
                        disabled={!drafts[r.review_id]}
                        onClick={async () => {
                          if (
                            await run(
                              () =>
                                api.put(
                                  `/stores/${storeId}/gbp/reviews/${r.review_id}/reply`,
                                  { comment: drafts[r.review_id] },
                                ),
                              "Reply posted",
                            )
                          )
                            q.refetch();
                        }}
                      >
                        Post reply
                      </button>
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
        )
      }
    </Guard>
  );
}

export function Team({ storeId }) {
  const [editingStaff, setEditingStaff] = useState(null);
  const q = usePagedTableQuery({
    queryKey: ["team", storeId],
    url: `/stores/${storeId}/team`,
  });
  return (
    <Guard storeId={storeId} module="team">
      {(p) => (
        <div>
          {p.can("team", "manage") &&
            ["owner", "super_admin"].includes(p.data?.role) && (
              <ServiceTeamForm key={editingStaff?.user_id || "new"} storeId={storeId} member={editingStaff} onSaved={() => { setEditingStaff(null); q.refetch(); }} />
            )}
          <TableWrap pagination={q.paging}>
            <table className="tbl" data-testid="team-table">
              <thead>
                <tr>
                  <th>Member</th>
                  <th>Role</th>
                  <th>Service access</th>
                </tr>
              </thead>
              <tbody>
                {(q.data || []).map((m) => (
                  <tr key={m.user_id}>
                    <td>
                      {m.name} <span className="text-[#64748B]">{m.email}</span>
                    </td>
                    <td>
                      <select
                        className="inp h-8 w-auto"
                        value={m.role}
                        disabled={!p.can("team", "manage")}
                        onChange={async (e) => {
                          if (
                            await run(() =>
                              api.patch(
                                `/stores/${storeId}/team/${m.user_id}`,
                                { role: e.target.value },
                              ),
                            )
                          )
                            q.refetch();
                        }}
                        data-testid={`team-role-${m.user_id}`}
                      >
                        {["owner", "manager", "staff"].map((r) => (
                          <option key={r}>{r}</option>
                        ))}
                      </select>
                    </td>
                    <td className="text-xs">
                      {m.role !== "staff"
                        ? "By store permissions"
                        : Object.entries(m.service_permissions || {})
                            .filter(([, enabled]) => enabled)
                            .map(([k]) => k.replace(/_/g, " "))
                            .join(", ") || "No service access"}
                      {m.role === "staff" && p.can("team", "manage") && ["owner", "super_admin"].includes(p.data?.role) && <button className="btn-outline btn-sm ml-2" onClick={() => setEditingStaff(m)}>Edit access</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </div>
      )}
    </Guard>
  );
}

export function AnalyticsPro({ storeId }) {
  const [r, setR, params] = useRange(`v3-${storeId}`);
  const q = useQuery({
    queryKey: ["analytics-v3", storeId, params],
    queryFn: () => get(`/stores/${storeId}/analytics/v3`, params),
    retry: false,
  });
  const d = q.data;
  const prev = (k) => {
    const a = d?.totals?.[k] || 0;
    const b = d?.previous?.[k] || 0;
    return b
      ? `${a >= b ? "+" : ""}${Math.round(((a - b) / b) * 100)}% vs prev.`
      : "no previous data";
  };
  const qs = new URLSearchParams(
    Object.entries(params).filter(([, v]) => v != null),
  ).toString();
  return (
    <Guard storeId={storeId} module="analytics">
      {(p) => (
        <div className="space-y-4" data-testid="analytics-pro">
          <div className="flex flex-wrap gap-2 justify-between items-center">
            <DateFilter value={r} onChange={setR} bounds={d?.range} />
            {p.can("analytics", "export") && (
              <div className="flex gap-2">
                <a
                  className="btn-outline btn-sm"
                  href={`${API_BASE}/stores/${storeId}/analytics/export?fmt=csv&${qs}`}
                  data-testid="export-csv"
                >
                  <Download /> CSV
                </a>
                <a
                  className="btn-outline btn-sm"
                  href={`${API_BASE}/stores/${storeId}/analytics/export?fmt=xlsx&${qs}`}
                  data-testid="export-xlsx"
                >
                  <Download /> Excel
                </a>
              </div>
            )}
          </div>
          {q.isError && (
            <p className="text-sm text-[#B91C1C]" data-testid="analytics-error">
              {errMsg(q.error)}
            </p>
          )}
          {d && (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <Stat
                  label="Page views"
                  value={d.totals.page_view || 0}
                  sub={prev("page_view")}
                  testid="pro-pageviews"
                />
                <Stat
                  label="QR scans"
                  value={(d.totals.qr_scan || 0) + (d.totals.qr_visit || 0)}
                  sub={prev("qr_scan")}
                />
                <Stat
                  label="Google link opens"
                  value={d.totals.google_open || 0}
                  sub="Opening ≠ a published review"
                />
                <Stat
                  label="Suggestions copied"
                  value={d.totals.suggestion_copy || 0}
                />
                <Stat
                  label="AI drafts"
                  value={d.ai.n}
                  sub={`${d.ai.tokens} tokens · $${Number(d.ai.cost || 0).toFixed(3)}`}
                />
                <Stat
                  label="Repeat customer rate"
                  value={`${d.customers.repeat_rate}%`}
                  sub={`${d.customers.repeat_visitors}/${d.customers.verified_visitors} verified visitors`}
                  testid="pro-repeat"
                />
                <Stat
                  label="New loyalty members"
                  value={d.customers.new_loyalty + d.customers.new_cards}
                />
                <Stat
                  label="Rewards redeemed"
                  value={d.loyalty.rewards_redeemed}
                />
                <Stat
                  label="Offers claimed / redeemed"
                  value={`${d.offers.claimed} / ${d.offers.redeemed}`}
                />
                <Stat
                  label="Campaign messages delivered"
                  value={d.marketing.delivered}
                  sub={`${d.marketing.not_delivered} not delivered`}
                />
                <Stat label="Item views" value={d.totals.item_view || 0} />
                <Stat label="Booking requests" value={d.bookings} />
              </div>
              <div className="grid lg:grid-cols-3 gap-3">
                <div className="card p-4">
                  <p className="text-sm font-bold mb-2">Top products</p>
                  {d.top_items.length ? (
                    d.top_items.map((x) => (
                      <p key={x.item} className="text-sm flex justify-between">
                        <span>{x.item}</span>
                        <b>{x.views}</b>
                      </p>
                    ))
                  ) : (
                    <p className="text-xs text-[#64748B]">No views yet</p>
                  )}
                </div>
                <div className="card p-4">
                  <p className="text-sm font-bold mb-2">Feedback by topic</p>
                  {Object.entries(d.feedback).map(([k, v]) => (
                    <p key={k} className="text-sm flex justify-between">
                      <span>{k}</span>
                      <b>{v}</b>
                    </p>
                  ))}
                </div>
                <div className="card p-4">
                  <p className="text-sm font-bold mb-2">QR performance</p>
                  {d.qr.map((x) => (
                    <p key={x.code} className="text-sm flex justify-between">
                      <span>
                        {x.kind} · {x.code}
                      </span>
                      <b>{x.scans}</b>
                    </p>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </Guard>
  );
}
