import OrderingControls from "@/console/OrderingControls";
import { useState } from "react";
import { Routes, Route, Navigate } from "react-router-dom";
import {
  LayoutDashboard,
  Store,
  BookOpen,
  QrCode,
  Stamp,
  MessageSquareQuote,
  UserCog,
  ExternalLink,
  CalendarClock,
  Images,
  Sparkles,
  MessageSquareHeart,
  Ticket,
  Megaphone,
  CalendarCheck,
  Award,
  LayoutTemplate,
  CreditCard,
  BadgeCheck,
  Users,
  BarChart3,
  ScanLine,
} from "lucide-react";
import { AuthProvider, RequireRole, useAuth } from "@/lib/auth";
import { Shell } from "@/console/Shell";
import ServiceCountBadge from "@/console/ServiceCountBadge";
import BookingCountBadge from "@/console/BookingCountBadge";
import { PageHeader, Badge, Loading, useStore, Empty } from "@/console/kit";
import { StoreAnalytics } from "@/console/Analytics";
import StoreEditor from "@/console/StoreEditor";
import MenuManager from "@/console/MenuManager";
import QrCodes from "@/console/QrCodes";
import StampsManager from "@/console/StampsManager";
import StoreReviews from "@/console/StoreReviews";
import Account from "@/console/Account";
import { fmtDate } from "@/lib/api";
import Customers from "@/console/Customers";
import ServiceDesk, { LiveServiceNotifications } from "@/console/ServiceDesk";
import { usePerms } from "@/console/v3/kitv3";
import Catalogs from "@/console/v3/Catalogs";
import {
  FeedbackInbox,
  Offers,
  Campaigns,
  Bookings,
  Loyalty,
} from "@/console/v3/Engage";
import {
  AiSettings,
  HomepageBuilder,
  DynamicQr,
  Billing,
  GoogleBusiness,
  Team,
  AnalyticsPro,
} from "@/console/v3/Setup";

const V3 = [
  ["ordering-controls", "Ordering availability", BookOpen, "menu_catalog", OrderingControls, "Control new requests for the store and each table QR."],
  ["customers", "Customers", Users, null, Customers, "Store customer contacts, orders and room booking history."],
  [
    "orders",
    "Table orders",
    BookOpen,
    "ordering",
    ServiceDesk,
    "Live table orders, fulfilment and totals.",
  ],
  [
    "room-bookings",
    "Room bookings",
    CalendarCheck,
    "room_bookings",
    (props) => <ServiceDesk {...props} kind="room" />,
    "Room requests, guest details and stays.",
  ],
  [
    "catalogs",
    "Catalogs & galleries",
    Images,
    "menu_catalog",
    Catalogs,
    "Multiple catalogs, item galleries and details.",
  ],
  [
    "insights",
    "Advanced analytics",
    BarChart3,
    "analytics",
    AnalyticsPro,
    "Every metric with date filters and exports.",
  ],
  [
    "ai",
    "AI & review topics",
    Sparkles,
    "ai_assist",
    AiSettings,
    "Assistance mode, limits and usage.",
  ],
  [
    "feedback",
    "Feedback & complaints",
    MessageSquareHeart,
    "feedback",
    FeedbackInbox,
    "Private customer feedback tickets.",
  ],
  [
    "offers",
    "Offers",
    Ticket,
    "offers",
    Offers,
    "Create offers and validate redemption codes.",
  ],
  [
    "loyalty",
    "Points & customers",
    Award,
    "points",
    Loyalty,
    "Verified visits, points, tiers and customers.",
  ],
  [
    "campaigns",
    "Revisit journeys",
    Megaphone,
    "campaigns",
    Campaigns,
    "Consent-based customer messages.",
  ],
  [
    "bookings",
    "Bookings",
    CalendarCheck,
    "bookings",
    Bookings,
    "Appointment requests.",
  ],
  [
    "dynamic-qr",
    "Dynamic QR",
    ScanLine,
    "qr_codes",
    DynamicQr,
    "Change destinations without reprinting.",
  ],
  [
    "homepage",
    "Homepage & sharing",
    LayoutTemplate,
    null,
    HomepageBuilder,
    "Section order, direct links and widgets.",
  ],
  [
    "google-business",
    "Google Business",
    BadgeCheck,
    "google_business",
    GoogleBusiness,
    "Published reviews and owner replies.",
  ],
  ["team", "Team", Users, null, Team, "Roles for your store team."],
  [
    "billing",
    "Plan & billing",
    CreditCard,
    null,
    Billing,
    "Subscription, invoices and payments.",
  ],
];

