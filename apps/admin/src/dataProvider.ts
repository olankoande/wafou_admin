import { HttpError, type DataProvider } from 'react-admin';
import { isResource, resources, safeSearch, servicePayload, isBillingResource, billingPayload } from '@wafou/domain';
import { api, type ApiFailure } from './api';

function definition(resource: string) {
  if (!isResource(resource)) throw new HttpError('app.errors.accessDenied', 403);
  return resources[resource];
}
function fail(error: ApiFailure): never {
  const status = error.code === '42501' ? 403 : error.code === 'P0002' ? 404 : error.code === '23505' || error.code === '40001' ? 409 : error.status || 400;
  if (['INVALID_BUNDLE','NESTED_BUNDLE','INACTIVE_BUNDLE_MEMBER','INCOMPLETE_SHOP_SERVICE'].includes(error.message)) throw new HttpError(`shop.errors.${error.message}`, status);
  const billingCodes = ['ACTIVE_DEPENDENCIES', 'INACTIVE_COMPONENT', 'INVALID_COMPONENT_REFERENCE', 'INVALID_PRICING_UNIT', 'CHANGE_REASON_REQUIRED', 'BILINGUAL_NAME_REQUIRED', 'AMBIGUOUS_RULE', 'CONFLICTING_TASK_SCOPE', 'IMMUTABLE_SCOPE', 'IDEMPOTENCY_CONFLICT'];
  throw new HttpError(billingCodes.includes(error.message) ? `billing.errors.${error.message}` : error.code === '22023' || error.code === '23514' || error.code === '23502' ? 'billing.errors.invalid' : status === 409 ? 'app.errors.conflict' : status === 403 ? 'app.errors.accessDenied' : 'app.errors.requestFailed', status);
}

// Retain a key only for an uncertain transport outcome; known validation failures can be corrected.
const pendingWrites = new Map<string, string>();
const transportFailure = (error: ApiFailure) => error.status === 0 || error.status >= 502;
async function write(rpc: 'save_shop_service' | 'save_billing', body: Record<string, unknown>) {
  const fingerprint = JSON.stringify({ rpc, body });
  const requestId = pendingWrites.get(fingerprint) ?? crypto.randomUUID();
  pendingWrites.set(fingerprint, requestId);
  const { data, error } = await api.rpc(rpc, { ...body, p_request_id: requestId });
  if (error) {
    if (!transportFailure(error)) pendingWrites.delete(fingerprint);
    fail(error);
  }
  pendingWrites.delete(fingerprint);
  return { data };
}
const saveService = (data: Record<string, unknown>, id?: unknown, version?: unknown) =>
  write('save_shop_service', { p_data: servicePayload(data), p_id: id ?? null, p_expected_version: version ?? null });
const saveBilling = (resource: string, data: Record<string, unknown>, id?: unknown, version?: unknown) => {
  if (!isBillingResource(resource)) throw new HttpError('app.errors.readOnly', 403);
  return write('save_billing', { p_resource: resource, p_data: billingPayload(resource, data), p_id: id ?? null,
    p_expected_version: version ?? null, p_reason: String(data.change_reason).trim() });
};
async function getList(resource: string, params: Parameters<DataProvider['getList']>[1]) {
  const def = definition(resource);
  const { page = 1, perPage = 20 } = params.pagination ?? {};
  const size = Math.min(Math.max(perPage, 1), 100);
  const allowed = new Set<string>(['id', 'created_at', ...def.fields, ...def.detail]);
  const field = params.sort?.field && allowed.has(params.sort.field) ? params.sort.field : 'created_at';
  const filter: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(params.filter ?? {})) {
    if (key !== 'q' && allowed.has(key) && value !== '' && value !== undefined) filter[key] = value;
  }
  const { data, error } = await api.list(resource, { page, perPage: size, sort: field, order: params.sort?.order === 'ASC' ? 'ASC' : 'DESC', q: safeSearch(params.filter?.q) || undefined, filter });
  if (error) fail(error);
  return { data: data.data, total: data.total };
}

export const dataProvider = {
  getList,
  async getOne(resource, { id }) {
    definition(resource);
    const { data, error } = await api.one(resource, String(id));
    if (error) fail(error);
    return { data };
  },
  async getMany(resource, { ids }) {
    definition(resource);
    if (!ids.length) return { data: [] };
    const { data, error } = await api.many(resource, ids.map(String));
    if (error) fail(error);
    return { data: data.data };
  },
  async getManyReference(resource, params) {
    const def = definition(resource);
    if (![...def.fields, ...def.detail].includes(params.target as never)) throw new HttpError('app.errors.accessDenied', 403);
    return getList(resource, { ...params, filter: { ...params.filter, [params.target]: params.id } });
  },
  async create(resource, { data }) {
    if (isBillingResource(resource)) return saveBilling(resource, data);
    if (resource !== 'services') throw new HttpError('app.errors.readOnly', 403);
    return saveService(data);
  },
  async update(resource, { id, data, previousData }) {
    if (isBillingResource(resource)) return saveBilling(resource, data, id, previousData?.version);
    if (resource !== 'services') throw new HttpError('app.errors.readOnly', 403);
    return saveService(data, id, previousData.version);
  },
  async updateMany() { throw new HttpError('app.errors.readOnly', 403); },
  async delete() { throw new HttpError('app.errors.readOnly', 403); },
  async deleteMany() { throw new HttpError('app.errors.readOnly', 403); },
} as DataProvider;
