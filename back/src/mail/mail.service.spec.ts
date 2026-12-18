import { randomBytes } from 'node:crypto';
import { createTransport } from 'nodemailer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RuntimeConfig } from '../config/runtime.module.js';
import { contactReplyHtml } from '../community/contact.js';
import { MailService } from './mail.service.js';

vi.mock('nodemailer', () => ({ createTransport: vi.fn() }));

// Relais réel factice : mot de passe généré à chaque exécution, aucun identifiant figé dans le dépôt.
const realRelay = `smtps://compte:${randomBytes(18).toString('base64url')}@smtp.gmail.com:465`;
const config = (smtp: string) =>
  ({ smtpUrl: new URL(smtp), mailFrom: 'projetassos@example.test', frontOrigin: 'https://capsc.example' }) as RuntimeConfig;

describe('Garde-fous d’envoi SMTP', () => {
  const vitest = process.env.VITEST;
  afterEach(() => {
    process.env.VITEST = vitest;
  });

  it('refuse tout relais réel pendant les tests automatisés, accepte un relais local', () => {
    vi.mocked(createTransport).mockReturnValue({ sendMail: vi.fn() } as unknown as ReturnType<typeof createTransport>);
    expect(() => new MailService(config(realRelay))).toThrow('Relais SMTP réel interdit');
    expect(() => new MailService(config('smtp://mailpit:1025'))).not.toThrow();
  });

  it('ne confie jamais une adresse de domaine réservé à un relais réel', async () => {
    const sendMail = vi.fn().mockResolvedValue({ accepted: ['x'], rejected: [] });
    vi.mocked(createTransport).mockReturnValue({ sendMail } as unknown as ReturnType<typeof createTransport>);
    // Simule l'application hors tests (le garde-fou Vitest est levé le temps de construire le service).
    delete process.env.VITEST;
    const real = new MailService(config(realRelay));
    process.env.VITEST = vitest;
    for (const email of ['x@example.test', 'a@example.com', 'b@capsc.invalid', 'c@foo.localhost'])
      await expect(real.sendText(email, 's', 't')).rejects.toMatchObject({ status: 503 });
    expect(await real.sendContactReply('x@example.test', 's', 't', '<id@capsc.example>')).toBe('FAILED');
    expect(sendMail).not.toHaveBeenCalled();
    await real.sendText('membre@gmail.com', 's', 't');
    expect(sendMail).toHaveBeenCalledOnce();

    // Relais local (Mailpit) : les adresses fictives des recettes restent utilisables.
    await new MailService(config('smtp://mailpit:1025')).sendText('x@example.test', 's', 't');
    expect(sendMail).toHaveBeenCalledTimes(2);
  });
});

describe('Réponse de contact en HTML', () => {
  it('échappe le texte, garde paragraphes et retours à la ligne, sans désabonnement', () => {
    const html = contactReplyHtml('Bonjour <b>Lou</b>,\nmerci.\n\nÀ bientôt & {{{RESEND_UNSUBSCRIBE_URL}}}', 'https://capsc.example/email/capsc-logo.png');
    expect(html).toContain('<p style="margin:0 0 14px">Bonjour &lt;b&gt;Lou&lt;/b&gt;,<br>merci.</p>');
    expect(html).toContain('À bientôt &amp;');
    expect(html).toContain('src="https://capsc.example/email/capsc-logo.png"');
    expect(html).not.toContain('Se désabonner');
  });
});
