import SearchableSelect from "@/console/SearchableSelect";
import { useTablePage } from "./TablePagination";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Plus,
  Pencil,
  Trash2,
  ArrowUp,
  ArrowDown,
  Check,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { api, get, errMsg } from "@/lib/api";
import {
  Loading,
  Empty,
  Modal,
  Field,
  Toggle,
  Badge,
  TableWrap,
} from "@/console/kit";
import { money } from "@/storefront/hooks";
import { MediaInput } from "@/console/MediaInput";
import { usePerms } from "@/console/v3/kitv3";

const BLANK = {
  name: "",
  category_id: "",
  description: "",
  price: "",
  image_url: null,
  available: true,
  active: true,
  sort: 0,
};

function ItemForm({ storeId, item, cats, onDone }) {
  const perms = usePerms(storeId);
  const allowed = perms.can("menu", item ? "edit" : "create");
  const [f, setF] = useState(
    item
      ? {
          ...BLANK,
          ...item,
          price: item.price ?? "",
          category_id: item.category_id || "",
        }
      : BLANK,
  );
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const save = async (e) => {
    e.preventDefault();
    if (!allowed) return;
    setBusy(true);
    const body = {
      name: f.name,
      service_kind: f.service_kind || "menu",
      max_guests: Number(f.max_guests || 2),
      category_id: f.category_id || null,
      description: f.description,
      price: f.price === "" ? null : Number(f.price),
      image_url: f.image_url || null,
      available: f.available,
      active: f.active,
      sort: Number(f.sort) || 0,
      tags: f.tags || [],
    };
    try {
      if (item)
        await api.patch(`/stores/${storeId}/menu/items/${item.id}`, body);
      else await api.post(`/stores/${storeId}/menu/items`, body);
      toast.success("Item saved");
      onDone();
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={save} className="space-y-4" data-testid="menu-item-form">
      <div className="grid sm:grid-cols-2 gap-4">
        <Field label="Name">
          <input
            className="inp"
            required
            value={f.name}
            onChange={(e) => set("name", e.target.value)}
            data-testid="menu-item-name-input"
          />
        </Field>
        <Field label="Category">
          <select
            className="inp"
            value={f.category_id}
            onChange={(e) => set("category_id", e.target.value)}
            data-testid="menu-item-category-select"
          >
            <option value="">Uncategorised</option>
            {cats.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Price (optional)">
          <input
            type="number"
            min="0"
            step="0.01"
            className="inp"
            value={f.price}
            onChange={(e) => set("price", e.target.value)}
            data-testid="menu-item-price-input"
          />
        </Field>
        <Field label="Sort order">
          <input
            type="number"
            className="inp"
            value={f.sort}
            onChange={(e) => set("sort", e.target.value)}
            data-testid="menu-item-sort-input"
          />
        </Field>
      </div>
      <Field label="Description">
        <textarea
          rows={2}
          className="inp"
          value={f.description}
          onChange={(e) => set("description", e.target.value)}
          data-testid="menu-item-description-input"
        />
      </Field>
      <Field
        label="Customer action"
        hint="Super Admin must enable the matching service. Room prices are per night."
      >
        <select
          className="inp"
          value={f.service_kind || "menu"}
          onChange={(e) => set("service_kind", e.target.value)}
        >
          <option value="menu">Menu item · table order</option>
          <option value="room">Hotel room · booking request</option>
          <option value="display">Display only</option>
        </select>
      </Field>
      {f.service_kind === "room" && (
        <Field label="Maximum guests">
          <input
            className="inp"
            type="number"
            min="1"
            max="30"
            value={f.max_guests || 2}
            onChange={(e) => set("max_guests", e.target.value)}
          />
        </Field>
      )}
      <Field label="Image">
        <MediaInput
          storeId={storeId}
          kind="menu"
          value={f.image_url}
          onChange={(v) => set("image_url", v)}
          testid="menu-item-image-input"
        />
      </Field>
      <div className="grid grid-cols-2 gap-4">
        <Toggle
          label="Available"
          checked={f.available}
          onChange={(v) => set("available", v)}
          testid="menu-item-available-toggle"
        />
        <Toggle
          label="Active (visible)"
          checked={f.active}
          onChange={(v) => set("active", v)}
          testid="menu-item-active-toggle"
        />
      </div>
      <button
        className="btn-primary w-full"
        disabled={busy || !allowed}
        data-testid="menu-item-save-btn"
      >
        {busy ? "Saving…" : "Save item"}
      </button>
    </form>
  );
}

export default function MenuManager({ storeId, store }) {
  const qc = useQueryClient();
  const perms = usePerms(storeId);
  const enabled = !!store?.features?.menu_catalog && perms.can("menu");
  const [category, setCategory] = useState("");
  const paging = useTablePage([storeId, category]);
  const q = useQuery({
    queryKey: ["menu", storeId, category, paging.page, paging.size],
    queryFn: () => get(`/stores/${storeId}/menu`, { page: paging.page, size: paging.size, category }),
    enabled,
  });
  const [modal, setModal] = useState(null);
  const [newCat, setNewCat] = useState("");
  const [editCat, setEditCat] = useState(null);
  if (!perms.ready) return <Loading rows={6} />;
  if (!enabled) return null;
  if (q.isLoading) return <Loading rows={6} />;
  const { categories, items } = q.data;
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["menu", storeId] });
    qc.invalidateQueries({ queryKey: ["public-store"] });
  };
  const run = async (fn, msg) => {
    try {
      await fn();
      if (msg) toast.success(msg);
      refresh();
    } catch (e) {
      toast.error(errMsg(e));
    }
  };
  const itemBody = (it, sort) => ({
    name: it.name,
    category_id: it.category_id || null,
    description: it.description || "",
    price: it.price ?? null,
    image_url: it.image_url || null,
    available: it.available,
    active: it.active,
    sort,
    tags: it.tags || [],
  });
  const move = (list, i, dir) => {
    const a = list[i],
      b = list[i + dir];
    if (!b || !perms.can("menu", "edit")) return;
    run(async () => {
      await api.patch(
        `/stores/${storeId}/menu/items/${a.id}`,
        itemBody(a, b.sort === a.sort ? a.sort + dir : b.sort),
      );
      await api.patch(
        `/stores/${storeId}/menu/items/${b.id}`,
        itemBody(b, a.sort),
      );
    });
  };
  const groups = [{ id: category || "all", name: categories.find((c) => c.id === category)?.name || (category === "none" ? "Uncategorised" : "All menu items"), items }];

  return (
    <div className="grid lg:grid-cols-[280px_minmax(0,1fr)] gap-4">
      <div
        className="card p-4 h-fit space-y-3"
        data-testid="menu-categories-panel"
      >
        <p className="text-sm font-bold">Categories</p>
        {categories.map((c) => (
          <div
            key={c.id}
            className="flex items-center gap-1.5"
            data-testid={`menu-category-row-${c.id}`}
          >
            {editCat?.id === c.id ? (
              <>
                <input
                  className="inp h-8"
                  value={editCat.name}
                  onChange={(e) =>
                    setEditCat({ ...editCat, name: e.target.value })
                  }
                  data-testid="menu-category-edit-input"
                />
                <button
                  className="btn-icon"
                  onClick={() =>
                    run(
                      () =>
                        api.patch(
                          `/stores/${storeId}/menu/categories/${c.id}`,
                          {
                            name: editCat.name,
                            sort: c.sort,
                            active: c.active,
                          },
                        ),
                      "Renamed",
                    ).then(() => setEditCat(null))
                  }
                  aria-label="Save"
                  data-testid="menu-category-save"
                  disabled={!perms.can("menu", "edit")}
                >
                  <Check />
                </button>
                <button
                  className="btn-icon"
                  onClick={() => setEditCat(null)}
                  aria-label="Cancel"
                >
                  <X />
                </button>
              </>
            ) : (
              <>
                <span className="flex-1 text-sm truncate">{c.name}</span>
                <button
                  className="btn-icon"
                  onClick={() => setEditCat(c)}
                  aria-label="Rename"
                  data-testid={`menu-category-edit-${c.id}`}
                  disabled={!perms.can("menu", "edit")}
                >
                  <Pencil />
                </button>
                <button
                  className="btn-icon"
                  onClick={() =>
                    window.confirm(
                      "Delete category? Items stay as uncategorised.",
                    ) &&
                    run(
                      () =>
                        api.delete(
                          `/stores/${storeId}/menu/categories/${c.id}`,
                        ),
                      "Category deleted",
                    )
                  }
                  aria-label="Delete"
                  data-testid={`menu-category-delete-${c.id}`}
                  disabled={!perms.can("menu", "delete")}
                >
                  <Trash2 />
                </button>
              </>
            )}
          </div>
        ))}
        <form
          className="flex gap-2 pt-1"
          onSubmit={(e) => {
            e.preventDefault();
            if (newCat.trim() && perms.can("menu", "create"))
              run(
                () =>
                  api.post(`/stores/${storeId}/menu/categories`, {
                    name: newCat.trim(),
                    sort: categories.length,
                    active: true,
                  }),
                "Category added",
              ).then(() => setNewCat(""));
          }}
        >
          <input
            className="inp h-8"
            placeholder="New category"
            value={newCat}
            onChange={(e) => setNewCat(e.target.value)}
            data-testid="menu-category-new-input"
          />
          <button
            className="btn-primary btn-sm"
            data-testid="menu-category-add-btn"
            disabled={!perms.can("menu", "create")}
          >
            <Plus />
          </button>
        </form>
      </div>
      <div className="space-y-4 min-w-0">
        <div className="flex justify-between items-center">
          <label className="text-sm text-[#64748B]">Category<SearchableSelect className="inp mt-1" aria-label="Menu category" value={category} onChange={(e) => setCategory(e.target.value)}><option value="">All categories</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}<option value="none">Uncategorised</option></SearchableSelect></label>
          <button
            className="btn-primary"
            onClick={() => setModal({})}
            data-testid="menu-item-add-btn"
            disabled={!perms.can("menu", "create")}
          >
            <Plus /> Add item
          </button>
        </div>
        {groups.length === 0 ? (
          <div className="card">
            <Empty
              title="No items yet"
              desc="Add categories and items to publish your catalog."
            />
          </div>
        ) : (
          groups.map((g) => (
            <TableWrap key={g.id || "none"} pagination={{ ...paging, total: q.data?.total ?? items.length, busy: q.isFetching }}>
              <div className="px-4 py-2.5 border-b border-[#DFE7F2] text-xs font-bold uppercase tracking-wider text-[#475569]">
                {g.name}
              </div>
              {g.items.length === 0 ? (
                <p className="px-4 py-4 text-sm text-[#64748B]">
                  No items in this category.
                </p>
              ) : (
                <table className="tbl">
                  <thead><tr>{["Image", "Item", "Price", "Status", "Actions"].map((label) => <th key={label}>{label}</th>)}</tr></thead>
                  <tbody>
                    {g.items.map((it, i) => (
                      <tr key={it.id} data-testid={`menu-item-row-${it.id}`}>
                        <td className="w-16 min-w-[64px]">
                          {it.image_url ? (
                            <img
                              src={it.image_url}
                              alt=""
                              loading="lazy"
                              width="40"
                              height="40"
                              className="h-10 w-10 min-w-[40px] rounded-[4px] object-cover"
                            />
                          ) : (
                            <span className="block h-10 w-10 rounded-[4px] bg-[#EEF2F8]" />
                          )}
                        </td>
                        <td className="min-w-[160px]">
                          <p className="font-semibold">{it.name}</p>
                          <p className="text-xs text-[#64748B] line-clamp-1">
                            {it.description}
                          </p>
                        </td>
                        <td className="whitespace-nowrap">
                          {it.price != null
                            ? money(store, it.price)
                            : "—"}
                        </td>
                        <td className="whitespace-nowrap space-x-1">
                          {!it.active ? (
                            <Badge s="off">Hidden</Badge>
                          ) : !it.available ? (
                            <Badge s="pending">Unavailable</Badge>
                          ) : (
                            <Badge s="active">Live</Badge>
                          )}
                        </td>
                        <td className="text-right whitespace-nowrap">
                          <button
                            className="btn-icon"
                            onClick={() => move(g.items, i, -1)}
                            disabled={!perms.can("menu", "edit") || i === 0 || (g.items[i - 1]?.category_id || null) !== (it.category_id || null)}
                            aria-label="Move up"
                            data-testid={`menu-item-up-${it.id}`}
                          >
                            <ArrowUp />
                          </button>
                          <button
                            className="btn-icon"
                            onClick={() => move(g.items, i, 1)}
                            disabled={!perms.can("menu", "edit") || i === g.items.length - 1 || (g.items[i + 1]?.category_id || null) !== (it.category_id || null)}
                            aria-label="Move down"
                            data-testid={`menu-item-down-${it.id}`}
                          >
                            <ArrowDown />
                          </button>
                          <button
                            className="btn-icon"
                            onClick={() => setModal({ item: it })}
                            aria-label="Edit"
                            data-testid={`menu-item-edit-${it.id}`}
                            disabled={!perms.can("menu", "edit")}
                          >
                            <Pencil />
                          </button>
                          <button
                            className="btn-icon"
                            onClick={() =>
                              window.confirm(`Delete ${it.name}?`) &&
                              run(
                                () =>
                                  api.delete(
                                    `/stores/${storeId}/menu/items/${it.id}`,
                                  ),
                                "Item deleted",
                              )
                            }
                            aria-label="Delete"
                            data-testid={`menu-item-delete-${it.id}`}
                            disabled={!perms.can("menu", "delete")}
                          >
                            <Trash2 />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </TableWrap>
          ))
        )}
      </div>
      <Modal
        open={!!modal}
        onClose={() => setModal(null)}
        title={modal?.item ? "Edit item" : "Add item"}
        testid="menu-item-modal"
      >
        {modal && (
          <ItemForm
            storeId={storeId}
            item={modal.item}
            cats={categories}
            onDone={() => {
              setModal(null);
              refresh();
            }}
          />
        )}
      </Modal>
    </div>
  );
}
