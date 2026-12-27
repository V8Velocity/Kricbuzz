import {
  AppError,
  BALLS_PER_OVER,
  computeNextPrediction,
  computeRequiredRunRate,
  computeRunRate,
  formatCompletedOvers,
  getCurrentOneBasedOver,
  MAX_WICKETS,
  T20_OVERS_LIMIT,
  type BatterSnapshot,
  type BowlerSnapshot,
  type DeliveryOutcome,
  type ExtraType,
  type InningsScoreSummary,
  type MatchSnapshot,
  type MatchStatus,
  type OverBallChip,
  type Player,
  type Team,
  type WicketType,
} from '@krikbuzz/shared';
import type {
  BowlingScorecardRow,
  FallOfWicketRecord,
  InningsScorecardRecord,
  OverSummaryRecord,
} from '../db/schema.js';
import { buildInitialScorecard, getOpeningLineup } from '../db/demoFixture.js';

export const MAX_BOWLER_LEGAL_BALLS_T20 = 24; // 4 overs max per bowler in T20

export interface DeliveryInput {
  runsBat: number;
  runsExtra: number;
  extraType: ExtraType;
  isWicket: boolean;
  wicketType?: WicketType | null;
  dismissedEnd?: 'striker' | 'non_striker';
}

export interface InningsEngineState {
  edition: number;
  inningsNumber: 1 | 2;
  battingTeam: Team;
  bowlingTeam: Team;
  runs: number;
  wickets: number;
  legalBalls: number;
  totalDeliveries: number;
  extrasWide: number;
  extrasNoBall: number;
  extrasBye: number;
  extrasLegBye: number;
  targetRuns: number | null;
  status: 'live' | 'completed';
  strikerId: string;
  nonStrikerId: string;
  bowlerId: string;
  freeHit: boolean;
  scorecard: InningsScorecardRecord;
  /** Deliveries in the active over (reset when a new over starts). */
  thisOver: OverBallChip[];
  /** Runs charged to the bowler in the active over (excludes byes & leg-byes) for maiden tracking. */
  currentOverBowlerRuns: number;
  /** Total runs in the active over (including all extras) for OverSummary & Phase 06 prediction settlement. */
  currentOverTotalRuns: number;
  /** Wickets fallen in the active over. */
  currentOverWickets: number;
}

export interface MatchEngineState {
  matchId: string;
  title: string;
  oversLimit: number;
  edition: number;
  status: MatchStatus;
  lastSeq: number;
  homeTeam: Team;
  awayTeam: Team;
  firstInningsSummary: InningsScoreSummary | null;
  innings: InningsEngineState;
}

export interface ReducedDeliveryRecord {
  matchId: string;
  seq: number;
  edition: number;
  innings: 1 | 2;
  over: number;
  ballInOver: number;
  deliveryInOver: number;
  legalBall: boolean;
  strikerId: string;
  nonStrikerId: string;
  bowlerId: string;
  outcome: DeliveryOutcome;
  commentaryText: string;
  commentarySource: 'deterministic';
  snapshot: MatchSnapshot;
}

export interface OverSettlementSignal {
  matchId: string;
  edition: number;
  innings: 1 | 2;
  over: number;
  actualRuns: number;
  legalBallsInOver: number;
  completedNaturally: boolean;
  finalSeq: number;
}

export interface InningsCompletedSignal {
  matchId: string;
  edition: number;
  innings: 1 | 2;
  runs: number;
  wickets: number;
  legalBalls: number;
  targetForNextInnings: number | null;
  finalSeq: number;
}

export interface MatchCompletedSignal {
  matchId: string;
  edition: number;
  winnerTeamCode: string | null;
  resultSummary: string;
  isTie: boolean;
  finalSeq: number;
}

export interface ReduceDeliveryResult {
  nextState: MatchEngineState;
  delivery: ReducedDeliveryRecord;
  overSettlement: OverSettlementSignal | null;
  inningsCompleted: InningsCompletedSignal | null;
  matchCompleted: MatchCompletedSignal | null;
}

function cloneScorecard(scorecard: InningsScorecardRecord): InningsScorecardRecord {
  return {
    batting: scorecard.batting.map((row) => ({ ...row })),
    bowling: scorecard.bowling.map((row) => ({ ...row })),
    fallOfWickets: scorecard.fallOfWickets.map((fow) => ({ ...fow })),
    overs: scorecard.overs.map((ov) => ({ ...ov })),
  };
}

function findPlayer(team: Team, playerId: string): Player {
  const player = team.players.find((p) => p.id === playerId);
  if (!player) {
    throw new Error(`Player "${playerId}" not found in team "${team.code}"`);
  }
  return player;
}

function computeStrikeRate(runs: number, balls: number): number {
  if (balls <= 0) {
    return 0;
  }
  return Number(((runs * 100) / balls).toFixed(2));
}

function computeEconomy(runsConceded: number, legalBalls: number): number {
  if (legalBalls <= 0) {
    return 0;
  }
  return Number(((runsConceded * BALLS_PER_OVER) / legalBalls).toFixed(2));
}

