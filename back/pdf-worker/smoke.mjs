// Recette réelle du pdf-worker : exécutée dans le conteneur, sur son socket, avec poppler.
// Le script n'est pas copié dans l'image : la CI le transmet sur l'entrée standard de `docker compose exec`.
// Les PDF sont générés ici ; aucun fichier de l'association n'est lu.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { connect } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { crc32, inflateSync } from 'node:zlib';
import {
  frame, frameSize, maxPage, maxPdfBytes, operation, parseFrame, renderDimension, requestTimeoutMs, socketPath, status,
} from './pdf-wire.ts';

// Doivent rester alignés sur worker.mjs (constantes non exportées).
const maxActive = 2;
const maxWaiting = 16;
const maxRefusing = 4;
const refusalLingerMs = 1000;
const statusName = Object.fromEntries(Object.entries(status).map(([name, code]) => [code, name]));
const started = performance.now();
let checks = 0;
let pidsPeak = 0;

function step(label) {
  checks++;
  samplePids();
  console.log(`ok - ${label}`);
}

function samplePids() {
  try {
    pidsPeak = Math.max(pidsPeak, Number(readFileSync('/sys/fs/cgroup/pids.current', 'utf8')));
  } catch { /* cgroup v1 : mesure indisponible */ }
}

// Remplissage du mot de passe défini par la norme PDF (chiffrement standard, révision 2).
const passwordPadding = Buffer.from('28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a', 'hex');

function rc4(key, data) {
  const state = Array.from({ length: 256 }, (_, index) => index);
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + state[i] + key[i % key.length]) & 0xff;
    [state[i], state[j]] = [state[j], state[i]];
  }
  const output = Buffer.alloc(data.length);
  for (let n = 0, i = 0, j = 0; n < data.length; n++) {
    i = (i + 1) & 0xff;
    j = (j + state[i]) & 0xff;
    [state[i], state[j]] = [state[j], state[i]];
    output[n] = data[n] ^ state[(state[i] + state[j]) & 0xff];
  }
  return output;
}

/** Dictionnaire /Encrypt RC4 40 bits ouvrable sans mot de passe : poppler le lit et le déclare chiffré. */
function encryption() {
  const owner = Buffer.alloc(32, 0x41);
  const id = Buffer.alloc(16, 0x42);
  const permissions = Buffer.alloc(4);
  permissions.writeInt32LE(-4);
  const key = createHash('md5').update(Buffer.concat([passwordPadding, owner, permissions, id])).digest().subarray(0, 5);
  const user = rc4(key, passwordPadding);
  return {
    dictionary: `<< /Filter /Standard /V 1 /R 2 /O <${owner.toString('hex')}> /U <${user.toString('hex')}> /P -4 >>`,
    id: `[<${id.toString('hex')}> <${id.toString('hex')}>]`,
  };
}

