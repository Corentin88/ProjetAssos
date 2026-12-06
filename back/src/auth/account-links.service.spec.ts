import { createTransport } from 'nodemailer';
import { describe, expect, it, vi } from 'vitest';
import type { RuntimeConfig } from '../config/runtime.module.js';
import {
  AccountLinksService,
  accountLinkMinutes,
  invitationMail,
} from './account-links.service.js';

vi.mock('nodemailer', () => ({ createTransport: vi.fn() }));

describe('AccountLinksService', () => {
  it('envoie les deux versions du lien de réinitialisation vers la route React', async () => {
    const sendMail = vi.fn().mockResolvedValue(undefined);
    vi.mocked(createTransport).mockReturnValue({
      sendMail,
    } as unknown as ReturnType<typeof createTransport>);
    const config = {
      smtpUrl: new URL('smtp://localhost:2525'),
      mailFrom: 'projetassos@example.test',
      frontOrigin: 'https://association.example.test',
    } as RuntimeConfig;
    const token = 'A'.repeat(43);
    const link = `${config.frontOrigin}/#/reinitialiser-mot-de-passe?token=${token}`;

    await new AccountLinksService(config).send(
      'membre@example.test',
      'PASSWORD_RESET',
      token,
    );

    expect(sendMail).toHaveBeenCalledOnce();
    const [message] = sendMail.mock.calls[0];
    expect(message.text).toContain(link);
    expect(message.text).toContain("CAPSC d'Arches");
    expect(message.html).toContain("CAPSC d'Arches");
    expect(message.html).toContain(`href="${link}"`);
    expect(message.text).toContain(
      `${accountLinkMinutes.PASSWORD_RESET} minutes`,
    );
    expect(message.html).toContain(
      `${accountLinkMinutes.PASSWORD_RESET} minutes`,
    );
    expect(message.html).toContain(
      'Si vous n’avez pas demandé cette réinitialisation',
    );
  });

  it('envoie un lien distinct pour la définition du premier mot de passe', async () => {
    const sendMail = vi.fn().mockResolvedValue(undefined);
    vi.mocked(createTransport).mockReturnValue({
      sendMail,
    } as unknown as ReturnType<typeof createTransport>);
    const config = {
      smtpUrl: new URL('smtp://localhost:2525'),
      mailFrom: 'projetassos@example.test',
      frontOrigin: 'https://association.example.test',
    } as RuntimeConfig;
    const token = 'B'.repeat(43);
    const link = `${config.frontOrigin}/#/definir-mot-de-passe?token=${token}`;

    await new AccountLinksService(config).send(
      'membre@example.test',
      'FIRST_PASSWORD',
      token,
    );

    expect(sendMail).toHaveBeenCalledOnce();
    const [message] = sendMail.mock.calls[0];
    expect(message.subject).toBe('Définir votre premier mot de passe');
    for (const body of [message.text, message.html]) {
      expect(body).toContain(link);
      expect(body).toContain('Définir mon premier mot de passe');
      expect(body).toContain('30 minutes');
      expect(body).not.toContain('réinitialisation');
    }
  });

  it.each([undefined, "Foyer Rural d'Arches", 'FOYER RURAL D’ARCHES'])(
    'affiche le CAPSC dans les nouvelles invitations pour le nom enregistré %s',
    association => {
      const mail = invitationMail('https://association.example.test/', { association });
      expect(mail.text).toContain("CAPSC d'Arches");
      expect(mail.html).toContain('CAPSC d&#39;Arches');
    },
  );

  it('envoie une invitation HTML et texte équivalentes, échappées et sans ressource distante (AN-11)', async () => {
    const sendMail = vi.fn().mockResolvedValue(undefined);
    vi.mocked(createTransport).mockReturnValue({
      sendMail,
    } as unknown as ReturnType<typeof createTransport>);
    const config = {
      smtpUrl: new URL('smtp://localhost:2525'),
      mailFrom: 'projetassos@example.test',
      frontOrigin: 'https://association.example.test',
      apiOrigin: 'https://association.example.test',
    } as RuntimeConfig;
    const token = 'C'.repeat(43);
    const link = `${config.apiOrigin}/api/v1/auth/link/invitation#token=${token}`;

    await new AccountLinksService(config).send('invite@example.test', 'INVITATION', token, {
      firstName: '<script>alert(1)</script>Zoé',
      association: 'Association & Cie',
    });

    expect(sendMail).toHaveBeenCalledOnce();
    const [message] = sendMail.mock.calls[0];
    expect(message.subject).toBe("Activer votre compte sur le site du CAPSC d'Arches");
    for (const body of [message.text, message.html]) {
      expect(body).toContain('24 heures');
      expect(body).toContain('Activer mon compte');
      expect(body).toContain('une seule fois');
      expect(body).toContain('ne vous attendiez pas à cette invitation');
    }
    expect(message.text).toContain(link);
    expect(message.text).toContain('Association & Cie');
    expect(message.html).toContain(`href="${link}"`);
    expect(message.html).toContain('Association &amp; Cie');
    expect(message.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;Zoé');
    expect(message.html).not.toMatch(/<script|<img|src=|url\(|@import/i);
    // Seul le lien d’activation figure comme URL dans la version HTML.
    expect(message.html.match(/https?:\/\/[^"\s<]+/g)?.every((url: string) => url === link)).toBe(true);
  });
});