/**
 * Selects the next bowler deterministically while enforcing:
 * 1. Cannot bowl consecutive overs (playerId !== previousBowlerId).
 * 2. Cannot exceed T20 bowler quota (24 legal balls / 4 overs) unless all bowlers are exhausted.
 * Prefers frontline bowlers and cycles smoothly across the attack.
 */
export function selectNextBowlerId(
  bowlingTeam: Team,
  bowlingRows: BowlingScorecardRow[],
  previousBowlerId: string,
  nextOneBasedOver: number,
  maxBowlerLegalBalls: number = MAX_BOWLER_LEGAL_BALLS_T20,
): string {
  const candidates = bowlingRows.filter(
    (row) => row.playerId !== previousBowlerId && row.legalBalls < maxBowlerLegalBalls,
  );

  if (candidates.length === 0) {
    const fallback = bowlingRows.find((row) => row.playerId !== previousBowlerId);
    if (fallback) {
      return fallback.playerId;
    }
    return previousBowlerId;
  }

  // Deterministic rotation biased toward bowlers with fewer balls bowled so far,
  // breaking ties by an over-shifted index for authentic powerplay/middle/death rotation.
  const minBalls = Math.min(...candidates.map((c) => c.legalBalls));
  const freshest = candidates.filter((c) => c.legalBalls <= minBalls + BALLS_PER_OVER);
  const pool = freshest.length > 0 ? freshest : candidates;

  // Prefer specialist bowlers in powerplay (1-6) and death (16-20)
  const isPacePhase = nextOneBasedOver <= 6 || nextOneBasedOver >= 16;
  const phasePreferred = isPacePhase
    ? pool.filter((c) => {
        const player = bowlingTeam.players.find((p) => p.id === c.playerId);
        return player?.role === 'bowler';
      })
    : pool;

  const finalPool = phasePreferred.length > 0 ? phasePreferred : pool;
  const pickIndex = (nextOneBasedOver - 1) % finalPool.length;
  return finalPool[pickIndex]!.playerId;
}

/**
 * Validates dismissal legality according to the documented T20 laws subset:
 * - bowled, caught, lbw: legal ball only; NEVER valid on wide, no_ball, or free hit.
 * - stumped: legal ball or wide; NEVER valid on no_ball or free hit.
 * - run_out: valid on ANY delivery including wide, no_ball, bye, leg_bye, and free hit.
 */
export function isDismissalLegal(
  wicketType: WicketType,
  extraType: ExtraType,
  isFreeHit: boolean,
): boolean {
  if (wicketType === 'run_out') {
    return true;
  }
  if (isFreeHit) {
    return false;
  }
  if (extraType === 'no_ball') {
    return false;
  }
  if (wicketType === 'stumped') {
    return extraType === 'none' || extraType === 'wide';
  }
  // bowled, caught, lbw require a legal non-bye/non-wide delivery off the bat/pads
  return extraType === 'none';
}

function buildOutcomeCode(outcome: {
  extraType: ExtraType;
  runsBat: number;
  runsExtra: number;
  runsTotal: number;
  isWicket: boolean;
}): string {
  if (outcome.isWicket) {
    if (outcome.extraType === 'wide') {
      return 'W+Wd';
    }
    if (outcome.extraType === 'no_ball') {
      return 'W+Nb';
    }
    return outcome.runsTotal > 0 ? `W+${outcome.runsTotal}` : 'W';
  }

  switch (outcome.extraType) {
    case 'wide':
      return outcome.runsExtra === 1 ? 'Wd' : `${outcome.runsExtra}Wd`;
    case 'no_ball':
      return outcome.runsBat === 0 ? 'Nb' : `Nb+${outcome.runsBat}`;
    case 'bye':
      return `${outcome.runsExtra}b`;
    case 'leg_bye':
      return `${outcome.runsExtra}lb`;
    case 'none':
      return String(outcome.runsBat);
  }
}

function buildDismissalText(wicketType: WicketType, bowler: Player, bowlingTeam: Team): string {
  const keeper = bowlingTeam.players.find((p) => p.isWicketKeeper) ?? bowlingTeam.players[0]!;
  const fielder =
    bowlingTeam.players.find((p) => p.id !== bowler.id && !p.isWicketKeeper) ?? keeper;

  switch (wicketType) {
    case 'bowled':
      return `b ${bowler.shortName}`;
    case 'caught':
      return `c ${fielder.shortName} b ${bowler.shortName}`;
    case 'lbw':
      return `lbw b ${bowler.shortName}`;
    case 'stumped':
      return `st ${keeper.shortName} b ${bowler.shortName}`;
    case 'run_out':
      return `run out (${fielder.shortName})`;
  }
}

