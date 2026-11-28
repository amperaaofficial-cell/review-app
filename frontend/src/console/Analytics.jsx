import { useState, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  BarChart,
  Bar,
  Legend,
} from "recharts";
import { Eye, QrCode, Star, Copy, ExternalLink } from "lucide-react";
import { get, errMsg } from "@/lib/api";
import { Stat, Loading, FeatureOff } from "@/console/kit";

const SERIES = [
  { k: "page_view", n: "Page views", c: "#2563EB" },
  { k: "qr_visit", n: "QR visits", c: "#0EA5E9" },
  { k: "suggestion_copy", n: "Copies", c: "#F59E0B" },
  { k: "google_open", n: "Google link opens", c: "#10B981" },
];
const tip = {
  contentStyle: { borderRadius: 4, border: "1px solid #DFE7F2", fontSize: 12 },
};

export function useRange(scope) {
  const key = `amp_range_${scope}`;
  const [r, setR] = useState(
    () => JSON.parse(sessionStorage.getItem(key) || "null") || { days: 30 },
  );
  const set = (v) => {
    sessionStorage.setItem(key, JSON.stringify(v));
    setR(v);
  };
  const params = r.custom ? { start: r.start, end: r.end } : { days: r.days };
  return [r, set, params];
}

export function DateFilter({ value, onChange, bounds }) {
  const [s, setS] = useState(value.start || bounds?.start || "");
  const [e, setE] = useState(value.end || bounds?.end || "");
  const min = bounds?.min || undefined;
  const max = bounds?.max || undefined;
  useEffect(() => {
    if (value.custom || !bounds) return;
    setS(bounds.start);
    setE(bounds.end);
  }, [bounds, value.custom]);
  const bad = !s || !e || s > e || (min && s < min) || (max && e > max);
  return (
    <div
      className="flex flex-wrap items-center gap-2 justify-end"
      data-testid="date-filter"
    >
      <div className="inline-flex p-1 bg-white border border-[#DFE7F2] rounded-[4px]">
        {[7, 30, 90].map((d) => (
          <button
            key={d}
            onClick={() => onChange({ days: d })}
            data-testid={`days-${d}`}
            className={`h-7 px-3 text-xs font-semibold rounded-[3px] ${!value.custom && value.days === d ? "bg-[#2563EB] text-white" : "text-[#475569]"}`}
          >
            {d}d
          </button>
        ))}
        <button
          onClick={() =>
            onChange({
              ...value,
              custom: true,
              start: s || bounds?.start,
              end: e || bounds?.end,
            })
          }
          data-testid="days-custom"
          className={`h-7 px-3 text-xs font-semibold rounded-[3px] ${value.custom ? "bg-[#2563EB] text-white" : "text-[#475569]"}`}
        >
          Custom
        </button>
      </div>
      {value.custom && (
        <div className="flex items-center gap-1.5">
          <input
            type="date"
            className="inp h-8 w-[150px]"
            min={min}
            max={e || max}
            value={s}
            onChange={(x) => setS(x.target.value)}
            data-testid="date-start"
          />
          <span className="text-xs text-[#64748B]">to</span>
          <input
            type="date"
            className="inp h-8 w-[150px]"
            min={s || min}
            max={max}
            value={e}
            onChange={(x) => setE(x.target.value)}
            data-testid="date-end"
          />
          <button
            className="btn-primary btn-sm"
            disabled={bad}
            onClick={() => onChange({ custom: true, start: s, end: e })}
            data-testid="date-apply"
          >
            Apply
          </button>
        </div>
      )}
    </div>
  );
}

