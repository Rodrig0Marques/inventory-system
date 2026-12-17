import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { ZodError } from 'zod';
import { ItemKind, type Prisma } from '@prisma/client';
import { prisma } from '../src/plugins/prisma.js';
import { stockRoutes } from '../src/modules/stock/routes.js';
import { categoryRoutes } from '../src/modules/categories/routes.js';
import { folderRoutes } from '../src/modules/folders/routes.js';
import { assertCategoryKind, categoryPaths, effectiveKind } from '../src/modules/stock/classification.js';

const branches = [
  { id: 'ram', name: 'RAM', parentId: null, itemKind: ItemKind.COMPONENT },
  { id: 'ddr4', name: 'DDR4', parentId: 'ram', itemKind: ItemKind.COMPONENT },
  { id: '4gb4', name: '4 GB', parentId: 'ddr4', itemKind: ItemKind.COMPONENT },
  { id: 'ddr3', name: 'DDR3', parentId: 'ram', itemKind: ItemKind.COMPONENT },
  { id: '4gb3', name: '4 GB', parentId: 'ddr3', itemKind: ItemKind.COMPONENT },
  { id: 'finished', name: 'Produtos completos', parentId: null, itemKind: ItemKind.STOCK_ITEM },
  { id: 'general', name: 'Geral', parentId: null, itemKind: null },
];

test('RAM specifications inherit their domain; identical leaf names retain distinct full paths', () => {
  assert.equal(effectiveKind(branches, '4gb4'), 'COMPONENT');
  assert.throws(() => assertCategoryKind(branches, '4gb4', 'STOCK_ITEM'));
  const paths = categoryPaths(branches);
  assert.equal(paths.find(c => c.id === '4gb4')?.path, 'RAM / DDR4 / 4 GB');
  assert.equal(paths.find(c => c.id === '4gb3')?.path, 'RAM / DDR3 / 4 GB');
});

