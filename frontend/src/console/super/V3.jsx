import { useTablePage } from "@/console/TablePagination";
import OrderingControls from "@/console/OrderingControls";
import { useState, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, get, PUBLIC_ORIGIN } from "@/lib/api";
import { PageHeader, Toggle, TableWrap } from "@/console/kit";
import { Switch } from "@/components/ui/switch";
import { permissionRows } from "@/console/permissions";
import { copyText } from "@/lib/clipboard";
import { toast } from "sonner";
import { Crud, run } from "@/console/v3/kitv3";
import Catalogs from "@/console/v3/Catalogs";
import ServiceDesk, { LiveServiceNotifications } from "@/console/ServiceDesk";
import {
  FeedbackInbox,
  Offers,
  Campaigns,
  Bookings,
} from "@/console/v3/Engage";
import {
  AiSettings,
  HomepageBuilder,
  DynamicQr,
  Billing,
  GoogleBusiness,
  Team,
  AnalyticsPro,
} from "@/console/v3/Setup";

export function Permissions({ store, schema, onSaved }) {
  const [locks, setLocks] = useState(store.action_permissions || {});
  const [feats, setFeats] = useState(store.features || {});
  const rows = permissionRows(schema, store);
  const toggle = (modules, a, checked) =>
    setLocks((l) => {
      const next = { ...l };
      const actions = a === "view" ? schema.actions : [a];
      modules.forEach((m) => {
        const cur = { ...(l[m] || {}) };
        actions.forEach((action) => {
          if (checked) delete cur[action];
          else cur[action] = false;
        });
        next[m] = cur;
      });
      return next;
    });
  const save = async () => {
    await run(
      () => api.patch(`/stores/${store.id}`, { features: feats }),
      null,
    );
    if (
      await run(() =>
        api.put(`/super/stores/${store.id}/permissions`, {
          action_permissions: locks,
        }),
      )
    )
      onSaved();
  };
  return (
    <div className="space-y-4" data-testid="permission-matrix">
      <div className="card p-4">
        <p className="text-sm font-bold mb-2">Modules (feature entitlement)</p>
        <div className="grid sm:grid-cols-3 gap-x-6">
          {schema.features.map((f) => (
            <Toggle
              key={f}
              label={f.replace(/_/g, " ")}
              checked={feats[f]}
              onChange={(v) => setFeats({ ...feats, [f]: v })}
              testid={`feat-${f}`}
            />
          ))}
        </div>
      </div>
      <TableWrap>
        <table className="tbl text-xs">
          <thead>
            <tr>
              <th>Tab / functionality</th>
              {schema.actions.map((a) => (
                <th key={a}>{a}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td className="font-semibold">
                  {row.label}
                  {row.note && <span className="block font-normal text-[#64748B] mt-1">{row.note}</span>}
                </td>
                {schema.actions.map((a) => (
                  <td key={a} className="text-center">
                    <Switch
                      aria-label={`${row.label} ${a}`}
                      checked={row.modules.every((m) => locks[m]?.[a] !== false)}
                      onCheckedChange={(checked) => toggle(row.modules, a, checked)}
                      data-testid={`perm-${row.id}-${a}`}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
      <p className="hint">
        Off = locked for Store Admins (enforced on every API). Turning View on or
        off sets every permission in that module to the same state. Other switches
        change individually. Super Admin always keeps full access.
      </p>
      <button className="btn-primary" onClick={save} data-testid="perm-save">
        Save permissions
      </button>
    </div>
  );
}

function Subscription({ store, plans, onSaved }) {
  const s = store.subscription || {};
  const [f, setF] = useState({
    plan_key: s.plan_key || "legacy",
    cycle: s.cycle || "monthly",
    status: s.status || "legacy",
    grace_days: s.grace_days ?? 7,
    apply_features: false,
  });
  const [pay, setPay] = useState({ amount: "", method: "upi", reference: "" });
  return (
    <div className="grid lg:grid-cols-2 gap-4">
      <div className="card p-4 space-y-2" data-testid="sub-form">
        <p className="text-sm font-bold">Subscription</p>
        <select
          className="inp"
          value={f.plan_key}
          onChange={(e) => setF({ ...f, plan_key: e.target.value })}
          data-testid="sub-plan"
        >
          <option value="legacy">Legacy (keep current modules)</option>
          {plans.map((p) => (
            <option key={p.key} value={p.key}>
              {p.name}
            </option>
          ))}
        </select>
        <div className="grid grid-cols-3 gap-2">
          <select
            className="inp"
            value={f.cycle}
            onChange={(e) => setF({ ...f, cycle: e.target.value })}
          >
            <option>monthly</option>
            <option>annual</option>
          </select>
          <select
            className="inp"
            value={f.status}
            onChange={(e) => setF({ ...f, status: e.target.value })}
            data-testid="sub-status"
          >
            {["trial", "active", "legacy", "cancelled"].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
          <input
            className="inp"
            type="number"
            value={f.grace_days}
            onChange={(e) => setF({ ...f, grace_days: Number(e.target.value) })}
            aria-label="Grace days"
          />
        </div>
        <Toggle
          label="Apply the plan's modules to this store"
          checked={f.apply_features}
          onChange={(v) => setF({ ...f, apply_features: v })}
          testid="sub-apply"
        />
        <button
          className="btn-primary"
          onClick={async () => {
            if (
              await run(() =>
                api.put(`/super/stores/${store.id}/subscription`, f),
              )
            )
              onSaved();
          }}
          data-testid="sub-save"
        >
          Save subscription
        </button>
      </div>
      <div className="card p-4 space-y-2" data-testid="manual-payment">
        <p className="text-sm font-bold">Record a manual payment</p>
        <input
          className="inp"
          type="number"
          placeholder="Amount (₹)"
          value={pay.amount}
          onChange={(e) => setPay({ ...pay, amount: e.target.value })}
          data-testid="pay-amount"
        />
        <select
          className="inp"
          value={pay.method}
          onChange={(e) => setPay({ ...pay, method: e.target.value })}
        >
          {["upi", "cash", "bank_transfer", "cheque", "other"].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
        <input
          className="inp"
          placeholder="Reference"
          value={pay.reference}
          onChange={(e) => setPay({ ...pay, reference: e.target.value })}
        />
        <button
          className="btn-primary"
          disabled={!pay.amount}
          onClick={async () => {
            if (
              await run(
                () =>
                  api.post(`/super/stores/${store.id}/payments`, {
                    ...pay,
                    amount: Number(pay.amount),
                    extend_cycle: true,
                  }),
                "Payment recorded & invoice created",
              )
            )
              onSaved();
          }}
          data-testid="pay-save"
        >
          Record & extend
        </button>
      </div>
    </div>
  );
}

const TABS = [
  "ordering-availability",
  "permissions",
  "subscription",
  "billing",
  "catalogs",
  "orders",
  "room-bookings",
  "ai",
  "feedback",
  "offers",
  "campaigns",
  "bookings",
  "qr",
  "homepage",
  "analytics",
  "team",
  "google",
];

export function StoreControl() {
  const stores = useQuery({
    queryKey: ["all-stores"],
    queryFn: () => get("/super/stores/all"),
  });
  const schema = useQuery({
    queryKey: ["perm-schema"],
    queryFn: () => get("/super/permission-schema"),
  });
  const plans = useQuery({
    queryKey: ["plans"],
    queryFn: () => get("/super/plans"),
  });
  const [sid, setSid] = useState(null);
  const [tab, setTab] = useState("permissions");
  const list = stores.data
    ? Array.isArray(stores.data)
      ? stores.data
      : stores.data.items || []
    : [];
  const first = list[0]?.id;
  useEffect(() => {
    if (!sid && first) setSid(first);
  }, [first, sid]);
  const store = useQuery({
    queryKey: ["store", sid],
    queryFn: () => get(`/stores/${sid}`),
    enabled: !!sid,
  });
  const s = store.data;
  const C = {
    "ordering-availability": OrderingControls,
    orders: ServiceDesk,
    "room-bookings": (props) => <ServiceDesk {...props} kind="room" />,
    catalogs: Catalogs,
    ai: AiSettings,
    feedback: FeedbackInbox,
    offers: Offers,
    campaigns: Campaigns,
    bookings: Bookings,
    qr: DynamicQr,
    homepage: HomepageBuilder,
    analytics: AnalyticsPro,
    team: Team,
    google: GoogleBusiness,
    billing: Billing,
  }[tab];
  return (
    <div>
      <PageHeader
        title="Store control"
        desc="Full control of every store's modules, permissions, subscription and data."
        actions={
          <select
            className="inp h-9"
            value={sid || ""}
            onChange={(e) => setSid(e.target.value)}
            data-testid="control-store-select"
          >
            {list.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        }
      />
      <div className="flex gap-1 overflow-x-auto no-scrollbar mb-4">
        {TABS.map((x) => (
          <button
            key={x}
            onClick={() => setTab(x)}
            data-testid={`control-tab-${x}`}
            className={`h-8 px-3 text-xs font-semibold rounded-[4px] whitespace-nowrap ${tab === x ? "bg-[#2563EB] text-white" : "bg-white border border-[#DFE7F2]"}`}
          >
            {x}
          </button>
        ))}
      </div>
      {s && (
        <div className="mb-3">
          <LiveServiceNotifications storeId={s.id} />
        </div>
      )}
      {!s || !schema.data ? (
        <div className="skel h-40" />
      ) : tab === "permissions" ? (
        <Permissions
          key={s.id}
          store={s}
          schema={schema.data}
          onSaved={() => store.refetch()}
        />
      ) : tab === "subscription" ? (
        <Subscription
          key={s.id}
          store={s}
          plans={plans.data || []}
          onSaved={() => store.refetch()}
        />
      ) : (
        <C key={s.id} storeId={s.id} store={s} />
      )}
    </div>
  );
}

export function Plans() {
  return (
    <div>
      <PageHeader
        title="Plans"
        desc="Starter, Growth, Professional, Enterprise and Custom plans with modules and limits."
      />
      <Crud
        title="Subscription plans"
        testid="plans"
        qkey={["plans"]}
        url="/super/plans"
        canCreate
        canEdit={false}
        fields={[
          { k: "key", l: "Key (lowercase)", req: true },
          { k: "name", l: "Name", req: true },
          { k: "monthly_price", l: "Monthly ₹", type: "number" },
          { k: "annual_price", l: "Annual ₹", type: "number" },
          { k: "trial_days", l: "Trial days", type: "number", def: 14 },
          { k: "ai_monthly", l: "AI drafts / month", type: "number" },
          { k: "catalogs", l: "Max catalogs", type: "number" },
          {
            k: "campaign_messages",
            l: "Campaign messages / month",
            type: "number",
          },
          { k: "features_csv", l: "Modules (comma separated)" },
        ]}
        toBody={(x) => ({
          key: x.key,
          name: x.name,
          monthly_price: Number(x.monthly_price || 0),
          annual_price: Number(x.annual_price || 0),
          trial_days: Number(x.trial_days || 0),
          currency: "INR",
          active: true,
          features: Object.fromEntries(
            String(x.features_csv || "")
              .split(",")
              .map((f) => [f.trim(), true])
              .filter(([f]) => f),
          ),
          limits: {
            ai_monthly: Number(x.ai_monthly || 0),
            catalogs: Number(x.catalogs || 1),
            campaign_messages: Number(x.campaign_messages || 0),
          },
        })}
        columns={[
          { k: "name", l: "Plan" },
          { k: "monthly_price", l: "₹/mo" },
          { k: "annual_price", l: "₹/yr" },
          {
            k: "limits",
            l: "Limits",
            r: (r) =>
              `AI ${r.limits?.ai_monthly ?? "∞"} · catalogs ${r.limits?.catalogs ?? "∞"}`,
          },
          {
            k: "features",
            l: "Modules",
            r: (r) =>
              Object.keys(r.features || {}).filter((k) => r.features[k]).length,
          },
        ]}
      />
    </div>
  );
}

export function Topics() {
  const [storeId, setStoreId] = useState("");
  const stores = useQuery({
    queryKey: ["stores-all"],
    queryFn: () => get("/super/stores/all"),
  });
  return (
    <div>
      <PageHeader
        title="Review topics"
        desc="Keyword chips in English, Hindi and Gujarati per industry or store, with writing prompts and AI context."
      />
      <label className="block mb-4">
        <span className="lbl">Filter by store</span>
        <select
          className="inp"
          value={storeId}
          onChange={(e) => setStoreId(e.target.value)}
          data-testid="topics-store-filter"
        >
          <option value="">All stores</option>
          {(stores.data || []).map((store) => (
            <option key={store.id} value={store.id}>{store.name}</option>
          ))}
        </select>
        <span className="hint">Includes shared topics for the store's industry.</span>
      </label>
      <Crud
        title="Topics"
        testid="topics"
        qkey={["topics"]}
        url="/super/topics"
        params={storeId ? { store_id: storeId } : {}}
        fromRow={(row) => ({
          ...row,
          en: row.labels?.en ?? "",
          hi: row.labels?.hi ?? "",
          gu: row.labels?.gu ?? "",
          p_en: row.prompts?.en ?? "",
          p_hi: row.prompts?.hi ?? "",
          p_gu: row.prompts?.gu ?? "",
          ratings_csv: (row.ratings ?? [1, 2, 3, 4, 5]).join(","),
        })}
        canCreate
        canEdit
        canDelete
        fields={[
          { k: "key", l: "Key (e.g. food_quality)", req: true },
          { k: "industry", l: "Industry slug (blank = all)" },
          { k: "en", l: "English label", req: true },
          { k: "hi", l: "Hindi label" },
          { k: "gu", l: "Gujarati label" },
          { k: "p_en", l: "Writing prompt (EN)" },
          { k: "p_hi", l: "Writing prompt (HI)" },
          { k: "p_gu", l: "Writing prompt (GU)" },
          { k: "ai_context", l: "AI context" },
          { k: "ratings_csv", l: "Ratings (e.g. 1,2,3,4,5)", def: "1,2,3,4,5" },
          { k: "active", l: "Active", type: "bool" },
        ]}
        toBody={(x) => ({
          key: x.key,
          industry: x.industry || "",
          labels: {
            en: x.en ?? "",
            hi: x.hi ?? "",
            gu: x.gu ?? "",
          },
          prompts: {
            en: x.p_en ?? "",
            hi: x.p_hi ?? "",
            gu: x.p_gu ?? "",
          },
          ai_context: x.ai_context || "",
          ratings: String(
            x.ratings_csv ?? "1,2,3,4,5",
          )
            .split(",")
            .map(Number)
            .filter(Boolean),
          active: !!x.active,
          store_ids: x.store_ids ?? (storeId ? [storeId] : []),
        })}
        columns={[
          { k: "key", l: "Key" },
          { k: "industry", l: "Industry", r: (r) => r.industry || "All" },
          {
            k: "labels",
            l: "Labels",
            r: (r) =>
              `${r.labels.en} · ${r.labels.hi || "—"} · ${r.labels.gu || "—"}`,
          },
          { k: "active", l: "Active", r: (r) => (r.active ? "Yes" : "No") },
        ]}
      />
    </div>
  );
}

export function AiOverview() {
  const paging = useTablePage("ai");
  const q = useQuery({
    queryKey: ["super-ai", paging.page, paging.size],
    queryFn: () => get("/super/ai", { page: paging.page, size: paging.size }),
  });
  const d = q.data;
  return (
    <div>
      <PageHeader
        title="AI usage"
        desc={
          d
            ? `Model: ${d.model || "—"} · ${d.configured ? "configured" : "not configured"}`
            : ""
        }
      />
      {d && (
        <div className="card p-4 mb-4">
          <Toggle
            label="AI writing help enabled platform-wide"
            checked={d.ai_enabled}
            onChange={async (v) => {
              if (await run(() => api.put("/super/ai", { ai_enabled: v })))
                q.refetch();
            }}
            testid="super-ai-toggle"
          />
        </div>
      )}
      <TableWrap pagination={{ ...paging, total: q.data?.total, busy: q.isFetching }}>
        <table className="tbl">
          <thead>
            <tr>
              <th>Store</th>
              <th>Drafts</th>
              <th>Copied</th>
              <th>Errors</th>
              <th>Tokens</th>
              <th>Cost (USD)</th>
            </tr>
          </thead>
          <tbody>
            {(d?.stores || []).map((s) => (
              <tr key={s.store}>
                <td>{s.store}</td>
                <td>{s.n}</td>
                <td>{s.copied}</td>
                <td>{s.errors}</td>
                <td>{s.tokens}</td>
                <td>{Number(s.cost).toFixed(4)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
    </div>
  );
}

export function Resellers() {
  return (
    <div>
      <PageHeader
        title="Resellers"
        desc="Agency / reseller foundation. Amperaa Super Admin keeps full control."
      />
      <Crud
        title="Resellers"
        testid="resellers"
        qkey={["resellers"]}
        url="/super/resellers"
        canCreate
        canEdit={false}
        canDelete
        fields={[
          { k: "name", l: "Name", req: true },
          { k: "email", l: "Email" },
          { k: "commission_pct", l: "Commission %", type: "number" },
        ]}
        toBody={(x) => ({
          name: x.name,
          email: x.email || "",
          commission_pct: Number(x.commission_pct || 0),
          store_ids: [],
          active: true,
        })}
        columns={[
          { k: "name", l: "Name" },
          { k: "email", l: "Email" },
          { k: "commission_pct", l: "Commission %" },
          { k: "active", l: "Active", r: (r) => (r.active ? "Yes" : "No") },
        ]}
      />
    </div>
  );
}

export function ResetLink({ userId }) {
  return (
    <button
      className="btn-outline btn-sm"
      data-testid={`reset-link-${userId}`}
      onClick={async () => {
        const r = await run(
          () => api.post(`/super/users/${userId}/reset-link`),
          null,
        );
        if (r && (await copyText(`${PUBLIC_ORIGIN}${r.data.path}`)))
          toast.success("Reset link copied (valid 24h)");
      }}
    >
      Reset link
    </button>
  );
}
