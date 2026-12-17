'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api';
import { categoryPath, type CategoryNode } from '../lib/inventory';

type Kind = 'STOCK_ITEM' | 'COMPONENT';
type Category = CategoryNode & { itemKind: Kind | null };
type Folder = CategoryNode & { itemKind: Kind | null; poolId: string };
type PendingItem = { id: string; name: string; poolId: string; categoryId: string; active: boolean; available: number; installed: number; pool: { name: string }; _count: { components: number } };

function ReviewRow({ item, categories, folders, onSaved }: { item: PendingItem; categories: Category[]; folders: Folder[]; onSaved: () => Promise<void> }) {
  const [kind, setKind] = useState<Kind>(item._count.components ? 'COMPONENT' : 'STOCK_ITEM');
  const [categoryId, setCategoryId] = useState(item.categoryId), [name, setName] = useState(item.name);
  const [folderId, setFolderId] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const allowed = categories.filter(c => c.itemKind === kind);
  const allowedFolders = folders.filter(f => f.itemKind === kind && f.poolId === item.poolId);
  async function save(event: FormEvent) {
    event.preventDefault(); if (busy) return;
    setBusy(true); setError('');
    try {
      await api(`/stock/profiles/${item.id}/classify`, { method: 'POST', body: JSON.stringify({ kind, categoryId, name, folderId: folderId || null }) });
      await onSaved();
    } catch (e) { setError(e instanceof Error ? e.message : 'Falha ao classificar.'); }
    finally { setBusy(false); }
  }
  return <div className="card section-card">
    <form className="stack-form" onSubmit={save}>
      <div><strong>{item.name}</strong> · {item.pool.name}{!item.active && ' · Arquivado'}<p className="field-help">Disponíveis: {item.available} · Instalados: {item.installed}. Saldos e histórico serão preservados.</p></div>
      <div className="stock-form-grid">
        <label className="form-field"><span>Nome do cadastro</span><input required maxLength={200} value={name} onChange={e => setName(e.target.value)} /></label>
        <div className="form-field"><label htmlFor={`kind-${item.id}`}>Destino</label><select id={`kind-${item.id}`} value={kind} disabled={busy || item._count.components > 0} onChange={e => { setKind(e.target.value as Kind); setCategoryId(''); setFolderId(''); }}><option value="STOCK_ITEM">Estoque — item completo</option><option value="COMPONENT">Componentes — peça de máquina</option></select></div>
        <div className="form-field"><label htmlFor={`category-${item.id}`}>Categoria / subcategoria</label><select id={`category-${item.id}`} required value={allowed.some(c => c.id === categoryId) ? categoryId : ''} onChange={e => setCategoryId(e.target.value)}><option value="">Selecione</option>{allowed.map(c => <option key={c.id} value={c.id}>{categoryPath(categories, c.id)}</option>)}</select></div>
        <div className="form-field"><label htmlFor={`folder-${item.id}`}>Pasta no módulo de destino</label><select id={`folder-${item.id}`} value={folderId} onChange={e => setFolderId(e.target.value)}><option value="">Sem pasta</option>{allowedFolders.map(f => <option key={f.id} value={f.id}>{categoryPath(allowedFolders, f.id)}</option>)}</select></div>
      </div>
      {!!item._count.components && <p className="field-help">O histórico de instalação exige a classificação como componente.</p>}
      {error && <div className="notice notice-error" role="alert">{error}</div>}
      <div className="form-actions-row"><button className="primary" disabled={busy || !allowed.some(c => c.id === categoryId)}>{busy ? 'Classificando...' : 'Confirmar classificação'}</button></div>
    </form>
  </div>;
}

export function ClassificationReview({ canEdit, revision }: { canEdit: boolean; revision?: number }) {
  const [items, setItems] = useState<PendingItem[]>([]), [error, setError] = useState('');
  const [categories, setCategories] = useState<Category[]>([]), [folders, setFolders] = useState<Folder[]>([]);
  const load = useCallback(async () => {
    const [data, categoryData, folderData] = await Promise.all([
      api<{ profiles: PendingItem[] }>('/stock/catalog?kind=UNCLASSIFIED&active=all'),
      api<Category[]>('/categories?kind=ALL'), api<Folder[]>('/folders?kind=ALL'),
    ]);
    setItems(data.profiles);
    setCategories(categoryData); setFolders(folderData);
  }, []);
  useEffect(() => { load().catch(e => setError(e.message)); }, [load, revision]);
  if (!items.length && !error) return null;
  return <section id="classification" className="section-card">
    <div className="section-heading"><div><h2>Cadastros antigos para revisar ({items.length})</h2><p>Escolha o módulo de cada cadastro. Os itens desta lista ficam fora dos saldos de Estoque e Componentes até serem classificados.</p></div></div>
    {error && <div className="notice notice-error">{error}</div>}
    {canEdit ? items.map(item => <ReviewRow key={item.id} item={item} categories={categories} folders={folders} onSaved={load} />) : <div className="notice notice-info">Solicite a classificação a um usuário com permissão para gerenciar estoque.</div>}
  </section>;
}
