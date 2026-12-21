/**
 * One Claude turn, metered in credits. The page keeps the conversation and runs the desk's tools itself; the server
 * fixes the model, the system prompt and the tool list, so the endpoint cannot be used as a general-purpose proxy
 * with other instructions or tools.
 *
 * Version 0.2.0: answers are off unless FEATURE_ANSWERS is "admin", and then only administrators may ask, on the
 * desk's own key. Because the page posts the tool results itself, a person could post made-up results; that is
 * acceptable only for the desk's own administrators. Before answers open to anyone else, the seven tools must run
 * on the server (docs/RELEASE.md).
 */
import { apiTools, ASK_SYSTEM } from '@void-atlas/core';
import type { Env } from './env.ts';
import { answersMode, isLocal, MODEL_PATTERN, num } from './env.ts';
import type { User } from './auth.ts';
import { isAdmin } from './auth.ts';
import { add, balance, creditsFor, hold, limit, monthlyTopUp } from './credits.ts';
import { body, HttpError, json, now, randomToken } from './util.ts';

const MAX_TOKENS = 1600;
const TOOL_NAMES = new Set(apiTools().map(t => t.name));

type Block = { type: 'text'; text: string } | { type: 'tool_use'; id: string; name: string; input: unknown } | { type: 'tool_result'; tool_use_id: string; content: string };
interface Msg { role: 'user' | 'assistant'; content: string | Block[]; }

function validate(messages: unknown): Msg[] {
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > 40) throw new HttpError(400, 'Between 1 and 40 messages, please.');
  const out: Msg[] = [];
  for (const m of messages as any[]) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant')) throw new HttpError(400, 'Each message needs the role user or assistant.');
    if (typeof m.content === 'string') {
      if (!m.content.trim() || m.content.length > 40000) throw new HttpError(400, 'A message is empty or too long.');
      out.push({ role: m.role, content: m.content });
      continue;
    }
    if (!Array.isArray(m.content) || !m.content.length || m.content.length > 20) throw new HttpError(400, 'Bad message content.');
    const blocks: Block[] = [];
    for (const b of m.content) {
      if (b?.type === 'text' && typeof b.text === 'string' && b.text.length <= 40000) blocks.push({ type: 'text', text: b.text });
      else if (m.role === 'assistant' && b?.type === 'tool_use' && typeof b.id === 'string' && TOOL_NAMES.has(b.name)) blocks.push({ type: 'tool_use', id: b.id.slice(0, 100), name: b.name, input: b.input ?? {} });
      else if (m.role === 'user' && b?.type === 'tool_result' && typeof b.tool_use_id === 'string' && typeof b.content === 'string' && b.content.length <= 32000) blocks.push({ type: 'tool_result', tool_use_id: b.tool_use_id.slice(0, 100), content: b.content });
      else throw new HttpError(400, 'Unsupported content in a message.');
    }
    out.push({ role: m.role, content: blocks });
  }
  if (out[0].role !== 'user' || out[out.length - 1].role !== 'user') throw new HttpError(400, 'The conversation must start and end with the person.');
  return out;
}

/** Rough token estimate (about 3.5 characters a token) to reserve credits before the call. */
function estimate(env: Env, messages: Msg[]): number {
  const chars = JSON.stringify(messages).length + ASK_SYSTEM.length + JSON.stringify(apiTools()).length;
  return creditsFor(env, { input_tokens: Math.ceil(chars / 3.5), output_tokens: MAX_TOKENS });
}

