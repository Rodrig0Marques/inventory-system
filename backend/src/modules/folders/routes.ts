import type { FastifyInstance } from 'fastify';
import { PermissionCode } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../plugins/prisma.js';
import { audit } from '../../utils/audit.js';
import { fail, poolScope, writablePool } from '../../utils/access.js';
import { serial } from '../../utils/transaction.js';
import { structureScope } from '../stock/classification.js';

export async function folderRoutes(app: FastifyInstance) {
  app.addHook('onRequest', app.authenticate);
  const createPermission = { preHandler: app.requirePermission(PermissionCode.FOLDER_CREATE) };
  const deletePermission = { preHandler: app.requirePermission(PermissionCode.FOLDER_DELETE) };
  app.get('/', async request => {
    const q = z.object({ poolId: z.string().optional(), kind: z.enum(['GENERAL', 'STOCK_ITEM', 'COMPONENT', 'ALL']).default('GENERAL') }).parse(request.query);
    return prisma.folder.findMany({ where: { ...poolScope(request, q.poolId), ...structureScope(q.kind) }, include: { pool: true, _count: { select: { assets: { where: { ...poolScope(request), stockEnteredAt: null } }, stockAssets: { where: poolScope(request) }, children: { where: poolScope(request) }, profiles: { where: poolScope(request) } } } }, orderBy: [{ pool: { name: 'asc' } }, { name: 'asc' }] });
  });
  app.post('/', createPermission, async (request, reply) => {
    const data = z.object({ itemKind: z.enum(['STOCK_ITEM', 'COMPONENT']).nullable().optional(), name: z.string().trim().min(1).max(100), description: z.string().max(4000).optional().nullable(), poolId: z.string().min(1), parentId: z.string().optional().nullable() }).parse(request.body);
    const result = await serial(async tx => {
      await writablePool(request, data.poolId, tx);
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext(${`folders:${data.poolId}`}))`;
      const parent = data.parentId ? await tx.folder.findFirst({ where: { id: data.parentId, poolId: data.poolId } }) : null;
      if (data.parentId && !parent) fail(400, 'A pasta pai deve pertencer ao mesmo Setor.');
      const itemKind = data.itemKind === undefined ? parent?.itemKind ?? null : data.itemKind;
      if (parent && parent.itemKind !== itemKind) fail(409, 'A pasta pai deve pertencer ao mesmo módulo.');
      if (await tx.folder.findFirst({ where: { name: data.name, itemKind, poolId: data.poolId, parentId: data.parentId ?? null } })) fail(409, 'Já existe uma pasta com esse nome neste nível deste módulo.');
      const folder = await tx.folder.create({ data: { ...data, itemKind } }); await audit(request, 'CREATE', 'Folder', folder.id, undefined, folder, tx); return folder;
    });
    return reply.status(201).send(result);
  });
  app.delete('/:id', deletePermission, async request => {
    const { id } = z.object({ id: z.string() }).parse(request.params);
    return serial(async tx => {
      const folder = await tx.folder.findFirst({ where: { id, ...poolScope(request) }, include: { _count: { select: { assets: true, stockAssets: true, children: true, profiles: true } } } });
      if (!folder) fail(404, 'Pasta não encontrada ou sem acesso.');
      await writablePool(request, folder.poolId, tx);
      if (folder._count.assets || folder._count.stockAssets || folder._count.children || folder._count.profiles) fail(409, 'Esta pasta possui ativos, itens de estoque, componentes ou subpastas. Reorganize os itens antes de excluir.');
      await tx.folder.delete({ where: { id } }); await audit(request, 'DELETE', 'Folder', id, folder, undefined, tx);
      return { message: 'Pasta excluída.' };
    });
  });
}
