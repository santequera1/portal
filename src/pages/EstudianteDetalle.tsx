import { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { MainLayout } from '@/components/layout/MainLayout';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Skeleton } from '@/components/ui/skeleton';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { useToast } from '@/hooks/use-toast';
import { useStudent } from '@/hooks/useStudents';
import { useFees, useFeeTypes, useUpdateFee } from '@/hooks/useFees';
import { useAuth } from '@/contexts/AuthContext';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useStudentPlan, usePaymentPlans, useAssignPlanToStudent } from '@/hooks/usePaymentPlans';
import { GraduationCap, Eye, ArrowLeft, Pencil, Banknote, Loader2, Calendar, DollarSign, Percent, AlertCircle, Clock, FileText, Printer, Receipt as ReceiptIcon, ChevronDown, ChevronUp, CreditCard, Ban } from 'lucide-react';
import { ReasonDialog } from '@/components/finance/ReasonDialog';
import { ReceiptDialog } from '@/components/finance/ReceiptDialog';
import { StatementPanel } from '@/components/finance/StatementPanel';
import { useRequestVoidFee, useRequestDiscount, useRequestVoidPayment } from '@/hooks/useFinanceOps';
import { can, formatDate } from '@/lib/finance';
import { MatricularDialog } from '@/components/enrollment/MatricularDialog';
import { useStudentEnrollments } from '@/hooks/useEnrollments';
import { useStudentDocuments } from '@/hooks/useApplications';
import { DOC_STATUS, ENROLLMENT_STATUS, openStudentDocument, placementLabel } from '@/lib/enrollment';
import type { PaymentFrequency, Fee } from '@/types';
import { Progress } from '@/components/ui/progress';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

