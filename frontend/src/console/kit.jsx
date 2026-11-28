import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { useQuery } from "@tanstack/react-query";
import { Inbox, Lock, ChevronLeft, ChevronRight } from "lucide-react";
import { get } from "@/lib/api";

export const useStore = (storeId) =>
  useQuery({
    queryKey: ["store", storeId],
    queryFn: () => get(`/stores/${storeId}`),
    enabled: !!storeId,
  });

export function PageHeader({ title, desc, actions }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 mb-6 fade-up">
      <div className="min-w-0">
        <h1
          className="text-2xl sm:text-[28px] font-extrabold tracking-tight text-[#0F172A]"
          data-testid="page-title"
        >
          {title}
        </h1>
        {desc && <p className="text-sm text-[#64748B] mt-1">{desc}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Stat({ label, value, icon: Icon, testid, sub }) {
  return (
    <div className="card p-4 sm:p-5" data-testid={testid}>
      <div className="flex items-center justify-between">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
          {label}
        </p>
        {Icon && (
          <span className="h-8 w-8 grid place-items-center rounded-[4px] bg-[#EFF6FF] text-[#2563EB]">
            <Icon size={16} />
          </span>
        )}
      </div>
      <p className="text-2xl font-extrabold text-[#0F172A] mt-2 tabular-nums">
        {value ?? "—"}
      </p>
      {sub && <p className="text-xs text-[#64748B] mt-0.5">{sub}</p>}
    </div>
  );
}

const TONES = {
  active: "bg-[#ECFDF5] text-[#047857]",
  approved: "bg-[#ECFDF5] text-[#047857]",
  available: "bg-[#ECFDF5] text-[#047857]",
  suspended: "bg-[#FEF2F2] text-[#B91C1C]",
  rejected: "bg-[#FEF2F2] text-[#B91C1C]",
  error: "bg-[#FEF2F2] text-[#B91C1C]",
  expired: "bg-[#FEF2F2] text-[#B91C1C]",
  pending: "bg-[#FFFBEB] text-[#B45309]",
  pending_dns: "bg-[#FFFBEB] text-[#B45309]",
  ssl_pending: "bg-[#FFFBEB] text-[#B45309]",
  cooldown: "bg-[#FFFBEB] text-[#B45309]",
  reward_ready: "bg-[#EFF6FF] text-[#1D4ED8]",
  on: "bg-[#EFF6FF] text-[#1D4ED8]",
  off: "bg-[#F1F5F9] text-[#64748B]",
};
export const Badge = ({ s, children, testid }) => (
  <span
    className={`badge ${TONES[s] || "bg-[#F1F5F9] text-[#475569]"}`}
    data-testid={testid}
  >
    {children || String(s).replace(/_/g, " ")}
  </span>
);

export function Empty({
  title = "Nothing here yet",
  desc,
  icon: Icon = Inbox,
  testid = "empty-state",
}) {
  return (
    <div className="py-12 px-4 text-center" data-testid={testid}>
      <Icon className="mx-auto text-[#94A3B8]" size={28} />
      <p className="mt-3 text-sm font-semibold text-[#0F172A]">{title}</p>
      {desc && (
        <p className="text-xs text-[#64748B] mt-1 max-w-sm mx-auto">{desc}</p>
      )}
    </div>
  );
}

export const Loading = ({ rows = 4 }) => (
  <div className="space-y-2" data-testid="loading">
    {Array.from({ length: rows }).map((_, i) => (
      <div key={i} className="skel h-10" />
    ))}
  </div>
);

export function FeatureOff({ feature }) {
  return (
    <div className="card">
      <Empty
        icon={Lock}
        testid="feature-disabled"
        title="This module is not enabled"
        desc={`The '${feature}' feature is turned off for this store by Super Admin.`}
      />
    </div>
  );
}

export function Pager({ page, total, size, setPage }) {
  const pages = Math.max(1, Math.ceil((total || 0) / size));
  return (
    <div
      className="flex items-center justify-between px-4 py-3 text-xs text-[#64748B]"
      data-testid="pager"
    >
      <span>{total || 0} total</span>
      <div className="flex items-center gap-1">
        <button
          className="btn-icon"
          disabled={page <= 1}
          onClick={() => setPage(page - 1)}
          aria-label="Previous page"
          data-testid="pager-prev"
        >
          <ChevronLeft />
        </button>
        <span className="px-2">
          {page} / {pages}
        </span>
        <button
          className="btn-icon"
          disabled={page >= pages}
          onClick={() => setPage(page + 1)}
          aria-label="Next page"
          data-testid="pager-next"
        >
          <ChevronRight />
        </button>
      </div>
    </div>
  );
}

export function Field({ label, hint, children, className = "" }) {
  return (
    <div className={className}>
      {label && <label className="lbl">{label}</label>}
      {children}
      {hint && <p className="hint">{hint}</p>}
    </div>
  );
}

export function Toggle({ checked, onChange, label, desc, testid, disabled }) {
  return (
    <label
      className={`flex items-start justify-between gap-3 py-2.5 ${disabled ? "opacity-60" : "cursor-pointer"}`}
    >
      <span className="min-w-0">
        <span className="block text-sm font-medium text-[#0F172A]">
          {label}
        </span>
        {desc && <span className="block text-xs text-[#64748B]">{desc}</span>}
      </span>
      <Switch
        checked={!!checked}
        onCheckedChange={onChange}
        disabled={disabled}
        data-testid={testid}
      />
    </label>
  );
}

export function Modal({
  open,
  onClose,
  title,
  desc,
  children,
  wide,
  testid,
  className = "",
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className={`rounded-[4px] sm:rounded-[4px] max-h-[90vh] overflow-y-auto ${wide ? "max-w-3xl" : "max-w-lg"} ${className}`}
        data-testid={testid}
      >
        <DialogHeader>
          <DialogTitle className="text-lg font-bold">{title}</DialogTitle>
          {desc && <DialogDescription>{desc}</DialogDescription>}
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

export const TableWrap = ({ children }) => (
  <div className="card overflow-hidden">
    <div className="overflow-x-auto">{children}</div>
  </div>
);
