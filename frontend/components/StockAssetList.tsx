'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { categoryPath, type CategoryNode } from '../lib/inventory';
import { getSessionUser, hasPermission } from '../lib/session';
import { assetStatusLabels, type StockAsset } from '../lib/asset-stock';
import { AssetStockTransfer } from './AssetStockTransfer';

type Result = { items: StockAsset[]; total: number; summary: { total: number; available: number; inUse: number; other: number } };
const empty: Result = { items: [], total: 0, summary: { total: 0, available: 0, inUse: 0, other: 0 } };

export function StockAssetList({ poolId, folderId, categories, initialCategoryId }: { poolId: string; folderId: string; categories: CategoryNode[]; initialCategoryId: string }) {
  const [result, setResult] = useState<Result>(empty), [page, setPage] = useState(1);
  const [search, setSearch] = useState(''), [status, setStatus] = useState(''), [categoryId, setCategoryId] = useState(initialCategoryId);
  const [archived, setArchived] = useState('false'), [restoring, setRestoring] = useState(''), [canRestore, setCanRestore] = useState(false);
  const [loading, setLoading] = useState(true), [error, setError] = useState(''), [success, setSuccess] = useState('');
  const [canMove, setCanMove] = useState(false), [canEdit, setCanEdit] = useState(false);
  const [selected, setSelected] = useState<Record<string, StockAsset>>({}), [showReturn, setShowReturn] = useState(false), [revision, setRevision] = useState(0);

  useEffect(() => { const user = getSessionUser(); setCanMove(hasPermission('STOCK_MANAGE', user) && hasPermission('ASSET_MOVE', user)); setCanEdit(hasPermission('STOCK_MANAGE', user) && hasPermission('ASSET_EDIT', user)); setCanRestore(hasPermission('STOCK_MANAGE', user) && hasPermission('ASSET_DELETE', user)); }, []);
  useEffect(() => { setPage(1); setSelected({}); }, [poolId, folderId]);
  useEffect(() => { setCategoryId(initialCategoryId); setPage(1); }, [initialCategoryId]);
  useEffect(() => {
    const controller = new AbortController(); setLoading(true); setError('');
    const params = new URLSearchParams({ area: 'stock', page: String(page), pageSize: '25', search, archived });
    if (poolId) params.set('poolId', poolId); if (folderId) params.set('folderId', folderId);
    if (status) params.set('status', status); if (categoryId) params.set('categoryId', categoryId);
    const timer = setTimeout(() => {
      api<Result>(`/assets?${params}`, { signal: controller.signal }).then(data => {
        if (controller.signal.aborted) return;
        if (page > Math.max(1, Math.ceil(data.total / 25))) { setPage(Math.max(1, Math.ceil(data.total / 25))); return; }
        setResult(data);
      }).catch(e => { if (!controller.signal.aborted) { setError(e.message); setResult(empty); } }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, 200);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [poolId, folderId, status, search, categoryId, archived, page, revision]);

  function toggle(asset: StockAsset) {
    setSelected(prev => { const next = { ...prev }; if (next[asset.id]) delete next[asset.id]; else if (Object.keys(next).length < 200) next[asset.id] = asset; return next; });
  }
  async function restore(asset: StockAsset) {
    if (restoring) return;
    setRestoring(asset.id); setError('');
    try { await api(`/assets/${asset.id}/reactivate`, { method: 'POST' }); setSuccess('Patrimônio reativado no Estoque.'); setRevision(r => r + 1); }
    catch (e) { setError(e instanceof Error ? e.message : 'Não foi possível reativar o patrimônio.'); }
    finally { setRestoring(''); }
  }
  const count = Object.keys(selected).length;
  return <section className="card section-card">
    <div className="section-heading"><div><h2>Itens com patrimônio</h2><p>Itens enviados a partir de Ativos, com identidade e histórico preservados. Cada patrimônio representa uma unidade.</p></div><div className="row-actions"><Link className="secondary" href="/assets">Selecionar em Ativos</Link><Link className="module-switch" href="/structure?module=stock">Configurar categorias e pastas</Link></div></div>
    <div className="stock-kpis stock-asset-kpis">{([['Total neste recorte', result.summary.total], ['Disponíveis', result.summary.available], ['Em uso', result.summary.inUse], ['Outros / arquivados', result.summary.other]] as const).map(([label, value]) => <div className="card stock-kpi" key={label}><span>{label}</span><strong>{loading ? '…' : value.toLocaleString('pt-BR')}</strong></div>)}</div>
    <div className="stock-asset-filters">
      <label className="form-field"><span>Buscar patrimônio ou item</span><input value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} /></label>
      <label className="form-field"><span>Categoria do Estoque</span><select value={categoryId} onChange={e => { setCategoryId(e.target.value); setPage(1); }}><option value="">Todas</option>{categories.map(c => <option key={c.id} value={c.id}>{categoryPath(categories, c.id)}</option>)}</select></label>
      <label className="form-field"><span>Status</span><select value={status} onChange={e => { setStatus(e.target.value); setPage(1); }}><option value="">Todos</option>{Object.entries(assetStatusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label className="form-field"><span>Situação do cadastro</span><select value={archived} onChange={e => { setArchived(e.target.value); setPage(1); setSelected({}); }}><option value="false">Ativos no inventário</option><option value="true">Arquivados</option><option value="all">Todos</option></select></label>
    </div>
    {error && <div className="notice notice-error" role="alert">{error} <button type="button" className="secondary" onClick={() => setRevision(r => r + 1)}>Tentar novamente</button></div>}
    {success && <div className="notice notice-success" role="status">{success}</div>}
    {canMove && <div className="stock-selection-bar"><span>{count} selecionado(s) · limite de 200</span><button className="secondary" type="button" disabled={!count} onClick={() => setSelected({})}>Limpar seleção</button><button className="secondary" type="button" disabled={!count || loading} onClick={() => setShowReturn(true)}>Retornar selecionados para Ativos</button></div>}
    <div className="table-wrap" aria-busy={loading}><table><thead><tr>{canMove && <th>Selecionar</th>}<th>Patrimônio / item</th><th>Setor / pasta</th><th>Categoria do Estoque</th><th>Responsável</th><th>Status</th><th>Ações</th></tr></thead><tbody>
      {!loading && result.items.map(asset => <tr key={asset.id}>{canMove && <td><input type="checkbox" aria-label={`Selecionar ${asset.patrimonyNumber}`} checked={!!selected[asset.id]} disabled={!!asset.archivedAt || (!selected[asset.id] && count >= 200)} onChange={() => toggle(asset)} /></td>}<td><Link className="entity-title" href={`/assets/${asset.id}`}>{asset.name}</Link><div className="entity-subtitle"><span className="patrimony-code">{asset.patrimonyNumber}</span> {asset.archivedAt && <span className="archived-label">Arquivado</span>} {[asset.manufacturer, asset.model].filter(Boolean).join(' · ')}</div></td><td>{asset.pool.name}<div className="entity-subtitle">{asset.stockFolder?.name || 'Sem pasta'}</div></td><td>{asset.stockCategory ? categoryPath(categories, asset.stockCategory.id) : 'Sem categoria'}</td><td>{asset.responsible || '—'}</td><td><span className={`asset-status asset-status-${asset.status.toLowerCase()}`}>{assetStatusLabels[asset.status] || asset.status}</span></td><td><div className="row-actions"><Link className="table-action" href={`/assets/${asset.id}`}>Detalhes / histórico</Link>{canEdit && !asset.archivedAt && <Link className="table-action" href={`/assets/${asset.id}/edit`}>Editar</Link>}{canRestore && asset.archivedAt && <button type="button" className="table-action" disabled={!!restoring} onClick={() => void restore(asset)}>{restoring === asset.id ? 'Reativando…' : 'Reativar'}</button>}</div></td></tr>)}
      {(loading || !result.items.length) && <tr><td colSpan={canMove ? 7 : 6}><div className="empty-state">{loading ? 'Carregando…' : 'Nenhum patrimônio neste recorte. Selecione os itens em Ativos e use Enviar para Estoque.'}</div></td></tr>}
    </tbody></table></div>
    <div className="stock-pagination"><button className="secondary" type="button" disabled={loading || page === 1} onClick={() => setPage(p => p - 1)}>Anterior</button><span>{result.total} itens · Página {page}</span><button className="secondary" type="button" disabled={loading || page * 25 >= result.total} onClick={() => setPage(p => p + 1)}>Próxima</button></div>
    <AssetStockTransfer open={showReturn} assets={Object.values(selected)} returning onClose={() => setShowReturn(false)} onSuccess={message => { setShowReturn(false); setSelected({}); setSuccess(message); setRevision(r => r + 1); }} />
  </section>;
}
