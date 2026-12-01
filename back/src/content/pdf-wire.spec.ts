import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { frame, frameSize, operation, parseFrame, PdfFrameReader } from './pdf-wire.js';

describe('Trames du convertisseur PDF', () => {
  it('lit un en-tête fragmenté et conserve les octets suivants', async () => {
    const header = frame(operation.page, 2, 3);
    const input = new PdfFrameReader(Readable.from([
      header.subarray(0, 1), header.subarray(1, 9), Buffer.concat([header.subarray(9), Buffer.from('PDF')]),
    ]));
    expect(parseFrame(await input.bytes(frameSize))).toEqual({ code: operation.page, page: 2, length: 3 });
    expect((await input.bytes(3)).toString()).toBe('PDF');
    expect(await input.atEnd()).toBe(true);
  });

  it('détecte un flux tronqué et un flux excédentaire', async () => {
    const input = new PdfFrameReader(Readable.from([Buffer.from('PDF')]));
    await expect(input.bytes(4)).rejects.toThrow('tronquée');
    const excess = new PdfFrameReader(Readable.from([Buffer.from('PDF!')]));
    await excess.bytes(3);
    expect(await excess.atEnd()).toBe(false);
  });

  it('rejette une version inconnue et les octets réservés non nuls', () => {
    const header = frame(operation.info, 0, 1);
    header[7] = 1;
    expect(() => parseFrame(header)).toThrow();
    header[7] = 0;
    header[3] = 50;
    expect(() => parseFrame(header)).toThrow();
  });
});
