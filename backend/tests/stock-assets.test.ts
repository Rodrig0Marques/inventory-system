import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { ZodError } from 'zod';
import { PermissionCode } from '@prisma/client';
import { prisma } from '../src/plugins/prisma.js';
import { hasPermission } from '../src/utils/permissions.js';
import { stockAssetRoutes } from '../src/modules/stock/patrimonial.js';
import { assetRoutes } from '../src/modules/assets/routes.js';

// Real HTTP handlers with rollback-capable in-memory persistence. PostgreSQL
// constraints and concurrent transactions are covered separately by integration.
async function fixture(t: TestContext) {
  let state = {
    assets: [
      { id: 'available', status: 'AVAILABLE', responsible: null },
      { id: 'used', status: 'IN_USE', responsible: 'Pessoa de teste' },
      { id: 'unselected', status: 'AVAILABLE', responsible: null },
      { id: 'reserved', status: 'RESERVED', responsible: null },
      { id: 'archived', status: 'AVAILABLE', responsible: null, archivedAt: new Date() },
      { id: 'foreign', status: 'AVAILABLE', responsible: null, poolId: 'rh' },
    ].map(a => ({ poolId: 'ti', categoryId: 'general', folderId: 'general-folder', assetTypeId: null, archivedAt: null,
      stockEnteredAt: null, stockCategoryId: null, stockFolderId: null, name: 'Fone', patrimonyNumber: `P-${a.id}`,
      location: 'Matriz', manufacturer: 'Fabricante', model: 'Modelo', serialNumber: `SN-${a.id}`, purchasePrice: '100.00', ...a })) as any[],
    operations: [] as any[], movements: [] as any[], audits: [] as any[],
  };
  const categories = [{ id: 'general', itemKind: null, parentId: null, name: 'Geral' }, { id: 'stock', itemKind: 'STOCK_ITEM', parentId: null, name: 'Periféricos' }, { id: 'stock-child', itemKind: 'STOCK_ITEM', parentId: 'stock', name: 'Fones' }, { id: 'parts', itemKind: 'COMPONENT', parentId: null, name: 'RAM' }];
  const folders = [{ id: 'general-folder', poolId: 'ti', itemKind: null, parentId: null }, { id: 'stock-room', poolId: 'ti', itemKind: 'STOCK_ITEM', parentId: null }, { id: 'stock-shelf', poolId: 'ti', itemKind: 'STOCK_ITEM', parentId: 'stock-room' }, { id: 'foreign-folder', poolId: 'rh', itemKind: 'STOCK_ITEM', parentId: null }];
  const matches = (row: any, where: any = {}): boolean => Object.entries(where).every(([key, value]: [string, any]) => {
    if (value === undefined) return true;
    if (key === 'AND') return (Array.isArray(value) ? value : [value]).every(w => matches(row, w));
    if (key === 'OR') return value.some((w: any) => matches(row, w));
    if (value && typeof value === 'object') {
      if ('in' in value) return value.in.includes(row[key]);
      if ('not' in value) return row[key] !== value.not;
      if ('contains' in value) return String(row[key] || '').toLowerCase().includes(value.contains.toLowerCase());
    }
    return row[key] === value;
  });
  const hydrate = (a: any) => ({ ...a, pool: { id: a.poolId, name: a.poolId }, category: categories.find(c => c.id === a.categoryId), stockCategory: categories.find(c => c.id === a.stockCategoryId), stockFolder: folders.find(f => f.id === a.stockFolderId), customValues: [] });
  let active = true;
  const tx: any = {
    $queryRaw: async () => [],
    user: { findUnique: async () => ({ active: true, role: 'MANAGER', poolAccess: [{ poolId: 'ti' }, { poolId: 'rh' }] }) },
    pool: { findUnique: async ({ where }: any) => ({ id: where.id, active }) },
    category: { findMany: async () => categories, findUnique: async ({ where }: any) => categories.find(c => c.id === where.id) },
    folder: { findMany: async ({ where }: any) => folders.filter(f => matches(f, where)), findFirst: async ({ where }: any) => folders.find(f => matches(f, where)), findUnique: async ({ where }: any) => folders.find(f => f.id === where.id) },
    asset: {
      findMany: async ({ where, skip = 0, take = 1000 }: any) => state.assets.filter(a => matches(a, where)).slice(skip, skip + take).map(hydrate),
      findFirst: async ({ where }: any) => state.assets.find(a => matches(a, where)),
      count: async ({ where }: any) => state.assets.filter(a => matches(a, where)).length,
      groupBy: async ({ where }: any) => [...new Set(state.assets.filter(a => matches(a, where)).map(a => a.status))].map(status => ({ status, _count: { _all: state.assets.filter(a => matches(a, where) && a.status === status).length } })),
      update: async ({ where, data }: any) => { const row = state.assets.find(a => a.id === where.id)!; Object.assign(row, data); return { ...row }; },
    },
    assetMovement: { create: async ({ data }: any) => { state.movements.push(data); return data; } },
    assetComponent: { count: async () => 0 },
    customField: { findMany: async () => [] }, assetCustomValue: { findMany: async () => [] },
    stockOperation: { findUnique: async ({ where }: any) => state.operations.find(o => o.id === where.id), create: async ({ data }: any) => { state.operations.push(data); return data; } },
    auditLog: { create: async ({ data }: any) => { state.audits.push(data); return data; } },
    itemProfile: { create: async () => assert.fail('Serialized assets must never create loose balances'), update: async () => assert.fail('Serialized assets must never change loose balances') },
  };
  const originalTransaction = prisma.$transaction;
  const originalCategories = prisma.category.findMany, originalFolders = prisma.folder.findMany;
  (prisma as any).$transaction = async (work: (db: any) => Promise<any>) => {
    const before = structuredClone(state);
    try { return await work(tx); } catch (e) { state = before; throw e; }
  };
  prisma.category.findMany = tx.category.findMany; prisma.folder.findMany = tx.folder.findMany;
  t.after(() => { prisma.$transaction = originalTransaction; prisma.category.findMany = originalCategories; prisma.folder.findMany = originalFolders; });
  const app = Fastify();
  app.decorate('authenticate', async (request: any) => {
    request.user = { sub: 'manager', role: 'MANAGER' }; request.poolIds = request.headers['x-both-pools'] ? ['ti', 'rh'] : ['ti'];
    request.permissions = [PermissionCode.ASSET_MOVE, PermissionCode.STOCK_MANAGE, PermissionCode.ASSET_EDIT, PermissionCode.ASSET_DELETE].filter(p => p !== request.headers['x-without']);
  });
  app.decorate('requirePermission', (permission: PermissionCode) => async (request, reply) => { if (!hasPermission(request, permission)) reply.status(403).send({ message: 'Sem permissão.' }); });
  app.setErrorHandler((e: any, _request, reply) => reply.status(e instanceof ZodError ? 400 : e.statusCode || 500).send({ message: e.message }));
  app.register(async scope => { scope.addHook('onRequest', app.authenticate); scope.register(stockAssetRoutes, { prefix: '/stock' }); });
  app.register(assetRoutes, { prefix: '/assets' });
  await app.ready(); t.after(() => app.close());
  return { app, state: () => state, inactive: () => { active = false; }, receive: (assetIds = ['available', 'used']) => ({ requestId: randomUUID(), assetIds, categoryId: 'stock-child', folderId: 'stock-shelf', notes: 'Organização do inventário' }) };
}

