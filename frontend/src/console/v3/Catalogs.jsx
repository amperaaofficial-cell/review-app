import SearchableSelect from "@/console/SearchableSelect";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { GripVertical, Trash2, Star, Images } from "lucide-react";
import { api, get } from "@/lib/api";
import { Modal } from "@/console/kit";
import { MediaInput } from "@/console/MediaInput";
import { Crud, Guard, run } from "@/console/v3/kitv3";

const TYPES = [
  "menu",
  "products",
  "services",
  "collection",
  "gallery",
  "packages",
];
const csv = (v) => (Array.isArray(v) ? v.join(", ") : v || "");
const list = (v) =>
  String(v || "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);

function AddImage({ storeId, onAdd }) {
  const [v, setV] = useState(null);
  const add = (u) => {
    if (u && /^(https?:\/\/|\/api\/media\/file\/)/.test(u)) {
      onAdd(u);
      setV(null);
    }
  };
  return (
    <div
      className="flex gap-2 items-start"
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          add(v);
        }
      }}
    >
      <div className="flex-1">
        <MediaInput
          storeId={storeId}
          kind="menu"
          value={v}
          onChange={(u) => {
            if (u && u.includes("/api/media/file/")) add(u);
            else setV(u);
          }}
          testid="gallery-add"
          placeholder="Paste image URL, then Add — or upload"
        />
      </div>
      <button
        type="button"
        className="btn-outline"
        disabled={!v}
        onClick={() => add(v)}
        data-testid="gallery-add-btn"
      >
        Add
      </button>
    </div>
  );
}

function Gallery({ storeId, images, onChange }) {
  const [drag, setDrag] = useState(null);
  const move = (from, to) => {
    const xs = [...images];
    const [m] = xs.splice(from, 1);
    xs.splice(to, 0, m);
    onChange(xs);
  };
  return (
    <div className="space-y-2" data-testid="gallery-editor">
      <div className="grid grid-cols-4 gap-2">
        {images.map((im, i) => (
          <div
            key={im.url + i}
            draggable
            onDragStart={() => setDrag(i)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => {
              if (drag !== null) move(drag, i);
              setDrag(null);
            }}
            className="relative aspect-square rounded-[4px] overflow-hidden border border-[#DFE7F2] group"
            data-testid={`gallery-img-${i}`}
          >
            <img src={im.url} alt="" className="h-full w-full object-cover" />
            {i === 0 && (
              <span className="absolute top-1 left-1 badge bg-white text-[#0F172A]">
                <Star size={10} /> Cover
              </span>
            )}
            <div className="absolute inset-x-0 bottom-0 flex justify-between bg-black/50 text-white p-1">
              <GripVertical size={14} className="cursor-grab" />
              {i > 0 && (
                <button
                  type="button"
                  onClick={() => move(i, 0)}
                  className="text-[10px]"
                  data-testid={`gallery-cover-${i}`}
                >
                  Make cover
                </button>
              )}
              <button
                type="button"
                onClick={() => onChange(images.filter((_, k) => k !== i))}
                aria-label="Delete image"
                data-testid={`gallery-del-${i}`}
              >
                <Trash2 size={13} />
              </button>
            </div>
          </div>
        ))}
      </div>
      {images.length < 12 && (
        <AddImage
          storeId={storeId}
          onAdd={(u) => onChange([...images, { url: u }])}
        />
      )}
      <p className="hint">
        Drag to reorder. The first image is the cover. Up to 12 images.
      </p>
    </div>
  );
}

