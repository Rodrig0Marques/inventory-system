import type { FastifyInstance } from 'fastify';
import { ItemKind, PermissionCode, Prisma, StockMovementType } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../plugins/prisma.js';
import { audit } from '../../utils/audit.js';
import { fail, assertPool, poolScope, requireAsset, writablePool, descendants } from '../../utils/access.js';
import { operation, serial } from '../../utils/transaction.js';
import { attachComponents, componentsSchema } from './service.js';
import { afterRemoval, stockTotals } from './domain.js';
import { resolveTransferProfile } from './transfers.js';
import { assertClassified, assertReclassification, effectiveKind, validateProfileLinks } from './classification.js';
import { stockAssetRoutes } from './patrimonial.js';

const profileSchema = z.object({
  kind: z.enum(['STOCK_ITEM', 'COMPONENT']), folderId: z.string().min(1).nullable().optional(),
  poolId: z.string().min(1), categoryId: z.string().min(1), name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(4000).optional().nullable(),
  manufacturer: z.string().trim().max(200).optional().nullable(), model: z.string().trim().max(200).optional().nullable(),
  specifications: z.string().trim().max(8000).optional().nullable(),
});
const idSchema = z.object({ id: z.string().min(1) });
const requestId = z.string().uuid();

async function accessibleProfile(request: Parameters<typeof assertPool>[0], id: string, tx: Prisma.TransactionClient = prisma) {
  const profile = await tx.itemProfile.findFirst({ where: { id, ...poolScope(request) } });
  if (!profile) fail(404, 'Perfil de item não encontrado ou sem acesso.');
  return profile;
}

