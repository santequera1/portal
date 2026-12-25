import { Router } from 'express';
import { createPayment, listPayments, getPayment, requestVoidPayment, checkReference, registerPrint } from '../controllers/payment.controller';
import { authenticate, requirePerm } from '../middleware/auth';

const router = Router();

router.get('/', authenticate, requirePerm('FIN_COLLECT'), listPayments);
router.get('/check-reference', authenticate, requirePerm('FIN_COLLECT'), checkReference);
router.post('/', authenticate, requirePerm('FIN_COLLECT'), createPayment);
router.get('/:id', authenticate, requirePerm('FIN_COLLECT'), getPayment);
router.post('/:id/void-request', authenticate, requirePerm('FIN_COLLECT'), requestVoidPayment);
router.post('/:id/print', authenticate, requirePerm('FIN_COLLECT'), registerPrint);

export { router as paymentRouter };
