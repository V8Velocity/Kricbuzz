import crypto from 'node:crypto';
import argon2 from 'argon2';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import {
  AppError,
  AuthResponseSchema,
  LoginRequestSchema,
  SanitizedUserSchema,
  SignupRequestSchema,
  type AuthResponse,
  type SanitizedUser,
} from '@krikbuzz/shared';
import type { AppDatabase } from '../db/client.js';
import { sessions, users } from '../db/schema.js';
import { assertSafeDisplayName } from './moderationService.js';

const ARGON2_OPTIONS: argon2.Options = {
  type: argon2.argon2id,
  memoryCost: 19_456, // 19 MiB (OWASP recommended baseline)
  timeCost: 2,
  parallelism: 1,
};

let dummyHashPromise: Promise<string> | null = null;

function getDummyArgon2Hash(): Promise<string> {
  if (!dummyHashPromise) {
    // Generated dynamically per process so timing checks work without hard-coded secrets.
    dummyHashPromise = argon2.hash(crypto.randomBytes(24).toString('hex'), ARGON2_OPTIONS);
  }
  return dummyHashPromise;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export async function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, ARGON2_OPTIONS);
}

export async function verifyPassword(
  passwordHash: string,
  candidatePassword: string,
): Promise<boolean> {
  try {
    return await argon2.verify(passwordHash, candidatePassword);
  } catch {
    return false;
  }
}

export function generateOpaqueToken(): string {
  // 256 bits of cryptographic entropy, URL-safe opaque Bearer token
  return crypto.randomBytes(32).toString('base64url');
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

export function sanitizeUser(row: {
  id: string;
  name: string;
  email: string;
  role: 'fan' | 'admin';
}): SanitizedUser {
  return SanitizedUserSchema.parse({
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
  });
}

function isPgUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const pgErr = err as { code?: string; cause?: { code?: string } };
  return pgErr.code === '23505' || pgErr.cause?.code === '23505';
}

export interface AuthenticatedContext {
  sessionId: string;
  expiresAt: Date;
  user: SanitizedUser;
}

/**
 * Public signup. Always assigns role="fan" regardless of any extra fields in input.
 */
export async function signupFan(
  db: AppDatabase,
  rawInput: unknown,
  sessionTtlSeconds: number,
): Promise<AuthResponse> {
  const parsed = SignupRequestSchema.parse(rawInput);
  const email = normalizeEmail(parsed.email);
  const name = parsed.name.trim();
  assertSafeDisplayName(name);
  const passwordHash = await hashPassword(parsed.password);
  const rawToken = generateOpaqueToken();
  const tokenHash = hashSessionToken(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + sessionTtlSeconds * 1000);

  try {
    const createdUser = await db.transaction(async (tx) => {
      const [userRow] = await tx
        .insert(users)
        .values({
          email,
          name,
          passwordHash,
          role: 'fan', // Unconditionally fan for every public signup
          createdAt: now,
          updatedAt: now,
        })
        .returning({
          id: users.id,
          name: users.name,
          email: users.email,
          role: users.role,
        });

      if (!userRow) {
        throw new AppError('INTERNAL_ERROR', 'Unable to create user account.');
      }

      await tx.insert(sessions).values({
        userId: userRow.id,
        tokenHash,
        expiresAt,
        createdAt: now,
      });

      return userRow;
    });

    return AuthResponseSchema.parse({
      token: rawToken,
      user: sanitizeUser(createdUser),
    });
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throw new AppError('CONFLICT', 'An account with this email already exists.');
    }
    throw err;
  }
}

/**
 * Authenticates an existing user and issues an expiring high-entropy opaque Bearer session.
 * Always returns an identical generic 401 failure regardless of whether email or password failed.
 */
