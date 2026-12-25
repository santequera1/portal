import { Router } from 'express';
import { getDashboardStats } from '../controllers/dashboard.controller';
import { authenticate, requirePerm } from '../middleware/auth';

const router = Router();

router.get('/stats', authenticate, requirePerm('STAFF_AREA'), getDashboardStats);

export { router as dashboardRouter };
