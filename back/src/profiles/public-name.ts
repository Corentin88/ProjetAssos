import type { ArticleSignature, PublicNameFormat, User } from '../../generated/prisma/client.js';
import { associationName } from '../community/association-identity.js';

export function effectivePublicNameFormat(format: PublicNameFormat, user: Pick<User, 'role' | 'status'>) {
  return format === 'ADMIN' && (user.role !== 'ADMIN' || user.status !== 'ACTIVE') ? 'INITIAL' : format;
}

export function formatPublicName(
  profile: { firstName: string; lastName: string } | null | undefined,
  format: PublicNameFormat,
) {
  if (!profile) return 'Utilisateur supprimé';
  if (format === 'ADMIN') return 'Admin';
  if (format === 'FULL') return `${profile.firstName} ${profile.lastName}`;
  const initial = Array.from(profile.lastName.trim())[0];
  return initial ? `${profile.firstName} ${initial}.` : profile.firstName;
}

/**
 * Signature publique d'une version d'article. La signature institutionnelle ne dépend d'aucun profil :
 * elle reste « CAPSC d'Arches » même après la suppression du compte du rédacteur. Les autres
 * signatures reprennent le format de nom du profil (« Utilisateur supprimé » sans profil).
 */
export function articleSignatureLabel(
  profile: { firstName: string; lastName: string } | null | undefined,
  signature: ArticleSignature,
) {
  return signature === 'ASSOCIATION' ? associationName : formatPublicName(profile, signature);
}
