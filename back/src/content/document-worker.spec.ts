import { Duplex } from 'node:stream';
import { ServiceUnavailableException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentPageLimitError, DocumentRejectedError, documentPreviewMaxBytes } from './document-input.js';
import { inspectDocument } from './document-worker.js';

const worker = vi.hoisted(() => ({ connect: vi.fn(), socketPath: '/run/document-worker/validation.sock' as string | undefined }));
vi.mock('node:net', () => ({ connect: worker.connect }));
vi.mock('../config/runtime.module.js', () => ({ get documentWorkerSocket() { return worker.socketPath; } }));

const original = Buffer.from('document synthétique');

function reply(status: number, body = Buffer.alloc(0), length = body.length) {
  const header = Buffer.alloc(9);
  header.write('PD01');
  header[4] = status;
  header.writeUInt32BE(length, 5);
  return Buffer.concat([header, body]);
}

describe('Client du worker documentaire', () => {
  let socket: Duplex;
  let chunks: Buffer[];

  beforeEach(() => {
    chunks = [];
    socket = new Duplex({
      read() {},
      write(chunk: Buffer, _encoding, callback) {
        chunks.push(chunk);
        callback();
      },
    });
    worker.socketPath = '/run/document-worker/validation.sock';
    worker.connect.mockReset().mockReturnValue(socket);
  });

  afterEach(() => {
    socket.destroy();
    vi.useRealTimers();
  });

  it.each([false, true])('échange une trame valide avec le worker (conversion : %s)', async convert => {
    const body = convert ? Buffer.from('%PDF-1.7') : Buffer.alloc(0);
    const response = reply(0, body);
    const pending = inspectDocument(original, 'rtf', convert);
    socket.push(response.subarray(0, 3));
    socket.push(response.subarray(3));
    socket.push(null);
    await expect(pending).resolves.toEqual(body);
    const request = Buffer.concat(chunks);
    expect(worker.connect).toHaveBeenCalledWith({ path: worker.socketPath, allowHalfOpen: true });
    expect(request.subarray(0, 9)).toEqual(Buffer.from([0x50, 0x44, 0x30, 0x31, convert ? 2 : 1, 0x72, 0x74, 0x66, 0]));
    expect(request.readUInt32BE(9)).toBe(original.length);
    expect(request.subarray(13)).toEqual(original);
    expect(socket.destroyed).toBe(true);
  });

  it('transmet le refus métier du worker avec le motif reconnu', async () => {
    const pending = inspectDocument(original, 'rtf');
    socket.push(reply(1, Buffer.from([3])));
    socket.push(null);
    await expect(pending).rejects.toBeInstanceOf(DocumentRejectedError);
    await expect(pending).rejects.toThrow('protégé par mot de passe');
    expect(socket.destroyed).toBe(true);
  });

  it('traduit le dépassement de 200 pages en refus 422 distinct des refus de sécurité', async () => {
    const pending = inspectDocument(original, 'odt', true);
    socket.push(reply(1, Buffer.from([7])));
    socket.push(null);
    await expect(pending).rejects.toBeInstanceOf(DocumentPageLimitError);
    await expect(pending).rejects.toMatchObject({
      status: 422,
      message: 'Ce document dépasse la limite autorisée de 200 pages. Veuillez le raccourcir ou le diviser en plusieurs documents.',
    });
    expect(socket.destroyed).toBe(true);
  });

  it.each([[1, 'corrompu'], [6, 'dépasse les limites'], [9, 'structure du document']] as const)(
    'conserve les autres motifs de refus en 415 (motif %i)', async (reason, message) => {
      const pending = inspectDocument(original, 'docx');
      socket.push(reply(1, Buffer.from([reason])));
      socket.push(null);
      const error = await pending.catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(DocumentRejectedError);
      expect(error).not.toBeInstanceOf(DocumentPageLimitError);
      expect(error).toMatchObject({ status: 415 });
      expect((error as Error).message).toContain(message);
    });

  it.each([
    ['identifiant invalide', Buffer.alloc(9)],
    ['en-tête tronqué', reply(0).subarray(0, 7)],
    ['corps tronqué', reply(0, Buffer.from('PDF'), 4)],
    ['taille annoncée excessive', reply(0, Buffer.alloc(0), documentPreviewMaxBytes + 1)],
    ['octets excédentaires', reply(0, Buffer.from('PDF'), 2)],
    ['statut inconnu', reply(3)],
    ['PDF absent', reply(0)],
    ['worker indisponible', reply(2)],
  ])('refuse la réponse incohérente : %s', async (_label, response) => {
    const pending = inspectDocument(original, 'rtf', true);
    socket.push(response);
    socket.push(null);
    await expect(pending).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(socket.destroyed).toBe(true);
  });

  it('refuse la demande sans ouvrir de connexion si le worker est désactivé', async () => {
    worker.socketPath = undefined;
    await expect(inspectDocument(original, 'rtf')).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(worker.connect).not.toHaveBeenCalled();
  });

  it.each([undefined, new Error('Connexion interrompue')])('ferme la connexion interrompue (%s)', async error => {
    const pending = inspectDocument(original, 'rtf');
    socket.destroy(error);
    await expect(pending).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(socket.destroyed).toBe(true);
  });

  it.each([[false, 18_000], [true, 52_000]] as const)('borne l’attente et nettoie le délai (conversion : %s)', async (convert, delay) => {
    vi.useFakeTimers();
    const pending = inspectDocument(original, 'rtf', convert);
    const failure = expect(pending).rejects.toBeInstanceOf(ServiceUnavailableException);
    // Une trame complète sans fin de flux doit respecter le même délai qu’un worker silencieux.
    if (convert) socket.push(reply(0, Buffer.from('%PDF-1.7')));
    await vi.advanceTimersByTimeAsync(delay - 1);
    expect(socket.destroyed).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await failure;
    expect(socket.destroyed).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});