// Exercise the real HTTP handlers with an in-memory persistence adapter. This suite
// verifies business rules and contracts, not PostgreSQL locking or constraints.
async function fixture(t: TestContext) {
  const categories = structuredClone(branches);
  const profiles: any[] = [
    { id: 'keyboard', name: 'Teclado', kind: 'STOCK_ITEM', categoryId: 'finished', availableQty: 10 },
    { id: 'ram4', name: 'RAM DDR4 4 GB', kind: 'COMPONENT', categoryId: '4gb4', availableQty: 5 },
    { id: 'legacy', name: 'Antigo', kind: 'UNCLASSIFIED', categoryId: 'general', availableQty: 7 },
    { id: 'legacy-installed', name: 'Antigo instalado', kind: 'UNCLASSIFIED', categoryId: 'general', availableQty: 2 },
  ].map(p => ({ ...p, active: true, poolId: 'ti', folderId: p.kind === 'COMPONENT' ? 'part-shelf' : p.kind === 'STOCK_ITEM' ? 'shelf' : 'general-shelf', description: null, manufacturer: null, model: null, specifications: null }));
  const installations: any[] = [{ id: 'historic', profileId: 'legacy-installed', assetId: 'pc', quantity: 1, removedAt: new Date() }];
  const folders: any[] = [{ id: 'room', name: 'Sala', poolId: 'ti', parentId: null, itemKind: 'STOCK_ITEM' }, { id: 'shelf', name: 'Prateleira', poolId: 'ti', parentId: 'room', itemKind: 'STOCK_ITEM' }, { id: 'part-room', name: 'Sala', poolId: 'ti', parentId: null, itemKind: 'COMPONENT' }, { id: 'part-shelf', name: 'Prateleira', poolId: 'ti', parentId: 'part-room', itemKind: 'COMPONENT' }, { id: 'general-room', name: 'Sala', poolId: 'ti', parentId: null, itemKind: null }, { id: 'general-shelf', name: 'Prateleira', poolId: 'ti', parentId: 'general-room', itemKind: null }, { id: 'other-folder', name: 'Sala RH', poolId: 'rh', parentId: null, itemKind: 'STOCK_ITEM' }];
  const movements: any[] = [], audits: any[] = [], operations = new Map();
  const assets = [{ id: 'pc', poolId: 'ti', status: 'AVAILABLE', archivedAt: null }];
  const matches = (row: any, where: any = {}): boolean => Object.entries(where).every(([key, value]: [string, any]) => {
    if (value === undefined) return true;
    if (key === 'NOT') return !matches(row, value);
    if (value && typeof value === 'object' && 'in' in value) return value.in.includes(row[key]);
    if (value && typeof value === 'object' && 'gte' in value) return row[key] >= value.gte;
    return row[key] === value;
  });
  const hydrate = (row: any) => ({ ...row, pool: { id: row.poolId, name: row.poolId }, category: categories.find(c => c.id === row.categoryId), components: installations.filter(c => c.profileId === row.id && !c.removedAt), _count: { components: installations.filter(c => c.profileId === row.id).length } });
  const update = ({ where, data }: any) => {
    const row = profiles.find(p => p.id === where.id);
    for (const [key, value] of Object.entries(data) as any) row[key] = value?.increment !== undefined ? row[key] + value.increment : value?.decrement !== undefined ? row[key] - value.decrement : value;
    return { ...row };
  };
  const tx = {
    $queryRaw: async () => [],
    user: { findUnique: async () => ({ active: true, role: 'ADMIN', poolAccess: [] }) },
    pool: { findUnique: async ({ where }: any) => ({ id: where.id, active: true }) },
    category: {
      findMany: async ({ where }: any = {}) => structuredClone(categories.filter(c => matches(c, where)).map(c => ({ ...c, _count: { assets: 0, nonPatrimonialItems: 0 }, assetTypes: [], customFields: [] }))),
      create: async ({ data }: any) => { const row = { id: randomUUID(), itemKind: null, parentId: null, ...data }; categories.push(row); return row; },
      update: async ({ where, data }: any) => { const row = categories.find(c => c.id === where.id)!; Object.assign(row, data); return row; },
    },
    folder: {
      findMany: async ({ where }: any) => folders.filter(f => matches(f, where)),
      findFirst: async ({ where, include }: any) => { const row = folders.find(f => matches(f, where)); return row && { ...row, ...(include ? { _count: { assets: 0, children: folders.filter(f => f.parentId === row.id).length, profiles: profiles.filter(p => p.folderId === row.id).length } } : {}) }; },
      create: async ({ data }: any) => { const row = { id: randomUUID(), itemKind: null, parentId: null, ...data }; folders.push(row); return row; },
      delete: async () => assert.fail('An occupied folder must never be deleted'),
    },
    itemProfile: {
      findMany: async ({ where }: any) => profiles.filter(p => matches(p, where)).map(hydrate),
      findFirst: async ({ where }: any) => profiles.find(p => matches(p, where)),
      findUnique: async ({ where }: any) => profiles.find(p => where.id ? p.id === where.id : matches(p, where.poolId_kind_name)),
      findUniqueOrThrow: async ({ where }: any) => profiles.find(p => p.id === where.id),
      create: async ({ data }: any) => { const row = { id: randomUUID(), active: true, folderId: null, ...data }; profiles.push(row); return row; },
      update: async (args: any) => update(args),
      updateMany: async ({ where, data }: any) => { const row = profiles.find(p => matches(p, where)); if (!row) return { count: 0 }; update({ where: { id: row.id }, data }); return { count: 1 }; },
    },
    asset: { findMany: async ({ where }: any) => assets.filter(a => matches(a, where)) },
    assetComponent: {
      count: async ({ where }: any) => installations.filter(c => matches(c, where)).length,
      create: async ({ data }: any) => { const row = { id: randomUUID(), removedAt: null, ...data }; installations.push(row); return row; },
    },
    stockMovement: {
      create: async ({ data }: any) => { const row = { id: randomUUID(), ...data }; movements.push(row); return row; },
      createMany: async ({ data }: any) => { movements.push(...data); return { count: data.length }; },
      findMany: async ({ where }: any) => movements.filter(m => matches(profiles.find(p => p.id === m.profileId), where.profile)).map(m => ({ ...m, profile: hydrate(profiles.find(p => p.id === m.profileId)) })),
      count: async ({ where }: any) => movements.filter(m => matches(profiles.find(p => p.id === m.profileId), where.profile)).length,
    },
    stockOperation: { findUnique: async ({ where }: any) => operations.get(where.id), create: async ({ data }: any) => { operations.set(data.id, data); return data; } },
    auditLog: { create: async ({ data }: any) => { audits.push(data); return data; } },
  };
  // Prisma exposes methods through proxies without value descriptors, so restore
  // these explicit overrides after each sequential test instead of mock.method.
  const transaction = prisma.$transaction, findMovements = prisma.stockMovement.findMany, countMovements = prisma.stockMovement.count;
  (prisma as any).$transaction = async (work: (db: Prisma.TransactionClient) => Promise<any>) => work(tx as unknown as Prisma.TransactionClient);
  (prisma.stockMovement as any).findMany = tx.stockMovement.findMany;
  (prisma.stockMovement as any).count = tx.stockMovement.count;
  const findCategories = prisma.category.findMany, findFolders = prisma.folder.findMany;
  (prisma.category as any).findMany = tx.category.findMany; (prisma.folder as any).findMany = tx.folder.findMany;
  t.after(() => {
    prisma.category.findMany = findCategories; prisma.folder.findMany = findFolders;
    prisma.$transaction = transaction;
    prisma.stockMovement.findMany = findMovements;
    prisma.stockMovement.count = countMovements;
  });
  const app = Fastify();
  app.decorate('authenticate', async (request: any) => { request.user = { sub: 'admin', role: 'ADMIN' }; request.poolIds = null; });
  app.decorate('requirePermission', () => async (request, reply) => { if (request.headers['x-viewer']) reply.status(403).send({ message: 'Sem permissão.' }); });
  app.setErrorHandler((error: any, _request, reply) => { reply.status(error instanceof ZodError ? 400 : error.statusCode || 500).send({ message: error.message }); });
  app.register(stockRoutes, { prefix: '/stock' });
  app.register(categoryRoutes, { prefix: '/categories' });
  app.register(folderRoutes, { prefix: '/folders' });
  await app.ready(); t.after(() => app.close());
  return { app, profiles, movements, categories, installations, audits, folders };
}

