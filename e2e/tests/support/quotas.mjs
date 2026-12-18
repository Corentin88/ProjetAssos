// Régulation côté navigateur des quotas réels du backend : les limites restent actives et inchangées,
// les tests espacent simplement leurs requêtes pour ne jamais les dépasser. Toute la campagne partage
// une seule adresse IP (la passerelle Docker vue par Caddy), donc un seul compteur par famille de quota.
//
// État conservé dans e2e/.state (survit au redémarrage d'un worker Playwright et aux campagnes successives) ;
// le seed le supprime, car il redémarre le backend et remet ainsi ses compteurs en mémoire à zéro.
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { statePath } from '../../scripts/state.mjs';

const quotaFile = join(dirname(statePath), 'quotas.json');
const sessionFile = join(dirname(statePath), 'sessions.json');
const windowMs = 60_000;
// Le serveur ouvre sa fenêtre à la réception de la première requête, un peu après son envoi : la nouvelle
// fenêtre n'est considérée ouverte qu'après cette marge.
const marginMs = 2_500;

/** Chemins relatifs à /api/v1 protégés par AuthRateGuard (30 requêtes par minute et par IP). */
const authLimited = [
  ['POST', /^\/auth\/(login|refresh|password\/(change|forgot|reset|setup\/request|setup)|invitations\/complete|email\/(change|confirm)|google\/(start|link))$/],
  ['GET', /^\/auth\/google\/callback$/],
  ['DELETE', /^\/auth\/google\/link$/],
  ['DELETE', /^\/admin\/journal(\/.*)?$/],
  ['POST', /^\/contact$/],
  ['POST', /^\/admin\/contact\/[^/]+\/reply$/],
  ['PATCH', /^\/admin\/contact\/[^/]+\/replies\/[^/]+$/],
  ['POST', /^\/profiles\/me\/avatar$/],
  ['*', /^\/users(\/.*)?$/],
];
/**
 * Lectures d'images comptées à part par le backend (600 par minute), déclinaisons comprises : même motif
 * que `mediaReadPath` (back/src/auth/request-limit.ts), sans quoi elles grèveraient à tort le quota général.
 */
const mediaRead = /^\/(media\/[0-9a-f-]{36}(\/variants\/\d{1,4})?|admin\/content\/media\/[0-9a-f-]{36}\/(thumbnail|file))$/i;

// Limites retenues sous les valeurs du backend (30, 180, 600, 6, 5, 30), pour absorber les écarts d'horloge.
const families = {
  auth: { limit: 26, applies: (method, path) => authLimited.some(([m, pattern]) => (m === '*' || m === method) && pattern.test(path)) },
  general: { limit: 165, applies: (method, path) => !(method === 'GET' && mediaRead.test(path)) },
  media: { limit: 560, applies: (method, path) => method === 'GET' && mediaRead.test(path) },
  registration: { limit: 5, applies: (method, path) => method === 'POST' && path === '/auth/register' },
  // NewsletterRateGuard : 5 requêtes par minute et par IP (abonnement, confirmation, demande depuis Mon compte).
  newsletter: { limit: 4, applies: (method, path) => method === 'POST' && /^\/newsletter\/(subscriptions|confirm|me)$/.test(path) },
  traffic: { limit: 26, applies: (method, path) => method === 'POST' && path.startsWith('/traffic/') },
};

// Consommation réelle du test en cours (un seul worker par processus) : requêtes par famille et par point
// d'accès, attentes imposées pendant le test.
let usage = { requests: {}, waitedMs: 0, paths: {} };

/** Renvoie puis remet à zéro la consommation mesurée depuis le dernier appel (début du test). */
export function takeUsage() {
  const current = usage;
  usage = { requests: {}, waitedMs: 0, paths: {} };
  return current;
}

/**
 * Consigne la consommation d'un test dans test-results/quotas.jsonl (titre, projet, nombres et durées
 * uniquement : aucun cookie, jeton ni identifiant). Sert à suivre la part des quotas dans la durée de la recette.
 */
