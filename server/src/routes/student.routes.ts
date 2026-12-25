import { Router } from 'express';
import { getStudents, getStudent, createStudent, updateStudent, deleteStudent, addStudentBalance, payFeeWithBalance } from '../controllers/student.controller';
import { getStatement, issueCertificate, listCertificates } from '../controllers/statement.controller';
import { authenticate, requireRole, requirePerm } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { createStudentSchema, updateStudentSchema } from '../schemas/student.schema';

const router = Router();

router.get('/', authenticate, requirePerm('STUDENTS_VIEW'), getStudents);
router.get('/:id', authenticate, requirePerm('STUDENTS_VIEW'), getStudent);
router.post('/', authenticate, requireRole('SUPER_ADMIN', 'ADMIN'), validate(createStudentSchema), createStudent);
router.put('/:id', authenticate, requireRole('SUPER_ADMIN', 'ADMIN'), validate(updateStudentSchema), updateStudent);
router.delete('/:id', authenticate, requireRole('SUPER_ADMIN', 'ADMIN'), deleteStudent);
router.post('/pay-with-balance', authenticate, requirePerm('FIN_COLLECT'), payFeeWithBalance);
router.post('/:id/balance', authenticate, requirePerm('FIN_COLLECT'), addStudentBalance);
router.get('/:id/statement', authenticate, requirePerm('FIN_COLLECT'), getStatement);
router.get('/:id/certificates', authenticate, requirePerm('FIN_COLLECT'), listCertificates);
router.post('/:id/certificates', authenticate, requirePerm('FIN_COLLECT'), issueCertificate);

export { router as studentRouter };