test('catalogs isolate domains, category totals, folders and the pending queue', async t => {
  const { app } = await fixture(t);
  for (const [kind, ids, available] of [['STOCK_ITEM', ['keyboard'], 10], ['COMPONENT', ['ram4'], 5], ['UNCLASSIFIED', ['legacy', 'legacy-installed'], 9]] as const) {
    const response = await app.inject(`/stock/catalog?kind=${kind}&folderId=${kind === 'COMPONENT' ? 'part-room' : kind === 'STOCK_ITEM' ? 'room' : 'general-room'}`);
    assert.equal(response.statusCode, 200, response.body);
    assert.deepEqual(response.json().profiles.map((p: any) => p.id), ids);
    assert.equal(response.json().totals.available, available);
    if (kind === 'STOCK_ITEM') assert.ok(!response.json().categories.some((c: any) => c.id === 'ram'));
  }
});

test('new items require a domain, a compatible category and a folder in the same sector', async t => {
  const { app, profiles } = await fixture(t);
  const payload = { requestId: randomUUID(), poolId: 'ti', categoryId: '4gb4', name: 'Monitor', kind: 'STOCK_ITEM' };
  for (const [change, status] of [[{}, 409], [{ categoryId: 'finished', folderId: 'other-folder' }, 400], [{ kind: 'UNCLASSIFIED' }, 400], [{ kind: undefined }, 400]] as const) {
    const response = await app.inject({ method: 'POST', url: '/stock/profiles', payload: { ...payload, ...change } });
    assert.equal(response.statusCode, status, response.body);
  }
  assert.equal(profiles.length, 4);
  const response = await app.inject({ method: 'POST', url: '/stock/profiles', payload: { ...payload, categoryId: 'finished', folderId: 'shelf', initialAvailable: 4 } });
  assert.equal(response.statusCode, 201, response.body);
  assert.equal(response.json().availableQty, 4);
});

