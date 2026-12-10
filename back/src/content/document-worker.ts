import { connect } from 'node:net';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { ServiceUnavailableException } from '@nestjs/common';
import { DocumentPageLimitError, DocumentRejectedError, documentPreviewMaxBytes } from './document-input.js';
import type { DocumentExtension } from './document-input.js';
import { PdfFrameReader } from './pdf-wire.js';
import { documentWorkerSocket } from '../config/runtime.module.js';

// Motifs de refus envoyés par le worker (codes de document-worker/validation.py), en termes non techniques.
const refusals: Record<number, string> = {
  1: 'Le document est corrompu ou incomplet. Ouvrez-le puis enregistrez-en une nouvelle copie.',
  2: 'La structure du document n’est pas reconnue pour ce format. Vérifiez que l’extension correspond au contenu.',
  3: 'Le document est protégé par mot de passe. Retirez la protection puis importez-le à nouveau.',
  4: 'Le document contient un contenu actif interdit : macro, script, liaison externe ou formule dynamique.',
  5: 'Le document contient un élément incorporé non pris en charge (objet OLE, fichier joint ou format d’image inhabituel).',
  6: 'Le contenu décompressé du document dépasse les limites autorisées.',
};
// Motif 7 (validation.PAGES) : aperçu de plus de 200 pages, refus métier distinct des motifs de sécurité.
const pageLimit = 7;

/**
 * Analyse (et, si `convert`, conversion en PDF d'aperçu) d'un document bureautique par le worker isolé.
 *
 * Le worker s'exécute dans un conteneur séparé, sans réseau, joint par une socket Unix : un document
 * malveillant n'est jamais ouvert par l'API. Protocole binaire minimal, une requête par connexion :
 * - requête : `PD01`, mode (1 analyse, 2 conversion), extension sur 4 octets, longueur (uint32), contenu ;
 * - réponse : `PD01`, statut (0 succès, 1 refus avec un octet de motif, 2 erreur), longueur, données.
 * Toute réponse inattendue, tout dépassement de délai ou de taille devient « indisponible » (503) :
 * l'API ne fait jamais confiance au worker au-delà de ce contrat.
 */
export async function inspectDocument(data: Buffer, extension: DocumentExtension, convert = false) {
  const unavailable = () => new ServiceUnavailableException('Le traitement documentaire est indisponible.');
  if (!documentWorkerSocket) throw unavailable();
  const socket = connect({ path: documentWorkerSocket, allowHalfOpen: true });
  const deadline = setTimeout(() => socket.destroy(new Error('Délai de traitement dépassé.')), convert ? 52_000 : 18_000);
  const header = Buffer.alloc(13);
  header.write('PD01');
  header[4] = convert ? 2 : 1;
  header.write(extension, 5);
  header.writeUInt32BE(data.length, 9);
  try {
    const reader = new PdfFrameReader(socket);
    const receive = async () => {
      const reply = await reader.bytes(9);
      const status = reply[4];
      const length = reply.readUInt32BE(5);
      // Un refus porte un octet de motif, une conversion réussie le PDF ; toute autre réponse est vide.
      const expectedLength = status === 1 ? length === 1 : status === 0 && convert ? length > 0 : length === 0;
      if (reply.toString('ascii', 0, 4) !== 'PD01' || status > 2 || length > documentPreviewMaxBytes || !expectedLength)
        throw unavailable();
      const result = await reader.bytes(length);
      if (!(await reader.atEnd())) throw unavailable();
      if (status === 1 && result[0] === pageLimit) throw new DocumentPageLimitError();
      if (status === 1) throw new DocumentRejectedError(refusals[result[0]] ?? refusals[2]);
      if (status !== 0) throw unavailable();
      return result;
    };
    const [result] = await Promise.all([receive(), pipeline(Readable.from([header, data]), socket, { end: false })]);
    return result;
  } catch (error) {
    if (error instanceof DocumentRejectedError) throw error;
    throw unavailable();
  } finally {
    clearTimeout(deadline);
    socket.destroy();
  }
}
