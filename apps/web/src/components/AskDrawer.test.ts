import { describe, expect, it } from 'vitest';
import { buildAskStarterPrompts } from './AskDrawer';

describe('Issue 2 · AskDrawer batting-side starter prompts', () => {
  it('binds the chase suggestion dynamically to the active batting side', () => {
    const ausChase = buildAskStarterPrompts({ battingTeamName: 'Australia', isChase: true });
    expect(ausChase).toContain('Australia ko jeetne ke liye kitne runs chahiye?');
    expect(ausChase.some((q) => q.includes('India'))).toBe(false);

    const indChase = buildAskStarterPrompts({ battingTeamName: 'India', isChase: true });
    expect(indChase).toContain('India ko jeetne ke liye kitne runs chahiye?');

    const firstInn = buildAskStarterPrompts({ battingTeamName: 'Australia', isChase: false });
    expect(firstInn.some((q) => q.includes('jeetne ke liye'))).toBe(false);
    expect(firstInn).toContain('Australia ke kitne boundaries aur wickets hue?');
  });
});
