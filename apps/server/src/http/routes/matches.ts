import { Router } from 'express';
import { AppError, MatchDetailResponseSchema, MatchesListResponseSchema } from '@krikbuzz/shared';
import type { AppDatabase } from '../../db/client.js';
import { getMatchById, listMatches } from '../../services/matchService.js';

export function createMatchesRouter(db: AppDatabase): Router {
  const router = Router();

  router.get('/matches', async (_req, res, next) => {
    try {
      const items = await listMatches(db);
      const payload = MatchesListResponseSchema.parse({ matches: items });
      res.status(200).json(payload);
    } catch (err) {
      next(err);
    }
  });

  router.get('/matches/:id', async (req, res, next) => {
    try {
      const matchId = req.params.id?.trim();
      if (!matchId) {
        throw new AppError('VALIDATION_ERROR', 'Match id is required.');
      }

      const match = await getMatchById(db, matchId);
      if (!match) {
        throw new AppError('NOT_FOUND', `Match "${matchId}" was not found.`);
      }

      const payload = MatchDetailResponseSchema.parse({ match });
      res.status(200).json(payload);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
