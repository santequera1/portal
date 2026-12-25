import { Router } from 'express';
import { getReceipts, getReceipt, getReceiptByPayment } from '../controllers/receipt.controller';
import { authenticate, requirePerm } from '../middleware/auth';

const router = Router();

// Los recibos no se eliminan: se anulan anulando el pago (con aprobación).
router.get('/', authenticate, requirePerm('FIN_COLLECT'), getReceipts);
router.get('/payment/:paymentId', authenticate, requirePerm('FIN_COLLECT'), getReceiptByPayment);
router.get('/:id', authenticate, requirePerm('FIN_COLLECT'), getReceipt);

export { router as receiptRouter };
