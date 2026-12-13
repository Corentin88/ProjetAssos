import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createTransport } from 'nodemailer';
import type { AccountTokenPurpose } from '../../generated/prisma/client.js';
import { RuntimeConfig } from '../config/runtime.module.js';
import { associationName } from '../community/association-identity.js';

type MailPurpose = AccountTokenPurpose | 'FIRST_PASSWORD';
export type ContactDelivery = 'SENT' | 'FAILED' | 'UNCERTAIN';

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

function passwordMail(link: string, firstPassword: boolean) {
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
  const url = link
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
  return {
    text: `${associationName}\n\n${intro}\n\n${action}\n${link}\n\n${validity}\n\n${ignore}\n\nL’équipe ${associationName}`,
    html: `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="margin:0;background:#f4f1eb;color:#24332b;font-family:Arial,sans-serif">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#f4f1eb"><tr><td align="center" style="padding:24px 12px">
<!--[if mso]><table role="presentation" width="560" align="center"><tr><td><![endif]-->
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#ffffff" style="max-width:560px">
<tr><td bgcolor="#244d3b" style="padding:20px 24px;color:#ffffff;font-size:20px;font-weight:bold">${associationName}</td></tr>
<tr><td style="padding:24px;font-size:16px;line-height:1.6">
<h1 style="font-size:24px;line-height:1.25;margin:0 0 16px">${title}</h1>
<p>${intro}</p>
<table role="presentation" cellspacing="0" cellpadding="0"><tr><td bgcolor="#244d3b" style="padding:12px 18px">
<a href="${url}" style="display:inline-block;color:#ffffff;font-weight:bold;text-decoration:underline">${action}</a>
</td></tr></table>
<p>${validity}</p>
<p>Si le bouton ne fonctionne pas, ouvrez ce lien dans votre navigateur.<br>
<a href="${url}" style="color:#244d3b;word-break:break-all">${url}</a></p>
<p>${ignore}</p></td></tr>
<tr><td bgcolor="#ebe7dc" style="padding:16px 24px;font-size:14px">L’équipe ${associationName}</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`,
  };
}

const escapeHtml = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');

/** Durée lisible : 1440 minutes → « 24 heures ». */
export function linkValidity(minutes: number) {
  if (minutes % 60) return `${minutes} minutes`;
  const hours = minutes / 60;
  return hours === 1 ? '1 heure' : `${hours} heures`;
}

export type InvitationContext = { firstName?: string; association?: string };

/**
 * Courriel d'invitation en deux versions équivalentes (HTML et texte brut).
 * Mise en page en tableaux et styles en ligne pour les clients de messagerie, sans image,
 * sans script ni ressource distante. Toutes les données dynamiques sont échappées.
 */
export function invitationMail(link: string, context: InvitationContext = {}) {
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
  const [brand, hello, url] = [association, greeting, link].map(escapeHtml);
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
    html: `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><title>${escapeHtml(subjects.INVITATION)}</title></head>
<body style="margin:0;padding:0;background:#f4f1eb;color:#24332b;font-family:Arial,Helvetica,sans-serif">
<div style="display:none;max-height:0;overflow:hidden">${escapeHtml(intro)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#f4f1eb"><tr><td align="center" style="padding:24px 12px">
<!--[if mso]><table role="presentation" width="560" align="center"><tr><td><![endif]-->
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#ffffff" style="max-width:560px;border:1px solid #d9d3c4">
<tr><td bgcolor="#244d3b" style="padding:20px 24px;color:#ffffff;font-size:20px;font-weight:bold">${brand}</td></tr>
<tr><td style="padding:24px;font-size:16px;line-height:1.6">
<h1 style="font-size:24px;line-height:1.25;margin:0 0 16px;color:#244d3b">Activez votre compte</h1>
<p style="margin:0 0 12px">${hello}</p>
<p style="margin:0 0 12px">${escapeHtml(intro)}</p>
<p style="margin:0 0 20px">${escapeHtml(purpose)}</p>
<table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 20px"><tr><td bgcolor="#244d3b" style="border-radius:8px">
<a href="${url}" style="display:inline-block;padding:14px 24px;min-height:20px;color:#ffffff;font-size:17px;font-weight:bold;text-decoration:underline;border-radius:8px">${action}</a>
</td></tr></table>
<p style="margin:0 0 12px">${escapeHtml(validity)}</p>
<p style="margin:0 0 12px">Si le bouton ne fonctionne pas, copiez ce lien dans votre navigateur :<br>
<a href="${url}" style="color:#244d3b;word-break:break-all">${url}</a></p>
<p style="margin:16px 0 0;padding:12px;background:#f4f1eb;font-size:15px">${escapeHtml(unexpected)}</p>
</td></tr>
<tr><td bgcolor="#ebe7dc" style="padding:16px 24px;font-size:14px">L’équipe ${brand}</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`,
  };
}

