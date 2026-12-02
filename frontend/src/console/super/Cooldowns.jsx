import SearchableSelect from "@/console/SearchableSelect";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, get, errMsg, fmtDateTime } from "@/lib/api";
import {
  PageHeader,
  TableWrap,
  Pager,
  Modal,
  Badge,
  Loading,
  Empty,
  Field,
} from "@/console/kit";

export default function Cooldowns() {
  const qc = useQueryClient();
  const [filter, setFilter] = useState({
    store_id: "",
    q: "",
    rating: "",
    cooldown_status: "active",
    sort: "cooldown_expires_at",
    direction: "desc",
  });
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(25);
  const [selected, setSelected] = useState([]);
  const [storesSelected, setStoresSelected] = useState([]);
  const [templateIds, setTemplateIds] = useState([]);
  const [templateQuery, setTemplateQuery] = useState("");
  const [availability, setAvailability] = useState("");
  const [templatePage, setTemplatePage] = useState(1);
  const [templateSize, setTemplateSize] = useState(25);
  const [auditPage, setAuditPage] = useState(1);
  const [auditSize, setAuditSize] = useState(25);
  const [days, setDays] = useState(180);
  const [pending, setPending] = useState(null);
  const [busy, setBusy] = useState(false);
  const stores =
    useQuery({
      queryKey: ["stores-all"],
      queryFn: () => get("/super/stores/all"),
    }).data || [];
  const q = useQuery({
    queryKey: ["cooldowns", filter, page, size],
    queryFn: () =>
      get("/super/cooldowns", {
        ...filter,
        store_id: filter.store_id || undefined,
        rating: filter.rating || undefined,
        page, size,
      }),
    refetchInterval: 30000,
  });
  const audit = useQuery({
    queryKey: ["cooldown-audit", filter.store_id, auditPage, auditSize],
    queryFn: () =>
      get("/super/cooldowns/audit", {
        store_id: filter.store_id || undefined,
        page: auditPage, size: auditSize,
      }),
  });
  const templateStore = storesSelected[0] || filter.store_id;
  const templates = useQuery({
    queryKey: [
      "cooldown-templates",
      templateStore,
      templateQuery,
      availability,
      templatePage, templateSize,
    ],
    enabled: !!templateStore,
    queryFn: () =>
      get(`/super/cooldowns/stores/${templateStore}/templates`, {
        q: templateQuery,
        availability,
        page: templatePage, size: templateSize,
      }),
  });
  const setF = (key, value) => {
    setFilter({ ...filter, [key]: value });
    setPage(1);
    setSelected([]);
    if (key === "store_id") {
      setAuditPage(1);
      setTemplatePage(1);
      setTemplateIds([]);
    }
  };
  const toggle = (values, value, setter) =>
    setter(
      values.includes(value)
        ? values.filter((i) => i !== value)
        : [...values, value],
    );
  const prepare = async (body) => {
    setBusy(true);
    try {
      const { data } = await api.post(
        "/super/cooldowns/operations/preview",
        body,
      );
      setPending({ ...data, ...body });
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  const confirm = async () => {
    setBusy(true);
    try {
      const { data } = await api.post(
        `/super/cooldowns/operations/${pending.operation_id}/confirm`,
        { confirmed: true },
      );
      toast.success(data.message);
      setPending(null);
      setSelected([]);
      setTemplateIds([]);
    } catch (e) {
      toast.error(errMsg(e));
      setPending(null);
    } finally {
      setBusy(false);
      [
        "cooldowns",
        "cooldown-audit",
        "cooldown-templates",
        "templates",
        "super-dashboard",
        "review-analytics",
        "stores",
      ].forEach((key) => qc.invalidateQueries({ queryKey: [key] }));
    }
  };
  const remove = (record_ids) =>
    prepare({
      action: "remove",
      scope: record_ids.length === 1 ? "single" : "bulk",
      record_ids,
    });
  return (
    <div className="space-y-6">
      <PageHeader
        title="Review Cooldown Management"
        desc="Review templates are shared; cooldowns belong to individual stores."
      />
      <div className="card p-4 grid gap-3 sm:grid-cols-3">
        <Field label="Store">
          <SearchableSelect
            className="inp"
            value={filter.store_id}
            onChange={(e) => setF("store_id", e.target.value)}
          >
            <option value="">All stores</option>
            {stores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </SearchableSelect>
        </Field>
        <Field label="Search store, review text or template ID">
          <input
            className="inp"
            value={filter.q}
            onChange={(e) => setF("q", e.target.value)}
          />
        </Field>
        <Field label="Rating">
          <SearchableSelect
            className="inp"
            value={filter.rating}
            onChange={(e) => setF("rating", e.target.value)}
          >
            <option value="">All ratings</option>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </SearchableSelect>
        </Field>
        <Field label="Status">
          <SearchableSelect
            className="inp"
            value={filter.cooldown_status}
            onChange={(e) => setF("cooldown_status", e.target.value)}
          >
            {[
              ["", "All statuses"],
              ["active", "Active"],
              ["expired", "Expired"],
              ["cleared", "Cleared"],
            ].map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </SearchableSelect>
        </Field>
        <Field label="Sort">
          <select
            className="inp"
            value={filter.sort}
            onChange={(e) => setF("sort", e.target.value)}
          >
            {[
              "store_name",
              "rating",
              "cooldown_started_at",
              "cooldown_expires_at",
              "cooldown_status",
            ].map((s) => (
              <option key={s} value={s}>
                {s.replaceAll("_", " ")}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Order">
          <select
            className="inp"
            value={filter.direction}
            onChange={(e) => setF("direction", e.target.value)}
          >
            <option value="desc">Descending</option>
            <option value="asc">Ascending</option>
          </select>
        </Field>
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          className="btn-primary"
          disabled={busy || !selected.length}
          onClick={() => remove(selected)}
        >
          Remove selected ({selected.length})
        </button>
        <button
          className="btn-ghost"
          disabled={busy || !filter.store_id}
          onClick={() =>
            prepare({
              action: "remove",
              scope: "store-wide",
              store_ids: [filter.store_id],
            })
          }
        >
          Clear all cooldowns for selected store
        </button>
        <button
          className="btn-ghost"
          disabled={busy}
          onClick={() => prepare({ action: "remove", scope: "global" })}
        >
          Clear All Store Cooldowns
        </button>
      </div>
      {q.isError && <p role="alert">{errMsg(q.error)}</p>}
      <TableWrap>
        {q.isLoading ? (
          <Loading />
        ) : !q.data?.items.length ? (
          <Empty title="No cooldown records match" />
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th>
                  <input
                    type="checkbox"
                    aria-label="Select active records on this page"
                    checked={
                      q.data.items.some(
                        (r) => r.cooldown_status === "active",
                      ) &&
                      q.data.items
                        .filter((r) => r.cooldown_status === "active")
                        .every((r) => selected.includes(r.id))
                    }
                    onChange={(e) =>
                      setSelected(
                        e.target.checked
                          ? [
                              ...new Set([
                                ...selected,
                                ...q.data.items
                                  .filter((r) => r.cooldown_status === "active")
                                  .map((r) => r.id),
                              ]),
                            ]
                          : selected.filter(
                              (id) => !q.data.items.some((r) => r.id === id),
                            ),
                      )
                    }
                  />
                </th>
                {[
                  "Store",
                  "Store ID",
                  "Template ID",
                  "Review",
                  "Rating",
                  "Tags",
                  "Started",
                  "Expiry",
                  "Remaining",
                  "Status",
                  "Actions",
                ].map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {q.data.items.map((r) => (
                <tr key={r.id}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`Select ${r.id}`}
                      disabled={r.cooldown_status !== "active"}
                      checked={selected.includes(r.id)}
                      onChange={() => toggle(selected, r.id, setSelected)}
                    />
                  </td>
                  <td>{r.store_name || "Deleted store"}</td>
                  <td className="text-xs">{r.store_id}</td>
                  <td className="text-xs">{r.review_template_id}</td>
                  <td title={r.text} className="min-w-[220px]">
                    {r.text?.slice(0, 140) || "Deleted template"}
                  </td>
                  <td>{r.rating}</td>
                  <td>{r.tags?.join(", ")}</td>
                  <td className="whitespace-nowrap">
                    {fmtDateTime(r.cooldown_started_at)}
                  </td>
                  <td className="whitespace-nowrap">
                    {fmtDateTime(r.cooldown_expires_at)}
                  </td>
                  <td>{Math.ceil(r.remaining_seconds / 3600)}h</td>
                  <td>
                    <Badge s={r.cooldown_status} />
                  </td>
                  <td>
                    <button
                      className="btn-ghost"
                      disabled={busy || r.cooldown_status !== "active"}
                      onClick={() => remove([r.id])}
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <Pager page={page} total={q.data?.total} size={size} setSize={setSize} setPage={setPage} />
      </TableWrap>
      <section className="card p-4 space-y-4">
        <h2 className="font-bold">Store templates and bulk actions</h2>
        <Field
          label="Select one or multiple stores"
          hint="Hold Ctrl or Command to select multiple stores. Template availability below is for the first selected store."
        >
          <select
            multiple
            className="inp min-h-28"
            value={storesSelected}
            onChange={(e) => {
              setStoresSelected(
                Array.from(e.target.selectedOptions, (o) => o.value),
              );
              setTemplateIds([]);
              setTemplatePage(1);
            }}
          >
            {stores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <button
          className="btn-ghost"
          disabled={busy || !storesSelected.length}
          onClick={() =>
            prepare({
              action: "remove",
              scope: "store-wide",
              store_ids: storesSelected,
            })
          }
        >
          Clear all active cooldowns in selected stores
        </button>
        {templateStore && (
          <>
            <div className="flex flex-wrap gap-2">
              <input
                aria-label="Search templates"
                placeholder="Search templates"
                className="inp"
                value={templateQuery}
                onChange={(e) => {
                  setTemplateQuery(e.target.value);
                  setTemplatePage(1);
                }}
              />
              <SearchableSelect
                aria-label="Template availability"
                className="inp"
                value={availability}
                onChange={(e) => {
                  setAvailability(e.target.value);
                  setTemplatePage(1);
                }}
              >
                <option value="">All eligible templates</option>
                <option value="available">Available</option>
                <option value="blocked">Blocked by cooldown</option>
              </SearchableSelect>
            </div>
            {templates.isError && <p role="alert">{errMsg(templates.error)}</p>}
            <TableWrap>
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Select</th>
                    <th>Template ID</th>
                    <th>Review</th>
                    <th>Rating</th>
                    <th>Tags</th>
                    <th>Availability</th>
                  </tr>
                </thead>
                <tbody>
                  {templates.data?.items.map((t) => (
                    <tr key={t.id}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Select template ${t.id}`}
                          checked={templateIds.includes(t.id)}
                          onChange={() =>
                            toggle(templateIds, t.id, setTemplateIds)
                          }
                        />
                      </td>
                      <td className="text-xs">{t.id}</td>
                      <td>{t.text}</td>
                      <td>{t.rating}</td>
                      <td>{t.tags?.join(", ")}</td>
                      <td>
                        <Badge s={t.blocked ? "cooldown" : "available"} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <Pager
                page={templatePage}
                total={templates.data?.total}
                size={templateSize}
                setSize={setTemplateSize}
                setPage={setTemplatePage}
              />
            </TableWrap>
            <div className="flex flex-wrap gap-2 items-end">
              <Field label="Cooldown days">
                <input
                  type="number"
                  min="1"
                  max="1098"
                  className="inp w-32"
                  value={days}
                  onChange={(e) => setDays(Number(e.target.value))}
                />
              </Field>
              {["apply", "remove"].map((action) => (
                <button
                  key={action}
                  className="btn-primary"
                  disabled={busy || !templateIds.length}
                  onClick={() =>
                    prepare({
                      action,
                      scope: "bulk",
                      store_ids: storesSelected.length
                        ? storesSelected
                        : [filter.store_id],
                      template_ids: templateIds,
                      days,
                    })
                  }
                >
                  {action === "apply" ? "Apply" : "Remove"} cooldown for{" "}
                  {templateIds.length} selected templates
                </button>
              ))}
            </div>
          </>
        )}
      </section>
      <section>
        <h2 className="font-bold mb-3">Cooldown audit history</h2>
        {audit.isError && <p role="alert">{errMsg(audit.error)}</p>}
        <TableWrap>
          <table className="tbl">
            <thead>
              <tr>
                {[
                  "When",
                  "Admin",
                  "Action",
                  "Scope",
                  "Store ID",
                  "Template IDs",
                  "Previous",
                  "New",
                  "Outcome",
                ].map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {audit.data?.items.map((a) => (
                <tr key={a.id}>
                  <td>{fmtDateTime(a.created_at)}</td>
                  <td title={a.admin_id}>{a.admin_name}</td>
                  <td>{a.action}</td>
                  <td>{a.action_type}</td>
                  <td>{a.store_id}</td>
                  <td>{a.review_template_ids.join(", ")}</td>
                  <td>{a.previous_status}</td>
                  <td>{a.new_status}</td>
                  <td>{a.outcome}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pager
            page={auditPage}
            total={audit.data?.total}
            size={auditSize}
            setSize={setAuditSize}
            setPage={setAuditPage}
          />
        </TableWrap>
      </section>
      <Modal
        open={!!pending}
        onClose={() => !busy && setPending(null)}
        title="Confirm cooldown operation"
        desc={
          pending?.scope === "global"
            ? "Are you sure you want to remove all active review cooldowns across all stores? This will make eligible review templates available again."
            : `Confirm ${pending?.action} cooldown for exactly ${pending?.affected || 0} records across ${pending?.store_scope?.length || 0} stores.`
        }
      >
        <p>
          {pending?.affected || 0} records will be affected. Records changed
          since this preview will be skipped.
        </p>
        <div className="flex gap-2 justify-end">
          <button
            className="btn-ghost"
            disabled={busy}
            onClick={() => setPending(null)}
          >
            Cancel
          </button>
          <button
            className="btn-primary"
            disabled={busy || !pending?.affected}
            onClick={confirm}
          >
            {busy ? "Updating…" : "Confirm"}
          </button>
        </div>
      </Modal>
    </div>
  );
}
