import { usePagedTableQuery } from "@/console/TablePagination";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Link,
  NavLink,
  Routes,
  Route,
  useParams,
  Navigate,
} from "react-router-dom";
import {
  Plus,
  ExternalLink,
  Search,
  KeyRound,
  Trash2,
  Store as StoreIcon,
} from "lucide-react";
import { toast } from "sonner";
import { api, get, errMsg, fmtDate } from "@/lib/api";
import {
  PageHeader,
  Loading,
  Badge,
  Empty,
  Pager,
  Field,
  TableWrap,
  useStore,
} from "@/console/kit";
import StoreEditor from "@/console/StoreEditor";
import { StoreAnalytics } from "@/console/Analytics";
import MenuManager from "@/console/MenuManager";
import QrCodes from "@/console/QrCodes";
import StampsManager from "@/console/StampsManager";
import StoreReviews from "@/console/StoreReviews";

export function ReviewRemaining({ store }) {
  const total = Number(store.review_total);
  const available = Number(store.review_available);
  if (!Number.isFinite(total) || !Number.isFinite(available))
    return <span className="text-xs text-[#64748B]">Unavailable</span>;
  const value =
    total > 0 ? Math.max(0, Math.min(100, (available / total) * 100)) : 0;
  const percentage = Number(value.toFixed(1));
  const color = value > 50 ? "#059669" : value > 20 ? "#CA8A04" : "#DC2626";
  return (
    <Link
      to={`/super/review-analytics/stores/${store.id}`}
      className="inline-flex items-center gap-2 min-w-[160px]"
      aria-label={`${store.name}: ${percentage}% reviews remaining, ${available} of ${total} available`}
    >
      <span className="relative shrink-0 h-11 w-11">
        <svg
          viewBox="0 0 44 44"
          className="h-11 w-11 -rotate-90"
          aria-hidden="true"
        >
          <circle
            cx="22"
            cy="22"
            r="18"
            fill="none"
            stroke="#E2E8F0"
            strokeWidth="4"
          />
          <circle
            cx="22"
            cy="22"
            r="18"
            fill="none"
            stroke={color}
            strokeWidth="4"
            pathLength="100"
            strokeDasharray={`${value} 100`}
            strokeLinecap={value > 0 ? "round" : "butt"}
          />
        </svg>
        <span
          className="absolute inset-0 grid place-items-center text-[10px] font-bold tabular-nums"
          style={{ color }}
        >
          {percentage}%
        </span>
      </span>
      <span>
        <span className="block text-xs font-semibold" style={{ color }}>
          {percentage}% remaining
        </span>
        <span className="block text-[11px] text-[#64748B]">
          {total
            ? `${available.toLocaleString("en-IN")} of ${total.toLocaleString("en-IN")} available`
            : "No eligible reviews"}
        </span>
      </span>
    </Link>
  );
}

