import { Router } from 'express';
import { authenticate, requirePerm } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { createEnrollmentSchema, enrollmentStatusSchema, createPeriodSchema, classPeriodSchema } from '../schemas/enrollment.schema';
import {
  getEnrollmentOptions, listEnrollments, getPending, getSuggestion, getStudentEnrollments, postEnrollment,
  postEnrollmentStatus, postVoidRequest, getPeriods, postPeriod, putClassPeriod,
} from '../controllers/enrollment.controller';

const router = Router();

router.get('/options', authenticate, requirePerm('ENROLL'), getEnrollmentOptions);
router.get('/periods', authenticate, requirePerm('ENROLL'), getPeriods);
router.post('/periods', authenticate, requirePerm('ENROLL_MANAGE'), validate(createPeriodSchema), postPeriod);
router.put('/classes/:id', authenticate, requirePerm('ENROLL_MANAGE'), validate(classPeriodSchema), putClassPeriod);
router.get('/pending', authenticate, requirePerm('ENROLL'), getPending);
router.get('/suggest', authenticate, requirePerm('ENROLL'), getSuggestion);
router.get('/student/:studentId', authenticate, requirePerm('STUDENTS_VIEW'), getStudentEnrollments);
router.get('/', authenticate, requirePerm('ENROLL'), listEnrollments);
router.post('/', authenticate, requirePerm('ENROLL'), validate(createEnrollmentSchema), postEnrollment);
router.post('/:id/status', authenticate, requirePerm('ENROLL_MANAGE'), validate(enrollmentStatusSchema), postEnrollmentStatus);
router.post('/:id/void-request', authenticate, requirePerm('ENROLL'), postVoidRequest);

export { router as enrollmentRouter };
