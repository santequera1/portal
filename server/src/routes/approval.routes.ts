import { Router } from 'express';
import { listApprovals, createApproval, approve, reject, cancel } from '../controllers/approval.controller';
import { authenticate, requirePerm } from '../middleware/auth';

const router = Router();

router.get('/', authenticate, requirePerm('FIN_COLLECT'), listApprovals);
router.post('/', authenticate, requirePerm('FIN_COLLECT'), createApproval);
router.post('/:id/approve', authenticate, requirePerm('FIN_APPROVE'), approve);
router.post('/:id/reject', authenticate, requirePerm('FIN_APPROVE'), reject);
router.post('/:id/cancel', authenticate, requirePerm('FIN_COLLECT'), cancel);

export { router as approvalRouter };
