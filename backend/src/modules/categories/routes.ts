import type { FastifyInstance } from 'fastify';
import { CustomFieldType, PermissionCode } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../plugins/prisma.js';
import { audit } from '../../utils/audit.js';
import { serial } from '../../utils/transaction.js';
import { assertCategoryKind, effectiveKind, structureScope } from '../stock/classification.js';
import { descendants, fail, poolScope } from '../../utils/access.js';

export async function categoryRoutes(app: FastifyInstance) {
  app.addHook('onRequest', app.authenticate);

  app.get('/', async (request) => {
    const query = z.object({ kind: z.enum(['GENERAL', 'STOCK_ITEM', 'COMPONENT', 'ALL']).default('GENERAL') }).parse(request.query);
    const categories = await prisma.category.findMany({
    where: structureScope(query.kind),
    include: {
      assetTypes: true,
      customFields: true,
      _count: { select: { assets: { where: { ...poolScope(request), archivedAt: null, stockEnteredAt: null } }, stockAssets: { where: { ...poolScope(request), archivedAt: null } }, nonPatrimonialItems: { where: { ...poolScope(request), active: true } } } },
    },
    orderBy: { name: 'asc' },
    });
    return categories.map(category => {
      const ids = new Set(descendants(categories, category.id));
      const children = categories.filter(item => ids.has(item.id));
      return { ...category, effectiveKind: effectiveKind(categories, category.id), assetTotal: children.reduce((sum, item) => sum + item._count.assets, 0), nonPatrimonialTotal: children.reduce((sum, item) => sum + item._count.nonPatrimonialItems, 0) };
    });
  });

  const categoryInput = z.object({
    name: z.string().trim().min(1).max(200),
    description: z.string().trim().max(4000).optional().nullable(),
    parentId: z.string().min(1).optional().nullable(),
    itemKind: z.enum(['STOCK_ITEM', 'COMPONENT']).optional().nullable(),
  });

  app.post('/', { preHandler: app.requirePermission(PermissionCode.CATEGORY_CREATE) }, async (request, reply) => {
    const data = categoryInput.parse(request.body);
    const result = await serial(async tx => {
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext('category-tree'))`;
      const categories = await tx.category.findMany();
      const parent = categories.find(c => c.id === data.parentId);
      if (data.parentId && !parent) fail(400, 'Categoria pai não encontrada.');
      const itemKind = data.itemKind === undefined ? parent?.itemKind ?? null : data.itemKind;
      if (parent && parent.itemKind !== itemKind) fail(409, 'A categoria pai deve pertencer à mesma área.');
      if (categories.some(c => c.name === data.name && c.itemKind === itemKind && c.parentId === (data.parentId ?? null))) fail(409, 'Já existe uma categoria com esse nome neste nível deste módulo.');
      const category = await tx.category.create({ data: { ...data, itemKind } });
      await audit(request, 'CREATE', 'Category', category.id, undefined, category, tx);
      return category;
    });
    return reply.status(201).send(result);
  });

  app.put('/:id', { preHandler: app.requirePermission(PermissionCode.CATEGORY_EDIT) }, async request => {
    const { id } = z.object({ id: z.string().min(1) }).parse(request.params);
    const data = categoryInput.partial().refine(value => Object.keys(value).length > 0, { message: 'Informe ao menos um campo para alterar.' }).parse(request.body);
    return serial(async tx => {
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext('category-tree'))`;
      const categories = await tx.category.findMany();
      const before = categories.find(c => c.id === id);
      if (!before) fail(404, 'Categoria não encontrada.');
      const next = { ...before, ...data };
      if (next.itemKind !== before.itemKind) fail(409, 'A categoria não pode mudar de módulo. Crie uma categoria na área de destino.');
      if (next.parentId && !categories.some(c => c.id === next.parentId)) fail(400, 'Categoria pai não encontrada.');
      if (next.parentId && descendants(categories, id).includes(next.parentId)) fail(400, 'Uma categoria não pode ser movida para sua própria subcategoria.');
      if (next.parentId && categories.find(c => c.id === next.parentId)?.itemKind !== before.itemKind) fail(409, 'A categoria pai deve pertencer à mesma área.');
      if (categories.some(c => c.id !== id && c.itemKind === before.itemKind && c.name === next.name && c.parentId === next.parentId)) fail(409, 'Já existe uma categoria com esse nome neste nível deste módulo.');
      const tree = categories.map(c => c.id === id ? next : c);
      const branch = descendants(tree, id);
      for (const categoryId of branch) effectiveKind(tree, categoryId);
      const profiles = await tx.itemProfile.findMany({ where: { categoryId: { in: branch } }, select: { categoryId: true, kind: true } });
      for (const profile of profiles) assertCategoryKind(tree, profile.categoryId, profile.kind);
      const after = await tx.category.update({ where: { id }, data });
      await audit(request, 'UPDATE', 'Category', id, before, after, tx);
      return after;
    });
  });

  app.delete('/:id', { preHandler: app.requirePermission(PermissionCode.CATEGORY_DELETE) }, async (request, reply) => {
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const category = await prisma.category.findUnique({
      where: { id },
      include: { _count: { select: { assets: true, stockAssets: true, children: true, profiles: true, nonPatrimonialItems: true } } },
    });

    if (!category) return reply.status(404).send({ message: 'Categoria não encontrada' });
    if (category._count.assets > 0) {
      return reply.status(409).send({
        message: `Não é possível excluir esta categoria: existem ${category._count.assets} ativo(s), incluindo arquivados, vinculado(s). Reclassifique os ativos para preservar seu histórico.`,
      });
    }

    if (category._count.children || category._count.stockAssets || category._count.profiles || category._count.nonPatrimonialItems) return reply.status(409).send({ message: 'A categoria possui subcategorias, patrimônios no Estoque, perfis de estoque ou itens não patrimoniados. O histórico não pode ser apagado.' });
    await prisma.category.delete({ where: { id } });
    await audit(request, 'DELETE', 'Category', id, category, undefined);
    return reply.send({ message: 'Categoria excluída com sucesso' });
  });

  app.post('/:id/types', { preHandler: app.requirePermission(PermissionCode.CATEGORY_EDIT) }, async (request, reply) => {
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const { name } = z.object({ name: z.string().trim().min(1) }).parse(request.body);
    const result = await prisma.assetType.create({ data: { categoryId: id, name } });
    await audit(request, 'CREATE', 'AssetType', result.id, undefined, result);
    return reply.status(201).send(result);
  });

  app.post('/:id/fields', { preHandler: app.requirePermission(PermissionCode.CATEGORY_EDIT) }, async (request, reply) => {
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const data = z.object({
      name: z.string().trim().min(1),
      key: z.string().regex(/^[a-z0-9_]+$/),
      type: z.nativeEnum(CustomFieldType),
      required: z.boolean().optional(),
      options: z.array(z.string()).optional(),
    }).superRefine((field, context) => {
      if (field.type === 'SELECT' && (!field.options?.length || field.options.some(value => !value.trim()) || new Set(field.options).size !== field.options.length)) context.addIssue({ code: 'custom', message: 'Campos de seleção precisam de opções não vazias e sem repetições.' });
    }).parse(request.body);
    const result = await prisma.customField.create({ data: { ...data, categoryId: id } });
    await audit(request, 'CREATE', 'CustomField', result.id, undefined, result);
    return reply.status(201).send(result);
  });
}
