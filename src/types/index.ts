export interface Organization {
  id: number;
  name: string;
  code: string;
  _count?: { classes: number; students: number; subjects: number; sedes: number };
}

export interface Sede {
  id: number;
  name: string;
  address?: string;
  phone?: string;
  organizationId: number;
  organization?: Organization;
}

export interface User {
  id: number;
  email: string;
  name: string;
  role: UserRole;
  phone?: string;
  address?: string;
  cargo?: string;
  avatar?: string;
  active: boolean;
}

export type UserRole = 'SUPER_ADMIN' | 'ADMIN' | 'TEACHER' | 'ACCOUNTANT' | 'CASHIER' | 'ASSISTANT' | 'STUDENT' | 'PARENT';

export interface Student {
  id: number;
  admissionNo: string;
  name: string;
  lastName?: string;
  dateOfBirth?: string;
  gender: string;
  bloodGroup?: string;
  religion?: string;
  nationality?: string;
  photo?: string;
  email?: string;
  phone?: string;

  // Identificacion
  tipoIdentificacion?: string;
  numeroIdentificacion?: string;
  fechaExpedicion?: string;
  lugarExpedicion?: string;
  lugarNacimiento?: string;

  // Seguridad Social
  tipoSalud?: string;
  numeroContrato?: string;
  numeroPoliza?: string;
  numeroCotizacion?: string;
  certificado?: string;
  eps?: string;

  // Responsable / Acudiente
  responsableTipo?: string;
  fatherName?: string;
  fatherPhone?: string;
  fatherEmail?: string;
  fatherOccupation?: string;
  motherName?: string;
  motherPhone?: string;
  acudienteNombre?: string;
  acudienteTelefono?: string;
  acudienteEmail?: string;
  acudienteOcupacion?: string;

  address?: string;
  classId: number;
  sectionId: number;
  organizationId?: number;
  sedeId?: number;
  balance?: number;
  enrollmentDate: string;
  exalumno?: boolean;
  fechaSalida?: string;
  status: 'active' | 'inactive' | 'graduated' | 'transferred';
  class: ClassInfo;
  section: SectionInfo;
  sede?: Sede;
  organization?: Organization;
  receipts?: Receipt[];
  financialSummary?: FinancialSummary;
  createdAt: string;
  updatedAt: string;
}

export interface ClassSubjectInfo {
  id: number;
  classId: number;
  subjectId: number;
  class?: ClassInfo;
  subject?: SubjectInfo;
}

export interface ClassInfo {
  id: number;
  name: string;
  order: number;
  sessionId: number;
  category?: 'REGULAR' | 'TECNICA';
  organizationId?: number;
  sections?: SectionInfo[];
  classSubjects?: ClassSubjectInfo[];
  _count?: { students: number };
}

export interface SectionInfo {
  id: number;
  name: string;
  classId: number;
  _count?: { students: number };
}

export interface SubjectInfo {
  id: number;
  name: string;
  code: string;
  organizationId?: number;
  classSubjects?: ClassSubjectInfo[];
}

export interface SearchResult {
  id: number;
  name: string;
  type: 'STUDENT' | 'TEACHER' | 'THIRD_PARTY';
  detail: string;
}

export interface AcademicSession {
  id: number;
  name: string;
  startDate: string;
  endDate: string;
  isActive: boolean;
}

export interface StaffMember {
  id: number;
  name: string;
  department?: string;
  designation?: string;
  phone?: string;
  email?: string;
  joinDate: string;
  userId?: number;
  user?: { id: number; email: string; role: string; active: boolean };
  teacherAssignments?: TeacherAssignment[];
  staffOrgs?: Array<{ id: number; organizationId: number; organization?: Organization }>;
}

export interface TeacherAssignment {
  id: number;
  teacherId: number;
  subjectId: number;
  classId: number;
  sectionId: number;
  teacher?: StaffMember;
  subject?: SubjectInfo;
  class?: ClassInfo;
  section?: SectionInfo;
}

export interface Attendance {
  id: number;
  studentId: number;
  sectionId: number;
  date: string;
  status: AttendanceStatus;
  remarks?: string;
  student?: { id: number; name: string; admissionNo: string };
}

export type AttendanceStatus = 'PRESENT' | 'ABSENT' | 'LATE' | 'HALF_DAY' | 'HOLIDAY';

export interface Fee {
  id: number;
  studentId: number;
  feeTypeId: number;
  /** Valor bruto */
  amount: number;
  discount?: number;
  discountReason?: string | null;
  /** amount - discount */
  netAmount?: number;
  dueDate: string;
  description?: string | null;
  /** Estado efectivo: incluye OVERDUE calculado por fecha */
  status: FeeStatus;
  storedStatus?: FeeStatus;
  source?: 'MANUAL' | 'IMPORT' | 'PLAN' | 'SURCHARGE';
  studentPaymentPlanId?: number;
  installmentNumber?: number;
  voidReason?: string | null;
  student?: { id: number; name: string; lastName?: string; admissionNo: string; numeroIdentificacion?: string; class: ClassInfo; section: SectionInfo; organization?: Organization };
  feeType?: FeeType;
  /** Pagos activos aplicados a esta cuota (amount = parte aplicada a la cuota) */
  payments?: Payment[];
  totalPaid?: number;
  balance?: number;
}

