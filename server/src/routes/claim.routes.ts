import { Router } from 'express';
import { listClaims, getClaim, createClaim, addClaimNote, validateClaim, rejectClaim } from '../controllers/claim.controller';
import { authenticate, requirePerm } from '../middleware/auth';

const router = Router();

// El cajero puede radicar reclamos (los recibe en ventanilla); resolverlos es del contador/admin.
router.get('/', authenticate, requirePerm('FIN_COLLECT'), listClaims);
router.post('/', authenticate, requirePerm('FIN_COLLECT'), createClaim);
router.get('/:id', authenticate, requirePerm('FIN_COLLECT'), getClaim);
router.post('/:id/notes', authenticate, requirePerm('FIN_MANAGE'), addClaimNote);
router.post('/:id/validate', authenticate, requirePerm('FIN_MANAGE'), validateClaim);
router.post('/:id/reject', authenticate, requirePerm('FIN_MANAGE'), rejectClaim);

export { router as claimRouter };