test('metadata edits cannot switch modules, change sector or use the other category domain', async t => {
  const { app, profiles } = await fixture(t);
  for (const [payload, status] of [[{ kind: 'COMPONENT' }, 400], [{ poolId: 'rh' }, 400], [{ categoryId: '4gb4' }, 409], [{ folderId: 'other-folder' }, 400]] as const) {
    const response = await app.inject({ method: 'PUT', url: '/stock/profiles/keyboard', payload });
    assert.equal(response.statusCode, status, response.body);
  }
  assert.equal(profiles[0].availableQty, 10);
  assert.equal(profiles[0].kind, 'STOCK_ITEM');
});

test('only electronic components can be installed, for both unit origins', async t => {
  const { app, installations, profiles } = await fixture(t);
  for (const profileId of ['keyboard', 'legacy']) for (const origin of ['FROM_STOCK', 'REGISTER_INSTALLED']) {
    const response = await app.inject({ method: 'POST', url: '/stock/assign', payload: { requestId: randomUUID(), poolId: 'ti', assetIds: ['pc'], components: [{ profileId, origin, quantity: 1 }] } });
    assert.equal(response.statusCode, 409, response.body);
  }
  assert.equal(installations.length, 1);
  const response = await app.inject({ method: 'POST', url: '/stock/assign', payload: { requestId: randomUUID(), poolId: 'ti', assetIds: ['pc'], components: [{ profileId: 'ram4', origin: 'FROM_STOCK', quantity: 2 }] } });
  assert.equal(response.statusCode, 200, response.body);
  const result = (await app.inject('/stock/catalog?kind=COMPONENT')).json();
  assert.deepEqual(result.totals, { available: 3, installed: 2, total: 5 });
  assert.equal(profiles[0].availableQty, 10);
});

test('legacy review preserves balances and IDs; historical installations prevent stock classification', async t => {
  const { app, profiles, audits } = await fixture(t);
  const invalid = await app.inject({ method: 'POST', url: '/stock/profiles/legacy-installed/classify', payload: { kind: 'STOCK_ITEM', categoryId: 'finished' } });
  assert.equal(invalid.statusCode, 409, invalid.body);
  const response = await app.inject({ method: 'POST', url: '/stock/profiles/legacy/classify', payload: { kind: 'STOCK_ITEM', categoryId: 'finished', name: 'Mouse antigo' } });
  assert.equal(response.statusCode, 200, response.body);
  assert.equal(response.json().availableQty, 7);
  assert.equal(response.json().id, 'legacy');
  assert.equal(profiles.find(p => p.id === 'legacy').kind, 'STOCK_ITEM');
  assert.ok(audits.some(a => a.action === 'CLASSIFY' && a.oldValue.availableQty === a.newValue.availableQty));
  const repeat = await app.inject({ method: 'POST', url: '/stock/profiles/legacy/classify', payload: { kind: 'COMPONENT', categoryId: 'ram' } });
  assert.equal(repeat.statusCode, 409, repeat.body);
});

