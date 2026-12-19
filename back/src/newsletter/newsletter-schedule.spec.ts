import { describe, expect, it } from 'vitest';
import { announcementMail, digestMail, digestMaxImages, digestSubject, sortDigestArticles, type Announcement } from './newsletter-mail.js';
import {
  formatSendTime,
  latestDigestSlot,
  nextDigestSlot,
  parisInstant,
  parseSendTime,
  upcomingDigest,
  type LockedSettings,
} from './newsletter-schedule.js';

const saturday10 = { weekday: 6, sendMinute: 600 };
const iso = (date: Date | null) => date?.toISOString();

describe('Échéances du récapitulatif (Europe/Paris)', () => {
  it('heure locale de Paris en hiver et en été', () => {
    expect(iso(parisInstant('2026-12-19', 600))).toBe('2026-12-19T09:00:00.000Z');
    expect(iso(parisInstant('2026-07-04', 600))).toBe('2026-07-04T08:00:00.000Z');
    expect(iso(parisInstant('2026-12-19', 0))).toBe('2026-12-18T23:00:00.000Z');
    expect(iso(parisInstant('2026-12-19', 1439))).toBe('2026-12-19T22:59:00.000Z');
  });

  it('passage à l’heure d’été : une heure inexistante est décalée d’une heure', () => {
    // 29 mars 2026 : 2 h 00 → 3 h 00. 2 h 30 n'existe pas : 3 h 30 (heure d'été).
    expect(iso(parisInstant('2026-03-29', 150))).toBe('2026-03-29T01:30:00.000Z');
    expect(iso(parisInstant('2026-03-29', 180))).toBe('2026-03-29T01:00:00.000Z');
  });

  it('retour à l’heure d’hiver : une heure ambiguë prend sa seconde occurrence', () => {
    // 25 octobre 2026 : 3 h 00 → 2 h 00. 2 h 30 existe deux fois : la seconde, en heure d'hiver.
    expect(iso(parisInstant('2026-10-25', 150))).toBe('2026-10-25T01:30:00.000Z');
    expect(iso(parisInstant('2026-10-25', 60))).toBe('2026-10-24T23:00:00.000Z');
  });

  it('échéance atteinte à la seconde près ; la suivante est sept jours plus tard', () => {
    const slot = new Date('2026-12-19T09:00:00Z');
    expect(iso(latestDigestSlot(slot, saturday10))).toBe(iso(slot));
    expect(iso(latestDigestSlot(new Date(slot.getTime() - 1), saturday10))).toBe('2026-12-12T09:00:00.000Z');
    expect(iso(nextDigestSlot(new Date(slot.getTime() - 1), saturday10))).toBe(iso(slot));
    expect(iso(nextDigestSlot(slot, saturday10))).toBe('2026-12-26T09:00:00.000Z');
  });

  it('semaine du changement d’heure : toujours samedi 10 h à Paris (167 ou 169 heures)', () => {
    expect(iso(nextDigestSlot(new Date('2026-10-24T08:00:00Z'), saturday10))).toBe('2026-10-31T09:00:00.000Z');
    expect(iso(nextDigestSlot(new Date('2026-03-28T09:00:00Z'), saturday10))).toBe('2026-04-04T08:00:00.000Z');
    // Dimanche 2 h 30 : le jour du passage à l'heure d'été, l'échéance devient 3 h 30.
    const sunday = { weekday: 7, sendMinute: 150 };
    expect(iso(nextDigestSlot(new Date('2026-03-27T12:00:00Z'), sunday))).toBe('2026-03-29T01:30:00.000Z');
    expect(iso(nextDigestSlot(new Date('2026-03-29T01:30:00Z'), sunday))).toBe('2026-04-05T00:30:00.000Z');
  });

  it('chaque jour de la semaine, indépendamment du fuseau du serveur', () => {
    const now = new Date('2026-12-16T12:00:00Z'); // mercredi
    const expected = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'];
    for (const [index, day] of expected.entries())
      expect(iso(latestDigestSlot(now, { weekday: index + 1, sendMinute: 600 }))).toBe(`${day}T09:00:00.000Z`);
  });

  it('heure « HH:MM » ↔ minutes depuis minuit', () => {
    expect(formatSendTime(600)).toBe('10:00');
    expect(formatSendTime(5)).toBe('00:05');
    expect(formatSendTime(1439)).toBe('23:59');
    expect(parseSendTime('18:45')).toBe(1125);
  });

  it('prochain récapitulatif affiché : échéance due non traitée, sinon la suivante ; rien en envoi immédiat', () => {
    const maxAge = 24 * 3_600_000;
    const settings = (lastDigestAt: string, mode: LockedSettings['mode'] = 'WEEKLY'): LockedSettings =>
      ({ ...saturday10, mode, lastDigestAt: new Date(lastDigestAt) });
    const now = new Date('2026-12-19T09:00:10Z');
    expect(iso(upcomingDigest(settings('2026-12-12T09:00:00Z'), now, maxAge))).toBe('2026-12-19T09:00:00.000Z');
    expect(iso(upcomingDigest(settings('2026-12-19T09:00:00Z'), now, maxAge))).toBe('2026-12-26T09:00:00.000Z');
    // Échéance manquée depuis plus que le délai d'envoi : jamais rattrapée, la suivante est annoncée.
    expect(iso(upcomingDigest(settings('2026-12-12T09:00:00Z'), new Date('2026-12-21T12:00:00Z'), maxAge))).toBe('2026-12-26T09:00:00.000Z');
    expect(upcomingDigest(settings('2026-12-12T09:00:00Z', 'INDIVIDUAL'), now, maxAge)).toBeNull();
  });
});

