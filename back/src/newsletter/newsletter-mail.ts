import { associationName } from '../community/association-identity.js';
import { brandedHtml, escapeHtml, type MailImage } from '../mail/mail-layout.js';
import { newsletterConfirmHours } from './newsletter-accounts.js';

/** Lien de désabonnement géré par Resend Broadcasts (remplacé à l'envoi pour chaque destinataire). */
export const resendUnsubscribeUrl = '{{{RESEND_UNSUBSCRIBE_URL}}}';

const tagline = 'Les actualités de votre association';
const signOff = ['À très bientôt !', `L’équipe du ${associationName}`];

/**
 * Les accolades sont retirées des valeurs injectées : un titre ne doit jamais pouvoir former
 * une variable de gabarit Resend (ex. un faux lien de désabonnement).
 */
const plain = (value: string) => value.replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();

/** Date éditoriale en toutes lettres, heure de Paris (ex. « 18 décembre 2026 »). */
export const editorialDate = (date: Date) =>
  new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Paris' }).format(date);

export function confirmationMail(link: string, logoUrl: string) {
  const title = 'Confirmez votre abonnement';
  const intro = `Vous avez demandé à recevoir un e-mail à chaque publication d’un nouvel article sur le site du ${associationName}.`;
  const action = 'Confirmer mon abonnement';
  const validity = `Ce lien est valable ${newsletterConfirmHours} heures et ne peut servir qu’une fois.`;
  const fallback = 'Si le bouton ne fonctionne pas, copiez ce lien dans votre navigateur :';
  const ignore = 'Si vous n’êtes pas à l’origine de cette demande, ignorez simplement cet e-mail : vous ne serez pas abonné.';
  return {
    subject: `Confirmez votre abonnement à la newsletter du ${associationName}`,
    text: [`${associationName} – ${tagline}`, '', title, '', 'Bonjour,', '', intro, '', `${action} :`, link, '', validity, '', ignore, '', ...signOff].join('\n'),
    html: brandedHtml({
      title,
      preheader: intro,
      logoUrl,
      tagline,
      greeting: 'Bonjour,',
      paragraphs: [intro, 'Pour valider votre abonnement, cliquez sur le bouton ci-dessous :'],
      action: { label: action, url: link },
      after: [validity],
      fallbackLink: { intro: fallback, url: link },
      note: ignore,
      signOff,
    }),
  };
}

export type Announcement = {
  /** Identifiant de l'article : préfixe du nom interne du Broadcast, base de la réconciliation. */
  articleId: string;
  title: string;
  summary: string;
  url: string;
  date: Date;
  image?: MailImage;
  logoUrl: string;
};

/** Nom interne du Broadcast : l'identifiant d'article en tête permet de le retrouver chez Resend. */
export const broadcastNamePrefix = (articleId: string) => `${articleId} · `;

/** Courriel d'annonce d'un nouvel article, en HTML et en texte, sans pièce jointe. */
export function announcementMail(article: Announcement) {
  const title = plain(article.title);
  const summary = plain(article.summary);
  const date = editorialDate(article.date);
  const intro = `Un nouvel article vient d’être publié sur le site du ${associationName}.`;
  const why = 'Vous recevez cet e-mail car vous êtes abonné à la newsletter de l’association.';
  const unsubscribe = 'Se désabonner de la newsletter';
  const image = article.image && { ...article.image, alt: plain(article.image.alt), href: article.url };
  return {
    name: `${broadcastNamePrefix(article.articleId)}${title}`.slice(0, 100),
    subject: `Nouvel article : ${title}`.slice(0, 200),
    text: [
      `${associationName} – ${tagline}`, '', `Nouvel article : ${title}`, date, '', 'Bonjour,', '', intro,
      ...(summary ? ['', summary] : []), '', `Lire l’article : ${article.url}`, '', ...signOff, '', '—', why,
      `${unsubscribe} : ${resendUnsubscribeUrl}`,
    ].join('\n'),
    html: brandedHtml({
      title,
      preheader: summary || intro,
      logoUrl: article.logoUrl,
      tagline,
      kicker: 'Nouvel article',
      meta: date,
      image,
      greeting: 'Bonjour,',
      paragraphs: summary ? [intro, summary] : [intro],
      action: { label: 'Lire l’article', url: article.url },
      signOff,
      footerHtml: `${escapeHtml(why)}<br><a href="${resendUnsubscribeUrl}" style="color:#244d3b;font-weight:bold">${escapeHtml(unsubscribe)}</a>`,
    }),
  };
}