export async function stockRoutes(app: FastifyInstance) {
  app.addHook('onRequest', app.authenticate);
  const write = { preHandler: app.requirePermission(PermissionCode.STOCK_MANAGE) };
  app.register(stockAssetRoutes);

  app.get('/catalog', async request => {
    const q = z.object({ kind: z.nativeEnum(ItemKind).default(ItemKind.STOCK_ITEM), folderId: z.string().optional(), poolId: z.string().optional(), active: z.enum(['true', 'false', 'all']).default('true') }).parse(request.query);
    const scope = poolScope(request, q.poolId);
    const itemKind = q.kind === ItemKind.UNCLASSIFIED ? null : q.kind;
    const [profiles, categories, folders] = await prisma.$transaction(async tx => Promise.all([
      tx.itemProfile.findMany({ where: { ...scope, kind: q.kind, ...(q.active === 'all' ? {} : { active: q.active === 'true' }) }, include: {
        pool: { select: { id: true, name: true } }, category: true, folder: true,
        _count: { select: { components: true } },
        components: { where: { removedAt: null, asset: scope }, select: { quantity: true } },
      }, orderBy: { name: 'asc' } }),
      tx.category.findMany({ where: { itemKind }, orderBy: { name: 'asc' } }),
      q.folderId ? tx.folder.findMany({ where: { ...scope, itemKind }, select: { id: true, parentId: true } }) : [],
    ]), { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    const items = profiles.map(({ components, ...profile }) => ({ ...profile, ...stockTotals(profile.availableQty, components.reduce((n, c) => n + c.quantity, 0)) }));
    if (q.folderId && !folders.some(f => f.id === q.folderId)) fail(404, 'Pasta não encontrada ou sem acesso.');
    const folderIds = q.folderId ? new Set(descendants(folders, q.folderId)) : null;
    const filteredItems = folderIds ? items.filter(p => p.folderId && folderIds.has(p.folderId)) : items;
    const tree = categories.map(c => {
      const ids = new Set(descendants(categories, c.id));
      const sub = filteredItems.filter(p => ids.has(p.categoryId));
      const available = sub.reduce((n, p) => n + p.available, 0);
      const installed = sub.reduce((n, p) => n + p.installed, 0);
      return { ...c, effectiveKind: effectiveKind(categories, c.id), ...stockTotals(available, installed), profileCount: sub.length };
    });
    return { profiles: filteredItems, categories: tree,
      totals: stockTotals(filteredItems.reduce((n, p) => n + p.available, 0), filteredItems.reduce((n, p) => n + p.installed, 0)) };
  });

  app.post('/profiles', write, async (request, reply) => {
    const { initialAvailable, requestId: opId, ...data } = profileSchema.extend({
      initialAvailable: z.number().int().min(0).max(1000000).default(0), requestId,
    }).parse(request.body);
    const result = await operation(request, opId, 'CREATE_PROFILE', { data, initialAvailable }, async tx => { await writablePool(request, data.poolId, tx); }, async tx => {
      await validateProfileLinks(tx, data);
      const duplicate = await tx.itemProfile.findUnique({ where: { poolId_kind_name: { poolId: data.poolId, kind: data.kind, name: data.name } } });
      if (duplicate) fail(409, duplicate.active ? 'Já existe um perfil com esse nome no Setor.' : 'Este nome pertence a um perfil arquivado. Consulte os arquivados e reative o perfil.');
      const profile = await tx.itemProfile.create({ data: { ...data, availableQty: initialAvailable } });
      if (initialAvailable) await tx.stockMovement.create({ data: {
        profileId: profile.id, userId: request.user.sub, operationId: opId, type: StockMovementType.RECEIPT,
        quantity: initialAvailable, availableAfter: initialAvailable, notes: 'Saldo inicial disponível.',
      } });
      await audit(request, 'CREATE', 'ItemProfile', profile.id, undefined, profile, tx);
      return profile;
    });
    return reply.status(201).send(result);
  });

  app.put('/profiles/:id', write, async request => {
    const { id } = idSchema.parse(request.params);
    // Pool cannot be changed directly: doing so would move all installed components silently.
    const data = profileSchema.omit({ poolId: true, kind: true }).partial().strict().parse(request.body);
    return serial(async tx => {
      const before = await accessibleProfile(request, id, tx);
      await writablePool(request, before.poolId, tx);
      await validateProfileLinks(tx, { ...before, ...data });
      const after = await tx.itemProfile.update({ where: { id }, data });
      await audit(request, 'UPDATE', 'ItemProfile', id, before, after, tx);
      return after;
    });
  });

  app.post('/profiles/:id/classify', write, async request => {
    const { id } = idSchema.parse(request.params);
    const data = z.object({ name: z.string().trim().min(1).max(200).optional(), kind: z.enum(['STOCK_ITEM', 'COMPONENT']), categoryId: z.string().min(1), folderId: z.string().min(1).nullable().optional() }).strict().parse(request.body);
    return serial(async tx => {
      const before = await accessibleProfile(request, id, tx);
      await writablePool(request, before.poolId, tx);
      const history = await tx.assetComponent.count({ where: { profileId: id } });
      assertReclassification(before.kind, data.kind, history > 0);
      const classification = { ...data, folderId: data.folderId ?? null };
      await validateProfileLinks(tx, { ...before, ...classification });
      if (await tx.itemProfile.findFirst({ where: { poolId: before.poolId, kind: data.kind, name: data.name ?? before.name, NOT: { id } } })) fail(409, 'Já existe um cadastro com esse nome no módulo de destino. Renomeie o cadastro antes de classificar.');
      const after = await tx.itemProfile.update({ where: { id }, data: classification });
      await audit(request, 'CLASSIFY', 'ItemProfile', id, before, after, tx);
      return after;
    });
  });

  app.delete('/profiles/:id', write, async request => {
    const { id } = idSchema.parse(request.params);
    return serial(async tx => {
      const profile = await accessibleProfile(request, id, tx);
      await writablePool(request, profile.poolId, tx);
      const installed = await tx.assetComponent.count({ where: { profileId: id, removedAt: null } });
      if (profile.availableQty || installed) fail(409, 'Esvazie o saldo disponível e os componentes instalados antes de arquivar o perfil.');
      await tx.itemProfile.update({ where: { id }, data: { active: false } });
      await audit(request, 'ARCHIVE', 'ItemProfile', id, profile, { active: false }, tx);
      return { message: 'Perfil arquivado; o histórico foi preservado.' };
    });
  });

  app.post('/profiles/:id/stock', write, async request => {
    const { id } = idSchema.parse(request.params);
    const body = z.object({ requestId, type: z.enum(['RECEIPT', 'WITHDRAWAL']), quantity: z.number().int().min(1).max(1000000), notes: z.string().trim().min(3).max(2000) }).parse(request.body);
    return operation(request, body.requestId, 'STOCK_CHANGE', { id, ...body }, async tx => {
      const p = await accessibleProfile(request, id, tx); await writablePool(request, p.poolId, tx);
    }, async tx => {
      const before = await accessibleProfile(request, id, tx);
      assertClassified(before.kind);
      if (!before.active) fail(409, 'Perfil arquivado.');
      if (body.type === 'WITHDRAWAL' && before.availableQty < body.quantity) fail(409, 'Saldo disponível insuficiente.');
      const after = await tx.itemProfile.update({ where: { id }, data: { availableQty: { increment: body.type === 'RECEIPT' ? body.quantity : -body.quantity } } });
      await tx.stockMovement.create({ data: { profileId: id, userId: request.user.sub, operationId: body.requestId,
        type: body.type, quantity: body.quantity, availableAfter: after.availableQty, notes: body.notes } });
      await audit(request, body.type, 'ItemProfile', id, before, after, tx);
      return { message: 'Saldo atualizado.', available: after.availableQty };
    });
  });

  app.post('/profiles/:id/transfer', write, async request => {
    const { id } = idSchema.parse(request.params);
    const body = z.object({ requestId, toPoolId: z.string().min(1), quantity: z.number().int().min(1).max(1_000_000), notes: z.string().trim().min(3).max(2000) }).parse(request.body);
    return operation(request, body.requestId, 'TRANSFER_AVAILABLE_COMPONENTS', { id, ...body }, async tx => {
      const source = await accessibleProfile(request, id, tx);
      await writablePool(request, source.poolId, tx);
      await writablePool(request, body.toPoolId, tx);
    }, async tx => {
      const source = await accessibleProfile(request, id, tx);
      assertClassified(source.kind);
      if (!source.active) fail(409, 'Reative o perfil antes de transferir.');
      if (source.poolId === body.toPoolId) fail(400, 'Selecione um Setor de destino diferente.');
      if (source.availableQty < body.quantity) fail(409, 'Saldo disponível insuficiente. Unidades instaladas não podem ser transferidas por esta operação.');
      const destination = await resolveTransferProfile(tx, source, body.toPoolId);
      const from = await tx.itemProfile.update({ where: { id: source.id }, data: { availableQty: { decrement: body.quantity } } });
      const to = await tx.itemProfile.update({ where: { id: destination.id }, data: { availableQty: { increment: body.quantity } } });
      await tx.stockMovement.createMany({ data: [
        { profileId: source.id, userId: request.user.sub, operationId: body.requestId, type: 'TRANSFER_OUT', quantity: body.quantity, availableAfter: from.availableQty, notes: body.notes },
        { profileId: destination.id, userId: request.user.sub, operationId: body.requestId, type: 'TRANSFER_IN', quantity: body.quantity, availableAfter: to.availableQty, notes: body.notes },
      ] });
      await audit(request, 'TRANSFER_AVAILABLE', 'ItemProfile', source.id, { source, destination }, { fromPoolId: source.poolId, toPoolId: body.toPoolId, quantity: body.quantity, sourceAvailable: from.availableQty, destinationAvailable: to.availableQty, notes: body.notes }, tx);
      return { message: 'Unidades disponíveis transferidas. O total global e as unidades instaladas foram preservados.', source: { id: from.id, available: from.availableQty }, destination: { id: to.id, available: to.availableQty } };
    });
  });

  app.post('/profiles/:id/reactivate', write, async request => {
    const { id } = idSchema.parse(request.params);
    return serial(async tx => {
      const previous = await accessibleProfile(request, id, tx);
      await writablePool(request, previous.poolId, tx);
      const updated = await tx.itemProfile.update({ where: { id }, data: { active: true } });
      if (!previous.active) await audit(request, 'REACTIVATE', 'ItemProfile', id, previous, updated, tx);
      return updated;
    });
  });

  app.post('/assign', write, async request => {
    const body = z.object({ requestId, poolId: z.string().min(1), assetIds: z.array(z.string().min(1)).min(1).max(200), components: componentsSchema }).parse(request.body);
    if (!body.components.length) fail(400, 'Selecione ao menos um componente.');
    if (new Set(body.assetIds).size !== body.assetIds.length) fail(400, 'Ativos duplicados no lote.');
    return operation(request, body.requestId, 'ASSIGN', body, async tx => { await writablePool(request, body.poolId, tx); }, async tx => {
      const assets = await tx.asset.findMany({ where: { id: { in: body.assetIds }, poolId: body.poolId } });
      if (assets.length !== body.assetIds.length) fail(404, 'Um ou mais ativos não existem no Setor autorizado.');
      const componentIds = await attachComponents(tx, request, assets, body.components, body.requestId);
      return { message: 'Componentes associados.', assets: assets.length, componentIds };
    });
  });

  app.get('/assets/:id/components', async request => {
    const { id } = idSchema.parse(request.params);
    await requireAsset(request, id);
    return prisma.assetComponent.findMany({ where: { assetId: id, removedAt: null, profile: poolScope(request) }, include: { profile: { include: { category: true } } }, orderBy: { installedAt: 'asc' } });
  });

  app.post('/components/:id/remove', write, async request => {
    const { id } = idSchema.parse(request.params);
    const body = z.object({ requestId, quantity: z.number().int().min(1).max(1000000), disposition: z.enum(['RETURN_TO_STOCK', 'RETIRE_INSTALLED']), notes: z.string().trim().min(3).max(2000) }).parse(request.body);
    const authorize = async (tx: Prisma.TransactionClient) => {
      const c = await tx.assetComponent.findFirst({ where: { id, asset: poolScope(request), profile: poolScope(request) }, include: { profile: true } });
      if (!c) fail(404, 'Componente não encontrado ou sem acesso.');
      await writablePool(request, c.profile.poolId, tx);
    };
    return operation(request, body.requestId, 'REMOVE_COMPONENT', { id, ...body }, authorize, async tx => {
      const current = await tx.assetComponent.findUniqueOrThrow({ where: { id }, include: { profile: true } });
      if (current.removedAt || body.quantity > current.quantity) fail(409, 'Quantidade maior que a quantidade instalada ou componente já removido.');
      const next = afterRemoval(current.profile.availableQty, current.quantity, body.quantity, body.disposition);
      const full = body.quantity === current.quantity;
      await tx.assetComponent.update({ where: { id }, data: full ? { removedAt: new Date() } : { quantity: { decrement: body.quantity } } });
      const profile = await tx.itemProfile.update({ where: { id: current.profileId }, data: { availableQty: next.available } });
      await tx.stockMovement.create({ data: { profileId: profile.id, assetId: current.assetId, userId: request.user.sub, operationId: body.requestId,
        type: body.disposition, quantity: body.quantity, availableAfter: profile.availableQty, notes: body.notes } });
      await audit(request, body.disposition, 'AssetComponent', id, { quantity: current.quantity }, body, tx);
      return { message: body.disposition === 'RETURN_TO_STOCK' ? 'Componente devolvido ao disponível.' : 'Componente baixado do inventário.' };
    });
  });

  app.get('/movements', async request => {
    const q = z.object({ kind: z.nativeEnum(ItemKind).default(ItemKind.STOCK_ITEM), poolId: z.string().optional(), profileId: z.string().optional(), page: z.coerce.number().int().min(1).default(1) }).parse(request.query);
    const where: Prisma.StockMovementWhereInput = { profileId: q.profileId, profile: { ...poolScope(request, q.poolId), kind: q.kind } };
    const [items, total] = await Promise.all([
      prisma.stockMovement.findMany({ where, include: { profile: { select: { name: true, pool: { select: { name: true } } } } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (q.page - 1) * 50, take: 50 }),
      prisma.stockMovement.count({ where }),
    ]);
    return { items, total, page: q.page, pageSize: 50 };
  });
}
