import {
  HealthResponseSchema,
  MatchesListResponseSchema,
  type HealthResponse,
  type MatchSummary,
} from '@krikbuzz/shared';

export async function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  const response = await fetch('/api/health', {
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!response.ok) {
    throw new Error(`Health request failed with HTTP ${response.status}`);
  }
  const json: unknown = await response.json();
  return HealthResponseSchema.parse(json);
}

export async function fetchMatches(signal?: AbortSignal): Promise<MatchSummary[]> {
  const response = await fetch('/api/matches', {
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!response.ok) {
    throw new Error(`Matches request failed with HTTP ${response.status}`);
  }
  const json: unknown = await response.json();
  return MatchesListResponseSchema.parse(json).matches;
}

/**
 * Constructs a same-origin native WebSocket URL matching the current browser location.
 */
export function buildMatchWsUrl(
  matchId: string,
  since: number = 0,
  loc: Pick<Location, 'protocol' | 'host'> = window.location,
): string {
  const wsProtocol = loc.protocol === 'https:' ? 'wss:' : 'ws:';
  const params = new URLSearchParams({
    matchId,
    since: String(Math.max(0, Math.floor(since))),
  });
  return `${wsProtocol}//${loc.host}/ws?${params.toString()}`;
}