/** PDF minimal : chaque page est remplie d'une couleur unie pour vérifier la page réellement rendue. */
function makePdf(pages, { encrypted = false } = {}) {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', ''];
  const kids = [];
  for (const { width, height, color } of pages) {
    const content = `${color.join(' ')} rg 0 0 ${width} ${height} re f\n`;
    objects.push(`<< /Length ${content.length} >>\nstream\n${content}endstream`);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Contents ${objects.length} 0 R >>`);
    kids.push(`${objects.length} 0 R`);
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pages.length} >>`;
  // Seul pdfinfo lit ce fichier (opération info) : les flux restent en clair.
  const security = encrypted ? encryption() : null;
  if (security) objects.push(security.dictionary);
  let body = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = body.length;
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  body += offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  const trailer = security ? ` /Encrypt ${objects.length} 0 R /ID ${security.id}` : '';
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R${trailer} >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

/** Décode entièrement un PNG RVB(A) 8 bits : CRC des segments, filtres de lignes, pixel central. */
function decodePng(png) {
  assert.ok(png.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), 'signature PNG');
  let offset = 8;
  let header;
  const data = [];
  let ended = false;
  while (offset < png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.toString('ascii', offset + 4, offset + 8);
    const chunk = png.subarray(offset + 8, offset + 8 + length);
    assert.equal(png.readUInt32BE(offset + 8 + length), crc32(png.subarray(offset + 4, offset + 8 + length)), `CRC ${type}`);
    if (type === 'IHDR') header = {
      width: chunk.readUInt32BE(0), height: chunk.readUInt32BE(4), depth: chunk[8], colorType: chunk[9], interlace: chunk[12],
    };
    if (type === 'IDAT') data.push(chunk);
    offset += 12 + length;
    if (type === 'IEND') {
      ended = true;
      break;
    }
  }
  assert.ok(header && ended && offset === png.length, 'structure PNG complète, sans octet après IEND');
  assert.equal(header.depth, 8);
  assert.equal(header.interlace, 0);
  const channels = { 2: 3, 6: 4 }[header.colorType];
  assert.ok(channels, `type de couleur ${header.colorType}`);
  const raw = inflateSync(Buffer.concat(data));
  const stride = header.width * channels;
  assert.equal(raw.length, header.height * (stride + 1), 'taille des données décompressées');
  const pixels = Buffer.alloc(header.height * stride);
  for (let y = 0; y < header.height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? pixels[y * stride + x - channels] : 0;
      const up = y > 0 ? pixels[(y - 1) * stride + x] : 0;
      const corner = x >= channels && y > 0 ? pixels[(y - 1) * stride + x - channels] : 0;
      const estimate = left + up - corner;
      const [a, b, c] = [Math.abs(estimate - left), Math.abs(estimate - up), Math.abs(estimate - corner)];
      const predictor = [0, left, up, (left + up) >> 1, a <= b && a <= c ? left : b <= c ? up : corner][filter];
      assert.notEqual(predictor, undefined, `filtre PNG ${filter}`);
      pixels[y * stride + x] = (line[x] + predictor) & 0xff;
    }
  }
  const center = (Math.floor(header.height / 2) * header.width + Math.floor(header.width / 2)) * channels;
  return { ...header, center: [...pixels.subarray(center, center + 3)] };
}

/**
 * Envoie une requête brute et lit tout jusqu'à la fermeture.
 * Le côté émission reste ouvert, comme dans le client de l'API : sa fermeture vaut annulation pour le worker.
 */
function exchange(chunks, { closeAfterSend = false, timeoutMs = 30_000 } = {}) {
  return new Promise((resolve, reject) => {
    const socket = connect({ path: socketPath, allowHalfOpen: true });
    const received = [];
    const begin = performance.now();
    let error = null;
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error(`Aucune fin de connexion après ${timeoutMs} ms.`));
    }, timeoutMs);
    socket.on('data', chunk => received.push(chunk));
    socket.on('end', () => socket.destroy());
    socket.on('error', cause => { error = cause.code ?? cause.message; });
    socket.on('close', () => {
      clearTimeout(timer);
      resolve({ data: Buffer.concat(received), error, seconds: (performance.now() - begin) / 1000 });
    });
    socket.once('connect', () => {
      for (const chunk of chunks) socket.write(chunk);
      if (closeAfterSend) socket.destroy();
    });
  });
}

/** Vérifie la trame de réponse : en-tête valide, page 0, longueur exacte et aucun octet excédentaire. */
function reply({ data }) {
  assert.ok(data.length >= frameSize, `réponse absente (${data.length} octet(s))`);
  const header = parseFrame(data.subarray(0, frameSize));
  assert.equal(header.page, 0, 'page de la réponse');
  assert.equal(data.length, frameSize + header.length, 'longueur annoncée de la réponse');
  if (header.code !== status.ok) assert.equal(header.length, 0, 'un refus ne transporte aucune donnée');
  return { code: header.code, data: data.subarray(frameSize) };
}

async function call(code, page, pdf) {
  return reply(await exchange([frame(code, page, pdf.length), pdf]));
}

async function expectStatus(label, code, page, pdf, expected) {
  const result = await call(code, page, pdf);
  assert.equal(statusName[result.code], statusName[expected], label);
  step(`${label} → ${statusName[expected]}`);
}

async function render(code, page, pdf) {
  const result = await call(code, page, pdf);
  assert.equal(statusName[result.code], 'ok');
  return decodePng(result.data);
}

function assertImage(image, { width, height }, dimension, color, label) {
  // pdftocairo ramène le grand côté à la dimension demandée, à un pixel près (arrondi).
  const [expectedWidth, expectedHeight] = width >= height
    ? [dimension, Math.round(dimension * height / width)]
    : [Math.round(dimension * width / height), dimension];
  assert.ok(Math.abs(image.width - expectedWidth) <= 1 && Math.abs(image.height - expectedHeight) <= 1,
    `${label} : ${image.width}x${image.height} au lieu de ${expectedWidth}x${expectedHeight}`);
  assert.ok(image.center.every((value, index) => Math.abs(value - color[index] * 255) <= 8),
    `${label} : couleur centrale ${image.center} au lieu de ${color.map(value => value * 255)}`);
}

