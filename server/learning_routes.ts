import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { DB } from './db.js';
import { uid } from './crud.js';
import {
  APPROVAL_TYPES,
  LEARNING_MECHANISMS,
  LEARNING_SOURCE_TYPES,
  LearningProvenanceService,
  VERIFICATION_STATUSES,
} from './providers/learning_provenance.js';

export function createLearningRoutes(db: DB) {
  const router = Router();
  const service = new LearningProvenanceService(db);

  router.get('/events', (req: Request, res: Response) => {
    const userId = uid(req);
    const events = service.queryLedger(userId, {
      language: typeof req.query.language === 'string' && req.query.language ? req.query.language : undefined,
      dialect: typeof req.query.dialect === 'string' && req.query.dialect ? req.query.dialect : undefined,
      learningCategory: typeof req.query.category === 'string' && req.query.category ? req.query.category : undefined,
      sourceType:
        typeof req.query.sourceType === 'string' && LEARNING_SOURCE_TYPES.includes(req.query.sourceType as any)
          ? (req.query.sourceType as any)
          : undefined,
      verificationStatus:
        typeof req.query.status === 'string' && VERIFICATION_STATUSES.includes(req.query.status as any)
          ? (req.query.status as any)
          : undefined,
      profileVersion: typeof req.query.profileVersion === 'string' && req.query.profileVersion ? req.query.profileVersion : undefined,
      dateFrom: typeof req.query.dateFrom === 'string' && req.query.dateFrom ? req.query.dateFrom : undefined,
      dateTo: typeof req.query.dateTo === 'string' && req.query.dateTo ? req.query.dateTo : undefined,
      minConfidence: req.query.minConfidence ? Number(req.query.minConfidence) : undefined,
    });
    res.json({ ok: true, events });
  });

  router.get('/events/:eventId', (req: Request, res: Response) => {
    const userId = uid(req);
    const event = service.getEventDetail(req.params.eventId, userId);
    if (!event) return res.status(404).json({ error: 'Learning event not found' });
    res.json({ ok: true, event });
  });

  router.get('/events/:eventId/export', (req: Request, res: Response) => {
    const userId = uid(req);
    const bundle = service.exportEvidenceRecord(req.params.eventId, userId);
    if (!bundle) return res.status(404).json({ error: 'Learning event not found' });
    res.json(bundle);
  });

  router.post('/events', (req: Request, res: Response) => {
    const schema = z.object({
      language: z.string().min(2).max(20),
      dialect: z.string().max(40).optional(),
      learningCategory: z.string().min(1).max(60).default('lexical_expression'),
      sourceType: z.enum(LEARNING_SOURCE_TYPES),
      sourceIdentifier: z.string().max(200).optional(),
      sourceTitle: z.string().max(200).optional(),
      sourceLocation: z.string().max(200).optional(),
      originalText: z.string().max(2000).nullable().optional(),
      correctedText: z.string().max(2000).nullable().optional(),
      supportingEvidence: z.string().max(2000).optional(),
      sourceLicence: z.string().max(120).optional(),
      usagePermissions: z.string().max(120).optional(),
      learningMechanism: z.enum(LEARNING_MECHANISMS).optional(),
      confidence: z.number().min(0).max(1).optional(),
      privacyScope: z.enum(['PERSONAL', 'SHARED_CONSENTED']).optional(),
      sharedConsentGranted: z.boolean().optional(),
      relatedRegressionTest: z.string().max(200).nullable().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0].message });

    try {
      const userId = uid(req);
      const event = service.recordLearningEvent({
        ownerId: userId,
        ...parsed.data,
      });
      res.status(201).json({ ok: true, event });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Failed to record learning event' });
    }
  });

  router.post('/corrections', (req: Request, res: Response) => {
    const schema = z.object({
      language: z.string().min(2).max(20),
      dialect: z.string().max(40).optional(),
      learningCategory: z.string().max(60).optional(),
      originalText: z.string().min(1).max(2000),
      correctedText: z.string().min(1).max(2000),
      supportingEvidence: z.string().max(2000).optional(),
      sourceTitle: z.string().max(200).optional(),
      sourceLocation: z.string().max(200).optional(),
      privacyScope: z.enum(['PERSONAL', 'SHARED_CONSENTED']).optional(),
      sharedConsentGranted: z.boolean().optional(),
      approveImmediately: z.boolean().optional(),
      relatedRegressionTest: z.string().max(200).nullable().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0].message });

    try {
      const userId = uid(req);
      const event = service.submitCorrection({
        ownerId: userId,
        ...parsed.data,
      });
      res.status(201).json({ ok: true, event });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Failed to submit correction' });
    }
  });

  router.post('/events/:eventId/approve', (req: Request, res: Response) => {
    const schema = z.object({
      approvalType: z.enum(APPROVAL_TYPES).default('USER_EXPLICIT'),
      approvalIdentity: z.string().min(1).max(120).optional(),
      reason: z.string().max(500).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0].message });

    try {
      const userId = uid(req);
      const event = service.approveAndIncorporateEvent({
        eventId: req.params.eventId,
        actorUserId: userId,
        approvalType: parsed.data.approvalType,
        approvalIdentity: parsed.data.approvalIdentity || `user:${userId}`,
        reason: parsed.data.reason,
      });
      res.json({ ok: true, event });
    } catch (err: any) {
      const status = err.message?.includes('Governance violation') ? 403 : err.message?.includes('not found') ? 404 : 400;
      res.status(status).json({ error: err.message });
    }
  });

  router.post('/events/:eventId/disable', (req: Request, res: Response) => {
    const userId = uid(req);
    const reason = typeof req.body?.reason === 'string' && req.body.reason.trim() ? req.body.reason.trim() : 'Disabled by user';
    try {
      const event = service.disableOrRollbackEvent({ eventId: req.params.eventId, actorUserId: userId, action: 'DISABLE', reason });
      res.json({ ok: true, event });
    } catch (err: any) {
      res.status(404).json({ error: err.message });
    }
  });

  router.post('/events/:eventId/rollback', (req: Request, res: Response) => {
    const userId = uid(req);
    const reason = typeof req.body?.reason === 'string' && req.body.reason.trim() ? req.body.reason.trim() : 'Rolled back by user';
    try {
      const event = service.disableOrRollbackEvent({ eventId: req.params.eventId, actorUserId: userId, action: 'ROLLBACK', reason });
      res.json({ ok: true, event });
    } catch (err: any) {
      res.status(404).json({ error: err.message });
    }
  });

  router.delete('/events/:eventId', (req: Request, res: Response) => {
    const userId = uid(req);
    const reason = typeof req.body?.reason === 'string' && req.body.reason.trim() ? req.body.reason.trim() : 'Deleted by user';
    try {
      const event = service.disableOrRollbackEvent({ eventId: req.params.eventId, actorUserId: userId, action: 'DELETE', reason });
      res.json({ ok: true, event });
    } catch (err: any) {
      res.status(404).json({ error: err.message });
    }
  });

  router.get('/profiles', (req: Request, res: Response) => {
    const userId = uid(req);
    res.json({ ok: true, profiles: service.listProfiles(userId) });
  });

  router.get('/traces', (req: Request, res: Response) => {
    const userId = uid(req);
    const traces = service.listTraces(userId, {
      language: typeof req.query.language === 'string' && req.query.language ? req.query.language : undefined,
      dialect: typeof req.query.dialect === 'string' && req.query.dialect ? req.query.dialect : undefined,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
    });
    res.json({ ok: true, traces });
  });

  router.get('/traces/:traceId/explain', (req: Request, res: Response) => {
    const userId = uid(req);
    const trace = service.explainGeneration(req.params.traceId, userId);
    if (!trace) return res.status(404).json({ error: 'Generation trace not found' });
    res.json({ ok: true, trace });
  });

  return router;
}