const FEATURE_LABELS = {
  reviews: "Reviews",
  review_voice_input: "Review voice typing",
  qr_codes: "QR codes",
  menu_catalog: "Catalog",
  social_links: "Social links",
  stamp_cards: "Stamp cards",
  rewards: "Rewards",
  customer_auth: "Customer login",
  analytics: "Analytics",
  custom_domain: "Custom domain",
};

function Dashboard({ store }) {
  const expired = store.expiry_date && new Date(store.expiry_date) < new Date();
  const live = store.status === "active" && !expired;
  return (
    <div>
      <PageHeader
        title={`Welcome, ${store.name}`}
        desc="Your store performance and module availability."
        actions={
          <a
            href={`/s/${store.slug}`}
            target="_blank"
            rel="noreferrer"
            className="btn-outline"
            data-testid="admin-open-public-page"
          >
            <ExternalLink /> Public page
          </a>
        }
      />
      <div className="grid lg:grid-cols-3 gap-4 mb-6">
        <div className="card p-5" data-testid="store-status-card">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
            Store status
          </p>
          <div className="mt-2 flex items-center gap-2">
            <Badge
              s={live ? "active" : expired ? "expired" : "suspended"}
              testid="store-status-badge"
            >
              {live ? "Live" : expired ? "Expired" : store.status}
            </Badge>
          </div>
          <p className="text-xs text-[#64748B] mt-3 flex items-center gap-1.5">
            <CalendarClock size={14} /> {fmtDate(store.start_date)} →{" "}
            {store.expiry_date ? fmtDate(store.expiry_date) : "No expiry"}
          </p>
        </div>
        <div
          className="card p-5 lg:col-span-2"
          data-testid="feature-availability"
        >
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B] mb-3">
            Modules enabled by Super Admin
          </p>
          <div className="flex flex-wrap gap-2">
            {Object.entries(FEATURE_LABELS).map(([k, l]) => (
              <Badge
                key={k}
                s={store.features?.[k] ? "on" : "off"}
                testid={`feature-badge-${k}`}
              >
                {l}
                {store.features?.[k] ? "" : " · off"}
              </Badge>
            ))}
          </div>
        </div>
      </div>
      <StoreAnalytics storeId={store.id} store={store} />
    </div>
  );
}