export async function loginUser(
  db: AppDatabase,
  rawInput: unknown,
  sessionTtlSeconds: number,
): Promise<AuthResponse> {
  const parsed = LoginRequestSchema.parse(rawInput);
  const email = normalizeEmail(parsed.email);

  const [userRow] = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      passwordHash: users.passwordHash,
      role: users.role,
    })
    .from(users)
    .where(sql`lower(${users.email}) = ${email}`)
    .limit(1);

  if (!userRow) {
    // Perform constant-work Argon2id verification to reduce user-enumeration timing signal
    const dummyHash = await getDummyArgon2Hash();
    await verifyPassword(dummyHash, parsed.password);
    throw new AppError('UNAUTHORIZED', 'Invalid email or password.');
  }

  const valid = await verifyPassword(userRow.passwordHash, parsed.password);
  if (!valid) {
    throw new AppError('UNAUTHORIZED', 'Invalid email or password.');
  }

  const rawToken = generateOpaqueToken();
  const tokenHash = hashSessionToken(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + sessionTtlSeconds * 1000);

  await db.insert(sessions).values({
    userId: userRow.id,
    tokenHash,
    expiresAt,
    createdAt: now,
  });

  return AuthResponseSchema.parse({
    token: rawToken,
    user: sanitizeUser(userRow),
  });
}

/**
 * Validates an opaque Bearer token against active (non-revoked, unexpired) database sessions.
 */
export async function authenticateBearerToken(
  db: AppDatabase,
  rawToken: string,
): Promise<AuthenticatedContext | null> {
  const tokenHash = hashSessionToken(rawToken);
  const now = new Date();

  const [row] = await db
    .select({
      sessionId: sessions.id,
      expiresAt: sessions.expiresAt,
      userId: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(
      and(
        eq(sessions.tokenHash, tokenHash),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, now),
      ),
    )
    .limit(1);

  if (!row) {
    return null;
  }

  return {
    sessionId: row.sessionId,
    expiresAt: row.expiresAt,
    user: sanitizeUser({
      id: row.userId,
      name: row.name,
      email: row.email,
      role: row.role,
    }),
  };
}

export async function revokeSession(db: AppDatabase, sessionId: string): Promise<void> {
  await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(sessions.id, sessionId), isNull(sessions.revokedAt)));
}

export interface ProvisionAdminResult {
  action: 'created' | 'updated';
  user: SanitizedUser;
}

/**
 * Server-side admin provisioning helper used exclusively by the documented CLI.
 * Never invoked by any public HTTP route.
 */
export async function provisionAdminUser(
  db: AppDatabase,
  rawInput: unknown,
): Promise<ProvisionAdminResult> {
  const parsed = SignupRequestSchema.parse(rawInput);
  const email = normalizeEmail(parsed.email);
  const name = parsed.name.trim();
  assertSafeDisplayName(name);
  const passwordHash = await hashPassword(parsed.password);
  const now = new Date();

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({
        id: users.id,
      })
      .from(users)
      .where(sql`lower(${users.email}) = ${email}`)
      .limit(1);

    if (existing) {
      const [updated] = await tx
        .update(users)
        .set({
          name,
          passwordHash,
          role: 'admin',
          updatedAt: now,
        })
        .where(eq(users.id, existing.id))
        .returning({
          id: users.id,
          name: users.name,
          email: users.email,
          role: users.role,
        });

      if (!updated) {
        throw new AppError('INTERNAL_ERROR', 'Failed to promote existing user to admin.');
      }

      return {
        action: 'updated',
        user: sanitizeUser(updated),
      };
    }

    const [created] = await tx
      .insert(users)
      .values({
        email,
        name,
        passwordHash,
        role: 'admin',
        createdAt: now,
        updatedAt: now,
      })
      .returning({
        id: users.id,
        name: users.name,
        email: users.email,
        role: users.role,
      });

    if (!created) {
      throw new AppError('INTERNAL_ERROR', 'Failed to create admin user.');
    }

    return {
      action: 'created',
      user: sanitizeUser(created),
    };
  });
}
