import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createTransport } from 'nodemailer';
import type { AccountTokenPurpose } from '../../generated/prisma/client.js';
import { RuntimeConfig } from '../config/runtime.module.js';

type MailPurpose = AccountTokenPurpose | 'FIRST_PASSWORD';
export type ContactDelivery = 'SENT' | 'FAILED' | 'UNCERTAIN';

const subjects: Record<MailPurpose, string> = {
  PASSWORD_RESET: 'Réinitialiser votre mot de passe',
  FIRST_PASSWORD: 'Définir votre premier mot de passe',
  INVITATION: 'Activer votre compte ProjetAssos',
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
    ? 'Vous avez demandé à définir le premier mot de passe de votre compte ProjetAssos.'
    : 'Vous avez demandé à réinitialiser le mot de passe de votre compte ProjetAssos.';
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
    text: `ProjetAssos\n\n${intro}\n\n${action}\n${link}\n\n${validity}\n\n${ignore}\n\nL’équipe ProjetAssos`,
    html: `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="margin:0;background:#f4f1eb;color:#24332b;font-family:Arial,sans-serif">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#f4f1eb"><tr><td align="center" style="padding:24px 12px">
<!--[if mso]><table role="presentation" width="560" align="center"><tr><td><![endif]-->
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#ffffff" style="max-width:560px">
<tr><td bgcolor="#244d3b" style="padding:20px 24px;color:#ffffff;font-size:20px;font-weight:bold">ProjetAssos</td></tr>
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
<tr><td bgcolor="#ebe7dc" style="padding:16px 24px;font-size:14px">L’équipe ProjetAssos</td></tr>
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

  async send(email: string, purpose: MailPurpose, token: string) {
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
    const link = `${this.config.apiOrigin}/api/v1/auth/link/${path}#token=${token}`;
    return this.sendText(
      email,
      subjects[purpose],
      `${subjects[purpose]}\n\n${link}\n\nCe lien temporaire est à usage unique.`,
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
