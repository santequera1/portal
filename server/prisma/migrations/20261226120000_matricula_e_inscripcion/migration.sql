-- Matrícula por periodo e inscripción en línea (26/12/2026)

-- DropIndex
DROP INDEX "StudentPaymentPlan_studentId_paymentPlanId_active_key";

-- AlterTable
ALTER TABLE "StudentPaymentPlan" ADD COLUMN "enrollmentId" INTEGER;

-- AlterTable
ALTER TABLE "Fee" ADD COLUMN "enrollmentId" INTEGER;

-- CreateTable
CREATE TABLE "Enrollment" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "number" TEXT,
    "studentId" INTEGER NOT NULL,
    "organizationId" INTEGER NOT NULL,
    "sedeId" INTEGER,
    "academicSessionId" INTEGER NOT NULL,
    "classId" INTEGER NOT NULL,
    "sectionId" INTEGER NOT NULL,
    "semester" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'ACTIVA',
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "applicationId" INTEGER,
    "promotedFromId" INTEGER,
    "studentPaymentPlanId" INTEGER,
    "enrolledAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "enrolledById" INTEGER,
    "endedAt" DATETIME,
    "endReason" TEXT,
    "notes" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Enrollment_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Enrollment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Enrollment_academicSessionId_fkey" FOREIGN KEY ("academicSessionId") REFERENCES "AcademicSession" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Enrollment_classId_fkey" FOREIGN KEY ("classId") REFERENCES "Class" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Enrollment_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "Section" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "DocumentRequirement" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "organizationId" INTEGER NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "required" BOOLEAN NOT NULL DEFAULT true,
    "appliesTo" TEXT NOT NULL DEFAULT 'ALL',
    "sortOrder" INTEGER NOT NULL DEFAULT 99,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "LegalVersion" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "organizationId" INTEGER,
    "type" TEXT NOT NULL DEFAULT 'DATOS',
    "version" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "createdById" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "LegalAcceptance" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "legalVersionId" INTEGER NOT NULL,
    "applicationId" INTEGER,
    "acceptedName" TEXT NOT NULL,
    "acceptedDoc" TEXT NOT NULL,
    "onBehalf" TEXT NOT NULL,
    "ip" TEXT,
    "userAgent" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LegalAcceptance_legalVersionId_fkey" FOREIGN KEY ("legalVersionId") REFERENCES "LegalVersion" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "LegalAcceptance_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Application" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "number" TEXT NOT NULL,
    "accessHash" TEXT NOT NULL,
    "organizationId" INTEGER NOT NULL,
    "sedeId" INTEGER,
    "targetClassId" INTEGER NOT NULL,
    "academicSessionId" INTEGER,
    "semester" INTEGER,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT NOT NULL,
    "docType" TEXT NOT NULL,
    "docNumber" TEXT NOT NULL,
    "birthDate" DATETIME,
    "gender" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "isMinor" BOOLEAN NOT NULL DEFAULT false,
    "guardianName" TEXT,
    "guardianDocType" TEXT,
    "guardianDoc" TEXT,
    "guardianPhone" TEXT,
    "guardianEmail" TEXT,
    "guardianRelationship" TEXT,
    "data" TEXT NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL DEFAULT 'BORRADOR',
    "source" TEXT NOT NULL DEFAULT 'WEB',
    "correctionNote" TEXT,
    "decisionReason" TEXT,
    "reviewerId" INTEGER,
    "submittedAt" DATETIME,
    "decidedAt" DATETIME,
    "studentId" INTEGER,
    "enrollmentId" INTEGER,
    "createdIp" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Application_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "StudentDocument" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "applicationId" INTEGER,
    "studentId" INTEGER,
    "requirementCode" TEXT NOT NULL,
    "requirementName" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'EN_REVISION',
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "storagePath" TEXT NOT NULL,
    "rejectionCode" TEXT,
    "rejectionNote" TEXT,
    "reviewedById" INTEGER,
    "reviewedAt" DATETIME,
    "uploadedById" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StudentDocument_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- Columnas nuevas en tablas existentes (ADD COLUMN, sin reconstruir tablas)
ALTER TABLE "Organization" ADD COLUMN "registrationOpen" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "AcademicSession" ADD COLUMN "organizationId" INTEGER;
ALTER TABLE "AcademicSession" ADD COLUMN "type" TEXT NOT NULL DEFAULT 'ANUAL';
ALTER TABLE "Class" ADD COLUMN "periodType" TEXT NOT NULL DEFAULT 'ANUAL';
ALTER TABLE "Class" ADD COLUMN "totalSemesters" INTEGER;

