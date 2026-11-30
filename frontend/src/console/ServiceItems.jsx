import { useState } from "react";
import { ImageOff } from "lucide-react";

function ItemImage({ item }) {
  const [failed, setFailed] = useState(false);
  return item.image_url && !failed
    ? <img src={item.image_url} alt={item.name} onError={() => setFailed(true)} className="h-12 w-12 shrink-0 rounded-lg border border-slate-200 object-cover" loading="lazy" />
    : <span className="grid h-12 w-12 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-400" aria-label="No item image"><ImageOff size={18} /></span>;
}

export default function ServiceItems({ items = [], room = false }) {
  return <div className="space-y-2 min-w-0">{items.map((item, index) => <div key={`${item.item_id || index}:${item.image_url || ""}:${item.variant || ""}`} className="flex items-center gap-3 min-w-0">
    <ItemImage item={item} /><span className="text-sm break-words">{!room && `${item.quantity || 1} × `}{item.name}{item.variant ? ` (${item.variant})` : ""}</span>
  </div>)}</div>;
}
