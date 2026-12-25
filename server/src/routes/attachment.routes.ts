import { Router, Request, Response, NextFunction } from 'express';
import { uploadMiddleware, uploadAttachment, listAttachments, downloadAttachment } from '../controllers/attachment.controller';
import { authenticate, requirePerm } from '../middleware/auth';

const router = Router();

function upload(req: Request, res: Response, next: NextFunction) {
  uploadMiddleware(req, res, (err: any) => {
    if (!err) return next();
    const msg = err.code === 'LIMIT_FILE_SIZE' ? 'El archivo supera 8 MB' : err.message || 'Archivo invalido';
    res.status(400).json({ error: msg });
  });
}

router.post('/', authenticate, requirePerm('FIN_COLLECT'), upload, uploadAttachment);
router.get('/', authenticate, requirePerm('FIN_COLLECT'), listAttachments);
router.get('/:id/file', authenticate, requirePerm('FIN_COLLECT'), downloadAttachment);

export { router as attachmentRouter };