function Inner() {
  const { user } = useAuth();
  const stores = user.stores || [];
  const [sid, setSid] = useState(() => localStorage.getItem("amp_store"));
  const storeId = stores.find((s) => s.id === sid)?.id || stores[0]?.id;
  const q = useStore(storeId);
  const s = q.data;
  const perms = usePerms(storeId);
  const isStaff = perms.data?.role === "staff";
  const f = s?.features || {};
  const items = [
    {
      id: "dashboard",
      to: "/admin",
      end: true,
      label: "Dashboard",
      icon: LayoutDashboard,
    },
    {
      id: "profile",
      to: "/admin/profile",
      label: "Profile & branding",
      icon: Store,
    },
    f.menu_catalog && {
      id: "menu",
      to: "/admin/menu",
      label: s?.catalog_label || "Catalog",
      icon: BookOpen,
    },
    f.qr_codes && {
      id: "qr",
      to: "/admin/qr",
      label: "QR codes",
      icon: QrCode,
    },
    f.stamp_cards && {
      id: "stamps",
      to: "/admin/stamps",
      label: "Stamps & rewards",
      icon: Stamp,
    },
    f.reviews && {
      id: "reviews",
      to: "/admin/reviews",
      label: "Review templates",
      icon: MessageSquareQuote,
    },
    ...V3.filter(([, , , feat]) => !feat || f[feat]).map(
      ([id, label, icon]) => ({
        id,
        to: `/admin/${id}`,
        label,
        icon,
        ...(id === "bookings" && {
          badge: BookingCountBadge,
          badgeProps: { storeId },
        }),
        ...(["orders", "room-bookings"].includes(id) && {
          badge: ServiceCountBadge,
          badgeProps: { storeId, kind: id === "orders" ? "order" : "room" },
        }),
      }),
    ),
    { id: "account", to: "/admin/account", label: "Account", icon: UserCog },
  ]
    .filter(Boolean)
    .filter((item) => {
      if (isStaff) {
        if (["dashboard", "account"].includes(item.id)) return true;
        const module = {
          "ordering-controls": "ordering_controls",
          orders: "orders",
          "room-bookings": "room_bookings",
          customers: "customers",
          stamps: "loyalty",
          loyalty: "points",
          feedback: "feedback",
          offers: "offers",
          bookings: "bookings",
        }[item.id];
        return !!module && perms.can(module);
      }
      if (item.id === "ordering-controls") return perms.can("ordering_controls");
      if (item.id === "customers") return perms.can("customers");
      return item.id === "orders"
        ? perms.can("orders")
        : item.id === "room-bookings"
          ? perms.can("room_bookings")
          : true;
    });
  const switcher =
    stores.length > 1 ? (
      <select
        className="inp h-9 max-w-[240px]"
        value={storeId}
        onChange={(e) => {
          localStorage.setItem("amp_store", e.target.value);
          setSid(e.target.value);
        }}
        data-testid="store-switcher"
      >
        {stores.map((x) => (
          <option key={x.id} value={x.id}>
            {x.name}
          </option>
        ))}
      </select>
    ) : (
      <p className="text-sm font-bold truncate" data-testid="header-store-name">
        {s?.name}
      </p>
    );

  return (
    <Shell
      items={items}
      label={isStaff ? "Staff console" : "Store console"}
      headerExtra={
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {switcher}
          <LiveServiceNotifications storeId={storeId} />
        </div>
      }
    >
      {!storeId ? (
        <div className="card">
          <Empty
            title="No store assigned"
            desc="Ask your Super Admin to assign you to a store."
          />
        </div>
      ) : !s ? (
        <Loading rows={8} />
      ) : (
        <Routes>
          <Route
            index
            element={
              isStaff ? (
                <>
                  <PageHeader
                    title="Service desk"
                    desc="Handle requests from your assigned service modules."
                  />
                  {perms.can("orders") ? (
                    <ServiceDesk storeId={storeId} store={s} />
                  ) : perms.can("room_bookings") ? (
                    <ServiceDesk storeId={storeId} store={s} kind="room" />
                  ) : perms.can("ordering_controls") ? (
                    <OrderingControls storeId={storeId} />
                  ) : (
                    <Empty
                      title="No service access assigned"
                      desc="Ask your owner to enable table orders or room bookings for your account."
                    />
                  )}
                </>
              ) : (
                <Dashboard store={s} />
              )
            }
          />
          <Route
            path="profile"
            element={
              <>
                <PageHeader
                  title="Profile & branding"
                  desc="Changes appear instantly in the preview and go live when saved."
                />
                <StoreEditor storeId={storeId} mode="owner" />
              </>
            }
          />
          <Route
            path="menu"
            element={
              <>
                <PageHeader
                  title={s.catalog_label || "Catalog"}
                  desc="Categories, items, images and ordering."
                />
                <MenuManager storeId={storeId} store={s} />
              </>
            }
          />
          <Route
            path="qr"
            element={
              <>
                <PageHeader
                  title="QR codes"
                  desc="Download print-ready PNG or SVG codes."
                />
                <QrCodes store={s} />
              </>
            }
          />
          <Route
            path="stamps"
            element={
              <>
                <PageHeader
                  title="Stamps & rewards"
                  desc="Approve customers, award verified stamps and redeem rewards."
                />
                <StampsManager storeId={storeId} store={s} />
              </>
            }
          />
          <Route
            path="reviews"
            element={
              <>
                <PageHeader
                  title="Review templates"
                  desc="Suggestions assigned to your store and their usage."
                />
                <StoreReviews storeId={storeId} />
              </>
            }
          />
          <Route path="account" element={<Account />} />
          {V3.map(([id, label, , , C, desc]) => (
            <Route
              key={id}
              path={id}
              element={
                <>
                  <PageHeader title={label} desc={desc} />
                  <C storeId={storeId} store={s} />
                </>
              }
            />
          ))}
          <Route path="*" element={<Navigate to="/admin" replace />} />
        </Routes>
      )}
    </Shell>
  );
}

export default function AdminApp() {
  return (
    <AuthProvider>
      <RequireRole role="store_admin">
        <Inner />
      </RequireRole>
    </AuthProvider>
  );
}
