import { open, unlink } from 'node:fs/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { writeStoredFileDurably } from './stored-file.js';

// Injection de pannes : le descripteur est simulé pour vérifier l'ordre du protocole et le nettoyage.
vi.mock('node:fs/promises', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:fs/promises')>()),
  open: vi.fn(),
  unlink: vi.fn(async () => {}),
}));

const steps: string[] = [];
function handle(failAt?: string) {
  const step = (name: string) => vi.fn(async () => {
    steps.push(name);
    if (failAt === name) throw Object.assign(new Error(name), { code: 'EIO' });
  });
  return { writeFile: step('write'), sync: step('sync'), close: step('close') };
}
function fixture(file: ReturnType<typeof handle>, directory = handle()) {
  vi.mocked(open).mockImplementation((async (_path: string, flags: unknown) =>
    flags === 'wx' ? file : directory) as unknown as typeof open);
  return { file, directory };
}

afterEach(() => { steps.length = 0; vi.clearAllMocks(); });

describe('Écriture durable avant référence SQL', () => {
  it('crée en exclusivité, écrit, synchronise, ferme puis synchronise le répertoire', async () => {
    fixture(handle());
    await writeStoredFileDurably('/volume/content/a.png', Buffer.from('x'));
    expect(vi.mocked(open).mock.calls[0]).toEqual(['/volume/content/a.png', 'wx', 0o600]);
    expect(steps).toEqual(process.platform === 'win32'
      ? ['write', 'sync', 'close'] : ['write', 'sync', 'close', 'sync', 'close']);
    expect(unlink).not.toHaveBeenCalled();
  });

  it.each(['write', 'sync'])('supprime le fichier partiel si %s échoue, sans masquer l’erreur', async (failAt) => {
    fixture(handle(failAt));
    await expect(writeStoredFileDurably('/volume/content/a.png', Buffer.from('x'))).rejects.toThrow(failAt);
    expect(steps.at(-1)).toBe('close');
    expect(unlink).toHaveBeenCalledWith('/volume/content/a.png');
  });

  it('supprime le fichier si la fermeture échoue', async () => {
    fixture(handle('close'));
    await expect(writeStoredFileDurably('/volume/content/a.png', Buffer.from('x'))).rejects.toThrow('close');
    expect(unlink).toHaveBeenCalledWith('/volume/content/a.png');
  });

  it.skipIf(process.platform === 'win32')('supprime le fichier si la synchronisation du répertoire échoue', async () => {
    fixture(handle(), handle('sync'));
    await expect(writeStoredFileDurably('/volume/content/a.png', Buffer.from('x'))).rejects.toThrow('sync');
    expect(unlink).toHaveBeenCalledWith('/volume/content/a.png');
  });

  it('ne touche à aucun fichier existant quand la création exclusive est refusée', async () => {
    vi.mocked(open).mockRejectedValue(Object.assign(new Error('EEXIST'), { code: 'EEXIST' }));
    await expect(writeStoredFileDurably('/volume/content/a.png', Buffer.from('x'))).rejects.toThrow('EEXIST');
    expect(unlink).not.toHaveBeenCalled();
  });
});
