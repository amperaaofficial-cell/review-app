import { Routes, Route, Navigate } from "react-router-dom";
import {
  LayoutDashboard,
  Store,
  Tags,
  MessageSquareQuote,
  Timer,
  Globe,
  Stamp,
  ScrollText,
  Settings as Cog,
  UserCog,
  SlidersHorizontal,
  CreditCard,
  Sparkles,
  Hash,
  Handshake,
} from "lucide-react";
import { AuthProvider, RequireRole } from "@/lib/auth";
import { Shell } from "@/console/Shell";
import StoreReviewAlertBadge from "@/console/super/StoreReviewAlertBadge";
import Customers from "@/console/Customers";
import Account from "@/console/Account";
import ReviewAnalytics from "@/console/super/ReviewAnalytics";
import Cooldowns from "@/console/super/Cooldowns";
import Templates from "@/console/super/Templates";
import { StoresList, StoreDetail, NewStore } from "@/console/super/Stores";
import {
  SuperDashboard,
  Categories,
  Usage,
  Domains,
  StampsGlobal,
  Audit,
  Settings,
} from "@/console/super/Pages";
import {
  StoreControl,
  Plans,
  Topics,
  AiOverview,
  Resellers,
} from "@/console/super/V3";

const ITEMS = [
  { id: "customers", to: "/super/customers", label: "Customers", icon: UserCog },
  {
    id: "dashboard",
    to: "/super",
    end: true,
    label: "Overview",
    icon: LayoutDashboard,
  },
  {
    id: "stores",
    to: "/super/stores",
    label: "Stores",
    icon: Store,
    badge: StoreReviewAlertBadge,
  },
  {
    id: "control",
    to: "/super/control",
    label: "Store control",
    icon: SlidersHorizontal,
  },
  { id: "plans", to: "/super/plans", label: "Plans", icon: CreditCard },
  { id: "topics", to: "/super/topics", label: "Review topics", icon: Hash },
  { id: "ai", to: "/super/ai", label: "AI usage", icon: Sparkles },
  {
    id: "resellers",
    to: "/super/resellers",
    label: "Resellers",
    icon: Handshake,
  },
  {
    id: "templates",
    to: "/super/templates",
    label: "Review library",
    icon: MessageSquareQuote,
  },
  {
    id: "review-analytics",
    to: "/super/review-analytics",
    label: "Review Analytics",
    icon: LayoutDashboard,
  },
  {
    id: "cooldowns",
    to: "/super/cooldowns",
    label: "Review Cooldown Management",
    icon: Timer,
  },
  { id: "usage", to: "/super/usage", label: "Usage & cooldown", icon: Timer },
  {
    id: "categories",
    to: "/super/categories",
    label: "Categories",
    icon: Tags,
  },
  { id: "domains", to: "/super/domains", label: "Custom domains", icon: Globe },
  { id: "stamps", to: "/super/stamps", label: "Stamp programs", icon: Stamp },
  { id: "audit", to: "/super/audit", label: "Audit log", icon: ScrollText },
  { id: "settings", to: "/super/settings", label: "Settings", icon: Cog },
  { id: "account", to: "/super/account", label: "Account", icon: UserCog },
];

export default function SuperApp() {
  return (
    <AuthProvider>
      <RequireRole role="super_admin">
        <Shell
          items={ITEMS}
          label="Super Admin"
          headerExtra={
            <p className="text-sm font-bold text-[#0F172A]">Command center</p>
          }
        >
          <Routes>
            <Route index element={<SuperDashboard />} />
            <Route path="stores" element={<StoresList />} />
            <Route path="stores/new" element={<NewStore />} />
            <Route path="stores/:id/*" element={<StoreDetail />} />
            <Route path="templates" element={<Templates />} />
            <Route path="customers" element={<Customers global />} />
            <Route path="control" element={<StoreControl />} />
            <Route path="plans" element={<Plans />} />
            <Route path="topics" element={<Topics />} />
            <Route path="ai" element={<AiOverview />} />
            <Route path="resellers" element={<Resellers />} />
            <Route path="review-analytics" element={<ReviewAnalytics />} />
            <Route
              path="review-analytics/stores/:storeId"
              element={<ReviewAnalytics />}
            />
            <Route path="cooldowns" element={<Cooldowns />} />
            <Route path="usage" element={<Usage />} />
            <Route path="categories" element={<Categories />} />
            <Route path="domains" element={<Domains />} />
            <Route path="stamps" element={<StampsGlobal />} />
            <Route path="audit" element={<Audit />} />
            <Route path="settings" element={<Settings />} />
            <Route path="account" element={<Account />} />
            <Route path="*" element={<Navigate to="/super" replace />} />
          </Routes>
        </Shell>
      </RequireRole>
    </AuthProvider>
  );
}