describe('Courriel récapitulatif', () => {
  const logoUrl = 'https://capsc.example/email/capsc-logo.png';
  const article = (index: number, date: string, extra: Partial<Announcement> = {}): Announcement => ({
    articleId: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    title: `Article ${index}`,
    summary: `Résumé ${index}`,
    url: `https://capsc.example/#/actualites/article-${index}`,
    date: new Date(date),
    logoUrl,
    ...extra,
  });
  const image = { url: 'https://capsc.example/api/v1/media/abc?v=1', alt: 'Illustration', width: 1600, height: 900 };
  const digest = (articles: Announcement[]) => digestMail({
    digestId: '99999999-0000-4000-8000-000000000000',
    periodStart: new Date('2026-12-12T09:00:00Z'),
    periodEnd: new Date('2026-12-19T09:00:00Z'),
    articles: sortDigestArticles(articles),
    logoUrl,
  });

  it('un seul article : objet, période, singulier, bouton, signature et désabonnement unique', () => {
    const mail = digest([article(1, '2026-12-15T10:00:00Z', { image })]);
    expect(mail.subject).toBe('Les actualités de la semaine — CAPSC d\'Arches');
    expect(mail.subject).toBe(digestSubject);
    for (const part of ['Récapitulatif', 'Publications du 12 décembre 2026 au 19 décembre 2026', '1 nouvel article a été publié',
      'Article 1', '15 décembre 2026', 'Résumé 1', 'Lire l’article', 'À très bientôt !', 'Se désabonner de la newsletter'])
      expect(mail.html).toContain(part);
    expect(mail.html.match(/\{\{\{RESEND_UNSUBSCRIBE_URL\}\}\}/g)).toHaveLength(1);
    expect(mail.text.match(/\{\{\{RESEND_UNSUBSCRIBE_URL\}\}\}/g)).toHaveLength(1);
    expect(mail.html.match(/<img/g)).toHaveLength(2);
    expect(mail.name.startsWith('99999999-0000-4000-8000-000000000000 · ')).toBe(true);
  });

  it('plusieurs articles : pluriel, ordre déterministe (date éditoriale puis identifiant), texte complet', () => {
    const mail = digest([
      article(2, '2026-12-14T10:00:00Z'),
      article(3, '2026-12-17T10:00:00Z'),
      article(1, '2026-12-14T10:00:00Z'),
    ]);
    expect(mail.html).toContain('3 nouveaux articles ont été publiés');
    const order = ['Article 3', 'Article 1', 'Article 2'];
    const positions = order.map((title) => mail.html.indexOf(`>${title}</a>`));
    expect(positions.every((position, index) => position > 0 && (index === 0 || position > positions[index - 1]))).toBe(true);
    const textPositions = order.map((title) => mail.text.indexOf(`— ${title}`));
    expect(textPositions).toEqual([...textPositions].sort((a, b) => a - b));
    for (const index of [1, 2, 3]) expect(mail.text).toContain(`Lire l’article : https://capsc.example/#/actualites/article-${index}`);
    expect(mail.html.match(/>Lire l’article</g)).toHaveLength(3);
  });

  it('échappe les valeurs et retire les accolades (aucune fausse variable Resend)', () => {
    const mail = digest([article(1, '2026-12-15T10:00:00Z', { title: 'Fête <b>{{{RESEND_UNSUBSCRIBE_URL}}}</b>', summary: '"place" & salle' })]);
    expect(mail.html).not.toContain('<b>');
    expect(mail.html).toContain('&quot;place&quot; &amp; salle');
    expect(mail.html.match(/\{\{\{RESEND_UNSUBSCRIBE_URL\}\}\}/g)).toHaveLength(1);
    expect(mail.text.match(/\{\{\{RESEND_UNSUBSCRIBE_URL\}\}\}/g)).toHaveLength(1);
    expect(mail.html).not.toMatch(/<script|https?:\/\/(?!capsc\.example)/);
  });

  it('nombreux articles : tous présents, sans images au-delà du seuil (courriel léger, rien de tronqué)', () => {
    const many = Array.from({ length: digestMaxImages + 5 }, (_, index) => article(index + 1, '2026-12-15T10:00:00Z', { image }));
    const mail = digest(many);
    expect(mail.html.match(/<img/g)).toHaveLength(1); // logo seul
    expect(mail.html.match(/>Lire l’article</g)).toHaveLength(many.length);
    expect(mail.html).toContain(`${many.length} nouveaux articles`);
    expect(mail.html.length).toBeLessThan(60_000);
    const few = digest(many.slice(0, digestMaxImages));
    expect(few.html.match(/<img/g)).toHaveLength(digestMaxImages + 1);
  });

  it('l’annonce individuelle reste inchangée', () => {
    const mail = announcementMail(article(1, '2026-12-15T10:00:00Z'));
    expect(mail.subject).toBe('Nouvel article : Article 1');
    expect(mail.html).not.toContain('Récapitulatif');
    expect(mail.html).toContain('Un nouvel article vient d’être publié');
  });
});
