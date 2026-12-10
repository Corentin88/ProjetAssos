import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pdfPageCount, renderPdfPage } from './pdf-render.js';
import { frame, frameSize, maxPngBytes, operation, parseFrame, PdfFrameReader, status } from './pdf-wire.js';

describe('Client du convertisseur PDF', () => {
  let directory: string;
  let input: string;
  let server: Server | undefined;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'projetassos-pdf-'));
    input = join(directory, 'fixture.pdf');
    await writeFile(input, 'PDF de test');
    const socket = process.platform === 'win32'
      ? `\\\\.\\pipe\\projetassos-pdf-${randomUUID()}`
      : join(directory, 'render.sock');
    vi.stubEnv('PDF_WORKER_SOCKET', socket);
  });

  afterEach(async () => {
    if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
    server = undefined;
    vi.unstubAllEnvs();
    await rm(directory, { recursive: true, force: true });
  });

  async function reply(response: Buffer) {
    server = createServer(async socket => {
      const reader = new PdfFrameReader(socket);
      const { length } = parseFrame(await reader.bytes(frameSize));
      await reader.bytes(length);
      socket.end(response);
    });
    await new Promise<void>((resolve, reject) => {
      server!.once('error', reject);
      server!.listen(process.env.PDF_WORKER_SOCKET!, resolve);
    });
  }

  it('retourne 503 quand le convertisseur est arrêté', async () => {
    await expect(pdfPageCount(input)).rejects.toMatchObject({ status: 503 });
  });

  it.each([
    ['unavailable (saturation)', status.unavailable, 503],
    ['invalid', status.invalid, 400],
    ['unreadable', status.unreadable, 400],
    ['tooManyPages', status.tooManyPages, 400],
    ['missingPage', status.missingPage, 404],
  ] as const)('traduit la trame %s du worker en HTTP %i', async (_label, code, httpStatus) => {
    await reply(frame(code, 0, 0));
    await expect(pdfPageCount(input)).rejects.toMatchObject({ status: httpStatus });
  });

  it('contrôle la taille et la structure des réponses', async () => {
    await reply(frame(status.ok, 0, maxPngBytes + 1));
    await expect(renderPdfPage(input, 2)).rejects.toMatchObject({ status: 503 });
  });

  it('refuse une image tronquée même avec un en-tête PNG', async () => {
    const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: 'white' } }).png().toBuffer();
    const truncated = png.subarray(0, 33);
    await reply(Buffer.concat([frame(status.ok, 0, truncated.length), truncated]));
    await expect(renderPdfPage(input, 1, 'preview')).rejects.toMatchObject({ status: 503 });
  });

  it('décodage et réencodage du PNG sans octets annexes', async () => {
    const png = await sharp({ create: { width: 2, height: 3, channels: 3, background: 'white' } }).png().toBuffer();
    const data = Buffer.concat([png, Buffer.from('Annexe de recette')]);
    await reply(Buffer.concat([frame(status.ok, 0, data.length), data]));
    const result = await renderPdfPage(input, 1, 'preview');
    expect(result.includes(Buffer.from('Annexe de recette'))).toBe(false);
    expect(await sharp(result).metadata()).toMatchObject({ width: 2, height: 3, format: 'png' });
  });

  it('produit pour la consultation un WebP sans perte aux pixels identiques au PNG du worker', async () => {
    const pixels = Buffer.from(Array.from({ length: 4 * 3 * 3 }, (_, index) => (index * 37) % 256));
    const png = await sharp(pixels, { raw: { width: 4, height: 3, channels: 3 } }).png().toBuffer();
    await reply(Buffer.concat([frame(status.ok, 0, png.length), png]));
    const result = await renderPdfPage(input, 1, 'page', 'webp');
    expect(await sharp(result).metadata()).toMatchObject({ width: 4, height: 3, format: 'webp' });
    expect(await sharp(result).removeAlpha().raw().toBuffer()).toEqual(pixels);
  });

  it('demande la haute définition du zoom et borne sa dimension à 3000 pixels (arrondi compris)', async () => {
    const codes: number[] = [];
    const respond = (width: number) => async () => {
      const png = await sharp({ create: { width, height: 2, channels: 3, background: 'white' } }).png().toBuffer();
      if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
      server = createServer(async socket => {
        const reader = new PdfFrameReader(socket);
        const { code, length } = parseFrame(await reader.bytes(frameSize));
        codes.push(code);
        await reader.bytes(length);
        socket.end(Buffer.concat([frame(status.ok, 0, png.length), png]));
      });
      await new Promise<void>(resolve => server!.listen(process.env.PDF_WORKER_SOCKET!, resolve));
    };
    await respond(3001)();
    expect(await sharp(await renderPdfPage(input, 3, 'hd')).metadata()).toMatchObject({ width: 3001 });
    await expect(renderPdfPage(input, 3, 'page')).rejects.toMatchObject({ status: 503 });
    await respond(3002)();
    await expect(renderPdfPage(input, 3, 'hd')).rejects.toMatchObject({ status: 503 });
    expect(codes).toEqual([operation.hd, operation.page, operation.hd]);
  });

  it('valide les paramètres avant ouverture et distingue une page absente', async () => {
    await expect(renderPdfPage(input, 201)).rejects.toMatchObject({ status: 404 });
    await reply(frame(status.missingPage, 0, 0));
    await expect(renderPdfPage(input, 2)).rejects.toMatchObject({ status: 404 });
  });
});
