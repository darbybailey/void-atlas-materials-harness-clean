/**
 * Credits. Every change is a row in credit_ledger and the balance is their sum.
 * Free credits: at the first visit of each calendar month (UTC) the balance is topped up to FREE_CREDITS_MONTHLY
 * if it is lower, so free credits do not pile up. Paid plans add their monthly credits on each paid invoice.
 * A Claude answer reserves an estimate before the call and settles to the real cost after it.
 */
import type { Env } from './env.ts';
import { num } from './env.ts';
import { HttpError, now } from './util.ts';

export async function balance(env: Env, userId: string): Promise<number> {
  const r = await env.DB.prepare('SELECT COALESCE(SUM(delta), 0) AS b FROM credit_ledger WHERE user_id = ?').bind(userId).first<{ b: number }>();
  return r?.b ?? 0;
}

export const period = (t = Date.now()) => new Date(t).toISOString().slice(0, 7);

/**
 * The monthly free top-up in one statement (review item C4): the ledger row for the month is unique by its
 * reference, and its size is worked out inside the same statement, so a failure cannot record the month without
 * adding the credits.
 */
export async function monthlyTopUp(env: Env, userId: string): Promise<void> {
  const free = Math.max(0, Math.floor(num(env.FREE_CREDITS_MONTHLY, 0)));
  if (!free) return;
  const p = period();
  await env.DB.prepare(`INSERT OR IGNORE INTO credit_ledger (user_id, delta, kind, ref, note, created_at)
    SELECT ?1, MAX(0, ?2 - COALESCE(SUM(delta), 0)), 'grant', ?3, ?4, ?5 FROM credit_ledger WHERE user_id = ?1`)
    .bind(userId, free, `free:${userId}:${p}`, `Free credits for ${p}`, now()).run();
  await env.DB.prepare('INSERT OR IGNORE INTO monthly_grants (user_id, period) VALUES (?, ?)').bind(userId, p).run();
}

/**
 * Hold credits in one statement that succeeds only when the balance covers the hold (review item C2). D1 runs each
 * statement on its own, so simultaneous questions cannot all pass a balance check and then overdraw.
 */
export async function hold(env: Env, userId: string, amount: number, ref: string, note: string): Promise<boolean> {
  const r = await env.DB.prepare(`INSERT INTO credit_ledger (user_id, delta, kind, ref, note, created_at)
    SELECT ?1, ?2, 'reserve', ?3, ?4, ?5 WHERE (SELECT COALESCE(SUM(delta), 0) FROM credit_ledger WHERE user_id = ?1) >= ?6`)
    .bind(userId, -Math.round(amount), ref, note, now(), Math.round(amount)).run();
  return (r.meta.changes ?? 0) === 1;
}

export async function add(env: Env, userId: string, delta: number, kind: string, ref: string | null, note: string | null): Promise<boolean> {
  const r = await env.DB.prepare('INSERT OR IGNORE INTO credit_ledger (user_id, delta, kind, ref, note, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(userId, Math.round(delta), kind, ref, note, now()).run();
  return !!r.meta.changes;
}

/** Credits for a call's token use, at the configured prices; cache writes cost 1.25 times input and cache reads 0.1 times. */
export function creditsFor(env: Env, u: { input_tokens?: number; output_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number }): number {
  const pin = num(env.PRICE_IN_PER_MTOK, NaN), pout = num(env.PRICE_OUT_PER_MTOK, NaN), unit = num(env.CREDIT_USD, NaN);
  if (!(pin > 0 && pout > 0 && unit > 0)) throw new HttpError(503, 'Claude answers are not priced on this desk yet (PRICE_IN_PER_MTOK, PRICE_OUT_PER_MTOK and CREDIT_USD).');
  const usd = ((u.input_tokens ?? 0) * pin + (u.cache_creation_input_tokens ?? 0) * pin * 1.25 + (u.cache_read_input_tokens ?? 0) * pin * 0.1 + (u.output_tokens ?? 0) * pout) / 1e6;
  return Math.max(1, Math.ceil(usd / unit));
}

/** Simple per-minute limit kept in D1: returns false when the bucket is full. */
export async function limit(env: Env, what: string, max: number): Promise<boolean> {
  const minute = Math.floor(Date.now() / 60000);
  const key = `${what}:${minute}`;
  const r = await env.DB.prepare('INSERT INTO rate (bucket, minute, count) VALUES (?, ?, 1) ON CONFLICT(bucket) DO UPDATE SET count = count + 1 RETURNING count').bind(key, minute).first<{ count: number }>();
  return (r?.count ?? 0) <= max;
}

/** Old rate buckets and expired sessions are cleared by the scheduled handler. */
export async function sweep(env: Env) {
  const minute = Math.floor(Date.now() / 60000);
  await env.DB.prepare('DELETE FROM rate WHERE minute < ?').bind(minute - 2).run();
  await env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now()).run();
}
