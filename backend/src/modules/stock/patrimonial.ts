import type { FastifyInstance } from 'fastify';
import { PermissionCode } from '@prisma/client';
import { z } from 'zod';
import { fail, poolScope, writablePool } from '../../utils/access.js';
import { hasPermission } from '../../utils/permissions.js';
import { operation } from '../../utils/transaction.js';
import { audit } from '../../utils/audit.js';
import { validateProfileLinks } from './classification.js';

const batch = z.object({
  requestId: z.string().uuid(),
  assetIds: z.array(z.string().min(1)).min(1).max(200),
  notes: z.string().trim().min(3).max(2000),
});

// Serialized goods keep their Asset identity and history. They never create
// ItemProfile quantities, which could otherwise be withdrawn a second time.
export async function stockAssetRoutes(app: FastifyInstance) {
  const permission = { preHandler: app.requirePermission(PermissionCode.STOCK_MANAGE) };
  for (const destination of ['receive', 'return'] as const) {
    app.post(`/patrimonial/${destination}`, permission, async request => {
      if (!hasPermission(request, PermissionCode.ASSET_MOVE)) fail(403, 'É necessário ter permissão para movimentar ativos e gerenciar estoque.');
      const receiving = destination === 'receive';
      const body = (receiving ? batch.extend({ categoryId: z.string().min(1), folderId: z.string().min(1).nullable().optional() }) : batch).strict().parse(request.body);
      if (new Set(body.assetIds).size !== body.assetIds.length) fail(400, 'Selecione cada ativo apenas uma vez.');
      const input = { ...body, assetIds: [...body.assetIds].sort() };
      return operation(request, body.requestId, `STOCK_ASSETS_${destination.toUpperCase()}`, input, async tx => {
        const assets = await tx.asset.findMany({ where: { id: { in: body.assetIds }, ...poolScope(request) } });
        if (assets.length !== body.assetIds.length) fail(404, 'Um ou mais ativos não existem ou estão fora dos seus Setores.');
        for (const poolId of new Set(assets.map(a => a.poolId))) await writablePool(request, poolId, tx);
      }, async tx => {
        const assets = await tx.asset.findMany({ where: { id: { in: body.assetIds }, ...poolScope(request) } });
        if (assets.length !== body.assetIds.length) fail(404, 'Um ou mais ativos não existem ou estão fora dos seus Setores.');
        for (const asset of assets) {
          if (asset.archivedAt) fail(409, 'Reative os ativos arquivados antes de movimentar. Nenhum item foi enviado.');
          if (Boolean(asset.stockEnteredAt) === receiving) fail(409, receiving ? 'Um dos ativos já está no Estoque. Atualize a seleção.' : 'Um dos itens já está em Ativos. Atualize a seleção.');
        }
        const placement = receiving ? body as z.infer<typeof batch> & { categoryId: string; folderId?: string | null } : null;
        if (placement) for (const poolId of new Set(assets.map(a => a.poolId))) {
          await validateProfileLinks(tx, { poolId, categoryId: placement.categoryId, folderId: placement.folderId, kind: 'STOCK_ITEM' });
        }
        const enteredAt = new Date();
        for (const asset of assets) {
          const updated = await tx.asset.update({ where: { id: asset.id }, data: {
            stockEnteredAt: receiving ? enteredAt : null,
            stockCategoryId: placement?.categoryId ?? null,
            stockFolderId: placement?.folderId ?? null,
          } });
          await tx.assetMovement.create({ data: {
            assetId: asset.id, fromPoolId: asset.poolId, toPoolId: asset.poolId,
            fromLocation: asset.location, toLocation: asset.location,
            fromResponsible: asset.responsible, toResponsible: asset.responsible,
            notes: `${receiving ? 'Enviado para Estoque' : 'Retornado para Ativos'}: ${body.notes}`,
          } });
          await audit(request, receiving ? 'SEND_TO_STOCK' : 'RETURN_TO_ASSETS', 'Asset', asset.id, asset, updated, tx);
        }
        return {
          message: `${assets.length} item(ns) ${receiving ? 'enviado(s) para Estoque' : 'retornado(s) para Ativos'}. Patrimônio, status e responsável preservados.`,
          total: assets.length, available: assets.filter(a => a.status === 'AVAILABLE').length,
          assetIds: assets.map(a => a.id),
        };
      });
    });
  }
}