test('send only selected assets, preserving identity, classification of origin, responsibility and status', async t => {
  const f = await fixture(t), before = structuredClone(f.state().assets);
  const response = await f.app.inject({ method: 'POST', url: '/stock/patrimonial/receive', payload: f.receive() });
  assert.equal(response.statusCode, 200, response.body); assert.equal(response.json().available, 1);
  for (const previous of before) {
    const after = f.state().assets.find(a => a.id === previous.id)!;
    const { stockEnteredAt, stockCategoryId, stockFolderId, ...retained } = after;
    const { stockEnteredAt: _at, stockCategoryId: _cat, stockFolderId: _folder, ...original } = previous;
    assert.deepEqual(retained, original);
    if (['available', 'used'].includes(after.id)) { assert.ok(stockEnteredAt); assert.equal(stockCategoryId, 'stock-child'); assert.equal(stockFolderId, 'stock-shelf'); }
    else assert.deepEqual(after, previous);
  }
  assert.equal(f.state().audits.length, 2); assert.equal(f.state().movements.length, 2);
});

test('separate lists and stock status totals, including category/folder descendants and pagination', async t => {
  const f = await fixture(t);
  await f.app.inject({ method: 'POST', url: '/stock/patrimonial/receive', payload: f.receive(['available', 'used', 'reserved']) });
  const ordinary = await f.app.inject('/assets'); assert.deepEqual(ordinary.json().items.map((a: any) => a.id), ['unselected']);
  const stock = await f.app.inject('/assets?area=stock&folderId=stock-room&categoryId=stock&pageSize=1');
  assert.equal(stock.statusCode, 200, stock.body); assert.equal(stock.json().items.length, 1); assert.equal(stock.json().total, 3);
  assert.deepEqual(stock.json().summary, { total: 3, available: 1, inUse: 1, other: 1 });
  const search = await f.app.inject('/assets?area=stock&search=P-used&status=IN_USE'); assert.equal(search.json().total, 1); assert.equal(search.json().summary.available, 0);
  assert.equal((await f.app.inject('/assets?area=all')).json().total, 4);
});

