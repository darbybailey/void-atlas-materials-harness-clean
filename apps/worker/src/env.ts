/** Bindings and configuration. Secrets are set with `wrangler secret put NAME`; nothing secret lives in the code. */
export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  // configuration (wrangler.toml [vars])
  SITE_URL: string;               // https://desk.example.org, no trailing slash
  INVITE_ONLY: string;            // "true" or "false"
  ADMIN_EMAILS: string;           // comma-separated, verified emails of administrators
  FREE_CREDITS_MONTHLY: string;   // e.g. "200"
  CREDIT_USD: string;             // value of one credit in US dollars, e.g. "0.01"
  CLAUDE_MODEL: string;           // e.g. "claude-sonnet-5-5"
  PRICE_IN_PER_MTOK: string;      // US dollars per million input tokens for CLAUDE_MODEL (check Anthropic's price list)
  PRICE_OUT_PER_MTOK: string;     // US dollars per million output tokens
  PLANS: string;                  // JSON list of plans, see docs/CREDITS_AND_PLANS.md
  ORCID_BASE?: string;            // https://orcid.org (or https://sandbox.orcid.org for testing)
  DEV_LOGIN?: string;             // "true" only in .dev.vars for local tests; ignored unless the request is to localhost
  MOCK_CLAUDE?: string;           // "true" only in .dev.vars for local tests; ignored unless the request is to localhost
  // switches (version 0.1.0): everything that can cost money or expose data is off unless turned on here
  GATE_SITE?: string;             // "true" (default): the page, scripts and data files refuse anyone not signed in
  FEATURE_ANSWERS?: string;       // "off" (default), or "admin": Claude answers for administrators only, on the desk's own key
  FEATURE_PAYMENTS?: string;      // "off" (default) or "on": Stripe checkout, portal and webhook
  FEATURE_DATA_API?: string;      // "off" (default) or "on": /api/v1 with API keys
  ACCESS_TEAM_DOMAIN?: string;    // https://<team>.cloudflareaccess.com when the desk sits behind Cloudflare Access
  ACCESS_AUD?: string;            // the Access application's audience (AUD) tag
  ACCESS_CERTS_URL?: string;      // optional; defaults to <ACCESS_TEAM_DOMAIN>/cdn-cgi/access/certs
  ASK_PER_MINUTE?: string;        // questions a person may ask in a minute (default 12)
  // secrets
  ANTHROPIC_API_KEY?: string;
  GITHUB_CLIENT_ID?: string; GITHUB_CLIENT_SECRET?: string;
  GOOGLE_CLIENT_ID?: string; GOOGLE_CLIENT_SECRET?: string;
  ORCID_CLIENT_ID?: string; ORCID_CLIENT_SECRET?: string;
  STRIPE_SECRET_KEY?: string; STRIPE_WEBHOOK_SECRET?: string;
}

export interface Plan {
  id: string; name: string; credits: number; price: string; stripePrice?: string;
  features: string[]; api?: boolean; teams?: boolean;
}

export function plans(env: Env): Plan[] {
  try {
    const v = JSON.parse(env.PLANS || '[]');
    return Array.isArray(v) ? v.filter(p => p && typeof p.id === 'string') : [];
  } catch { return []; }
}

export const planById = (env: Env, id: string) => plans(env).find(p => p.id === id);

export function isLocal(req: Request): boolean {
  const h = new URL(req.url).hostname;
  return h === 'localhost' || h === '127.0.0.1' || h === '[::1]';
}

export const num = (s: string | undefined, d: number) => { const n = Number(s); return Number.isFinite(n) ? n : d; };

export const gateOn = (env: Env) => env.GATE_SITE !== 'false';
export const answersMode = (env: Env): 'off' | 'admin' => (env.FEATURE_ANSWERS === 'admin' ? 'admin' : 'off');
export const paymentsOn = (env: Env) => env.FEATURE_PAYMENTS === 'on';
export const dataApiOn = (env: Env) => env.FEATURE_DATA_API === 'on';

/** Cloudflare Access settings, when both the team domain and the audience tag are set. */
export function accessConfig(env: Env): { teamDomain: string; aud: string; certsUrl?: string } | null {
  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) return null;
  return { teamDomain: env.ACCESS_TEAM_DOMAIN, aud: env.ACCESS_AUD, certsUrl: env.ACCESS_CERTS_URL || undefined };
}

/** Model names the desk accepts for CLAUDE_MODEL; check the id against Anthropic's model list before turning answers on. */
export const MODEL_PATTERN = /^claude-(opus|sonnet|haiku|fable)-\d+(-\d+)*(-\d{8})?$/;
