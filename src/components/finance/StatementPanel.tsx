import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { useStatement, useCertificates, useIssueCertificate } from "@/hooks/useFinanceOps";
import {
  formatCOP, formatDate, formatDateTime, orgHeader, verificationUrl, qrSvg, escapeHtml, openPrintWindow, printHtml,
} from "@/lib/finance";
import type { Certificate } from "@/types";
import { FileCheck2, FileText, Loader2, Printer, ShieldCheck } from "lucide-react";

interface SnapshotFee { id: number; concept: string; installment?: number | null; dueDate: string; amount: number; paid: number; balance: number; status: string }
interface Snapshot {
  student: { name: string; document?: string; admissionNo?: string; class?: string; section?: string; organization?: string };
  totals: { charged: number; discounts: number; paid: number; balance: number; dueToDate: number; notYetDue: number; credit: number };
  fees: SnapshotFee[];
  asOf: string;
}

const STATUS_TXT: Record<string, string> = { PAID: "Pagada", PARTIAL: "Abono", PENDING: "Pendiente", OVERDUE: "Vencida", VOIDED: "Anulada" };

const CSS = `
  .doc { padding: 6mm 4mm; }
  .head { display:flex; align-items:center; gap:14px; background: linear-gradient(135deg,#1565C0,#1E88E5); color:#fff; padding:12px 16px; border-radius:6px; }
  .head img { height: 34px; }
  .head .t { flex:1; }
  .head .n { font-size:15px; font-weight:800; letter-spacing:1.5px; }
  .head .s { font-size:9px; opacity:.85; }
  .num { background:#F9A825; color:#1565C0; font-family:'Courier New',monospace; font-weight:800; padding:4px 12px; border-radius:12px; font-size:12px; }
  h1 { font-size:18px; text-align:center; margin:18px 0 6px; letter-spacing:2px; }
  .sub { text-align:center; font-size:11px; color:#555; margin-bottom:14px; }
  .box { border:1px solid #ddd; border-radius:6px; padding:10px 12px; font-size:12px; margin-bottom:12px; line-height:1.6; }
  .grid { display:grid; grid-template-columns: 130px 1fr; gap:2px 10px; font-size:11px; }
  .lbl { color:#666; }
  .tot { display:flex; gap:8px; margin:10px 0; }
  .tot div { flex:1; border:1px solid #ddd; border-radius:6px; padding:6px 8px; font-size:10px; }
  .tot b { display:block; font-size:13px; font-family:'Courier New',monospace; }
  .foot { display:flex; align-items:flex-end; justify-content:space-between; margin-top:28px; gap:20px; }
  .sig { flex:1; text-align:center; font-size:10px; color:#444; }
  .sig .line { border-top:1px solid #333; margin-bottom:4px; margin-top:40px; }
  .qr { text-align:center; font-size:8px; color:#555; width:120px; }
  .qr svg { width:96px; height:96px; }
  .ok { color:#1b7f3b; } .bad { color:#c62828; }
`;

