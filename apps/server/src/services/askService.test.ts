import { describe, expect, it } from 'vitest';
import { classifyAskIntentDeterministic, formatChaseAnswer } from './askService.js';

const allPlayers = [
  { id: 'ind-rohit', name: 'Rohit Sharma', shortName: 'R. Sharma' },
  { id: 'ind-kohli', name: 'Virat Kohli', shortName: 'V. Kohli' },
  { id: 'aus-starc', name: 'Mitchell Starc', shortName: 'M. Starc' },
];

const HOME = { code: 'IND', name: 'India' };
const AWAY = { code: 'AUS', name: 'Australia' };

describe('A3 & Issue 2 · Ask batting/defending chase awareness and intent routing', () => {
  it('routes Hinglish and English chase-equation questions to target_chase', () => {
    const chaseQuestions = [
      'India ko jeetne ke liye kitne runs chahiye aur kitni balls bachi hain?',
      'Australia ko jeetne ke liye kitne runs chahiye?',
      'Kitne chahiye?',
      'How many off how many?',
      'Kitne runs chahiye jeetne ke liye?',
    ];

    for (const q of chaseQuestions) {
      expect(classifyAskIntentDeterministic(q, allPlayers).intent, q).toBe('target_chase');
    }
  });

  it('refuses Hinglish and English future-outcome winner predictions as unsupported', () => {
    const futureQuestions = [
      'India jeetegi kya?',
      'Australia jeetegi kya?',
      'Will India win?',
      'Will Australia win?',
      'Kaun jeetega aaj?',
      'What is the weather forecast?',
    ];

    for (const q of futureQuestions) {
      expect(classifyAskIntentDeterministic(q, allPlayers).intent, q).toBe('unsupported');
    }
  });

  it('Issue 2 regression: explains defending vs chasing roles for Australia chasing 216, reversed teams, 1st innings, and completed match', () => {
    // Australia chasing 216 (India defending 215), 20/1 after 3.1 overs (19 legal balls -> 101 balls left, 196 runs needed)
    const defendingNamed = formatChaseAnswer({
      question: 'India ko jeetne ke liye kitne runs chahiye?',
      matchStatus: 'live',
      resultText: null,
      homeTeam: HOME,
      awayTeam: AWAY,
      battingTeamCode: 'AUS',
      runs: 20,
      wickets: 1,
      legalBalls: 19,
      oversLimit: 20,
      target: 216,
      rrr: 11.64,
    });
    expect(defendingNamed).toBe(
      'India 215 defend kar rahi hai. Australia ko 101 balls mein 196 runs chahiye.',
    );

    // Same state in English when naming defending side
    const defendingNamedEn = formatChaseAnswer({
      question: 'How many runs does India need to win?',
      matchStatus: 'live',
      resultText: null,
      homeTeam: HOME,
      awayTeam: AWAY,
      battingTeamCode: 'AUS',
      runs: 20,
      wickets: 1,
      legalBalls: 19,
      oversLimit: 20,
      target: 216,
      rrr: 11.64,
    });
    expect(defendingNamedEn).toBe(
      'India are defending 215. Australia need 196 runs from 101 balls.',
    );

    // Reversed teams: India chasing 187 (Australia defending 186), 22/4 after 4.0 overs -> question names Australia
    const reversed = formatChaseAnswer({
      question: 'Australia ko jeetne ke liye kitne runs chahiye?',
      matchStatus: 'live',
      resultText: null,
      homeTeam: HOME,
      awayTeam: AWAY,
      battingTeamCode: 'IND',
      runs: 22,
      wickets: 4,
      legalBalls: 24,
      oversLimit: 20,
      target: 187,
      rrr: 10.31,
    });
    expect(reversed).toBe(
      'Australia 186 defend kar rahi hai. India ko 96 balls mein 165 runs chahiye.',
    );

    // First innings (no chase yet)
    const firstInnings = formatChaseAnswer({
      question: 'India ko kitne runs chahiye?',
      matchStatus: 'live',
      resultText: null,
      homeTeam: HOME,
      awayTeam: AWAY,
      battingTeamCode: 'IND',
      runs: 48,
      wickets: 1,
      legalBalls: 30,
      oversLimit: 20,
      target: null,
      rrr: null,
    });
    expect(firstInnings).toContain('1st innings');
    expect(firstInnings).toContain('Australia bowling');

    // Completed match
    const completed = formatChaseAnswer({
      question: 'How many off how many?',
      matchStatus: 'completed',
      resultText: 'India won by 12 runs',
      homeTeam: HOME,
      awayTeam: AWAY,
      battingTeamCode: 'AUS',
      runs: 203,
      wickets: 9,
      legalBalls: 120,
      oversLimit: 20,
      target: 216,
      rrr: null,
    });
    expect(completed).toContain('India won by 12 runs');
  });
});
