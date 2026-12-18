import { DEMO_TOKEN, isLocalDemoEnabled } from './demo-mode';
import { getToken, type SessionUser } from './session';
import { descendantIds } from './inventory';

const user: SessionUser = {
  id: 'demo-admin', name: 'Administrador Local', email: 'admin@local.test',
  role: 'ADMIN', active: true, poolIds: ['demo-ti', 'demo-administrativo'],
};
const pools = [
  { id: 'demo-ti', name: 'Tecnologia', description: 'Setor de demonstração', active: true, _count: { assets: 0, folders: 2 } },
  { id: 'demo-administrativo', name: 'Administrativo', description: 'Setor de demonstração', active: true, _count: { assets: 0, folders: 1 } },
];
const categories = [
  { id: 'demo-memoria', name: 'Memória RAM', parentId: null, itemKind: 'COMPONENT', effectiveKind: 'COMPONENT' },
  { id: 'demo-ddr4', name: 'DDR4', parentId: 'demo-memoria', effectiveKind: 'COMPONENT' },
  { id: 'demo-ddr4-4gb', name: '4 GB', parentId: 'demo-ddr4', effectiveKind: 'COMPONENT' },
  { id: 'demo-ddr3', name: 'DDR3', parentId: 'demo-memoria', effectiveKind: 'COMPONENT' },
  { id: 'demo-ddr3-4gb', name: '4 GB', parentId: 'demo-ddr3', effectiveKind: 'COMPONENT' },
  { id: 'demo-cpu', name: 'Processadores', parentId: null, itemKind: 'COMPONENT', effectiveKind: 'COMPONENT' },
  { id: 'demo-mainboard', name: 'Placas-mãe', parentId: null, itemKind: 'COMPONENT', effectiveKind: 'COMPONENT' },
  { id: 'demo-ssd', name: 'SSD', parentId: null, itemKind: 'COMPONENT', effectiveKind: 'COMPONENT' },
  { id: 'demo-perifericos', name: 'Periféricos', parentId: null, itemKind: 'STOCK_ITEM', effectiveKind: 'STOCK_ITEM' },
  { id: 'demo-fone', name: 'Fones de ouvido', parentId: 'demo-perifericos', effectiveKind: 'STOCK_ITEM' },
  { id: 'demo-teclado', name: 'Teclados e mouses', parentId: 'demo-perifericos', effectiveKind: 'STOCK_ITEM' },
  { id: 'demo-monitor', name: 'Monitores', parentId: null, itemKind: 'STOCK_ITEM', effectiveKind: 'STOCK_ITEM' },
  { id: 'demo-pc', name: 'Computadores montados', parentId: null, itemKind: 'STOCK_ITEM', effectiveKind: 'STOCK_ITEM' },
  { id: 'demo-geral', name: 'A revisar', parentId: null, effectiveKind: null },
  { id: 'demo-assets', name: 'Computadores', parentId: null, effectiveKind: null },
].map(c => ({ description: '', assetTotal: 0, _count: { assets: 0, nonPatrimonialItems: 0 }, ...c, itemKind: c.effectiveKind }));
const folders: Array<{ id: string; name: string; poolId: string; parentId: string | null; pool: typeof pools[number]; _count: { assets: number; children: number }; itemKind: string | null }> = [
  { id: 'demo-sala', name: 'Sala de TI', poolId: 'demo-ti', parentId: null, itemKind: null, pool: pools[0], _count: { assets: 0, children: 1 } },
  { id: 'demo-bancada', name: 'Bancada de manutenção', poolId: 'demo-ti', parentId: 'demo-sala', itemKind: null, pool: pools[0], _count: { assets: 0, children: 0 } },
  { id: 'demo-reuniao', name: 'Sala de reunião', poolId: 'demo-administrativo', parentId: null, itemKind: null, pool: pools[1], _count: { assets: 0, children: 0 } },
];
for (const kind of ['STOCK_ITEM', 'COMPONENT']) {
  const prefix = kind === 'STOCK_ITEM' ? 'stock' : 'component';
  folders.push({ id: `demo-${prefix}-sala`, name: 'Reserva', poolId: pools[0].id, parentId: null, pool: pools[0], _count: { assets: 0, children: 1 }, itemKind: kind });
  folders.push({ id: `demo-${prefix}-bancada`, name: 'Prateleira', poolId: pools[0].id, parentId: `demo-${prefix}-sala`, pool: pools[0], _count: { assets: 0, children: 0 }, itemKind: kind });
}
const profiles = [
  { id: 'demo-ram4', name: 'Memória DDR4 4 GB', categoryId: 'demo-ddr4-4gb', kind: 'COMPONENT', specifications: '4 GB · DDR4 · 2666 MHz', available: 20 },
  { id: 'demo-ram3', name: 'Memória DDR3 4 GB', categoryId: 'demo-ddr3-4gb', kind: 'COMPONENT', specifications: '4 GB · DDR3 · 1600 MHz', available: 12 },
  { id: 'demo-cpu-i5', name: 'Processador Core i5', categoryId: 'demo-cpu', kind: 'COMPONENT', specifications: 'LGA 1200', available: 5 },
  { id: 'demo-board', name: 'Placa-mãe H510', categoryId: 'demo-mainboard', kind: 'COMPONENT', specifications: 'LGA 1200 · DDR4', available: 3 },
  { id: 'demo-480gb', name: 'SSD SATA 480 GB', categoryId: 'demo-ssd', kind: 'COMPONENT', specifications: '480 GB · SATA III', available: 15 },
  { id: 'demo-headset', name: 'Fone de ouvido USB', categoryId: 'demo-fone', kind: 'STOCK_ITEM', specifications: 'USB · Com microfone', available: 18 },
  { id: 'demo-keyboard', name: 'Teclado USB ABNT2', categoryId: 'demo-teclado', kind: 'STOCK_ITEM', specifications: 'USB · ABNT2', available: 25 },
  { id: 'demo-mouse', name: 'Mouse óptico USB', categoryId: 'demo-teclado', kind: 'STOCK_ITEM', specifications: 'USB · 1200 DPI', available: 30 },
  { id: 'demo-display', name: 'Monitor 24 polegadas', categoryId: 'demo-monitor', kind: 'STOCK_ITEM', specifications: 'Full HD · HDMI', available: 8 },
  { id: 'demo-desktop', name: 'Computador montado i5', categoryId: 'demo-pc', kind: 'STOCK_ITEM', specifications: 'Core i5 · 8 GB · SSD 480 GB', available: 4 },
  { id: 'demo-legacy', name: 'Cadastro antigo de exemplo', categoryId: 'demo-geral', kind: 'UNCLASSIFIED', specifications: 'Aguardando revisão do responsável', available: 2 },
].map(p => ({ poolId: pools[0].id, pool: pools[0], folderId: p.kind === 'STOCK_ITEM' ? 'demo-stock-bancada' : p.kind === 'COMPONENT' ? 'demo-component-bancada' : 'demo-bancada', manufacturer: '', model: '', active: true, installed: 0, _count: { components: 0 }, total: p.available, ...p }));

