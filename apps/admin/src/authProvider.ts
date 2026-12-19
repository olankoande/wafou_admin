import type { AuthProvider } from 'react-admin';
import type { AdminSession } from '@wafou/domain';
import { mayAccess } from '@wafou/domain';
import { api, hasSession, type ApiFailure } from './api';

async function fetchSession(): Promise<AdminSession> {
  const { data, error } = await api.session();
  if (error) throw Object.assign(new Error(error.status === 401 ? 'app.errors.sessionExpired' : 'app.errors.accessDenied'), { failure: error });
  if (!data.permissions?.length) throw new Error('app.errors.accessDenied');
  return data;
}

// React-Admin interroge les droits pour chaque écran et chaque menu : sans cache, une seule page déclenche des dizaines d'appels.
// Les appels simultanés sont regroupés et le résultat est gardé 20 s. Ce cache n'affecte QUE l'affichage : le serveur revérifie
// le rôle, la MFA et les droits à chaque requête.
const SESSION_TTL_MS = 20_000;
let cached: { at: number; promise: Promise<AdminSession> } | null = null;
export const clearSessionCache = (): void => { cached = null; };

/** Session administrateur validée côté serveur (rôle admin, MFA et droits) ; refuse tout compte sans droit. */
export function adminSession(): Promise<AdminSession> {
  if (cached && Date.now() - cached.at < SESSION_TTL_MS) return cached.promise;
  const promise = fetchSession();
  cached = { at: Date.now(), promise };
  promise.catch(() => { if (cached?.promise === promise) cached = null; });
  return promise;
}

/** Étape de connexion suivante, déduite de la réponse du serveur après la saisie du mot de passe. */
export type NextStep = 'ready' | 'otp' | 'setup' | 'denied' | 'offline';
export async function nextStep(): Promise<NextStep> {
  const { error } = await api.session();
  if (!error) return 'ready';
  if (error.status === 0) return 'offline';
  if (error.status === 401 && error.type === 'user_more_factors_required') return 'otp';
  if (error.status === 403 && error.reason === 'mfa_required') return 'setup';
  return 'denied';
}
export const failureOf = (e: unknown): ApiFailure | undefined => (e as { failure?: ApiFailure } | null)?.failure;

export const authProvider: AuthProvider = {
  // Les identifiants et la MFA sont saisis sur la page de connexion ; ici on confirme seulement que la session est administrateur.
  async login() {
    clearSessionCache();
    try { await adminSession(); } catch (error) { await api.signOut(); throw error; }
  },
  async logout() { clearSessionCache(); await api.signOut(); },
  async checkAuth() {
    if (!hasSession()) throw new Error('app.errors.sessionExpired');
    await adminSession();
  },
  async checkError(error) {
    clearSessionCache();
    if (error?.status === 401) { await api.signOut(); throw new Error('app.errors.sessionExpired'); }
    if (error?.status === 403) {
      try { await adminSession(); } catch { await api.signOut(); throw new Error('app.errors.accessDenied'); }
    }
  },
  async getIdentity() {
    const session = await adminSession();
    return { id: session.user_id, fullName: session.display_name || session.email };
  },
  async getPermissions() { return (await adminSession()).permissions; },
  async canAccess({ resource, action }) { return mayAccess((await adminSession()).permissions, resource ?? '', action); },
};
