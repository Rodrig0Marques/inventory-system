'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Dialog } from './Dialog';
import { api } from '../lib/api';
import { categoryPath, requestId, type CategoryNode } from '../lib/inventory';
import { assetStatusLabels, type StockAsset } from '../lib/asset-stock';

export function AssetStockTransfer({ open, assets, returning = false, onClose, onSuccess }: {
  open: boolean; assets: StockAsset[]; returning?: boolean; onClose: () => void; onSuccess: (message: string) => void;
}) {
  const [categories, setCategories] = useState<CategoryNode[]>([]);
  const [folders, setFolders] = useState<Array<CategoryNode & { poolId: string }>>([]);
  const [categoryId, setCategoryId] = useState(''), [folderId, setFolderId] = useState(''), [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false), [loading, setLoading] = useState(false), [error, setError] = useState('');
  const pending = useRef<{ signature: string; id: string } | null>(null);
  const poolIds = new Set(assets.map(asset => asset.poolId));
  const commonPool = poolIds.size === 1 ? assets[0]?.poolId : null;
  const available = assets.filter(asset => asset.status === 'AVAILABLE').length;

  useEffect(() => {
    if (!open) return;
    setError(''); setCategoryId(''); setFolderId(''); setNotes(''); setCategories([]); setFolders([]); pending.current = null;
    if (returning) return;
    const controller = new AbortController();
    setLoading(true);
    Promise.all([api<CategoryNode[]>('/categories?kind=STOCK_ITEM', { signal: controller.signal }), api<Array<CategoryNode & { poolId: string }>>('/folders?kind=STOCK_ITEM', { signal: controller.signal })])
      .then(([c, f]) => { if (!controller.signal.aborted) { setCategories(c); setFolders(f); } })
      .catch(e => { if (!controller.signal.aborted) setError(e.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [open, returning]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !assets.length) return;
    setBusy(true); setError('');
    const data = { assetIds: assets.map(asset => asset.id).sort(), notes: notes.trim(), ...(!returning ? { categoryId, folderId: folderId || null } : {}) };
    const signature = JSON.stringify(data);
    if (pending.current?.signature !== signature) pending.current = { signature, id: requestId() };
    try {
      const result = await api<{ message: string }>(`/stock/patrimonial/${returning ? 'return' : 'receive'}`, { method: 'POST', body: JSON.stringify({ ...data, requestId: pending.current.id }) });
      pending.current = null; onSuccess(result.message);
    } catch (e) { setError(e instanceof Error ? e.message : 'Não foi possível movimentar os itens.'); }
    finally { setBusy(false); }
  }

  return <Dialog open={open} onClose={onClose} busy={busy} title={returning ? 'Retornar selecionados para Ativos' : 'Enviar selecionados para Estoque'} description="Confira os patrimônios selecionados. O lote inteiro será validado antes de salvar.">
    <form className="stack-form" onSubmit={submit}>
      <div className="notice notice-info">{assets.length} selecionado(s) · {available} disponível(is) · {assets.length - available} em outros status. Patrimônio, status, responsável e histórico serão mantidos.</div>
      <div className="stock-transfer-preview" aria-label="Itens selecionados">{assets.map(asset => <div key={asset.id}><strong>{asset.patrimonyNumber}</strong><span>{asset.name}</span><small>{asset.pool.name} · {assetStatusLabels[asset.status] || asset.status}{asset.responsible ? ` · ${asset.responsible}` : ''}</small></div>)}</div>
      {!returning && <>
        <p className="field-help">Somente os itens com status Disponível entram no saldo disponível. Escolha a classificação deles no Estoque; a classificação de origem fica preservada no cadastro.</p>
        <label className="form-field"><span>Categoria do Estoque *</span><select required disabled={loading || busy} value={categoryId} onChange={e => setCategoryId(e.target.value)}><option value="">{loading ? 'Carregando…' : 'Selecione'}</option>{categories.map(c => <option key={c.id} value={c.id}>{categoryPath(categories, c.id)}</option>)}</select></label>
        {!loading && !categories.length && <p className="field-help">Crie uma <Link href="/structure?module=stock">categoria do Estoque</Link> antes de enviar os itens.</p>}
        <label className="form-field"><span>Pasta do Estoque</span><select disabled={loading || busy || !commonPool} value={folderId} onChange={e => setFolderId(e.target.value)}><option value="">Sem pasta</option>{folders.filter(f => f.poolId === commonPool).map(f => <option key={f.id} value={f.id}>{categoryPath(folders, f.id)}</option>)}</select></label>
        {!commonPool && <p className="field-help">Itens de Setores diferentes serão enviados sem pasta. Para escolher uma pasta, selecione itens do mesmo Setor.</p>}
      </>}
      <label className="form-field"><span>Motivo *</span><textarea required minLength={3} maxLength={2000} rows={2} disabled={busy} value={notes} onChange={e => setNotes(e.target.value)} /></label>
      {error && <div className="notice notice-error" role="alert">{error}</div>}
      <div className="dialog-actions"><button type="button" className="secondary" disabled={busy} onClick={onClose}>Cancelar</button><button className="primary" disabled={busy || loading || !assets.length || assets.length > 200 || (!returning && !categoryId) || notes.trim().length < 3}>{busy ? 'Salvando…' : returning ? `Retornar ${assets.length} item(ns)` : `Enviar ${assets.length} item(ns) para Estoque`}</button></div>
    </form>
  </Dialog>;
}
