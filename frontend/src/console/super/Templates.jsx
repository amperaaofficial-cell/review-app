import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Upload, Download, Link2, Pencil, Trash2, FileCheck2 } from "lucide-react";
import { toast } from "sonner";
import { api, get, errMsg, fmtDate } from "@/lib/api";
import { PageHeader, Loading, Badge, Empty, Pager, Modal, Field, Toggle, TableWrap } from "@/console/kit";

const SAMPLE = `rating,text,language,tags,industry
5,"Wonderful experience, friendly staff and everything was spotless.",en,friendly;clean,
4,"Good service overall, just a short wait at the counter.",en,service,restaurant
3,"It was okay. Some things were good, a few could be better.",en,average,
2,"Service was slower than expected and nobody updated me.",en,wait;service,salon
1,"Very disappointing visit, my issue was not resolved.",en,complaint,
5,"बहुत अच्छा अनुभव, स्टाफ विनम्र और जगह साफ थी।",hi,service,
3,"अनुभव ठीक रहा, सेवा और तेज़ हो सकती है।",hi,average,
5,"ખૂબ સરસ અનુભવ, સ્ટાફ મદદરૂપ અને જગ્યા સ્વચ્છ હતી.",gu,service,
2,"સેવા ધીમી હતી અને રાહ લાંબી જોવી પડી.",gu,wait,
`;

export function StoreMulti({ stores, value, onChange, testid = "store-multi" }) {
  const [q, setQ] = useState("");
  const list = stores.filter((s) => s.name.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="border border-[#DFE7F2] rounded-[4px]" data-testid={testid}>
      <input className="inp border-0 border-b rounded-none" placeholder="Search stores" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="max-h-44 overflow-y-auto p-1">
        {list.map((s) => (
          <label key={s.id} className="flex items-center gap-2 px-2 py-1.5 text-sm hover:bg-[#F8FAFF] rounded-[3px] cursor-pointer">
            <input type="checkbox" checked={value.includes(s.id)} onChange={(e) => onChange(e.target.checked ? [...value, s.id] : value.filter((x) => x !== s.id))} data-testid={`${testid}-${s.slug}`} />
            <span className="truncate">{s.name}</span><span className="text-xs text-[#94A3B8]">/{s.slug}</span>
          </label>
        ))}
        {!list.length && <p className="text-xs text-[#64748B] p-2">No stores</p>}
      </div>
    </div>
  );
}

function TemplateForm({ t, stores, cats, onDone }) {
  const [f, setF] = useState(t ? { ...t, tags: (t.tags || []).join(", "), store_ids: t.store_ids || [] } : { text: "", rating: 5, language: "en", industry: "", tags: "", is_global: true, store_ids: [], active: true });
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const save = async (e) => {
    e.preventDefault();
    const body = { text: f.text, rating: Number(f.rating), language: f.language, industry: f.industry, tags: f.tags.split(",").map((x) => x.trim()).filter(Boolean), is_global: f.is_global, store_ids: f.store_ids, active: f.active };
    try {
      if (t) await api.patch(`/super/templates/${t.id}`, body);
      else await api.post("/super/templates", body);
      toast.success("Template saved");
      onDone();
    } catch (err) {
      toast.error(errMsg(err));
    }
  };
  return (
    <form onSubmit={save} className="space-y-4" data-testid="template-form">
      <Field label="Text"><textarea rows={4} className="inp" required minLength={10} value={f.text} onChange={(e) => set("text", e.target.value)} data-testid="template-text-input" /></Field>
      <div className="grid grid-cols-3 gap-3">
        <Field label="Rating"><select className="inp" value={f.rating} onChange={(e) => set("rating", e.target.value)} data-testid="template-rating-select">{[5, 4, 3, 2, 1].map((r) => <option key={r} value={r}>{r}★</option>)}</select></Field>
        <Field label="Language"><select className="inp" value={f.language} onChange={(e) => set("language", e.target.value)} data-testid="template-language-input"><option value="en">English</option><option value="hi">Hindi</option><option value="gu">Gujarati</option></select></Field>
        <Field label="Industry"><select className="inp" value={f.industry} onChange={(e) => set("industry", e.target.value)} data-testid="template-industry-select"><option value="">Any</option>{cats.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}</select></Field>
      </div>
      <Field label="Tags" hint="Comma separated"><input className="inp" value={f.tags} onChange={(e) => set("tags", e.target.value)} data-testid="template-tags-input" /></Field>
      <Toggle label="Shared central template" desc="Available to every store matching the industry" checked={f.is_global} onChange={(v) => set("is_global", v)} testid="template-global-toggle" />
      <Field label="Assigned stores"><StoreMulti stores={stores} value={f.store_ids} onChange={(v) => set("store_ids", v)} testid="template-stores" /></Field>
      <Toggle label="Active" checked={f.active} onChange={(v) => set("active", v)} testid="template-active-toggle" />
      <button className="btn-primary w-full" data-testid="template-save-btn">Save template</button>
    </form>
  );
}