function poolSummary(pool: typeof pools[number]) {
  const items = profiles.filter(profile => profile.poolId === pool.id);
  const patrimonial = demoAssets.filter(a => a.poolId === pool.id && a.stockEnteredAt);
  const summary = (kind: string) => { const total = items.filter(p => p.kind === kind).reduce((sum, p) => sum + p.total, 0); return { total: total + (kind === 'STOCK_ITEM' ? patrimonial.length : 0), available: total + (kind === 'STOCK_ITEM' ? patrimonial.filter(a => a.status === 'AVAILABLE').length : 0), installed: 0 }; };
  return { ...pool, _count: { ...pool._count, assets: demoAssets.filter(a => a.poolId === pool.id && !a.stockEnteredAt).length, folders: folders.filter(f => f.poolId === pool.id).length }, categoryCount: new Set(items.map(profile => profile.categoryId)).size, stock: summary('STOCK_ITEM'), components: summary('COMPONENT'), unclassified: summary('UNCLASSIFIED') };
}

const demoAssets = [
  { id: 'demo-asset-ready', patrimonyNumber: 'DEMO-001', status: 'AVAILABLE', responsible: null, stockEnteredAt: null, stockCategoryId: null, stockFolderId: null },
  { id: 'demo-asset-used', patrimonyNumber: 'DEMO-002', status: 'IN_USE', responsible: 'Pessoa de exemplo', stockEnteredAt: null, stockCategoryId: null, stockFolderId: null },
  { id: 'demo-stock-ready', patrimonyNumber: 'DEMO-003', status: 'AVAILABLE', responsible: null, stockEnteredAt: '2026-12-18T12:00:00.000Z', stockCategoryId: 'demo-fone', stockFolderId: 'demo-stock-bancada' },
  { id: 'demo-stock-used', patrimonyNumber: 'DEMO-004', status: 'IN_USE', responsible: 'Pessoa de exemplo', stockEnteredAt: '2026-12-18T12:00:00.000Z', stockCategoryId: 'demo-fone', stockFolderId: 'demo-stock-bancada' },
].map(a => ({ name: 'Fone USB de demonstração', manufacturer: 'Exemplo', model: 'USB', description: 'Item fictício para visualizar o fluxo de envio ao Estoque.', poolId: pools[0].id, pool: pools[0], categoryId: 'demo-geral', category: categories.find(c => c.id === 'demo-geral')!, folderId: 'demo-bancada', folder: folders.find(f => f.id === 'demo-bancada')!, purchasePrice: 100, location: 'Matriz', archivedAt: null, customValues: [], movements: [], ...a,
  stockCategory: categories.find(c => c.id === a.stockCategoryId) || null, stockFolder: folders.find(f => f.id === a.stockFolderId) || null,
}));

