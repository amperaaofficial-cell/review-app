import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { QrCode } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { get } from "@/lib/api";
import { copyText } from "@/lib/clipboard";
import googlePayLogo from "@/assets/upi/google-pay.png";
import phonePeLogo from "@/assets/upi/phonepe.svg";
import paytmLogo from "@/assets/upi/paytm.svg";

const UPI_APPS = [
  ["Google Pay", googlePayLogo, "com.google.android.apps.nbu.paisa.user", "gpay://upi/pay"],
  ["PhonePe", phonePeLogo, "com.phonepe.app", "phonepe://pay"],
  ["Paytm", paytmLogo, "net.one97.paytm", "paytmmp://upi/pay"],
];

function UpiOptions({ upiId, payeeName, preview }) {
  const [copyStatus, setCopyStatus] = useState("");
  const android = /Android/i.test(navigator.userAgent);
  const ios = /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const query = new URLSearchParams({ pa: upiId, pn: payeeName, cu: "INR" }).toString().replace(/\+/g, "%20");

  return (
    <div className="space-y-3">
      {!preview && (android || ios) && (
        <div className="grid grid-cols-3 gap-2" role="group" aria-label="UPI apps">
          {UPI_APPS.map(([name, logo, packageId, iosUrl]) => {
            const url = android ? `intent://pay?${query}#Intent;scheme=upi;package=${packageId};end` : `${iosUrl}?${query}`;
            return (
              <a key={name} className="btn-outline flex h-14 items-center justify-center rounded-xl px-2" href={url}>
                <img src={logo} alt={name} className="h-6 w-full max-w-[82px] object-contain" />
              </a>
            );
          })}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-white px-3 py-2 text-sm">
        <span className="grow break-all"><span className="font-semibold">UPI ID</span> {upiId}</span>
        {!preview && <button type="button" className="btn-outline shrink-0" onClick={async () => {
          setCopyStatus(await copyText(upiId) ? "UPI ID copied." : "Select the UPI ID to copy it.");
        }}>Copy UPI ID</button>}
        {copyStatus && <p className="w-full text-xs" role="status">{copyStatus}</p>}
      </div>
    </div>
  );
}

export default function PaymentButton({ store, preview }) {
  const [open, setOpen] = useState(false);
  const [failedUrl, setFailedUrl] = useState(null);
  const payment = useQuery({
    queryKey: ["store-payment-qr", store.slug],
    queryFn: ({ signal }) => get(`/public/stores/${store.slug}/payment-qr`, undefined, signal),
    enabled: open && !preview,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  const url = preview ? store.payment_qr_url : payment.data?.url;
  const upiId = preview ? store.payment_upi_id : payment.data?.upi_id;
  const payeeName = preview ? store.name : payment.data?.payee_name;
  const onOpenChange = (nextOpen) => {
    if (nextOpen) setFailedUrl(null);
    setOpen(nextOpen);
  };

  return (
    <div className="px-4">
      <Dialog onOpenChange={onOpenChange}>
        <DialogTrigger asChild>
          <button type="button" className="btn w-full rounded-[16px] bg-[var(--brand)] py-3 text-white"
            data-testid="store-payment-button">
            <QrCode aria-hidden="true" /> Payment
          </button>
        </DialogTrigger>
        <DialogContent className="w-[calc(100%-2rem)] max-w-sm max-h-[90vh] overflow-y-auto rounded-2xl">
          <DialogHeader>
            <DialogTitle>Pay {payeeName || store.name}</DialogTitle>
            <DialogDescription>Check the recipient and amount in your payment app before paying.</DialogDescription>
          </DialogHeader>
          {!preview && payment.isFetching ? (
            <p role="status" className="text-sm">Loading payment options…</p>
          ) : !payment.isError && (url || upiId) ? (
            <>
              {upiId && <UpiOptions upiId={upiId} payeeName={payeeName || store.name} preview={preview} />}
              {url && (url !== failedUrl ? (
                <div className="space-y-2 text-center">
                  <p className="text-sm font-semibold">Scan to pay</p>
                  <img src={url} alt={`Payment QR code for ${store.name}`}
                    referrerPolicy="no-referrer" onError={() => setFailedUrl(url)}
                    className="mx-auto max-h-[55vh] w-full max-w-[280px] object-contain bg-white" />
                </div>
              ) : <p role="status" className="text-sm">The payment QR is currently unavailable.</p>)}
            </>
          ) : (
            <p role="status" className="text-sm">Payment options are currently unavailable.</p>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
