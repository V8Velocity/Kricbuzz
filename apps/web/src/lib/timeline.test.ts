import { describe, expect, it } from 'vitest';
import {
  filterBallsForTimeline,
  getAvailableTimelineInnings,
  selectTimelineOvers,
} from './timeline';

describe('Issue 3 · Innings-scoped over timeline', () => {
  it('shows Over 11, 10, 9, 8, 7, 6 (not Innings 1 overs 20..16) during Innings 2 at 10.4 overs and isolates Over 7 per innings', () => {
    const balls: Array<{
      seq: number;
      edition: number;
      innings: number;
      over: number;
      commentaryText: string;
    }> = [];

    let seq = 1;
    // Innings 1: Overs 1..20 (120 balls)
    for (let ov = 1; ov <= 20; ov += 1) {
      for (let b = 1; b <= 6; b += 1) {
        balls.push({
          seq: seq++,
          edition: 1,
          innings: 1,
          over: ov,
          commentaryText: `Inn1 Over ${ov}.${b}`,
        });
      }
    }
    // Innings 2: Overs 1..10 complete + 4 balls in Over 11 (10.4 overs)
    for (let ov = 1; ov <= 11; ov += 1) {
      const count = ov === 11 ? 4 : 6;
      for (let b = 1; b <= count; b += 1) {
        balls.push({
          seq: seq++,
          edition: 1,
          innings: 2,
          over: ov,
          commentaryText: `Inn2 Over ${ov}.${b}`,
        });
      }
    }

    // Available innings for previous-innings switch
    expect(getAvailableTimelineInnings(balls, 1, 2)).toEqual([1, 2]);

    // Innings 2 shortcuts at 10.4 overs MUST be strictly [11, 10, 9, 8, 7, 6]
    expect(selectTimelineOvers(balls, { edition: 1, innings: 2, maxShortcuts: 6 })).toEqual([
      11, 10, 9, 8, 7, 6,
    ]);

    // Innings 1 shortcuts show [20, 19, 18, 17, 16, 15]
    expect(selectTimelineOvers(balls, { edition: 1, innings: 1, maxShortcuts: 6 })).toEqual([
      20, 19, 18, 17, 16, 15,
    ]);

    // Over 7 in Innings 1 vs Over 7 in Innings 2 each open strictly their own 6 deliveries
    const inn1Over7 = filterBallsForTimeline(balls, {
      edition: 1,
      innings: 1,
      selectedOver: 7,
      isViewingPreviousInnings: true,
    });
    const inn2Over7 = filterBallsForTimeline(balls, {
      edition: 1,
      innings: 2,
      selectedOver: 7,
      isViewingPreviousInnings: false,
    });

    expect(inn1Over7).toHaveLength(6);
    expect(inn1Over7.every((b) => b.innings === 1 && b.over === 7)).toBe(true);
    expect(inn2Over7).toHaveLength(6);
    expect(inn2Over7.every((b) => b.innings === 2 && b.over === 7)).toBe(true);
  });
});