function workDirectories() {
  return readdirSync('/tmp').filter(name => name.startsWith('pdf-'));
}

function popplerProcesses() {
  return readdirSync('/proc').filter(pid => /^\d+$/.test(pid)).filter(pid => {
    try {
      return /\/usr\/bin\/(prlimit|pdfinfo|pdftocairo)\0/.test(readFileSync(`/proc/${pid}/cmdline`, 'latin1'));
    } catch {
      return false;
    }
  });
}

/** Le nettoyage suit l'annulation de façon asynchrone : attente bornée, sans délai fixe. */
async function expectClean(label) {
  for (let attempt = 0; attempt < 40; attempt++) {
    if (workDirectories().length === 0 && popplerProcesses().length === 0) return step(`${label} : /tmp vide, aucun processus poppler`);
    await delay(100);
  }
  assert.fail(`${label} : répertoires ${workDirectories()} / processus ${popplerProcesses()}`);
}

const red = [1, 0, 0];
const green = [0, 1, 0];
const blue = [0, 0, 1];
const pageSizes = [
  { width: 200, height: 100, color: red },
  { width: 100, height: 300, color: green },
  { width: 300, height: 300, color: blue },
];
const valid = makePdf(pageSizes);
const tooLong = makePdf(Array.from({ length: maxPage + 1 }, () => ({ width: 100, height: 100, color: blue })));
const empty = makePdf([]);
const encrypted = makePdf(pageSizes, { encrypted: true });

async function conversions() {
  const info = await call(operation.info, 0, valid);
  assert.equal(info.code, status.ok);
  assert.equal(info.data.length, 4);
  assert.equal(info.data.readUInt32BE(0), pageSizes.length);
  step('nombre de pages d’un PDF de 3 pages (uint32 big-endian)');

  for (const [index, size] of pageSizes.entries()) {
    assertImage(await render(operation.page, index + 1, valid), size, renderDimension[operation.page], size.color, `page ${index + 1}`);
  }
  step(`pages 1 à 3 rendues en PNG décodable, grand côté ${renderDimension[operation.page]} px, couleur propre à chaque page`);

  assertImage(await render(operation.preview, 1, valid), pageSizes[0], renderDimension[operation.preview], red, 'aperçu');
  step(`aperçu de la première page, grand côté ${renderDimension[operation.preview]} px`);

  assertImage(await render(operation.hd, 2, valid), pageSizes[1], renderDimension[operation.hd], green, 'haute définition');
  step(`haute définition de la page 2, grand côté ${renderDimension[operation.hd]} px`);
}

