import { Router } from 'express';
import { listAudit, verifyAudit } from '../controllers/audit.controller';
import { authenticate, requirePerm } from '../middleware/auth';

const router = Router();

// Solo lectura. No existe ninguna ruta para modificar o borrar la bitácora.
router.get('/', authenticate, requirePerm('AUDIT_VIEW'), listAudit);
router.get('/verify', authenticate, requirePerm('AUDIT_VIEW'), verifyAudit);

export { router as auditRouter };
