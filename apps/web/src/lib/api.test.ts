import { describe, expect, it } from 'vitest';
import { buildMatchWsUrl } from './api';

describe('web single-origin WebSocket URL builder', () => {
  it('derives ws:// from http: origin and encodes matchId and since', () => {
    expect(
      buildMatchWsUrl('demo', 0, {
        protocol: 'http:',
        host: 'localhost:5173',
      }),
    ).toBe('ws://localhost:5173/ws?matchId=demo&since=0');
  });

  it('derives wss:// from https: origin and clamps negative since to 0', () => {
    expect(
      buildMatchWsUrl('demo', -12, {
        protocol: 'https:',
        host: 'live.krikbuzz.example',
      }),
    ).toBe('wss://live.krikbuzz.example/ws?matchId=demo&since=0');
  });
});