test('a retry is idempotent and cannot reuse the operation ID for a different selection', async t => {
  const f = await fixture(t), payload = f.receive();
  const first = await f.app.inject({ method: 'POST', url: '/stock/patrimonial/receive', payload });
  const again = await f.app.inject({ method: 'POST', url: '/stock/patrimonial/receive', payload });
  assert.equal(again.statusCode, 200, again.body); assert.deepEqual(again.json(), first.json()); assert.equal(f.state().movements.length, 2);
  const conflict = await f.app.inject({ method: 'POST', url: '/stock/patrimonial/receive', payload: { ...payload, assetIds: ['unselected'] } });
  assert.equal(conflict.statusCode, 409); assert.equal(f.state().assets.find(a => a.id === 'unselected').stockEnteredAt, null);
});

test('invalid batches never move a subset: archived, inaccessible, missing, duplicate and oversized selections', async t => {
  const f = await fixture(t);
  for (const [ids, expected] of [[['available', 'archived'], 409], [['available', 'foreign'], 404], [['available', 'missing'], 404], [['available', 'available'], 400], [[], 400], [Array.from({ length: 201 }, (_, i) => String(i)), 400]] as Array<[string[], number]>) {
    const response = await f.app.inject({ method: 'POST', url: '/stock/patrimonial/receive', payload: f.receive(ids) });
    assert.equal(response.statusCode, expected, response.body);
    assert.ok(f.state().assets.every(a => !a.stockEnteredAt)); assert.equal(f.state().movements.length, 0);
  }
});

test('stock classification cannot use general/component categories or folders from another sector/domain', async t => {
  const f = await fixture(t);
  for (const [change, expected] of [[{ categoryId: 'general' }, 409], [{ categoryId: 'parts' }, 409], [{ folderId: 'general-folder' }, 400], [{ folderId: 'foreign-folder' }, 400], [{ categoryId: 'missing' }, 400]] as const) {
    const response = await f.app.inject({ method: 'POST', url: '/stock/patrimonial/receive', payload: { ...f.receive(), ...change } });
    assert.equal(response.statusCode, expected, response.body); assert.equal(f.state().movements.length, 0);
  }
});

test('both permissions and an active authorized sector are required', async t => {
  const f = await fixture(t);
  for (const permission of ['STOCK_MANAGE', 'ASSET_MOVE']) {
    const response = await f.app.inject({ method: 'POST', url: '/stock/patrimonial/receive', headers: { 'x-without': permission }, payload: f.receive() });
    assert.equal(response.statusCode, 403, response.body);
  }
  f.inactive();
  const response = await f.app.inject({ method: 'POST', url: '/stock/patrimonial/receive', payload: f.receive() });
  assert.equal(response.statusCode, 400, response.body); assert.equal(f.state().movements.length, 0);
});

