import { ItemKind, type Prisma } from '@prisma/client';
import { fail } from '../../utils/access.js';

export type CategoryBranch = { id: string; parentId: string | null; itemKind: ItemKind | null; name: string };

export function effectiveKind(categories: CategoryBranch[], id: string): ItemKind | null {
  const visited = new Set<string>();
  let current = categories.find(c => c.id === id);
  let kind: ItemKind | null = null;
  while (current) {
    if (visited.has(current.id)) fail(400, 'A hierarquia de categorias não pode conter ciclos.');
    visited.add(current.id);
    if (current.itemKind) {
      if (current.itemKind === ItemKind.UNCLASSIFIED || (kind && kind !== current.itemKind)) fail(409, 'A categoria conflita com a classificação da categoria pai.');
      kind = current.itemKind;
    }
    current = categories.find(c => c.id === current!.parentId);
  }
  return kind;
}

export function assertCategoryKind(categories: CategoryBranch[], categoryId: string, kind: ItemKind) {
  if (!categories.some(c => c.id === categoryId)) fail(400, 'Categoria não encontrada.');
  const scope = effectiveKind(categories, categoryId);
  if (kind !== ItemKind.UNCLASSIFIED && scope && scope !== kind) fail(409, 'A categoria selecionada pertence ao outro módulo. Escolha uma categoria compatível.');
}

export function assertClassified(kind: ItemKind) {
  if (kind === ItemKind.UNCLASSIFIED) fail(409, 'Classifique este cadastro em Categorias e pastas antes de movimentar unidades.');
}

export function assertInstallable(kind: ItemKind) {
  if (kind !== ItemKind.COMPONENT) fail(409, 'Somente componentes eletrônicos de máquina podem ser instalados em ativos.');
}

export function assertReclassification(before: ItemKind, after: ItemKind, hasInstallationHistory: boolean) {
  if (before !== ItemKind.UNCLASSIFIED) fail(409, 'Este cadastro já foi classificado. O módulo não pode ser alterado.');
  assertClassified(after);
  if (hasInstallationHistory && after !== ItemKind.COMPONENT) fail(409, 'Cadastros com histórico de instalação devem ser classificados como componentes.');
}

export async function validateProfileLinks(tx: Prisma.TransactionClient, data: { kind: ItemKind; categoryId: string; poolId: string; folderId?: string | null }) {
  assertCategoryKind(await tx.category.findMany(), data.categoryId, data.kind);
  if (data.folderId && !await tx.folder.findFirst({ where: { id: data.folderId, poolId: data.poolId } })) fail(400, 'A pasta deve pertencer ao mesmo Setor do item.');
}

export function categoryPaths<T extends { id: string; name: string; parentId: string | null }>(categories: T[]): Array<T & { path: string }> {
  return categories.map(category => {
    const names = [category.name], seen = new Set([category.id]);
    let parent = categories.find(c => c.id === category.parentId);
    while (parent && !seen.has(parent.id)) {
      seen.add(parent.id); names.unshift(parent.name);
      parent = categories.find(c => c.id === parent!.parentId);
    }
    return { ...category, path: names.join(' / ') };
  });
}
