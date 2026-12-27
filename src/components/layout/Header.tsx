import { Bell, Search, ChevronDown, ChevronRight, Menu, LogOut, UserCircle, CheckCircle2, Command } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { useAuth } from "@/contexts/AuthContext";
import { useOrganization } from "@/contexts/OrganizationContext";
import { usePendingCounts } from "@/hooks/usePendingCounts";
import { ROLE_LABEL } from "@/lib/finance";
import { cn } from "@/lib/utils";
import { displayName, initialsOf, shortName, modKey } from "./navigation";

interface HeaderProps {
  onMenuClick: () => void;
  onOpenSearch: () => void;
}

/** Institución que se está viendo. Con dos o tres es un selector de un clic; con más, una lista. */
function OrgSwitch() {
  const { organizations, selectedOrgId, setSelectedOrgId } = useOrganization();
  if (organizations.length === 0) return null;

  if (organizations.length > 3) {
    return (
      <Select value={selectedOrgId ? String(selectedOrgId) : ""} onValueChange={v => setSelectedOrgId(v ? parseInt(v) : null)}>
        <SelectTrigger className="h-10 w-[170px] rounded-xl text-sm" aria-label="Institución">
          <SelectValue placeholder="Institución" />
        </SelectTrigger>
        <SelectContent>
          {organizations.map(org => (
            <SelectItem key={org.id} value={String(org.id)}>{org.name}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }

  return (
    <div role="radiogroup" aria-label="Institución que está viendo" className="flex shrink-0 items-center rounded-xl bg-muted p-1">
      {organizations.map(org => {
        const active = org.id === selectedOrgId;
        return (
          <button
            key={org.id}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={org.name}
            title={active ? `Está viendo ${org.name}` : `Cambiar a ${org.name}`}
            onClick={() => setSelectedOrgId(org.id)}
            className={cn(
              "relative h-8 rounded-lg px-2.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-3.5",
              active ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:bg-card hover:text-foreground"
            )}
          >
            <span className="sm:hidden">{org.name.charAt(0)}</span>
            <span className="hidden sm:inline">{org.name}</span>
          </button>
        );
      })}
    </div>
  );
}

function PendingBell() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { items, total } = usePendingCounts(user?.role);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative h-10 w-10 shrink-0 rounded-xl hover:bg-muted hover:text-foreground data-[state=open]:bg-muted"
          aria-label={total ? `${total} pendientes` : "Sin pendientes"}
        >
          <Bell className="h-5 w-5" />
          {total > 0 && (
            <span className="absolute right-1 top-1 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-destructive px-1 text-[10px] font-bold leading-none text-destructive-foreground ring-2 ring-card">
              {total > 99 ? "99+" : total}
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[320px] overflow-hidden p-0">
        <div className="border-b border-border px-4 py-3">
          <p className="text-sm font-semibold text-foreground">Pendientes</p>
          <p className="text-xs text-muted-foreground">Lo que espera una acción suya. Se revisa cada minuto.</p>
        </div>
        {items.length === 0 ? (
          <div className="px-4 py-8 text-center">
            <CheckCircle2 className="mx-auto mb-2 h-7 w-7 text-success" />
            <p className="text-sm font-medium text-foreground">Nada pendiente por ahora</p>
          </div>
        ) : (
          <div className="p-1.5">
            {items.map(it => (
              <DropdownMenuItem key={it.key} onClick={() => navigate(it.href)} className="cursor-pointer gap-3 rounded-lg px-2.5 py-2.5">
                <span className="grid h-9 min-w-[36px] place-items-center rounded-lg bg-accent/10 px-2 text-sm font-bold text-accent">{it.count}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-foreground">{it.title}</span>
                  <span className="block truncate text-xs text-muted-foreground">{it.detail}</span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
              </DropdownMenuItem>
            ))}
          </div>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function Header({ onMenuClick, onOpenSearch }: HeaderProps) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const roleLabel = ROLE_LABEL[user?.role || ""] || user?.role || "";

  const handleLogout = () => {
    logout();
    navigate("/login");
  };

  return (
    <header className="sticky top-0 z-30 flex h-16 max-w-full items-center gap-2 border-b border-border bg-card/90 px-2 backdrop-blur supports-[backdrop-filter]:bg-card/75 sm:gap-3 sm:px-4 lg:px-6">
      <Button variant="ghost" size="icon" className="h-10 w-10 shrink-0 rounded-xl hover:bg-muted hover:text-foreground lg:hidden" onClick={onMenuClick} aria-label="Abrir menú">
        <Menu className="h-5 w-5" />
      </Button>

      {/* Búsqueda: abre la paleta Ctrl+K */}
      <button
        type="button"
        onClick={onOpenSearch}
        className="group hidden h-10 w-full max-w-md items-center gap-3 rounded-xl border border-border bg-background px-3 text-left text-sm text-muted-foreground transition-colors hover:border-primary/25 hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:flex"
      >
        <Search className="h-4 w-4 shrink-0 transition-colors group-hover:text-primary" />
        <span className="flex-1 truncate">Buscar estudiante o ir a…</span>
        <kbd className="inline-flex h-6 items-center gap-1 rounded-md border border-border bg-card px-1.5 font-sans text-[11px] font-semibold text-muted-foreground">
          {modKey} K
        </kbd>
      </button>
      <Button variant="ghost" size="icon" className="h-10 w-10 shrink-0 rounded-xl hover:bg-muted hover:text-foreground md:hidden" onClick={onOpenSearch} aria-label="Buscar">
        <Search className="h-5 w-5" />
      </Button>

      <div className="flex-1" />

      <OrgSwitch />
      <PendingBell />

      <div className="hidden h-8 w-px bg-border sm:block" />

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="flex shrink-0 items-center gap-2.5 rounded-xl p-1 transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:pr-2"
            aria-label="Mi cuenta"
          >
            <Avatar className="h-9 w-9">
              <AvatarFallback className="bg-primary text-sm font-semibold text-primary-foreground">{initialsOf(user?.name)}</AvatarFallback>
            </Avatar>
            <span className="hidden min-w-0 text-left leading-tight lg:block">
              <span className="block max-w-[170px] truncate text-sm font-semibold text-foreground">{shortName(user?.name)}</span>
              <span className="block max-w-[170px] truncate text-xs text-muted-foreground">{roleLabel}</span>
            </span>
            <ChevronDown className="hidden h-4 w-4 text-muted-foreground lg:block" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          <div className="px-2.5 py-2">
            <p className="truncate text-sm font-semibold text-foreground">{displayName(user?.name)}</p>
            <p className="truncate text-xs text-muted-foreground">{user?.email}</p>
            <p className="mt-1.5 inline-flex rounded-md bg-primary/[0.08] px-1.5 py-0.5 text-[11px] font-semibold text-primary">{roleLabel}</p>
          </div>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => navigate("/perfil")} className="cursor-pointer">
            <UserCircle className="mr-2 h-4 w-4" />
            Mi perfil y contraseña
          </DropdownMenuItem>
          <DropdownMenuItem onClick={onOpenSearch} className="cursor-pointer">
            <Command className="mr-2 h-4 w-4" />
            Buscar y atajos
            <DropdownMenuShortcut>{modKey} K</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={handleLogout} className="cursor-pointer text-destructive focus:bg-destructive/10 focus:text-destructive">
            <LogOut className="mr-2 h-4 w-4" />
            Cerrar sesión
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
  );
}
