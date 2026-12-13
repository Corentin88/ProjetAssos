import { execFile } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { chmod, lstat, mkdtemp, rm, unlink } from 'node:fs/promises';
import { connect, createServer } from 'node:net';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import {
  PdfFrameReader, frame, frameSize, maxPage, maxPdfBytes, maxPngBytes,
  operation, parseFrame, renderDimension, requestTimeoutMs, socketPath, status,
} from './pdf-wire.ts';

const exec = promisify(execFile);
const maxActive = 2;
const maxWaiting = 16;
// Connexions excédentaires admises seulement pour recevoir la trame « unavailable » (12 octets), puis fermées.
// Au-delà de maxActive + maxWaiting + maxRefusing, Node ferme la connexion sans réponse : protection absolue.
const maxRefusing = 4;
const refusalLingerMs = 1000;
const waiting = [];
const connections = new Set();
let active = 0;
let stopping = false;

async function poppler(tool, args, maxBuffer, directory, signal) {
  const { stdout } = await exec('/usr/bin/prlimit', [
    '--as=536870912', '--cpu=6', '--nofile=64', '--core=0', '--fsize=0', '--', tool, ...args,
  ], {
    cwd: directory, env: { LANG: 'C', LC_ALL: 'C' }, encoding: 'buffer',
    maxBuffer, timeout: 8000, signal, killSignal: 'SIGKILL',
  });
  return stdout;
}

async function convert(code, page, path, directory, signal) {
  const info = (await poppler('/usr/bin/pdfinfo', [path], 64 * 1024, directory, signal)).toString('utf8');
  const count = Number(/^Pages:\s+(\d+)\s*$/m.exec(info)?.[1]);
  if (!Number.isSafeInteger(count) || count < 1 || count > 0xffffffff || !/^Encrypted:\s+no\s*$/m.test(info))
    return [status.unreadable];
  if (code !== operation.preview && count > maxPage) return [status.tooManyPages];
  if (code === operation.info) {
    const data = Buffer.alloc(4);
    data.writeUInt32BE(count);
    return [status.ok, data];
  }
  if (page > count) return [status.missingPage];
  const number = String(page);
  const dimension = String(renderDimension[code]);
  const png = await poppler('/usr/bin/pdftocairo',
    ['-png', '-singlefile', '-f', number, '-l', number, '-scale-to', dimension, path, '-'],
    maxPngBytes, directory, signal);
  return [status.ok, png];
}

function respond(socket, code, data = Buffer.alloc(0)) {
  if (socket.destroyed) return Promise.resolve();
  return new Promise(resolve => {
    socket.once('close', resolve);
    socket.write(frame(code, 0, data.length));
    socket.end(data, () => {
      socket.destroy();
      resolve();
    });
  });
}

// Refus d'une connexion excédentaire. Détruire aussitôt une connexion dont la requête n'est pas lue fait échouer
// l'écriture du client (EPIPE), qui peut perdre la trame avant de la lire. La trame part donc immédiatement,
// puis la requête est lue et ignorée jusqu'à la fermeture par le client, pendant refusalLingerMs au plus.
function refuse(socket) {
  const timer = setTimeout(() => socket.destroy(), refusalLingerMs);
  socket.once('close', () => clearTimeout(timer));
  socket.resume();
  socket.end(frame(status.unavailable, 0, 0));
}

async function handle(socket, controller) {
  const { signal } = controller;
  let directory;
  let result = [status.invalid];
  try {
    const reader = new PdfFrameReader(socket);
    const { code, page, length } = parseFrame(await reader.bytes(frameSize));
    const validPage = (code === operation.info && page === 0) ||
      ((code === operation.page || code === operation.hd) && page >= 1 && page <= maxPage) ||
      (code === operation.preview && page === 1);
    if (!validPage || length < 1 || length > maxPdfBytes) return await respond(socket, status.invalid);

    directory = await mkdtemp('/tmp/pdf-');
    const path = join(directory, 'source.pdf');
    await pipeline(reader.chunks(length), createWriteStream(path, { flags: 'wx', mode: 0o600 }), { signal });

    // Une connexion transporte une seule requête. Un octet en plus ou une fin de flux annule le travail.
    void reader.atEnd().then(() => socket.destroy(), () => socket.destroy());
    try {
      result = await convert(code, page, path, directory, signal);
    } catch (error) {
      result = [['ENOENT', 'EACCES', 126, 127].includes(error.code)
        ? status.unavailable : status.invalid];
    }
  } catch {
    if (directory && !signal.aborted) result = [status.unavailable];
  } finally {
    if (directory) await rm(directory, { recursive: true, force: true });
  }
  if (!signal.aborted) await respond(socket, ...result);
}

function startWaiting() {
  while (!stopping && active < maxActive && waiting.length) {
    const { socket, controller } = waiting.shift();
    if (socket.destroyed) continue;
    active++;
    void handle(socket, controller).catch(() => socket.destroy()).finally(() => {
      active--;
      startWaiting();
    });
  }
}

const server = createServer(socket => {
  socket.on('error', () => socket.destroy());
  if (stopping || waiting.length >= maxWaiting) {
    refuse(socket);
    return;
  }
  const controller = new AbortController();
  const pending = { socket, controller };
  const deadline = setTimeout(() => socket.destroy(), requestTimeoutMs);
  connections.add(socket);
  socket.once('close', () => {
    clearTimeout(deadline);
    controller.abort();
    connections.delete(socket);
    const index = waiting.indexOf(pending);
    if (index !== -1) waiting.splice(index, 1);
  });
  waiting.push(pending);
  startWaiting();
});
server.maxConnections = maxActive + maxWaiting + maxRefusing;

async function clearStaleSocket() {
  const existing = await lstat(socketPath).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!existing) return;
  if (!existing.isSocket() || existing.uid !== process.getuid() || existing.gid !== process.getgid())
    throw new Error('Fichier inattendu à l’emplacement du socket PDF.');
  await new Promise((resolve, reject) => {
    const probe = connect(socketPath);
    probe.setTimeout(500, () => probe.destroy(new Error('Le socket PDF ne répond pas.')));
    probe.once('connect', () => {
      probe.destroy();
      reject(new Error('Le socket PDF est déjà utilisé.'));
    });
    probe.once('error', error => error.code === 'ECONNREFUSED' ? resolve() : reject(error));
  });
  await unlink(socketPath);
}

function stop() {
  if (stopping) return;
  stopping = true;
  server.close();
  for (const socket of connections) socket.destroy();
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);

await clearStaleSocket();
// Le masque du socket est temporaire. Les répertoires de travail doivent garder le droit de traversée.
process.umask(0o117);
try {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(socketPath, resolve);
  });
} finally {
  process.umask(0o077);
}
await chmod(socketPath, 0o660);