function ItemEditor({ storeId, store, item, catalogs, categories, onClose }) {
  const qc = useQueryClient();
  const [f, setF] = useState(() => ({
    ...item,
    images: item.images?.length
      ? item.images
      : item.image_url
        ? [{ url: item.image_url }]
        : [],
    allergens: csv(item.allergens),
    sizes: csv(item.sizes),
    colors: csv(item.colors),
    tags: csv(item.tags),
    variants: (item.variants || [])
      .map((v) => `${v.name}:${v.price ?? ""}`)
      .join(", "),
    tr: item.translations || {},
  }));
  const save = async (e) => {
    e.preventDefault();
    const body = {
      name: f.name,
      description: f.description || "",
      short_description: f.short_description || "",
      price: f.price === "" || f.price == null ? null : Number(f.price),
      discount_price:
        f.discount_price === "" || f.discount_price == null
          ? null
          : Number(f.discount_price),
      category_id: f.category_id || null,
      catalog_id: f.catalog_id || null,
      images: f.images,
      image_url: f.images[0]?.url || null,
      available: !!f.available,
      active: f.active !== false,
      featured: !!f.featured,
      bestseller: !!f.bestseller,
      service_kind: f.service_kind || "menu",
      max_guests: Number(f.max_guests || 2),
      ingredients: f.ingredients || "",
      duration: f.duration || "",
      allergens: list(f.allergens),
      sizes: list(f.sizes),
      colors: list(f.colors),
      tags: list(f.tags),
      variants: list(f.variants).map((v) => {
        const [n, p] = v.split(":");
        return { name: n.trim(), price: p ? Number(p) : null };
      }),
      translations: f.tr,
      sort: f.sort || 0,
    };
    const r = await run(() =>
      item.id
        ? api.patch(`/stores/${storeId}/menu/items/${item.id}`, body)
        : api.post(`/stores/${storeId}/menu/items`, body),
    );
    if (r) {
      qc.invalidateQueries({ queryKey: ["menu-v3", storeId] });
      qc.invalidateQueries({ queryKey: ["menu", storeId] });
      onClose();
    }
  };
  const inp = (k, l, type = "text") => (
    <label className="block">
      <span className="lbl">{l}</span>
      <input
        className="inp"
        type={type}
        value={f[k] ?? ""}
        onChange={(e) => setF({ ...f, [k]: e.target.value })}
        data-testid={`item-f-${k}`}
      />
    </label>
  );
  const langs = (store.enabled_languages || []).filter((l) => l !== "en");
  return (
    <Modal
      open
      onClose={onClose}
      title={item.id ? "Edit item" : "New item"}
      wide
      testid="item-editor"
    >
      <form onSubmit={save} className="grid sm:grid-cols-2 gap-3">
        <div className="sm:col-span-2">
          <Gallery
            storeId={storeId}
            images={f.images}
            onChange={(images) => setF({ ...f, images })}
          />
        </div>
        {inp("name", "Name")}
        <label className="block">
          <span className="lbl">Catalog</span>
          <select
            className="inp"
            value={f.catalog_id || ""}
            onChange={(e) => setF({ ...f, catalog_id: e.target.value })}
            data-testid="item-f-catalog"
          >
            {catalogs.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="lbl">Category</span>
          <select
            className="inp"
            value={f.category_id || ""}
            onChange={(e) => setF({ ...f, category_id: e.target.value })}
            data-testid="item-f-category"
          >
            <option value="">—</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        {inp("short_description", "Short description")}
        <label className="block sm:col-span-2">
          <span className="lbl">Detailed description</span>
          <textarea
            className="inp min-h-[80px]"
            value={f.description || ""}
            onChange={(e) => setF({ ...f, description: e.target.value })}
            data-testid="item-f-description"
          />
        </label>
        {inp("price", "Price", "number")}
        {inp("discount_price", "Discounted price", "number")}
        <label className="block">
          <span className="lbl">Customer action</span>
          <select
            className="inp"
            value={f.service_kind || "menu"}
            onChange={(e) => setF({ ...f, service_kind: e.target.value })}
          >
            <option value="menu">Menu item · table order</option>
            <option value="room">Hotel room · booking request</option>
            <option value="display">Display only</option>
          </select>
          <p className="hint">
            Requires the matching module enabled by Super Admin. Room prices are
            per night.
          </p>
        </label>
        {f.service_kind === "room" &&
          inp("max_guests", "Maximum guests", "number")}
        {inp("variants", "Variants (name:price, …)")}
        {inp("sizes", "Sizes (comma separated)")}
        {inp("colors", "Colours")}
        {inp("allergens", "Allergens")}
        {inp("ingredients", "Ingredients")}
        {inp("duration", "Duration (services)")}
        {inp("tags", "Tags")}
        <div className="flex flex-wrap gap-4 items-center text-sm">
          {["available", "featured", "bestseller"].map((k) => (
            <label key={k} className="flex gap-1.5 items-center">
              <input
                type="checkbox"
                checked={!!f[k]}
                onChange={(e) => setF({ ...f, [k]: e.target.checked })}
                data-testid={`item-f-${k}`}
              />
              {k}
            </label>
          ))}
        </div>
        {langs.map((l) => (
          <div
            key={l}
            className="sm:col-span-2 grid sm:grid-cols-2 gap-2 p-3 bg-[#F8FAFF] rounded-[4px]"
          >
            <p className="sm:col-span-2 text-xs font-bold uppercase">
              {l} translation
            </p>
            {["name", "short_description", "description"].map((k) => (
              <input
                key={k}
                className="inp"
                placeholder={k}
                value={f.tr[l]?.[k] || ""}
                onChange={(e) =>
                  setF({
                    ...f,
                    tr: { ...f.tr, [l]: { ...f.tr[l], [k]: e.target.value } },
                  })
                }
                data-testid={`item-tr-${l}-${k}`}
              />
            ))}
          </div>
        ))}
        <button
          className="btn-primary sm:col-span-2"
          data-testid="item-save-btn"
        >
          Save item
        </button>
      </form>
    </Modal>
  );
}

export default function Catalogs({ storeId, store }) {
  const [edit, setEdit] = useState(null);
  const cats = useQuery({
    queryKey: ["catalogs", storeId],
    queryFn: () => get(`/stores/${storeId}/catalogs`),
  });
  const menu = useQuery({
    queryKey: ["menu-v3", storeId],
    queryFn: () => get(`/stores/${storeId}/menu`),
  });
  const [active, setActive] = useState(null);
  return (
    <Guard storeId={storeId} module="catalogs">
      {(p) => (
        <div className="space-y-6">
          <Crud
            title="Catalogs"
            testid="catalogs"
            qkey={["catalogs", storeId]}
            url={`/stores/${storeId}/catalogs`}
            canCreate={p.can("catalogs", "create")}
            canEdit={p.can("catalogs", "edit")}
            canDelete={p.can("catalogs", "delete")}
            fields={[
              { k: "name", l: "Name", req: true },
              {
                k: "type",
                l: "Type",
                type: "select",
                opts: TYPES,
                def: "menu",
              },
              { k: "description", l: "Description", type: "text" },
              { k: "active", l: "Published", type: "bool" },
            ]}
            toBody={(x) => ({
              name: x.name,
              type: x.type,
              description: x.description || "",
              translations: x.translations || {},
              active: !!x.active,
              sort: x.sort || 0,
            })}
            columns={[
              { k: "name", l: "Name" },
              { k: "type", l: "Type" },
              { k: "items", l: "Items" },
              {
                k: "active",
                l: "Status",
                r: (r) => (r.active ? "Published" : "Hidden"),
              },
              {
                k: "link",
                l: "Link",
                r: (r) => (
                  <a
                    className="text-[#2563EB] underline text-xs"
                    href={`/s/${store.slug}/catalog/${r.id}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open
                  </a>
                ),
              },
            ]}
          />
          <div className="space-y-3">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base font-bold flex-1 flex items-center gap-2">
                <Images size={18} /> Items & galleries
              </h2>
              <SearchableSelect
                className="inp h-9 w-auto"
                value={active || ""}
                onChange={(e) => setActive(e.target.value || null)}
                data-testid="items-catalog-filter"
              >
                <option value="">All catalogs</option>
                {(cats.data || []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </SearchableSelect>
              <button
                className="btn-primary"
                disabled={!p.can("menu", "create") || !cats.data?.length}
                onClick={() =>
                  setEdit({
                    catalog_id: active || cats.data?.[0]?.id,
                    available: true,
                    active: true,
                  })
                }
                data-testid="item-add-btn"
              >
                Add item
              </button>
            </div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {(menu.data?.items || [])
                .filter((i) => !active || i.catalog_id === active)
                .map((i) => (
                  <button
                    key={i.id}
                    onClick={() => p.can("menu", "edit") && setEdit(i)}
                    className="card p-3 flex gap-3 text-left"
                    data-testid={`v3-item-${i.id}`}
                  >
                    <img
                      src={i.images?.[0]?.url || i.image_url}
                      alt=""
                      className="h-16 w-16 rounded-[4px] object-cover bg-[#EEF2F8]"
                    />
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold truncate">
                        {i.name}
                      </span>
                      <span className="block text-xs text-[#64748B]">
                        {(i.images?.length || (i.image_url ? 1 : 0)) === 1
                          ? "1 image"
                          : `${i.images?.length || (i.image_url ? 1 : 0)} images`}{" "}
                        · {i.featured ? "Featured · " : ""}
                        {i.available ? "Available" : "Unavailable"}
                      </span>
                    </span>
                  </button>
                ))}
            </div>
          </div>
          {edit && (
            <ItemEditor
              storeId={storeId}
              store={store}
              item={edit}
              catalogs={cats.data || []}
              categories={menu.data?.categories || []}
              onClose={() => setEdit(null)}
            />
          )}
        </div>
      )}
    </Guard>
  );
}
