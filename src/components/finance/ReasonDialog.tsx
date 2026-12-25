import { useState, useEffect } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Loader2, ShieldAlert } from "lucide-react";

interface ReasonDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** Qué se va a hacer, en una línea */
  description?: string;
  /** Texto de ayuda bajo el campo */
  hint?: string;
  confirmLabel?: string;
  /** Etiqueta del campo (por defecto "Motivo") */
  label?: string;
  minLength?: number;
  destructive?: boolean;
  loading?: boolean;
  children?: React.ReactNode;
  onConfirm: (reason: string) => void | Promise<void>;
}

/**
 * Pide un motivo obligatorio antes de una acción sensible
 * (anulaciones, rechazos, descuentos). El motivo queda en la bitácora.
 */
export function ReasonDialog({
  open, onOpenChange, title, description, hint = "El motivo queda registrado en la bitácora de auditoría.",
  confirmLabel = "Enviar solicitud", minLength = 10, destructive, loading, children, onConfirm, label = "Motivo",
}: ReasonDialogProps) {
  const [reason, setReason] = useState("");
  useEffect(() => { if (!open) setReason(""); }, [open]);
  const valid = reason.trim().length >= minLength;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldAlert className="w-5 h-5 text-warning" />
            {title}
          </DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {children}
        <div className="space-y-2">
          <Label htmlFor="reason">{label}</Label>
          <Textarea
            id="reason"
            value={reason}
            onChange={e => setReason(e.target.value)}
            placeholder="Explique qué pasó y por qué es necesario"
            rows={3}
            autoFocus
          />
          <p className="text-xs text-muted-foreground">
            {hint} {!valid && reason.length > 0 && <span className="text-destructive">Mínimo {minLength} caracteres.</span>}
          </p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={loading}>Cancelar</Button>
          <Button variant={destructive ? "destructive" : "default"} disabled={!valid || loading} onClick={() => onConfirm(reason.trim())}>
            {loading && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
