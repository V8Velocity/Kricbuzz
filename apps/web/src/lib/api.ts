import {
  ApiErrorResponseSchema,
  AskResponseSchema,
  AuthMeResponseSchema,
  AuthResponseSchema,
  BallsResponseSchema,
  ChatListResponseSchema,
  CreateChatResponseSchema,
  CreatePredictionResponseSchema,
  HealthResponseSchema,
  LeaderboardResponseSchema,
  MatchDetailResponseSchema,
  MatchScorecardResponseSchema,
  MatchesListResponseSchema,
  MyPredictionsResponseSchema,
  type AppErrorCode,
  type AskResponse,
  type AuthResponse,
  type ChatMessage,
  type CreatePredictionRequest,
  type Delivery,
  type HealthResponse,
  type LeaderboardResponse,
  type LoginRequest,
  type MatchScorecardResponse,
  type MatchSummary,
  type PredictionRecord,
  type SanitizedUser,
  type SignupRequest,
} from '@krikbuzz/shared';

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: AppErrorCode | 'UNKNOWN_ERROR';
  public readonly retryable: boolean;

  constructor(
    status: number,
    code: AppErrorCode | 'UNKNOWN_ERROR',
    message: string,
    retryable: boolean = false,
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }
}

async function parseErrorResponse(response: Response): Promise<ApiClientError> {
  try {
    const json: unknown = await response.json();
    const parsed = ApiErrorResponseSchema.safeParse(json);
    if (parsed.success) {
      return new ApiClientError(
        response.status,
        parsed.data.error.code,
        parsed.data.error.message,
        parsed.data.error.retryable ?? false,
      );
    }
  } catch {
    // Fallback below for non-JSON error responses
  }
  return new ApiClientError(
    response.status,
    'UNKNOWN_ERROR',
    `Request failed with HTTP ${response.status}`,
  );
}

export async function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  const response = await fetch('/api/health', {
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!response.ok) {
    throw await parseErrorResponse(response);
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
    throw await parseErrorResponse(response);
  }
  const json: unknown = await response.json();
  return MatchesListResponseSchema.parse(json).matches;
}

export async function fetchMatchById(matchId: string, signal?: AbortSignal): Promise<MatchSummary> {
  const response = await fetch(`/api/matches/${encodeURIComponent(matchId)}`, {
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!response.ok) {
    throw await parseErrorResponse(response);
  }
  const json: unknown = await response.json();
  return MatchDetailResponseSchema.parse(json).match;
}

export async function signup(input: SignupRequest): Promise<AuthResponse> {
  const response = await fetch('/api/auth/signup', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    throw await parseErrorResponse(response);
  }
  const json: unknown = await response.json();
  return AuthResponseSchema.parse(json);
}

export async function login(input: LoginRequest): Promise<AuthResponse> {
  const response = await fetch('/api/auth/login', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    throw await parseErrorResponse(response);
  }
  const json: unknown = await response.json();
  return AuthResponseSchema.parse(json);
}

export async function fetchMe(token: string, signal?: AbortSignal): Promise<SanitizedUser> {
  const response = await fetch('/api/auth/me', {
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    },
    signal,
  });
  if (!response.ok) {
    throw await parseErrorResponse(response);
  }
  const json: unknown = await response.json();
  return AuthMeResponseSchema.parse(json).user;
}

export async function logout(token: string): Promise<void> {
  const response = await fetch('/api/auth/logout', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  if (!response.ok && response.status !== 401) {
    throw await parseErrorResponse(response);
  }
}

export async function fetchMyPredictions(
  matchId: string,
  token: string,
  signal?: AbortSignal,
): Promise<PredictionRecord[]> {
  const response = await fetch(`/api/matches/${encodeURIComponent(matchId)}/predictions/me`, {
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    },
    signal,
  });
  if (!response.ok) {
    throw await parseErrorResponse(response);
  }
  const json: unknown = await response.json();
  return MyPredictionsResponseSchema.parse(json).predictions;
}

