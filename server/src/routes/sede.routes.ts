import { Router } from 'express';
import { authenticate, requirePerm } from '../middleware/auth';
import { getSedes, getSede } from '../controllers/sede.controller';

const router = Router();

router.get('/', authenticate, requirePerm('STAFF_AREA'), getSedes);
router.get('/:id', authenticate, requirePerm('STAFF_AREA'), getSede);

export { router as sedeRouter };
