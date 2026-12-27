import { BALLS_PER_OVER, type WicketType } from '@krikbuzz/shared';
import type { DeliveryInput, MatchEngineState } from './cricketReducer.js';
import { createDeliveryRng } from './prng.js';

/**
 * Deterministic, seeded T20 delivery generator.
 * Produces realistic phase-aware outcomes (powerplay, middle, death, free hits, chase urgency)
 * strictly within the documented dismissal & extras legality rules.
 */
export function generateSeededDelivery(
  state: MatchEngineState,
  matchSeed: number,
  nextSeq: number,
): DeliveryInput {
  const rng = createDeliveryRng(matchSeed, nextSeq);
  const inn = state.innings;
  const currentOver = Math.floor(inn.legalBalls / BALLS_PER_OVER) + 1;
  const isPowerplay = currentOver <= 6;
  const isDeath = currentOver >= 16;
  const isFreeHit = inn.freeHit;

  // Tail-ender adjustment when 6+ wickets are down
  const wicketsDown = inn.wickets;
  const tailFactor = wicketsDown >= 6 ? 1.35 : 1.0;

  // Chase urgency boosts boundary & wicket volatility slightly in death overs
  const chaseBallsLeft = Math.max(1, state.oversLimit * BALLS_PER_OVER - inn.legalBalls);
  const chaseRunsNeeded = inn.targetRuns !== null ? Math.max(0, inn.targetRuns - inn.runs) : 0;
  const highPressureChase =
    inn.inningsNumber === 2 && (chaseRunsNeeded * BALLS_PER_OVER) / chaseBallsLeft >= 10.5;

  const boundaryBoost = isDeath ? 1.35 : isPowerplay ? 1.15 : 1.0;
  const pressureBoost = highPressureChase ? 1.2 : 1.0;
  const wicketWeight = isFreeHit
    ? 0.6 // Only run-out is legal on a free hit
    : (isDeath ? 7.5 : isPowerplay ? 5.2 : 4.8) * tailFactor * pressureBoost;

  type OutcomeTemplate =
    | 'dot'
    | 'single'
    | 'two'
    | 'three'
    | 'four'
    | 'six'
    | 'wide'
    | 'wide_plus_one'
    | 'no_ball_dot'
    | 'no_ball_four'
    | 'bye'
    | 'leg_bye'
    | 'wicket';

  const template = rng.pickWeighted<OutcomeTemplate>([
    { item: 'dot', weight: isDeath ? 24 : 31 },
    { item: 'single', weight: 31 },
    { item: 'two', weight: 8.5 },
    { item: 'three', weight: 1.0 },
    { item: 'four', weight: 11.5 * boundaryBoost * pressureBoost },
    { item: 'six', weight: 5.2 * boundaryBoost * pressureBoost },
    { item: 'wide', weight: 3.4 },
    { item: 'wide_plus_one', weight: 0.4 },
    { item: 'no_ball_dot', weight: 0.9 },
    { item: 'no_ball_four', weight: 0.4 },
    { item: 'bye', weight: 0.8 },
    { item: 'leg_bye', weight: 1.4 },
    { item: 'wicket', weight: wicketWeight },
  ]);

  switch (template) {
    case 'dot':
      return { runsBat: 0, runsExtra: 0, extraType: 'none', isWicket: false };
    case 'single':
      return { runsBat: 1, runsExtra: 0, extraType: 'none', isWicket: false };
    case 'two':
      return { runsBat: 2, runsExtra: 0, extraType: 'none', isWicket: false };
    case 'three':
      return { runsBat: 3, runsExtra: 0, extraType: 'none', isWicket: false };
    case 'four':
      return { runsBat: 4, runsExtra: 0, extraType: 'none', isWicket: false };
    case 'six':
      return { runsBat: 6, runsExtra: 0, extraType: 'none', isWicket: false };
    case 'wide':
      return { runsBat: 0, runsExtra: 1, extraType: 'wide', isWicket: false };
    case 'wide_plus_one':
      return { runsBat: 0, runsExtra: 2, extraType: 'wide', isWicket: false };
    case 'no_ball_dot':
      return { runsBat: 0, runsExtra: 1, extraType: 'no_ball', isWicket: false };
    case 'no_ball_four':
      return { runsBat: 4, runsExtra: 1, extraType: 'no_ball', isWicket: false };
    case 'bye':
      return {
        runsBat: 0,
        runsExtra: rng.next() < 0.78 ? 1 : 2,
        extraType: 'bye',
        isWicket: false,
      };
    case 'leg_bye':
      return {
        runsBat: 0,
        runsExtra: rng.next() < 0.8 ? 1 : 2,
        extraType: 'leg_bye',
        isWicket: false,
      };
    case 'wicket': {
      if (isFreeHit) {
        return {
          runsBat: 0,
          runsExtra: 0,
          extraType: 'none',
          isWicket: true,
          wicketType: 'run_out',
          dismissedEnd: rng.next() < 0.5 ? 'striker' : 'non_striker',
        };
      }

      const wicketType = rng.pickWeighted<WicketType>([
        { item: 'caught', weight: 52 },
        { item: 'bowled', weight: 22 },
        { item: 'lbw', weight: 14 },
        { item: 'run_out', weight: 8 },
        { item: 'stumped', weight: 4 },
      ]);

      return {
        runsBat: 0,
        runsExtra: 0,
        extraType: 'none',
        isWicket: true,
        wicketType,
        dismissedEnd:
          wicketType === 'run_out' ? (rng.next() < 0.55 ? 'striker' : 'non_striker') : 'striker',
      };
    }
  }
}
