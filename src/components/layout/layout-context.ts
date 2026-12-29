import { createContext, useContext } from "react";

interface LayoutActions {
  /** Abre la búsqueda (la misma de Ctrl+K) */
  openSearch: () => void;
}

export const LayoutContext = createContext<LayoutActions>({ openSearch: () => {} });

export const useLayout = () => useContext(LayoutContext);
