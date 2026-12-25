import { Router } from 'express';
import { getCurrentSession, openSession, closeSession, listSessions, getSession, reviewSession } from '../controllers/cash.controller';
import { authenticate, requirePerm } from '../middleware/auth';

const router = Router();

router.get('/current', authenticate, requirePerm('FIN_COLLECT'), getCurrentSession);
router.post('/open', authenticate, requirePerm('FIN_COLLECT'), openSession);
router.post('/close', authenticate, requirePerm('FIN_COLLECT'), closeSession);
router.get('/sessions', authenticate, requirePerm('FIN_COLLECT'), listSessions);
router.get('/sessions/:id', authenticate, requirePerm('FIN_COLLECT'), getSession);
router.post('/sessions/:id/review', authenticate, requirePerm('CASH_REVIEW'), reviewSession);

export { router as cashRouter };