-- CreateIndex
CREATE UNIQUE INDEX "Enrollment_number_key" ON "Enrollment"("number");

-- CreateIndex
CREATE INDEX "Enrollment_studentId_idx" ON "Enrollment"("studentId");

-- CreateIndex
CREATE INDEX "Enrollment_academicSessionId_classId_status_idx" ON "Enrollment"("academicSessionId", "classId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentRequirement_organizationId_code_key" ON "DocumentRequirement"("organizationId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "LegalVersion_organizationId_type_version_key" ON "LegalVersion"("organizationId", "type", "version");

-- CreateIndex
CREATE UNIQUE INDEX "Application_number_key" ON "Application"("number");

-- CreateIndex
CREATE INDEX "Application_status_organizationId_idx" ON "Application"("status", "organizationId");

-- CreateIndex
CREATE INDEX "Application_docNumber_idx" ON "Application"("docNumber");

-- CreateIndex
CREATE INDEX "StudentDocument_applicationId_requirementCode_idx" ON "StudentDocument"("applicationId", "requirementCode");

-- CreateIndex
CREATE INDEX "StudentDocument_studentId_idx" ON "StudentDocument"("studentId");

-- CreateIndex
CREATE INDEX "StudentDocument_status_createdAt_idx" ON "StudentDocument"("status", "createdAt");

-- CreateIndex
CREATE INDEX "StudentPaymentPlan_studentId_active_idx" ON "StudentPaymentPlan"("studentId", "active");

-- CreateIndex
CREATE INDEX "Fee_enrollmentId_idx" ON "Fee"("enrollmentId");


-- ============================================================
-- DATOS INICIALES (fechas en milisegundos UTC, como las guarda Prisma)
-- ============================================================

-- Duración de cada curso: Ciclo V y VI de Minerva y los programas de Fundisalud van por semestre
UPDATE "Class" SET "periodType" = 'SEMESTRAL' WHERE "category" = 'TECNICA';
UPDATE "Class" SET "periodType" = 'SEMESTRAL'
 WHERE "order" IN (10, 11) AND "organizationId" IN (SELECT "id" FROM "Organization" WHERE "code" = 'MINERVA');

-- Periodos por institución: 2026 (histórico) y 2027
INSERT INTO "AcademicSession" ("name", "startDate", "endDate", "isActive", "createdAt", "organizationId", "type")
SELECT '2026', 1767225600000, 1798675200000, false, CAST(strftime('%s','now') AS INTEGER) * 1000, "id", 'ANUAL'
  FROM "Organization" WHERE "code" = 'MINERVA';
INSERT INTO "AcademicSession" ("name", "startDate", "endDate", "isActive", "createdAt", "organizationId", "type")
SELECT '2027', 1801440000000, 1827532800000, false, CAST(strftime('%s','now') AS INTEGER) * 1000, "id", 'ANUAL'
  FROM "Organization" WHERE "code" = 'MINERVA';
INSERT INTO "AcademicSession" ("name", "startDate", "endDate", "isActive", "createdAt", "organizationId", "type")
SELECT '2026', 1767225600000, 1798675200000, false, CAST(strftime('%s','now') AS INTEGER) * 1000, "id", 'SEMESTRAL'
  FROM "Organization" WHERE "code" = 'FUNDISALUD';
INSERT INTO "AcademicSession" ("name", "startDate", "endDate", "isActive", "createdAt", "organizationId", "type")
SELECT '2027-1', 1801440000000, 1814313600000, false, CAST(strftime('%s','now') AS INTEGER) * 1000, "id", 'SEMESTRAL'
  FROM "Organization" WHERE "code" = 'FUNDISALUD';
INSERT INTO "AcademicSession" ("name", "startDate", "endDate", "isActive", "createdAt", "organizationId", "type")
SELECT '2027-2', 1814400000000, 1828828800000, false, CAST(strftime('%s','now') AS INTEGER) * 1000, "id", 'SEMESTRAL'
  FROM "Organization" WHERE "code" = 'FUNDISALUD';

-- Cada estudiante de hoy queda con su matrícula 2026 (histórica: sin número ni cobros)
INSERT INTO "Enrollment" ("studentId", "organizationId", "sedeId", "academicSessionId", "classId", "sectionId", "semester",
                          "status", "source", "enrolledAt", "notes", "createdAt", "updatedAt")
SELECT s."id", c."organizationId", s."sedeId",
       (SELECT a."id" FROM "AcademicSession" a WHERE a."organizationId" = c."organizationId" AND a."name" = '2026'),
       s."classId", s."sectionId", s."semester",
       CASE WHEN s."status" = 'active' THEN 'ACTIVA' ELSE 'RETIRADA' END,
       'HISTORICO', s."enrollmentDate",
       'Matrícula 2026 registrada al pasar al modelo por periodos (2026 sin control de pagos).',
       CAST(strftime('%s','now') AS INTEGER) * 1000, CAST(strftime('%s','now') AS INTEGER) * 1000
  FROM "Student" s JOIN "Class" c ON c."id" = s."classId"
 WHERE c."organizationId" IS NOT NULL;

-- Documentos que pide cada institución (por confirmar con cada una; se editan en Solicitudes)
INSERT INTO "DocumentRequirement" ("organizationId", "code", "name", "description", "required", "appliesTo", "sortOrder", "active", "createdAt")
SELECT o."id", r.code, r.name, r.description, r.required, r.appliesTo, r.sortOrder, true, CAST(strftime('%s','now') AS INTEGER) * 1000
  FROM "Organization" o
  JOIN (
    SELECT 'MINERVA' AS org, 'DOC_IDENTIDAD' AS code, 'Documento de identidad del estudiante' AS name, 'Tarjeta de identidad o cédula, por ambas caras.' AS description, true AS required, 'ALL' AS appliesTo, 1 AS sortOrder
    UNION ALL SELECT 'MINERVA', 'REGISTRO_CIVIL', 'Registro civil de nacimiento', NULL, true, 'MINOR', 2
    UNION ALL SELECT 'MINERVA', 'FOTO', 'Foto tipo documento', 'Fondo blanco, rostro descubierto.', true, 'ALL', 3
    UNION ALL SELECT 'MINERVA', 'CERT_ESTUDIOS', 'Certificado del último grado aprobado', 'Certificado de notas o boletín final.', true, 'ALL', 4
    UNION ALL SELECT 'MINERVA', 'CERT_SALUD', 'Certificado de afiliación a salud', 'EPS o Sisbén.', true, 'ALL', 5
    UNION ALL SELECT 'MINERVA', 'DOC_ACUDIENTE', 'Documento de identidad del acudiente', 'Cédula del acudiente, por ambas caras.', true, 'MINOR', 6
    UNION ALL SELECT 'FUNDISALUD', 'DOC_IDENTIDAD', 'Documento de identidad', 'Cédula o tarjeta de identidad, por ambas caras.', true, 'ALL', 1
    UNION ALL SELECT 'FUNDISALUD', 'FOTO', 'Foto tipo documento', 'Fondo blanco, rostro descubierto.', true, 'ALL', 2
    UNION ALL SELECT 'FUNDISALUD', 'CERT_ESTUDIOS', 'Certificado de estudios', 'Diploma o acta de bachiller, o certificado del último grado aprobado.', true, 'ALL', 3
    UNION ALL SELECT 'FUNDISALUD', 'CERT_SALUD', 'Certificado de afiliación a salud', 'EPS o Sisbén.', true, 'ALL', 4
    UNION ALL SELECT 'FUNDISALUD', 'DOC_ACUDIENTE', 'Documento de identidad del acudiente', 'Solo si el estudiante es menor de edad.', true, 'MINOR', 5
    UNION ALL SELECT 'FUNDISALUD', 'CARNE_VACUNAS', 'Carné de vacunación', 'Para los programas del área de la salud.', false, 'ALL', 6
  ) r ON r.org = o."code";

-- Autorización de datos personales, versión 1.0 por institución (debe revisarla su abogado antes de abrir la inscripción)
INSERT INTO "LegalVersion" ("organizationId", "type", "version", "title", "text", "createdAt")
SELECT o."id", 'DATOS', '1.0', 'Autorización para el tratamiento de datos personales',
  'De acuerdo con la Ley 1581 de 2012 y sus normas reglamentarias, autorizo a ' || o."name" ||
  ' para recolectar, guardar, usar y actualizar los datos personales que entrego en esta solicitud, incluidos los de un menor de edad cuando actúo como su representante legal o acudiente.' || char(10) || char(10) ||
  'Los datos se usarán para estudiar la solicitud de inscripción, hacer la matrícula, llevar el registro académico y financiero, expedir constancias y certificados, y comunicarme información de la institución.' || char(10) || char(10) ||
  'Sé que responder preguntas sobre datos sensibles (como la salud) o sobre menores de edad es facultativo, y que los datos de los menores se tratan respetando su interés superior. Puedo conocer, actualizar, rectificar y suprimir mis datos, y revocar esta autorización, en la secretaría de la institución.' || char(10) || char(10) ||
  'Declaro que la información que entrego es verdadera.',
  CAST(strftime('%s','now') AS INTEGER) * 1000
  FROM "Organization" o WHERE o."code" IN ('MINERVA', 'FUNDISALUD');
