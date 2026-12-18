export type StockAsset = {
  id: string; patrimonyNumber: string; name: string; poolId: string;
  status: string; responsible?: string | null; location?: string | null;
  manufacturer?: string | null; model?: string | null; archivedAt?: string | null;
  stockEnteredAt?: string | null; stockCategoryId?: string | null; stockFolderId?: string | null;
  pool: { id: string; name: string };
  stockCategory?: { id: string; name: string } | null;
  stockFolder?: { id: string; name: string } | null;
};

export const assetStatusLabels: Record<string, string> = {
  AVAILABLE: 'Disponível', IN_USE: 'Em uso', RESERVED: 'Reservado', MAINTENANCE: 'Em manutenção',
  DAMAGED: 'Danificado', LOST: 'Perdido', LOANED: 'Emprestado', DISPOSED: 'Baixado / descartado', SOLD: 'Vendido', INACTIVE: 'Inativo',
};
