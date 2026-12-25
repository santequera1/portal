import { Router } from 'express';
import { getAttendance, submitAttendance, getAttendanceReport, getAttendanceSummary } from '../controllers/attendance.controller';
import { authenticate, requireRole, requirePerm } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { submitAttendanceSchema } from '../schemas/attendance.schema';

const router = Router();

router.get('/', authenticate, requirePerm('ACADEMIC_VIEW'), getAttendance);
router.post('/', authenticate, requireRole('SUPER_ADMIN', 'ADMIN', 'TEACHER'), validate(submitAttendanceSchema), submitAttendance);
router.get('/report', authenticate, requirePerm('ACADEMIC_VIEW'), getAttendanceReport);
router.get('/summary', authenticate, requirePerm('ACADEMIC_VIEW'), getAttendanceSummary);

export { router as attendanceRouter };
