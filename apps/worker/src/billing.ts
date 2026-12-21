/**
 * Paid plans through Stripe Checkout and the Stripe customer portal. Prices live in Stripe; this desk only names
 * them (PLANS in wrangler.toml). Paid credits arrive on each paid invoice, once per invoice.
 */
import Stripe from 'stripe';
import type { Env } from './env.ts';
import { paymentsOn, planById, plans } from './env.ts';
import type { User } from './auth.ts';
import { add } from './credits.ts';
import { body, HttpError, json } from './util.ts';

function stripe(env: Env) {
  if (!env.STRIPE_SECRET_KEY) throw new HttpError(503, 'Payments are not set up on this desk yet.');
  return new Stripe(env.STRIPE_SECRET_KEY, { httpClient: Stripe.createFetchHttpClient() });
}

/** Plans that can be bought now: none while payments are off, otherwise those with a Stripe price. */
export function publicPlans(env: Env) {
  if (!paymentsOn(env)) return [];
  return plans(env).filter(p => p.stripePrice).map(({ id, name, credits, price, features }) => ({ id, name, credits, price, features }));
}

export async function checkout(req: Request, env: Env, user: User): Promise<Response> {
  const { plan } = await body<{ plan: string }>(req, 2000);
  const p = planById(env, String(plan));
  if (!p?.stripePrice) throw new HttpError(400, 'Unknown plan.');
  const s = stripe(env);
  const session = await s.checkout.sessions.create({
    mode: 'subscription',
    line_items: [{ price: p.stripePrice, quantity: 1 }],
    ...(user.stripe_customer ? { customer: user.stripe_customer } : user.email ? { customer_email: user.email } : {}),
    client_reference_id: user.id,
    metadata: { user_id: user.id, plan: p.id },
    subscription_data: { metadata: { user_id: user.id, plan: p.id } },
    allow_promotion_codes: true,
    success_url: `${env.SITE_URL}/#account`,
    cancel_url: `${env.SITE_URL}/#account`
  });
  return json({ url: session.url });
}

export async function portal(req: Request, env: Env, user: User): Promise<Response> {
  if (!user.stripe_customer) throw new HttpError(400, 'No billing account yet.');
  const session = await stripe(env).billingPortal.sessions.create({ customer: user.stripe_customer, return_url: `${env.SITE_URL}/#account` });
  return json({ url: session.url });
}

export async function webhook(req: Request, env: Env): Promise<Response> {
  if (!env.STRIPE_WEBHOOK_SECRET) throw new HttpError(503, 'Webhook secret not set.');
  const sig = req.headers.get('stripe-signature');
  if (!sig) throw new HttpError(400, 'Missing signature.');
  const raw = await req.text();
  let event: Stripe.Event;
  try {
    event = await Stripe.webhooks.constructEventAsync(raw, sig, env.STRIPE_WEBHOOK_SECRET, undefined, Stripe.createSubtleCryptoProvider());
  } catch {
    throw new HttpError(400, 'Signature check failed.');
  }
  const db = env.DB;
  switch (event.type) {
    case 'checkout.session.completed': {
      const s = event.data.object as Stripe.Checkout.Session;
      const uid = s.metadata?.user_id ?? s.client_reference_id;
      const plan = s.metadata?.plan;
      if (uid && plan && planById(env, plan)) {
        await db.prepare('UPDATE users SET plan = ?, stripe_customer = COALESCE(?, stripe_customer), stripe_subscription = COALESCE(?, stripe_subscription) WHERE id = ?')
          .bind(plan, typeof s.customer === 'string' ? s.customer : s.customer?.id ?? null, typeof s.subscription === 'string' ? s.subscription : s.subscription?.id ?? null, uid).run();
      }
      break;
    }
    case 'invoice.paid': {
      const inv = event.data.object as any;
      const details = inv.parent?.subscription_details ?? null;
      const meta = details?.metadata ?? inv.subscription_details?.metadata ?? {};
      const customer = typeof inv.customer === 'string' ? inv.customer : inv.customer?.id;
      let uid: string | null = meta.user_id ?? null;
      if (!uid && customer) uid = (await db.prepare('SELECT id FROM users WHERE stripe_customer = ?').bind(customer).first<{ id: string }>())?.id ?? null;
      const p = meta.plan ? planById(env, meta.plan) : null;
      if (uid && p) {
        const periodEnd = inv.lines?.data?.[0]?.period?.end;
        await db.prepare('UPDATE users SET plan = ?, stripe_customer = COALESCE(?, stripe_customer), plan_renews = ? WHERE id = ?').bind(p.id, customer ?? null, periodEnd ? periodEnd * 1000 : null, uid).run();
        await add(env, uid, p.credits, 'plan', `invoice:${inv.id}`, `${p.name} credits`);
      }
      break;
    }
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted': {
      const sub = event.data.object as Stripe.Subscription;
      const uid = sub.metadata?.user_id;
      const active = event.type === 'customer.subscription.updated' && ['active', 'trialing', 'past_due'].includes(sub.status);
      const plan = active && sub.metadata?.plan && planById(env, sub.metadata.plan) ? sub.metadata.plan : 'free';
      if (uid) await db.prepare('UPDATE users SET plan = ?, stripe_subscription = ? WHERE id = ?').bind(plan, active ? sub.id : null, uid).run();
      break;
    }
    default:
      break;
  }
  return json({ received: true });
}