export async function demoApi<T>(path: string, options: RequestInit = {}): Promise<T> {
  if (!isLocalDemoEnabled()) throw new Error('Demonstração local desabilitada.');
  const url = new URL(path, 'http://localhost');
  const method = (options.method || 'GET').toUpperCase();
  if (url.pathname === '/auth/login' && method === 'POST') {
    const credentials = JSON.parse(String(options.body || '{}')) as { email?: string; password?: string };
    if (credentials.email?.trim().toLowerCase() !== user.email || credentials.password !== 'Demo123!') {
      throw new Error('E-mail ou senha de demonstração incorretos.');
    }
    return { token: DEMO_TOKEN, user } as T;
  }
  if (getToken() !== DEMO_TOKEN) throw new Error('Entre com a conta de demonstração local.');
  if (method !== 'GET') throw new Error('Esta demonstração permite apenas consulta. Nenhuma alteração foi salva.');

  const poolId = url.searchParams.get('poolId');
  const active = url.searchParams.get('active') || 'true';
  const kind = url.searchParams.get('kind') || 'STOCK_ITEM';
  const folderId = url.searchParams.get('folderId');
  const scopedProfiles = profiles.filter(profile => profile.kind === kind && (!poolId || profile.poolId === poolId) && (!folderId || profile.folderId === folderId || folders.find(f => f.id === profile.folderId)?.parentId === folderId) && active !== 'false');
  const totals = { total: scopedProfiles.reduce((sum, p) => sum + p.total, 0), available: scopedProfiles.reduce((sum, p) => sum + p.available, 0), installed: 0 };
  const stockCategories = categories.filter(c => c.itemKind === (kind === 'UNCLASSIFIED' ? null : kind)).map(category => {
    const ids = new Set([category.id]);
    let size = 0;
    while (size !== ids.size) {
      size = ids.size;
      for (const child of categories) if (child.parentId && ids.has(child.parentId)) ids.add(child.id);
    }
    const items = scopedProfiles.filter(profile => ids.has(profile.categoryId));
    const total = items.reduce((sum, p) => sum + p.total, 0);
    return { ...category, total, available: total, installed: 0, profileCount: items.length };
  });
  let result: unknown;
  switch (url.pathname) {
    case '/auth/me': result = user; break;
    case '/pools': result = pools.map(poolSummary); break;
    case '/folders': result = folders.filter(folder => (!poolId || folder.poolId === poolId) && (url.searchParams.get('kind') === 'ALL' || folder.itemKind === (url.searchParams.get('kind') && url.searchParams.get('kind') !== 'GENERAL' ? url.searchParams.get('kind') : null))).map(folder => ({ ...folder, _count: { ...folder._count, profiles: profiles.filter(p => p.folderId === folder.id).length } })); break;
    case '/categories': result = categories.filter(c => url.searchParams.get('kind') === 'ALL' || c.itemKind === (url.searchParams.get('kind') && url.searchParams.get('kind') !== 'GENERAL' ? url.searchParams.get('kind') : null)); break;
    case '/stock/catalog': result = { categories: stockCategories, profiles: scopedProfiles, totals }; break;
    case '/stock/movements': result = { items: [], total: 0 }; break;
    case '/assets/summary': result = { total: 2, totalValue: 200, byStatus: [{ status: 'AVAILABLE', _count: { _all: 1 } }, { status: 'IN_USE', _count: { _all: 1 } }], countsAreGlobal: true }; break;
    case '/assets': {
      const area = url.searchParams.get('area') || 'assets', status = url.searchParams.get('status'), categoryId = url.searchParams.get('categoryId'), search = (url.searchParams.get('search') || '').toLocaleLowerCase();
      const categoryIds = categoryId ? descendantIds(categories, categoryId) : null;
      const folderIds = folderId ? descendantIds(folders, folderId) : null;
      const items = demoAssets.filter(a => (area === 'all' || Boolean(a.stockEnteredAt) === (area === 'stock')) && (!poolId || a.poolId === poolId) && (!status || a.status === status) && (!categoryIds || categoryIds.has((area === 'stock' ? a.stockCategoryId : a.categoryId) || '')) && (!folderIds || folderIds.has((area === 'stock' ? a.stockFolderId : a.folderId) || '')) && [a.name, a.patrimonyNumber, a.responsible, a.manufacturer, a.model].some(v => (v || '').toLocaleLowerCase().includes(search)) && url.searchParams.get('archived') !== 'true');
      const page = Number(url.searchParams.get('page') || 1), pageSize = Number(url.searchParams.get('pageSize') || 25);
      const available = items.filter(a => a.status === 'AVAILABLE').length, inUse = items.filter(a => a.status === 'IN_USE').length;
      result = { items: items.slice((page - 1) * pageSize, page * pageSize), total: items.length, page, pageSize, summary: { total: items.length, available, inUse, other: items.length - available - inUse } }; break;
    }
    case '/audit': result = { items: [], total: 0 }; break;
    case '/users': result = [{ ...user, permissions: [], poolAccess: pools.map(pool => ({ poolId: pool.id, pool })), createdAt: '2026-12-17T12:00:00.000Z', updatedAt: '2026-12-17T12:00:00.000Z' }]; break;
    case '/non-patrimonial':
    case '/imports': result = []; break;
    default: {
      const asset = demoAssets.find(a => url.pathname === `/assets/${a.id}`);
      if (asset) { result = asset; break; }
      if (demoAssets.some(a => url.pathname === `/stock/assets/${a.id}/components`)) { result = []; break; }
      const pool = pools.find(item => url.pathname === `/pools/${item.id}`);
      if (!pool) throw new Error('Esta consulta não está disponível na demonstração local.');
      result = poolSummary(pool);
    }
  }
  return structuredClone(result) as T;
}