export default function EstudianteDetalle() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { toast } = useToast();

  const { user } = useAuth();
  // Docentes no ven finanzas; cajero, contador y administradores si
  const canCollect = can(user?.role, 'FIN_COLLECT');
  const canAcademic = can(user?.role, 'ACADEMIC_VIEW');
  const canEnroll = can(user?.role, 'ENROLL');
  const canSeeDocs = can(user?.role, 'APPLICATIONS_REVIEW');
  const [enrollOpen, setEnrollOpen] = useState(false);
  const { data: student, isLoading } = useStudent(id ? parseInt(id) : null);
  const { data: enrollments } = useStudentEnrollments(id ? parseInt(id) : null);
  const { data: studentDocs } = useStudentDocuments(id ? parseInt(id) : null, canSeeDocs);
  const viewDoc = async (docId: number) => {
    const w = window.open('', '_blank');
    try {
      const url = await openStudentDocument(docId);
      if (w) w.location.href = url; else window.location.href = url;
    } catch (e: any) {
      w?.close();
      toast({ title: 'No se pudo abrir el documento', description: e.message, variant: 'destructive' });
    }
  };
  const { data: feesData } = useFees({ studentId: id ? parseInt(id) : undefined }, canCollect && !!id);
  const { data: studentPlan } = useStudentPlan(canCollect && id ? parseInt(id) : undefined);
  const { data: paymentPlans } = usePaymentPlans(canCollect);
  const assignPlanMutation = useAssignPlanToStudent();

  const updateFee = useUpdateFee();
  const requestVoidFee = useRequestVoidFee();
  const requestDiscount = useRequestDiscount();
  const requestVoidPayment = useRequestVoidPayment();
  const { data: feeTypes } = useFeeTypes(canCollect);
  const canManageFees = can(user?.role, 'FIN_MANAGE');

  const fees = ((student as any)?.fees || feesData?.fees || []) as Fee[];
  const [receiptView, setReceiptView] = useState<number | null>(null);
  const [expandedFees, setExpandedFees] = useState(false);
  const [editingFee, setEditingFee] = useState<{ id: number; amount: string; dueDate: string } | null>(null);
  const [selectedFeeIds, setSelectedFeeIds] = useState<Set<number>>(new Set());
  const [bulkEditDialog, setBulkEditDialog] = useState(false);
  const [bulkEditForm, setBulkEditForm] = useState({ amount: '', dueDate: '' });
  const [feeToVoid, setFeeToVoid] = useState<Fee | null>(null);
  const [feeToDiscount, setFeeToDiscount] = useState<Fee | null>(null);
  const [discountValue, setDiscountValue] = useState('');
  const [paymentToVoid, setPaymentToVoid] = useState<{ paymentId: number; receiptNumber: string; amount: number } | null>(null);

  // Cuotas con saldo (el cobro se hace en Caja)
  const pendingFees = fees.filter((f: any) => f.status !== 'PAID' && f.status !== 'VOIDED');

  // Edición en línea: fecha/descripcion se aplican; el monto va a aprobación
  const saveFeeEdit = async (feeId: number, form: { amount: string; dueDate: string }) => {
    try {
      const res: any = await updateFee.mutateAsync({ feeId, amount: Math.round(parseFloat(form.amount)), dueDate: form.dueDate });
      toast({
        title: res?.request ? "Cambio enviado a aprobación" : "Cuota actualizada",
        description: res?.message,
      });
      setEditingFee(null);
    } catch (err: any) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    }
  };

  // Assignment dialog state
  const [assignPlanDialog, setAssignPlanDialog] = useState(false);
  const [assignForm, setAssignForm] = useState({
    paymentPlanId: 0,
    customTuition: 0,
    customDiscount: 0,
    startDate: new Date().toISOString().split('T')[0],
  });

  // Helper to calculate preview
  const calculatePreview = () => {
    const selectedPlan = paymentPlans?.find((p) => p.id === assignForm.paymentPlanId);
    if (!selectedPlan) return null;

    const baseTuition = assignForm.customTuition > 0 ? assignForm.customTuition : selectedPlan.tuitionAmount;
    const discountPercent = assignForm.customDiscount > 0 ? assignForm.customDiscount : selectedPlan.discountPercent;
    const discountAmount = (baseTuition * discountPercent) / 100;
    const finalTuition = baseTuition - discountAmount;

    const totalCharges = selectedPlan.materialsCharge + selectedPlan.uniformCharge + selectedPlan.transportCharge;
    const totalTuition = finalTuition * selectedPlan.installments;
    const totalCost = selectedPlan.enrollmentFee + totalTuition + totalCharges;

    return {
      finalTuition,
      totalCost,
      discountAmount: discountAmount * selectedPlan.installments,
      installments: selectedPlan.installments,
      enrollmentFee: selectedPlan.enrollmentFee,
      totalCharges,
    };
  };

  // Handler to assign plan
  const handleAssignPlan = async () => {
    if (!id || assignForm.paymentPlanId === 0) {
      toast({ title: "Error", description: "Selecciona un plan de pago", variant: "destructive" });
      return;
    }

    try {
      await assignPlanMutation.mutateAsync({
        studentId: parseInt(id),
        paymentPlanId: assignForm.paymentPlanId,
        customTuition: assignForm.customTuition > 0 ? assignForm.customTuition : undefined,
        customDiscount: assignForm.customDiscount > 0 ? assignForm.customDiscount : undefined,
        startDate: assignForm.startDate,
      });

      const preview = calculatePreview();
      toast({
        title: "Plan Asignado",
        description: `Se generaron ${preview?.installments || 0} cuotas exitosamente`,
      });

      setAssignPlanDialog(false);
      setAssignForm({
        paymentPlanId: 0,
        customTuition: 0,
        customDiscount: 0,
        startDate: new Date().toISOString().split('T')[0],
      });
    } catch (error: any) {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    }
  };

  if (isLoading) {
    return (
      <MainLayout>
        <div className="space-y-4">
          <Skeleton className="h-10 w-64" />
          <Skeleton className="h-96 w-full" />
        </div>
      </MainLayout>
    );
  }

  if (!student) {
    return (
      <MainLayout>
        <div className="text-center py-12">
          <p className="text-muted-foreground">Estudiante no encontrado</p>
          <Button className="mt-4" onClick={() => navigate('/estudiantes')}>
            Volver a Estudiantes
          </Button>
        </div>
      </MainLayout>
    );
  }

  const showFinance = canCollect && !(student as any).financeHidden;
  const fs = student?.financialSummary;
  const totalFees = fs?.totalFees || fees.reduce((sum: number, fee: any) => sum + fee.amount, 0);
  const totalPaid = fs?.totalPaid || fees.reduce((sum: number, fee: any) => {
    const paid = fee.payments?.reduce((s: number, p: any) => s + p.amount, 0) || fee.totalPaid || 0;
    return sum + paid;
  }, 0);
  const totalBalance = totalFees - totalPaid;
  const paymentProgress = totalFees > 0 ? (totalPaid / totalFees) * 100 : 0;

  // Deuda a la fecha: solo cuotas con vencimiento <= hoy
  const today = new Date();
  today.setHours(23, 59, 59, 999);
  const deudaALaFecha = fees.reduce((sum: number, fee: any) => {
    const dueDate = new Date(fee.dueDate);
    if (dueDate <= today && fee.status !== 'VOIDED') return sum + (fee.balance ?? 0);
    return sum;
  }, 0);

  return (
    <MainLayout>
      <div className="space-y-6 animate-fade-in">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-4">
            <Button variant="ghost" size="icon" onClick={() => navigate('/estudiantes')}>
              <ArrowLeft className="h-5 w-5" />
            </Button>
            <div>
              <h1 className="text-2xl md:text-3xl font-heading font-bold">
                {student.name} {student.lastName}
              </h1>
              <p className="text-muted-foreground">
                {student.admissionNo} • {student.class?.name} {student.section?.name ? `• ${student.section.name}` : ''}{(student as any).semester ? ` • Semestre ${(student as any).semester}` : ''}
              </p>
            </div>
          </div>
          <div className="flex gap-2">
            {canEnroll && (
              <Button variant="outline" onClick={() => setEnrollOpen(true)}>
                <GraduationCap className="w-4 h-4 mr-2" />
                Matricular
              </Button>
            )}
            {showFinance && (<>
            <Button
              onClick={() => navigate(`/caja?studentId=${student.id}`)}
              className="bg-success hover:bg-success/90 text-white"
              disabled={pendingFees.length === 0}
            >
              <CreditCard className="w-4 h-4 mr-2" />
              Cobrar en Caja
            </Button>
            <Button
              variant="outline"
              onClick={() => setAssignPlanDialog(true)}
              className="bg-primary/10 text-primary hover:bg-primary/20"
            >
              <Banknote className="w-4 h-4 mr-2" />
              {studentPlan ? "Cambiar Plan" : "Asignar Plan"}
            </Button>
            </>)}
          </div>
        </div>

        {/* Tabs */}
        <Tabs defaultValue="personal" className="space-y-4">
          <TabsList className="bg-muted/50">
            <TabsTrigger value="personal">Información Personal</TabsTrigger>
            <TabsTrigger value="matriculas">Matrículas{canSeeDocs && studentDocs?.length ? ' y documentos' : ''}</TabsTrigger>
            {showFinance && <TabsTrigger value="finanzas">Finanzas</TabsTrigger>}
            {canAcademic && <TabsTrigger value="academico">Académico</TabsTrigger>}
          </TabsList>

          {/* Tab: Personal Info */}
          <TabsContent value="personal" className="space-y-4">
            <div className="bg-card rounded-xl border border-border p-6 shadow-card">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Datos Personales */}
                <div className="space-y-4">
                  <h3 className="text-lg font-semibold">Datos Personales</h3>
                  <div className="space-y-2">
                    <InfoRow label="Género" value={student.gender} />
                    <InfoRow label="Fecha de Nacimiento"
                      value={student.dateOfBirth ? formatDate(student.dateOfBirth) : "-"}
                    />
                    <InfoRow label="Tipo Sangre" value={student.bloodGroup || "-"} />
                    <InfoRow label="Email" value={student.email || "-"} />
                    <InfoRow label="Teléfono" value={student.phone || "-"} />
                    <InfoRow label="Dirección" value={student.address || "-"} />
                  </div>
                </div>

                {/* Identificación */}
                <div className="space-y-4">
                  <h3 className="text-lg font-semibold">Identificación</h3>
                  <div className="space-y-2">
                    <InfoRow label="Tipo ID" value={student.tipoIdentificacion || "-"} />
                    <InfoRow label="Número ID" value={student.numeroIdentificacion || "-"} />
                    <InfoRow label="Fecha Expedición"
                      value={student.fechaExpedicion ? formatDate(student.fechaExpedicion) : "-"}
                    />
                  </div>
                </div>

                {/* Responsables */}
                <div className="space-y-4 md:col-span-2">
                  <h3 className="text-lg font-semibold">Responsables</h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <p className="text-sm font-medium text-muted-foreground">Padre</p>
                      <InfoRow label="Nombre" value={student.fatherName || "-"} />
                      <InfoRow label="Teléfono" value={student.fatherPhone || "-"} />
                    </div>
                    <div className="space-y-2">
                      <p className="text-sm font-medium text-muted-foreground">Madre</p>
                      <InfoRow label="Nombre" value={student.motherName || "-"} />
                      <InfoRow label="Teléfono" value={student.motherPhone || "-"} />
                    </div>
                    <div className="space-y-2">
                      <p className="text-sm font-medium text-muted-foreground">Acudiente</p>
                      <InfoRow label="Nombre" value={student.acudienteNombre || "-"} />
                      <InfoRow label="Teléfono" value={student.acudienteTelefono || "-"} />
                      <InfoRow label="Email" value={student.acudienteEmail || "-"} />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </TabsContent>

          {/* Tab: Matrículas */}
          <TabsContent value="matriculas" className="space-y-4">
            <div className="bg-card rounded-xl border border-border p-6 shadow-card space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-semibold">Historial de matrículas</h3>
                {canEnroll && <Button size="sm" variant="outline" onClick={() => setEnrollOpen(true)}><GraduationCap className="w-4 h-4 mr-1.5" />Matricular</Button>}
              </div>
              {!enrollments ? <Skeleton className="h-16" /> : enrollments.length === 0 ? (
                <p className="text-sm text-muted-foreground">Sin matrículas registradas.</p>
              ) : (
                <ol className="relative border-l pl-5 space-y-4">
                  {enrollments.map(e => (
                    <li key={e.id}>
                      <span className={`absolute -left-[5px] mt-1.5 h-2.5 w-2.5 rounded-full ${e.status === 'ACTIVA' ? 'bg-success' : 'bg-muted-foreground/40'}`} />
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{e.session?.name}</span>
                        <span className="text-sm">{placementLabel(e)}</span>
                        <Badge variant="outline" className={ENROLLMENT_STATUS[e.status].className}>{ENROLLMENT_STATUS[e.status].label}</Badge>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {e.number || 'Histórica (2026)'} · {e.organization?.name} · desde {formatDate(e.enrolledAt)}{e.endedAt ? ` hasta ${formatDate(e.endedAt)}` : ''}
                      </p>
                      {e.endReason && e.status !== 'ACTIVA' && <p className="text-xs text-muted-foreground">{e.endReason}</p>}
                    </li>
                  ))}
                </ol>
              )}
            </div>
            {canSeeDocs && (studentDocs?.length || 0) > 0 && (
              <div className="bg-card rounded-xl border border-border p-6 shadow-card space-y-3">
                <h3 className="text-lg font-semibold">Documentos</h3>
                <div className="divide-y rounded-lg border">
                  {studentDocs!.filter(d => !['REEMPLAZADO', 'RETIRADO'].includes(d.status)).map(d => (
                    <div key={d.id} className="flex items-center justify-between gap-3 p-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium">{d.requirementName}</p>
                        <p className="text-xs text-muted-foreground truncate">{d.fileName} · versión {d.version} · {formatDate(d.createdAt)}</p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <Badge variant="outline" className={DOC_STATUS[d.status].className}>{DOC_STATUS[d.status].label}</Badge>
                        <Button size="sm" variant="ghost" onClick={() => viewDoc(d.id)} aria-label="Ver documento"><Eye className="w-4 h-4" /></Button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </TabsContent>

          {/* Tab: Finanzas */}
          <TabsContent value="finanzas" className="space-y-4">
            {/* Financial Summary Cards */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-6 gap-4">
              <div className="stat-card">
                <p className="text-sm text-muted-foreground">Total a Pagar</p>
                <p className="text-2xl font-bold font-mono">
                  ${totalFees.toLocaleString("es-CO")}
                </p>
              </div>
              <div className="stat-card">
                <p className="text-sm text-muted-foreground">Total Pagado</p>
                <p className="text-2xl font-bold font-mono text-success">
                  ${totalPaid.toLocaleString("es-CO")}
                </p>
              </div>
              <div className="stat-card">
                <p className="text-sm text-muted-foreground">Pendiente Total</p>
                <p className="text-2xl font-bold font-mono text-destructive">
                  ${totalBalance.toLocaleString("es-CO")}
                </p>
              </div>
              <div className="stat-card border-2 border-orange-300 bg-orange-50">
                <p className="text-sm text-orange-700 font-medium">Deuda a la Fecha</p>
                <p className="text-2xl font-bold font-mono text-orange-600">
                  ${deudaALaFecha.toLocaleString("es-CO")}
                </p>
                <p className="text-xs text-orange-500 mt-1">Solo cuotas vencidas</p>
              </div>
              <div className="stat-card">
                <p className="text-sm text-muted-foreground">Saldo a Favor</p>
                <p className="text-2xl font-bold font-mono text-primary">
                  ${(student.balance || 0).toLocaleString("es-CO")}
                </p>
              </div>
              <div className="stat-card">
                <p className="text-sm text-muted-foreground">Progreso</p>
                <p className="text-2xl font-bold font-mono">
                  {paymentProgress.toFixed(0)}%
                </p>
                <Progress value={paymentProgress} className="mt-2 h-2" />
              </div>
            </div>

            {/* Next Payment Alert */}
            {fs?.nextPaymentDue && (
              <div className="bg-card rounded-xl border border-primary/20 p-4 shadow-card flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="p-2 rounded-lg bg-primary/10">
                    <Clock className="w-5 h-5 text-primary" />
                  </div>
                  <div>
                    <p className="font-semibold">Próximo Pago</p>
                    <p className="text-sm text-muted-foreground">
                      {new Date(fs.nextPaymentDue).toLocaleDateString("es-CO", { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}
                    </p>
                  </div>
                </div>
                <p className="text-xl font-bold font-mono text-primary">
                  ${fs.nextPaymentAmount.toLocaleString("es-CO")}
                </p>
              </div>
            )}

            {/* Concept Breakdown */}
            {fs?.conceptBreakdown && fs.conceptBreakdown.length > 0 && (
              <div className="bg-card rounded-xl border border-border p-6 shadow-card">
                <h3 className="font-semibold text-lg mb-4">Desglose por Concepto</h3>
                <div className="space-y-4">
                  {fs.conceptBreakdown.map((concept) => {
                    const progress = concept.total > 0 ? (concept.paid / concept.total) * 100 : 0;
                    return (
                      <div key={concept.name} className="space-y-2">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <span className="font-medium">{concept.name}</span>
                            <Badge variant="secondary" className="text-xs">
                              {concept.count} {concept.count === 1 ? 'cuota' : 'cuotas'}
                            </Badge>
                          </div>
                          <div className="flex items-center gap-4 text-sm font-mono">
                            <span className="text-success">${concept.paid.toLocaleString("es-CO")}</span>
                            <span className="text-muted-foreground">/</span>
                            <span>${concept.total.toLocaleString("es-CO")}</span>
                          </div>
                        </div>
                        <Progress value={progress} className="h-2" />
                        {concept.pending > 0 && (
                          <p className="text-xs text-muted-foreground">
                            Falta: <span className="text-destructive font-mono">${concept.pending.toLocaleString("es-CO")}</span>
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Estado de cuenta / paz y salvo */}
            <StatementPanel studentId={student.id} />

            {/* Fees Table */}
            <div className="bg-card rounded-xl border border-border shadow-card overflow-hidden">
              <div className="p-4 border-b border-border flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <h3 className="font-semibold">Historial de Cuotas</h3>
                  {selectedFeeIds.size > 0 && canManageFees && (
                    <div className="flex items-center gap-2">
                      <Badge variant="secondary">{selectedFeeIds.size} seleccionadas</Badge>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs"
                        onClick={() => {
                          setBulkEditForm({ amount: '', dueDate: '' });
                          setBulkEditDialog(true);
                        }}
                      >
                        <Pencil className="w-3 h-3 mr-1" /> Editar
                      </Button>
                      <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setSelectedFeeIds(new Set())}>
                        Deseleccionar
                      </Button>
                    </div>
                  )}
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setExpandedFees(!expandedFees)}
                >
                  {expandedFees ? (
                    <><ChevronUp className="w-4 h-4 mr-1" /> Colapsar</>
                  ) : (
                    <><ChevronDown className="w-4 h-4 mr-1" /> Ver todas ({fees.length})</>
                  )}
                </Button>
              </div>
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/50">
                    {canManageFees && (
                      <TableHead className="w-10">
                        <input
                          type="checkbox"
                          className="rounded border-gray-300"
                          checked={fees.length > 0 && selectedFeeIds.size === fees.length}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedFeeIds(new Set(fees.map((f: any) => f.id)));
                            } else {
                              setSelectedFeeIds(new Set());
                            }
                          }}
                        />
                      </TableHead>
                    )}
                    <TableHead>Mes</TableHead>
                    <TableHead>Concepto</TableHead>
                    <TableHead>Monto</TableHead>
                    <TableHead>Pagado</TableHead>
                    <TableHead>Pendiente</TableHead>
                    <TableHead>Vencimiento</TableHead>
                    <TableHead>Estado</TableHead>
                    {canManageFees && <TableHead>Acciones</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {fees.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={canManageFees ? 8 : 7} className="text-center py-8 text-muted-foreground">
                        No hay cuotas registradas
                      </TableCell>
                    </TableRow>
                  ) : (
                    (expandedFees ? fees : fees.slice(0, 5)).map((fee: any) => {
                      const feePaid = fee.totalPaid ?? 0;
                      const feePending = fee.balance ?? 0;
                      const isEditing = editingFee?.id === fee.id;
                      return (
                        <TableRow key={fee.id} className={`${fee.status === 'PAID' || fee.status === 'VOIDED' ? 'opacity-60' : ''} ${selectedFeeIds.has(fee.id) ? 'bg-primary/5' : ''}`}>
                          {canManageFees && (
                            <TableCell className="w-10">
                              <input
                                type="checkbox"
                                className="rounded border-gray-300"
                                checked={selectedFeeIds.has(fee.id)}
                                onChange={(e) => {
                                  const next = new Set(selectedFeeIds);
                                  if (e.target.checked) next.add(fee.id);
                                  else next.delete(fee.id);
                                  setSelectedFeeIds(next);
                                }}
                              />
                            </TableCell>
                          )}
                          <TableCell className="text-muted-foreground text-xs capitalize">
                            {fee.installmentNumber && fee.installmentNumber > 0
                              ? new Date(fee.dueDate).toLocaleDateString("es-CO", { month: 'long' })
                              : '-'}
                          </TableCell>
                          <TableCell>{fee.description || fee.feeType?.name}</TableCell>
                          <TableCell className="font-mono">
                            {isEditing && canManageFees ? (
                              <Input
                                type="number"
                                className="h-7 w-24 text-xs font-mono"
                                value={editingFee.amount}
                                onChange={(e) => setEditingFee({ ...editingFee, amount: e.target.value })}
                                onKeyDown={async (e) => {
                                  if (e.key === 'Enter') {
                                    await saveFeeEdit(fee.id, editingFee);
                                  } else if (e.key === 'Escape') setEditingFee(null);
                                }}
                                autoFocus
                              />
                            ) : (
                              <span
                                className={canManageFees ? "cursor-pointer hover:bg-muted/50 px-1 rounded" : ""}
                                onDoubleClick={() => canManageFees && setEditingFee({ id: fee.id, amount: String(fee.amount), dueDate: new Date(fee.dueDate).toISOString().split('T')[0] })}
                                title={canManageFees ? "Doble clic para editar" : ""}
                              >
                                ${(fee.netAmount ?? fee.amount).toLocaleString("es-CO")}
                                {fee.discount ? <span className="block text-[10px] text-muted-foreground">desc. ${fee.discount.toLocaleString("es-CO")}</span> : null}
                              </span>
                            )}
                          </TableCell>
                          <TableCell className="font-mono text-success">
                            ${feePaid.toLocaleString()}
                          </TableCell>
                          <TableCell className="font-mono text-destructive">
                            ${feePending.toLocaleString()}
                          </TableCell>
                          <TableCell className="text-sm">
                            {isEditing && canManageFees ? (
                              <Input
                                type="date"
                                className="h-7 w-32 text-xs"
                                value={editingFee.dueDate}
                                onChange={(e) => setEditingFee({ ...editingFee, dueDate: e.target.value })}
                                onKeyDown={async (e) => {
                                  if (e.key === 'Enter') {
                                    await saveFeeEdit(fee.id, editingFee);
                                  } else if (e.key === 'Escape') setEditingFee(null);
                                }}
                              />
                            ) : (
                              <span
                                className={canManageFees ? "cursor-pointer hover:bg-muted/50 px-1 rounded" : ""}
                                onDoubleClick={() => canManageFees && setEditingFee({ id: fee.id, amount: String(fee.amount), dueDate: new Date(fee.dueDate).toISOString().split('T')[0] })}
                                title={canManageFees ? "Doble clic para editar" : ""}
                              >
                                {new Date(fee.dueDate).toLocaleDateString("es-CO")}
                              </span>
                            )}
                          </TableCell>
                          <TableCell>
                            <Badge className={getStatusColor(fee.status)}>
                              {getStatusLabel(fee.status)}
                            </Badge>
                          </TableCell>
                          {canManageFees && (
                            <TableCell>
                              <div className="flex gap-1">
                                {isEditing ? (
                                  <>
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      className="h-8 w-8 p-0 text-success hover:text-success"
                                      onClick={async () => {
                                        await saveFeeEdit(fee.id, editingFee);
                                      }}
                                    >
                                      ✓
                                    </Button>
                                    <Button variant="ghost" size="sm" className="h-8 w-8 p-0" onClick={() => setEditingFee(null)}>
                                      ✕
                                    </Button>
                                  </>
                                ) : (
                                  <>
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      className="h-8 w-8 p-0 text-muted-foreground hover:text-primary"
                                      onClick={() => setEditingFee({ id: fee.id, amount: String(fee.amount), dueDate: new Date(fee.dueDate).toISOString().split('T')[0] })}
                                    >
                                      <Pencil className="h-3 w-3" />
                                    </Button>
                                    {fee.status !== 'VOIDED' && (
                                      <>
                                        <Button
                                          variant="ghost"
                                          size="sm"
                                          className="h-8 w-8 p-0 text-muted-foreground hover:text-primary"
                                          title="Solicitar descuento"
                                          onClick={() => setFeeToDiscount(fee)}
                                        >
                                          <Percent className="h-3 w-3" />
                                        </Button>
                                        <Button
                                          variant="ghost"
                                          size="sm"
                                          className="h-8 w-8 p-0 text-destructive hover:text-destructive"
                                          title="Solicitar anulación"
                                          onClick={() => setFeeToVoid(fee)}
                                        >
                                          <Ban className="h-4 w-4" />
                                        </Button>
                                      </>
                                    )}
                                  </>
                                )}
                              </div>
                            </TableCell>
                          )}
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </div>

            {/* Receipts Section */}
            {student.receipts && student.receipts.length > 0 && (
              <div className="bg-card rounded-xl border border-border shadow-card overflow-hidden">
                <div className="p-4 border-b border-border flex items-center gap-2">
                  <ReceiptIcon className="w-4 h-4" />
                  <h3 className="font-semibold">Recibos de Pago</h3>
                </div>
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/50">
                      <TableHead>Nº Recibo</TableHead>
                      <TableHead>Concepto</TableHead>
                      <TableHead>Monto</TableHead>
                      <TableHead>Fecha</TableHead>
                      <TableHead>Acciones</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {student.receipts.map((receipt: any) => {
                      const voided = receipt.status === 'VOIDED' || receipt.payment?.status === 'VOIDED';
                      return (
                      <TableRow key={receipt.id} className={voided ? 'opacity-60' : ''}>
                        <TableCell className="font-mono text-sm">
                          {receipt.receiptNumber}
                          {voided && <Badge variant="destructive" className="ml-2 text-[10px]">ANULADO</Badge>}
                        </TableCell>
                        <TableCell>{receipt.concept}</TableCell>
                        <TableCell className={`font-mono ${voided ? 'line-through' : ''}`}>
                          ${receipt.amount.toLocaleString("es-CO")}
                        </TableCell>
                        <TableCell className="text-sm">
                          {new Date(receipt.date).toLocaleDateString("es-CO")}
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-1">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setReceiptView(receipt.id)}
                            >
                              <Printer className="w-4 h-4 mr-1" />
                              Ver
                            </Button>
                            {!voided && receipt.paymentId && (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="text-destructive hover:text-destructive"
                                title="Solicitar anulación"
                                onClick={() => setPaymentToVoid({ paymentId: receipt.paymentId, receiptNumber: receipt.receiptNumber, amount: receipt.amount })}
                              >
                                <Ban className="w-4 h-4" />
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
          </TabsContent>

          {/* Tab: Académico */}
          <TabsContent value="academico" className="space-y-4">
            <div className="bg-card rounded-xl border border-border p-6 shadow-card">
              <div className="grid grid-cols-2 gap-4">
                <InfoRow label="Programa ETDH" value={student.class?.name || "-"} />
                <InfoRow label="Semestre" value={student.section?.name || "-"} />
                <InfoRow label="Sede" value={student.sede?.name || "-"} />
                <InfoRow label="Fecha Matrícula"
                  value={new Date(student.enrollmentDate).toLocaleDateString("es-CO")}
                />
                <InfoRow label="Estado" value={
                  <Badge className={getStatusColor(student.status)}>
                    {getStatusLabel(student.status)}
                  </Badge>
                } />
                {student.exalumno && (
                  <InfoRow label="Fecha Salida"
                    value={student.fechaSalida ? new Date(student.fechaSalida).toLocaleDateString("es-CO") : "-"}
                  />
                )}
              </div>
            </div>
          </TabsContent>
        </Tabs>

        {/* Recibo (vista/impresión con QR y marca de anulado) */}
        <ReceiptDialog
          receiptId={receiptView}
          open={!!receiptView}
          onOpenChange={(o) => { if (!o) setReceiptView(null); }}
        />

        {/* Assign Payment Plan Dialog */}
        <Dialog open={assignPlanDialog} onOpenChange={setAssignPlanDialog}>
          <DialogContent className="sm:max-w-[600px] max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>
                {studentPlan ? "Cambiar Plan de Pago" : "Asignar Plan de Pago"}
              </DialogTitle>
              <DialogDescription>
                {studentPlan
                  ? "Selecciona un nuevo plan. El plan anterior será desactivado automáticamente."
                  : "Selecciona un plan de pago y configura los parámetros para el estudiante."}
              </DialogDescription>
            </DialogHeader>

            {/* Warning if student already has a plan */}
            {studentPlan && (
              <Alert className="border-warning/50 bg-warning/10">
                <AlertCircle className="h-4 w-4 text-warning" />
                <AlertDescription>
                  El estudiante tiene actualmente el plan <strong>{studentPlan.paymentPlan.name}</strong>.
                  Al asignar un nuevo plan, el anterior será desactivado y se generarán nuevas cuotas.
                </AlertDescription>
              </Alert>
            )}

            <div className="space-y-4 py-4">
              {/* Plan Selection */}
              <div className="space-y-2">
                <Label>Plan de Pago *</Label>
                <Select
                  value={assignForm.paymentPlanId ? String(assignForm.paymentPlanId) : ""}
                  onValueChange={(val) =>
                    setAssignForm({ ...assignForm, paymentPlanId: Number(val) })
                  }
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Seleccionar plan" />
                  </SelectTrigger>
                  <SelectContent>
                    {paymentPlans?.map((plan) => (
                      <SelectItem key={plan.id} value={String(plan.id)}>
                        {plan.name} - ${plan.tuitionAmount.toLocaleString()} (
                        {getFrequencyLabel(plan.frequency)})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Custom Tuition (Optional) */}
              <div className="space-y-2">
                <Label className="flex items-center gap-2">
                  <DollarSign className="w-4 h-4 text-muted-foreground" />
                  Cuota Personalizada (Opcional)
                </Label>
                <Input
                  type="number"
                  placeholder="Dejar en 0 para usar la cuota del plan"
                  value={assignForm.customTuition || ""}
                  onChange={(e) =>
                    setAssignForm({ ...assignForm, customTuition: Number(e.target.value) })
                  }
                />
              </div>

              {/* Custom Discount (Optional) */}
              <div className="space-y-2">
                <Label className="flex items-center gap-2">
                  <Percent className="w-4 h-4 text-muted-foreground" />
                  Descuento Personalizado % (Opcional)
                </Label>
                <Input
                  type="number"
                  placeholder="Dejar en 0 para usar el descuento del plan"
                  min="0"
                  max="100"
                  value={assignForm.customDiscount || ""}
                  onChange={(e) =>
                    setAssignForm({ ...assignForm, customDiscount: Number(e.target.value) })
                  }
                />
              </div>

              {/* Start Date */}
              <div className="space-y-2">
                <Label className="flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-muted-foreground" />
                  Fecha de Inicio *
                </Label>
                <Input
                  type="date"
                  value={assignForm.startDate}
                  onChange={(e) =>
                    setAssignForm({ ...assignForm, startDate: e.target.value })
                  }
                />
              </div>

              {/* Preview Section */}
              {assignForm.paymentPlanId > 0 && (() => {
                const preview = calculatePreview();
                if (!preview) return null;

                return (
                  <div className="rounded-lg border border-primary/20 bg-primary/5 p-4 space-y-3">
                    <h4 className="font-semibold flex items-center gap-2">
                      <Banknote className="w-4 h-4" />
                      Vista Previa de Costos
                    </h4>
                    <div className="grid grid-cols-2 gap-3 text-sm">
                      <div className="space-y-1">
                        <p className="text-muted-foreground">Matrícula</p>
                        <p className="font-mono font-semibold">
                          ${preview.enrollmentFee.toLocaleString()}
                        </p>
                      </div>
                      <div className="space-y-1">
                        <p className="text-muted-foreground">Cuota Final</p>
                        <p className="font-mono font-semibold text-primary">
                          ${preview.finalTuition.toLocaleString()}
                        </p>
                      </div>
                      <div className="space-y-1">
                        <p className="text-muted-foreground">Número de Cuotas</p>
                        <p className="font-mono font-semibold">{preview.installments}</p>
                      </div>
                      <div className="space-y-1">
                        <p className="text-muted-foreground">Otros Cargos</p>
                        <p className="font-mono font-semibold">
                          ${preview.totalCharges.toLocaleString()}
                        </p>
                      </div>
                      {preview.discountAmount > 0 && (
                        <div className="space-y-1">
                          <p className="text-muted-foreground">Descuento Total</p>
                          <p className="font-mono font-semibold text-success">
                            -${preview.discountAmount.toLocaleString()}
                          </p>
                        </div>
                      )}
                      <div className="space-y-1 col-span-2 pt-2 border-t border-border">
                        <p className="text-muted-foreground">Costo Total</p>
                        <p className="font-mono font-bold text-lg">
                          ${preview.totalCost.toLocaleString()}
                        </p>
                      </div>
                    </div>
                    <div className="text-xs text-muted-foreground pt-2 border-t border-border">
                      Se generarán{" "}
                      <span className="font-semibold">{preview.installments + 1}</span> cuotas:
                      1 de matrícula + {preview.installments} de mensualidad
                      {preview.totalCharges > 0 && " + cargos adicionales"}
                    </div>
                  </div>
                );
              })()}
            </div>

            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => {
                  setAssignPlanDialog(false);
                  setAssignForm({
                    paymentPlanId: 0,
                    customTuition: 0,
                    customDiscount: 0,
                    startDate: new Date().toISOString().split('T')[0],
                  });
                }}
              >
                Cancelar
              </Button>
              <Button
                className="bg-primary hover:bg-primary/90"
                onClick={handleAssignPlan}
                disabled={assignForm.paymentPlanId === 0 || assignPlanMutation.isPending}
              >
                {assignPlanMutation.isPending ? (
                  <>
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                    Asignando...
                  </>
                ) : (
                  <>{studentPlan ? "Cambiar Plan" : "Asignar Plan"}</>
                )}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>

      {/* Anular cuota: solicitud con aprobación */}
      <ReasonDialog
        open={!!feeToVoid}
        onOpenChange={(open) => { if (!open) setFeeToVoid(null); }}
        title="Solicitar anulación de cuota"
        description={feeToVoid ? `${feeToVoid.description || feeToVoid.feeType?.name} por $${(feeToVoid.netAmount ?? feeToVoid.amount).toLocaleString("es-CO")}. Solo se anulan cuotas sin pagos activos; nada se borra.` : undefined}
        destructive
        loading={requestVoidFee.isPending}
        onConfirm={async (reason) => {
          if (!feeToVoid) return;
          try {
            const res = await requestVoidFee.mutateAsync({ feeId: feeToVoid.id, reason });
            toast({ title: "Solicitud enviada", description: res.message });
            setFeeToVoid(null);
          } catch (error: any) {
            toast({ title: "Error", description: error.message, variant: "destructive" });
          }
        }}
      />

      {/* Descuento a una cuota: solicitud con aprobación */}
      <ReasonDialog
        open={!!feeToDiscount}
        onOpenChange={(open) => { if (!open) { setFeeToDiscount(null); setDiscountValue(''); } }}
        title="Solicitar descuento"
        description={feeToDiscount ? `${feeToDiscount.description || feeToDiscount.feeType?.name} — valor $${feeToDiscount.amount.toLocaleString("es-CO")}, saldo $${(feeToDiscount.balance ?? 0).toLocaleString("es-CO")}.` : undefined}
        confirmLabel="Enviar solicitud"
        loading={requestDiscount.isPending}
        onConfirm={async (reason) => {
          if (!feeToDiscount) return;
          const discount = Math.round(Number(discountValue));
          if (!discount || discount <= 0) {
            toast({ title: "Indique el valor del descuento", variant: "destructive" });
            return;
          }
          try {
            const res = await requestDiscount.mutateAsync({ feeId: feeToDiscount.id, discount, reason });
            toast({ title: "Solicitud enviada", description: res.message });
            setFeeToDiscount(null);
            setDiscountValue('');
          } catch (error: any) {
            toast({ title: "Error", description: error.message, variant: "destructive" });
          }
        }}
      >
        <div className="space-y-2">
          <Label>Valor total del descuento (reemplaza el descuento actual)</Label>
          <Input type="number" min={0} value={discountValue} onChange={(e) => setDiscountValue(e.target.value)} placeholder="0" />
        </div>
      </ReasonDialog>

      {/* Bulk Edit Dialog */}
      <Dialog open={bulkEditDialog} onOpenChange={setBulkEditDialog}>
        <DialogContent className="sm:max-w-[400px]">
          <DialogHeader>
            <DialogTitle>Editar {selectedFeeIds.size} cuotas</DialogTitle>
            <DialogDescription>
              Solo se modifican los campos que completes. El cambio de fecha se aplica de inmediato;
              el cambio de monto se envía como solicitud a un administrador.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label>Monto</Label>
              <Input
                type="number"
                placeholder="Nuevo monto (dejar vacío para no cambiar)"
                value={bulkEditForm.amount}
                onChange={(e) => setBulkEditForm({ ...bulkEditForm, amount: e.target.value })}
              />
            </div>
            <div>
              <Label>Fecha de vencimiento</Label>
              <Input
                type="date"
                value={bulkEditForm.dueDate}
                onChange={(e) => setBulkEditForm({ ...bulkEditForm, dueDate: e.target.value })}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setBulkEditDialog(false)}>Cancelar</Button>
            <Button
              disabled={updateFee.isPending || (!bulkEditForm.amount && !bulkEditForm.dueDate)}
              onClick={async () => {
                let pendingApproval = 0;
                try {
                  for (const feeId of selectedFeeIds) {
                    const updates: { feeId: number; amount?: number; dueDate?: string } = { feeId };
                    if (bulkEditForm.amount) updates.amount = Math.round(parseFloat(bulkEditForm.amount));
                    if (bulkEditForm.dueDate) updates.dueDate = bulkEditForm.dueDate;
                    const res: any = await updateFee.mutateAsync(updates);
                    if (res?.request) pendingApproval++;
                  }
                  toast({
                    title: `${selectedFeeIds.size} cuotas procesadas`,
                    description: pendingApproval > 0 ? `${pendingApproval} cambio(s) de monto quedaron pendientes de aprobación.` : undefined,
                  });
                  setSelectedFeeIds(new Set());
                  setBulkEditDialog(false);
                } catch (err: any) {
                  toast({ title: "Error", description: err.message, variant: "destructive" });
                }
              }}
            >
              Guardar cambios
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Anular pago (y su recibo): solicitud con aprobación */}
      <ReasonDialog
        open={!!paymentToVoid}
        onOpenChange={(open) => { if (!open) setPaymentToVoid(null); }}
        title="Solicitar anulación de pago"
        description={paymentToVoid ? `Recibo ${paymentToVoid.receiptNumber} por $${paymentToVoid.amount.toLocaleString("es-CO")}. El recibo quedará ANULADO (no se borra) cuando otro administrador apruebe, y la deuda volverá a quedar pendiente.` : undefined}
        destructive
        loading={requestVoidPayment.isPending}
        onConfirm={async (reason) => {
          if (!paymentToVoid) return;
          try {
            const res = await requestVoidPayment.mutateAsync({ paymentId: paymentToVoid.paymentId, reason });
            toast({ title: "Solicitud enviada", description: res.message });
            setPaymentToVoid(null);
          } catch (error: any) {
            toast({ title: "Error", description: error.message, variant: "destructive" });
          }
        }}
      />
      {canEnroll && (
        <MatricularDialog
          open={enrollOpen}
          onOpenChange={setEnrollOpen}
          preset={{ studentId: student.id, studentLabel: `${student.name} ${student.lastName || ''}`.trim(), organizationId: (student as any).organizationId ?? null }}
        />
      )}
    </MainLayout>
  );
}

// Helper component
function InfoRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex justify-between items-center py-2 border-b border-border">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className="text-sm font-medium">{value}</span>
    </div>
  );
}

function getFrequencyLabel(frequency: string) {
  const labels: Record<string, string> = {
    WEEKLY: 'Semanal',
    BIWEEKLY: 'Quincenal',
    MONTHLY: 'Mensual',
    QUARTERLY: 'Trimestral',
    YEARLY: 'Anual',
  };
  return labels[frequency] || frequency;
}

function getStatusColor(status: string) {
  const colors: Record<string, string> = {
    PAID: 'bg-success/10 text-success',
    PARTIAL: 'bg-warning/10 text-warning',
    PENDING: 'bg-secondary/10 text-secondary',
    OVERDUE: 'bg-destructive/10 text-destructive',
    VOIDED: 'bg-muted text-muted-foreground line-through',
    active: 'bg-success/10 text-success',
    inactive: 'bg-secondary/10 text-secondary',
  };
  return colors[status] || '';
}

function getStatusLabel(status: string) {
  const labels: Record<string, string> = {
    PAID: 'Pagado',
    PARTIAL: 'Parcial/Abono',
    PENDING: 'Pendiente',
    OVERDUE: 'Vencido',
    VOIDED: 'Anulada',
    active: 'Activo',
    inactive: 'Inactivo',
  };
  return labels[status] || status;
}

function getMethodLabel(method: string) {
  const labels: Record<string, string> = {
    CASH: 'Efectivo',
    TRANSFER: 'Transferencia',
    CHECK: 'Cheque',
    BALANCE: 'Saldo',
  };
  return labels[method] || method;
}
