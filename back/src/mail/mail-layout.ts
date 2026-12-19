import { associationName } from '../community/association-identity.js';

/** Échappement HTML de toute valeur insérée dans un courriel (texte et attributs). */
export const escapeHtml = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');

/** Logo officiel optimisé (PNG 128 px, ~8 Ko), servi par le site : jamais joint au courriel. */
export const mailLogoPath = '/email/capsc-logo.png';

/** Adresse absolue du logo depuis l'origine publique configurée (HTTPS imposé en production). */
export const mailLogoUrl = (frontOrigin: string) => `${frontOrigin}${mailLogoPath}`;

/** Largeur utile de la colonne de contenu (600 px moins les marges) : largeur d'affichage des images. */
export const mailContentWidth = 552;

/** Image distante : `width` et `height` sont ses dimensions réelles (0 si inconnues). */
export type MailImage = { url: string; alt: string; width: number; height: number; href?: string };

export type BrandedMail = {
  /** Titre du document et de l'en-tête de contenu (texte brut, échappé ici). */
  title: string;
  /** Texte d'aperçu masqué affiché par les messageries. */
  preheader: string;
  /** Adresse publique absolue du logo ; sans elle, l'en-tête reste textuel. */
  logoUrl?: string;
  /** Sous-titre de l'en-tête, sous le nom de l'association. */
  tagline?: string;
  /** Courte mention au-dessus du titre (ex. « Nouvel article »). */
  kicker?: string;
  /** Ligne sous le titre (ex. date éditoriale). */
  meta?: string;
  image?: MailImage;
  greeting?: string;
  /** Paragraphes de texte brut, échappés ici. */
  paragraphs: string[];
  /** Blocs HTML déjà sûrs placés après les paragraphes (ex. fiches d'articles du récapitulatif). */
  sectionsHtml?: string;
  action?: { label: string; url: string };
  /** Paragraphes placés après le bouton. */
  after?: string[];
  /** Lien de secours si le bouton ne fonctionne pas : cliquable et coupé proprement s'il est long. */
  fallbackLink?: { intro: string; url: string };
  /** Mise en garde encadrée (ex. message inattendu à ignorer). */
  note?: string;
  /** Formule de fin, une ligne par élément. */
  signOff?: string[];
  /** Pied de page HTML déjà sûr (ex. lien de désabonnement Resend). */
  footerHtml?: string;
};

const green = '#244d3b';
const sand = '#f4f1eb';

/**
 * Gabarit HTML unique de tous les courriels du CAPSC (comptes, contact, newsletter) : tableaux et styles en ligne pour les messageries,
 * largeur fluide plafonnée à 600 px (ordinateur et mobile), aucun script, pixel de suivi ni pièce jointe.
 * Les seules ressources distantes sont le logo et l'image facultative, servis par le site : si les
 * images sont bloquées, le nom de l'association et le texte restent lisibles (logo décoratif, alt vide).
 * Police et couleur sont répétées sur le tableau principal : Gmail ignore les styles de <body>.
 */
