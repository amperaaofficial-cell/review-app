import { lazy, Suspense } from "react";
import { BrowserRouter, Routes, Route, Navigate, useLocation } from "react-router-dom";
import { Toaster } from "sonner";
import { isPlatformHost } from "@/lib/api";
import StoreSkeleton from "@/storefront/StoreSkeleton";

const QrLanding = lazy(() => import("@/pages/QrLanding"));
const StorePage = lazy(() => import("@/pages/StorePage"));
const Login = lazy(() => import("@/pages/Login"));
const AdminApp = lazy(() => import("@/console/AdminApp"));
const SuperApp = lazy(() => import("@/console/SuperApp"));
const Extra = lazy(() => import("@/pages/Extra"));
const ResetPassword = lazy(() => import("@/pages/Extra").then((m) => ({ default: m.ResetPassword })));
const SharedCollection = lazy(() => import("@/pages/Extra").then((m) => ({ default: m.SharedCollection })));

function Fallback() {
  const { pathname } = useLocation();
  if (pathname.startsWith("/s/") || pathname.startsWith("/q/") || (pathname === "/" && !isPlatformHost())) {
    return <StoreSkeleton />;
  }
  return (
    <div className="min-h-screen grid place-items-center" data-testid="app-loading">
      <div className="h-6 w-6 rounded-full border-2 border-[#2563EB] border-t-transparent animate-spin" />
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <Suspense fallback={<Fallback />}>
        <Routes>
          <Route path="/" element={isPlatformHost() ? <Navigate to="/login" replace /> : <StorePage byHost />} />
          <Route path="/q/:code" element={<QrLanding />} />
          <Route path="/s/:slug/*" element={<StorePage />} />
          <Route path="/embed/:slug/:module" element={<Extra />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/c/:shareId" element={<SharedCollection />} />
          <Route path="/login" element={<Login />} />
          <Route path="/admin/*" element={<AdminApp />} />
          <Route path="/super/*" element={<SuperApp />} />
          <Route path="*" element={isPlatformHost() ? <Navigate to="/" replace /> : <StorePage byHost />} />
        </Routes>
      </Suspense>
      <Toaster position="top-right" toastOptions={{ style: { borderRadius: 4, border: "1px solid #DFE7F2", fontFamily: "inherit" } }} />
    </BrowserRouter>
  );
}
