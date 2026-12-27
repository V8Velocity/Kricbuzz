import { describe, expect, it } from 'vitest';
import {
  AppError,
  ApiErrorResponseSchema,
  classifyRunsBucket,
  computeNextPrediction,
  computeRequiredRunRate,
  computeRunRate,
  formatCompletedOvers,
  getCurrentOneBasedOver,
  WsServerEventSchema,
} from './index.js';

describe('cricket formatting & prediction helpers', () => {
  it('formats zero-based completed overs accurately', () => {
    expect(formatCompletedOvers(0)).toBe('0.0');
    expect(formatCompletedOvers(1)).toBe('0.1');
    expect(formatCompletedOvers(5)).toBe('0.5');
    expect(formatCompletedOvers(6)).toBe('1.0');
    expect(formatCompletedOvers(87)).toBe('14.3');
    expect(formatCompletedOvers(119)).toBe('19.5');
    expect(formatCompletedOvers(120)).toBe('20.0');
  });

  it('computes one-based current over accurately', () => {
    expect(getCurrentOneBasedOver(0)).toBe(1);
    expect(getCurrentOneBasedOver(5)).toBe(1);
    expect(getCurrentOneBasedOver(6)).toBe(2);
    expect(getCurrentOneBasedOver(119)).toBe(20);
    expect(getCurrentOneBasedOver(120)).toBe(20);
  });

  it('computes run rates with zero-ball guard', () => {
    expect(computeRunRate(0, 0)).toBe(0);
    expect(computeRunRate(10, 0)).toBe(0);
    expect(computeRunRate(12, 6)).toBe(12);
    expect(computeRunRate(45, 30)).toBe(9);
    expect(computeRunRate(175, 120)).toBe(8.75);
  });

  it('computes required run rate safely', () => {
    expect(computeRequiredRunRate(180, 180, 110)).toBe(0);
    expect(computeRequiredRunRate(180, 182, 110)).toBe(0);
    expect(computeRequiredRunRate(180, 150, 120)).toBeNull();
    expect(computeRequiredRunRate(180, 120, 90)).toBe(12);
  });

  it('classifies prediction run buckets on exact boundaries', () => {
    expect(classifyRunsBucket(0)).toBe('0-5');
    expect(classifyRunsBucket(5)).toBe('0-5');
    expect(classifyRunsBucket(6)).toBe('6-10');
    expect(classifyRunsBucket(10)).toBe('6-10');
    expect(classifyRunsBucket(11)).toBe('11+');
    expect(classifyRunsBucket(36)).toBe('11+');
  });

  it('computes server-authoritative nextPrediction across match states', () => {
    // Before ball 1 of over 1
    expect(
      computeNextPrediction({
        edition: 1,
        innings: 1,
        matchStatus: 'live',
        inningsStatus: 'live',
        legalBalls: 0,
        deliveriesInCurrentOver: 0,
      }),
    ).toMatchObject({
      open: true,
      edition: 1,
      innings: 1,
      over: 1,
      legalBallsUntilOverStarts: 0,
      closedReason: null,
    });

    // Wide bowled on delivery 1 of over 1: legalBalls still 0, deliveriesInCurrentOver = 1 -> over 1 closed, over 2 open
    expect(
      computeNextPrediction({
        edition: 1,
        innings: 1,
        matchStatus: 'live',
        inningsStatus: 'live',
        legalBalls: 0,
        deliveriesInCurrentOver: 1,
      }),
    ).toMatchObject({
      open: true,
      innings: 1,
      over: 2,
      legalBallsUntilOverStarts: 6,
      closedReason: null,
    });

    // Mid-over 15 (legalBalls = 87 -> 14.3 overs, currentOver = 15, deliveries >= 1) -> over 16 open
    expect(
      computeNextPrediction({
        edition: 2,
        innings: 1,
        matchStatus: 'live',
        inningsStatus: 'live',
        legalBalls: 87,
        deliveriesInCurrentOver: 3,
      }),
    ).toMatchObject({
      open: true,
      edition: 2,
      innings: 1,
      over: 16,
      legalBallsUntilOverStarts: 3,
      closedReason: null,
    });

    // Final over 20 in progress -> closed
    expect(
      computeNextPrediction({
        edition: 1,
        innings: 1,
        matchStatus: 'live',
        inningsStatus: 'live',
        legalBalls: 115,
        deliveriesInCurrentOver: 1,
      }),
    ).toMatchObject({
      open: false,
      over: null,
      closedReason: 'final_over_in_progress',
    });

    // Innings break after innings 1 -> innings 2 over 1 open
    expect(
      computeNextPrediction({
        edition: 1,
        innings: 1,
        matchStatus: 'innings_break',
        inningsStatus: 'completed',
        legalBalls: 120,
        deliveriesInCurrentOver: 0,
      }),
    ).toMatchObject({
      open: true,
      innings: 2,
      over: 1,
      legalBallsUntilOverStarts: 0,
      closedReason: null,
    });

    // Completed match -> closed
    expect(
      computeNextPrediction({
        edition: 1,
        innings: 2,
        matchStatus: 'completed',
        inningsStatus: 'completed',
        legalBalls: 112,
        deliveriesInCurrentOver: 4,
      }),
    ).toMatchObject({
      open: false,
      over: null,
      closedReason: 'match_completed',
    });
  });
});

describe('shared errors and WebSocket schemas', () => {
  it('serializes AppError to the standard API error envelope', () => {
    const err = new AppError('PREDICTION_CLOSED', 'Over 16 is already closed.', {
      retryable: false,
    });
    expect(err.statusCode).toBe(409);
    expect(ApiErrorResponseSchema.parse(err.toJSON())).toEqual({
      error: {
        code: 'PREDICTION_CLOSED',
        message: 'Over 16 is already closed.',
        retryable: false,
      },
    });
  });

  it('parses discriminated WebSocket server events', () => {
    const parsed = WsServerEventSchema.parse({
      type: 'commentary',
      matchId: 'demo',
      seq: 42,
      text: 'Starc bowls a full yorker on middle stump, dug out for a single.',
      source: 'deterministic',
      serverTime: '2026-12-27T00:00:00.000Z',
    });
    expect(parsed.type).toBe('commentary');
  });
});