export function brandedHtml(mail: BrandedMail) {
  const brand = escapeHtml(associationName);
  // Les retours à la ligne du texte brut sont conservés (réponses de contact), après échappement.
  const paragraph = (text: string) => `<p style="margin:0 0 14px">${escapeHtml(text).replaceAll('\n', '<br>')}</p>`;
  const logo = mail.logoUrl
    ? `<td width="64" style="padding:0 16px 0 0" valign="middle"><img src="${escapeHtml(mail.logoUrl)}" width="64" height="64" alt="" style="display:block;border:0;width:64px;height:64px"></td>`
    : '';
  const tagline = mail.tagline
    ? `<div style="font-size:14px;line-height:1.4;color:#dce8e0;font-weight:normal">${escapeHtml(mail.tagline)}</div>`
    : '';
  const kicker = mail.kicker
    ? `<p style="margin:0 0 6px;font-size:13px;letter-spacing:1px;text-transform:uppercase;color:#3f6f55;font-weight:bold">${escapeHtml(mail.kicker)}</p>`
    : '';
  const meta = mail.meta ? `<p style="margin:0 0 18px;font-size:14px;color:#56665d">${escapeHtml(mail.meta)}</p>` : '';
  const image = mail.image ? imageHtml(mail.image) : '';
  const action = mail.action ? buttonHtml(mail.action) : '';
  const fallback = mail.fallbackLink
    ? `<p style="margin:0 0 14px">${escapeHtml(mail.fallbackLink.intro)}<br><a href="${escapeHtml(mail.fallbackLink.url)}" style="color:${green};word-break:break-all;overflow-wrap:anywhere">${escapeHtml(mail.fallbackLink.url)}</a></p>`
    : '';
  const note = mail.note
    ? `<p style="margin:16px 0 14px;padding:12px 14px;background-color:${sand};font-size:15px">${escapeHtml(mail.note)}</p>`
    : '';
  const signOff = mail.signOff?.length
    ? `<p style="margin:8px 0 0">${mail.signOff.map(escapeHtml).join('<br>')}</p>`
    : '';
  const footer = mail.footerHtml
    ? `<tr><td class="mail-pad" bgcolor="#ebe7dc" style="padding:18px 24px;font-size:13px;line-height:1.6;color:#3a463f">${mail.footerHtml}</td></tr>`
    : '';
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${escapeHtml(mail.title)}</title>
<style>@media (max-width:620px){.mail-pad{padding-left:16px!important;padding-right:16px!important}.mail-title{font-size:22px!important}}</style></head>
<body style="margin:0;padding:0;background:${sand};color:#24332b;font-family:Arial,Helvetica,sans-serif">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:${sand}">${escapeHtml(mail.preheader)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="${sand}"><tr><td align="center" style="padding:24px 8px">
<!--[if mso]><table role="presentation" width="600" align="center"><tr><td><![endif]-->
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#ffffff" style="max-width:600px;border:1px solid #d9d3c4;font-family:Arial,Helvetica,sans-serif;color:#24332b">
<tr><td class="mail-pad" bgcolor="${green}" style="padding:18px 24px"><table role="presentation" cellspacing="0" cellpadding="0"><tr>${logo}<td valign="middle" style="color:#ffffff;font-size:21px;line-height:1.3;font-weight:bold">${brand}${tagline}</td></tr></table></td></tr>
<tr><td class="mail-pad" style="padding:28px 24px 24px;font-size:16px;line-height:1.6">
${kicker}<h1 class="mail-title" style="font-size:25px;line-height:1.25;margin:0 0 8px;color:${green}">${escapeHtml(mail.title)}</h1>
${meta || '<div style="height:10px"></div>'}
${image}
${mail.greeting ? paragraph(mail.greeting) : ''}
${mail.paragraphs.map(paragraph).join('\n')}${mail.sectionsHtml ? `\n${mail.sectionsHtml}` : ''}
${action}
${(mail.after ?? []).map(paragraph).join('\n')}
${fallback}
${note}
${signOff}
</td></tr>
${footer}
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`;
}

/** Bouton plein à fond vert : tableau à cellule colorée, seul rendu fiable dans Outlook classique. */
export function buttonHtml(action: { label: string; url: string }, margin = '6px 0 22px') {
  return `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:${margin}"><tr><td bgcolor="${green}" style="border-radius:8px">
<a href="${escapeHtml(action.url)}" style="display:inline-block;padding:14px 26px;color:#ffffff;font-size:17px;font-weight:bold;text-decoration:underline;border-radius:8px">${escapeHtml(action.label)}</a>
</td></tr></table>`;
}

/** Image en largeur de colonne, hauteur proportionnelle ; le texte alternatif s'affiche si elle est bloquée. */
export function imageHtml(image: MailImage) {
  const width = Math.min(image.width || mailContentWidth, mailContentWidth);
  const height = image.width && image.height ? ` height="${Math.round((image.height * width) / image.width)}"` : '';
  const img = `<img src="${escapeHtml(image.url)}" width="${width}"${height} alt="${escapeHtml(image.alt)}" style="display:block;border:0;width:100%;max-width:${width}px;height:auto;border-radius:6px;color:#24332b;font-size:14px">`;
  const content = image.href ? `<a href="${escapeHtml(image.href)}">${img}</a>` : img;
  return `<div style="margin:0 0 20px">${content}</div>`;
}

export type MailCard = { title: string; url: string; meta?: string; image?: MailImage; summary?: string; actionLabel: string };

/**
 * Fiche d'un contenu dans un courriel qui en présente plusieurs (récapitulatif) : filet de séparation,
 * titre cliquable, date, image facultative, résumé et bouton. Textes bruts, échappés ici.
 */
export function articleCardHtml(card: MailCard) {
  const meta = card.meta ? `<p style="margin:0 0 12px;font-size:14px;color:#56665d">${escapeHtml(card.meta)}</p>` : '';
  const summary = card.summary ? `<p style="margin:0 0 14px">${escapeHtml(card.summary)}</p>` : '';
  return `<div style="margin:0;padding:22px 0 0;border-top:1px solid #d9d3c4">
<h2 style="font-size:20px;line-height:1.3;margin:0 0 4px;color:${green}"><a href="${escapeHtml(card.url)}" style="color:${green};text-decoration:none">${escapeHtml(card.title)}</a></h2>
${meta}${card.image ? imageHtml(card.image) : ''}${summary}${buttonHtml({ label: card.actionLabel, url: card.url }, '0 0 22px')}
</div>`;
}
