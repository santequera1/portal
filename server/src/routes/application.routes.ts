import { Router } from 'express';
import { authenticate, requirePerm } from '../middleware/auth';
import {
  uploadOne, getApplications, getPendingCount, getApplication, getDocumentFile, postReviewDocument, postCorrection,
  postRejectApplication, postStaffDocument, postStaffSubmit, getStudentDocuments,
  getRegistrationConfig, putRegistrationOpen, postRequirement, postLegalVersion,
} from '../controllers/application.controller';

const router = Router();

// Configuración (antes de /:id)
router.get('/config', authenticate, requirePerm('APPLICATIONS_CONFIG'), getRegistrationConfig);
router.put('/config/open', authenticate, requirePerm('APPLICATIONS_CONFIG'), putRegistrationOpen);
router.post('/config/requirements', authenticate, requirePerm('APPLICATIONS_CONFIG'), postRequirement);
router.post('/config/legal', authenticate, requirePerm('APPLICATIONS_CONFIG'), postLegalVersion);

router.get('/pending-count', authenticate, requirePerm('APPLICATIONS_REVIEW'), getPendingCount);
router.get('/student-documents/:studentId', authenticate, requirePerm('APPLICATIONS_REVIEW'), getStudentDocuments);
router.get('/documents/:docId/file', authenticate, requirePerm('APPLICATIONS_REVIEW'), getDocumentFile);
router.post('/documents/:docId/approve', authenticate, requirePerm('APPLICATIONS_REVIEW'), postReviewDocument);
router.post('/documents/:docId/reject', authenticate, requirePerm('APPLICATIONS_REVIEW'), postReviewDocument);

router.get('/', authenticate, requirePerm('APPLICATIONS_REVIEW'), getApplications);
router.get('/:id', authenticate, requirePerm('APPLICATIONS_REVIEW'), getApplication);
router.post('/:id/documents', authenticate, requirePerm('APPLICATIONS_REVIEW'), uploadOne, postStaffDocument);
router.post('/:id/submit', authenticate, requirePerm('APPLICATIONS_REVIEW'), postStaffSubmit);
router.post('/:id/correction', authenticate, requirePerm('APPLICATIONS_REVIEW'), postCorrection);
router.post('/:id/reject', authenticate, requirePerm('APPLICATIONS_REVIEW'), postRejectApplication);

export { router as applicationRouter };
