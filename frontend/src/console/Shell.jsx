import { useState } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import { PanelLeftClose, PanelLeftOpen, Menu, X, LogOut } from "lucide-react";
import { useAuth } from "@/lib/auth";

function Nav({ items, collapsed, onNavigate }) {
  return (
    <nav className="flex-1 overflow-y-auto no-scrollbar px-2 py-3 space-y-0.5">
      {items.map((it) => (
        <NavLink
          key={it.to}
          to={it.to}
          end={it.end}
          onClick={onNavigate}
          title={collapsed ? it.label : undefined}
          data-testid={`nav-${it.id}`}
          className={({ isActive }) =>
            `service-nav-link relative flex items-center gap-3 h-9 px-3 rounded-[4px] text-sm font-medium transition-colors ${isActive ? "bg-[#EFF6FF] text-[#1D4ED8]" : "text-[#475569] hover:bg-[#F1F5FB] hover:text-[#0F172A]"} ${collapsed ? "justify-center px-0" : ""}`
          }
        >
          <it.icon size={17} className="shrink-0" />
          {!collapsed && <span className="truncate">{it.label}</span>}
          {it.badge && <it.badge {...it.badgeProps} collapsed={collapsed} />}
        </NavLink>
      ))}
    </nav>
  );
}

export function Shell({ items, label, headerExtra, children }) {
  const { user, logout } = useAuth();
  const nav = useNavigate();
  const [collapsed, setCollapsed] = useState(
    () => localStorage.getItem("amp_sb") === "1",
  );
  const [mobile, setMobile] = useState(false);
  const toggle = () => {
    localStorage.setItem("amp_sb", collapsed ? "0" : "1");
    setCollapsed(!collapsed);
  };
  const out = async () => {
    await logout();
    nav("/login");
  };
  const brand = (c) => (
    <a
      href="https://amperaa.com"
      target="_blank"
      rel="noopener noreferrer"
      title="Amperaa — Technology And Brand Solutions"
      data-testid="amperaa-brand-link"
      className={`h-16 flex items-center gap-2 px-4 border-b border-[#DFE7F2] text-[#64748B] no-underline hover:bg-[#F8FAFF] transition-colors ${c ? "justify-center px-0" : ""}`}
    >
      <span className="h-8 w-8 rounded-[4px] bg-[#2563EB] grid place-items-center text-white text-sm font-extrabold shrink-0">
        A
      </span>
      {!c && (
        <div className="min-w-0">
          <p className="text-sm font-extrabold leading-tight">
            Amperaa —{" "}
            <span className="text-[10px] font-semibold">
              Technology And Brand Solutions
            </span>
          </p>
          <p className="text-[10px] uppercase tracking-wider text-[#64748B] font-semibold">
            {label}
          </p>
        </div>
      )}
    </a>
  );
  return (
    <div className="min-h-screen app-bg flex">
      <aside
        className={`hidden lg:flex flex-col sticky top-0 h-screen bg-white/80 glass border-r border-[#DFE7F2] transition-[width] duration-300 ${collapsed ? "w-16" : "w-60"}`}
        data-testid="sidebar"
      >
        {brand(collapsed)}
        <Nav items={items} collapsed={collapsed} />
        <button
          onClick={toggle}
          className="m-2 btn-ghost btn-sm"
          data-testid="sidebar-collapse-btn"
          aria-label="Toggle sidebar"
        >
          {collapsed ? (
            <PanelLeftOpen />
          ) : (
            <>
              <PanelLeftClose /> Collapse
            </>
          )}
        </button>
      </aside>
      {mobile && (
        <div
          className="lg:hidden fixed inset-0 z-50 flex"
          data-testid="mobile-sidebar"
        >
          <div
            className="absolute inset-0 bg-[#0F172A]/30 backdrop-blur-sm"
            onClick={() => setMobile(false)}
          />
          <aside className="relative w-64 bg-white flex flex-col fade-up">
            <button
              className="btn-icon absolute right-2 top-4"
              onClick={() => setMobile(false)}
              aria-label="Close menu"
            >
              <X />
            </button>
            {brand(false)}
            <Nav items={items} onNavigate={() => setMobile(false)} />
          </aside>
        </div>
      )}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 sticky top-0 z-30 glass border-b border-[#DFE7F2] flex items-center gap-3 px-4 sm:px-6">
          <button
            className="btn-icon lg:hidden"
            onClick={() => setMobile(true)}
            aria-label="Open menu"
            data-testid="mobile-menu-btn"
          >
            <Menu />
          </button>
          <div className="flex-1 min-w-0">{headerExtra}</div>
          <div className="hidden sm:block text-right min-w-0">
            <p
              className="text-xs font-semibold text-[#0F172A] truncate max-w-[200px]"
              data-testid="header-user-email"
            >
              {user?.email}
            </p>
            <p className="text-[10px] uppercase tracking-wider text-[#64748B]">
              {user?.role?.replace("_", " ")}
            </p>
          </div>
          <button
            className="btn-outline btn-sm"
            onClick={out}
            data-testid="logout-btn"
          >
            <LogOut /> <span className="hidden sm:inline">Sign out</span>
          </button>
        </header>
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
