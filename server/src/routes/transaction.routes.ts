import { Router } from 'express';
import { getTransactions, createTransaction, requestVoidTransaction } from '../controllers/transaction.controller';
import { authenticate, requirePerm } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { createTransactionSchema } from '../schemas/transaction.schema';

const router = Router();

router.get('/', authenticate, requirePerm('FIN_VIEW'), getTransactions);
router.post('/', authenticate, requirePerm('FIN_MANAGE'), validate(createTransactionSchema), createTransaction);
router.post('/:id/void-request', authenticate, requirePerm('FIN_MANAGE'), requestVoidTransaction);

export { router as transactionRouter };