function buildDeterministicCommentary(params: {
  bowler: Player;
  striker: Player;
  dismissedPlayer: Player | null;
  outcome: DeliveryOutcome;
  over: number;
  ballInOver: number;
}): string {
  const { bowler, striker, dismissedPlayer, outcome } = params;
  const prefix = `${bowler.shortName} to ${striker.shortName},`;

  if (outcome.isWicket && outcome.wicketType) {
    const targetName = dismissedPlayer?.shortName ?? striker.shortName;
    if (outcome.wicketType === 'run_out') {
      return `${prefix} OUT! ${targetName} is run out${outcome.runsTotal > 0 ? ` (${outcome.runsTotal} run${outcome.runsTotal === 1 ? '' : 's'} completed)` : ''}.`;
    }
    return `${prefix} OUT (${outcome.wicketType})! ${targetName} departs.`;
  }

  if (outcome.extraType === 'wide') {
    return `${prefix} WIDE, ${outcome.runsExtra} extra run${outcome.runsExtra === 1 ? '' : 's'}.`;
  }

  if (outcome.extraType === 'no_ball') {
    return `${prefix} NO BALL! ${outcome.runsTotal} run${outcome.runsTotal === 1 ? '' : 's'} (${outcome.runsBat} off the bat) — free hit coming up.`;
  }

  if (outcome.extraType === 'bye') {
    return `${prefix} ${outcome.runsExtra} bye${outcome.runsExtra === 1 ? '' : 's'}.`;
  }

  if (outcome.extraType === 'leg_bye') {
    return `${prefix} ${outcome.runsExtra} leg bye${outcome.runsExtra === 1 ? '' : 's'}.`;
  }

  if (outcome.boundaryType === '6') {
    return `${prefix} SIX! ${outcome.runsBat} runs off the bat.`;
  }
  if (outcome.boundaryType === '4') {
    return `${prefix} FOUR! ${outcome.runsBat} runs off the bat.`;
  }
  if (outcome.runsBat === 0) {
    return `${prefix} no run.`;
  }
  return `${prefix} ${outcome.runsBat} run${outcome.runsBat === 1 ? '' : 's'}.`;
}

export function buildInningsScoreSummary(
  inningsState: InningsEngineState,
  oversLimit: number,
): InningsScoreSummary {
  const completedOvers = Math.floor(inningsState.legalBalls / BALLS_PER_OVER);
  const ballsInCurrentOver = inningsState.legalBalls % BALLS_PER_OVER;

  return {
    innings: inningsState.inningsNumber,
    battingTeamCode: inningsState.battingTeam.code,
    bowlingTeamCode: inningsState.bowlingTeam.code,
    runs: inningsState.runs,
    wickets: inningsState.wickets,
    legalBalls: inningsState.legalBalls,
    oversDisplay: formatCompletedOvers(inningsState.legalBalls),
    completedOvers,
    ballsInCurrentOver,
    currentOver: getCurrentOneBasedOver(inningsState.legalBalls, oversLimit),
    deliveriesInCurrentOver: inningsState.status === 'completed' ? 0 : inningsState.thisOver.length,
    status: inningsState.status,
  };
}

function buildBatterSnapshots(inningsState: InningsEngineState): BatterSnapshot[] {
  const ids = [inningsState.strikerId, inningsState.nonStrikerId];
  const uniqueIds = ids.filter((id, idx) => ids.indexOf(id) === idx);
  return uniqueIds.map((playerId) => {
    const row = inningsState.scorecard.batting.find((b) => b.playerId === playerId);
    if (!row) {
      throw new Error(`Batter "${playerId}" missing from scorecard`);
    }
    return {
      playerId: row.playerId,
      name: row.name,
      shortName: row.shortName,
      runs: row.runs,
      balls: row.balls,
      fours: row.fours,
      sixes: row.sixes,
      strikeRate: computeStrikeRate(row.runs, row.balls),
      onStrike: playerId === inningsState.strikerId,
    };
  });
}

function buildBowlerSnapshot(inningsState: InningsEngineState): BowlerSnapshot {
  const row = inningsState.scorecard.bowling.find((b) => b.playerId === inningsState.bowlerId);
  if (!row) {
    throw new Error(`Bowler "${inningsState.bowlerId}" missing from scorecard`);
  }
  return {
    playerId: row.playerId,
    name: row.name,
    shortName: row.shortName,
    overs: formatCompletedOvers(row.legalBalls),
    legalBalls: row.legalBalls,
    maidens: row.maidens,
    runsConceded: row.runsConceded,
    wickets: row.wickets,
    economy: computeEconomy(row.runsConceded, row.legalBalls),
  };
}

