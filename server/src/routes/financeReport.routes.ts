import { Router } from 'express';
import { aging, collections, voided, receiptSequence, applySurcharges } from '../controllers/financeReport.controller';
import { authenticate, requirePerm } from '../middleware/auth';

const router = Router();

router.get('/aging', authenticate, requirePerm('FIN_VIEW'), aging);
router.get('/collections', authenticate, requirePerm('FIN_VIEW'), collections);
router.get('/voided', authenticate, requirePerm('FIN_VIEW'), voided);
router.get('/receipt-sequence', authenticate, requirePerm('FIN_VIEW'), receiptSequence);
router.post('/surcharges', authenticate, requirePerm('FIN_CONFIG'), applySurcharges);

export { router as financeReportRouter };