test('unclassified balances cannot be moved or transferred; permission still guards classification', async t => {
  const { app } = await fixture(t);
  for (const [path, payload] of [['stock', { type: 'RECEIPT' }], ['transfer', { toPoolId: 'rh' }]] as const) {
    const response = await app.inject({ method: 'POST', url: `/stock/profiles/legacy/${path}`, payload: { requestId: randomUUID(), quantity: 1, notes: 'Teste', ...payload } });
    assert.equal(response.statusCode, 409, response.body);
  }
  const response = await app.inject({ method: 'POST', url: '/stock/profiles/legacy/classify', headers: { 'x-viewer': '1' }, payload: { kind: 'STOCK_ITEM', categoryId: 'finished' } });
  assert.equal(response.statusCode, 403);
});

test('receipts and history stay in their domain; transfers keep the kind and reset sector folders', async t => {
  const { app, profiles } = await fixture(t);
  const payload = { requestId: randomUUID(), type: 'RECEIPT', quantity: 3, notes: 'Compra' };
  const response = await app.inject({ method: 'POST', url: '/stock/profiles/keyboard/stock', payload });
  assert.equal(response.statusCode, 200, response.body);
  // Repeating the receipt is idempotent.
  assert.equal((await app.inject({ method: 'POST', url: '/stock/profiles/keyboard/stock', payload })).statusCode, 200);
  assert.equal(profiles[0].availableQty, 13);
  assert.equal((await app.inject('/stock/movements?kind=COMPONENT')).json().total, 0);
  assert.equal((await app.inject('/stock/movements?kind=STOCK_ITEM')).json().total, 1);
  const transfer = await app.inject({ method: 'POST', url: '/stock/profiles/keyboard/transfer', payload: { requestId: randomUUID(), toPoolId: 'rh', quantity: 4, notes: 'Reposição' } });
  assert.equal(transfer.statusCode, 200, transfer.body);
  const destination = profiles.find(p => p.poolId === 'rh');
  assert.equal(destination.kind, 'STOCK_ITEM'); assert.equal(destination.folderId, null);
  assert.equal(destination.availableQty + profiles[0].availableQty, 13);
});

test('category siblings are unique, while different parents can both contain 4 GB', async t => {
  const { app } = await fixture(t);
  for (const [payload, status] of [[{ name: '4 GB', parentId: 'ddr4' }, 409], [{ name: '4 GB', parentId: 'ram' }, 201], [{ name: 'RAM', itemKind: 'COMPONENT' }, 409], [{ name: 'Wrong kind', parentId: 'ram', itemKind: 'STOCK_ITEM' }, 409]] as const) {
    const response = await app.inject({ method: 'POST', url: '/categories', payload });
    assert.equal(response.statusCode, status, response.body);
  }
});

test('category moves and scope edits reject cycles and incompatible existing descendants', async t => {
  const { app, categories } = await fixture(t);
  for (const [id, payload, status] of [['ram', { parentId: 'ddr4' }, 400], ['ram', { parentId: 'finished' }, 409], ['general', { itemKind: 'COMPONENT' }, 409], ['ram', { itemKind: null, parentId: 'finished' }, 409]] as const) {
    const response = await app.inject({ method: 'PUT', url: `/categories/${id}`, payload });
    assert.equal(response.statusCode, status, response.body);
  }
  assert.equal(categories.find(c => c.id === 'ram')?.parentId, null);
});

test('a folder containing item definitions cannot be deleted even without assets', async t => {
  const { app } = await fixture(t);
  const response = await app.inject({ method: 'DELETE', url: '/folders/shelf' });
  assert.equal(response.statusCode, 409, response.body);
});


