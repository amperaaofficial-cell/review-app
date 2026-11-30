import { useTablePage, usePagedTableQuery } from "@/console/TablePagination";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  Store,
  Users,
  MessageSquareQuote,
  Timer,
  Plus,
  Trash2,
  RefreshCw,
  Globe,
  Copy,
  Pencil,
  Check,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { api, get, errMsg, fmtDate, fmtDateTime } from "@/lib/api";
import { copyText } from "@/lib/clipboard";
import {
  PageHeader,
  Loading,
  Badge,
  Empty,
  Pager,
  Field,
  TableWrap,
  Stat,
} from "@/console/kit";
import { AnalyticsView, DateFilter, useRange } from "@/console/Analytics";

export function SuperDashboard() {
  const [range, setRange, params] = useRange("super");
  const q = useQuery({
    queryKey: ["super-dash", params],
    queryFn: () => get("/super/dashboard", params),
    retry: false,
  });
  const d = q.data;
  return (
    <div>
      <PageHeader
        title="Platform overview"
        desc="Global engagement across every store."
        actions={
          <DateFilter
            value={range}
            onChange={setRange}
            bounds={q.data?.range}
          />
        }
      />
      {q.isError && (
        <div className="card p-3 mb-4 text-sm text-[#B91C1C]">
          {errMsg(q.error)}
        </div>
      )}
      {!d ? (
        <Loading rows={8} />
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 stagger">
            <Stat
              label="Stores"
              value={d.counts.stores}
              icon={Store}
              sub={`${d.counts.active_stores} active`}
              testid="super-stat-stores"
            />
            <Stat
              label="Users"
              value={d.counts.users}
              icon={Users}
              sub={`${d.counts.customers} customers`}
              testid="super-stat-users"
            />
            <Stat
              label="Templates"
              value={d.counts.templates}
              icon={MessageSquareQuote}
              testid="super-stat-templates"
            />
            <Stat
              label="In cooldown"
              value={d.counts.in_cooldown}
              icon={Timer}
              testid="super-stat-cooldown"
            />
          </div>
          <AnalyticsView data={d} />
          <div className="grid lg:grid-cols-2 gap-4">
            <div className="card p-4">
              <p className="text-sm font-bold mb-2">Top stores by page views</p>
              {!d.top_stores.length ? (
                <p className="text-xs text-[#64748B]">No traffic yet.</p>
              ) : (
                d.top_stores.map((s) => (
                  <div
                    key={s.id}
                    className="flex justify-between py-2 border-b border-[#EEF2F8] last:border-0 text-sm"
                  >
                    <span>{s.name}</span>
                    <span className="font-bold tabular-nums">{s.n}</span>
                  </div>
                ))
              )}
            </div>
            <div className="card p-4">
              <p className="text-sm font-bold mb-2">Recent activity</p>
              {d.recent.map((a) => (
                <div
                  key={a.id}
                  className="flex justify-between gap-2 py-2 border-b border-[#EEF2F8] last:border-0 text-xs"
                >
                  <span>
                    <span className="font-mono text-[#1D4ED8]">{a.action}</span>{" "}
                    <span className="text-[#64748B]">{a.actor_email}</span>
                  </span>
                  <span className="text-[#64748B] whitespace-nowrap">
                    {fmtDateTime(a.created_at)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function Categories() {
  const qc = useQueryClient();
  const q = usePagedTableQuery({
    queryKey: ["categories"],
    url: "/super/categories",
  });
  const [f, setF] = useState({ name: "", catalog_label: "Catalog" });
  const [edit, setEdit] = useState(null);
  const run = async (fn, msg) => {
    try {
      await fn();
      toast.success(msg);
      qc.invalidateQueries({ queryKey: ["categories"] });
      return true;
    } catch (e) {
      toast.error(errMsg(e));
      return false;
    }
  };
  return (
    <div className="max-w-3xl">
      <PageHeader
        title="Business categories"
        desc="Industries available when creating stores. Catalog label adapts the customer menu tab."
      />
      <form
        className="card p-4 mb-4 flex flex-wrap gap-2 items-end"
        onSubmit={async (e) => {
          e.preventDefault();
          if (
            await run(() => api.post("/super/categories", f), "Category added")
          )
            setF({ name: "", catalog_label: "Catalog" });
        }}
      >
        <Field label="Name" className="flex-1 min-w-[160px]">
          <input
            className="inp"
            required
            value={f.name}
            onChange={(e) => setF({ ...f, name: e.target.value })}
            data-testid="category-name-input"
          />
        </Field>
        <Field label="Catalog label" className="w-40">
          <input
            className="inp"
            value={f.catalog_label}
            onChange={(e) => setF({ ...f, catalog_label: e.target.value })}
            data-testid="category-label-input"
          />
        </Field>
        <button className="btn-primary" data-testid="category-add-btn">
          <Plus /> Add
        </button>
      </form>
      <TableWrap pagination={q.paging}>
        {!q.data ? (
          <div className="p-4">
            <Loading />
          </div>
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th>Name</th>
                <th>Slug</th>
                <th>Catalog label</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {q.data.map((c) => (
                <tr key={c.id} data-testid={`category-row-${c.slug}`}>
                  {edit?.id === c.id ? (
                    <>
                      <td>
                        <input
                          className="inp h-8"
                          value={edit.name}
                          onChange={(e) =>
                            setEdit({ ...edit, name: e.target.value })
                          }
                        />
                      </td>
                      <td className="text-xs font-mono">{c.slug}</td>
                      <td>
                        <input
                          className="inp h-8"
                          value={edit.catalog_label}
                          onChange={(e) =>
                            setEdit({ ...edit, catalog_label: e.target.value })
                          }
                        />
                      </td>
                      <td className="text-right whitespace-nowrap">
                        <button
                          className="btn-icon"
                          onClick={async () => {
                            if (
                              await run(
                                () =>
                                  api.patch(`/super/categories/${c.id}`, {
                                    name: edit.name,
                                    catalog_label: edit.catalog_label,
                                  }),
                                "Saved",
                              )
                            )
                              setEdit(null);
                          }}
                          aria-label="Save"
                        >
                          <Check />
                        </button>
                        <button
                          className="btn-icon"
                          onClick={() => setEdit(null)}
                          aria-label="Cancel"
                        >
                          <X />
                        </button>
                      </td>
                    </>
                  ) : (
                    <>
                      <td className="font-semibold">{c.name}</td>
                      <td className="text-xs font-mono">{c.slug}</td>
                      <td>{c.catalog_label}</td>
                      <td className="text-right whitespace-nowrap">
                        <button
                          className="btn-icon"
                          onClick={() => setEdit(c)}
                          aria-label="Edit"
                          data-testid={`category-edit-${c.slug}`}
                        >
                          <Pencil />
                        </button>
                        <button
                          className="btn-icon"
                          onClick={() =>
                            window.confirm("Delete category?") &&
                            run(
                              () => api.delete(`/super/categories/${c.id}`),
                              "Deleted",
                            )
                          }
                          aria-label="Delete"
                          data-testid={`category-delete-${c.slug}`}
                        >
                          <Trash2 />
                        </button>
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </TableWrap>
    </div>
  );
}

export function Usage() {
  const [store, setStore] = useState("");
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(25);
  const stores =
    useQuery({
      queryKey: ["stores-all"],
      queryFn: () => get("/super/stores/all"),
    }).data || [];
  const q = useQuery({
    queryKey: ["usage", store, page, size],
    queryFn: () => get("/super/usage", { store_id: store || undefined, page, size }),
    placeholderData: (p) => p,
  });
  return (
    <div>
      <PageHeader
        title="Review usage & cooldown"
        desc="Every recorded copy event. These are application copy events, not confirmed Google reviews."
        actions={
          <select
            className="inp w-56"
            value={store}
            onChange={(e) => {
              setStore(e.target.value);
              setPage(1);
            }}
            data-testid="usage-store-filter"
          >
            <option value="">All stores</option>
            {stores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        }
      />
      <TableWrap>
        {!q.data ? (
          <div className="p-4">
            <Loading />
          </div>
        ) : !q.data.items.length ? (
          <Empty title="No copies recorded yet" />
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th>Copied</th>
                <th>Store</th>
                <th>★</th>
                <th>Text</th>
                <th>Edited</th>
                <th>Cooldown until</th>
              </tr>
            </thead>
            <tbody>
              {q.data.items.map((u) => (
                <tr key={u.id} data-testid={`usage-row-${u.id}`}>
                  <td className="text-xs whitespace-nowrap">
                    {fmtDateTime(u.copied_at)}
                  </td>
                  <td className="whitespace-nowrap">{u.store}</td>
                  <td className="font-bold">{u.rating}</td>
                  <td className="min-w-[240px] text-[13px]">{u.text}</td>
                  <td>{u.edited ? "Yes" : "No"}</td>
                  <td className="whitespace-nowrap">
                    <Badge
                      s={
                        new Date(u.next_eligible_at) > new Date()
                          ? "cooldown"
                          : "available"
                      }
                    >
                      {fmtDate(u.next_eligible_at)}
                    </Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <Pager page={page} total={q.data?.total} size={size} setSize={setSize} setPage={setPage} />
      </TableWrap>
    </div>
  );
}

export function Domains() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["domains"],
    queryFn: () => get("/super/domains"),
  });
  const stores =
    useQuery({
      queryKey: ["stores-all"],
      queryFn: () => get("/super/stores/all"),
    }).data || [];
  const [f, setF] = useState({ store_id: "", hostname: "" });
  const [busy, setBusy] = useState(null);
  const run = async (id, fn, msg) => {
    setBusy(id);
    try {
      const r = await fn();
      toast.success(typeof msg === "function" ? msg(r) : msg);
      qc.invalidateQueries({ queryKey: ["domains"] });
      return true;
    } catch (e) {
      toast.error(errMsg(e));
      return false;
    } finally {
      setBusy(null);
    }
  };
  const d = q.data;
  const target = d?.cname_target || window.location.hostname;
  return (
    <div>
      <PageHeader
        title="Custom domains"
        desc="White-label hostnames served by the shared frontend and API."
      />
      {d && !d.cloudflare_configured && (
        <div
          className="card p-3 mb-4 text-sm bg-[#FFFBEB] text-[#92400E]"
          data-testid="cf-credentials-required"
        >
          Cloudflare for SaaS credentials required (CF_API_TOKEN, CF_ZONE_ID,
          CNAME_TARGET). DNS ownership checks and live HTTPS checks still run;
          SSL is never marked active until the domain actually serves this app
          over HTTPS.
        </div>
      )}
      <form
        className="card p-4 mb-4 flex flex-wrap gap-2 items-end"
        onSubmit={async (e) => {
          e.preventDefault();
          if (
            await run(
              "new",
              () => api.post("/super/domains", f),
              "Domain added — follow DNS steps",
            )
          )
            setF({ store_id: "", hostname: "" });
        }}
      >
        <Field label="Store" className="w-56">
          <select
            className="inp"
            required
            value={f.store_id}
            onChange={(e) => setF({ ...f, store_id: e.target.value })}
            data-testid="domain-store-select"
          >
            <option value="">Select store</option>
            {stores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Hostname" className="flex-1 min-w-[200px]">
          <input
            className="inp"
            required
            placeholder="reviews.mybusiness.com"
            value={f.hostname}
            onChange={(e) => setF({ ...f, hostname: e.target.value })}
            data-testid="domain-hostname-input"
          />
        </Field>
        <button
          className="btn-primary"
          disabled={busy === "new"}
          data-testid="domain-add-btn"
        >
          <Plus /> Add domain
        </button>
      </form>
      {!d ? (
        <Loading />
      ) : !d.items.length ? (
        <div className="card">
          <Empty icon={Globe} title="No custom domains yet" />
        </div>
      ) : (
        <div className="space-y-3">
          {d.items.map((x) => (
            <div
              key={x.id}
              className="card p-4"
              data-testid={`domain-row-${x.hostname}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-bold">{x.hostname}</p>
                  <p className="text-xs text-[#64748B]">
                    {x.store_name} · checked {fmtDateTime(x.last_checked_at)}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge s={x.status} testid={`domain-status-${x.hostname}`} />
                  <button
                    className="btn-outline btn-sm"
                    disabled={busy === x.id}
                    onClick={() =>
                      run(
                        x.id,
                        () => api.post(`/super/domains/${x.id}/verify`),
                        (r) => `Status: ${r.data.status.replace("_", " ")}`,
                      )
                    }
                    data-testid={`domain-verify-${x.hostname}`}
                  >
                    <RefreshCw
                      className={busy === x.id ? "animate-spin" : ""}
                    />{" "}
                    Verify
                  </button>
                  <button
                    className="btn-icon"
                    onClick={() =>
                      window.confirm("Remove domain?") &&
                      run(
                        x.id,
                        () => api.delete(`/super/domains/${x.id}`),
                        "Removed",
                      )
                    }
                    aria-label="Delete"
                    data-testid={`domain-delete-${x.hostname}`}
                  >
                    <Trash2 />
                  </button>
                </div>
              </div>
              {x.error && (
                <p className="text-xs text-[#B45309] mt-2">{x.error}</p>
              )}
              {x.status !== "active" && (
                <div className="mt-3 overflow-x-auto">
                  <TableWrap><table className="tbl text-xs">
                    <thead>
                      <tr>
                        <th>Type</th>
                        <th>Name</th>
                        <th>Value</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {[
                        ["TXT", `_amperaa.${x.hostname}`, x.verification_token],
                        ["CNAME", x.hostname, target],
                      ].map(([t, n, v]) => (
                        <tr key={t}>
                          <td className="font-bold">{t}</td>
                          <td className="font-mono">{n}</td>
                          <td className="font-mono break-all">{v}</td>
                          <td>
                            <button
                              className="btn-icon"
                              onClick={() =>
                                copyText(v).then(() => toast.success("Copied"))
                              }
                              aria-label="Copy"
                            >
                              <Copy />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table></TableWrap>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function StampsGlobal() {
  const programsPaging = useTablePage("programs");
  const transactionsPaging = useTablePage("transactions");
  const q = useQuery({
    queryKey: ["super-stamps", programsPaging.page, programsPaging.size, transactionsPaging.page, transactionsPaging.size],
    queryFn: () => get("/super/stamps", { programs_page: programsPaging.page, programs_size: programsPaging.size, transactions_page: transactionsPaging.page, transactions_size: transactionsPaging.size }),
  });
  const d = q.data;
  if (!d) return <Loading rows={6} />;
  return (
    <div>
      <PageHeader
        title="Stamp programs"
        desc="Loyalty activity across all stores."
      />
      <div className="grid grid-cols-3 gap-3 mb-4">
        <Stat label="Cards" value={d.cards} testid="stamps-cards" />
        <Stat
          label="Redemptions"
          value={d.redemptions}
          testid="stamps-redemptions"
        />
        <Stat
          label="Pending requests"
          value={d.pending}
          testid="stamps-pending"
        />
      </div>
      <div className="grid xl:grid-cols-2 gap-4">
        <TableWrap pagination={{ ...programsPaging, total: d.programs_total || 0, busy: q.isFetching }}>
          <div className="px-4 py-3 border-b border-[#DFE7F2] text-sm font-bold">
            Programs
          </div>
          {!d.programs.length ? (
            <Empty />
          ) : (
            <table className="tbl">
              <thead>
                <tr>
                  <th>Store</th>
                  <th>Target</th>
                  <th>Reward</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {d.programs.map((p) => (
                  <tr key={p.id}>
                    <td>{p.store_name}</td>
                    <td>{p.target}</td>
                    <td className="text-xs">{p.reward_description}</td>
                    <td>
                      <Badge s={p.active ? "active" : "off"}>
                        {p.active ? "Active" : "Paused"}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </TableWrap>
        <TableWrap pagination={{ ...transactionsPaging, total: d.transactions_total || 0, busy: q.isFetching }}>
          <div className="px-4 py-3 border-b border-[#DFE7F2] text-sm font-bold">
            Recent transactions
          </div>
          {!d.transactions.length ? (
            <Empty />
          ) : (
            <table className="tbl">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Store</th>
                  <th>Customer</th>
                  <th>Type</th>
                </tr>
              </thead>
              <tbody>
                {d.transactions.map((t) => (
                  <tr key={t.id}>
                    <td className="text-xs whitespace-nowrap">
                      {fmtDateTime(t.created_at)}
                    </td>
                    <td>{t.store_name}</td>
                    <td className="text-xs">{t.customer_email}</td>
                    <td>
                      <Badge
                        s={t.type === "redeem" ? "reward_ready" : "active"}
                      >
                        {t.type}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </TableWrap>
      </div>
    </div>
  );
}

export function Audit() {
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(25);
  const r = useQuery({
    queryKey: ["audit", q, page, size],
    queryFn: () => get("/super/audit", { q, page, size }),
    placeholderData: (p) => p,
  });
  return (
    <div>
      <PageHeader
        title="Audit log"
        desc="Administrative changes across the platform."
        actions={
          <input
            className="inp w-64"
            placeholder="Search action or email"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
            data-testid="audit-search"
          />
        }
      />
      <TableWrap>
        {!r.data ? (
          <div className="p-4">
            <Loading />
          </div>
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th>When</th>
                <th>Actor</th>
                <th>Action</th>
                <th>Entity</th>
                <th>IP</th>
              </tr>
            </thead>
            <tbody>
              {r.data.items.map((a) => (
                <tr key={a.id} data-testid="audit-row">
                  <td className="text-xs whitespace-nowrap">
                    {fmtDateTime(a.created_at)}
                  </td>
                  <td className="text-xs">{a.actor_email}</td>
                  <td>
                    <span className="font-mono text-xs text-[#1D4ED8]">
                      {a.action}
                    </span>
                  </td>
                  <td className="text-xs">{a.entity}</td>
                  <td className="text-xs font-mono">{a.ip}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <Pager page={page} total={r.data?.total} size={size} setSize={setSize} setPage={setPage} />
      </TableWrap>
    </div>
  );
}

export function Settings() {
  const q = useQuery({
    queryKey: ["settings"],
    queryFn: () => get("/super/settings"),
  });
  const [f, setF] = useState(null);
  useEffect(() => {
    if (q.data) setF(q.data);
  }, [q.data]);
  if (!f) return <Loading />;
  const save = async (e) => {
    e.preventDefault();
    try {
      await api.put("/super/settings", {
        cooldown_months: Number(f.cooldown_months),
        default_language: f.default_language,
        platform_name: f.platform_name,
      });
      toast.success("Settings saved");
    } catch (err) {
      toast.error(errMsg(err));
    }
  };
  return (
    <div className="max-w-2xl space-y-4">
      <PageHeader title="System settings" />
      <form
        onSubmit={save}
        className="card p-5 space-y-4"
        data-testid="settings-form"
      >
        <Field
          label="Review cooldown per store (calendar months)"
          hint="A copied template is unavailable only in the store where it was used until this period passes."
        >
          <input
            type="number"
            min="1"
            max="36"
            className="inp w-40"
            value={f.cooldown_months}
            onChange={(e) => setF({ ...f, cooldown_months: e.target.value })}
            data-testid="settings-cooldown-input"
          />
        </Field>
        <Field label="Default review language">
          <input
            className="inp w-40"
            value={f.default_language}
            onChange={(e) => setF({ ...f, default_language: e.target.value })}
            data-testid="settings-language-input"
          />
        </Field>
        <Field label="Platform name">
          <input
            className="inp"
            value={f.platform_name}
            onChange={(e) => setF({ ...f, platform_name: e.target.value })}
            data-testid="settings-name-input"
          />
        </Field>
        <button className="btn-primary" data-testid="settings-save-btn">
          Save settings
        </button>
      </form>
      <div className="card p-5 space-y-2" data-testid="integration-status">
        <p className="text-sm font-bold">Integrations</p>
        <div className="flex justify-between text-sm">
          <span>Image uploads</span>
          <Badge
            s={f.storage_provider ? "active" : "pending"}
            testid="storage-provider-badge"
          >
            {f.storage_provider === "r2"
              ? "Cloudflare R2"
              : f.storage_provider === "emergent"
                ? "Built-in storage"
                : "Not configured"}
          </Badge>
        </div>
        <div className="flex justify-between text-sm">
          <span>Cloudflare R2 (optional, takes priority)</span>
          <Badge s={f.r2_configured ? "active" : "off"}>
            {f.r2_configured ? "Configured" : "Not set"}
          </Badge>
        </div>
        <div className="flex justify-between text-sm">
          <span>Cloudflare for SaaS custom hostnames</span>
          <Badge s={f.cloudflare_configured ? "active" : "pending"}>
            {f.cloudflare_configured ? "Configured" : "Credentials required"}
          </Badge>
        </div>
        <p className="text-xs text-[#64748B]">
          Set credentials in the backend environment. See docs/SETUP.md.{" "}
          <Link to="/super/domains" className="text-[#2563EB]">
            Manage domains
          </Link>
        </p>
      </div>
    </div>
  );
}
