import SearchableSelect from "@/console/SearchableSelect";
import { useEffect, useMemo, useState, Fragment } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Tooltip,
  Legend,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  LineChart,
  Line,
} from "recharts";
import {
  ArrowLeft,
  RefreshCw,
  Store,
  MessageSquareQuote,
  CheckCircle2,
  Timer,
  Copy,
  Percent,
  Layers,
} from "lucide-react";
import { get, errMsg } from "@/lib/api";
import {
  PageHeader,
  Stat,
  TableWrap,
  Pager,
  Loading,
  Empty,
  Badge,
  Field,
} from "@/console/kit";

const BASE = "/super/review-analytics";
const LANGS = {
  en: "English",
  hi: "Hindi",
  gu: "Gujarati",
  unknown: "Unclassified",
};
const COLORS = {
  en: "#2563EB",
  hi: "#8B5CF6",
  gu: "#0D9488",
  unknown: "#64748B",
  available: "#10B981",
  cooldown: "#F59E0B",
};
const tip = {
  contentStyle: { borderRadius: 4, border: "1px solid #DFE7F2", fontSize: 12 },
};
const number = (value) => Number(value || 0).toLocaleString("en-IN");
const pct = (value) => `${Number(value || 0).toFixed(2)}%`;
const when = (value) =>
  value
    ? new Date(value).toLocaleString("en-IN", {
        timeZone: "Asia/Kolkata",
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "Unavailable";
const QUERY = {
  staleTime: 0,
  refetchOnMount: "always",
  refetchOnWindowFocus: true,
  refetchInterval: 30000,
};

function ErrorNotice({ query }) {
  return query.isError ? (
    <div role="alert" className="card p-4 text-sm text-red-700">
      {errMsg(query.error)}{" "}
      <button className="underline ml-2" onClick={() => query.refetch()}>
        Retry
      </button>
    </div>
  ) : null;
}

function ChartCard({ title, desc, children, empty = false }) {
  return (
    <section className="card p-4 min-w-0">
      <h2 className="font-bold text-sm">{title}</h2>
      {desc && <p className="text-xs text-[#64748B] mt-1">{desc}</p>}
      {empty ? (
        <Empty title="No data in this scope" />
      ) : (
        <div className="h-72 min-w-0 mt-3" role="img" aria-label={title}>
          {children}
        </div>
      )}
    </section>
  );
}

function Donut({ title, rows, desc }) {
  const data = rows.filter((row) => row.value > 0);
  return (
    <ChartCard title={title} desc={desc} empty={!data.length}>
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <PieChart>
          <Pie
            isAnimationActive={false}
            data={data}
            dataKey="value"
            nameKey="name"
            innerRadius="50%"
            outerRadius="76%"
            paddingAngle={2}
          >
            {data.map((row) => (
              <Cell key={row.name} fill={row.color} />
            ))}
          </Pie>
          <Tooltip {...tip} formatter={(value) => number(value)} />
          <Legend />
        </PieChart>
      </ResponsiveContainer>
    </ChartCard>
  );
}

function Bars({ title, rows, series, desc, percentage = false }) {
  return (
    <ChartCard
      title={title}
      desc={desc}
      empty={
        !rows.length || !rows.some((row) => series.some((s) => row[s.key] > 0))
      }
    >
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <BarChart
          data={rows}
          margin={{ top: 5, right: 6, left: 0, bottom: 12 }}
        >
          <CartesianGrid
            strokeDasharray="3 3"
            vertical={false}
            stroke="#E2E8F0"
          />
          <XAxis
            dataKey="name"
            fontSize={11}
            tickFormatter={(text) =>
              String(text).length > 16 ? `${String(text).slice(0, 14)}…` : text
            }
          />
          <YAxis fontSize={11} allowDecimals={percentage} />
          <Tooltip
            {...tip}
            formatter={(value) => (percentage ? pct(value) : number(value))}
          />
          <Legend />
          {series.map((s) => (
            <Bar
              isAnimationActive={false}
              key={s.key}
              dataKey={s.key}
              name={s.name}
              fill={s.color}
              radius={[3, 3, 0, 0]}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </ChartCard>
  );
}

function Activity({ query, detail }) {
  if (query.isLoading)
    return (
      <div className="card p-4">
        <Loading />
      </div>
    );
  if (!query.data) return <ErrorNotice query={query} />;
  const rows = query.data.items;
  const series = detail
    ? Object.keys(LANGS).map((key) => ({
        key,
        name: LANGS[key],
        color: COLORS[key],
      }))
    : [{ key: "total", name: "Successful copies", color: "#2563EB" }];
  return (
    <div className="space-y-2">
      <ErrorNotice query={query} />
      <ChartCard
        title={
          detail ? "Store review activity by language" : "Review usage trend"
        }
        desc={`${query.data.grain === "month" ? "Monthly" : "Daily"} successful copies · Asia/Kolkata`}
        empty={!rows.some((row) => row.total > 0)}
      >
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <LineChart
            data={rows}
            margin={{ left: 0, right: 12, top: 5, bottom: 12 }}
          >
            <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
            <XAxis dataKey="date" fontSize={11} minTickGap={28} />
            <YAxis allowDecimals={false} fontSize={11} />
            <Tooltip {...tip} />
            <Legend />
            {series.map((s) => (
              <Line
                isAnimationActive={false}
                key={s.key}
                type="monotone"
                dot={false}
                dataKey={s.key}
                name={s.name}
                stroke={s.color}
                strokeWidth={2}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </ChartCard>
    </div>
  );
}

function LanguageTable({ rows }) {
  return (
    <TableWrap>
      <table className="tbl">
        <thead>
          <tr>
            {[
              "Language",
              "Eligible templates",
              "Available",
              "In cooldown",
              "Unique used",
              "Total uses",
              "Usage",
              "Availability",
              "Cooldown",
            ].map((name) => (
              <th key={name}>{name}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows
            .filter(
              (row) =>
                row.language !== "unknown" ||
                row.total_uses ||
                row.total_templates,
            )
            .map((row) => (
              <tr
                key={row.language}
                data-testid={`analytics-language-${row.language}`}
              >
                <td className="font-semibold">{LANGS[row.language]}</td>
                {[
                  "total_templates",
                  "available",
                  "cooldown",
                  "unique_used",
                  "total_uses",
                ].map((key) => (
                  <td key={key}>{number(row[key])}</td>
                ))}
                {[
                  "usage_percentage",
                  "availability_percentage",
                  "cooldown_percentage",
                ].map((key) => (
                  <td key={key}>{pct(row[key])}</td>
                ))}
              </tr>
            ))}
        </tbody>
      </table>
    </TableWrap>
  );
}

function InventoryAndCharts({ data, trend, detail }) {
  const s = data.summary;
  const languages = data.languages.map((row) => ({
    ...row,
    name: LANGS[row.language],
  }));
  const known = languages.filter(
    (row) => row.language !== "unknown" || row.total_templates > 0,
  );
  const comparisons = data.comparisons.map((row) => ({
    ...row,
    ...Object.fromEntries(
      row.languages.map((lang) => [lang.language, lang.total_uses]),
    ),
  }));
  const languageSeries = Object.keys(LANGS)
    .filter(
      (key) => key !== "unknown" || data.quality.unclassified_language_uses,
    )
    .map((key) => ({ key, name: LANGS[key], color: COLORS[key] }));
  return (
    <>
      <div className="grid gap-4 lg:grid-cols-2">
        <Donut
          title="Review availability overview"
          desc="Current eligible store/template slots"
          rows={[
            { name: "Available", value: s.available, color: COLORS.available },
            { name: "In cooldown", value: s.cooldown, color: COLORS.cooldown },
          ]}
        />
        <Donut
          title={detail ? "Language availability" : "Language distribution"}
          desc="Eligible store/template slots by language"
          rows={known.map((row) => ({
            name: row.name,
            value: row.total_templates,
            color: COLORS[row.language],
          }))}
        />
        {detail ? (
          <>
            <Bars
              title="Language cooldown"
              rows={languages}
              series={[
                {
                  key: "available",
                  name: "Available",
                  color: COLORS.available,
                },
                {
                  key: "cooldown",
                  name: "In cooldown",
                  color: COLORS.cooldown,
                },
              ]}
            />
            <Bars
              title="Language usage"
              rows={languages}
              series={[
                {
                  key: "total_uses",
                  name: "Successful copies",
                  color: "#2563EB",
                },
              ]}
            />
            <Bars
              title="Language usage percentage"
              percentage
              rows={languages}
              series={[
                {
                  key: "usage_percentage",
                  name: "Unique used / eligible templates",
                  color: "#8B5CF6",
                },
              ]}
            />
          </>
        ) : (
          <>
            <Bars
              title="Store usage comparison"
              desc="Top 12 matching stores by total uses; all stores are in the table below"
              rows={comparisons}
              series={[
                { key: "total_uses", name: "Total uses", color: "#2563EB" },
                {
                  key: "unique_used",
                  name: "Unique templates used",
                  color: "#8B5CF6",
                },
              ]}
            />
            <Bars
              title="Store cooldown comparison"
              desc="Current inventory for the same comparison stores"
              rows={comparisons}
              series={[
                {
                  key: "available",
                  name: "Available",
                  color: COLORS.available,
                },
                {
                  key: "cooldown",
                  name: "In cooldown",
                  color: COLORS.cooldown,
                },
              ]}
            />
            <Bars
              title="Language usage across stores"
              desc="Successful copies in the selected period"
              rows={comparisons}
              series={languageSeries}
            />
          </>
        )}
      </div>
      <Activity query={trend} detail={detail} />
      <section className="space-y-3">
        <h2 className="font-bold">
          {detail ? "Store language breakdown" : "Global language breakdown"}
        </h2>
        <LanguageTable rows={data.languages} />
      </section>
    </>
  );
}

function RatingBreakdown({ rows = [] }) {
  return <section className="space-y-3" aria-label="Rating breakdown">
    <h2 className="font-bold">Review inventory by star rating</h2>
    <p className="text-xs text-slate-500">Current eligible reviews. Percentages use the total for each rating; cooldowns are independent for every store.</p>
    <TableWrap><table className="tbl"><thead><tr>{["Rating", "Total reviews", "Available", "In cooldown", "Available %", "Cooldown %"].map((label) => <th key={label}>{label}</th>)}</tr></thead>
      <tbody>{rows.map((row) => <tr key={row.rating} data-testid={`rating-${row.rating}`}><td className="font-bold">{row.rating} star</td>
        <td>{number(row.total_templates)}</td><td>{number(row.available)}</td><td>{number(row.cooldown)}</td>
        <td>{pct(row.availability_percentage)}</td><td>{pct(row.cooldown_percentage)}</td></tr>)}</tbody></table></TableWrap>
  </section>;
}

export default function ReviewAnalytics() {
  const { storeId } = useParams();
  const [params, setParams] = useSearchParams();
  const queryString = params.toString();
  const qc = useQueryClient();
  const [search, setSearch] = useState(params.get("q") || "");
  const [expanded, setExpanded] = useState(null);
  const [optionsPage, setOptionsPage] = useState(1);
  const [optionSearch, setOptionSearch] = useState("");
  const [templateDraft, setTemplateDraft] = useState(
    params.get("history_template") || "",
  );
  const [templateError, setTemplateError] = useState("");
  const detail = !!storeId;
  const allAnalytics = params.get("view") === "all";
  const showAnalytics = detail || allAnalytics;
  const f = useMemo(() => {
    const p = new URLSearchParams(queryString);
    return {
      store_id: storeId || p.get("store_id") || undefined,
      language: p.get("language") || undefined,
      industry: p.get("industry") || undefined,
      status: p.get("status") || undefined,
      q: p.get("q") || undefined,
      period: p.get("period") || "all",
      start: p.get("start") || undefined,
      end: p.get("end") || undefined,
    };
  }, [queryString, storeId]);
  const ready = f.period !== "custom" || !!(f.start && f.end);
  const page = Math.max(1, Number(params.get("page")) || 1);
  const size = [10,20,25,30,50,100].includes(Number(params.get("size"))) ? Number(params.get("size")) : 25;
  const historySize = [10,20,25,30,50,100].includes(Number(params.get("history_size"))) ? Number(params.get("history_size")) : 25;
  const historyPage = Math.max(1, Number(params.get("history_page")) || 1);
  const sort = params.get("sort") || "total_uses";
  const direction = params.get("direction") || "desc";
  const change = (key, value) => {
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      if (value) next.set(key, value);
      else next.delete(key);
      next.delete("page");
      next.delete("history_page");
      next.delete("inventory_page");
      return next;
    });
  };
  useEffect(() => {
    const timer = setTimeout(() => {
      if (search !== (params.get("q") || "")) {
        change("q", search);
        setOptionsPage(1);
      }
    }, 300);
    return () => clearTimeout(timer);
    // URL updates preserve unrelated filters through the functional setter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);
  useEffect(() => {
    setSearch(params.get("q") || "");
    setTemplateDraft(params.get("history_template") || "");
  }, [queryString, params]);
  const overview = useQuery({
    queryKey: ["review-analytics", "overview", f],
    queryFn: () => get(`${BASE}/overview`, f),
    enabled: ready,
    ...QUERY,
  });
  const table = useQuery({
    queryKey: ["review-analytics", "stores", f, page, size, sort, direction],
    queryFn: () => get(`${BASE}/stores`, { ...f, page, size, sort, direction }),
    enabled: ready && !detail,
    ...QUERY,
  });
  const trend = useQuery({
    queryKey: ["review-analytics", "trends", f],
    queryFn: () => get(`${BASE}/trends`, f),
    enabled: ready,
    ...QUERY,
  });
  const options = useQuery({
    queryKey: ["review-analytics", "options", optionSearch, optionsPage],
    queryFn: () => get(`${BASE}/options`, { q: optionSearch, page: optionsPage }),
    staleTime: 30000,
  });
  const history = useQuery({
    queryKey: [
      "review-analytics",
      "history",
      f,
      historyPage, historySize,
      params.get("history_rating"),
      params.get("history_template"),
      params.get("history_status"),
    ],
    queryFn: () =>
      get(`${BASE}/usage-history`, {
        ...f,
        page: historyPage, size: historySize,
        rating: params.get("history_rating") || undefined,
        template_id: params.get("history_template") || undefined,
        usage_status: params.get("history_status") || undefined,
      }),
    enabled: ready,
    ...QUERY,
  });
  const inventoryPage = Math.max(1, Number(params.get("inventory_page")) || 1);
  const inventory = useQuery({
    queryKey: ["review-analytics", "inventory", f, inventoryPage, params.get("inventory_rating"), params.get("inventory_status"), params.get("inventory_text")],
    queryFn: () => get(`${BASE}/inventory`, { ...f, page: inventoryPage, size: 25,
      rating: params.get("inventory_rating") || undefined, availability: params.get("inventory_status") || undefined,
      text: params.get("inventory_text") || undefined }),
    enabled: ready && showAnalytics, ...QUERY,
  });
  const storeLink = (id) => {
    const next = new URLSearchParams(params);
    ["q", "store_id", "industry", "status", "page", "history_page", "inventory_page"].forEach((key) => next.delete(key));
    return `${BASE}/stores/${id}${next.toString() ? `?${next}` : ""}`;
  };
  const data = overview.data;
  const s = data?.summary;
  const currentStore = data?.comparisons.find((row) => row.id === f.store_id);
  const storeOptions = options.data?.stores || [];
  const currentOption =
    f.store_id && !storeOptions.some((row) => row.id === f.store_id);
  const comparison = data?.comparison;
  const trendText = !comparison
    ? "Selected period: all time"
    : `${comparison.change_absolute >= 0 ? "+" : ""}${number(comparison.change_absolute)} vs previous equal-duration period${comparison.change_percentage == null ? " (no prior uses)" : ` (${pct(comparison.change_percentage)})`}`;
  const cards = !s
    ? []
    : detail
      ? [
          [
            "Eligible templates",
            s.total_templates,
            MessageSquareQuote,
            "Current active store template pool",
          ],
          [
            "Available reviews",
            s.available,
            CheckCircle2,
            pct(s.availability_percentage),
          ],
          [
            "Reviews in cooldown",
            s.cooldown,
            Timer,
            pct(s.cooldown_percentage),
          ],
          [
            "Unique reviews used",
            s.unique_used,
            Layers,
            "Distinct templates copied in selected period",
          ],
          ["Total review uses", s.total_uses, Copy, trendText],
          [
            "Review usage",
            pct(s.usage_percentage),
            Percent,
            "Unique used / eligible templates",
          ],
          [
            "Availability",
            pct(s.availability_percentage),
            CheckCircle2,
            "Available / eligible templates",
          ],
          [
            "Cooldown",
            pct(s.cooldown_percentage),
            Timer,
            "Blocked / eligible templates",
          ],
        ]
      : [
          ["Total stores", s.total_stores, Store, "Matching current stores"],
          [
            "Active review templates",
            s.distinct_templates,
            MessageSquareQuote,
            `${number(s.total_templates)} eligible store/template slots`,
          ],
          [
            "Reviews available",
            s.available,
            CheckCircle2,
            `${pct(s.availability_percentage)} of eligible slots`,
          ],
          [
            "Reviews in cooldown",
            s.cooldown,
            Timer,
            `${pct(s.cooldown_percentage)} of eligible slots`,
          ],
          ["Total reviews used", s.total_uses, Copy, trendText],
          [
            "Overall review usage",
            pct(s.usage_percentage),
            Percent,
            `${number(s.unique_used)} unique store/template pairs used`,
          ],
        ];
  const setPage = (key, value) =>
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      next.set(key, String(value));
      return next;
    });
  return (
    <div className="space-y-6" data-testid="review-analytics">
      {detail && (
        <Link
          className="btn-ghost inline-flex"
          to={`/super/review-analytics${queryString ? `?${queryString}` : ""}`}
        >
          <ArrowLeft size={16} /> Back to global analytics
        </Link>
      )}
      <PageHeader
        title={
          detail
            ? `${currentStore?.name || "Store"} review analytics`
            : "Review Analytics"
        }
        desc="Library review inventory, successful copies, and independent store cooldowns."
        actions={
          <button
            className="btn-ghost"
            onClick={() =>
              qc.invalidateQueries({ queryKey: ["review-analytics"] })
            }
          >
            <RefreshCw size={16} /> Refresh
          </button>
        }
      />
      {detail && <Link className="btn-outline inline-flex" to={`${BASE}?view=all`}>All store analytics</Link>}
      {detail && currentStore && (
        <p className="text-sm text-[#64748B]">
          {currentStore.industry || "No industry"} ·{" "}
          <Badge s={currentStore.status} /> · Store ID: {currentStore.id}
        </p>
      )}
      {!detail && <nav className="flex gap-2" aria-label="Analytics views">
        <button className={allAnalytics ? "btn-outline" : "btn-primary"} aria-pressed={!allAnalytics} onClick={() => change("view", "")}>Stores overview</button>
        <button className={allAnalytics ? "btn-primary" : "btn-outline"} aria-pressed={allAnalytics} onClick={() => {
          setParams((previous) => { const next = new URLSearchParams(previous); next.set("view", "all");
            ["store_id", "q", "page", "history_page"].forEach((key) => next.delete(key)); return next; });
        }}>All store analytics</button>
      </nav>}
      <section
        className="card p-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3"
        aria-label="Review analytics filters"
      >
        <Field label="Search store name">
          <input
            className="inp"
            aria-label="Search store name"
            value={search}
            maxLength={120}
            onChange={(e) => setSearch(e.target.value)}
          />
        </Field>
        <Field label="Store">
          <SearchableSelect
            className="inp"
            aria-label="Store"
            value={f.store_id || ""}
            disabled={detail}
            onSearchChange={(text) => { setOptionSearch(text); setOptionsPage(1); }}
            loading={options.isFetching}
            onChange={(e) => change("store_id", e.target.value)}
            footer={(options.data?.store_total || 0) > 50 && (
            <div className="flex gap-2 text-xs mt-1">
              <button
                disabled={optionsPage === 1}
                onClick={() => setOptionsPage(optionsPage - 1)}
              >
                Previous stores
              </button>
              <span>Page {optionsPage}</span>
              <button
                disabled={optionsPage * 50 >= options.data.store_total}
                onClick={() => setOptionsPage(optionsPage + 1)}
              >
                More stores
              </button>
            </div>
          )}
          >
            <option value="">All stores</option>
            {currentOption && (
              <option value={f.store_id}>
                {currentStore?.name || f.store_id}
              </option>
            )}
            {storeOptions.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name}
              </option>
            ))}
          </SearchableSelect>

        </Field>
        <Field label="Language">
          <SearchableSelect
            className="inp"
            aria-label="Language"
            value={f.language || ""}
            onChange={(e) => change("language", e.target.value)}
          >
            <option value="">All languages</option>
            {Object.entries(LANGS).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </SearchableSelect>
        </Field>
        <Field label="Industry">
          <SearchableSelect
            className="inp"
            aria-label="Industry"
            value={f.industry || ""}
            onChange={(e) => change("industry", e.target.value)}
          >
            <option value="">All industries</option>
            {options.data?.industries.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </SearchableSelect>
        </Field>
        <Field label="Store status">
          <SearchableSelect
            className="inp"
            aria-label="Store status"
            value={f.status || ""}
            onChange={(e) => change("status", e.target.value)}
          >
            <option value="">All statuses</option>
            {options.data?.statuses.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </SearchableSelect>
        </Field>
        <Field label="Date range">
          <SearchableSelect
            className="inp"
            aria-label="Date range"
            value={f.period}
            onChange={(e) => {
              const value = e.target.value;
              setParams((previous) => {
                const next = new URLSearchParams(previous);
                next.set("period", value);
                next.delete("start");
                next.delete("end");
                next.delete("page");
                next.delete("history_page");
      next.delete("inventory_page");
                return next;
              });
            }}
          >
            <option value="all">All time</option>
            <option value="7">Last 7 days</option>
            <option value="30">Last 30 days</option>
            <option value="90">Last 90 days</option>
            <option value="custom">Custom range</option>
          </SearchableSelect>
        </Field>
        {f.period === "custom" && (
          <>
            <Field label="Start date">
              <input
                className="inp"
                type="date"
                aria-label="Start date"
                value={f.start || ""}
                onChange={(e) => change("start", e.target.value)}
              />
            </Field>
            <Field label="End date">
              <input
                className="inp"
                type="date"
                aria-label="End date"
                value={f.end || ""}
                onChange={(e) => change("end", e.target.value)}
              />
            </Field>
          </>
        )}
      </section>
      <ErrorNotice query={options} />
      <ErrorNotice query={overview} />
      {!ready && (
        <p role="status" className="text-sm text-[#64748B]">
          Select both dates to load analytics.
        </p>
      )}
      {ready && overview.isLoading && <Loading rows={6} />}
      {!detail && ready && (
        <section className="space-y-3">
          <h2 className="font-bold">Store performance</h2>
          <p className="text-sm text-slate-500">Search for a store, compare its review inventory, then open its complete analytics.</p>
          <ErrorNotice query={table} />
          <div className="flex flex-wrap gap-2">
            <SearchableSelect
              className="inp w-auto"
              aria-label="Sort stores"
              value={sort}
              onChange={(e) => change("sort", e.target.value)}
            >
              {[
                ["name", "Store name"],
                ["total_uses", "Total uses"],
                ["unique_used", "Unique used"],
                ["usage_percentage", "Usage percentage"],
                ["available", "Available reviews"],
                ["cooldown", "Cooldown count"],
                ["total_templates", "Eligible templates"],
              ].map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </SearchableSelect>
            <SearchableSelect
              className="inp w-auto"
              aria-label="Sort direction"
              value={direction}
              onChange={(e) => change("direction", e.target.value)}
            >
              <option value="desc">Descending</option>
              <option value="asc">Ascending</option>
            </SearchableSelect>
          </div>
          <TableWrap>
            {table.isLoading ? (
              <Loading />
            ) : !table.data?.items.length ? (
              <Empty title="No matching stores" />
            ) : (
              <table className="tbl">
                <thead>
                  <tr>
                    {[
                      "Store",
                      "Status",
                      "Total templates",
                      "Available",
                      "In cooldown",
                      "Unique used",
                      "Total uses",
                      "Usage %",
                      "Availability %",
                      "Cooldown %",
                      "5 star reviews",
                      "5 star cooldown",
                      "5 star cooldown %",
                      "Actions",
                    ].map((label) => (
                      <th key={label}>{label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {table.data.items.map((row) => (
                    <Fragment key={row.id}>
                      <tr data-testid={`analytics-store-${row.id}`}>
                        <td>
                          <Link
                            className="font-bold text-[#2563EB]"
                            to={storeLink(row.id)}
                          >
                            {row.name}
                          </Link>
                        </td>
                        <td>
                          <Badge s={row.status} />
                        </td>
                        {[
                          "total_templates",
                          "available",
                          "cooldown",
                          "unique_used",
                          "total_uses",
                        ].map((key) => (
                          <td key={key}>{number(row[key])}</td>
                        ))}
                        {[
                          "usage_percentage",
                          "availability_percentage",
                          "cooldown_percentage",
                        ].map((key) => (
                          <td key={key}>{pct(row[key])}</td>
                        ))}
                        <td>{number(row.ratings?.find((r) => r.rating === 5)?.total_templates)}</td>
                        <td>{number(row.ratings?.find((r) => r.rating === 5)?.cooldown)}</td>
                        <td>{pct(row.ratings?.find((r) => r.rating === 5)?.cooldown_percentage)}</td>
                        <td className="whitespace-nowrap">
                          <Link
                            className="btn-ghost"
                            to={storeLink(row.id)}
                          >
                            View Analytics
                          </Link>
                          <button
                            className="btn-ghost"
                            aria-expanded={expanded === row.id}
                            onClick={() =>
                              setExpanded(expanded === row.id ? null : row.id)
                            }
                          >
                            Language breakdown
                          </button>
                        </td>
                      </tr>
                      {expanded === row.id && (
                        <tr>
                          <td colSpan={14}>
                            <LanguageTable rows={row.languages} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            )}
            <Pager
              page={page}
              total={table.data?.total}
              size={size}
              setSize={(value) => change("size", value)}
              setPage={(value) => setPage("page", value)}
            />
          </TableWrap>
        </section>
      )}
      {data && ready && showAnalytics && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {cards.map(([label, value, icon, sub]) => (
              <Stat
                key={label}
                label={label}
                value={typeof value === "number" ? number(value) : value}
                icon={icon}
                sub={sub}
              />
            ))}
          </div>
          <div
            className="card p-4 text-xs text-[#64748B] space-y-1"
            data-testid="analytics-definitions"
          >
            <p>
              Availability is a live snapshot. Dates filter successful copy
              events and usage percentages. A shared template counts once per
              eligible store; the template card separately counts distinct
              library templates.
            </p>
            <p>
              Unique used includes historical templates, even if retired or
              deleted. Usage can exceed 100% when the historical library was
              larger. A zero eligible-template denominator displays 0%.
            </p>
            <p>
              Snapshot: {when(data.range.as_of)}. All timestamps use
              Asia/Kolkata. Comparisons are shown only for usage events where a
              previous period exists. Data refreshes every 30 seconds and on
              window focus.
            </p>
            {data.quality.unassigned_store_uses > 0 && (
              <p className="font-semibold text-amber-700">
                {number(data.quality.unassigned_store_uses)} copies belong to
                deleted or unassigned stores. They are included in global usage,
                but cannot appear in current-store comparisons.
              </p>
            )}
            {data.quality.unclassified_language_uses > 0 && (
              <p className="font-semibold text-amber-700">
                {number(data.quality.unclassified_language_uses)} historical
                copies have no reliable language attribution. They are reported
                as Unclassified.
              </p>
            )}
          </div>
          <RatingBreakdown rows={data.ratings} />
          <InventoryAndCharts data={data} trend={trend} detail={detail} />
        </>
      )}
      {ready && showAnalytics && <section className="space-y-3" aria-label="Current review inventory">
        <h2 className="font-bold">Full review inventory</h2>
        <p className="text-xs text-slate-500">Every currently eligible review, including unused reviews. Date filters apply to usage history below.</p>
        <div className="card p-3 flex flex-wrap gap-3">
          <input className="inp sm:max-w-xs" aria-label="Search review text" placeholder="Search review text…" value={params.get("inventory_text") || ""} onChange={(e) => change("inventory_text", e.target.value)} />
          <SearchableSelect className="inp sm:w-40" aria-label="Inventory rating" value={params.get("inventory_rating") || ""} onChange={(e) => change("inventory_rating", e.target.value)}>
            <option value="">All ratings</option>{[5,4,3,2,1].map((r) => <option key={r} value={r}>{r} star</option>)}
          </SearchableSelect>
          <SearchableSelect className="inp sm:w-48" aria-label="Inventory availability" value={params.get("inventory_status") || ""} onChange={(e) => change("inventory_status", e.target.value)}>
            <option value="">All availability</option><option value="available">Available</option><option value="cooldown">In cooldown</option>
          </SearchableSelect>
        </div>
        <ErrorNotice query={inventory} />
        <TableWrap>
          {inventory.isLoading ? <Loading /> : !inventory.data?.items.length ? <Empty title="No reviews match these filters" /> :
            <table className="tbl"><thead><tr>{["Store", "Review", "Rating", "Language", "Tags", "Availability", "Cooldown expires", "Template ID"].map((name) => <th key={name}>{name}</th>)}</tr></thead>
              <tbody>{inventory.data.items.map((row) => <tr key={`${row.store_id}-${row.template_id}`}>
                <td>{row.store_name}</td><td className="min-w-[280px] max-w-xl whitespace-pre-wrap break-words">{row.text}</td>
                <td>{row.rating} star</td><td>{LANGS[row.language] || "Unclassified"}</td><td>{row.tags?.join(", ") || "—"}</td>
                <td><Badge s={row.in_cooldown ? "suspended" : "active"}>{row.in_cooldown ? "In cooldown" : "Available"}</Badge></td>
                <td>{row.in_cooldown ? when(row.cooldown_expires_at) : "—"}</td><td className="text-xs">{row.template_id}</td>
              </tr>)}</tbody></table>}
          <Pager page={inventoryPage} size={25} total={inventory.data?.total} setPage={(value) => setPage("inventory_page", value)} />
        </TableWrap>
      </section>}
      {ready && showAnalytics && (
        <section className="space-y-3">
          <h2 className="font-bold">Review usage history</h2>
          <p className="text-xs text-[#64748B]">
            Successful copy events only. Expiry is recorded at copy time; the
            status badge also shows the current store/template cooldown.
          </p>
          <ErrorNotice query={history} />
          <div className="card p-3 flex flex-wrap gap-3 items-end">
            <Field label="Rating">
              <SearchableSelect
                className="inp"
                aria-label="History rating"
                value={params.get("history_rating") || ""}
                onChange={(e) => change("history_rating", e.target.value)}
              >
                <option value="">All ratings</option>
                {[1, 2, 3, 4, 5].map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </SearchableSelect>
            </Field>
            <Field label="Review template ID">
              <input
                className="inp"
                aria-label="History template ID"
                value={templateDraft}
                onChange={(e) => {
                  setTemplateDraft(e.target.value);
                  setTemplateError("");
                }}
              />
            </Field>
            <button
              className="btn-ghost"
              onClick={() => {
                if (templateDraft && !/^[a-f\d]{24}$/i.test(templateDraft))
                  return setTemplateError(
                    "Enter a valid 24-character review template ID.",
                  );
                change("history_template", templateDraft);
              }}
            >
              Apply template filter
            </button>
            <Field label="Usage / current cooldown status">
              <SearchableSelect
                className="inp"
                aria-label="History status"
                value={params.get("history_status") || ""}
                onChange={(e) => change("history_status", e.target.value)}
              >
                {[
                  ["", "All successful copies"],
                  ["active", "Currently in cooldown"],
                  ["expired", "Cooldown expired"],
                  ["cleared", "Cooldown cleared"],
                  ["available", "Currently available"],
                ].map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </SearchableSelect>
            </Field>
            {templateError && (
              <p role="alert" className="text-xs text-red-700">
                {templateError}
              </p>
            )}
          </div>
          <TableWrap>
            {history.isLoading ? (
              <Loading />
            ) : !history.data?.items.length ? (
              <Empty title="No successful copies match these filters" />
            ) : (
              <table className="tbl">
                <thead>
                  <tr>
                    {[
                      "Store",
                      "Template ID",
                      "Review preview",
                      "Rating",
                      "Language",
                      "Tags",
                      "Used at",
                      "Cooldown expiry at copy",
                      "Usage status",
                    ].map((label) => (
                      <th key={label}>{label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {history.data.items.map((row) => (
                    <tr key={row.id}>
                      <td>{row.store_name}</td>
                      <td className="text-xs">
                        {row.template_id || "Unavailable"}
                      </td>
                      <td
                        className="min-w-[220px]"
                        title={row.text || "Historical text unavailable"}
                      >
                        {row.text ||
                          "Historical text unavailable"}
                      </td>
                      <td>{row.rating || "Unavailable"}</td>
                      <td title={row.language_attribution}>
                        {LANGS[row.language] || "Unclassified"}
                      </td>
                      <td>{row.tags?.join(", ") || "Unavailable"}</td>
                      <td className="whitespace-nowrap">
                        {when(row.copied_at)}
                      </td>
                      <td className="whitespace-nowrap">
                        {when(row.next_eligible_at)}
                      </td>
                      <td>
                        <Badge s="active">Successful</Badge>{" "}
                        <Badge s={row.current_cooldown_status}>
                          {row.current_cooldown_status}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <Pager
              page={historyPage}
              total={history.data?.total}
              size={historySize}
              setSize={(value) => change("history_size", value)}
              setPage={(value) => setPage("history_page", value)}
            />
          </TableWrap>
        </section>
      )}
    </div>
  );
}
