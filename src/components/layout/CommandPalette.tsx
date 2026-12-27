import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Command as Cmd } from "cmdk";
import {
  Search,
  ClipboardCheck,
  UserPlus,
  Wallet,
  Building2,
  UserCircle,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  GraduationCap,
  Loader2,
  CornerDownLeft,
} from "lucide-react";
import { api } from "@/services/api";
import { can } from "@/lib/finance";
import { cn } from "@/lib/utils";
import { useAuth } from "@/contexts/AuthContext";
import { useOrganization } from "@/contexts/OrganizationContext";
import { visibleNavGroups, modKey } from "./navigation";

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
}

interface PaletteItem {
  id: string;
  title: string;
  detail?: string;
  icon: React.ElementType;
  keywords?: string[];
  shortcut?: string;
  /** Sección del menú, a la derecha (solo en "Ir a") */
  section?: string;
  run: () => void;
}

interface PaletteGroup {
  label: string;
  items: PaletteItem[];
}

interface SearchHit {
  id: number;
  name: string;
  type: string;
  detail: string;
}


const norm = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** 0 = no coincide; más alto = mejor coincidencia */
function rank(item: PaletteItem, words: string[]) {
  const title = norm(item.title);
  const hay = norm([item.title, item.detail || "", ...(item.keywords || [])].join(" "));
  if (!words.every(w => hay.includes(w))) return 0;
  const q = words.join(" ");
  if (title.startsWith(q)) return 3;
  if (title.includes(q)) return 2;
  return 1;
}

function useDebounced<T>(value: T, ms: number) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

function Kbd({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <kbd className={cn("inline-flex h-5 min-w-[20px] items-center justify-center rounded border border-border bg-muted px-1.5 font-sans text-[11px] font-medium text-muted-foreground", className)}>
      {children}
    </kbd>
  );
}