export async function handleAsk(req: Request, env: Env, user: User): Promise<Response> {
  if (answersMode(env) === 'off') throw new HttpError(503, 'Claude answers are turned off on this desk. The quick answers in the page still work.');
  if (!isAdmin(env, user)) throw new HttpError(403, 'Claude answers are open to the desk\'s administrators only.');
  const local = isLocal(req) && env.MOCK_CLAUDE === 'true';
  if (!local && !env.ANTHROPIC_API_KEY) throw new HttpError(503, 'Claude answers are not set up on this desk yet.');
  if (!local && !MODEL_PATTERN.test(env.CLAUDE_MODEL || '')) throw new HttpError(503, 'CLAUDE_MODEL is not a model name the desk recognises; check it against Anthropic\'s model list.');
  if (!(await limit(env, `ask:${user.id}`, Math.max(1, Math.floor(num(env.ASK_PER_MINUTE, 12)))))) throw new HttpError(429, 'Too many questions in a minute. Please wait a moment.');
  const b = await body<{ messages: unknown; final?: boolean }>(req, 400000);
  const messages = validate(b.messages);
  await monthlyTopUp(env, user.id);
  const reserve = estimate(env, messages);
  const ref = randomToken(10);
  // one statement holds the credits only if the balance covers them (review item C2)
  if (!(await hold(env, user.id, reserve, ref, 'Held for a Claude answer'))) {
    return json({ error: 'Not enough credits for this question.', needed: reserve, balance: await balance(env, user.id) }, 402);
  }

  let result: any;
  try {
    if (local) result = mockAnswer(messages);
    else {
      const r = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'x-api-key': env.ANTHROPIC_API_KEY!, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({
          model: env.CLAUDE_MODEL,
          max_tokens: MAX_TOKENS,
          system: [{ type: 'text', text: ASK_SYSTEM, cache_control: { type: 'ephemeral' } }],
          tools: apiTools().map((t, i, a) => (i === a.length - 1 ? { ...t, cache_control: { type: 'ephemeral' } } : t)),
          tool_choice: b.final ? { type: 'none' } : { type: 'auto' },
          messages
        })
      });
      if (!r.ok) {
        const detail = (await r.text()).slice(0, 300);
        throw new HttpError(r.status === 429 || r.status === 529 ? 503 : 502, `Claude could not answer right now (${r.status}). ${r.status >= 500 ? '' : detail}`.trim());
      }
      result = await r.json();
    }
  } catch (e) {
    await add(env, user.id, reserve, 'refund', ref, 'Claude did not answer');
    await env.DB.prepare('INSERT INTO ask_log (user_id, created_at, model, ok) VALUES (?, ?, ?, 0)').bind(user.id, now(), env.CLAUDE_MODEL || null).run();
    throw e;
  }
  const usage = result.usage ?? {};
  const cost = creditsFor(env, usage);
  await add(env, user.id, reserve - cost, 'settle', ref, 'Claude answer');
  await env.DB.prepare('INSERT INTO ask_log (user_id, created_at, model, input_tokens, output_tokens, cache_write_tokens, cache_read_tokens, credits, ok) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)')
    .bind(user.id, now(), result.model ?? env.CLAUDE_MODEL ?? null, usage.input_tokens ?? 0, usage.output_tokens ?? 0, usage.cache_creation_input_tokens ?? 0, usage.cache_read_input_tokens ?? 0, cost).run();
  const content = (result.content ?? []).filter((c: any) => c.type === 'text' || c.type === 'tool_use').map((c: any) => (c.type === 'text' ? { type: 'text', text: c.text } : { type: 'tool_use', id: c.id, name: c.name, input: c.input }));
  return json({ content, stop_reason: result.stop_reason, credits: cost, balance: await balance(env, user.id) });
}

/** Local tests only: a first turn that asks for a tool, then an answer that uses its result. */
function mockAnswer(messages: Msg[]) {
  const last = messages[messages.length - 1];
  const hasResult = Array.isArray(last.content) && last.content.some(c => c.type === 'tool_result');
  const usage = { input_tokens: 1200, output_tokens: 150 };
  if (!hasResult) return { model: 'mock', stop_reason: 'tool_use', usage, content: [{ type: 'text', text: 'Looking it up.' }, { type: 'tool_use', id: 'toolu_mock1', name: 'lookup_material', input: { formula: 'ErF3' } }] };
  const result = (last.content as Block[]).find(c => c.type === 'tool_result') as { content: string };
  return { model: 'mock', stop_reason: 'end_turn', usage, content: [{ type: 'text', text: `Mock answer. The tool returned ${result.content.length} characters.` }] };
}
