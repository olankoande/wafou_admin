// Client HTTP du backend WAFOU (PostgreSQL). Aucun service tiers : /auth, /admin et /storage du même serveur.
// Session : jeton opaque conservé dans localStorage et envoyé en « Authorization: Bearer ». Compromis connu : un XSS pourrait
// lire ce jeton ; la politique CSP du site doit rester stricte. Les réponses d'erreur ont la forme { code, message, status } où
// `code` est le code SQLSTATE métier ('42501' accès refusé, 'P0002' introuvable, '23505' doublon, '40001' conflit de version, '22023' invalide).

const TOKEN_KEY = 'wafou-admin-token';
const BASE = ((import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '').trim().replace(/\/+$/, '');
if (!BASE || BASE.includes('<')) throw new Error('Missing public API configuration (VITE_API_BASE_URL). See apps/admin/.env.example.');

export interface ApiFailure { code: string; message: string; status: number; type?: string; reason?: string }
export type Result<T> = { data: T; error: null } | { data: null; error: ApiFailure };

const storage = () => (typeof localStorage === 'undefined' ? null : localStorage);
export const getToken = () => storage()?.getItem(TOKEN_KEY) ?? null;
const setToken = (value: string | null) => { if (value) storage()?.setItem(TOKEN_KEY, value); else storage()?.removeItem(TOKEN_KEY); };
export const hasSession = () => getToken() !== null;

async function request<T>(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<Result<T>> {
  const token = getToken();
  const form = body instanceof FormData;
  let response: Response;
  try {
    response = await fetch(BASE + path, {
      method, credentials: 'omit',
      headers: { ...(body !== undefined && !form ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : form ? (body as FormData) : JSON.stringify(body),
    });
  } catch { return { data: null, error: { code: 'PGRST000', message: 'NETWORK', status: 0 } }; }
  const text = await response.text();
  let json: Record<string, unknown> | null = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* corps non JSON */ }
  if (!response.ok) {
    return { data: null, error: { code: String(json?.sqlstate ?? response.status), message: String(json?.message ?? response.statusText), status: response.status, type: json?.type as string | undefined, reason: json?.reason as string | undefined } };
  }
  return { data: json as T, error: null };
}

export interface AdminUser { $id: string; email: string; name: string; mfa: boolean }
export interface ListParams { page: number; perPage: number; sort?: string; order?: 'ASC' | 'DESC'; q?: string; filter?: Record<string, unknown> }

export const api = {
  async signIn(email: string, password: string): Promise<Result<null>> {
    const result = await request<{ secret: string }>('POST', '/auth/createEmailPasswordSession', { email, password });
    if (result.error) return result;
    setToken(result.data.secret);
    return { data: null, error: null };
  },
  async signOut(): Promise<void> { try { await request('POST', '/auth/deleteSession', {}); } finally { setToken(null); } },
  me: () => request<AdminUser>('POST', '/auth/get', {}),
  session: () => request<{ user_id: string; display_name: string; email: string; permissions: string[] }>('GET', '/admin/session'),
  dashboard: () => request<Record<string, unknown>>('GET', '/admin/dashboard'),
  /** Opération d'administration : save_shop_service, save_billing, set_account_status, set_profile_photo, admin_pricing_preview, admin_shop_preview, provider_availability, admin_provider_kyc. */
  rpc: <T = any>(name: string, args: Record<string, unknown>) => request<T>('POST', `/admin/rpc/${encodeURIComponent(name)}`, args),
  list<T = any>(resource: string, p: ListParams) {
    const qs = new URLSearchParams({ page: String(p.page), perPage: String(p.perPage), order: p.order ?? 'DESC' });
    if (p.sort) qs.set('sort', p.sort);
    if (p.q) qs.set('q', p.q);
    if (p.filter && Object.keys(p.filter).length) qs.set('filter', JSON.stringify(p.filter));
    return request<{ data: T[]; total: number }>('GET', `/admin/r/${encodeURIComponent(resource)}?${qs}`);
  },
  one: <T = any>(resource: string, id: string) => request<T>('GET', `/admin/r/${encodeURIComponent(resource)}/${encodeURIComponent(id)}`),
  many: <T = any>(resource: string, ids: string[]) => request<{ data: T[] }>('POST', `/admin/r/${encodeURIComponent(resource)}/by-ids`, { ids }),
  mfa: {
    begin: () => request<{ secret: string; uri: string }>('POST', '/auth/createMFAAuthenticator', {}),
    cancel: () => request('POST', '/auth/deleteMFAAuthenticator', {}),
    verify: (otp: string) => request('POST', '/auth/updateMFAAuthenticator', { otp }),
    enable: () => request('POST', '/auth/updateMFA', { mfa: true }),
    recoveryCodes: () => request<{ recoveryCodes: string[] }>('POST', '/auth/createMFARecoveryCodes', {}),
    async challenge(factor: 'totp' | 'recoverycode'): Promise<Result<string>> {
      const result = await request<{ $id: string }>('POST', '/auth/createMFAChallenge', { factor });
      return result.error ? result : { data: result.data.$id, error: null };
    },
    answer: (challengeId: string, otp: string) => request('POST', '/auth/updateMFAChallenge', { challengeId, otp }),
  },
  /** Photo de profil : envoi (administrateur) puis lecture authentifiée. */
  uploadProfilePhoto(blob: Blob) { const form = new FormData(); form.append('file', blob, 'photo.jpg'); return request<{ $id: string }>('POST', '/storage/profile-photos', form); },
  async profilePhoto(fileId: string): Promise<Blob | null> {
    try {
      const token = getToken();
      const response = await fetch(`${BASE}/storage/profile-photos/${encodeURIComponent(fileId)}`, { credentials: 'omit', headers: token ? { authorization: `Bearer ${token}` } : {} });
      return response.ok ? await response.blob() : null;
    } catch { return null; }
  },
};
