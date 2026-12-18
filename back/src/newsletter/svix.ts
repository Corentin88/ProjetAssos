import { createHmac, timingSafeEqual } from 'node:crypto';

/** Écart toléré entre l'horodatage signé et l'horloge du serveur (protection contre le rejeu). */
export const webhookToleranceSeconds = 5 * 60;

export type SvixHeaders = { id?: string; timestamp?: string; signature?: string };

/**
 * Vérification d'une signature de webhook Resend (format Svix) :
 * HMAC-SHA256 de `${id}.${timestamp}.${corps brut}` avec la clé décodée après « whsec_ ».
 * Plusieurs signatures « v1,<base64> » peuvent être présentes (rotation de secret).
 * Comparaison en temps constant ; horodatage hors tolérance refusé.
 */
export function verifySvixSignature(secret: string, headers: SvixHeaders, rawBody: Buffer, now = Date.now()) {
  const { id, timestamp, signature } = headers;
  if (!id || !timestamp || !signature || !/^\d{1,12}$/.test(timestamp) || id.length > 100) return false;
  if (Math.abs(now / 1000 - Number(timestamp)) > webhookToleranceSeconds) return false;
  if (!secret.startsWith('whsec_')) return false;
  const key = Buffer.from(secret.slice('whsec_'.length), 'base64');
  if (!key.length) return false;
  const expected = createHmac('sha256', key)
    .update(`${id}.${timestamp}.`)
    .update(rawBody)
    .digest();
  return signature.split(' ').some((candidate) => {
    const [version, value] = candidate.split(',', 2);
    if (version !== 'v1' || !value) return false;
    const received = Buffer.from(value, 'base64');
    return received.length === expected.length && timingSafeEqual(received, expected);
  });
}