export function buildMatchSnapshotFromState(
  state: MatchEngineState,
  options: {
    lastDeliveryOutcome: string | null;
    resultText: string | null;
    nowIso: string;
  },
): MatchSnapshot {
  const inn = state.innings;
  const score = buildInningsScoreSummary(inn, state.oversLimit);
  const maxLegalBalls = state.oversLimit * BALLS_PER_OVER;
  const isBreakAfterFirst = state.status === 'innings_break' && inn.inningsNumber === 1;
  const ballsRemaining = isBreakAfterFirst
    ? maxLegalBalls
    : Math.max(0, maxLegalBalls - inn.legalBalls);
  const crr = computeRunRate(inn.runs, inn.legalBalls);
  const target = isBreakAfterFirst ? inn.runs + 1 : inn.targetRuns;
  const runsNeeded =
    target !== null ? (isBreakAfterFirst ? target : Math.max(0, target - inn.runs)) : null;
  const rrr =
    target !== null
      ? isBreakAfterFirst
        ? computeRequiredRunRate(target, 0, 0, state.oversLimit)
        : computeRequiredRunRate(target, inn.runs, inn.legalBalls, state.oversLimit)
      : null;

  let situationText: string;
  if (options.resultText) {
    situationText = options.resultText;
  } else if (state.status === 'innings_break' && target !== null) {
    situationText = `Innings break · ${inn.bowlingTeam.name} need ${target} runs to win`;
  } else if (inn.inningsNumber === 2 && target !== null && runsNeeded !== null) {
    situationText = `${inn.battingTeam.name} need ${runsNeeded} run${runsNeeded === 1 ? '' : 's'} from ${ballsRemaining} ball${ballsRemaining === 1 ? '' : 's'}`;
  } else if (inn.legalBalls === 0 && inn.totalDeliveries === 0) {
    situationText = `${inn.battingTeam.name} batting first · Awaiting first delivery`;
  } else {
    situationText = `${inn.battingTeam.name} ${inn.runs}/${inn.wickets} (${score.oversDisplay} ov) · CRR ${crr.toFixed(2)}`;
  }

  const nextPrediction = computeNextPrediction({
    edition: state.edition,
    innings: inn.inningsNumber,
    matchStatus: state.status,
    inningsStatus: inn.status,
    legalBalls: inn.legalBalls,
    deliveriesInCurrentOver: inn.thisOver.length,
    oversLimit: state.oversLimit,
  });

  return {
    matchId: state.matchId,
    lastSeq: state.lastSeq,
    edition: state.edition,
    innings: inn.inningsNumber,
    status: state.status,
    battingTeamCode: inn.battingTeam.code,
    bowlingTeamCode: inn.bowlingTeam.code,
    score,
    firstInningsSummary: state.firstInningsSummary,
    target,
    runsNeeded,
    ballsRemaining,
    crr,
    rrr,
    freeHit: inn.freeHit,
    batters: buildBatterSnapshots(inn),
    bowler: buildBowlerSnapshot(inn),
    thisOver: inn.thisOver.map((chip) => ({ ...chip })),
    lastDeliveryOutcome: options.lastDeliveryOutcome,
    situationText,
    resultText: options.resultText,
    nextPrediction,
    updatedAt: options.nowIso,
  };
}

export function createInitialInningsState(params: {
  edition: number;
  inningsNumber: 1 | 2;
  battingTeam: Team;
  bowlingTeam: Team;
  targetRuns: number | null;
}): InningsEngineState {
  const { striker, nonStriker, openingBowler } = getOpeningLineup(
    params.battingTeam,
    params.bowlingTeam,
  );
  return {
    edition: params.edition,
    inningsNumber: params.inningsNumber,
    battingTeam: params.battingTeam,
    bowlingTeam: params.bowlingTeam,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    totalDeliveries: 0,
    extrasWide: 0,
    extrasNoBall: 0,
    extrasBye: 0,
    extrasLegBye: 0,
    targetRuns: params.targetRuns,
    status: 'live',
    strikerId: striker.id,
    nonStrikerId: nonStriker.id,
    bowlerId: openingBowler.id,
    freeHit: false,
    scorecard: buildInitialScorecard(params.battingTeam, params.bowlingTeam),
    thisOver: [],
    currentOverBowlerRuns: 0,
    currentOverTotalRuns: 0,
    currentOverWickets: 0,
  };
}

/**
 * Pure deterministic cricket scoring reducer.
 * Applies a single delivery to an immutable MatchEngineState and returns the updated state,
 * immutable delivery record, post-delivery snapshot, and over/innings/match completion signals.
 */
