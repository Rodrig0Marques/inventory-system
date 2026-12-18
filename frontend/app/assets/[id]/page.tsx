'use client';
import Link from 'next/link';
import { BackButton } from '../../../components/BackButton';
import { useParams } from 'next/navigation';
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../../lib/api';
import { getSessionUser, hasPermission } from '../../../lib/session';
import { requestId } from '../../../lib/inventory';

type Asset = { stockEnteredAt?: string | null; stockCategory?: { name: string } | null; stockFolder?: { name: string } | null; id: string; poolId: string; name: string; patrimonyNumber: string; description?: string; manufacturer?: string; model?: string; location?: string; responsible?: string; pool: { name: string }; category: { name: string }; folder?: { name: string }; archivedAt?: string | null; movements: Array<{ id: string; createdAt: string; fromPoolId?: string; toPoolId?: string; fromPoolName?: string; toPoolName?: string; fromLocation?: string; toLocation?: string; fromResponsible?: string; toResponsible?: string; notes?: string }> };
type Component = { id: string; quantity: number; origin: string; installedAt: string; profile: { name: string; specifications?: string; category: { name: string } } };
export default function AssetDetails() {
  const { id } = useParams<{ id: string }>();
  const [asset, setAsset] = useState<Asset | null>(null), [components, setComponents] = useState<Component[]>([]);
  const [error, setError] = useState(''), [success, setSuccess] = useState(''), [busy, setBusy] = useState(false), [editable, setEditable] = useState(false), [canStockManage, setCanStockManage] = useState(false);
  const [target, setTarget] = useState<Component | null>(null), [quantity, setQuantity] = useState(1), [notes, setNotes] = useState('');
  const [disposition, setDisposition] = useState('RETURN_TO_STOCK');
  const pending = useRef<{ signature: string; id: string } | null>(null);
  const load = useCallback(async () => { const [a,c] = await Promise.all([api<Asset>(`/assets/${id}`), api<Component[]>(`/stock/assets/${id}/components`)]); setAsset(a); setComponents(c); }, [id]);
  useEffect(() => { const session = getSessionUser(); setEditable(hasPermission('ASSET_EDIT', session)); setCanStockManage(hasPermission('STOCK_MANAGE', session)); load().catch(e => setError(e.message)); }, [load]);
  async function remove(e: FormEvent) {
    e.preventDefault(); if (!target || busy) return;
    if (!window.confirm(disposition === 'RETURN_TO_STOCK' ? 'Devolver as unidades ao estoque disponível? O total permanece igual.' : 'Dar baixa nas unidades instaladas? O total será reduzido.')) return;
    setBusy(true); setError(''); setSuccess('');
    const body = { quantity, disposition, notes }; const signature = JSON.stringify([target.id, body]);
    if (pending.current?.signature !== signature) pending.current = { signature, id: requestId() };
    try {
      const r = await api<{ message: string }>(`/stock/components/${target.id}/remove`, { method: 'POST', body: JSON.stringify({ ...body, requestId: pending.current.id }) });
      setSuccess(r.message); setTarget(null); pending.current = null; await load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Falha ao remover componente.'); }
    finally { setBusy(false); }
  }
  return <>
    <BackButton />
    {error && <div className="notice notice-error" role="alert">{error}</div>}{success && <div className="notice notice-success" role="status">{success}</div>}
    {asset?.archivedAt && <div className="notice notice-info">Ativo arquivado em {new Date(asset.archivedAt).toLocaleString('pt-BR')}. Cadastro e histórico preservados. Use o filtro de arquivados em Ativos para reativá-lo.</div>}
    {asset && <><div className="page-head asset-detail-page-head"><div className="page-head-content"><div className="eyebrow">{asset.patrimonyNumber}</div><h1>{asset.name}</h1><div className="page-description">{asset.pool.name} / {asset.category.name}{asset.folder ? ` / ${asset.folder.name}` : ''}</div></div>{!asset.archivedAt && (editable || canStockManage) && <div className="row-actions">{editable && (!asset.stockEnteredAt || canStockManage) && <Link className="table-action button-link" href={`/assets/${id}/edit`}>Editar ativo</Link>}{canStockManage && <Link className="primary button-link" href={`/components?poolId=${asset.poolId}&assetId=${id}`}>Associar componentes</Link>}</div>}</div>
      {asset.stockEnteredAt && <div className="notice notice-info">Este patrimônio é gerenciado no <Link href="/stock?tab=assets">Estoque</Link>. Categoria: {asset.stockCategory?.name || "—"}{asset.stockFolder ? " / " + asset.stockFolder.name : ""}. A classificação de origem é preservada abaixo.</div>}
      <section className="card section-card"><dl className="asset-detail-grid">{[['Fabricante',asset.manufacturer],['Modelo',asset.model],['Localização',asset.location],['Responsável',asset.responsible],['Descrição',asset.description]].map(([label,value]) => <div key={label}><dt>{label}</dt><dd>{value || '-'}</dd></div>)}</dl></section>
      <section className="card section-card"><div className="section-heading"><div><h2>Componentes instalados</h2><p>Essas unidades contam no total de Componentes, mas não no saldo disponível.</p></div><span className="count-pill">{components.reduce((n,c) => n+c.quantity,0)} unidade(s)</span></div><div className="table-wrap"><table><thead><tr><th>Perfil / especificações</th><th>Quantidade</th><th>Origem</th><th>Registrado em</th>{canStockManage && <th>Ações</th>}</tr></thead><tbody>{components.map(c => <tr key={c.id}><td><strong>{c.profile.name}</strong><div className="entity-subtitle">{c.profile.specifications || c.profile.category.name}</div></td><td>{c.quantity}</td><td>{c.origin === 'FROM_STOCK' ? 'Retirado do disponível de componentes' : 'Já instalado (entrada no total)'}</td><td>{new Date(c.installedAt).toLocaleDateString('pt-BR')}</td>{canStockManage && <td><button type="button" className="table-action" onClick={() => { setTarget(c); setQuantity(c.quantity); setNotes(''); setDisposition('RETURN_TO_STOCK'); }}>Devolver / baixar</button></td>}</tr>)}{!components.length && <tr><td colSpan={canStockManage ? 5 : 4}><div className="empty-state">Nenhum componente associado.</div></td></tr>}</tbody></table></div></section>
      <section className="card section-card"><div className="section-heading"><div><h2>Histórico de movimentações</h2><p>Movimentações nos Setores aos quais sua conta possui acesso.</p></div></div><div className="table-wrap"><table><thead><tr><th>Data</th><th>Setor anterior</th><th>Novo Setor</th><th>Localização anterior</th><th>Nova localização</th><th>Responsável anterior</th><th>Novo responsável</th><th>Motivo</th></tr></thead><tbody>{asset.movements?.map(movement => <tr key={movement.id}><td>{new Date(movement.createdAt).toLocaleString('pt-BR')}</td><td>{movement.fromPoolName || "—"}</td><td>{movement.toPoolName || "—"}</td><td>{movement.fromLocation || '—'}</td><td>{movement.toLocation || '—'}</td><td>{movement.fromResponsible || '—'}</td><td>{movement.toResponsible || '—'}</td><td>{movement.notes || 'Atualização cadastral'}</td></tr>)}{!asset.movements?.length && <tr><td colSpan={8}><div className="empty-state">Nenhuma movimentação visível para sua conta.</div></td></tr>}</tbody></table></div></section>
    </>}
    {!asset && !error && <div className="empty-state">Carregando ativo...</div>}
    {target && <div className="modal-backdrop"><div className="modal-card"><div className="modal-heading"><h2>{target.profile.name}</h2><button type="button" className="modal-close" onClick={() => setTarget(null)}>×</button></div><form className="stack-form" onSubmit={remove}>
      <label className="form-field">Destino<select value={disposition} onChange={e => setDisposition(e.target.value)}><option value="RETURN_TO_STOCK">Devolver ao estoque disponível</option><option value="RETIRE_INSTALLED">Dar baixa (retirar do inventário)</option></select></label>
      <label className="form-field">Quantidade<input type="number" min={1} max={target.quantity} value={quantity} required onChange={e => setQuantity(Number(e.target.value))} /></label>
      <label className="form-field">Motivo<textarea required minLength={3} maxLength={2000} value={notes} onChange={e => setNotes(e.target.value)} /></label><button className="primary" disabled={busy}>{busy ? 'Salvando...' : 'Confirmar movimentação'}</button>
    </form></div></div>}
  </>;
}
