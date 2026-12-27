import { Link, useLocation, useNavigate } from "react-router-dom";
import { ChevronsLeft, ChevronsRight, X, LogOut, UserCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/contexts/AuthContext";
import { usePendingCounts } from "@/hooks/usePendingCounts";
import { ROLE_LABEL } from "@/lib/finance";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { visibleNavGroups, initialsOf, shortName, modKey } from "./navigation";

interface SidebarProps {
  collapsed: boolean;
  onToggle: () => void;
  mobileOpen: boolean;
  onMobileClose: () => void;
}

const isActivePath = (pathname: string, href: string) =>
  href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(href + "/");

/** Muestra el nombre al pasar el mouse cuando el menú está contraído (solo en escritorio). */
function Hint({ show, label, children }: { show: boolean; label: string; children: React.ReactElement }) {
  if (!show) return children;
  return (
    <Tooltip delayDuration={150}>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="right" sideOffset={10} className="hidden lg:block">{label}</TooltipContent>
    </Tooltip>
  );
}

export function Sidebar({ collapsed, onToggle, mobileOpen, onMobileClose }: SidebarProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const { byHref } = usePendingCounts(user?.role);
  const groups = visibleNavGroups(user?.role);
  const roleLabel = ROLE_LABEL[user?.role || ""] || user?.role || "";

  const handleLogout = () => {
    onMobileClose();
    logout();
    navigate("/login");
  };

  // En el celular el menú siempre se ve completo; "contraído" solo aplica en escritorio
  const c = collapsed;

  return (
    <>
      <div
        className={cn(
          "fixed inset-0 z-40 bg-black/50 transition-opacity duration-300 lg:hidden",
          mobileOpen ? "opacity-100" : "pointer-events-none opacity-0"
        )}
        onClick={onMobileClose}
      />

      <aside
        aria-label="Menú principal"
        className={cn(
          "fixed left-0 top-0 z-50 flex h-[100dvh] flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground",
          "w-[264px] transition-transform duration-300 ease-out",
          "lg:translate-x-0 lg:transition-[width] lg:duration-300",
          c ? "lg:w-[76px]" : "lg:w-[264px]",
          mobileOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"
        )}
      >
        {/* Logo */}
        <div className="flex h-16 shrink-0 items-center gap-2 border-b border-white/10 px-4">
          <Link to="/" onClick={onMobileClose} className={cn("flex min-w-0 flex-1 items-center", c && "lg:justify-center")} aria-label="Inicio">
            <img src="/logo-horizontal.png" alt="Minerva y Fundisalud" className={cn("h-10 object-contain", c && "lg:hidden")} />
            {c && <img src="/logo-login.png" alt="" className="hidden h-10 w-10 object-contain lg:block" />}
          </Link>
          <button
            onClick={onMobileClose}
            className="grid h-8 w-8 place-items-center rounded-lg text-white/70 transition-colors hover:bg-white/10 hover:text-white lg:hidden"
            aria-label="Cerrar menú"
          >
            <X className="h-5 w-5" />
          </button>
          {!c && (
            <Tooltip delayDuration={300}>
              <TooltipTrigger asChild>
                <button
                  onClick={onToggle}
                  className="hidden h-8 w-8 place-items-center rounded-lg text-white/60 transition-colors hover:bg-white/10 hover:text-white lg:grid"
                  aria-label="Contraer menú"
                >
                  <ChevronsLeft className="h-[18px] w-[18px]" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="right" sideOffset={8}>Contraer menú <span className="ml-1 text-muted-foreground">{modKey} B</span></TooltipContent>
            </Tooltip>
          )}
        </div>

        {/* Navegación */}
        <nav className="flex-1 overflow-y-auto overflow-x-hidden px-3 pb-3 scrollbar-thin">
          {groups.map((group, gi) => (
            <div key={group.label ?? "inicio"} className={cn(gi === 0 ? "pt-3" : "pt-4")}>
              {group.label && (
                <>
                  <p className={cn("px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-white/45", c && "lg:hidden")}>
                    {group.label}
                  </p>
                  {c && <div className="mx-3 mb-2 hidden h-px bg-white/10 lg:block" />}
                </>
              )}
              <ul className="space-y-0.5">
                {group.items.map(item => {
                  const active = isActivePath(location.pathname, item.href);
                  const Icon = item.icon;
                  const count = byHref[item.href] || 0;
                  return (
                    <li key={item.href}>
                      <Hint show={c} label={count ? `${item.title} · ${count} pendiente${count === 1 ? "" : "s"}` : item.title}>
                        <Link
                          to={item.href}
                          onClick={onMobileClose}
                          aria-current={active ? "page" : undefined}
                          className={cn(
                            "group relative flex h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
                            active ? "bg-white/[0.12] text-white" : "text-white/75 hover:bg-white/[0.06] hover:text-white",
                            c && "lg:justify-center lg:px-0"
                          )}
                        >
                          {active && <span className="absolute inset-y-2 left-0 w-[3px] rounded-r-full bg-accent" />}
                          <span className="relative shrink-0">
                            <Icon className={cn("h-5 w-5", active ? "text-accent" : "text-white/70 group-hover:text-white")} />
                            {c && count > 0 && <span className="absolute -right-1 -top-1 hidden h-2.5 w-2.5 rounded-full bg-accent ring-2 ring-sidebar lg:block" />}
                          </span>
                          <span className={cn("flex-1 truncate", c && "lg:hidden")}>{item.title}</span>
                          {count > 0 && (
                            <span className={cn("grid h-5 min-w-[22px] place-items-center rounded-full bg-accent px-1.5 text-[11px] font-bold text-white", c && "lg:hidden")}>
                              {count > 99 ? "99+" : count}
                            </span>
                          )}
                        </Link>
                      </Hint>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        {/* Cuenta: ir al perfil y salir */}
        <div className="shrink-0 border-t border-white/10 p-3">
          <div className={cn(c && "lg:hidden")}>
            <div className="flex items-center gap-3 px-1 py-1">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-accent text-sm font-bold text-white">{initialsOf(user?.name)}</span>
              <span className="min-w-0 leading-tight">
                <span className="block truncate text-sm font-semibold text-white">{shortName(user?.name)}</span>
                <span className="block truncate text-xs text-white/60">{roleLabel}</span>
              </span>
            </div>
            <div className="mt-2.5 grid grid-cols-2 gap-2">
              <Link
                to="/perfil"
                onClick={onMobileClose}
                aria-current={isActivePath(location.pathname, "/perfil") ? "page" : undefined}
                className={cn(
                  "flex h-9 items-center justify-center gap-2 rounded-lg text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
                  isActivePath(location.pathname, "/perfil") ? "bg-white/[0.16] text-white" : "bg-white/[0.07] text-white/85 hover:bg-white/[0.14] hover:text-white"
                )}
              >
                <UserCircle className="h-4 w-4" />
                Mi perfil
              </Link>
              <button
                type="button"
                onClick={handleLogout}
                className="flex h-9 items-center justify-center gap-2 rounded-lg bg-white/[0.07] text-sm font-medium text-white/85 transition-colors hover:bg-destructive hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
              >
                <LogOut className="h-4 w-4" />
                Salir
              </button>
            </div>
          </div>

          {/* Contraído (escritorio): solo íconos */}
          {c && (
            <div className="hidden flex-col items-center gap-1.5 lg:flex">
              <Hint show label={`Mi perfil · ${shortName(user?.name)}`}>
                <Link to="/perfil" className="grid h-10 w-10 place-items-center rounded-full bg-accent text-sm font-bold text-white transition-transform hover:scale-105" aria-label="Mi perfil">
                  {initialsOf(user?.name)}
                </Link>
              </Hint>
              <Hint show label="Salir">
                <button onClick={handleLogout} className="grid h-10 w-10 place-items-center rounded-lg text-white/70 transition-colors hover:bg-destructive hover:text-white" aria-label="Salir">
                  <LogOut className="h-5 w-5" />
                </button>
              </Hint>
              <Hint show label={`Expandir menú · ${modKey} B`}>
                <button onClick={onToggle} className="grid h-10 w-10 place-items-center rounded-lg text-white/60 transition-colors hover:bg-white/10 hover:text-white" aria-label="Expandir menú">
                  <ChevronsRight className="h-5 w-5" />
                </button>
              </Hint>
            </div>
          )}
        </div>
      </aside>
    </>
  );
}