export function applyDelivery(
  currentState: MatchEngineState,
  input: DeliveryInput,
  nextSeq: number,
  nowIso: string = new Date().toISOString(),
): ReduceDeliveryResult {
  if (currentState.status === 'completed') {
    throw new Error('Cannot apply delivery to a completed match without starting a new edition');
  }
  if (currentState.innings.status === 'completed') {
    throw new Error('Cannot apply delivery to a completed innings without rolling over');
  }
  if (nextSeq <= currentState.lastSeq) {
    throw new Error(`nextSeq (${nextSeq}) must strictly exceed lastSeq (${currentState.lastSeq})`);
  }

  const inn = currentState.innings;
  const maxLegalBalls = currentState.oversLimit * BALLS_PER_OVER;

  // Validate delivery inputs
  const extraType = input.extraType;
  const legalBall = extraType === 'none' || extraType === 'bye' || extraType === 'leg_bye';
  const isFreeHitDelivery = inn.freeHit;

  let runsBat = Math.max(0, Math.floor(input.runsBat));
  let runsExtra = Math.max(0, Math.floor(input.runsExtra));

  if (extraType === 'wide') {
    runsBat = 0;
    runsExtra = Math.max(1, runsExtra);
  } else if (extraType === 'no_ball') {
    runsExtra = Math.max(1, runsExtra);
  } else if (extraType === 'bye' || extraType === 'leg_bye') {
    runsBat = 0;
    runsExtra = Math.max(1, runsExtra);
  } else {
    runsExtra = 0;
  }

  const runsTotal = runsBat + runsExtra;

  let isWicket = input.isWicket;
  let wicketType: WicketType | null = isWicket ? (input.wicketType ?? 'caught') : null;

  if (isWicket && wicketType && !isDismissalLegal(wicketType, extraType, isFreeHitDelivery)) {
    throw new AppError(
      'VALIDATION_ERROR',
      `Illegal dismissal "${wicketType}" on extraType="${extraType}", freeHit=${String(isFreeHitDelivery)}`,
    );
  }

  // Over & delivery indices BEFORE advancing legalBalls
  const overNumber = Math.floor(inn.legalBalls / BALLS_PER_OVER) + 1;
  const deliveryInOver = inn.thisOver.length + 1;
  const nextLegalBalls = inn.legalBalls + (legalBall ? 1 : 0);
  const ballInOverAfter =
    legalBall && nextLegalBalls % BALLS_PER_OVER === 0
      ? BALLS_PER_OVER
      : nextLegalBalls % BALLS_PER_OVER;

  const scorecard = cloneScorecard(inn.scorecard);
  const strikerBefore = inn.strikerId;
  const nonStrikerBefore = inn.nonStrikerId;
  const bowlerId = inn.bowlerId;

  const strikerPlayer = findPlayer(inn.battingTeam, strikerBefore);
  const bowlerPlayer = findPlayer(inn.bowlingTeam, bowlerId);

  const strikerRow = scorecard.batting.find((b) => b.playerId === strikerBefore);
  const bowlerRow = scorecard.bowling.find((b) => b.playerId === bowlerId);
  if (!strikerRow || !bowlerRow) {
    throw new Error('Active striker or bowler not present in scorecard');
  }

  // Update batter stats
  // ICC laws: wide does not count as ball faced; legal ball and no-ball DO count as ball faced.
  if (extraType !== 'wide') {
    strikerRow.balls += 1;
  }
  strikerRow.runs += runsBat;
  const isBoundary =
    extraType !== 'wide' &&
    extraType !== 'bye' &&
    extraType !== 'leg_bye' &&
    (runsBat === 4 || runsBat === 6);
  const boundaryType: '4' | '6' | null = isBoundary ? (runsBat === 6 ? '6' : '4') : null;
  if (boundaryType === '4') {
    strikerRow.fours += 1;
  } else if (boundaryType === '6') {
    strikerRow.sixes += 1;
  }

  // Update bowler stats (byes and leg-byes do NOT count against bowler runs conceded)
  if (legalBall) {
    bowlerRow.legalBalls += 1;
  }
  const bowlerRunsOnBall = extraType === 'bye' || extraType === 'leg_bye' ? 0 : runsTotal;
  bowlerRow.runsConceded += bowlerRunsOnBall;
  if (extraType === 'wide') {
    bowlerRow.wides += runsExtra;
  } else if (extraType === 'no_ball') {
    bowlerRow.noBalls += 1;
  }

  // Update innings totals & extras breakdown
  const nextRuns = inn.runs + runsTotal;
  const nextTotalDeliveries = inn.totalDeliveries + 1;
  const nextExtrasWide = inn.extrasWide + (extraType === 'wide' ? runsExtra : 0);
  const nextExtrasNoBall = inn.extrasNoBall + (extraType === 'no_ball' ? runsExtra : 0);
  const nextExtrasBye = inn.extrasBye + (extraType === 'bye' ? runsExtra : 0);
  const nextExtrasLegBye = inn.extrasLegBye + (extraType === 'leg_bye' ? runsExtra : 0);

  // Free hit progression:
  // - no_ball ALWAYS sets next freeHit = true
  // - wide on a free hit CARRIES freeHit = true to the next delivery
  // - any legal ball clears freeHit = false
  let nextFreeHit = false;
  if (extraType === 'no_ball') {
    nextFreeHit = true;
  } else if (extraType === 'wide' && isFreeHitDelivery) {
    nextFreeHit = true;
  }

  // Strike changes from runs completed on the delivery
  let runsForStrikeSwap = 0;
  if (extraType === 'none' || extraType === 'no_ball') {
    runsForStrikeSwap = runsBat;
  } else if (extraType === 'bye' || extraType === 'leg_bye') {
    runsForStrikeSwap = runsExtra;
  } else if (extraType === 'wide') {
    runsForStrikeSwap = Math.max(0, runsExtra - 1);
  }

  let nextStrikerId = strikerBefore;
  let nextNonStrikerId = nonStrikerBefore;

  if (runsForStrikeSwap % 2 === 1) {
    [nextStrikerId, nextNonStrikerId] = [nextNonStrikerId, nextStrikerId];
  }

  // Wicket & next batter resolution
  let nextWickets = inn.wickets;
  let dismissedPlayerId: string | null = null;
  let dismissedPlayer: Player | null = null;

  if (isWicket && wicketType) {
    nextWickets += 1;
    const dismissedEnd = wicketType === 'run_out' ? (input.dismissedEnd ?? 'striker') : 'striker';

    if (wicketType === 'run_out') {
      dismissedPlayerId = dismissedEnd === 'non_striker' ? nonStrikerBefore : strikerBefore;
    } else {
      dismissedPlayerId = strikerBefore;
      bowlerRow.wickets += 1;
    }

    dismissedPlayer = findPlayer(inn.battingTeam, dismissedPlayerId);
    const dismissedRow = scorecard.batting.find((b) => b.playerId === dismissedPlayerId);
    if (dismissedRow) {
      dismissedRow.isOut = true;
      dismissedRow.dismissalText = buildDismissalText(wicketType, bowlerPlayer, inn.bowlingTeam);
    }

    const fowEntry: FallOfWicketRecord = {
      wicketNumber: nextWickets,
      runs: nextRuns,
      oversDisplay: formatCompletedOvers(nextLegalBalls),
      playerId: dismissedPlayer.id,
      playerName: dismissedPlayer.name,
      seq: nextSeq,
    };
    scorecard.fallOfWickets.push(fowEntry);

    if (nextWickets < MAX_WICKETS) {
      const nextIncoming = scorecard.batting.find(
        (b) => !b.isOut && b.playerId !== strikerBefore && b.playerId !== nonStrikerBefore,
      );
      if (nextIncoming) {
        if (wicketType === 'run_out') {
          if (nextStrikerId === dismissedPlayerId) {
            nextStrikerId = nextIncoming.playerId;
          } else {
            nextNonStrikerId = nextIncoming.playerId;
          }
        } else {
          // Under modern ICC T20 laws, incoming batter takes strike for caught/bowled/lbw/stumped
          // (unless end-of-over swap moves them to non-striker right below).
          const survivor = strikerBefore === dismissedPlayerId ? nonStrikerBefore : strikerBefore;
          nextStrikerId = nextIncoming.playerId;
          nextNonStrikerId = survivor;
        }
      }
    }
  } else {
    isWicket = false;
    wicketType = null;
  }

  const outcomeCode = buildOutcomeCode({
    extraType,
    runsBat,
    runsExtra,
    runsTotal,
    isWicket,
  });

  const outcome: DeliveryOutcome = {
    runsBat,
    runsExtra,
    runsTotal,
    extraType,
    isWicket,
    wicketType,
    dismissedPlayerId,
    isBoundary,
    boundaryType,
    isFreeHit: isFreeHitDelivery,
    outcomeCode,
  };

  const chip: OverBallChip = {
    seq: nextSeq,
    outcomeCode,
    runsTotal,
    legalBall,
    isWicket,
    isBoundary,
  };

  const updatedThisOver = [...inn.thisOver, chip];
  const updatedOverTotalRuns = inn.currentOverTotalRuns + runsTotal;
  const updatedOverBowlerRuns = inn.currentOverBowlerRuns + bowlerRunsOnBall;
  const updatedOverWickets = inn.currentOverWickets + (isWicket ? 1 : 0);

  // Evaluate innings / chase / over completion
  const chaseWon = inn.inningsNumber === 2 && inn.targetRuns !== null && nextRuns >= inn.targetRuns;
  const allOut = nextWickets >= MAX_WICKETS;
  const oversExhausted = nextLegalBalls >= maxLegalBalls;
  const overCompletedNaturally = legalBall && nextLegalBalls % BALLS_PER_OVER === 0;
  const inningsEnded = chaseWon || allOut || oversExhausted;

  let nextBowlerId = bowlerId;
  let nextThisOver = updatedThisOver;
  let nextOverTotalRuns = updatedOverTotalRuns;
  let nextOverBowlerRuns = updatedOverBowlerRuns;
  let nextOverWickets = updatedOverWickets;
  let overSettlement: OverSettlementSignal | null = null;

  if (overCompletedNaturally) {
    // Maiden credit if 6 legal balls with 0 bowler-conceded runs
    if (updatedOverBowlerRuns === 0) {
      bowlerRow.maidens += 1;
    }

    const summary: OverSummaryRecord = {
      over: overNumber,
      runs: updatedOverTotalRuns,
      wickets: updatedOverWickets,
      legalBalls: BALLS_PER_OVER,
      bowlerId,
    };
    scorecard.overs.push(summary);

    overSettlement = {
      matchId: currentState.matchId,
      edition: currentState.edition,
      innings: inn.inningsNumber,
      over: overNumber,
      actualRuns: updatedOverTotalRuns,
      legalBallsInOver: BALLS_PER_OVER,
      completedNaturally: true,
      finalSeq: nextSeq,
    };

    if (!inningsEnded) {
      // End-of-over strike change (after any odd-run swap from the ball itself!)
      [nextStrikerId, nextNonStrikerId] = [nextNonStrikerId, nextStrikerId];
      // Rotate bowler for the next over
      nextBowlerId = selectNextBowlerId(
        inn.bowlingTeam,
        scorecard.bowling,
        bowlerId,
        overNumber + 1,
      );
      // Reset active over trackers for the upcoming over
      nextThisOver = [];
      nextOverTotalRuns = 0;
      nextOverBowlerRuns = 0;
      nextOverWickets = 0;
    }
  } else if (inningsEnded) {
    // Partial final over (all out or chase won mid-over): record partial over summary
    // and emit completedNaturally=false so Phase 06 can void incomplete-over predictions cleanly.
    const partialLegalBalls = nextLegalBalls % BALLS_PER_OVER;
    const summary: OverSummaryRecord = {
      over: overNumber,
      runs: updatedOverTotalRuns,
      wickets: updatedOverWickets,
      legalBalls: partialLegalBalls,
      bowlerId,
    };
    scorecard.overs.push(summary);

    overSettlement = {
      matchId: currentState.matchId,
      edition: currentState.edition,
      innings: inn.inningsNumber,
      over: overNumber,
      actualRuns: updatedOverTotalRuns,
      legalBallsInOver: partialLegalBalls,
      completedNaturally: false,
      finalSeq: nextSeq,
    };
  }

  const nextInningsStatus: 'live' | 'completed' = inningsEnded ? 'completed' : 'live';
  let nextMatchStatus: MatchStatus = 'live';
  let inningsCompleted: InningsCompletedSignal | null = null;
  let matchCompleted: MatchCompletedSignal | null = null;
  let resultText: string | null = null;
  let nextFirstInningsSummary = currentState.firstInningsSummary;

  const nextInningsState: InningsEngineState = {
    ...inn,
    runs: nextRuns,
    wickets: nextWickets,
    legalBalls: nextLegalBalls,
    totalDeliveries: nextTotalDeliveries,
    extrasWide: nextExtrasWide,
    extrasNoBall: nextExtrasNoBall,
    extrasBye: nextExtrasBye,
    extrasLegBye: nextExtrasLegBye,
    status: nextInningsStatus,
    strikerId: nextStrikerId,
    nonStrikerId: nextNonStrikerId,
    bowlerId: nextBowlerId,
    freeHit: inningsEnded ? false : nextFreeHit,
    scorecard,
    thisOver: nextThisOver,
    currentOverTotalRuns: nextOverTotalRuns,
    currentOverBowlerRuns: nextOverBowlerRuns,
    currentOverWickets: nextOverWickets,
  };

  if (inningsEnded && inn.inningsNumber === 1) {
    nextMatchStatus = 'innings_break';
    const targetForChase = nextRuns + 1;
    nextFirstInningsSummary = buildInningsScoreSummary(nextInningsState, currentState.oversLimit);
    inningsCompleted = {
      matchId: currentState.matchId,
      edition: currentState.edition,
      innings: 1,
      runs: nextRuns,
      wickets: nextWickets,
      legalBalls: nextLegalBalls,
      targetForNextInnings: targetForChase,
      finalSeq: nextSeq,
    };
  } else if (inningsEnded && inn.inningsNumber === 2) {
    nextMatchStatus = 'completed';
    const target = inn.targetRuns ?? 1;
    const firstInningsRuns = target - 1;

    let winnerTeamCode: string | null = null;
    let isTie = false;

    if (nextRuns >= target) {
      const wicketsRemaining = MAX_WICKETS - nextWickets;
      const ballsLeft = Math.max(0, maxLegalBalls - nextLegalBalls);
      winnerTeamCode = inn.battingTeam.code;
      resultText = `${inn.battingTeam.name} won by ${wicketsRemaining} wicket${wicketsRemaining === 1 ? '' : 's'} (${ballsLeft} ball${ballsLeft === 1 ? '' : 's'} left)`;
    } else if (nextRuns === firstInningsRuns) {
      isTie = true;
      winnerTeamCode = null;
      resultText = `Match tied · Both teams finished on ${nextRuns} runs`;
    } else {
      const runMargin = firstInningsRuns - nextRuns;
      winnerTeamCode = inn.bowlingTeam.code;
      resultText = `${inn.bowlingTeam.name} won by ${runMargin} run${runMargin === 1 ? '' : 's'}`;
    }

    inningsCompleted = {
      matchId: currentState.matchId,
      edition: currentState.edition,
      innings: 2,
      runs: nextRuns,
      wickets: nextWickets,
      legalBalls: nextLegalBalls,
      targetForNextInnings: null,
      finalSeq: nextSeq,
    };

    matchCompleted = {
      matchId: currentState.matchId,
      edition: currentState.edition,
      winnerTeamCode,
      resultSummary: resultText,
      isTie,
      finalSeq: nextSeq,
    };
  }

  const nextState: MatchEngineState = {
    ...currentState,
    status: nextMatchStatus,
    lastSeq: nextSeq,
    firstInningsSummary: nextFirstInningsSummary,
    innings: nextInningsState,
  };

  const snapshot = buildMatchSnapshotFromState(nextState, {
    lastDeliveryOutcome: outcomeCode,
    resultText,
    nowIso,
  });

  const commentaryText = buildDeterministicCommentary({
    bowler: bowlerPlayer,
    striker: strikerPlayer,
    dismissedPlayer,
    outcome,
    over: overNumber,
    ballInOver: ballInOverAfter,
  });

  const delivery: ReducedDeliveryRecord = {
    matchId: currentState.matchId,
    seq: nextSeq,
    edition: currentState.edition,
    innings: inn.inningsNumber,
    over: overNumber,
    ballInOver: ballInOverAfter,
    deliveryInOver,
    legalBall,
    strikerId: strikerBefore,
    nonStrikerId: nonStrikerBefore,
    bowlerId,
    outcome,
    commentaryText,
    commentarySource: 'deterministic',
    snapshot,
  };

  return {
    nextState,
    delivery,
    overSettlement,
    inningsCompleted,
    matchCompleted,
  };
}