test('return to Assets preserves all identity fields and can safely be retried', async t => {
  const f = await fixture(t), before = structuredClone(f.state().assets);
  await f.app.inject({ method: 'POST', url: '/stock/patrimonial/receive', payload: f.receive() });
  const payload = { requestId: randomUUID(), assetIds: ['used'], notes: 'Retorno para gestão patrimonial' };
  for (let i = 0; i < 2; i++) {
    const response = await f.app.inject({ method: 'POST', url: '/stock/patrimonial/return', payload }); assert.equal(response.statusCode, 200, response.body);
  }
  assert.deepEqual(f.state().assets.find(a => a.id === 'used'), before.find(a => a.id === 'used'));
  assert.ok(f.state().assets.find(a => a.id === 'available').stockEnteredAt); assert.equal(f.state().movements.length, 3);
  assert.deepEqual((await f.app.inject('/assets?area=stock')).json().summary, { total: 1, available: 1, inUse: 0, other: 0 });
});

test('status changes immediately update available stock; editing stock assets additionally requires STOCK_MANAGE', async t => {
  const f = await fixture(t);
  await f.app.inject({ method: 'POST', url: '/stock/patrimonial/receive', payload: f.receive(['available']) });
  const forbidden = await f.app.inject({ method: 'PUT', url: '/assets/available', headers: { 'x-without': 'STOCK_MANAGE' }, payload: { status: 'IN_USE' } }); assert.equal(forbidden.statusCode, 403, forbidden.body);
  const response = await f.app.inject({ method: 'PUT', url: '/assets/available', payload: { status: 'IN_USE', responsible: 'Outra pessoa' } }); assert.equal(response.statusCode, 200, response.body);
  assert.deepEqual((await f.app.inject('/assets?area=stock')).json().summary, { total: 1, available: 0, inUse: 1, other: 0 });
});

test('moving a managed asset to another authorized sector clears both folders and keeps its Stock category', async t => {
  const f = await fixture(t);
  await f.app.inject({ method: 'POST', url: '/stock/patrimonial/receive', payload: f.receive(['available']) });
  const response = await f.app.inject({ method: 'PUT', url: '/assets/available', payload: { poolId: 'rh' } });
  // The manager can write both sectors, but this request's visible scope only
  // includes TI. The ordinary transfer must respect that scope as well.
  assert.equal(response.statusCode, 404, response.body);
  assert.equal(f.state().assets.find(a => a.id === 'available').stockFolderId, 'stock-shelf');
  const allowed = await f.app.inject({ method: 'PUT', url: '/assets/available', headers: { 'x-both-pools': 'true' }, payload: { poolId: 'rh' } });
  assert.equal(allowed.statusCode, 200, allowed.body);
  const current = f.state().assets.find(a => a.id === 'available');
  assert.equal(current.poolId, 'rh'); assert.equal(current.folderId, null); assert.equal(current.stockFolderId, null);
  assert.equal(current.stockCategoryId, 'stock-child'); assert.ok(current.stockEnteredAt);
});

test('archived Stock assets stay out of available totals and cannot bypass STOCK_MANAGE on reactivation', async t => {
  const f = await fixture(t);
  await f.app.inject({ method: 'POST', url: '/stock/patrimonial/receive', payload: f.receive(['available']) });
  const archived = await f.app.inject({ method: 'DELETE', url: '/assets/available' }); assert.equal(archived.statusCode, 200, archived.body);
  const list = await f.app.inject('/assets?area=stock&archived=all'); assert.deepEqual(list.json().summary, { total: 1, available: 0, inUse: 0, other: 1 });
  const denied = await f.app.inject({ method: 'POST', url: '/assets/available/reactivate', headers: { 'x-without': 'STOCK_MANAGE' } }); assert.equal(denied.statusCode, 403, denied.body);
  const restored = await f.app.inject({ method: 'POST', url: '/assets/available/reactivate' }); assert.equal(restored.statusCode, 200, restored.body);
  assert.deepEqual((await f.app.inject('/assets?area=stock')).json().summary, { total: 1, available: 1, inUse: 0, other: 0 });
});

test('reject batches containing an already managed item before changing any other selected asset', async t => {
  const f = await fixture(t);
  await f.app.inject({ method: 'POST', url: '/stock/patrimonial/receive', payload: f.receive(['available']) });
  const response = await f.app.inject({ method: 'POST', url: '/stock/patrimonial/receive', payload: f.receive(['used', 'available']) });
  assert.equal(response.statusCode, 409, response.body); assert.equal(f.state().assets.find(a => a.id === 'used').stockEnteredAt, null); assert.equal(f.state().movements.length, 1);
});