async function invalidRequests() {
  const header = frame(operation.info, 0, valid.length);
  const badMagic = Buffer.from(header);
  badMagic.write('PA02', 0, 'ascii');
  const reserved = Buffer.from(header);
  reserved[7] = 1;
  const malformed = {
    'version de protocole inconnue': badMagic,
    'octets réservés non nuls': reserved,
    'opération inconnue': frame(9, 1, valid.length),
    'longueur nulle (fichier vide)': frame(operation.page, 1, 0),
    [`taille annoncée au-delà de maxPdfBytes (${maxPdfBytes + 1} octets)`]: frame(operation.page, 1, maxPdfBytes + 1),
    'page 0 pour un rendu': frame(operation.page, 0, valid.length),
    [`page ${maxPage + 1} pour un rendu`]: frame(operation.hd, maxPage + 1, valid.length),
    'aperçu d’une autre page que la première': frame(operation.preview, 2, valid.length),
    'numéro de page pour le comptage': frame(operation.info, 1, valid.length),
  };
  // Refus dès l'en-tête : aucune donnée n'est envoyée, la réponse arrive sans attendre le PDF.
  for (const [label, request] of Object.entries(malformed)) {
    const result = reply(await exchange([request]));
    assert.equal(statusName[result.code], 'invalid', label);
    step(`requête mal formée, ${label} → invalid`);
  }

  await expectStatus('contenu qui n’est pas un PDF', operation.page, 1, Buffer.from('Compte rendu de réunion\n'.repeat(20)), status.invalid);
  await expectStatus('PDF tronqué (premiers 60 octets)', operation.page, 1, valid.subarray(0, 60), status.invalid);
  const corrupted = Buffer.from(valid);
  corrupted.fill(0x00, 9, corrupted.length - 40);
  await expectStatus('PDF corrompu (objets écrasés)', operation.info, 0, corrupted, status.invalid);
  // pdfinfo échoue sur un arbre de pages vide : le worker le classe comme invalide, pas comme illisible.
  await expectStatus('PDF sans aucune page', operation.info, 0, empty, status.invalid);
  await expectStatus('PDF chiffré (ouvrable sans mot de passe)', operation.info, 0, encrypted, status.unreadable);
  await expectStatus('rendu d’un PDF chiffré', operation.page, 1, encrypted, status.unreadable);
  await expectStatus('page 4 d’un PDF de 3 pages', operation.page, 4, valid, status.missingPage);
  await expectStatus(`comptage d’un PDF de ${maxPage + 1} pages`, operation.info, 0, tooLong, status.tooManyPages);
  await expectStatus(`rendu dans un PDF de ${maxPage + 1} pages`, operation.page, 1, tooLong, status.tooManyPages);
  assertImage(await render(operation.preview, 1, tooLong), { width: 100, height: 100 }, renderDimension[operation.preview], blue, 'aperçu long');
  step(`l’aperçu reste produit pour un PDF de ${maxPage + 1} pages (maxPage ne borne que le lecteur)`);
  await expectClean('après les refus');
}

async function sizeMismatch() {
  // Données plus longues que la taille annoncée : le worker coupe la connexion sans répondre.
  const longer = await exchange([frame(operation.page, 1, valid.length - 10), valid]);
  assert.equal(longer.data.length, 0, 'aucune réponse pour des octets excédentaires');
  step('données plus longues que la taille annoncée → connexion fermée sans réponse');

  // Données plus courtes, puis abandon du client : annulation, rien ne reste dans /tmp.
  const shorter = await exchange([frame(operation.page, 1, valid.length + 100), valid], { closeAfterSend: true });
  assert.equal(shorter.data.length, 0);
  step('données plus courtes que la taille annoncée puis abandon → aucune réponse');

  // Interruption au milieu de l'envoi d'un PDF valide.
  await exchange([frame(operation.hd, 1, valid.length), valid.subarray(0, valid.length >> 1)], { closeAfterSend: true });
  step('interruption au milieu de l’envoi');
  await expectClean('après les interruptions');
}

async function availability() {
  // Requêtes mêlées en parallèle : plus nombreuses que les conversions actives, servies malgré les échecs.
  // Un échantillonnage de /proc vérifie qu'au plus maxActive outils poppler tournent en même temps.
  let busiest = 0;
  const sampler = setInterval(() => { busiest = Math.max(busiest, popplerProcesses().length); }, 2);
  const outcomes = await Promise.all([
    call(operation.page, 1, valid),
    call(operation.page, 1, Buffer.from('pas un PDF')),
    call(operation.info, 0, valid),
    call(operation.page, 1, valid.subarray(0, 60)),
    call(operation.preview, 1, valid),
    call(operation.page, 4, valid),
    call(operation.info, 0, encrypted),
    call(operation.page, 3, valid),
  ]);
  assert.deepEqual(outcomes.map(outcome => statusName[outcome.code]),
    ['ok', 'invalid', 'ok', 'invalid', 'ok', 'missingPage', 'unreadable', 'ok']);
  clearInterval(sampler);
  assert.ok(busiest >= 1 && busiest <= maxActive, `${busiest} processus poppler simultanés`);
  assertImage(decodePng(outcomes[7].data), pageSizes[2], renderDimension[operation.page], blue, 'page 3 après les échecs');
  step(`8 requêtes simultanées, valides et invalides : chacune reçoit sa réponse, au plus ${busiest} conversion(s) simultanée(s)`);

  assertImage(await render(operation.page, 2, valid), pageSizes[1], renderDimension[operation.page], green, 'après échec');
  step('conversion valide réussie juste après un PDF invalide');
}

function openIdle() {
  return new Promise((resolve, reject) => {
    const socket = connect({ path: socketPath, allowHalfOpen: true });
    socket.on('error', () => {});
    socket.once('connect', () => resolve(socket));
    socket.once('close', () => reject(new Error('Connexion inactive fermée trop tôt.')));
  });
}