export function recordUsage(entry) {
  const file = join(dirname(statePath), '..', 'test-results', 'quotas.jsonl');
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, JSON.stringify(entry) + '\n');
}

function load() {
  try {
    return JSON.parse(readFileSync(quotaFile, 'utf8'));
  } catch {
    return {};
  }
}

/** Instant le plus proche, à partir de `time`, où une requête de cette famille respecte la fenêtre fixe. */
function earliest(window, limit, time) {
  if (!window || time >= window.until + marginMs) return time;
  const start = Math.max(time, window.start);
  return window.count < limit ? start : window.until + marginMs;
}

function commit(windows, name, time) {
  const window = windows[name];
  if (!window || time >= window.until + marginMs) windows[name] = { start: time, until: time + windowMs, count: 1 };
  else window.count++;
}

export const pacedQuotas = {
  /**
   * Avant un test : si la fenêtre courante ne laisse plus `slots` requêtes à une famille, attendre la suivante.
   * L'attente a lieu hors du corps du test, où elle ne peut pas faire expirer une assertion.
   */
  async reserve(budgets, onWait) {
    const windows = load();
    const now = Date.now();
    let until = now;
    for (const [name, slots] of Object.entries(budgets)) {
      const window = windows[name];
      if (window && now < window.until + marginMs && families[name].limit - window.count < slots)
        until = Math.max(until, window.until + marginMs);
    }
    if (until > now) {
      onWait?.(until - now + 1_000);
      await new Promise(resolve => setTimeout(resolve, until - now));
    }
    return until - now;
  },

  /** Attend si nécessaire avant d'envoyer une requête vers l'API ; `onWait` reçoit la durée imposée. */
  async wait(method, pathname, onWait) {
    if (!pathname.startsWith('/api/v1/')) return;
    const path = pathname.slice('/api/v1'.length);
    const names = Object.keys(families).filter(name => families[name].applies(method, path));
    // Lecture, calcul et écriture synchrones : aucune autre requête ne s'intercale (un seul worker).
    const windows = load();
    const now = Date.now();
    let time = now;
    for (let changed = true; changed;) {
      changed = false;
      for (const name of names) {
        const next = earliest(windows[name], families[name].limit, time);
        if (next > time) { time = next; changed = true; }
      }
    }
    for (const name of names) {
      commit(windows, name, time);
      usage.requests[name] = (usage.requests[name] ?? 0) + 1;
    }
    usage.waitedMs += time - now;
    // Point d'accès sans identifiant (UUID ou numéro) : synthèse lisible des requêtes de chaque test.
    const key = `${method} ${path.replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi, ':id').replace(/\/\d+(?=\/|$)/g, '/:n')}`;
    usage.paths[key] = (usage.paths[key] ?? 0) + 1;
    mkdirSync(dirname(quotaFile), { recursive: true });
    writeFileSync(quotaFile, JSON.stringify(windows));
    if (time > now) {
      onWait?.(time - now + 1_000);
      await new Promise(resolve => setTimeout(resolve, time - now));
    }
  },
};

/** Sessions transmises d'un test à l'autre, par compte (cookies du navigateur de recette uniquement). */
export function savedSession(email) {
  if (!existsSync(sessionFile)) return [];
  try {
    return JSON.parse(readFileSync(sessionFile, 'utf8'))[email] ?? [];
  } catch {
    return [];
  }
}

export function saveSession(email, cookies) {
  let sessions = {};
  try {
    sessions = JSON.parse(readFileSync(sessionFile, 'utf8'));
  } catch { /* premier enregistrement */ }
  sessions[email] = cookies;
  mkdirSync(dirname(sessionFile), { recursive: true });
  writeFileSync(sessionFile, JSON.stringify(sessions), { mode: 0o600 });
}

/** Appelé par le seed : nouveau backend (compteurs vides) et nouvelles sessions. */
export function resetPacing() {
  rmSync(quotaFile, { force: true });
  rmSync(sessionFile, { force: true });
}