async function printCertificate(cert: Certificate, win: Window | null) {
  const snap = cert.snapshot as Snapshot;
  const org = orgHeader(snap.student.organization);
  const url = verificationUrl(cert.verificationCode);
  const qr = await qrSvg(url, 96);
  const isPys = cert.type === "PAZ_Y_SALVO";
  const t = snap.totals;
  const issued = formatDate(cert.createdAt, { year: "numeric", month: "long", day: "numeric" });

  const studentBox = `
    <div class="box grid">
      <span class="lbl">Estudiante</span><b>${escapeHtml(snap.student.name)}</b>
      <span class="lbl">Documento</span><span>${escapeHtml(snap.student.document || "—")}</span>
      <span class="lbl">Matrícula Nº</span><span>${escapeHtml(snap.student.admissionNo || "—")}</span>
      <span class="lbl">Curso / Programa</span><span>${escapeHtml([snap.student.class, snap.student.section].filter(Boolean).join(" · ") || "—")}</span>
    </div>`;

  const feeRows = snap.fees.map(f => `
    <tr>
      <td>${escapeHtml(f.concept)}${f.installment ? ` #${f.installment}` : ""}</td>
      <td>${escapeHtml(formatDate(f.dueDate))}</td>
      <td class="num">${formatCOP(f.amount)}</td>
      <td class="num">${formatCOP(f.paid)}</td>
      <td class="num">${formatCOP(f.balance)}</td>
      <td>${escapeHtml(STATUS_TXT[f.status] || f.status)}</td>
    </tr>`).join("");

  const body = isPys
    ? `
      <h1>PAZ Y SALVO</h1>
      <div class="sub">${cert.scope === "TOTAL" ? "Por todo concepto" : `Por obligaciones vencidas a ${escapeHtml(issued)}`}</div>
      ${studentBox}
      <div class="box">
        La institución <b>${escapeHtml(org.name)}</b> certifica que el(la) estudiante
        <b>${escapeHtml(snap.student.name)}</b> se encuentra a <b>PAZ Y SALVO</b>
        ${cert.scope === "TOTAL"
          ? "por todo concepto con la institución"
          : "con las obligaciones financieras vencidas a la fecha de expedición"}.
        ${cert.scope !== "TOTAL" && t.notYetDue > 0 ? `<br><span class="lbl">Cuotas aún no vencidas: ${formatCOP(t.notYetDue)}.</span>` : ""}
        <br>Se expide el ${escapeHtml(issued)}.
      </div>`
    : `
      <h1>ESTADO DE CUENTA</h1>
      <div class="sub">Corte: ${escapeHtml(formatDateTime(snap.asOf))}</div>
      ${studentBox}
      <div class="tot">
        <div>Total cobrado<b>${formatCOP(t.charged)}</b></div>
        <div>Descuentos<b>${formatCOP(t.discounts)}</b></div>
        <div>Pagado<b class="ok">${formatCOP(t.paid)}</b></div>
        <div>Saldo total<b class="${t.balance > 0 ? "bad" : "ok"}">${formatCOP(t.balance)}</b></div>
        <div>Vencido a la fecha<b class="${t.dueToDate > 0 ? "bad" : "ok"}">${formatCOP(t.dueToDate)}</b></div>
        <div>Saldo a favor<b>${formatCOP(t.credit)}</b></div>
      </div>
      <table>
        <thead><tr><th>Concepto</th><th>Vence</th><th class="num">Valor</th><th class="num">Pagado</th><th class="num">Saldo</th><th>Estado</th></tr></thead>
        <tbody>${feeRows || `<tr><td colspan="6" class="muted">Sin cuotas</td></tr>`}</tbody>
      </table>`;

  const html = `
    <div class="doc">
      <div class="head">
        <img src="${window.location.origin}/logo-horizontal.png" alt="">
        <div class="t">
          <div class="n">${escapeHtml(org.name.toUpperCase())}</div>
          ${org.subtitle ? `<div class="s">${escapeHtml(org.subtitle)}</div>` : ""}
          <div class="s">${escapeHtml(org.city)} · ${escapeHtml(org.licenses)}</div>
        </div>
        <div class="num">${escapeHtml(cert.number)}</div>
      </div>
      ${body}
      <div class="foot">
        <div class="sig"><div class="line"></div>Firma autorizada</div>
        <div class="qr">${qr}<br>Verifique este documento:<br>${escapeHtml(url)}<br>Código ${escapeHtml(cert.verificationCode)}</div>
      </div>
    </div>`;
  printHtml(`${isPys ? "Paz y salvo" : "Estado de cuenta"} ${cert.number}`, html, CSS, win);
}

/**
 * Estado de cuenta oficial, paz y salvo con QR verificable e historial de documentos emitidos.
 * Cada documento queda numerado (PYS/ECT) y registrado en la bitácora.
 */
export function StatementPanel({ studentId }: { studentId: number }) {
  const { toast } = useToast();
  const { data: st, isLoading } = useStatement(studentId);
  const { data: certs } = useCertificates(studentId);
  const issue = useIssueCertificate();
  const [pysOpen, setPysOpen] = useState(false);
  const [scope, setScope] = useState<"A_LA_FECHA" | "TOTAL">("A_LA_FECHA");

  const run = async (type: "PAZ_Y_SALVO" | "ESTADO_CUENTA", sc?: "A_LA_FECHA" | "TOTAL") => {
    const win = openPrintWindow(); // dentro del clic, para que el navegador no la bloquee
    try {
      const cert = await issue.mutateAsync({ studentId, type, scope: sc });
      await printCertificate(cert, win);
      toast({ title: `${type === "PAZ_Y_SALVO" ? "Paz y salvo" : "Estado de cuenta"} ${cert.number} emitido` });
      setPysOpen(false);
    } catch (e) {
      win?.close();
      toast({ title: "No se pudo emitir", description: (e as Error).message, variant: "destructive" });
    }
  };

  const reprint = async (c: Certificate) => {
    const win = openPrintWindow();
    await printCertificate(c, win);
  };

  const t = st?.totals;
  const owedForScope = t ? (scope === "TOTAL" ? t.balance : t.dueToDate) : 0;

  return (
    <div className="bg-card rounded-xl border border-border shadow-card p-4 space-y-4">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
        <div>
          <h3 className="font-semibold flex items-center gap-2"><ShieldCheck className="w-4 h-4 text-primary" /> Documentos financieros</h3>
          <p className="text-xs text-muted-foreground">Numerados y con código QR para verificar su autenticidad.</p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <Button variant="outline" size="sm" disabled={issue.isPending || isLoading} onClick={() => run("ESTADO_CUENTA")}>
            {issue.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <FileText className="w-4 h-4 mr-2" />}
            Estado de cuenta
          </Button>
          <Button size="sm" disabled={issue.isPending || isLoading} onClick={() => setPysOpen(true)}>
            <FileCheck2 className="w-4 h-4 mr-2" />
            Paz y salvo
          </Button>
        </div>
      </div>

      {t && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-sm">
          <div className="rounded-lg bg-muted/40 p-2"><p className="text-xs text-muted-foreground">Vencido a la fecha</p><p className={`font-mono font-semibold ${t.dueToDate > 0 ? "text-destructive" : "text-success"}`}>{formatCOP(t.dueToDate)}</p></div>
          <div className="rounded-lg bg-muted/40 p-2"><p className="text-xs text-muted-foreground">Por vencer</p><p className="font-mono font-semibold">{formatCOP(t.notYetDue)}</p></div>
          <div className="rounded-lg bg-muted/40 p-2"><p className="text-xs text-muted-foreground">Descuentos</p><p className="font-mono font-semibold">{formatCOP(t.discounts)}</p></div>
          <div className="rounded-lg bg-muted/40 p-2"><p className="text-xs text-muted-foreground">Saldo a favor</p><p className="font-mono font-semibold text-primary">{formatCOP(t.credit)}</p></div>
        </div>
      )}

      {certs && certs.length > 0 && (
        <div className="border-t pt-3">
          <p className="text-xs font-medium text-muted-foreground mb-2">Emitidos</p>
          <div className="space-y-1">
            {certs.slice(0, 8).map(c => (
              <div key={c.id} className="flex items-center justify-between text-sm">
                <div className="flex items-center gap-2">
                  <Badge variant="outline" className="font-mono text-xs">{c.number}</Badge>
                  <span>{c.type === "PAZ_Y_SALVO" ? `Paz y salvo${c.scope === "TOTAL" ? " (total)" : ""}` : "Estado de cuenta"}</span>
                  <span className="text-xs text-muted-foreground">{formatDateTime(c.createdAt)}</span>
                  {c.status === "VOIDED" && <Badge variant="destructive">Anulado</Badge>}
                </div>
                <Button variant="ghost" size="sm" onClick={() => reprint(c)}><Printer className="w-4 h-4" /></Button>
              </div>
            ))}
          </div>
        </div>
      )}

      <Dialog open={pysOpen} onOpenChange={setPysOpen}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>Emitir paz y salvo</DialogTitle>
            <DialogDescription>Solo se emite si el estudiante no tiene deuda en el alcance elegido.</DialogDescription>
          </DialogHeader>
          <RadioGroup value={scope} onValueChange={(v) => setScope(v as "A_LA_FECHA" | "TOTAL")} className="space-y-2">
            <div className="flex items-start gap-2">
              <RadioGroupItem value="A_LA_FECHA" id="pys-fecha" className="mt-1" />
              <Label htmlFor="pys-fecha" className="font-normal">
                <span className="font-medium">A la fecha</span> — sin cuotas vencidas pendientes
                {t && <span className="block text-xs text-muted-foreground">Vencido: {formatCOP(t.dueToDate)}</span>}
              </Label>
            </div>
            <div className="flex items-start gap-2">
              <RadioGroupItem value="TOTAL" id="pys-total" className="mt-1" />
              <Label htmlFor="pys-total" className="font-normal">
                <span className="font-medium">Por todo concepto</span> — sin ninguna cuota pendiente (p. ej. retiro o grado)
                {t && <span className="block text-xs text-muted-foreground">Saldo total: {formatCOP(t.balance)}</span>}
              </Label>
            </div>
          </RadioGroup>
          {owedForScope > 0 && (
            <p className="text-sm text-destructive">El estudiante debe {formatCOP(owedForScope)}: no se puede emitir.</p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setPysOpen(false)}>Cancelar</Button>
            <Button disabled={issue.isPending || owedForScope > 0} onClick={() => run("PAZ_Y_SALVO", scope)}>
              {issue.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              Emitir e imprimir
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
