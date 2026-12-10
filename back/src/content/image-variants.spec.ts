import { mkdir, mkdtemp, readdir, readFile, rm, unlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  imageSizes, imageVariant, inventoryVariants, isVariantWidth, prefersOriginal, purgeVariants, removeImageVariants,
  variantFilename, variantTarget,
} from './image-variants.js';

// Les zones de stockage sont relatives au répertoire de travail : chaque exécution utilise un répertoire jetable.
const previous = process.cwd();
let root: string;
const uuid = (value: number) => `00000000-0000-4000-a000-${String(value).padStart(12, '0')}`;
const originals = () => join(root, 'storage', 'content-images');
const variants = () => join(root, 'storage', 'content-variants');

async function original(id: string, extension: string, data: Buffer) {
  await writeFile(join(originals(), `${id}.${extension}`), data);
  return `content/${id}.${extension}`;
}

/** Image à deux moitiés colorées : rouge à gauche, bleu à droite. */
async function halves(width: number, height: number, alpha = 1) {
  const pixels = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4;
      pixels.set(x < width / 2 ? [220, 20, 20] : [20, 20, 220], offset);
      pixels[offset + 3] = Math.round(alpha * 255);
    }
  return sharp(pixels, { raw: { width, height, channels: 4 } });
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'projetassos-variants-'));
  process.chdir(root);
  await mkdir(originals(), { recursive: true });
});

afterAll(async () => {
  process.chdir(previous);
  await rm(root, { recursive: true, force: true });
});

describe('Déclinaisons d’images : largeurs et noms', () => {
  it('n’accepte que les largeurs prévues', () => {
    expect([360, 768, 1200].every(isVariantWidth)).toBe(true);
    for (const width of [0, 1, 359, 361, 500, 1024, 1920, 4096, Number.NaN]) expect(isVariantWidth(width)).toBe(false);
  });

  it('choisit la largeur produite sans jamais agrandir', () => {
    expect(variantTarget(360, 2048)).toBe(360);
    expect(variantTarget(1200, 2048)).toBe(1200);
    // Original plus étroit : réencodé à sa largeur, rangé sous la plus petite largeur qui le contient.
    expect(variantTarget(1200, 700)).toBe(768);
    expect(variantTarget(768, 700)).toBe(768);
    expect(variantTarget(360, 200)).toBe(360);
  });

  it('dérive le nom du fichier de la clé immuable de l’original, et refuse toute autre clé', () => {
    expect(variantFilename(`content/${uuid(1)}.jpeg`, 768)).toBe(`${uuid(1)}-768.webp`);
    for (const key of [`content/${uuid(1)}.pdf`, `trails/${uuid(1)}.gpx`, `content/../${uuid(1)}.jpeg`, `avatars/${uuid(1)}.webp`])
      expect(variantFilename(key, 360)).toBeUndefined();
  });
});