export function AnalyticsView({ data }) {
  const t = data.totals || {};
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 stagger">
        <Stat
          label="Page views"
          value={t.page_view || 0}
          icon={Eye}
          testid="stat-page-views"
        />
        <Stat
          label="QR visits"
          value={(t.qr_visit || 0) + (t.google_qr_scan || 0)}
          icon={QrCode}
          testid="stat-qr-visits"
        />
        <Stat
          label="Rating taps"
          value={t.rating_select || 0}
          icon={Star}
          testid="stat-ratings"
        />
        <Stat
          label="Suggestion copies"
          value={t.suggestion_copy || 0}
          icon={Copy}
          testid="stat-copies"
          sub={`${t.regenerate || 0} regenerations`}
        />
        <Stat
          label="Google link opens"
          value={(t.google_open || 0) + (t.own_review_open || 0)}
          icon={ExternalLink}
          testid="stat-google-opens"
          sub="Not confirmed Google reviews"
        />
      </div>
      <div className="grid lg:grid-cols-3 gap-4">
        <div className="card p-4 lg:col-span-2">
          <p className="text-sm font-bold mb-3">Engagement trend</p>
          <div className="h-64">
            <ResponsiveContainer>
              <AreaChart
                data={data.series}
                margin={{ left: -20, right: 8, top: 4 }}
              >
                <CartesianGrid stroke="#EEF2F8" vertical={false} />
                <XAxis
                  dataKey="date"
                  tick={{ fontSize: 11, fill: "#64748B" }}
                  tickLine={false}
                  axisLine={false}
                  minTickGap={24}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fontSize: 11, fill: "#64748B" }}
                  tickLine={false}
                  axisLine={false}
                />
                <Tooltip {...tip} />
                <Legend
                  iconType="circle"
                  iconSize={8}
                  wrapperStyle={{ fontSize: 12 }}
                />
                {SERIES.map((s) => (
                  <Area
                    key={s.k}
                    type="monotone"
                    dataKey={s.k}
                    name={s.n}
                    stroke={s.c}
                    fill={s.c}
                    fillOpacity={0.08}
                    strokeWidth={2}
                    animationDuration={500}
                  />
                ))}
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div className="card p-4">
          <p className="text-sm font-bold mb-3">Rating selections</p>
          <div className="h-64">
            <ResponsiveContainer>
              <BarChart
                data={data.ratings}
                margin={{ left: -20, right: 8, top: 4 }}
              >
                <CartesianGrid stroke="#EEF2F8" vertical={false} />
                <XAxis
                  dataKey="rating"
                  tick={{ fontSize: 11, fill: "#64748B" }}
                  tickLine={false}
                  axisLine={false}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fontSize: 11, fill: "#64748B" }}
                  tickLine={false}
                  axisLine={false}
                />
                <Tooltip {...tip} cursor={{ fill: "#F1F5FB" }} />
                <Bar
                  dataKey="n"
                  name="Selections"
                  fill="#2563EB"
                  radius={[3, 3, 0, 0]}
                  animationDuration={500}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </div>
  );
}

export function StoreAnalytics({ storeId, store, isSuper }) {
  const [range, setRange, params] = useRange(`store_${storeId}`);
  const q = useQuery({
    queryKey: ["analytics", storeId, params],
    queryFn: () => get(`/stores/${storeId}/analytics`, params),
    enabled: isSuper || !!store?.features?.analytics,
    retry: false,
  });
  if (!isSuper && store && !store.features?.analytics)
    return <FeatureOff feature="analytics" />;
  return (
    <div className="space-y-4">
      <DateFilter value={range} onChange={setRange} bounds={q.data?.range} />
      {q.data?.range && (
        <p
          className="text-xs text-[#64748B] text-right"
          data-testid="range-label"
        >
          Showing {q.data.range.start} → {q.data.range.end}
          {q.data.range.min ? ` · store active from ${q.data.range.min}` : ""}
        </p>
      )}
      {q.isError && (
        <div
          className="card p-3 text-sm text-[#B91C1C]"
          data-testid="range-error"
        >
          {errMsg(q.error)}
        </div>
      )}
      {q.isError ? (
        <button
          className="btn-outline btn-sm"
          onClick={() => setRange({ days: 30 })}
          data-testid="range-reset"
        >
          Reset to last 30 days
        </button>
      ) : q.isLoading || !q.data ? (
        <Loading rows={6} />
      ) : (
        <AnalyticsView data={q.data} />
      )}
    </div>
  );
}
