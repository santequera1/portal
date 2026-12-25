import { useEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { Search, Loader2, X } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/services/api";
import type { Student } from "@/types";

interface StudentPickerProps {
  value: Student | null;
  onChange: (s: Student | null) => void;
  placeholder?: string;
  autoFocus?: boolean;
  /** Filtrar por institución (si se omite, busca en todas) */
  organizationId?: number | null;
}

/** Buscador de estudiantes por nombre, apellido, documento o nº de matrícula */
export function StudentPicker({ value, onChange, placeholder = "Buscar por nombre, documento o matrícula…", autoFocus, organizationId }: StudentPickerProps) {
  const [term, setTerm] = useState("");
  const [debounced, setDebounced] = useState("");
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(term.trim()), 250);
    return () => clearTimeout(t);
  }, [term]);

  useEffect(() => {
    const h = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);

  const { data, isFetching } = useQuery({
    queryKey: ["students", "picker", debounced, organizationId],
    queryFn: () => {
      const q = new URLSearchParams({ search: debounced, limit: "10" });
      if (organizationId) q.set("organizationId", String(organizationId));
      return api.get<{ students: Student[] }>(`/students?${q}`);
    },
    enabled: debounced.length >= 2,
  });

  if (value) {
    return (
      <div className="flex items-center gap-3 rounded-lg border bg-muted/30 px-3 py-2">
        <div className="flex-1 min-w-0">
          <p className="font-medium truncate">{value.name} {value.lastName || ""}</p>
          <p className="text-xs text-muted-foreground truncate">
            {value.admissionNo} · {value.numeroIdentificacion || "sin documento"} · {(value as any).class?.name || ""} {(value as any).organization?.name ? `· ${(value as any).organization.name}` : ""}
          </p>
        </div>
        <button type="button" aria-label="Cambiar estudiante" onClick={() => { onChange(null); setTerm(""); }}>
          <X className="w-4 h-4 text-muted-foreground hover:text-foreground" />
        </button>
      </div>
    );
  }

  const students = data?.students || [];
  return (
    <div ref={box} className="relative">
      <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
      <Input
        value={term}
        autoFocus={autoFocus}
        onChange={e => { setTerm(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        placeholder={placeholder}
        className="pl-9"
      />
      {isFetching && <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 animate-spin text-muted-foreground" />}
      {open && debounced.length >= 2 && (
        <div className="absolute z-50 mt-1 w-full rounded-lg border bg-popover shadow-lg max-h-72 overflow-auto">
          {students.length === 0 && !isFetching && <p className="p-3 text-sm text-muted-foreground">Sin resultados</p>}
          {students.map(s => (
            <button
              key={s.id}
              type="button"
              className="w-full text-left px-3 py-2 hover:bg-muted"
              onClick={() => { onChange(s); setOpen(false); }}
            >
              <p className="text-sm font-medium">{s.name} {s.lastName || ""}</p>
              <p className="text-xs text-muted-foreground">
                {s.admissionNo} · {s.numeroIdentificacion || "sin documento"} · {(s as any).class?.name || ""}
              </p>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