/** Client qui lit le refus mais ne ferme jamais : il occupe une place de la marge jusqu'à la fermeture forcée. */
function stubbornRefusal() {
  return new Promise((resolve, reject) => {
    const socket = connect({ path: socketPath, allowHalfOpen: true });
    const received = [];
    socket.on('data', chunk => received.push(chunk));
    socket.once('end', () => resolve({ socket, data: Buffer.concat(received) }));
    socket.once('error', reject);
    socket.once('connect', () => socket.write(frame(operation.info, 0, valid.length)));
  });
}

/** Une écriture révèle si le worker a refermé la connexion (EPIPE ou ECONNRESET). */
function closedByPeer(socket) {
  return new Promise(resolve => {
    socket.removeAllListeners('error');
    socket.once('error', error => resolve(error.code));
    socket.once('close', () => resolve('fermée'));
    const probe = Buffer.alloc(64 * 1024);
    socket.write(probe, first => first ? resolve(first.code) : socket.write(probe, second => resolve(second?.code ?? null)));
  });
}

async function saturation() {
  // Connexions ouvertes sans en-tête : 2 occupent les conversions actives, 16 la file d'attente.
  const idle = [];
  for (let index = 0; index < maxActive + maxWaiting; index++) idle.push(await openIdle());
  await delay(300);
  // Requête excédentaire envoyant son PDF, comme le client de l'API : la trame arrive malgré l'envoi en cours.
  for (let index = 0; index < 3; index++) {
    const refused = await exchange([frame(operation.info, 0, valid.length), valid], { timeoutMs: 5000 });
    assert.ok(refused.seconds < 2, 'refus immédiat');
    assert.equal(statusName[reply(refused).code], 'unavailable', `trame unavailable attendue (${refused.error ?? 'sans erreur'})`);
  }
  step(`${maxActive} actives + ${maxWaiting} en attente : chaque requête suivante reçoit la trame unavailable`);

  // Rafale : la répartition dépend de l'ordonnancement, jamais l'issue. Aucune requête n'est acceptée ni bloquée.
  const burst = await Promise.all(Array.from({ length: maxRefusing * 3 }, () =>
    exchange([frame(operation.info, 0, valid.length), valid], { timeoutMs: 5000 })));
  const framed = burst.filter(result => result.data.length);
  for (const result of framed) assert.equal(statusName[reply(result).code], 'unavailable');
  assert.ok(burst.every(result => result.seconds < 3), 'aucune connexion bloquée');
  step(`rafale de ${burst.length} requêtes : ${framed.length} trame(s) unavailable, `
    + `${burst.length - framed.length} fermeture(s) sans réponse, aucune acceptée`);

  // Limite absolue : 4 clients muets occupent la marge de refus ; la connexion suivante est fermée par Node.
  const holders = await Promise.all(Array.from({ length: maxRefusing }, () => stubbornRefusal()));
  for (const holder of holders) assert.equal(statusName[reply(holder).code], 'unavailable');
  const dropped = await exchange([frame(operation.info, 0, valid.length), valid], { timeoutMs: 5000 });
  assert.equal(dropped.data.length, 0, 'connexion au-delà de la limite absolue fermée sans réponse');
  step(`limite absolue de ${maxActive + maxWaiting + maxRefusing} connexions : la suivante est fermée sans réponse (${dropped.error ?? 'fin de flux'})`);
  // Le worker referme lui-même les refus restés ouverts, après refusalLingerMs.
  await delay(refusalLingerMs + 300);
  const outcomes = await Promise.all(holders.map(({ socket }) => closedByPeer(socket)));
  assert.ok(outcomes.every(Boolean), `refus encore ouverts : ${outcomes}`);
  for (const { socket } of holders) socket.destroy();
  step(`refus non fermés par le client : fermés par le worker en moins de ${refusalLingerMs + 300} ms (${[...new Set(outcomes)]})`);
  assert.equal(statusName[reply(await exchange([frame(operation.info, 0, valid.length), valid])).code], 'unavailable');
  step('marge de refus libérée : nouvelle trame unavailable');

  // Les connexions en attente n'ont pas été évincées par les refus.
  assert.ok(idle.every(socket => !socket.destroyed), 'connexions en attente conservées');
  for (const socket of idle) socket.destroy();
  await expectClean('après libération de la file');
  assert.equal((await call(operation.info, 0, valid)).data.readUInt32BE(0), 3);
  step('le worker accepte de nouveau les requêtes après saturation');
}

