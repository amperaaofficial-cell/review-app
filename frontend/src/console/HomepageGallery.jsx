import { ArrowUp, ArrowDown, Plus, Trash2 } from "lucide-react";
import { MediaInput } from "@/console/MediaInput";

export default function HomepageGallery({ storeId, photos, onChange, disabled, onBusyChange }) {
  const move = (index, direction) => {
    if (disabled) return;
    const next = [...photos];
    [next[index], next[index + direction]] = [next[index + direction], next[index]];
    onChange(next);
  };
  return (
    <div className="space-y-4" data-testid="homepage-gallery-editor">
      <p className="text-xs text-[#64748B]">
        These photos appear in the photo strip on your homepage, separate from catalog items and the cover image.
        Upload a photo or paste its image URL. Use Save changes to publish. Up to 20 photos.
      </p>
      {!photos.length && <p className="text-sm text-[#64748B]">No homepage gallery photos yet.</p>}
      <div className="grid sm:grid-cols-2 gap-4">
        {photos.map((photo, index) => (
          <div key={index} className="rounded-[4px] border border-[#DFE7F2] p-3 space-y-3" data-testid={`homepage-gallery-row-${index}`}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold">Photo {index + 1}</span>
              <div className="flex gap-1">
                <button type="button" className="btn-icon" disabled={disabled || index === 0} onClick={() => move(index, -1)} aria-label={`Move photo ${index + 1} up`} data-testid={`gallery-up-${index}`}><ArrowUp size={16} /></button>
                <button type="button" className="btn-icon" disabled={disabled || index === photos.length - 1} onClick={() => move(index, 1)} aria-label={`Move photo ${index + 1} down`} data-testid={`gallery-down-${index}`}><ArrowDown size={16} /></button>
                <button type="button" className="btn-icon" disabled={disabled} onClick={() => onChange(photos.filter((_, i) => i !== index))} aria-label={`Remove photo ${index + 1}`} data-testid={`gallery-remove-${index}`}><Trash2 size={16} /></button>
              </div>
            </div>
            {photo && <img src={photo} alt={`Homepage photo ${index + 1}`} className="h-36 w-full rounded-[4px] object-contain bg-[#F1F5F9]" />}
            <MediaInput storeId={storeId} kind="gallery" value={photo} disabled={disabled}
              onChange={(url) => onChange(photos.map((value, i) => i === index ? url || "" : value))}
              onBusyChange={onBusyChange} testid={`homepage-gallery-photo-${index}`} />
          </div>
        ))}
      </div>
      <button type="button" className="btn-outline btn-sm" disabled={disabled || photos.length >= 20}
        onClick={() => onChange([...photos, ""])} data-testid="homepage-gallery-add"><Plus size={16} /> Add photo</button>
      <p className="hint">Photos appear in this order. Empty photo rows are skipped when saving. Remove all photos to hide the photo strip.</p>
    </div>
  );
}