/**
 * Transitions a MatchEngineState from innings 1 break into live innings 2.
 */
export function startSecondInningsState(currentState: MatchEngineState): MatchEngineState {
  if (currentState.innings.inningsNumber !== 1 || currentState.innings.status !== 'completed') {
    throw new Error('Cannot start innings 2 before innings 1 is completed');
  }

  const targetRuns = currentState.innings.runs + 1;
  const firstSummary =
    currentState.firstInningsSummary ??
    buildInningsScoreSummary(currentState.innings, currentState.oversLimit);

  const innings2 = createInitialInningsState({
    edition: currentState.edition,
    inningsNumber: 2,
    battingTeam: currentState.innings.bowlingTeam,
    bowlingTeam: currentState.innings.battingTeam,
    targetRuns,
  });

  return {
    ...currentState,
    status: 'live',
    firstInningsSummary: firstSummary,
    innings: innings2,
  };
}

/**
 * Starts the next simulation edition without resetting match seq.
 * Alternates opening batting side between editions so fans see both teams bat first across loops.
 */
export function startNextEditionState(currentState: MatchEngineState): {
  nextState: MatchEngineState;
  tossWinnerCode: string;
} {
  const nextEdition = currentState.edition + 1;
  const homeBatsFirst = nextEdition % 2 === 1;
  const battingTeam = homeBatsFirst ? currentState.homeTeam : currentState.awayTeam;
  const bowlingTeam = homeBatsFirst ? currentState.awayTeam : currentState.homeTeam;

  const innings1 = createInitialInningsState({
    edition: nextEdition,
    inningsNumber: 1,
    battingTeam,
    bowlingTeam,
    targetRuns: null,
  });

  return {
    tossWinnerCode: battingTeam.code,
    nextState: {
      ...currentState,
      edition: nextEdition,
      status: 'live',
      firstInningsSummary: null,
      innings: innings1,
    },
  };
}