async function deadline() {
  // En-tête complet, données jamais envoyées : l'échéance globale ferme la connexion et purge /tmp.
  const stalled = exchange([frame(operation.page, 1, valid.length), valid.subarray(0, 10)], { timeoutMs: requestTimeoutMs + 10_000 });
  await delay(500);
  assert.equal(workDirectories().length, 1, 'répertoire de travail créé pour la requête bloquée');
  // Pendant ce temps, la seconde conversion active reste disponible.
  assertImage(await render(operation.page, 3, valid), pageSizes[2], renderDimension[operation.page], blue, 'pendant le blocage');
  step('une requête bloquée n’empêche pas une autre conversion');
  const result = await stalled;
  assert.equal(result.data.length, 0, 'aucune réponse après l’échéance');
  assert.ok(result.seconds >= requestTimeoutMs / 1000 - 1 && result.seconds <= requestTimeoutMs / 1000 + 5,
    `fermeture après ${result.seconds.toFixed(1)} s`);
  step(`requête bloquée fermée par l’échéance après ${result.seconds.toFixed(1)} s (requestTimeoutMs ${requestTimeoutMs} ms)`);
  await expectClean('après l’échéance');
}

async function health() {
  await promisify(execFile)(process.execPath, ['--disable-warning=ExperimentalWarning', 'health.mjs'], { cwd: '/app', timeout: 5000 });
  assertImage(await render(operation.page, 1, valid), pageSizes[0], renderDimension[operation.page], red, 'final');
  step('sonde de santé et conversion valide en fin de recette');
}

/** Protections observées depuis l'intérieur du conteneur, au moment de l'exécution. */
function isolation() {
  const status_ = readFileSync('/proc/self/status', 'utf8');
  assert.equal(process.getuid(), 10001);
  assert.equal(process.getgid(), 10001);
  assert.match(status_, /^NoNewPrivs:\s+1$/m);
  assert.match(status_, /^CapEff:\s+0+$/m);
  assert.deepEqual(readdirSync('/sys/class/net'), ['lo'], 'aucune interface réseau hors boucle locale');
  const mounts = readFileSync('/proc/mounts', 'utf8').split('\n').map(line => line.split(' '));
  assert.ok(mounts.find(([, point]) => point === '/')[3].split(',').includes('ro'), 'racine en lecture seule');
  const tmp = mounts.find(([, point]) => point === '/tmp');
  assert.ok(tmp && tmp[2] === 'tmpfs' && ['noexec', 'nosuid', 'nodev'].every(flag => tmp[3].split(',').includes(flag)), '/tmp tmpfs noexec');
  const limits = readFileSync('/proc/1/limits', 'utf8');
  assert.match(limits, /^Max open files\s+128\s+128/m);
  const cgroup = name => readFileSync(`/sys/fs/cgroup/${name}`, 'utf8').trim();
  assert.equal(cgroup('pids.max'), '32');
  assert.equal(cgroup('memory.max'), String(1280 * 1024 * 1024));
  assert.equal(cgroup('memory.swap.max'), '0');
  step('utilisateur 10001, sans capacité, no-new-privileges, réseau absent, racine en lecture seule, /tmp noexec');
  step('limites appliquées par le noyau : 32 processus, 1280 Mio sans swap, 128 fichiers ouverts');
}

const scenarios = [
  ['Isolation du conteneur', isolation],
  ['Conversions valides', conversions],
  ['Requêtes et fichiers invalides', invalidRequests],
  ['Tailles incohérentes et interruptions', sizeMismatch],
  ['Disponibilité après erreurs', availability],
  ['Saturation de la file', saturation],
  ['Échéance globale', deadline],
  ['Fin de recette', health],
];

try {
  assert.deepEqual(workDirectories(), [], '/tmp doit être vide avant la recette');
  for (const [title, scenario] of scenarios) {
    console.log(`# ${title}`);
    await scenario();
  }
  console.log(`pdf-worker : ${checks} vérifications réussies en ${((performance.now() - started) / 1000).toFixed(1)} s, `
    + `pic de ${pidsPeak} processus et threads sur 32`);
} catch (error) {
  console.error(`ÉCHEC pdf-worker : ${error.message}`);
  process.exitCode = 1;
}