describe('Déclinaisons d’images : génération', () => {
  it('réduit à la largeur demandée en conservant les proportions, sans toucher à l’original', async () => {
    const source = await (await halves(800, 400)).jpeg({ quality: 90 }).toBuffer();
    const path = await original(uuid(10), 'jpeg', source);
    const data = await imageVariant(path, 'JPEG', 360);
    expect(await sharp(data).metadata()).toMatchObject({ format: 'webp', width: 360, height: 180 });
    expect(await readFile(join(originals(), `${uuid(10)}.jpeg`))).toEqual(source);
    // Fichier conservé sous son nom définitif, sans fichier temporaire résiduel.
    expect(await readdir(variants())).toEqual([`${uuid(10)}-360.webp`]);
  });

  it('applique l’orientation EXIF : la déclinaison est affichée comme l’original', async () => {
    // Pixels stockés en 400 × 800, affichés en 800 × 400 après rotation (orientation 6).
    const source = await (await halves(400, 800)).jpeg().withMetadata({ orientation: 6 }).toBuffer();
    const path = await original(uuid(11), 'jpeg', source);
    expect((await imageSizes([{ type: 'IMAGE', path }])).get(path)).toEqual({ width: 800, height: 400 });
    const data = await imageVariant(path, 'JPEG', 360);
    const metadata = await sharp(data).metadata();
    expect(metadata).toMatchObject({ width: 360, height: 180 });
    expect(metadata.orientation ?? 1).toBe(1);
  });

  it('n’agrandit jamais une image plus petite que la largeur demandée', async () => {
    const path = await original(uuid(12), 'png', await (await halves(300, 200)).png().toBuffer());
    expect(await sharp(await imageVariant(path, 'PNG', 768)).metadata()).toMatchObject({ width: 300, height: 200 });
  });

  it('ne conserve pas un réencodage qui n’allège pas assez l’original, et sert ensuite l’original sans reconversion', async () => {
    const path = await original(uuid(18), 'png', await (await halves(300, 200)).png().toBuffer());
    expect(prefersOriginal(path, 360)).toBe(false);
    expect(await imageVariant(path, 'PNG', 360, 10)).toBeUndefined();
    expect(prefersOriginal(path, 360)).toBe(true);
    expect((await readdir(variants())).some(name => name.startsWith(uuid(18)))).toBe(false);
  });

  it('conserve la transparence d’un PNG', async () => {
    const path = await original(uuid(13), 'png', await (await halves(800, 600, 0.5)).png().toBuffer());
    const data = await imageVariant(path, 'PNG', 360);
    expect(await sharp(data).metadata()).toMatchObject({ hasAlpha: true, width: 360, height: 270 });
    const { data: pixels } = await sharp(data).raw().toBuffer({ resolveWithObject: true });
    expect(pixels[3]).toBeGreaterThan(100);
    expect(pixels[3]).toBeLessThan(160);
  });

  it('réutilise la déclinaison conservée sans nouvelle conversion', async () => {
    const path = await original(uuid(14), 'jpeg', await (await halves(1000, 500)).jpeg().toBuffer());
    const first = await imageVariant(path, 'JPEG', 768);
    // Original retiré du disque : la seconde lecture ne peut venir que de la déclinaison conservée.
    await unlink(join(originals(), `${uuid(14)}.jpeg`));
    expect(await imageVariant(path, 'JPEG', 768)).toEqual(first);
  });

  it('partage une seule conversion entre des demandes simultanées', async () => {
    const path = await original(uuid(15), 'jpeg', await (await halves(1600, 800)).jpeg().toBuffer());
    const requests = Array.from({ length: 5 }, () => imageVariant(path, 'JPEG', 1200));
    expect(new Set(requests).size).toBe(1);
    const results = await Promise.all(requests);
    expect(results.every(result => result?.equals(results[0]!))).toBe(true);
    expect((await readdir(variants())).filter(name => name.startsWith(uuid(15)))).toEqual([`${uuid(15)}-1200.webp`]);
  });

  it('renvoie undefined (l’original sera servi) pour une source illisible, sans écrire de fichier', async () => {
    const path = await original(uuid(16), 'jpeg', Buffer.from('pas une image'));
    expect(await imageVariant(path, 'JPEG', 360)).toBeUndefined();
    expect(await imageVariant(path, 'JPEG', 360)).toBeUndefined();
    expect((await readdir(variants())).some(name => name.startsWith(uuid(16)))).toBe(false);
    expect((await imageSizes([{ type: 'IMAGE', path }])).has(path)).toBe(false);
  });

  it('supprime toutes les déclinaisons d’un original supprimé ou remplacé, y compris une conversion en cours', async () => {
    const path = await original(uuid(17), 'jpeg', await (await halves(1600, 800)).jpeg().toBuffer());
    await imageVariant(path, 'JPEG', 360);
    const pending = imageVariant(path, 'JPEG', 768);
    await removeImageVariants(path);
    await pending;
    expect((await readdir(variants())).filter(name => name.startsWith(uuid(17)))).toEqual([]);
  });
});

describe('Déclinaisons d’images : maintenance', () => {
  it('inventorie sans rien modifier, puis ne purge que les fichiers dérivés orphelins et temporaires', async () => {
    const used = await original(uuid(20), 'jpeg', await (await halves(800, 400)).jpeg().toBuffer());
    await imageVariant(used, 'JPEG', 360);
    const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
    const orphan = `${uuid(21)}-768.webp`;
    const recentOrphan = `${uuid(22)}-360.webp`;
    const temporary = `.${uuid(23)}.tmp`;
    for (const name of [orphan, recentOrphan, temporary]) await writeFile(join(variants(), name), 'x');
    await utimes(join(variants(), orphan), old, old);
    await utimes(join(variants(), temporary), old, old);
    await writeFile(join(variants(), 'inattendu.txt'), 'x');
    const inventory = await inventoryVariants(async () => [used]);
    expect(inventory.orphans.map(item => item.name)).toEqual([orphan]);
    expect(inventory.staleTemporary).toEqual([temporary]);
    expect(inventory.ignored).toEqual(['inattendu.txt']);
    expect(inventory.used.count).toBeGreaterThanOrEqual(1);
    // Un nom hors motif (original, chemin) n'est jamais supprimé, même s'il est transmis.
    const removed = await purgeVariants([orphan, temporary, '../content-images/x.jpeg', 'inattendu.txt']);
    expect(removed).toBe(2);
    const remaining = await readdir(variants());
    expect(remaining).toContain(recentOrphan);
    expect(remaining).toContain('inattendu.txt');
    expect(remaining).not.toContain(orphan);
    expect(await readdir(originals())).toContain(`${uuid(20)}.jpeg`);
  });
});
