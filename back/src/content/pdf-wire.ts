import type { Readable } from 'node:stream';

export const socketPath = '/run/pdf-worker/render.sock';
export const requestTimeoutMs = 23_000;
export const frameSize = 12;
export const maxPdfBytes = 50 * 1024 * 1024;
export const maxPngBytes = 8 * 1024 * 1024;
export const maxPage = 200;
export const operation = { info: 1, page: 2, preview: 3, hd: 4 } as const;
// Plus grand côté des images produites : la haute définition sert uniquement au zoom du lecteur agrandi.
export const renderDimension = { [operation.page]: 1800, [operation.preview]: 1440, [operation.hd]: 3000 } as const;
export const status = { ok: 0, invalid: 1, unreadable: 2, tooManyPages: 3, missingPage: 4, unavailable: 5 } as const;
const magic = Buffer.from('PA01');

/**
 * Trame d'en-tête du protocole API <-> pdf-worker (socket Unix), 12 octets :
 *   0-3  « PA01 » (identifiant et version du protocole)
 *   4    code d'opération (requête) ou statut (réponse)
 *   5    numéro de page (1 à maxPage), 0 si sans objet
 *   6-7  réservés, toujours 0 (contrôlés à la lecture)
 *   8-11 longueur des données qui suivent, entier non signé big-endian
 * Les plafonds maxPdfBytes et maxPngBytes bornent la mémoire des deux côtés, quelle que soit la configuration.
 */
export function frame(code: number, page: number, length: number) {
  const header = Buffer.alloc(frameSize);
  magic.copy(header);
  header[4] = code;
  header[5] = page;
  header.writeUInt32BE(length, 8);
  return header;
}

export function parseFrame(header: Buffer) {
  if (header.length !== frameSize || !header.subarray(0, 4).equals(magic) || header.readUInt16BE(6) !== 0)
    throw new Error('Trame PDF invalide.');
  return { code: header[4], page: header[5], length: header.readUInt32BE(8) };
}

// Une lecture peut contenir une fraction d’en-tête ou plusieurs segments à la fois.
export class PdfFrameReader {
  private readonly input: AsyncIterator<Buffer>;
  private remainder: Buffer = Buffer.alloc(0);

  constructor(stream: Readable) {
    this.input = stream.iterator({ destroyOnReturn: false });
  }

  async *chunks(length: number) {
    while (length > 0) {
      if (this.remainder.length === 0) {
        const next = await this.input.next();
        if (next.done) throw new Error('Trame PDF tronquée.');
        this.remainder = next.value;
      }
      const count = Math.min(length, this.remainder.length);
      const chunk = this.remainder.subarray(0, count);
      this.remainder = this.remainder.subarray(count);
      length -= count;
      yield chunk;
    }
  }

  async bytes(length: number) {
    const data = Buffer.alloc(length);
    let offset = 0;
    for await (const chunk of this.chunks(length)) {
      chunk.copy(data, offset);
      offset += chunk.length;
    }
    return data;
  }

  async atEnd() {
    return this.remainder.length === 0 && !!(await this.input.next()).done;
  }
}