export type FeeStatus = 'PAID' | 'PARTIAL' | 'PENDING' | 'OVERDUE' | 'VOIDED';

export interface FeeType {
  id: number;
  name: string;
  sortOrder?: number;
}

export type PaymentMethod = 'CASH' | 'TRANSFER' | 'CARD' | 'CHECK' | 'BALANCE';

export interface PaymentAllocation {
  id: number;
  paymentId: number;
  feeId: number | null;
  amount: number;
  fee?: Fee | null;
}

export interface Payment {
  id: number;
  studentId: number;
  organizationId?: number;
  /** Total del pago (o, en payments de una cuota, la parte aplicada a esa cuota) */
  amount: number;
  totalPaymentAmount?: number;
  method: PaymentMethod | string;
  bank?: string | null;
  reference?: string | null;
  payerName?: string | null;
  payerDocument?: string | null;
  notes?: string | null;
  paidAt: string;
  /** Alias de paidAt (compatibilidad) */
  date?: string;
  source?: 'CASHIER' | 'HISTORICAL' | 'IMPORT' | 'BALANCE';
  status: 'ACTIVE' | 'VOIDED';
  receivedById?: number;
  receivedBy?: { id: number; name: string };
  cashSessionId?: number | null;
  voidedAt?: string | null;
  voidReason?: string | null;
  allocations?: PaymentAllocation[];
  receipt?: Receipt;
  student?: any;
  attachments?: Attachment[];
}

export interface Receipt {
  id: number;
  receiptNumber: string;
  verificationCode?: string;
  paymentId: number;
  studentId: number;
  organizationId?: number;
  concept: string;
  amount: number;
  date: string;
  notes?: string | null;
  status?: 'VALID' | 'VOIDED';
  printCount?: number;
  voidedAt?: string | null;
  voidReason?: string | null;
  payment?: Payment;
  student?: any;
}

export interface Attachment {
  id: number;
  entityType: string;
  entityId: number;
  fileName: string;
  mimeType: string;
  size: number;
  sha256?: string;
  createdAt?: string;
  duplicateWarning?: string | null;
}

export interface CashSession {
  id: number;
  userId: number;
  organizationId?: number | null;
  openedAt: string;
  openingAmount: number;
  openingNotes?: string | null;
  closedAt?: string | null;
  expectedCash?: number | null;
  declaredCash?: number | null;
  difference?: number | null;
  totalsByMethod?: Record<string, number> | string | null;
  closingNotes?: string | null;
  status: 'OPEN' | 'CLOSED' | 'REVIEWED';
  reviewedAt?: string | null;
  reviewNotes?: string | null;
  user?: { id: number; name: string; role: string };
  reviewedBy?: { id: number; name: string } | null;
  organization?: Organization | null;
  _count?: { payments: number };
}

export interface CashTotals {
  byMethod: Record<string, number>;
  paymentsCount: number;
  voidedCount: number;
  totalCollected: number;
  cashIn: number;
  cashExpenses: number;
  expectedCash: number;
}

export type ApprovalType = 'VOID_PAYMENT' | 'VOID_FEE' | 'EDIT_FEE' | 'DISCOUNT_FEE' | 'HISTORICAL_PAYMENT' | 'VOID_TRANSACTION' | 'VOID_ENROLLMENT';

export interface ApprovalRequest {
  id: number;
  type: ApprovalType;
  typeLabel?: string;
  entityType: string;
  entityId: number | null;
  payload: any;
  summary: string;
  reason: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED' | 'FAILED';
  requestedById: number;
  requestedBy?: { id: number; name: string; role: string };
  reviewedBy?: { id: number; name: string } | null;
  reviewedAt?: string | null;
  reviewNotes?: string | null;
  createdAt: string;
  attachments?: Attachment[];
}

export interface PaymentClaim {
  id: number;
  claimNumber: string;
  studentId: number;
  claimantName: string;
  claimantPhone?: string | null;
  claimantDocument?: string | null;
  claimedAmount: number;
  claimedDate?: string | null;
  claimedMethod?: string | null;
  claimedReference?: string | null;
  claimedReceiptInfo?: string | null;
  receivedByName?: string | null;
  description: string;
  status: 'OPEN' | 'INVESTIGATING' | 'VALIDATED' | 'REJECTED';
  resolution?: string | null;
  resultingRequestId?: number | null;
  createdAt: string;
  resolvedAt?: string | null;
  student?: any;
  notes?: Array<{ id: number; text: string; createdBy: string; createdAt: string }>;
  attachments?: Attachment[];
  request?: ApprovalRequest | null;
}

export interface AuditLogEntry {
  id: number;
  createdAt: string;
  userId?: number | null;
  userName?: string | null;
  userRole?: string | null;
  action: string;
  entityType: string;
  entityId?: number | null;
  summary: string;
  before?: any;
  after?: any;
  ip?: string | null;
  hash: string;
}

