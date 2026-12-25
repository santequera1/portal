import { Router } from 'express';
import { search } from '../controllers/search.controller';
import { authenticate, requirePerm } from '../middleware/auth';

const router = Router();

router.get('/', authenticate, requirePerm('STUDENTS_VIEW'), search);

export { router as searchRouter };