function ImportCsv({ stores, onDone }) {
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [result, setResult] = useState(null);
  const [global, setGlobal] = useState(true);
  const [sids, setSids] = useState([]);
  const [busy, setBusy] = useState(false);
  const send = async (dry) => {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("dry_run", dry ? "true" : "false");
    fd.append("is_global", global ? "true" : "false");
    fd.append("store_ids", sids.join(","));
    setBusy(true);
    try {
      const { data } = await api.post("/super/templates/import", fd);
      if (dry) setPreview(data);
      else {
        setResult(data);
        toast.success(`Imported ${data.created} templates`);
        onDone();
      }
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setBusy(false);
    }
  };
  if (result) {
    return (
      <div className="space-y-3" data-testid="csv-import-result">
        <div className="grid grid-cols-3 gap-2 text-center">
          {[["Created", result.created, "active"], ["Skipped", result.skipped, "pending"], ["Invalid", result.invalid, "error"]].map(([l, n, s]) => (
            <div key={l} className="card p-3"><p className="text-2xl font-extrabold" data-testid={`csv-result-${l.toLowerCase()}`}>{n}</p><Badge s={s}>{l}</Badge></div>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-4" data-testid="csv-import">
      <Field label="CSV file" hint="Columns: rating,text,language,tags,industry · UTF-8 · tags separated by ;">
        <input type="file" accept=".csv,text/csv" className="inp py-1.5 h-auto" onChange={(e) => { setFile(e.target.files?.[0] || null); setPreview(null); }} data-testid="csv-file-input" />
      </Field>
      <Toggle label="Add as shared central templates" checked={global} onChange={setGlobal} testid="csv-global-toggle" />
      <Field label="Also assign to stores (optional)"><StoreMulti stores={stores} value={sids} onChange={setSids} testid="csv-stores" /></Field>
      {!preview ? (
        <button className="btn-primary w-full" disabled={!file || busy} onClick={() => send(true)} data-testid="csv-preview-btn"><FileCheck2 /> {busy ? "Validating…" : "Validate & preview"}</button>
      ) : (
        <>
          <div className="flex gap-2 flex-wrap" data-testid="csv-preview-summary">
            <Badge s="active">{preview.summary.new} new</Badge><Badge s="pending">{preview.summary.duplicate} duplicate</Badge><Badge s="error">{preview.summary.invalid} invalid</Badge>
          </div>
          <div className="max-h-64 overflow-auto border border-[#DFE7F2] rounded-[4px]">
            <table className="tbl text-xs"><thead><tr><th>Line</th><th>★</th><th>Text</th><th>Status</th></tr></thead>
              <tbody>{preview.rows.map((r) => (
                <tr key={r.line} data-testid={`csv-row-${r.line}`}><td>{r.line}</td><td>{r.rating ?? "?"}</td><td className="min-w-[200px] whitespace-pre-wrap">{r.text}</td><td><Badge s={r.status === "new" ? "active" : r.status === "invalid" ? "error" : "pending"}>{r.status}</Badge>{r.error && <p className="text-[10px] text-[#64748B] mt-1">{r.error}</p>}</td></tr>
              ))}</tbody>
            </table>
          </div>
          <button className="btn-primary w-full" disabled={busy || !preview.summary.new} onClick={() => send(false)} data-testid="csv-import-confirm-btn">{busy ? "Importing…" : `Import ${preview.summary.new} templates`}</button>
        </>
      )}
    </div>
  );
}

function Assign({ stores, selected, filter, onDone }) {
  const [sids, setSids] = useState([]);
  const [scope, setScope] = useState(selected.length ? "selected" : "filter");
  const run = async (action) => {
    try {
      const { data } = await api.post("/super/templates/assign", { store_ids: sids, action, ...(scope === "selected" ? { template_ids: selected } : { filter }) });
      toast.success(`${action === "assign" ? "Assigned" : "Unassigned"} ${data.matched} templates`);
      onDone();
    } catch (err) {
      toast.error(errMsg(err));
    }
  };
  return (
    <div className="space-y-4" data-testid="bulk-assign">
      <div className="grid grid-cols-2 gap-2">
        <button type="button" disabled={!selected.length} onClick={() => setScope("selected")} className={`btn-outline ${scope === "selected" ? "border-[#2563EB] text-[#1D4ED8]" : ""}`} data-testid="assign-scope-selected">{selected.length} selected</button>
        <button type="button" onClick={() => setScope("filter")} className={`btn-outline ${scope === "filter" ? "border-[#2563EB] text-[#1D4ED8]" : ""}`} data-testid="assign-scope-filter">All matching filter</button>
      </div>
      {scope === "filter" && <p className="text-xs text-[#64748B]">Filter: rating {filter.rating || "any"} · industry {filter.industry || "any"} · language {filter.language || "any"} · tag {filter.tag || "any"}</p>}
      <StoreMulti stores={stores} value={sids} onChange={setSids} testid="assign-stores" />
      <div className="grid grid-cols-2 gap-2">
        <button className="btn-primary" disabled={!sids.length} onClick={() => run("assign")} data-testid="assign-confirm-btn">Assign</button>
        <button className="btn-danger" disabled={!sids.length} onClick={() => run("unassign")} data-testid="unassign-confirm-btn">Unassign</button>
      </div>
    </div>
  );
}

function BulkDelete({ selected, filter, onDone, onClose }) {
  const [scope, setScope] = useState(selected.length ? "selected" : "filter");
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (scope === "selected" && !selected.length) return;
    const count = scope === "selected" ? `${selected.length} selected template(s)` : "all templates matching the current filter";
    if (!window.confirm(`Are you sure you want to delete ${count}? Usage history is kept.`)) return;
    setBusy(true);
    try {
      try {
        const { data } = await api.post("/super/templates/bulk-delete", scope === "selected" ? { template_ids: selected } : { filter });
        toast.success(`Deleted ${data.deleted} template${data.deleted === 1 ? "" : "s"}`);
      } catch (err) {
        if (err?.response?.status === 404 && scope === "selected") {
          await Promise.all(selected.map((id) => api.delete(`/super/templates/${id}`)));
          toast.success(`Deleted ${selected.length} template${selected.length > 1 ? "s" : ""}`);
        } else {
          throw err;
        }
      }
      onDone();
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  const hasFilter = Boolean(filter.rating || filter.industry || filter.language || filter.tag || filter.store_id || filter.q || filter.usage);

  return (
    <div className="space-y-4" data-testid="bulk-delete">
      <p className="text-sm text-[#475569]">
        Delete review templates in bulk. Deleted templates cannot be restored, but existing copy usage history is kept.
      </p>
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          disabled={!selected.length}
          onClick={() => setScope("selected")}
          className={`btn-outline ${scope === "selected" ? "border-[#DC2626] text-[#DC2626] font-semibold" : ""}`}
          data-testid="delete-scope-selected"
        >
          {selected.length} selected
        </button>
        <button
          type="button"
          onClick={() => setScope("filter")}
          className={`btn-outline ${scope === "filter" ? "border-[#DC2626] text-[#DC2626] font-semibold" : ""}`}
          data-testid="delete-scope-filter"
        >
          All matching filter
        </button>
      </div>
      {scope === "filter" && (
        <p className="text-xs text-[#64748B]">
          {hasFilter
            ? `Filter: rating ${filter.rating || "any"} · industry ${filter.industry || "any"} · language ${filter.language || "any"} · tag ${filter.tag || "any"} · store ${filter.store_id || "any"} · usage ${filter.usage || "any"}`
            : "No active filters. This will delete all templates in the library."}
        </p>
      )}
      <div className="grid grid-cols-2 gap-2 pt-2">
        <button type="button" className="btn-outline" onClick={onClose}>Cancel</button>
        <button
          type="button"
          className="btn-danger justify-center"
          disabled={busy || (scope === "selected" && !selected.length)}
          onClick={run}
          data-testid="confirm-bulk-delete-btn"
        >
          <Trash2 /> {busy ? "Deleting…" : "Delete templates"}
        </button>
      </div>
    </div>
  );
}

export default function Templates() {
  const qc = useQueryClient();
  const [flt, setFlt] = useState({ rating: "", industry: "", language: "", tag: "", store_id: "", usage: "", q: "" });
  const [page, setPage] = useState(1);
  const [sel, setSel] = useState([]);
  const [modal, setModal] = useState(null);
  const params = Object.fromEntries(Object.entries({ ...flt, page }).filter(([, v]) => v !== ""));
  const q = useQuery({ queryKey: ["templates", params], queryFn: () => get("/super/templates", params), placeholderData: (p) => p });
  const stores = useQuery({ queryKey: ["stores-all"], queryFn: () => get("/super/stores/all") }).data || [];
  const cats = useQuery({ queryKey: ["categories"], queryFn: () => get("/super/categories") }).data || [];
  const setF = (k, v) => { setFlt((x) => ({ ...x, [k]: v })); setPage(1); };
  const refresh = () => { setModal(null); setSel([]); qc.invalidateQueries({ queryKey: ["templates"] }); };
  const sample = () => {
    const url = URL.createObjectURL(new Blob(["\uFEFF" + SAMPLE], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "amperaa-review-templates-sample.csv";
    a.click();
  };
  const del = async (t) => {
    if (!window.confirm("Delete this template? Usage history is kept.")) return;
    try { await api.delete(`/super/templates/${t.id}`); toast.success("Deleted"); refresh(); } catch (e) { toast.error(errMsg(e)); }
  };
  const bulkDel = async () => {
    if (!sel.length) {
      setModal({ type: "delete" });
      return;
    }
    if (!window.confirm(`Delete ${sel.length} selected template${sel.length > 1 ? "s" : ""}? Usage history is kept.`)) return;
    try {
      try {
        const { data } = await api.post("/super/templates/bulk-delete", { template_ids: sel });
        toast.success(`Deleted ${data.deleted} template${data.deleted === 1 ? "" : "s"}`);
      } catch (err) {
        if (err?.response?.status === 404) {
          await Promise.all(sel.map((id) => api.delete(`/super/templates/${id}`)));
          toast.success(`Deleted ${sel.length} template${sel.length > 1 ? "s" : ""}`);
        } else {
          throw err;
        }
      }
      refresh();
    } catch (e) {
      toast.error(errMsg(e));
    }
  };
  const items = q.data?.items || [];
  const storeName = (id) => stores.find((s) => s.id === id)?.name;
  const now = Date.now();

  return (
    <div>
      <PageHeader title="Review template library" desc="Central, admin-curated suggestions. Copies retire a template globally for the configured cooldown."
        actions={<>
          <button className="btn-outline" onClick={sample} data-testid="download-sample-csv-btn"><Download /> Sample CSV</button>
          <button className="btn-outline" onClick={() => setModal({ type: "import" })} data-testid="import-csv-btn"><Upload /> Import CSV</button>
          <button className="btn-outline" onClick={() => setModal({ type: "assign" })} data-testid="bulk-assign-btn"><Link2 /> Bulk assign</button>
          <button className="btn-danger" onClick={bulkDel} data-testid="bulk-delete-btn" aria-label="Bulk delete reviews" title="Bulk delete reviews"><Trash2 /> Bulk delete {sel.length ? `(${sel.length})` : ""}</button>
          <button className="btn-primary" onClick={() => setModal({ type: "form" })} data-testid="add-template-btn"><Plus /> Add template</button>
        </>} />
      <div className="flex flex-wrap gap-2 mb-3" data-testid="language-departments">
        {[["", "All languages"], ["en", "English library"], ["hi", "हिंदी Hindi library"], ["gu", "ગુજરાતી Gujarati library"]].map(([k, l]) => (
          <button key={k || "all"} onClick={() => setF("language", k)} data-testid={`lang-dept-${k || "all"}`}
            className={`h-8 px-3.5 rounded-full text-xs font-semibold border transition-colors ${flt.language === k ? "bg-[#2563EB] text-white border-transparent" : "bg-white border-[#DFE7F2] text-[#334155] hover:border-[#B8C7DC]"}`}>{l}</button>
        ))}
      </div>
      <div className="card p-3 mb-4 grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-2" data-testid="template-filters">
        <input className="inp col-span-2" placeholder="Search text" value={flt.q} onChange={(e) => setF("q", e.target.value)} data-testid="filter-q" />
        <select className="inp" value={flt.rating} onChange={(e) => setF("rating", e.target.value)} data-testid="filter-rating"><option value="">All ratings</option>{[5, 4, 3, 2, 1].map((r) => <option key={r} value={r}>{r}★</option>)}</select>
        <select className="inp" value={flt.industry} onChange={(e) => setF("industry", e.target.value)} data-testid="filter-industry"><option value="">Any industry</option>{cats.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}</select>
        <select className="inp" value={flt.language} onChange={(e) => setF("language", e.target.value)} data-testid="filter-language"><option value="">Any language</option><option value="en">English</option><option value="hi">Hindi</option><option value="gu">Gujarati</option></select>
        <select className="inp" value={flt.store_id} onChange={(e) => setF("store_id", e.target.value)} data-testid="filter-store"><option value="">Any store</option>{stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        <select className="inp" value={flt.usage} onChange={(e) => setF("usage", e.target.value)} data-testid="filter-usage"><option value="">Any usage</option><option value="available">Available</option><option value="cooldown">In cooldown</option><option value="never">Never used</option></select>
      </div>
      <TableWrap>
        {q.isLoading ? <div className="p-4"><Loading /></div> : items.length === 0 ? <Empty title="No templates match" testid="templates-empty" /> : (
          <table className="tbl">
            <thead><tr>
              <th className="w-8"><input type="checkbox" aria-label="Select all" checked={items.every((t) => sel.includes(t.id))} onChange={(e) => setSel(e.target.checked ? items.map((t) => t.id) : [])} data-testid="select-all-templates" /></th>
              <th>★</th><th>Text</th><th>Lang</th><th>Scope</th><th>Uses</th><th>Status</th><th />
            </tr></thead>
            <tbody>{items.map((t) => {
              const cool = t.next_eligible_at && new Date(t.next_eligible_at) > now;
              return (
                <tr key={t.id} data-testid={`template-row-${t.id}`}>
                  <td><input type="checkbox" checked={sel.includes(t.id)} onChange={(e) => setSel(e.target.checked ? [...sel, t.id] : sel.filter((x) => x !== t.id))} data-testid={`select-template-${t.id}`} /></td>
                  <td className="font-bold">{t.rating}</td>
                  <td className="min-w-[260px] text-[13px]">{t.text}<div className="flex flex-wrap gap-1 mt-1">{t.industry && <Badge>{t.industry}</Badge>}{(t.tags || []).map((g) => <Badge key={g}>{g}</Badge>)}<Badge>{t.source}</Badge></div></td>
                  <td className="uppercase text-xs">{t.language}</td>
                  <td className="text-xs whitespace-nowrap">{t.is_global ? "Shared" : "Store-only"}<p className="text-[#64748B] max-w-[160px] truncate">{(t.store_ids || []).map(storeName).filter(Boolean).join(", ") || "—"}</p></td>
                  <td className="tabular-nums">{t.uses}</td>
                  <td className="whitespace-nowrap">{!t.active ? <Badge s="off">Inactive</Badge> : cool ? <Badge s="cooldown" testid={`template-cooldown-${t.id}`}>Until {fmtDate(t.next_eligible_at)}</Badge> : <Badge s="available" />}</td>
                  <td className="text-right whitespace-nowrap">
                    <button className="btn-icon" onClick={() => setModal({ type: "form", t })} aria-label="Edit" data-testid={`edit-template-${t.id}`}><Pencil /></button>
                    <button className="btn-icon" onClick={() => del(t)} aria-label="Delete" data-testid={`delete-template-${t.id}`}><Trash2 /></button>
                  </td>
                </tr>
              );
            })}</tbody>
          </table>
        )}
        <Pager page={page} total={q.data?.total} size={25} setPage={setPage} />
      </TableWrap>
      <Modal open={modal?.type === "form"} onClose={() => setModal(null)} title={modal?.t ? "Edit template" : "Add template"} testid="template-modal">
        {modal?.type === "form" && <TemplateForm t={modal.t} stores={stores} cats={cats} onDone={refresh} />}
      </Modal>
      <Modal open={modal?.type === "import"} onClose={() => setModal(null)} title="Import templates from CSV" desc="Duplicates are detected by normalized text and linked to the same cooldown identity." wide testid="csv-modal">
        {modal?.type === "import" && <ImportCsv stores={stores} onDone={() => qc.invalidateQueries({ queryKey: ["templates"] })} />}
      </Modal>
      <Modal open={modal?.type === "assign"} onClose={() => setModal(null)} title="Bulk assign templates" testid="assign-modal">
        {modal?.type === "assign" && <Assign stores={stores} selected={sel} filter={{ rating: flt.rating ? Number(flt.rating) : undefined, industry: flt.industry || undefined, language: flt.language || undefined, tag: flt.tag || undefined }} onDone={refresh} />}
      </Modal>
      <Modal open={modal?.type === "delete"} onClose={() => setModal(null)} title="Bulk delete templates" testid="delete-modal">
        {modal?.type === "delete" && (
          <BulkDelete
            selected={sel}
            filter={{
              rating: flt.rating ? Number(flt.rating) : undefined,
              industry: flt.industry || undefined,
              language: flt.language || undefined,
              tag: flt.tag || undefined,
              store_id: flt.store_id || undefined,
              q: flt.q || undefined,
              usage: flt.usage || undefined,
            }}
            onDone={refresh}
            onClose={() => setModal(null)}
          />
        )}
      </Modal>
    </div>
  );
}
