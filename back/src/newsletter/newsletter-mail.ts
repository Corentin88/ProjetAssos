import { associationName } from '../community/association-identity.js';
import { articleCardHtml, brandedHtml, escapeHtml, type MailImage } from '../mail/mail-layout.js';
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
  const intro = `Vous avez demandé à recevoir par e-mail les nouvelles publications du site du ${associationName}.`;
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

/**
 * Nom interne du Broadcast : l'identifiant en tête (article pour une annonce, campagne pour un
 * récapitulatif) permet de le retrouver chez Resend.
 */
export const broadcastNamePrefix = (anchorId: string) => `${anchorId} · `;

const why = 'Vous recevez cet e-mail car vous êtes abonné à la newsletter de l’association.';
const unsubscribe = 'Se désabonner de la newsletter';
const unsubscribeText = ['—', why, `${unsubscribe} : ${resendUnsubscribeUrl}`];
const unsubscribeFooterHtml = `${escapeHtml(why)}<br><a href="${resendUnsubscribeUrl}" style="color:#244d3b;font-weight:bold">${escapeHtml(unsubscribe)}</a>`;

/** Rendu commun d'un article (annonce seule ou fiche du récapitulatif) : valeurs nettoyées, image cliquable. */
function articleParts(article: Announcement) {
  return {
    title: plain(article.title),
    summary: plain(article.summary),
    date: editorialDate(article.date),
    image: article.image && { ...article.image, alt: plain(article.image.alt), href: article.url },
  };
}

/** Courriel d'annonce d'un nouvel article, en HTML et en texte, sans pièce jointe. */
export function announcementMail(article: Announcement) {
  const { title, summary, date, image } = articleParts(article);
  const intro = `Un nouvel article vient d’être publié sur le site du ${associationName}.`;
  return {
    name: `${broadcastNamePrefix(article.articleId)}${title}`.slice(0, 100),
    subject: `Nouvel article : ${title}`.slice(0, 200),
    text: [
      `${associationName} – ${tagline}`, '', `Nouvel article : ${title}`, date, '', 'Bonjour,', '', intro,
      ...(summary ? ['', summary] : []), '', `Lire l’article : ${article.url}`, '', ...signOff, '', ...unsubscribeText,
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
      footerHtml: unsubscribeFooterHtml,
    }),
  };
}

export const digestSubject = `Les actualités de la semaine — ${associationName}`;
/**
 * Au-delà de ce nombre d'articles, le récapitulatif passe en présentation compacte sans images :
 * le courriel reste léger (Gmail tronque l'affichage au-delà d'environ 100 Ko de HTML). Aucun
 * article n'est jamais retiré : seules les illustrations le sont.
 */
export const digestMaxImages = 10;

export type Digest = {
  /** Identifiant de la campagne de récapitulatif : préfixe du nom interne du Broadcast. */
  digestId: string;
  periodStart: Date;
  periodEnd: Date;
  /** Articles encore publiés, dans l'ordre d'affichage (voir `sortDigestArticles`). */
  articles: Announcement[];
  logoUrl: string;
};

/** Ordre déterministe : date éditoriale la plus récente d'abord, puis identifiant. */
export const sortDigestArticles = (articles: Announcement[]) =>
  [...articles].sort((a, b) => b.date.getTime() - a.date.getTime() || a.articleId.localeCompare(b.articleId));

/** Nombre d'articles en toutes lettres pour l'introduction (« 1 nouvel article », « 3 nouveaux articles »). */
export const digestCountLabel = (count: number) => (count > 1 ? `${count} nouveaux articles` : '1 nouvel article');

/**
 * Récapitulatif hebdomadaire : période couverte, nombre d'articles et une fiche par article (titre,
 * date éditoriale, image si pertinente, résumé court, bouton). Jamais le contenu complet ni les
 * documents, vidéos ou traces GPX. Même gabarit, même signature et même désabonnement que l'annonce.
 */
export function digestMail(digest: Digest) {
  const period = `Publications du ${editorialDate(digest.periodStart)} au ${editorialDate(digest.periodEnd)}`;
  const count = digest.articles.length;
  const intro = `${digestCountLabel(count)} ${count > 1 ? 'ont été publiés' : 'a été publié'} sur le site du ${associationName}.`;
  const withImages = count <= digestMaxImages;
  const cards = digest.articles.map((article) => ({ article, ...articleParts(article) }));
  const title = 'Les actualités de la semaine';
  return {
    name: `${broadcastNamePrefix(digest.digestId)}Récapitulatif · ${count} article${count > 1 ? 's' : ''}`.slice(0, 100),
    subject: digestSubject,
    text: [
      `${associationName} – ${tagline}`, '', title, period, '', 'Bonjour,', '', intro,
      ...cards.flatMap((card) => ['', `— ${card.title}`, card.date, ...(card.summary ? [card.summary] : []), `Lire l’article : ${card.article.url}`]),
      '', ...signOff, '', ...unsubscribeText,
    ].join('\n'),
    html: brandedHtml({
      title,
      preheader: `${intro} ${cards.map((card) => card.title).join(' · ')}`.slice(0, 200),
      logoUrl: digest.logoUrl,
      tagline,
      kicker: 'Récapitulatif',
      meta: period,
      greeting: 'Bonjour,',
      paragraphs: [intro],
      sectionsHtml: cards
        .map((card) => articleCardHtml({
          title: card.title,
          url: card.article.url,
          meta: card.date,
          image: withImages ? card.image : undefined,
          summary: card.summary,
          actionLabel: 'Lire l’article',
        }))
        .join('\n'),
      signOff,
      footerHtml: unsubscribeFooterHtml,
    }),
  };
}
