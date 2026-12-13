import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { advisoryLocks } from './advisory-locks.js';

function sources(directory: string): string[] {
  return readdirSync(directory).flatMap(name => {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) return sources(path);
    return name.endsWith('.ts') && !name.endsWith('.spec.ts') ? [path] : [];
  });
}

describe('Registre des verrous consultatifs', () => {
  it('attribue un identifiant distinct à chaque invariant', () => {
    const values = Object.values(advisoryLocks);
    expect(new Set(values).size).toBe(values.length);
  });

  it('interdit tout identifiant écrit en dur hors du registre', () => {
    const root = join(import.meta.dirname, '..');
    const offenders = sources(root)
      .filter(path => !path.endsWith('advisory-locks.ts'))
      .filter(path => /pg_advisory(_xact)?_lock/.test(readFileSync(path, 'utf8')));
    expect(offenders).toEqual([]);
  });
});
