import { describe, expect, it } from 'vitest';
import { classifyAskIntentDeterministic } from './askService.js';

const allPlayers = [
  { id: 'ind-rohit', name: 'Rohit Sharma', shortName: 'R. Sharma' },
  { id: 'ind-kohli', name: 'Virat Kohli', shortName: 'V. Kohli' },
  { id: 'aus-starc', name: 'Mitchell Starc', shortName: 'M. Starc' },
];

describe('A3 · Ask intent routing for Hinglish & English chase equations vs winner predictions', () => {
  it('routes Hinglish and English chase-equation questions to target_chase', () => {
    const chaseQuestions = [
      'India ko jeetne ke liye kitne runs chahiye aur kitni balls bachi hain?',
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
      'Will India win?',
      'Kaun jeetega aaj?',
      'What is the weather forecast?',
    ];

    for (const q of futureQuestions) {
      expect(classifyAskIntentDeterministic(q, allPlayers).intent, q).toBe('unsupported');
    }
  });
});
