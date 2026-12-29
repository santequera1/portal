import { useCallback, useEffect, useMemo, useState } from "react";
import { Sidebar } from "./Sidebar";
import { Header } from "./Header";
import { CommandPalette } from "./CommandPalette";
import { LayoutContext } from "./layout-context";
import { cn } from "@/lib/utils";

interface MainLayoutProps {
  children: React.ReactNode;
}

const COLLAPSED_KEY = "portal_menu_contraido";

export function MainLayout({ children }: MainLayoutProps) {
  // Cada página monta su propio MainLayout: el estado del menú se guarda para no perderlo al navegar
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => localStorage.getItem(COLLAPSED_KEY) === "1");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed(prev => {
      const next = !prev;
      localStorage.setItem(COLLAPSED_KEY, next ? "1" : "0");
      return next;
    });
  }, []);

  // Atajos: Ctrl/⌘+K abre la búsqueda, Ctrl/⌘+B contrae o expande el menú
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      const key = e.key.toLowerCase();
      if (key === "k") {
        // No se abre encima de otra ventana (un formulario abierto, por ejemplo)
        const otherDialog = document.querySelector('[role="dialog"][data-state="open"]:not([data-palette])');
        if (otherDialog && !paletteOpen) return;
        e.preventDefault();
        setPaletteOpen(o => !o);
      } else if (key === "b") {
        if ((e.target as HTMLElement | null)?.isContentEditable) return;
        e.preventDefault();
        toggleSidebar();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [paletteOpen, toggleSidebar]);

  const layoutActions = useMemo(() => ({ openSearch: () => setPaletteOpen(true) }), []);

  return (
    <LayoutContext.Provider value={layoutActions}>
    <div className="min-h-screen bg-background">
      <Sidebar
        collapsed={sidebarCollapsed}
        onToggle={toggleSidebar}
        mobileOpen={mobileMenuOpen}
        onMobileClose={() => setMobileMenuOpen(false)}
      />

      <div className={cn("min-w-0 transition-[margin] duration-300", sidebarCollapsed ? "lg:ml-[76px]" : "lg:ml-[264px]")}>
        <Header onMenuClick={() => setMobileMenuOpen(true)} onOpenSearch={() => setPaletteOpen(true)} />
        <main className="p-4 lg:p-6">{children}</main>
      </div>

      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        sidebarCollapsed={sidebarCollapsed}
        onToggleSidebar={toggleSidebar}
      />
    </div>
    </LayoutContext.Provider>
  );
}