export interface Certificate {
  id: number;
  number: string;
  verificationCode: string;
  type: 'PAZ_Y_SALVO' | 'ESTADO_CUENTA';
  studentId: number;
  scope?: 'TOTAL' | 'A_LA_FECHA' | null;
  snapshot: any;
  status: 'VALID' | 'VOIDED';
  createdAt: string;
}

export interface StudentStatement {
  student: Student & { organization?: Organization; class?: ClassInfo; section?: SectionInfo };
  asOf: string;
  fees: Fee[];
  payments: Payment[];
  totals: { charged: number; discounts: number; paid: number; balance: number; dueToDate: number; notYetDue: number; credit: number };
}

export interface FinancialSummary {
  totalFees: number;
  totalPaid: number;
  totalPending: number;
  nextPaymentDue: string | null;
  nextPaymentAmount: number;
  conceptBreakdown: ConceptBreakdown[];
}

export interface ConceptBreakdown {
  name: string;
  total: number;
  paid: number;
  pending: number;
  count: number;
}

export type PaymentFrequency = 'WEEKLY' | 'BIWEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'YEARLY' | 'CUSTOM';

export interface PaymentPlan {
  id: number;
  name: string;
  description?: string;
  enrollmentFee: number;
  tuitionAmount: number;
  frequency: PaymentFrequency;
  installments: number;
  totalSemesters: number;
  materialsCharge: number;
  uniformCharge: number;
  transportCharge: number;
  discountPercent: number;
  startDate?: string;
  endDate?: string;
  createdAt: string;
  updatedAt: string;
}

export interface StudentPaymentPlan {
  id: number;
  studentId: number;
  paymentPlanId: number;
  customTuition?: number;
  customDiscount?: number;
  active: boolean;
  startDate: string;
  endDate?: string;
  paymentPlan: PaymentPlan;
}

export interface Transaction {
  id: number;
  type: 'INCOME' | 'EXPENSE';
  description: string;
  amount: number;
  date: string;
  category: string;
  status: string;
  paymentMethod?: string | null;
  bank?: string | null;
  reference?: string | null;
  personName?: string | null;
  notes?: string | null;
  paymentId?: number | null;
  payment?: { id: number; receipt?: { id: number; receiptNumber: string } | null } | null;
  voidReason?: string | null;
  organizationId?: number;
}

export interface ExamGroup {
  id: number;
  name: string;
  sessionId: number;
  _count?: { exams: number };
}

export interface Exam {
  id: number;
  examGroupId: number;
  subjectId: number;
  classId: number;
  date: string;
  startTime?: string;
  duration?: number;
  maxMarks: number;
  subject?: SubjectInfo;
  class?: ClassInfo;
  examGroup?: ExamGroup;
  _count?: { marks: number };
}

export interface Mark {
  id: number;
  examId: number;
  studentId: number;
  marksObtained: number;
  remarks?: string;
  student?: { id: number; name: string; admissionNo: string };
  exam?: Exam;
}

export interface GradeScale {
  id: number;
  name: string;
  minMarks: number;
  maxMarks: number;
  grade: string;
  gpa: number;
}

export interface AppEvent {
  id: number | string;
  title: string;
  description?: string;
  date: string;
  time?: string;
  location?: string;
  type: 'exam' | 'meeting' | 'event' | 'deadline';
}

export interface DashboardStats {
  totalStudents: number;
  activeStaff: number;
  teacherCount: number;
  adminCount: number;
  monthlyIncome: number;
  monthlyExpense: number;
  incomeGrowth: number;
  attendanceToday: {
    present: number;
    absent: number;
    total: number;
    percentage: number;
  };
  attendanceWeekly: Array<{ day: string; presentes: number; ausentes: number }>;
  financeMonthly: Array<{ month: string; ingresos: number; egresos: number }>;
  studentDistribution: Array<{ name: string; value: number; color: string }>;
  pendingFees: Array<{ id: number; name: string; class: string; amount: number; daysOverdue: number }>;
  upcomingEvents: Array<{ id: string; title: string; date: string; time: string; location: string; type: string }>;
  recentActivity: Array<{ id: string; type: string; title: string; description: string; time: string }>;
  academicSession: string;
  /** Periodo que se está trabajando en la institución elegida */
  currentPeriod?: { id: number; name: string; type: string; startDate: string; endDate: string } | null;
  enrolledInPeriod?: number | null;
  /** Estudiantes con matrícula anterior que faltan por matricular (solo para quien matricula) */
  pendingEnrollment?: number | null;
  financeHidden?: boolean;
}

export interface Schedule {
  id: number;
  title: string;
  description?: string;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  room?: string;
  classId?: number;
  sectionId?: number;
  subjectId?: number;
  teacherId?: number;
  organizationId?: number;
  class?: ClassInfo;
  section?: SectionInfo;
  subject?: SubjectInfo;
  teacher?: StaffMember;
}

export interface PaginatedResponse<T> {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  [key: string]: any;
}
