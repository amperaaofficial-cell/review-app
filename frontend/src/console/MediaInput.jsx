import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Upload, ImageOff } from "lucide-react";
import axios from "axios";
import { toast } from "sonner";
import { api, get, errMsg } from "@/lib/api";

const TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif"];

function toWebp(img, max) {
  const scale = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * scale);
  c.height = Math.round(img.height * scale);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return new Promise((res) =>
    c.toBlob(
      (b) => res({ blob: b, w: c.width, h: c.height }),
      "image/webp",
      0.82,
    ),
  );
}

async function put(storeId, kind, variant, v) {
  const { data } = await api.post("/media/presign", {
    store_id: storeId,
    kind,
    content_type: "image/webp",
    size: v.blob.size,
    width: v.w,
    height: v.h,
    variant,
  });
  await axios.put(data.upload_url, v.blob, {
    headers: { "Content-Type": "image/webp" },
  });
  return data;
}

export function MediaInput({
  storeId,
  kind,
  value,
  onChange,
  disabled,
  onBusyChange,
  testid,
  placeholder = "https://…",
}) {
  const ref = useRef();
  const [busy, setBusy] = useState(false);
  const status = useQuery({
    queryKey: ["media-status"],
    queryFn: () => get("/media/status"),
    staleTime: 300_000,
  });
  const ready = status.data?.configured && storeId;
  const paymentQr = kind === "payment_qr";

  const onFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || disabled) return;
    if (!TYPES.includes(file.type))
      return toast.error("Use a JPEG, PNG, WebP or AVIF image");
    if (file.size > (paymentQr ? 4 : 10) * 1024 * 1024)
      return toast.error(paymentQr ? "Payment QR image must be 4 MB or smaller" : "Image must be under 10 MB before optimisation");
    setBusy(true);
    onBusyChange?.(true);
    try {
      if (paymentQr) {
        const form = new FormData();
        form.append("store_id", storeId);
        form.append("kind", kind);
        form.append("file", file);
        const { data } = await api.post("/media/upload", form);
        onChange(data.url);
        toast.success("Payment QR uploaded");
        return;
      }
      const img = await createImageBitmap(file);
      if (img.width < 32 || img.height < 32)
        throw new Error("Image is too small");
      const full = await toWebp(
        img,
        kind === "logo" || kind === "favicon" ? 512 : 1600,
      );
      const thumb = await toWebp(img, 400);
      const a = await put(storeId, kind, "full", full);
      const t = await put(storeId, kind, "thumb", thumb);
      await api.post("/media/confirm", {
        store_id: storeId,
        key: a.key,
        kind,
        width: full.w,
        height: full.h,
        thumb_key: t.key,
      });
      onChange(a.public_url);
      toast.success("Image uploaded");
    } catch (err) {
      toast.error(errMsg(err, "Upload failed"));
    } finally {
      setBusy(false);
      onBusyChange?.(false);
    }
  };

  return (
    <div>
      <div className="flex gap-2">
        {value ? (
          <img
            src={value}
            alt=""
            className="h-9 w-9 rounded-[4px] object-cover border border-[#DFE7F2] shrink-0"
          />
        ) : (
          <span className="h-9 w-9 grid place-items-center rounded-[4px] border border-dashed border-[#DFE7F2] text-[#94A3B8] shrink-0">
            <ImageOff size={14} />
          </span>
        )}
        {paymentQr ? (
          <span className="text-sm self-center">{value ? "QR image ready" : "No QR image"}</span>
        ) : (
          <input
            className="inp"
            value={value || ""}
            placeholder={placeholder}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value || null)}
            data-testid={testid}
          />
        )}
        <button
          type="button"
          className="btn-outline px-3"
          disabled={!ready || busy || disabled}
          onClick={() => ref.current.click()}
          data-testid={`${testid}-upload`}
          title={
            status.data?.configured
              ? storeId
                ? "Upload image"
                : "Save the store first"
              : "Storage not configured"
          }
        >
          <Upload />{" "}
          <span className="hidden sm:inline">
            {busy ? "Uploading…" : "Upload"}
          </span>
        </button>
        {paymentQr && value && (
          <button type="button" className="btn-outline px-3" disabled={busy || disabled}
            onClick={() => onChange(null)} data-testid={`${testid}-remove`}>
            Remove
          </button>
        )}
        <input
          ref={ref}
          type="file"
          accept={TYPES.join(",")}
          hidden
          onChange={onFile}
        />
      </div>
      {status.data && !status.data.configured && (
        <p className="hint">
          {paymentQr ? "Image storage is not configured." : "Image storage is not configured. Paste an image URL meanwhile."}
        </p>
      )}
      {status.data?.configured && !storeId && (
        <p className="hint">Save the store first to enable uploads.</p>
      )}
    </div>
  );
}
