import "server-only";

import {
  createHash,
  randomBytes,
  type ScryptOptions,
  scrypt,
  timingSafeEqual,
} from "node:crypto";
import { cookies } from "next/headers";
import { cache } from "react";

import type { SessionUser } from "@/lib/types";
import { dbError } from "@/server/api";
import { supabaseAdmin } from "@/server/supabase";

export const SESSION_COOKIE = "kviz_session";
const SESSION_MAX_AGE = 60 * 60 * 24 * 30; // 30 dní

// ------------------------------------------------------------ passwords

const SCRYPT = { N: 16384, r: 8, p: 1, keyLength: 64 };

function derive(
  password: string,
  salt: Buffer,
  keyLength: number,
  options: ScryptOptions,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password.normalize("NFC"), salt, keyLength, options, (err, key) =>
      err ? reject(err) : resolve(key),
    );
  });
}

/** Returns `scrypt$N$r$p$salt$hash`, so the cost can be raised later. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const { N, r, p, keyLength } = SCRYPT;
  const key = await derive(password, salt, keyLength, { N, r, p });

  return [
    "scrypt",
    N,
    r,
    p,
    salt.toString("base64"),
    key.toString("base64"),
  ].join("$");
}

export async function verifyPassword(
  password: string,
  stored: string,
): Promise<boolean> {
  const [scheme, n, r, p, salt, hash] = stored.split("$");
  if (scheme !== "scrypt" || !salt || !hash) return false;

  const expected = Buffer.from(hash, "base64");

  try {
    const actual = await derive(
      password,
      Buffer.from(salt, "base64"),
      expected.length,
      { N: Number(n), r: Number(r), p: Number(p) },
    );
    return (
      actual.length === expected.length && timingSafeEqual(actual, expected)
    );
  } catch {
    return false;
  }
}

/**
 * A hash nobody's password matches. Checking against it when the e-mail is
 * unknown keeps the response time from revealing which accounts exist.
 */
let decoy: Promise<string> | null = null;

export async function burnPasswordCheck(password: string) {
  decoy ??= hashPassword(randomBytes(16).toString("hex"));
  await verifyPassword(password, await decoy);
}

// ------------------------------------------------------------- sessions

/** The cookie holds a random token; the database only knows its hash. */
function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function startUserSession(userId: string) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_MAX_AGE * 1000);

  const { error } = await supabaseAdmin()
    .from("user_sessions")
    .insert({
      user_id: userId,
      token_hash: hashToken(token),
      expires_at: expiresAt.toISOString(),
    });

  if (error) throw dbError(error);

  const store = await cookies();

  store.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_MAX_AGE,
  });
}

export async function endUserSession() {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;

  if (token) {
    const { error } = await supabaseAdmin()
      .from("user_sessions")
      .delete()
      .eq("token_hash", hashToken(token));

    if (error) throw dbError(error);
  }

  store.delete(SESSION_COOKIE);
}

/**
 * The signed-in user, or null. Memoized per request, because the layout
 * and the page both ask.
 */
export const currentUser = cache(async (): Promise<SessionUser | null> => {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;

  const tokenHash = hashToken(token);
  const db = supabaseAdmin();

  const { data, error } = await db
    .from("user_sessions")
    .select("expires_at, users(id, email, name)")
    .eq("token_hash", tokenHash)
    .maybeSingle();

  if (error) throw dbError(error);

  const row = data as unknown as {
    expires_at: string;
    users: SessionUser | null;
  } | null;

  if (!row?.users) return null;

  if (new Date(row.expires_at).getTime() <= Date.now()) {
    await db.from("user_sessions").delete().eq("token_hash", tokenHash);
    return null;
  }

  return { id: row.users.id, email: row.users.email, name: row.users.name };
});
