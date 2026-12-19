import { Injectable } from '@nestjs/common';
import type { AccountTokenPurpose } from '../../generated/prisma/client.js';
import { RuntimeConfig } from '../config/runtime.module.js';
import { associationName } from '../community/association-identity.js';
import { MailService } from '../mail/mail.service.js';
import { brandedHtml, mailLogoUrl } from '../mail/mail-layout.js';

type MailPurpose = AccountTokenPurpose | 'FIRST_PASSWORD';

const subjects: Record<MailPurpose, string> = {
  PASSWORD_RESET: 'Réinitialiser votre mot de passe',
  FIRST_PASSWORD: 'Définir votre premier mot de passe',
  INVITATION: `Activer votre compte sur le site du ${associationName}`,
  EMAIL_CHANGE: 'Confirmer votre nouvelle adresse',
};

export const accountLinkMinutes = {
  INVITATION: 1440,
  PASSWORD_RESET: 30,
  EMAIL_CHANGE: 60,
};

export function passwordMail(link: string, firstPassword: boolean, logoUrl?: string) {
  const title = firstPassword
    ? 'Définition du premier mot de passe'
    : 'Réinitialisation du mot de passe';
  const intro = firstPassword
    ? `Vous avez demandé à définir le premier mot de passe de votre compte sur le site du ${associationName}.`
    : `Vous avez demandé à réinitialiser le mot de passe de votre compte sur le site du ${associationName}.`;
  const validity = `Ce lien est valable ${accountLinkMinutes.PASSWORD_RESET} minutes et ne peut servir qu’une fois.`;
  const ignore = firstPassword
    ? 'Si vous n’avez pas demandé cette opération, vous pouvez ignorer cet e-mail.'
    : 'Si vous n’avez pas demandé cette réinitialisation, vous pouvez ignorer cet e-mail.';
  const action = firstPassword
    ? 'Définir mon premier mot de passe'
    : 'Réinitialiser mon mot de passe';
  return {
    text: `${associationName}\n\n${intro}\n\n${action}\n${link}\n\n${validity}\n\n${ignore}\n\nL’équipe ${associationName}`,
    html: brandedHtml({
      title,
      preheader: intro,
      logoUrl,
      paragraphs: [intro],
      action: { label: action, url: link },
      after: [validity],
      fallbackLink: { intro: 'Si le bouton ne fonctionne pas, ouvrez ce lien dans votre navigateur.', url: link },
      note: ignore,
      signOff: [`L’équipe ${associationName}`],
    }),
  };
}

/** Durée lisible : 1440 minutes → « 24 heures ». */
export function linkValidity(minutes: number) {
  if (minutes % 60) return `${minutes} minutes`;
  const hours = minutes / 60;
  return hours === 1 ? '1 heure' : `${hours} heures`;
}

export type InvitationContext = { firstName?: string; association?: string };

/**
 * Courriel d'invitation en deux versions équivalentes (HTML et texte brut), dans le gabarit commun
 * (seule ressource distante : le logo du site). Toutes les données dynamiques sont échappées.
 */
export function invitationMail(link: string, context: InvitationContext = {}, logoUrl?: string) {
  const storedName = context.association?.trim();
  // Le nom enregistré peut encore contenir l’ancienne appellation. Seul l’affichage du courriel change.
  const association = !storedName || /^foyer\s+rural\s+d\s*['’]\s*arches$/iu.test(storedName) ? associationName : storedName;
  const greeting = context.firstName?.trim() ? `Bonjour ${context.firstName.trim()},` : 'Bonjour,';
  const intro = `Un administrateur de ${association} a créé un compte à votre nom sur le site de l’association.`;
  const purpose =
    'Pour l’activer, choisissez vous-même votre mot de passe. Personne d’autre, pas même un administrateur, ne le connaîtra.';
  const action = 'Activer mon compte';
  const validity = `Ce lien est personnel, valable ${linkValidity(accountLinkMinutes.INVITATION)} et utilisable une seule fois. Passé ce délai, demandez à l’association de vous renvoyer une invitation.`;
  const unexpected =
    'Si vous ne connaissez pas cette association ou ne vous attendiez pas à cette invitation, ignorez ce courriel : aucun compte ne sera activé sans votre action.';
  return {
    text: `${association}

${greeting}

${intro}
${purpose}

${action} :
${link}

${validity}

${unexpected}

L’équipe ${association}`,
    html: brandedHtml({
      title: 'Activez votre compte',
      preheader: intro,
      logoUrl,
      greeting,
      paragraphs: [intro, purpose],
      action: { label: action, url: link },
      after: [validity],
      fallbackLink: { intro: 'Si le bouton ne fonctionne pas, copiez ce lien dans votre navigateur :', url: link },
      note: unexpected,
      signOff: [`L’équipe ${association}`],
    }),
  };
}

/** Confirmation d'une nouvelle adresse : contenu inchangé, présenté dans le gabarit commun. */
export function emailChangeMail(link: string, logoUrl?: string) {
  const title = subjects.EMAIL_CHANGE;
  const usage = 'Ce lien temporaire est à usage unique.';
  return {
    text: `${associationName}\n\n${title}\n\n${link}\n\n${usage}`,
    html: brandedHtml({
      title,
      preheader: title,
      logoUrl,
      paragraphs: [],
      action: { label: 'Confirmer ma nouvelle adresse', url: link },
      after: [usage],
      fallbackLink: { intro: 'Si le bouton ne fonctionne pas, copiez ce lien dans votre navigateur :', url: link },
      signOff: [`L’équipe ${associationName}`],
    }),
  };
}

@Injectable()
export class AccountLinksService {
  constructor(
    private readonly config: RuntimeConfig,
    private readonly mail: MailService,
  ) {}

  assertConfigured() {
    this.mail.assertConfigured();
  }

  async send(email: string, purpose: MailPurpose, token: string, invitation?: InvitationContext) {
    if (purpose === 'PASSWORD_RESET' || purpose === 'FIRST_PASSWORD') {
      const firstPassword = purpose === 'FIRST_PASSWORD';
      const route = firstPassword
        ? 'definir-mot-de-passe'
        : 'reinitialiser-mot-de-passe';
      const link = `${this.config.frontOrigin}/#/${route}?token=${encodeURIComponent(token)}`;
      const { text, html } = passwordMail(link, firstPassword, mailLogoUrl(this.config.frontOrigin));
      return this.mail.sendText(email, subjects[purpose], text, html);
    }
    const path = purpose.toLowerCase().replaceAll('_', '-');
    // Lien construit uniquement à partir de l'origine API configurée ; le jeton reste dans le fragment.
    const link = `${this.config.apiOrigin}/api/v1/auth/link/${path}#token=${token}`;
    if (purpose === 'INVITATION') {
      const { text, html } = invitationMail(link, invitation, mailLogoUrl(this.config.frontOrigin));
      return this.mail.sendText(email, subjects.INVITATION, text, html);
    }
    const { text, html } = emailChangeMail(link, mailLogoUrl(this.config.frontOrigin));
    return this.mail.sendText(email, subjects[purpose], text, html);
  }
}
