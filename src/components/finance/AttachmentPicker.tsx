import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Paperclip, X, Loader2, AlertTriangle, FileText, Image as ImageIcon } from "lucide-react";
import { uploadAttachment, openAttachment } from "@/hooks/useFinanceOps";
import type { Attachment } from "@/types";

interface AttachmentPickerProps {
  /** PAYMENT | CLAIM | TRANSACTION | APPROVAL */
  entityType: string;
  value: Attachment[];
  onChange: (value: Attachment[]) => void;
  label?: string;
  disabled?: boolean;
}

/**
 * Sube soportes (foto de la transferencia, consignación, recibo en papel) ANTES de crear el registro.
 * El servidor avisa si el mismo archivo ya se usó como soporte de otro pago.
 */
export function AttachmentPicker({ entityType, value, onChange, label = "Adjuntar soporte", disabled }: AttachmentPickerProps) {
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    setUploading(true);
    setError(null);
    try {
      const added: Attachment[] = [];
      for (const f of Array.from(files)) added.push(await uploadAttachment(f, entityType, 0));
      onChange([...value, ...added]);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setUploading(false);
      if (input.current) input.current.value = "";
    }
  };

  return (
    <div className="space-y-2">
      <input ref={input} type="file" accept="image/*,application/pdf" multiple hidden onChange={e => onFiles(e.target.files)} />
      <Button type="button" variant="outline" size="sm" disabled={disabled || uploading} onClick={() => input.current?.click()}>
        {uploading ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Paperclip className="w-4 h-4 mr-2" />}
        {label}
      </Button>
      {error && <p className="text-xs text-destructive">{error}</p>}
      {value.map(a => (
        <div key={a.id} className="rounded-md border px-3 py-2 text-sm">
          <div className="flex items-center gap-2">
            {a.mimeType.startsWith("image/") ? <ImageIcon className="w-4 h-4 text-muted-foreground" /> : <FileText className="w-4 h-4 text-muted-foreground" />}
            <button type="button" className="truncate flex-1 text-left hover:underline" onClick={() => openAttachment(a.id)}>
              {a.fileName}
            </button>
            <span className="text-xs text-muted-foreground">{Math.ceil(a.size / 1024)} KB</span>
            {!disabled && (
              <button type="button" aria-label="Quitar" onClick={() => onChange(value.filter(x => x.id !== a.id))}>
                <X className="w-4 h-4 text-muted-foreground hover:text-foreground" />
              </button>
            )}
          </div>
          {a.duplicateWarning && (
            <p className="mt-1 flex items-start gap-1 text-xs text-destructive">
              <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
              {a.duplicateWarning}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}