export function StoresList() {
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("active");
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const [lowReviewsFirst, setLowReviewsFirst] = useState(false);
  const sort = lowReviewsFirst ? "reviews_remaining" : "newest";
  const r = useQuery({
    queryKey: ["stores", q, status, page, size, sort],
    queryFn: () => get("/super/stores", { q, status, page, size, sort }),
    refetchInterval: 30000,
    refetchOnMount: "always",
  });
  const toggle = async (s) => {
    try {
      await api.patch(`/stores/${s.id}`, {
        status: s.status === "active" ? "suspended" : "active",
      });
      toast.success(
        s.status === "active" ? "Store suspended" : "Store activated",
      );
      qc.invalidateQueries({ queryKey: ["stores"] });
    } catch (e) {
      toast.error(errMsg(e));
    }
  };
  return (
    <div>
      <PageHeader
        title={status === "suspended" ? "Suspended stores" : "Stores"}
        desc={
          lowReviewsFirst
            ? "Lowest remaining percentage first, then fewest available reviews. Empty stores appear first."
            : status === "suspended" ? "Suspended stores on the platform." : "Active stores on the platform."
        }
        actions={
          <>
            <button
              type="button"
              className="btn-outline"
              aria-pressed={status === "suspended"}
              data-testid="stores-status-view-toggle"
              onClick={() => {
                setStatus((value) => value === "active" ? "suspended" : "active");
                setPage(1);
              }}
            >
              {status === "suspended" ? "Active stores" : "Suspended stores"}
            </button>
            <Link
              to="/super/stores/new"
              className="btn-primary"
              data-testid="super-store-create-btn"
            >
              <Plus /> New store
            </Link>
          </>
        }
      />
      <div className="card p-3 mb-4 flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search
            size={15}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-[#94A3B8]"
          />
          <input
            className="inp pl-9"
            placeholder="Search name, slug or store code"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
            data-testid="stores-search"
          />
        </div>
        <button
          type="button"
          aria-pressed={lowReviewsFirst}
          className={lowReviewsFirst ? "btn-primary" : "btn-outline"}
          onClick={() => {
            setLowReviewsFirst((value) => !value);
            setPage(1);
          }}
        >
          Low reviews first
        </button>
      </div>
      <p className="text-xs text-[#64748B] mb-3">
        Reviews remaining = currently available / eligible active reviews.{" "}
        <span className="text-[#059669]">Green: above 50%</span> ·{" "}
        <span className="text-[#CA8A04]">Yellow: above 20% to 50%</span> ·{" "}
        <span className="text-[#DC2626]">Red: 20% or less</span>.
      </p>
      {r.isError && (
        <p role="alert" className="card p-4 mb-3 text-sm text-red-700">
          {errMsg(r.error)}{" "}
          <button className="underline" onClick={() => r.refetch()}>
            Retry
          </button>
        </p>
      )}
      <TableWrap>
        {r.isLoading ? (
          <div className="p-4">
            <Loading />
          </div>
        ) : !r.data?.items.length ? (
          <Empty title="No stores" icon={StoreIcon} />
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th>Store</th>
                <th>Store code</th>
                <th>Industry</th>
                <th>Status</th>
                <th>Expiry</th>
                <th>Reviews remaining</th>
                <th className="text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {r.data.items.map((s) => (
                <tr key={s.id} data-testid={`store-row-${s.slug}`}>
                  <td>
                    <Link
                      to={`/super/stores/${s.id}`}
                      className="flex items-center gap-3 min-w-[180px]"
                      data-testid={`store-link-${s.slug}`}
                    >
                      {s.logo_url ? (
                        <img
                          src={s.logo_url}
                          alt=""
                          className="h-9 w-9 rounded-[4px] object-cover"
                          loading="lazy"
                        />
                      ) : (
                        <span
                          className="h-9 w-9 rounded-[4px] grid place-items-center text-white font-bold"
                          style={{ background: s.primary_color }}
                        >
                          {s.name[0]}
                        </span>
                      )}
                      <span>
                        <span className="block font-semibold hover:text-[#2563EB]">
                          {s.name}
                        </span>
                        <span className="text-xs text-[#64748B]">
                          /s/{s.slug}
                        </span>
                      </span>
                    </Link>
                  </td>
                  <td className="font-semibold tabular-nums" data-testid={`store-code-${s.slug}`}>{s.store_code ?? "\u2014"}</td>
                  <td className="capitalize text-sm">
                    {s.industry?.replace(/-/g, " ")}
                  </td>
                  <td>
                    <Badge s={s.status} />
                  </td>
                  <td className="text-xs whitespace-nowrap">
                    {fmtDate(s.expiry_date)}
                  </td>
                  <td>
                    <ReviewRemaining store={s} />
                  </td>
                  <td className="text-right whitespace-nowrap">
                    <a
                      href={`/s/${s.slug}`}
                      target="_blank"
                      rel="noreferrer"
                      className="btn-icon"
                      aria-label="Open public page"
                    >
                      <ExternalLink />
                    </a>
                    <button
                      className="btn-outline btn-sm"
                      onClick={() => toggle(s)}
                      data-testid={`store-toggle-status-${s.slug}`}
                    >
                      {s.status === "active" ? "Suspend" : "Activate"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <Pager page={page} total={r.data?.total} size={size} setSize={setSize} setPage={setPage} />
      </TableWrap>
    </div>
  );
}

function Owners({ store }) {
  const qc = useQueryClient();
  const owners = usePagedTableQuery({ queryKey: ["store-owners", store.id], url: `/super/stores/${store.id}/owners` });
  const [f, setF] = useState({ email: "", name: "", password: "" });
  const run = async (fn, msg) => {
    try {
      await fn();
      toast.success(msg);
      setF({ email: "", name: "", password: "" });
      qc.invalidateQueries({ queryKey: ["store", store.id] });
      qc.invalidateQueries({ queryKey: ["store-owners", store.id] });
    } catch (e) {
      toast.error(errMsg(e));
    }
  };
  return (
    <div className="grid lg:grid-cols-2 gap-4">
      <TableWrap pagination={owners.paging}>
        <div className="px-4 py-3 border-b border-[#DFE7F2] text-sm font-bold">
          Store admins
        </div>
        {!owners.data?.length ? (
          <Empty title="No owner assigned" />
        ) : (
          <table className="tbl">
            <tbody>
              {owners.data.map((o) => (
                <tr key={o.id} data-testid={`owner-row-${o.email}`}>
                  <td>
                    <p className="font-semibold">{o.name}</p>
                    <p className="text-xs text-[#64748B]">{o.email}</p>
                  </td>
                  <td className="text-xs text-[#64748B]">
                    Last login {fmtDate(o.last_login_at)}
                  </td>
                  <td className="text-right whitespace-nowrap">
                    <button
                      className="btn-outline btn-sm"
                      onClick={() =>
                        setF({ email: o.email, name: o.name, password: "" })
                      }
                      data-testid={`owner-reset-${o.email}`}
                    >
                      <KeyRound /> Reset
                    </button>
                    <button
                      className="btn-icon"
                      onClick={() =>
                        window.confirm("Remove this owner's access?") &&
                        run(
                          () =>
                            api.delete(
                              `/super/stores/${store.id}/owners/${o.id}`,
                            ),
                          "Access removed",
                        )
                      }
                      aria-label="Remove"
                      data-testid={`owner-remove-${o.email}`}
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
      <form
        className="card p-5 space-y-4"
        data-testid="owner-form"
        onSubmit={(e) => {
          e.preventDefault();
          run(
            () =>
              api.post(`/super/stores/${store.id}/owner`, {
                ...f,
                password: f.password || undefined,
              }),
            "Owner saved",
          );
        }}
      >
        <p className="text-sm font-bold">Create owner or reset password</p>
        <p className="text-xs text-[#64748B]">
          Passwords are never displayed. Resetting signs the owner out of all
          sessions.
        </p>
        <Field label="Email">
          <input
            type="email"
            required
            className="inp"
            value={f.email}
            onChange={(e) => setF({ ...f, email: e.target.value })}
            data-testid="owner-form-email"
          />
        </Field>
        <Field label="Name">
          <input
            className="inp"
            value={f.name}
            onChange={(e) => setF({ ...f, name: e.target.value })}
            data-testid="owner-form-name"
          />
        </Field>
        <Field
          label="New password"
          hint="Required for new accounts; min 8 characters"
        >
          <input
            type="password"
            minLength={8}
            className="inp"
            value={f.password}
            onChange={(e) => setF({ ...f, password: e.target.value })}
            data-testid="owner-form-password"
          />
        </Field>
        <button className="btn-primary" data-testid="owner-form-submit">
          Save owner
        </button>
      </form>
    </div>
  );
}

const TABS = [
  ["", "Configure"],
  ["analytics", "Analytics"],
  ["menu", "Catalog"],
  ["qr", "QR codes"],
  ["stamps", "Stamps"],
  ["reviews", "Reviews"],
  ["owners", "Owners"],
];

export function StoreDetail() {
  const { id } = useParams();
  const q = useStore(id);
  const s = q.data;
  if (q.isError) return <Empty title="Store not found" />;
  if (!s) return <Loading rows={8} />;
  return (
    <div>
      <PageHeader
        title={s.name}
        desc={`/s/${s.slug} · ${s.industry}`}
        actions={<Badge s={s.status} />}
      />
      <div
        className="flex gap-1 overflow-x-auto no-scrollbar border-b border-[#DFE7F2] mb-5"
        data-testid="store-detail-tabs"
      >
        {TABS.map(([k, l]) => (
          <NavLink
            key={k}
            to={`/super/stores/${id}${k ? `/${k}` : ""}`}
            end
            data-testid={`store-tab-${k || "configure"}`}
            className={({ isActive }) =>
              `px-3 h-10 flex items-center text-sm font-semibold border-b-2 -mb-px whitespace-nowrap ${isActive ? "border-[#2563EB] text-[#1D4ED8]" : "border-transparent text-[#64748B] hover:text-[#0F172A]"}`
            }
          >
            {l}
          </NavLink>
        ))}
      </div>
      <Routes>
        <Route index element={<StoreEditor storeId={id} mode="super" />} />
        <Route
          path="analytics"
          element={<StoreAnalytics storeId={id} store={s} isSuper />}
        />
        <Route path="menu" element={<MenuManager storeId={id} store={s} />} />
        <Route path="qr" element={<QrCodes store={s} isSuper />} />
        <Route
          path="stamps"
          element={<StampsManager storeId={id} store={s} />}
        />
        <Route path="reviews" element={<StoreReviews storeId={id} />} />
        <Route path="owners" element={<Owners store={s} />} />
        <Route
          path="*"
          element={<Navigate to={`/super/stores/${id}`} replace />}
        />
      </Routes>
    </div>
  );
}

export function NewStore() {
  return (
    <div>
      <PageHeader
        title="New store"
        desc="Configure on the left — the preview on the right updates as you type."
      />
      <StoreEditor mode="super" />
    </div>
  );
}