test('each module lists only its own category and folder tree; general inventory stays separate', async t => {
  const { app } = await fixture(t);
  for (const [query, categoryIds, folderIds] of [
    ['STOCK_ITEM', ['finished'], ['room','shelf','other-folder']],
    ['COMPONENT', ['ram','ddr4','4gb4','ddr3','4gb3'], ['part-room','part-shelf']],
    ['GENERAL', ['general'], ['general-room','general-shelf']],
  ] as const) {
    const categories = await app.inject('/categories?kind=' + query);
    assert.equal(categories.statusCode, 200, categories.body);
    assert.deepEqual(categories.json().map((c: any) => c.id), categoryIds);
    const folders = await app.inject('/folders?kind=' + query);
    assert.equal(folders.statusCode, 200, folders.body);
    assert.deepEqual(folders.json().map((f: any) => f.id), folderIds);
  }
  const defaults = await app.inject('/categories');
  assert.deepEqual(defaults.json().map((c: any) => c.id), ['general']);
  for (const path of ['/stock/catalog?kind=STOCK_ITEM&folderId=part-room', '/stock/catalog?kind=COMPONENT&folderId=room']) {
    const response = await app.inject(path); assert.equal(response.statusCode, 404, response.body);
  }
});

test('identically named roots can coexist in each area and editing one leaves the others intact', async t => {
  const { app, categories } = await fixture(t);
  const created: any[] = [];
  for (const itemKind of [null, 'STOCK_ITEM', 'COMPONENT']) {
    const response = await app.inject({ method: 'POST', url: '/categories', payload: { name: 'Reserva', itemKind } });
    assert.equal(response.statusCode, 201, response.body); created.push(response.json());
    const duplicate = await app.inject({ method: 'POST', url: '/categories', payload: { name: 'Reserva', itemKind } });
    assert.equal(duplicate.statusCode, 409, duplicate.body);
  }
  const renamed = await app.inject({ method: 'PUT', url: '/categories/' + created[1].id, payload: { name: 'Reserva de estoque' } });
  assert.equal(renamed.statusCode, 200, renamed.body);
  assert.equal(categories.find(c => c.id === created[2].id)?.name, 'Reserva');
  const moved = await app.inject({ method: 'PUT', url: '/categories/' + created[1].id, payload: { parentId: 'ram' } });
  assert.equal(moved.statusCode, 409, moved.body);
});

test('folder creation inherits the module and rejects parents from another module or sector', async t => {
  const { app, folders } = await fixture(t);
  for (const itemKind of [null, 'STOCK_ITEM', 'COMPONENT']) {
    const response = await app.inject({ method: 'POST', url: '/folders', payload: { name: 'Nova reserva', itemKind, poolId: 'ti' } });
    assert.equal(response.statusCode, 201, response.body);
    assert.equal(response.json().itemKind, itemKind);
  }
  for (const [payload, status] of [
    [{ name: 'Sala', itemKind: 'STOCK_ITEM', poolId: 'ti' }, 409],
    [{ name: 'Inválida', itemKind: 'COMPONENT', poolId: 'ti', parentId: 'room' }, 409],
    [{ name: 'Outro setor', itemKind: 'STOCK_ITEM', poolId: 'ti', parentId: 'other-folder' }, 400],
    [{ name: 'Herdada', poolId: 'ti', parentId: 'part-room' }, 201],
  ] as const) {
    const response = await app.inject({ method: 'POST', url: '/folders', payload });
    assert.equal(response.statusCode, status, response.body);
    if (status === 201) assert.equal(response.json().itemKind, 'COMPONENT');
  }
  assert.equal(folders.filter(f => f.name === 'Nova reserva').length, 3);
});

test('general and other-module categories/folders cannot be reused by stock profiles', async t => {
  const { app } = await fixture(t);
  for (const payload of [{ categoryId: 'general' }, { categoryId: 'ram' }, { folderId: 'part-shelf' }, { folderId: 'general-shelf' }]) {
    const response = await app.inject({ method: 'PUT', url: '/stock/profiles/keyboard', payload });
    assert.equal(response.statusCode, 'folderId' in payload ? 400 : 409, response.body);
  }
  const response = await app.inject({ method: 'POST', url: '/stock/profiles/legacy/classify', payload: { kind: 'STOCK_ITEM', categoryId: 'finished' } });
  assert.equal(response.statusCode, 200, response.body);
  assert.equal(response.json().folderId, null);
  assert.equal(response.json().availableQty, 7);
});
