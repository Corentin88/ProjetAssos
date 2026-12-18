import { createHmac, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { RuntimeConfig } from '../config/runtime.module.js';
import { announcementMail, confirmationMail } from './newsletter-mail.js';
import { NewsletterConfig } from './newsletter.config.js';
import { NewsletterProviderError, ResendNewsletterProvider } from './newsletter-provider.js';
import { verifySvixSignature } from './svix.js';

// Clé et secret simulés, générés à chaque exécution : aucune valeur ressemblant à un secret dans le dépôt.
const apiKey = `re_${randomBytes(24).toString('base64url')}`;
const webhookSecret = `whsec_${randomBytes(24).toString('base64')}`;
const runtime = { frontOrigin: 'https://capsc.example', production: false } as RuntimeConfig;
const newsletterEnv = ['NEWSLETTER_ENABLED', 'NEWSLETTER_SIMULATION', 'RESEND_API_KEY', 'RESEND_SEGMENT_ID', 'RESEND_TOPIC_ID', 'RESEND_DEDICATED_ACCOUNT',
  'NEWSLETTER_FROM_EMAIL', 'NEWSLETTER_FROM_NAME', 'RESEND_WEBHOOK_SECRET', 'RESEND_API_URL', 'NEWSLETTER_CAMPAIGN_MAX_AGE_HOURS'];

function configure(values: Record<string, string>) {
  for (const name of newsletterEnv) delete process.env[name];
  Object.assign(process.env, values);
  return new NewsletterConfig(runtime);
}

afterEach(() => {
  for (const name of newsletterEnv) delete process.env[name];
});

describe('Signature des webhooks (Svix)', () => {
  const key = randomBytes(24);
  const secret = `whsec_${key.toString('base64')}`;
  const body = Buffer.from('{"type":"contact.updated"}');
  const now = 1_800_000_000_000;
  const sign = (id: string, timestamp: string, payload = body, signingKey = key) =>
    `v1,${createHmac('sha256', signingKey).update(`${id}.${timestamp}.`).update(payload).digest('base64')}`;
  const timestamp = String(now / 1000);

  it('accepte une signature valide, y compris parmi plusieurs signatures', () => {
    expect(verifySvixSignature(secret, { id: 'msg_1', timestamp, signature: sign('msg_1', timestamp) }, body, now)).toBe(true);
    const several = `v1,${Buffer.alloc(32).toString('base64')} ${sign('msg_1', timestamp)}`;
    expect(verifySvixSignature(secret, { id: 'msg_1', timestamp, signature: several }, body, now)).toBe(true);
  });

  it('refuse un corps modifié, une autre clé, un autre identifiant ou un horodatage hors tolérance', () => {
    const signature = sign('msg_1', timestamp);
    expect(verifySvixSignature(secret, { id: 'msg_1', timestamp, signature }, Buffer.from('{}'), now)).toBe(false);
    expect(verifySvixSignature(secret, { id: 'msg_2', timestamp, signature }, body, now)).toBe(false);
    expect(verifySvixSignature(secret, { id: 'msg_1', timestamp, signature: sign('msg_1', timestamp, body, randomBytes(24)) }, body, now)).toBe(false);
    const old = String(now / 1000 - 301);
    expect(verifySvixSignature(secret, { id: 'msg_1', timestamp: old, signature: sign('msg_1', old) }, body, now)).toBe(false);
    expect(verifySvixSignature(secret, { id: 'msg_1', timestamp, signature: signature.replace('v1,', 'v2,') }, body, now)).toBe(false);
    expect(verifySvixSignature(secret, { id: 'msg_1', timestamp: 'abc', signature }, body, now)).toBe(false);
    expect(verifySvixSignature('secret', { id: 'msg_1', timestamp, signature }, body, now)).toBe(false);
    expect(verifySvixSignature(secret, {}, body, now)).toBe(false);
  });
});

describe('Courriels de la newsletter', () => {
  const logoUrl = 'https://capsc.example/email/capsc-logo.png';
  const base = {
    articleId: '11111111-2222-4333-8444-555555555555',
    title: 'Fête <script>alert(1)</script> {{{RESEND_UNSUBSCRIBE_URL}}}',
    summary: 'Rendez-vous "place" & salle',
    url: 'https://capsc.example/#/actualites/fete?x=1&y=2',
    date: new Date('2026-12-18T23:30:00Z'),
    logoUrl,
  };

  it('échappe les valeurs, retire les accolades et garde un seul lien de désabonnement Resend', () => {
    const mail = announcementMail(base);
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain('&lt;script&gt;');
    expect(mail.html).toContain('&quot;place&quot; &amp; salle');
    expect(mail.html).toContain('href="https://capsc.example/#/actualites/fete?x=1&amp;y=2"');
    expect(mail.html.match(/\{\{\{RESEND_UNSUBSCRIBE_URL\}\}\}/g)).toHaveLength(1);
    expect(mail.text.match(/\{\{\{RESEND_UNSUBSCRIBE_URL\}\}\}/g)).toHaveLength(1);
    expect(mail.subject.startsWith('Nouvel article : Fête')).toBe(true);
    expect(mail.text).toContain('Lire l’article : https://capsc.example/#/actualites/fete?x=1&y=2');
    // Seules ressources distantes : le site lui-même. Aucun pixel de suivi, script ni pièce jointe.
    expect(mail.html).not.toMatch(/<script|https?:\/\/(?!capsc\.example)/);
    expect(mail.html.match(/<img/g)).toHaveLength(1);
    expect(mail.name.startsWith(`${base.articleId} · Fête`)).toBe(true);
  });

  it('annonce : structure, date éditoriale à l’heure de Paris, formule de fin et désabonnement', () => {
    const mail = announcementMail(base);
    // 23 h 30 UTC le 18 = 19 décembre à Paris.
    for (const part of ['Nouvel article', '19 décembre 2026', 'Bonjour,', 'Un nouvel article vient d’être publié sur le site du CAPSC d&#39;Arches.',
      'Lire l’article', 'À très bientôt !', 'Vous recevez cet e-mail car vous êtes abonné à la newsletter de l’association.',
      'Se désabonner de la newsletter', 'Les actualités de votre association'])
      expect(mail.html).toContain(part);
    expect(mail.text).toContain('19 décembre 2026');
    expect(mail.text).toContain('Se désabonner de la newsletter : {{{RESEND_UNSUBSCRIBE_URL}}}');
    expect(mail.html).toContain(`<img src="${logoUrl}" width="64" height="64" alt=""`);
  });

  it('annonce avec image : dimensions proportionnelles, texte alternatif échappé, lien vers l’article', () => {
    const mail = announcementMail({
      ...base,
      image: { url: 'https://capsc.example/api/v1/media/abc?v=1', alt: 'Le "char" {fleuri}', width: 1600, height: 900 },
    });
    expect(mail.html).toContain('<a href="https://capsc.example/#/actualites/fete?x=1&amp;y=2"><img src="https://capsc.example/api/v1/media/abc?v=1" width="552" height="311" alt="Le &quot;char&quot; fleuri"');
    expect(mail.html.match(/<img/g)).toHaveLength(2);
    // La version texte ne dépend jamais de l'image.
    expect(mail.text).toBe(announcementMail(base).text);
  });

  it('confirmation : logo, bouton, durée de validité, mention d’ignorer et version texte équivalente', () => {
    const link = 'https://capsc.example/#/newsletter/confirmer?token=abc';
    const mail = confirmationMail(link, logoUrl);
    expect(mail.text).toContain(link);
    expect(mail.text).toContain('48 heures');
    expect(mail.text).toContain('ignorez simplement cet e-mail');
    expect(mail.html).toContain(`href="${link}"`);
    expect(mail.html).toContain('Confirmer mon abonnement');
    expect(mail.html).toContain(`src="${logoUrl}"`);
    expect(mail.html).not.toContain('RESEND_UNSUBSCRIBE_URL');
  });
});

describe('Configuration de la newsletter', () => {
  it('désactivée par défaut, sans bloquer le démarrage', () => {
    expect(configure({}).state).toBe('DISABLED');
    expect(configure({}).active).toBe(false);
  });

  it('simulation hors envoi réel ; l’envoi réel volontairement activé prévaut', () => {
    const simulated = configure({ NEWSLETTER_SIMULATION: 'true' });
    expect(simulated.state).toBe('SIMULATED');
    expect(simulated.active).toBe(true);
    expect(configure({ NEWSLETTER_SIMULATION: 'true', NEWSLETTER_ENABLED: 'true' }).state).toBe('INCOMPLETE');
  });

  it('signale chaque valeur manquante sans jamais exposer de secret', () => {
    const config = configure({ NEWSLETTER_ENABLED: 'true', RESEND_API_KEY: 'cle-invalide' });
    expect(config.state).toBe('INCOMPLETE');
    expect(config.issues).toHaveLength(4);
    expect(JSON.stringify(config.summary())).not.toContain('cle-invalide');
  });

  it('prête avec une configuration complète', () => {
    const config = configure({
      NEWSLETTER_ENABLED: 'true', RESEND_API_KEY: apiKey, RESEND_SEGMENT_ID: 'seg-1',
      NEWSLETTER_FROM_EMAIL: 'newsletter@capsc.example', RESEND_WEBHOOK_SECRET: webhookSecret,
    });
    expect(config.state).toBe('READY');
    expect(config.summary()).toMatchObject({ sender: 'CAPSC d’Arches <newsletter@capsc.example>', campaignMaxAgeHours: 24 });
  });
});

/** API Resend simulée sur la boucle locale : réponses déterministes, journal des requêtes reçues. */
describe('Adaptateur Resend (API simulée)', () => {
  let server: Server;
  const received: { method: string; url: string; body: unknown; authorization?: string }[] = [];
  const routes = new Map<string, { status: number; body?: unknown; headers?: Record<string, string> }>();
  let provider: ResendNewsletterProvider;

  const readBody = (request: IncomingMessage) => new Promise<unknown>(resolve => {
    let data = '';
    request.on('data', chunk => { data += chunk; });
    request.on('end', () => resolve(data ? JSON.parse(data) : undefined));
  });

  beforeAll(async () => {
    server = createServer(async (request, response) => {
      const body = await readBody(request);
      received.push({ method: request.method!, url: request.url!, body, authorization: request.headers.authorization });
      const route = routes.get(`${request.method} ${request.url}`) ?? { status: 404, body: { name: 'not_found' } };
      response.writeHead(route.status, { 'Content-Type': 'application/json', ...route.headers });
      response.end(route.body === undefined ? '' : JSON.stringify(route.body));
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  });

  afterAll(async () => {
    await new Promise(resolve => server.close(resolve));
  });

  function setup(extra: Record<string, string> = {}) {
    received.length = 0;
    routes.clear();
    const config = configure({
      NEWSLETTER_ENABLED: 'true', RESEND_API_KEY: apiKey, RESEND_SEGMENT_ID: 'seg-1',
      NEWSLETTER_FROM_EMAIL: 'newsletter@capsc.example', RESEND_WEBHOOK_SECRET: webhookSecret,
      RESEND_API_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, ...extra,
    });
    provider = new ResendNewsletterProvider(config);
  }

  it('crée un contact absent directement dans le segment réservé', async () => {
    setup({ RESEND_TOPIC_ID: 'topic-1' });
    routes.set('POST /contacts', { status: 201, body: { id: 'c1' } });
    await provider.subscribe('lou@example.fr');
    expect(received.map(call => `${call.method} ${call.url}`)).toEqual(['GET /contacts/lou%40example.fr', 'POST /contacts']);
    expect(received[1].body).toEqual({
      email: 'lou@example.fr', unsubscribed: false, segments: [{ id: 'seg-1' }], topics: [{ id: 'topic-1', subscription: 'opt_in' }],
    });
    expect(received[1].authorization).toBe(`Bearer ${apiKey}`);
  });

  it('préférences du Topic : corps en tableau JSON, conforme à l’API Resend', async () => {
    setup({ RESEND_TOPIC_ID: 'topic-1' });
    routes.set('GET /contacts/lou%40example.fr', { status: 200, body: { id: 'c1', unsubscribed: false } });
    routes.set('POST /contacts/lou%40example.fr/segments/seg-1', { status: 200, body: {} });
    routes.set('PATCH /contacts/lou%40example.fr/topics', { status: 200, body: {} });
    await provider.subscribe('lou@example.fr');
    expect(received.at(-1)!.body).toEqual([{ id: 'topic-1', subscription: 'opt_in' }]);
    await provider.unsubscribe('lou@example.fr');
    expect(received.at(-1)!.body).toEqual([{ id: 'topic-1', subscription: 'opt_out' }]);
  });

  it('ajoute un contact existant au segment sans toucher au désabonnement global', async () => {
    setup();
    routes.set('GET /contacts/lou%40example.fr', { status: 200, body: { id: 'c1', unsubscribed: false } });
    routes.set('POST /contacts/lou%40example.fr/segments/seg-1', { status: 200, body: {} });
    await provider.subscribe('lou@example.fr');
    expect(received.map(call => `${call.method} ${call.url}`)).toEqual(['GET /contacts/lou%40example.fr', 'POST /contacts/lou%40example.fr/segments/seg-1']);
  });

  it('sur un compte partagé, ne lève jamais le désabonnement global d’un contact', async () => {
    setup();
    routes.set('GET /contacts/lou%40example.fr', { status: 200, body: { id: 'c1', unsubscribed: true } });
    await expect(provider.subscribe('lou@example.fr')).rejects.toMatchObject({ failure: 'REJECTED' });
    expect(received.some(call => call.method === 'PATCH')).toBe(false);
  });

  it('désabonnement : retrait du segment seulement, contact absent toléré', async () => {
    setup();
    await provider.unsubscribe('lou@example.fr');
    expect(received.map(call => `${call.method} ${call.url}`)).toEqual(['DELETE /contacts/lou%40example.fr/segments/seg-1']);
  });

  it('crée le Broadcast en brouillon puis l’envoie, et lit son état', async () => {
    setup();
    routes.set('POST /broadcasts', { status: 201, body: { id: 'b1' } });
    routes.set('POST /broadcasts/b1/send', { status: 200, body: { id: 'b1' } });
    routes.set('GET /broadcasts/b1', { status: 200, body: { id: 'b1', status: 'queued' } });
    const id = await provider.createBroadcast({ name: 'n', subject: 's', html: '<p>h</p>', text: 't' });
    expect(received[0].body).toMatchObject({ segment_id: 'seg-1', send: false, from: 'CAPSC d’Arches <newsletter@capsc.example>' });
    await provider.sendBroadcast(id);
    expect(await provider.broadcastStatus(id)).toBe('queued');
  });

  it('classe les erreurs : refus, quota dépassé (429) et résultat inconnu (5xx)', async () => {
    setup();
    routes.set('POST /broadcasts/b1/send', { status: 422, body: { name: 'validation_error', message: 'adresse lou@example.fr' } });
    const rejected = (await provider.sendBroadcast('b1').catch((error: unknown) => error)) as NewsletterProviderError;
    expect(rejected).toMatchObject({ failure: 'REJECTED', summary: 'Resend : HTTP 422, validation_error.' });
    // Le message d'erreur Resend (qui peut contenir une adresse) n'est jamais conservé.
    expect(rejected.summary).not.toContain('lou@');
    routes.set('POST /broadcasts/b1/send', { status: 429, body: { name: 'rate_limit_exceeded' }, headers: { 'retry-after': '2' } });
    await expect(provider.sendBroadcast('b1')).rejects.toMatchObject({ failure: 'RETRY', retryAfterSeconds: 2 });
    routes.set('POST /broadcasts/b1/send', { status: 500, body: { name: 'internal_server_error' } });
    await expect(provider.sendBroadcast('b1')).rejects.toMatchObject({ failure: 'UNKNOWN' });
  });

  it('réconciliation : retrouve un Broadcast par préfixe et segment, page après page', async () => {
    setup();
    routes.set('GET /broadcasts?limit=100', { status: 200, body: { has_more: true, data: [
      { id: 'p1', name: 'art-1 · Portfolio', segment_id: 'seg-portfolio', status: 'sent' },
      { id: 'p2', name: 'Autre', segment_id: 'seg-1', status: 'sent' },
    ] } });
    routes.set('GET /broadcasts?limit=100&after=p2', { status: 200, body: { has_more: false, data: [
      { id: 'b9', name: 'art-1 · Fête', segment_id: 'seg-1', status: 'queued' },
    ] } });
    expect(await provider.findBroadcast('art-1 · ')).toEqual({ id: 'b9', status: 'queued' });
    expect(await provider.findBroadcast('art-2 · ')).toBeUndefined();
  });

  it('consommation : lecture défensive de GET /usage, limites nulles conservées', async () => {
    setup();
    routes.set('GET /usage', { status: 200, body: {
      object: 'usage',
      emails: { daily: { used: 10, limit: null, sent: 8, received: 2, resets_at: '2026-12-19T00:00:00.000Z' }, monthly: { used: 100, limit: 3000 } },
      contacts: { used: 12, limit: 1000 }, segments: { used: 'deux', limit: 3 }, broadcasts: { used: 2, limit: null },
    } });
    expect(await provider.usage()).toEqual({
      contacts: { used: 12, limit: 1000 },
      emailsDaily: { used: 10, limit: null, resetsAt: '2026-12-19T00:00:00.000Z' },
      emailsMonthly: { used: 100, limit: 3000 },
    });
    routes.set('GET /usage', { status: 200, body: { object: 'usage' } });
    expect(await provider.usage()).toEqual({});
    routes.set('GET /usage', { status: 401, body: { name: 'restricted_api_key' } });
    await expect(provider.usage()).rejects.toMatchObject({ failure: 'REJECTED', summary: 'Resend : HTTP 401, restricted_api_key.' });
  });

  it('refuse tout appel réel à Resend pendant les tests', async () => {
    setup({ RESEND_API_URL: 'https://api.resend.com' });
    await expect(provider.verify()).rejects.toMatchObject({ failure: 'REJECTED' });
  });
});
