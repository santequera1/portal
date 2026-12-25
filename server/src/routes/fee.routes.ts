import { Router } from 'express';
import {
  getFees, createFee, updateFee, requestVoidFee, requestDiscount, getFinanceSummary, getFeeTypes, createFeeType, deleteFeeType,
} from '../controllers/fee.controller';
import { createPayment, listPayments } from '../controllers/payment.controller';
import { authenticate, requirePerm } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { createFeeSchema, createFeeTypeSchema } from '../schemas/fee.schema';

const router = Router();

// Nota: no existen rutas DELETE para cuotas ni pagos. Se anulan mediante solicitud aprobada.
router.get('/', authenticate, requirePerm('FIN_COLLECT'), getFees);
router.post('/', authenticate, requirePerm('FIN_MANAGE'), validate(createFeeSchema), createFee);
router.put('/:id', authenticate, requirePerm('FIN_MANAGE'), updateFee);
router.post('/:id/void-request', authenticate, requirePerm('FIN_COLLECT'), requestVoidFee);
router.post('/:id/discount-request', authenticate, requirePerm('FIN_MANAGE'), requestDiscount);

// Compatibilidad con el cliente anterior (usar /api/payments)
router.get('/payments', authenticate, requirePerm('FIN_COLLECT'), listPayments);
router.post('/payments', authenticate, requirePerm('FIN_COLLECT'), createPayment);

router.get('/summary', authenticate, requirePerm('FIN_VIEW'), getFinanceSummary);

router.get('/types', authenticate, requirePerm('FIN_COLLECT'), getFeeTypes);
router.post('/types', authenticate, requirePerm('FIN_CONFIG'), validate(createFeeTypeSchema), createFeeType);
router.delete('/types/:id', authenticate, requirePerm('FIN_CONFIG'), deleteFeeType);

export { router as feeRouter };
