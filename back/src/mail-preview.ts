// Aperçu local de tous les courriels, générés par les VRAIS modèles de l'application :
//   node dist/src/mail-preview.js [--article=<slug>]
// Envoie à une adresse fictive : premier mot de passe, réinitialisation, invitation, changement d'adresse,
// réponse de contact, confirmation d'abonnement, annonce avec image et annonce sans image (liens fictifs).
// Lecture seule de la base (aucun article publié, aucune campagne créée), aucun appel à Resend.
// Refuse de s'exécuter si le relais SMTP n'est pas un Mailpit local : aucun courriel ne peut sortir.
// N'instancie pas AppModule (ni worker, ni ordonnanceur, ni purges).
import { RuntimeConfig } from './config/runtime.module.js';
import { emailChangeMail, invitationMail, passwordMail } from './auth/account-links.service.js';
import { contactReplyHtml } from './community/contact.js';
import { mailLogoUrl } from './mail/mail-layout.js';
import { MailService } from './mail/mail.service.js';
import { loadAnnouncement } from './newsletter/newsletter-announcement.js';
import { announcementMail, confirmationMail, resendUnsubscribeUrl } from './newsletter/newsletter-mail.js';
import { PrismaService } from './prisma/prisma.module.js';

const recipient = 'apercu.newsletter@example.test';
const localRelays = new Set(['mailpit', 'localhost', '127.0.0.1']);
const slugArgument = process.argv.slice(2).find((arg) => arg.startsWith('--article='))?.slice('--article='.length);

class UsageError extends Error {}

const config = new RuntimeConfig();
let prisma: PrismaService | undefined;
try {
  const relay = config.smtpUrl ? URL.parse(config.smtpUrl)?.hostname : undefined;
  if (!relay || !localRelays.has(relay))
    throw new UsageError('Aperçu refusé : le relais SMTP configuré n’est pas un Mailpit local (environnement E2E).');
  const client = new PrismaService(config);
  prisma = client;
  const mail = new MailService(config);
  mail.assertConfigured();
  const origins = { front: config.frontOrigin, api: config.apiOrigin };

  // Articles publiés réels, du plus récent au plus ancien : le premier avec image et le premier sans image.
  const candidates = await client.article.findMany({
    where: { status: 'PUBLISHED', ...(slugArgument && { slug: slugArgument }) },
    orderBy: [{ publishedAt: 'desc' }, { id: 'asc' }],
    take: 50,
    select: { id: true },
  });
  let withImage, withoutImage;
  for (const { id } of candidates) {
    const announcement = await loadAnnouncement(client, origins, id);
    if (announcement?.image) withImage ??= announcement;
    else if (announcement) withoutImage ??= announcement;
    if (withImage && withoutImage) break;
  }
  const base = withImage ?? withoutImage;
  if (!base) throw new UsageError('Aucun article publié à présenter.');

  // Le lien de désabonnement Resend n'existe qu'à l'envoi réel : il mène ici à la page Mon compte.
  const preview = (html: string) => html.replaceAll(resendUnsubscribeUrl, `${config.frontOrigin}/#/mon-compte/newsletter`);
  const logo = mailLogoUrl(config.frontOrigin);
  // Courriels de compte et de contact : jetons fictifs, inutilisables.
  const accounts = [
    ['Définir votre premier mot de passe', passwordMail(`${config.frontOrigin}/#/definir-mot-de-passe?token=apercu`, true, logo)],
    ['Réinitialiser votre mot de passe', passwordMail(`${config.frontOrigin}/#/reinitialiser-mot-de-passe?token=apercu`, false, logo)],
    ['Activer votre compte', invitationMail(`${config.apiOrigin}/api/v1/auth/link/invitation#token=apercu`, { firstName: 'Camille' }, logo)],
    ['Confirmer votre nouvelle adresse', emailChangeMail(`${config.apiOrigin}/api/v1/auth/link/email-change#token=apercu`, logo)],
  ] as const;
  for (const [subject, content] of accounts) await mail.sendText(recipient, `[Aperçu] ${subject}`, content.text, content.html);
  const reply = 'Bonjour Camille,\n\nMerci pour votre message. La sortie au lac aura bien lieu samedi,\nrendez-vous à 9 h sur le parking.\n\nBien cordialement,\nL’équipe du CAPSC';
  await mail.sendText(recipient, '[Aperçu] Re: Sortie au lac', reply, contactReplyHtml(reply, logo));
  const confirmation = confirmationMail(`${config.frontOrigin}/#/newsletter/confirmer?token=apercu`, logo);
  await mail.sendText(recipient, `[Aperçu] ${confirmation.subject}`, confirmation.text, confirmation.html);
  const variants = [
    ['avec image', withImage],
    // Sans article dépourvu d'image, la même annonce est rendue sans son image (même modèle).
    ['sans image', withoutImage ?? { ...base, image: undefined }],
  ] as const;
  for (const [label, announcement] of variants) {
    if (!announcement) continue;
    const content = announcementMail(announcement);
    await mail.sendText(recipient, `[Aperçu ${label}] ${content.subject}`, preview(content.text), preview(content.html));
  }
  console.log(`Aperçus envoyés à ${recipient} : comptes, contact, confirmation${withImage ? ', annonce avec image' : ''}, annonce sans image.`);
} catch (error) {
  console.error(error instanceof UsageError ? error.message : `Aperçu impossible (${(error as Error)?.name ?? 'erreur'}).`);
  process.exitCode = 1;
} finally {
  await prisma?.$disconnect();
}