/**
 * Reconstructs the authoritative MatchEngineState and MatchSnapshot for a given edition
 * strictly by replaying persisted deliveries through applyDelivery().
 * Used in tests and auditing to prove snapshot consistency and lossless event history.
 */
export function reconstructEditionSnapshot(params: {
  matchId: string;
  title: string;
  oversLimit?: number;
  edition: number;
  startSeq: number;
  homeTeam: Team;
  awayTeam: Team;
  battingFirstCode: string;
  deliveries: ReadonlyArray<{
    seq: number;
    innings: number;
    strikerId: string;
    nonStrikerId: string;
    outcome: DeliveryOutcome;
    createdAt: string;
  }>;
}): { state: MatchEngineState; snapshot: MatchSnapshot } {
  const oversLimit = params.oversLimit ?? T20_OVERS_LIMIT;
  const battingTeam =
    params.battingFirstCode === params.homeTeam.code ? params.homeTeam : params.awayTeam;
  const bowlingTeam =
    params.battingFirstCode === params.homeTeam.code ? params.awayTeam : params.homeTeam;

  let state: MatchEngineState = {
    matchId: params.matchId,
    title: params.title,
    oversLimit,
    edition: params.edition,
    status: 'live',
    lastSeq: params.startSeq,
    homeTeam: params.homeTeam,
    awayTeam: params.awayTeam,
    firstInningsSummary: null,
    innings: createInitialInningsState({
      edition: params.edition,
      inningsNumber: 1,
      battingTeam,
      bowlingTeam,
      targetRuns: null,
    }),
  };

  let lastSnapshot = buildMatchSnapshotFromState(state, {
    lastDeliveryOutcome: null,
    resultText: null,
    nowIso: params.deliveries[0]?.createdAt ?? new Date().toISOString(),
  });

  for (const d of params.deliveries) {
    if (d.innings === 2 && state.innings.inningsNumber === 1) {
      state = startSecondInningsState(state);
    }

    const dismissedEnd: 'striker' | 'non_striker' | undefined =
      d.outcome.isWicket && d.outcome.wicketType === 'run_out'
        ? d.outcome.dismissedPlayerId === d.nonStrikerId
          ? 'non_striker'
          : 'striker'
        : undefined;

    const reduced = applyDelivery(
      state,
      {
        runsBat: d.outcome.runsBat,
        runsExtra: d.outcome.runsExtra,
        extraType: d.outcome.extraType,
        isWicket: d.outcome.isWicket,
        wicketType: d.outcome.wicketType,
        dismissedEnd,
      },
      d.seq,
      d.createdAt,
    );
    state = reduced.nextState;
    lastSnapshot = reduced.delivery.snapshot;
  }

  return { state, snapshot: lastSnapshot };
}
