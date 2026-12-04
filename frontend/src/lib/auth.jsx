import { createContext, useContext } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { useMe, signOutCustomer } from "@/storefront/hooks";

const Ctx = createContext(null);

export function AuthProvider({ children }) {
  const query = useMe();
  const qc = useQueryClient();
  const user = query.isPending ? null : query.data || false;
  const reload = query.refetch;
  const setUser = (value) => qc.setQueryData(["me"], value || null);
  const logout = () => signOutCustomer(qc);
  return (
    <Ctx.Provider value={{ user, setUser, reload, logout }}>
      {children}
    </Ctx.Provider>
  );
}

export const useAuth = () => useContext(Ctx);

export function RequireRole({ role, children }) {
  const { user } = useAuth();
  const loc = useLocation();
  if (user === null) {
    return (
      <div className="min-h-screen grid place-items-center">
        <div className="h-6 w-6 rounded-full border-2 border-[#2563EB] border-t-transparent animate-spin" />
      </div>
    );
  }
  if (!user)
    return (
      <Navigate
        to={`/login?next=${encodeURIComponent(loc.pathname)}`}
        replace
      />
    );
  if (user.role !== role)
    return (
      <Navigate
        to={
          user.role === "super_admin"
            ? "/super"
            : user.role === "store_admin"
              ? "/admin"
              : "/login"
        }
        replace
      />
    );
  return children;
}