@Injectable()
export class AccountLinksService {
  private readonly logger = new Logger(AccountLinksService.name);
  private readonly transport;

  constructor(private readonly config: RuntimeConfig) {
    if (config.smtpUrl && config.mailFrom) {
      const url = config.smtpUrl;
      const secure = url.protocol === 'smtps:';
      let auth;
      try {
        auth = url.username
          ? {
              user: decodeURIComponent(url.username),
              pass: decodeURIComponent(url.password),
            }
          : undefined;
      } catch {
        throw new Error('Identifiants SMTP mal encodés.');
      }
      this.transport = createTransport({
        host: url.hostname,
        port: Number(url.port || (secure ? 465 : 587)),
        secure,
        auth,
        connectionTimeout: 5000,
        greetingTimeout: 5000,
        socketTimeout: 10_000,
        requireTLS: config.production && !secure,
      });
    }
  }

  assertConfigured() {
    if (!this.transport) throw new ServiceUnavailableException();
  }

  async send(email: string, purpose: MailPurpose, token: string, invitation?: InvitationContext) {
    if (purpose === 'PASSWORD_RESET' || purpose === 'FIRST_PASSWORD') {
      const firstPassword = purpose === 'FIRST_PASSWORD';
      const route = firstPassword
        ? 'definir-mot-de-passe'
        : 'reinitialiser-mot-de-passe';
      const link = `${this.config.frontOrigin}/#/${route}?token=${encodeURIComponent(token)}`;
      const { text, html } = passwordMail(link, firstPassword);
      return this.sendText(email, subjects[purpose], text, html);
    }
    const path = purpose.toLowerCase().replaceAll('_', '-');
    // Lien construit uniquement à partir de l'origine API configurée ; le jeton reste dans le fragment.
    const link = `${this.config.apiOrigin}/api/v1/auth/link/${path}#token=${token}`;
    if (purpose === 'INVITATION') {
      const { text, html } = invitationMail(link, invitation);
      return this.sendText(email, subjects.INVITATION, text, html);
    }
    return this.sendText(
      email,
      subjects[purpose],
      `${associationName}\n\n${subjects[purpose]}\n\n${link}\n\nCe lien temporaire est à usage unique.`,
    );
  }

  async sendText(email: string, subject: string, text: string, html?: string) {
    this.assertConfigured();
    try {
      await this.transport!.sendMail({
        from: this.config.mailFrom,
        to: email,
        subject,
        text,
        html,
      });
    } catch {
      this.logger.warn('L’envoi par SMTP a échoué.');
      throw new ServiceUnavailableException();
    }
  }

  contactMessageId(operationId: string) {
    return `<contact.${operationId}@${new URL(this.config.frontOrigin).hostname}>`;
  }

  async sendContactReply(email: string, subject: string, text: string, messageId: string): Promise<ContactDelivery> {
    this.assertConfigured();
    try {
      const info = await this.transport!.sendMail({
        from: this.config.mailFrom,
        to: { address: email, name: '' },
        subject,
        text,
        messageId,
      });
      return info.accepted.length === 1 ? 'SENT' : info.rejected.length ? 'FAILED' : 'UNCERTAIN';
    } catch (error) {
      this.logger.warn('Le relais SMTP n’a pas confirmé une réponse de contact.');
      const { code, command, responseCode, timeoutType, originalCode } = (error ?? {}) as {
        code?: string; command?: string; responseCode?: number; timeoutType?: string; originalCode?: string;
      };
      // Une rupture ou un délai sans réponse finale peut survenir après l’acceptation du DATA.
      const rejected = typeof responseCode === 'number' && responseCode >= 400 && responseCode < 600
        && /^(?:AUTH\b.*|EHLO|HELO|STARTTLS|MAIL FROM|RCPT TO|DATA)$/.test(command ?? '');
      const beforeData = code === 'EDNS' || code === 'EAUTH' || code === 'EENVELOPE'
        || (command === 'CONN' && originalCode === 'ECONNREFUSED')
        || timeoutType === 'CONNECT_TIMEOUT' || timeoutType === 'GREETING_TIMEOUT' || timeoutType === 'UPGRADE_TIMEOUT';
      return rejected || beforeData ? 'FAILED' : 'UNCERTAIN';
    }
  }
}