export function CommandPalette({ open, onOpenChange, sidebarCollapsed, onToggleSidebar }: CommandPaletteProps) {
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const { organizations, selectedOrgId, setSelectedOrgId } = useOrganization();
  const role = user?.role;

  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("");

  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);

  // Estudiantes: se buscan en el servidor (respeta lo que cada cargo puede ver)
  const canSearch = can(role, "STUDENTS_VIEW");
  const debounced = useDebounced(query.trim(), 250);
  const searching = canSearch && debounced.length >= 2;
  const { data: hits = [], isFetching } = useQuery({
    queryKey: ["palette-search", debounced],
    queryFn: () => api.get<SearchHit[]>(`/search?type=STUDENT&q=${encodeURIComponent(debounced)}`),
    enabled: open && searching,
    staleTime: 30_000,
  });

  const go = (href: string) => () => {
    onOpenChange(false);
    navigate(href);
  };

  const groups = useMemo<PaletteGroup[]>(() => {
    const actions: PaletteItem[] = [];
    if (can(role, "ENROLL")) actions.push({ id: "a-matricular", title: "Matricular un estudiante", detail: "Abre el asistente de matrícula", icon: ClipboardCheck, keywords: ["matricula", "inscribir", "periodo"], run: go("/matriculas?accion=matricular") });
    if (can(role, "STUDENTS_EDIT")) actions.push({ id: "a-nuevo", title: "Registrar un estudiante nuevo", detail: "Nueva admisión", icon: UserPlus, keywords: ["crear", "agregar", "admision", "alumno"], run: go("/estudiantes?accion=nuevo") });
    if (can(role, "FIN_COLLECT")) actions.push({ id: "a-cobrar", title: "Cobrar en caja", detail: "Registrar un pago con recibo", icon: Wallet, keywords: ["pago", "recibo", "cuota", "abrir caja"], run: go("/caja") });

    const pages: PaletteItem[] = visibleNavGroups(role).flatMap(g =>
      g.items.map(item => ({ id: `p-${item.href}`, title: item.title, section: g.label && g.label !== item.title ? g.label : undefined, icon: item.icon, keywords: [...(item.keywords || []), g.label || ""], run: go(item.href) }))
    );

    const orgs: PaletteItem[] = organizations
      .filter(o => o.id !== selectedOrgId)
      .map(o => ({
        id: `o-${o.id}`,
        title: `Cambiar a ${o.name}`,
        detail: "Las listas y reportes muestran esta institución",
        icon: Building2,
        keywords: ["institucion", "entidad", o.code],
        run: () => {
          setSelectedOrgId(o.id);
          onOpenChange(false);
        },
      }));

    const account: PaletteItem[] = [
      { id: "c-perfil", title: "Mi perfil", detail: "Datos y contraseña", icon: UserCircle, keywords: ["cuenta", "contraseña", "clave", "password"], run: go("/perfil") },
      {
        id: "c-menu",
        title: sidebarCollapsed ? "Expandir el menú lateral" : "Contraer el menú lateral",
        icon: sidebarCollapsed ? PanelLeftOpen : PanelLeftClose,
        keywords: ["sidebar", "menu", "barra"],
        shortcut: `${modKey} B`,
        run: () => {
          onToggleSidebar();
          onOpenChange(false);
        },
      },
      {
        id: "c-salir",
        title: "Cerrar sesión",
        icon: LogOut,
        keywords: ["salir", "logout"],
        run: () => {
          onOpenChange(false);
          logout();
          navigate("/login");
        },
      },
    ];

    return [
      { label: "Acciones", items: actions },
      { label: "Ir a", items: pages },
      { label: "Institución", items: orgs },
      { label: "Cuenta", items: account },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [role, organizations, selectedOrgId, sidebarCollapsed]);

  const words = norm(query.trim()).split(/\s+/).filter(Boolean);
  const filtered: PaletteGroup[] = words.length
    ? groups
        .map(g => ({
          ...g,
          items: g.items
            .map(item => ({ item, r: rank(item, words) }))
            .filter(x => x.r > 0)
            .sort((a, b) => b.r - a.r)
            .map(x => x.item),
        }))
        .filter(g => g.items.length)
    : groups.filter(g => g.items.length);

  const studentItems: PaletteItem[] = searching && debounced === query.trim()
    ? hits.map(h => ({ id: `s-${h.id}`, title: h.name, detail: h.detail.replace(/\s+-\s*$/, ""), icon: GraduationCap, run: go(`/estudiantes/${h.id}`) }))
    : [];

  const allGroups: PaletteGroup[] = studentItems.length ? [{ label: "Estudiantes", items: studentItems }, ...filtered] : filtered;
  const firstId = allGroups[0]?.items[0]?.id || "";
  const ids = allGroups.flatMap(g => g.items.map(i => i.id)).join("|");

  // Al cambiar los resultados se marca el primero, para que Enter abra lo más probable
  useEffect(() => {
    setSelected(firstId);
  }, [ids, firstId]);

  const pending = searching && (isFetching || debounced !== query.trim());

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-[hsl(230_60%_12%/0.45)] backdrop-blur-[2px] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          className="fixed left-1/2 top-[10vh] z-50 w-[calc(100%-1.5rem)] max-w-[640px] -translate-x-1/2 overflow-hidden rounded-2xl border border-border bg-card shadow-2xl outline-none data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-[0.98] data-[state=open]:zoom-in-[0.98] motion-reduce:animate-none"
          aria-describedby={undefined}
          data-palette=""
        >
          <DialogPrimitive.Title className="sr-only">Buscar en el portal</DialogPrimitive.Title>
          <Cmd shouldFilter={false} value={selected} onValueChange={setSelected} loop label="Buscar en el portal">
            <div className="flex items-center gap-3 border-b border-border px-4">
              {pending ? <Loader2 className="h-5 w-5 shrink-0 animate-spin text-muted-foreground" /> : <Search className="h-5 w-5 shrink-0 text-muted-foreground" />}
              <Cmd.Input
                value={query}
                onValueChange={setQuery}
                placeholder={canSearch ? "Buscar un estudiante o ir a una página…" : "Ir a una página o acción…"}
                className="h-14 w-full bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground"
              />
              <Kbd className="hidden sm:inline-flex">Esc</Kbd>
            </div>

            <Cmd.List className="max-h-[min(60vh,460px)] overflow-y-auto overscroll-contain p-2 scrollbar-thin">
              {allGroups.length === 0 && !pending && (
                <div className="px-4 py-10 text-center">
                  <p className="text-sm font-medium text-foreground">Nada coincide con “{query.trim()}”.</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {canSearch ? "Para estudiantes escriba al menos 2 letras del nombre, apellido o documento." : "Pruebe con otra palabra."}
                  </p>
                </div>
              )}
              {allGroups.map(group => (
                <Cmd.Group
                  key={group.label}
                  heading={group.label}
                  className="mb-1 [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-[0.12em] [&_[cmdk-group-heading]]:text-muted-foreground"
                >
                  {group.items.map(item => {
                    const Icon = item.icon;
                    return (
                      <Cmd.Item
                        key={item.id}
                        value={item.id}
                        onSelect={item.run}
                        className="group relative flex cursor-pointer select-none items-center gap-3 rounded-lg px-3 py-2 text-sm text-foreground outline-none data-[selected=true]:bg-primary/[0.06]"
                      >
                        <span className="absolute inset-y-2 left-0 w-[3px] rounded-r-full bg-accent opacity-0 group-data-[selected=true]:opacity-100" />
                        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground transition-colors group-data-[selected=true]:bg-primary group-data-[selected=true]:text-primary-foreground">
                          <Icon className="h-4 w-4" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium">{item.title}</span>
                          {item.detail && <span className="block truncate text-xs text-muted-foreground">{item.detail}</span>}
                        </span>
                        {item.section && <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">{item.section}</span>}
                        {item.shortcut && <Kbd className="hidden sm:inline-flex">{item.shortcut}</Kbd>}
                        <CornerDownLeft className="h-4 w-4 shrink-0 text-muted-foreground opacity-0 group-data-[selected=true]:opacity-100" />
                      </Cmd.Item>
                    );
                  })}
                </Cmd.Group>
              ))}
            </Cmd.List>

            <div className="hidden items-center justify-between gap-4 border-t border-border bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground sm:flex">
              <div className="flex items-center gap-4">
                <span className="flex items-center gap-1.5"><Kbd>↑</Kbd><Kbd>↓</Kbd> moverse</span>
                <span className="flex items-center gap-1.5"><Kbd>Enter</Kbd> abrir</span>
                <span className="flex items-center gap-1.5"><Kbd>Esc</Kbd> cerrar</span>
              </div>
              <span className="flex items-center gap-1.5"><Kbd>{modKey} K</Kbd> abre esta búsqueda desde cualquier pantalla</span>
            </div>
          </Cmd>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
