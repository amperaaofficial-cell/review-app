import { escapeHtml, safePrintColor } from "@/lib/html";
import OrderingControls from "@/console/OrderingControls";
import { useRef, useState } from "react";
import { QRCodeCanvas, QRCodeSVG } from "qrcode.react";
import { Download, Printer, QrCode } from "lucide-react";
import { toast } from "sonner";
import { PUBLIC_ORIGIN } from "@/lib/api";
import { FeatureOff, Toggle } from "@/console/kit";
import { DynamicQr } from "@/console/v3/Setup";

function save(href, name) {
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  a.click();
}

function QrCard({ title, desc, url, store, kind, canExport }) {
  const canvasRef = useRef();
  const svgRef = useRef();
  const logoUrl = store.slug === "amperaa" ? `${PUBLIC_ORIGIN}/images/amperaa-qr-logo.jpeg` : store.logo_url;
  const [logo, setLogo] = useState(!!logoUrl);
  const img =
    logo && logoUrl
      ? {
          src: logoUrl,
          height: 44,
          width: 44,
          excavate: true,
          crossOrigin: "anonymous",
        }
      : undefined;
  const imgBig = img ? { ...img, height: Math.round(img.height * 1024 / 200), width: Math.round(img.width * 1024 / 200) } : undefined;
  const png = () => {
    try {
      save(
        canvasRef.current.toDataURL("image/png"),
        `${store.slug}-${kind}-qr.png`,
      );
    } catch {
      toast.error(
        "The logo host blocks PNG export. Turn off the logo or use SVG.",
      );
    }
  };
  const svg = () => {
    const s = new XMLSerializer().serializeToString(svgRef.current);
    save(
      URL.createObjectURL(new Blob([s], { type: "image/svg+xml" })),
      `${store.slug}-${kind}-qr.svg`,
    );
  };
  const print = () => {
    const w = window.open("", "_blank", "width=600,height=800");
    if (!w) return toast.error("Allow pop-ups to print");
    const s = new XMLSerializer().serializeToString(svgRef.current);
    w.document.write(
      `<html><head><title>${escapeHtml(store.name)} QR</title><style>body{font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:95vh;margin:0}.c{border:2px solid ${safePrintColor(store.primary_color)};border-radius:6px;padding:40px;text-align:center;width:360px}h1{font-size:24px;margin:0 0 6px}p{color:#475569;margin:0 0 24px}svg{width:280px;height:280px}small{display:block;margin-top:18px;color:#64748B}</style></head><body><div class="c"><h1>${escapeHtml(store.name)}</h1><p>${kind === "google" ? "Scan to review us on Google" : "Scan to share your experience"}</p>${s}<small>${escapeHtml(url.replace(/^https?:\/\//, ""))}</small></div><script>setTimeout(()=>{window.print()},300)</script></body></html>`,
    );
    w.document.close();
  };
  return (
    <div className="card p-5 flex flex-col" data-testid={`qr-card-${kind}`}>
      <div className="flex items-center gap-2">
        <QrCode size={16} className="text-[#2563EB]" />
        <p className="text-sm font-bold">{title}</p>
      </div>
      <p className="text-xs text-[#64748B] mt-1">{desc}</p>
      <div className="my-5 mx-auto p-4 bg-white border border-[#DFE7F2] rounded-[4px]">
        <QRCodeSVG
          ref={svgRef}
          value={url}
          size={200}
          level="H"
          marginSize={4}
          fgColor="#0F172A"
          imageSettings={img}
          data-testid={`qr-svg-${kind}`}
        />
        <QRCodeCanvas
          ref={canvasRef}
          value={url}
          size={1024}
          level="H"
          marginSize={4}
          fgColor="#0F172A"
          imageSettings={imgBig}
          style={{ display: "none" }}
        />
      </div>
      <p
        className="text-[11px] font-mono text-[#2563EB] bg-[#EFF6FF] px-2 py-1 rounded-[3px] break-all"
        data-testid={`qr-url-${kind}`}
      >
        {url}
      </p>
      {logoUrl && (
        <Toggle
          label="Include business logo"
          checked={logo}
          onChange={setLogo}
          testid={`qr-logo-toggle-${kind}`}
        />
      )}
      <div className="flex flex-wrap gap-2 mt-auto pt-3">
        <button
          className="btn-primary btn-sm"
          onClick={png}
          data-testid={`admin-qr-download-png-${kind}`}
          disabled={!canExport}
        >
          <Download /> PNG
        </button>
        <button
          className="btn-outline btn-sm"
          onClick={svg}
          data-testid={`admin-qr-download-svg-${kind}`}
          disabled={!canExport}
        >
          <Download /> SVG
        </button>
        <button
          className="btn-outline btn-sm"
          onClick={print}
          data-testid={`admin-qr-print-${kind}`}
          disabled={!canExport}
        >
          <Printer /> Print layout
        </button>
      </div>
    </div>
  );
}

export default function QrCodes({ store, isSuper, canExport = true }) {
  if (!store) return null;
  if (!store.features?.qr_codes && !isSuper)
    return <FeatureOff feature="qr_codes" />;
  const review = `${PUBLIC_ORIGIN}/s/${store.slug}/review?src=qr`;
  const google = `${PUBLIC_ORIGIN}/api/public/go/${store.slug}`;
  return (
    <div className="space-y-6">
      <div className="card p-4 text-sm space-y-1" data-testid="qr-permanence-note">
        <p className="font-bold">Permanent QR links</p>
        <p className="text-[#64748B]">QR codes do not expire automatically. Keep the code enabled and the business website available. Dynamic destinations can change without reprinting the code.</p>
        {["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname) && <p className="text-amber-800">These links use {PUBLIC_ORIGIN} and open only on this computer. For phone testing, open the console using this computer's LAN address. Generate printed customer QR codes from your production domain.</p>}
      </div>
      <div className="grid md:grid-cols-2 gap-4">
        <QrCard
          kind="review"
          canExport={canExport}
          title="Review tab QR"
          desc="Opens the review tab directly. Scans are tracked as QR visits."
          url={review}
          store={store}
        />
        {store.features?.reviews && store.google_review_url ? (
          <QrCard
            kind="google"
            canExport={canExport}
            title="Direct Google review QR"
            desc="Opens your official Google review form via a tracked redirect. Opens are not confirmed reviews."
            url={google}
            store={store}
          />
        ) : (
          <div
            className="card p-5 text-sm text-[#64748B]"
            data-testid="qr-google-missing"
          >
            Add an official Google review URL and enable Reviews to generate the
            direct review QR.
          </div>
        )}
      </div>
      {store.features?.menu_catalog && <OrderingControls storeId={store.id} />}
      {store.features?.ordering && (
        <div className="space-y-3">
          <h2 className="font-bold">Table QR codes</h2>
          <p className="text-sm text-[#64748B]">
            Add a code with type “table” for each table. Use its table number as
            the label (for example, Table 4) and leave the destination empty to
            open the menu. Download and place each QR at its matching table.
            Orders use that label automatically.
          </p>
          <DynamicQr storeId={store.id} defaultKind="table" />
        </div>
      )}
    </div>
  );
}
