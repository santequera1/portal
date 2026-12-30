import { MapPin } from "lucide-react";
import { cn } from "@/lib/utils";

interface SedeFilterProps {
  sedes: Array<{ id: number; name: string }>;
  /** null = todas */
  value: number | null;
  onChange: (id: number | null) => void;
  className?: string;
}

/** "Sede: Todas · Olaya · Arjona". No se muestra si la institución no tiene sedes. */
export function SedeFilter({ sedes, value, onChange, className }: SedeFilterProps) {
  if (sedes.length === 0) return null;
  const options: Array<{ id: number | null; label: string }> = [
    { id: null, label: "Todas" },
    ...sedes.map(s => ({ id: s.id, label: s.name.replace(/^Sede\s+/i, "") })),
  ];
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <span className="flex items-center gap-1 text-sm text-muted-foreground"><MapPin className="h-4 w-4" />Sede</span>
      <div role="radiogroup" aria-label="Sede" className="inline-flex rounded-lg border bg-muted/40 p-0.5">
        {options.map(o => {
          const active = o.id === value;
          return (
            <button
              key={o.id ?? "all"}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onChange(o.id)}
              className={cn(
                "rounded-md px-3 py-1 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                active ? "bg-background font-medium text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {o.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
