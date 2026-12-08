import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Lock, Plus, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { api, get, errMsg } from "@/lib/api";
import { Modal, Empty, TableWrap, FeatureOff, useTablePage } from "@/console/kit";

export function usePerms(storeId, { enabled = true } = {}) {
  const q = useQuery({
    queryKey: ["perms", storeId],
    queryFn: () => get(`/stores/${storeId}/permissions`),
    enabled: !!storeId && enabled,
    refetchInterval: 30000,
  });
  const can = (m, a = "view") => !!q.data?.perms?.[m]?.view && !!q.data?.perms?.[m]?.[a];
  return { can, data: q.data, ready: !!q.data, error: q.isError };
}

const LABELS = {
  business_profile: "Google Business",
  marketing: "Campaigns",
  points: "Points & loyalty",
  ai: "AI assistance",
  catalogs: "Catalogs",
  qr: "QR codes",
};

export function Guard({ storeId, module, children }) {
  const p = usePerms(storeId);
  if (!p.ready) return <div className="skel h-24" />;
  if (!p.can(module)) return <FeatureOff feature={LABELS[module] || module} />;
  return children(p);
}

export const Locked = ({ show }) =>
  show ? (
    <span
      className="badge bg-[#F1F5F9] text-[#64748B]"
      data-testid="locked-badge"
    >
      <Lock size={11} /> Locked
    </span>
  ) : null;

export async function run(fn, ok = "Saved") {
  try {
    const r = await fn();
    if (ok) toast.success(ok);
    return r;
  } catch (e) {
    toast.error(errMsg(e));
    return null;
  }
}

// Generic list + modal form for simple module records.
export function Crud({
  title,
  qkey,
  url,
  fields,
  columns,
  canCreate,
  canEdit,
  canDelete,
  toBody = (x) => x,
  fromRow = (x) => x,
  extraRow,
  testid,
  empty,
  params = {},
}) {
  const qc = useQueryClient();
  const paging = useTablePage([url, params]);
  const q = useQuery({ queryKey: [...qkey, params, paging.page, paging.size], queryFn: () => get(url, { ...params, page: paging.page, size: paging.size }) });
  const [edit, setEdit] = useState(null);
  const rows = Array.isArray(q.data) ? q.data : q.data?.items || [];
  const save = async (e) => {
    e.preventDefault();
    if (edit.id ? !canEdit : !canCreate) return;
    const body = toBody(edit);
    const r = await run(() =>
      edit.id ? api.patch(`${url}/${edit.id}`, body) : api.post(url, body),
    );
    if (r) {
      setEdit(null);
      qc.invalidateQueries({ queryKey: qkey });
    }
  };
  const del = async (row) => {
    if (!canDelete) return;
    if (!window.confirm("Remove this item?")) return;
    if (await run(() => api.delete(`${url}/${row.id}`), "Removed"))
      qc.invalidateQueries({ queryKey: qkey });
  };
  const blank = Object.fromEntries(
    fields.map((f) => [f.k, f.def ?? (f.type === "bool" ? true : "")]),
  );
  return (
    <div className="space-y-3" data-testid={testid}>
      <div className="flex items-center justify-between">
        <h2 className="text-base font-bold">{title}</h2>
        <button
          className="btn-primary"
          disabled={!canCreate}
          onClick={() => setEdit(blank)}
          data-testid={`${testid}-add`}
        >
          <Plus /> Add
        </button>
      </div>
      <TableWrap pagination={{ ...paging, total: q.data?.total ?? rows.length, busy: q.isFetching }}>
        {rows.length === 0 ? (
          <Empty title={empty || "Nothing here yet"} />
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                {columns.map((c) => (
                  <th key={c.k}>{c.l}</th>
                ))}
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} data-testid={`${testid}-row-${r.id}`}>
                  {columns.map((c) => (
                    <td key={c.k}>{c.r ? c.r(r) : String(r[c.k] ?? "—")}</td>
                  ))}
                  <td className="text-right whitespace-nowrap">
                    {extraRow?.(r)}
                    <button
                      className="btn-icon"
                      disabled={!canEdit}
                      onClick={() => setEdit(fromRow(r))}
                      aria-label="Edit"
                      data-testid={`${testid}-edit-${r.id}`}
                    >
                      <Pencil />
                    </button>
                    {canDelete !== undefined && (
                      <button
                        className="btn-icon"
                        disabled={!canDelete}
                        onClick={() => del(r)}
                        aria-label="Delete"
                        data-testid={`${testid}-del-${r.id}`}
                      >
                        <Trash2 />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </TableWrap>
      <Modal
        open={!!edit}
        onClose={() => setEdit(null)}
        title={edit?.id ? `Edit` : `Add`}
        testid={`${testid}-modal`}
      >
        {edit && (
          <form onSubmit={save} className="space-y-3">
            {fields.map((f) => (
              <label key={f.k} className="block">
                <span className="lbl">{f.l}</span>
                {f.type === "select" ? (
                  <select
                    className="inp"
                    value={edit[f.k] ?? ""}
                    onChange={(e) =>
                      setEdit({ ...edit, [f.k]: e.target.value })
                    }
                    data-testid={`${testid}-f-${f.k}`}
                  >
                    {f.opts.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </select>
                ) : f.type === "bool" ? (
                  <input
                    type="checkbox"
                    className="ml-2"
                    checked={!!edit[f.k]}
                    onChange={(e) =>
                      setEdit({ ...edit, [f.k]: e.target.checked })
                    }
                    data-testid={`${testid}-f-${f.k}`}
                  />
                ) : f.type === "text" ? (
                  <textarea
                    className="inp"
                    value={edit[f.k] ?? ""}
                    onChange={(e) =>
                      setEdit({ ...edit, [f.k]: e.target.value })
                    }
                    data-testid={`${testid}-f-${f.k}`}
                  />
                ) : (
                  <input
                    className="inp"
                    type={f.type || "text"}
                    required={f.req}
                    value={edit[f.k] ?? ""}
                    onChange={(e) =>
                      setEdit({ ...edit, [f.k]: e.target.value })
                    }
                    data-testid={`${testid}-f-${f.k}`}
                  />
                )}
              </label>
            ))}
            <button
              className="btn-primary w-full"
              data-testid={`${testid}-save`}
              disabled={edit.id ? !canEdit : !canCreate}
            >
              Save
            </button>
          </form>
        )}
      </Modal>
    </div>
  );
}

export const dt = (v) => (v ? String(v).slice(0, 16) : "");
export const toIso = (v) => (v ? new Date(v).toISOString() : null);
