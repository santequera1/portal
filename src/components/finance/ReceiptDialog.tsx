import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Printer, Ban, ShieldCheck, Loader2 } from "lucide-react";
import { api } from "@/services/api";
import { registerReceiptPrint } from "@/hooks/useFinanceOps";
import {
  formatCOP, formatDate, formatDateTime, methodLabel, orgHeader, qrSvg, verificationUrl, escapeHtml, printHtml, openPrintWindow, studentFullName,
} from "@/lib/finance";
import type { Receipt } from "@/types";

interface ReceiptDialogProps {
  /** Id del recibo, o del pago (uno de los dos) */
  receiptId?: number | null;
  paymentId?: number | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function lineItems(r: Receipt) {
  const allocs = r.payment?.allocations || [];
  if (!allocs.length) return [{ label: r.concept, amount: r.amount }];
  return allocs.map(a => ({
    label: a.fee
      ? `${a.fee.description || a.fee.feeType?.name || "Cuota"}${a.fee.installmentNumber && !(a.fee.description || "").includes("/") ? ` #${a.fee.installmentNumber}` : ""} · vence ${formatDate(a.fee.dueDate)}`
      : "Saldo a favor",
    amount: a.amount,
  }));
}

async function buildPrintHtml(r: Receipt, copyCount: number) {
  const s = r.student || {};
  const h = orgHeader(s.organization?.name);
  const qr = r.verificationCode ? await qrSvg(verificationUrl(r.verificationCode), 84) : "";
  const voided = r.status === "VOIDED";
  const items = lineItems(r);
  const reprint = copyCount > 0 ? `REIMPRESIÓN #${copyCount}` : "";
  const block = (copyLabel: string) => `
  <div class="receipt">
    ${voided ? '<div class="void">ANULADO</div>' : ""}
    <div class="header">
      <img src="/logo-horizontal.png" class="logo" alt="">
      <div class="htext">
        <div class="org">${escapeHtml(h.name.toUpperCase())}</div>
        ${h.subtitle ? `<div class="sub">${escapeHtml(h.subtitle)}</div>` : ""}
        <div class="sub">${escapeHtml(h.city)}</div>
        <div class="lic">${escapeHtml(h.licenses)}</div>
      </div>
      <div class="num">RECIBO DE CAJA<br><b>${escapeHtml(r.receiptNumber)}</b></div>
    </div>
    <div class="body">
      <div class="top"><span>${escapeHtml(copyLabel)}</span><span>${escapeHtml(reprint)}</span></div>
      <div class="grid">
        <span class="l">Fecha del pago</span><span>${escapeHtml(formatDateTime(r.payment?.paidAt || r.date))}</span>
        <span class="l">Estudiante</span><span><b>${escapeHtml(studentFullName(s))}</b></span>
        <span class="l">Documento</span><span class="mono">${escapeHtml(`${s.tipoIdentificacion || ""} ${s.numeroIdentificacion || s.admissionNo || ""}`)}</span>
        <span class="l">Programa / grado</span><span>${escapeHtml(s.class?.name || "—")}</span>
        ${r.payment?.payerName ? `<span class="l">Entregado por</span><span>${escapeHtml(r.payment.payerName)}</span>` : ""}
      </div>
      <table>
        <thead><tr><th>Concepto</th><th class="num">Valor</th></tr></thead>
        <tbody>${items.map(i => `<tr><td>${escapeHtml(i.label)}</td><td class="num">${formatCOP(i.amount)}</td></tr>`).join("")}</tbody>
      </table>
      <div class="total"><span>TOTAL RECIBIDO</span><span class="mono">${formatCOP(r.amount)}</span></div>
      <div class="meta">
        <div>
          <div><span class="l">Medio de pago:</span> ${escapeHtml(methodLabel(r.payment?.method))}${r.payment?.bank ? ` · ${escapeHtml(r.payment.bank)}` : ""}</div>
          ${r.payment?.reference ? `<div><span class="l">Referencia:</span> ${escapeHtml(r.payment.reference)}</div>` : ""}
          <div><span class="l">Recibido por:</span> ${escapeHtml(r.payment?.receivedBy?.name || "—")}</div>
          ${r.notes ? `<div><span class="l">Nota:</span> ${escapeHtml(r.notes)}</div>` : ""}
          ${voided ? `<div class="vr">ANULADO el ${escapeHtml(formatDateTime(r.voidedAt))}: ${escapeHtml(r.voidReason || "")}</div>` : ""}
          <div class="sig"><div class="line"></div>Firma y sello de caja</div>
        </div>
        ${qr ? `<div class="qr">${qr}<div>Verifique este recibo<br>escaneando el código<br><span class="mono">${escapeHtml(r.verificationCode)}</span></div></div>` : ""}
      </div>
      <div class="warn">Este recibo solo es válido si el código QR muestra "VÁLIDO" en el portal oficial. Exija siempre su recibo.</div>
    </div>
  </div>`;
  const css = `
  .receipt { position: relative; border: 1px solid #bbb; margin-bottom: 6mm; page-break-inside: avoid; overflow: hidden; }
  .void { position: absolute; top: 40%; left: 8%; right: 8%; text-align: center; font-size: 72px; font-weight: 900; color: rgba(220,38,38,.22); transform: rotate(-18deg); letter-spacing: 12px; pointer-events: none; }
  .header { background: linear-gradient(135deg,#1565C0,#1E88E5); color: #fff; padding: 10px 14px; display: flex; align-items: center; gap: 12px; }
  .logo { height: 30px; } .htext { flex: 1; }
  .org { font-size: 13px; font-weight: 800; letter-spacing: 1.2px; } .sub { font-size: 9px; opacity: .85; } .lic { font-size: 7.5px; opacity: .7; }
  .num { background: #F9A825; color: #0D47A1; font-size: 9px; padding: 5px 10px; border-radius: 6px; text-align: center; }
  .num b { font-family: 'Courier New', monospace; font-size: 12px; }
  .body { padding: 8px 14px 10px; }
  .top { display: flex; justify-content: space-between; font-size: 8px; text-transform: uppercase; letter-spacing: 1px; color: #888; margin-bottom: 4px; }
  .grid { display: grid; grid-template-columns: 105px 1fr; gap: 1px 8px; font-size: 10.5px; margin-bottom: 6px; }
  .l { color: #666; font-size: 9.5px; }
  .mono { font-family: 'Courier New', monospace; }
  .total { display: flex; justify-content: space-between; margin-top: 6px; padding: 6px 10px; border: 2px solid #222; font-weight: 800; font-size: 12px; }
  .total .mono { font-size: 15px; }
  .meta { display: flex; justify-content: space-between; gap: 12px; margin-top: 6px; font-size: 9.5px; }
  .qr { display: flex; gap: 6px; align-items: center; font-size: 7.5px; color: #555; text-align: left; }
  .qr svg { width: 84px; height: 84px; }
  .vr { color: #b91c1c; font-weight: 700; margin-top: 2px; }
  .sig { margin-top: 18px; width: 180px; font-size: 8.5px; color: #555; text-align: center; } .sig .line { border-top: 1px solid #333; margin-bottom: 2px; }
  .warn { margin-top: 6px; font-size: 7.5px; color: #777; text-align: center; border-top: 1px dashed #ccc; padding-top: 3px; }
  hr.cut { border: none; border-top: 1px dashed #999; margin: 0 0 6mm; }`;
  return { body: `${block("Copia estudiante / acudiente")}<hr class="cut">${block("Copia institución")}`, css };
}

export function ReceiptDialog({ receiptId, paymentId, open, onOpenChange }: ReceiptDialogProps) {
  const qc = useQueryClient();
  const [qr, setQr] = useState("");
  const [printing, setPrinting] = useState(false);

  const { data: r, isLoading } = useQuery({
    queryKey: ["receipts", "full", receiptId ?? null, paymentId ?? null],
    queryFn: () => (receiptId ? api.get<Receipt>(`/receipts/${receiptId}`) : api.get<Receipt>(`/receipts/payment/${paymentId}`)),
    enabled: open && !!(receiptId || paymentId),
  });

  useEffect(() => {
    if (r?.verificationCode) qrSvg(verificationUrl(r.verificationCode), 112).then(setQr);
    else setQr("");
  }, [r?.verificationCode]);

  const doPrint = async () => {
    if (!r) return;
    const win = openPrintWindow(); // dentro del clic, para que el navegador no la bloquee
    if (!win) return;
    setPrinting(true);
    try {
      // Cada impresión queda registrada: un recibo reimpreso muchas veces es una señal de alerta
      const updated = await registerReceiptPrint(r.paymentId).catch(() => null);
      const count = updated ? Math.max(0, (updated.printCount || 1) - 1) : 0;
      const { body, css } = await buildPrintHtml(r, count);
      printHtml(`Recibo ${r.receiptNumber}`, body, css, win);
      qc.invalidateQueries({ queryKey: ["receipts"] });
    } finally {
      setPrinting(false);
    }
  };

  const voided = r?.status === "VOIDED";
  const h = orgHeader(r?.student?.organization?.name);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[560px] p-0 overflow-hidden max-h-[92vh] overflow-y-auto">
        <DialogHeader className="sr-only">
          <DialogTitle>Recibo de caja</DialogTitle>
        </DialogHeader>
        {isLoading || !r ? (
          <div className="p-6 space-y-3">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-32 w-full" />
          </div>
        ) : (
          <div className="relative">
            {voided && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center z-10">
                <span className="text-6xl font-black tracking-[0.3em] text-destructive/20 -rotate-12">ANULADO</span>
              </div>
            )}
            <div className="px-6 py-4 text-white" style={{ background: "linear-gradient(135deg,#1565C0,#1E88E5)" }}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-bold tracking-wider uppercase">{h.name}</p>
                  <p className="text-xs text-blue-100">{h.city}</p>
                </div>
                <div className="rounded-md px-3 py-1 text-center" style={{ background: "#F9A825", color: "#0D47A1" }}>
                  <p className="text-[10px] font-medium">RECIBO DE CAJA</p>
                  <p className="font-mono font-bold">{r.receiptNumber}</p>
                </div>
              </div>
            </div>

            <div className="px-6 py-4 space-y-4">
              {voided && (
                <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm">
                  <p className="font-semibold text-destructive flex items-center gap-2"><Ban className="w-4 h-4" /> Recibo anulado</p>
                  <p className="text-muted-foreground mt-1">{formatDateTime(r.voidedAt)} — {r.voidReason}</p>
                </div>
              )}

              <div className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
                <span className="text-muted-foreground">Fecha del pago</span>
                <span>{formatDateTime(r.payment?.paidAt || r.date)}</span>
                <span className="text-muted-foreground">Estudiante</span>
                <span className="font-semibold">{studentFullName(r.student)}</span>
                <span className="text-muted-foreground">Documento</span>
                <span className="font-mono">{r.student?.numeroIdentificacion || r.student?.admissionNo}</span>
                <span className="text-muted-foreground">Programa / grado</span>
                <span>{r.student?.class?.name || "—"}</span>
                {r.payment?.payerName && (<><span className="text-muted-foreground">Entregado por</span><span>{r.payment.payerName}</span></>)}
              </div>

              <div className="rounded-lg border divide-y">
                {lineItems(r).map((i, idx) => (
                  <div key={idx} className="flex justify-between gap-4 px-3 py-2 text-sm">
                    <span>{i.label}</span>
                    <span className="font-mono">{formatCOP(i.amount)}</span>
                  </div>
                ))}
                <div className="flex justify-between px-3 py-2 font-bold bg-muted/40">
                  <span>Total recibido</span>
                  <span className="font-mono">{formatCOP(r.amount)}</span>
                </div>
              </div>

              <div className="flex gap-4 items-start">
                <div className="flex-1 text-sm space-y-1">
                  <p><span className="text-muted-foreground">Medio:</span> {methodLabel(r.payment?.method)}{r.payment?.bank ? ` · ${r.payment.bank}` : ""}</p>
                  {r.payment?.reference && <p><span className="text-muted-foreground">Referencia:</span> {r.payment.reference}</p>}
                  <p><span className="text-muted-foreground">Recibido por:</span> {r.payment?.receivedBy?.name || "—"}</p>
                  {r.payment?.source && r.payment.source !== "CASHIER" && (
                    <p className="text-xs text-warning">Registro {r.payment.source === "HISTORICAL" ? "histórico aprobado" : r.payment.source === "IMPORT" ? "importado" : "con saldo a favor"}</p>
                  )}
                  {r.notes && <p className="text-xs text-muted-foreground">{r.notes}</p>}
                  <p className="text-xs text-muted-foreground">Impreso {r.printCount || 0} {r.printCount === 1 ? "vez" : "veces"}</p>
                </div>
                {qr && (
                  <div className="text-center">
                    <div className="w-28 h-28 [&_svg]:w-full [&_svg]:h-full" dangerouslySetInnerHTML={{ __html: qr }} />
                    <p className="text-[10px] text-muted-foreground mt-1 flex items-center justify-center gap-1"><ShieldCheck className="w-3 h-3" />{r.verificationCode}</p>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
        <div className="flex justify-end gap-2 px-6 pb-4">
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>Cerrar</Button>
          <Button size="sm" onClick={doPrint} disabled={!r || printing}>
            {printing ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Printer className="w-4 h-4 mr-2" />}
            {r?.printCount ? "Reimprimir" : "Imprimir"} (2 copias)
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