export async function submitPrediction(
  matchId: string,
  token: string,
  input: CreatePredictionRequest,
): Promise<PredictionRecord> {
  const response = await fetch(`/api/matches/${encodeURIComponent(matchId)}/predictions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    throw await parseErrorResponse(response);
  }
  const json: unknown = await response.json();
  return CreatePredictionResponseSchema.parse(json).prediction;
}

export async function fetchChatMessages(
  matchId: string,
  signal?: AbortSignal,
): Promise<ChatMessage[]> {
  const response = await fetch(`/api/matches/${encodeURIComponent(matchId)}/chat`, {
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!response.ok) {
    throw await parseErrorResponse(response);
  }
  const json: unknown = await response.json();
  return ChatListResponseSchema.parse(json).messages;
}

export async function postChatMessage(
  matchId: string,
  token: string,
  text: string,
): Promise<ChatMessage> {
  const response = await fetch(`/api/matches/${encodeURIComponent(matchId)}/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ text }),
  });
  if (!response.ok) {
    throw await parseErrorResponse(response);
  }
  const json: unknown = await response.json();
  return CreateChatResponseSchema.parse(json).message;
}

export async function fetchBallsSince(
  matchId: string,
  since: number,
  signal?: AbortSignal,
  until?: number,
): Promise<Delivery[]> {
  const safeSince = Math.max(0, Math.floor(since));
  const untilParam =
    until !== undefined && Number.isFinite(until) && until >= 1
      ? `&until=${Math.floor(until)}`
      : '';
  const response = await fetch(
    `/api/matches/${encodeURIComponent(matchId)}/balls?since=${safeSince}${untilParam}`,
    {
      headers: { Accept: 'application/json' },
      signal,
    },
  );
  if (!response.ok) {
    throw await parseErrorResponse(response);
  }
  const json: unknown = await response.json();
  return BallsResponseSchema.parse(json).balls;
}

export async function fetchLeaderboard(
  matchId: string,
  signal?: AbortSignal,
): Promise<LeaderboardResponse> {
  const response = await fetch(`/api/matches/${encodeURIComponent(matchId)}/leaderboard`, {
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!response.ok) {
    throw await parseErrorResponse(response);
  }
  const json: unknown = await response.json();
  return LeaderboardResponseSchema.parse(json);
}

export async function fetchHighlights(
  matchId: string,
  edition?: number,
  signal?: AbortSignal,
): Promise<
  Array<{
    matchId: string;
    edition: number;
    innings: number;
    language: 'en' | 'hinglish';
    items: Array<{ id: string; category: string; text: string; seqRefs: number[] }>;
    source: 'deterministic' | 'ai';
    asOfSeq: number;
    createdAt: string;
  }>
> {
  const query = edition !== undefined ? `?edition=${edition}` : '';
  const response = await fetch(`/api/matches/${encodeURIComponent(matchId)}/highlights${query}`, {
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!response.ok) {
    throw await parseErrorResponse(response);
  }
  const json = (await response.json()) as {
    highlights: Array<{
      matchId: string;
      edition: number;
      innings: number;
      language: 'en' | 'hinglish';
      items: Array<{ id: string; category: string; text: string; seqRefs: number[] }>;
      source: 'deterministic' | 'ai';
      asOfSeq: number;
      createdAt: string;
    }>;
  };
  return json.highlights ?? [];
}

export async function fetchScorecard(
  matchId: string,
  edition?: number,
  signal?: AbortSignal,
): Promise<MatchScorecardResponse> {
  const query = edition !== undefined ? `?edition=${edition}` : '';
  const response = await fetch(`/api/matches/${encodeURIComponent(matchId)}/scorecard${query}`, {
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!response.ok) {
    throw await parseErrorResponse(response);
  }
  const json: unknown = await response.json();
  return MatchScorecardResponseSchema.parse(json);
}

export async function askMatch(
  matchId: string,
  question: string,
  token?: string | null,
): Promise<AskResponse> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const response = await fetch(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ question }),
  });
  if (!response.ok) {
    throw await parseErrorResponse(response);
  }
  const json: unknown = await response.json();
  return AskResponseSchema.parse(json);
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
