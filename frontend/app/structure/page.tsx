'use client';

import Link from 'next/link';
import { ClassificationReview } from '../../components/ClassificationReview';
import { Icon } from '../../components/Icon';
import { categoryPath, descendantIds } from '../../lib/inventory';
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { getSessionUser, hasPermission } from '../../lib/session';

type Scope = 'STOCK_ITEM' | 'COMPONENT' | 'GENERAL';
const scopes: Array<{ kind: Scope; label: string; query: string }> = [{ kind: 'STOCK_ITEM', label: 'Estoque', query: 'stock' }, { kind: 'COMPONENT', label: 'Componentes', query: 'components' }, { kind: 'GENERAL', label: 'Ativos e não patrimoniados', query: 'inventory' }];

type Pool = { id: string; name: string };
type Folder = {
  id: string;
  name: string;
  poolId: string;
  parentId?: string | null;
  pool: Pool;
  _count: { assets: number; stockAssets?: number; children: number; profiles?: number };
};
type Category = {
  itemKind?: 'STOCK_ITEM' | 'COMPONENT' | null;
  effectiveKind?: 'STOCK_ITEM' | 'COMPONENT' | null;
  parentId?: string | null;
  id: string;
  name: string;
  description?: string | null;
  _count: { assets: number; stockAssets?: number; nonPatrimonialItems?: number };
};

export default function StructurePage() {
  const [scope, setScope] = useState<Scope>('STOCK_ITEM'), [ready, setReady] = useState(false), [loading, setLoading] = useState(true);
  const loadSequence = useRef(0);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const scopeLabel = scopes.find(s => s.kind === scope)!.label;
  const modulePath = scope === 'STOCK_ITEM' ? '/stock' : scope === 'COMPONENT' ? '/components' : '/assets';
  const [pools, setPools] = useState<Pool[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [canCreateCategory, setCanCreateCategory] = useState(false);
  const [canEditCategory, setCanEditCategory] = useState(false);
  const [canDeleteCategory, setCanDeleteCategory] = useState(false);
  const [canManageStock, setCanManageStock] = useState(false);
  const [categoryParent, setCategoryParent] = useState('');
  const [categoryName, setCategoryName] = useState('');
  const [categoryDescription, setCategoryDescription] = useState('');
  const [editingCategoryId, setEditingCategoryId] = useState('');
  const [folderName, setFolderName] = useState('');
  const [folderPool, setFolderPool] = useState('');
  const [parentId, setParentId] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [canCreateFolder, setCanCreateFolder] = useState(false);
  const [canDeleteFolder, setCanDeleteFolder] = useState(false);

  const load = useCallback(async () => {
    const sequence = ++loadSequence.current;
    setLoading(true);
    const [poolData, folderData, categoryData] = await Promise.all([
      api<Pool[]>('/pools'),
      api<Folder[]>(`/folders?kind=${scope}`),
      api<Category[]>(`/categories?kind=${scope}`),
    ]);
    if (sequence !== loadSequence.current) return;
    setLoading(false);
    setRevision(value => value + 1);
    setPools(poolData);
    setFolders(folderData);
    setCategories(categoryData);
    setFolderPool(value => value || poolData[0]?.id || '');
  }, [scope]);

  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    setScope(scopes.find(s => s.query === query.get('module'))?.kind || 'STOCK_ITEM');
    if (query.get('poolId')) setFolderPool(query.get('poolId')!);
    setReady(true);
    const session = getSessionUser();
    setCanManageStock(hasPermission('STOCK_MANAGE', session));
    setCanCreateCategory(hasPermission('CATEGORY_CREATE', session));
    setCanEditCategory(hasPermission('CATEGORY_EDIT', session));
    setCanDeleteCategory(hasPermission('CATEGORY_DELETE', session));
    setCanCreateFolder(hasPermission('FOLDER_CREATE', session));
    setCanDeleteFolder(hasPermission('FOLDER_DELETE', session));

  }, []);

  useEffect(() => {
    if (!ready) return;
    load().catch(() => { setError('Não foi possível carregar as categorias e pastas.'); setLoading(false); });
    return () => { loadSequence.current++; };
  }, [load, ready]);

  function changeScope(kind: Scope) {
    if (kind === scope || busy) return;
    loadSequence.current++; setScope(kind); setLoading(true); setCategories([]); setFolders([]);
    resetCategoryForm(); setParentId(''); setFolderName(''); setError(''); setSuccess('');
    const query = new URLSearchParams(window.location.search);
    query.set('module', scopes.find(s => s.kind === kind)!.query);
    window.history.replaceState(null, '', `/structure?${query}`);
  }

  const availableParents = useMemo(() => folders.filter(folder => folder.poolId === folderPool), [folders, folderPool]);
  const categoryParentOptions = useMemo(() => {
    if (!editingCategoryId) return categories;
    const blocked = descendantIds(categories, editingCategoryId);
    return categories.filter(category => !blocked.has(category.id));
  }, [categories, editingCategoryId]);

  function resetCategoryForm() {
    setEditingCategoryId('');
    setCategoryName('');
    setCategoryDescription('');
    setCategoryParent('');
  }

  function startEditCategory(category: Category) {
    setEditingCategoryId(category.id);
    setCategoryName(category.name);
    setCategoryDescription(category.description || '');
    setCategoryParent(category.parentId || '');
    setError('');
    setSuccess('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function saveCategory(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      await api(editingCategoryId ? `/categories/${editingCategoryId}` : '/categories', {
        method: editingCategoryId ? 'PUT' : 'POST',
        body: JSON.stringify({ itemKind: scope === 'GENERAL' ? null : scope, name: categoryName, description: categoryDescription || null, parentId: categoryParent || null }),
      });
      const wasEditing = !!editingCategoryId;
      resetCategoryForm();
      setSuccess(wasEditing ? 'Categoria atualizada com sucesso.' : 'Categoria criada com sucesso.');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : editingCategoryId ? 'Falha ao editar categoria.' : 'Falha ao criar categoria.');
    } finally { setBusy(false); }
  }

  async function createFolder(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      await api('/folders', {
        method: 'POST',
        body: JSON.stringify({ itemKind: scope === 'GENERAL' ? null : scope, name: folderName, poolId: folderPool, parentId: parentId || null }),
      });
      setFolderName('');
      setParentId('');
      setSuccess('Pasta criada com sucesso.');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao criar pasta.');
    } finally { setBusy(false); }
  }

  async function removeCategory(category: Category) {
    if (!window.confirm(`Excluir a categoria "${category.name}"?`)) return;
    if (busy) return;
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      const result = await api<{ message: string }>(`/categories/${category.id}`, { method: 'DELETE' });
      setSuccess(result.message);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao excluir categoria.');
    } finally { setBusy(false); }
  }

  async function removeFolder(folder: Folder) {
    if (!window.confirm(`Excluir a pasta "${folder.name}" do setor "${folder.pool.name}"?`)) return;
    if (busy) return;
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      const result = await api<{ message: string }>(`/folders/${folder.id}`, { method: 'DELETE' });
      setSuccess(result.message);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao excluir pasta.');
    } finally { setBusy(false); }
  }

  return <div className="inventory-module structure-module" data-module={scope === 'STOCK_ITEM' ? 'stock' : scope === 'COMPONENT' ? 'components' : 'structure'}>
    <div className="page-head module-header">
      <div>
        <div className="module-label"><Icon name="hierarchy" />Configuração do inventário</div>
        <h1>Categorias e pastas</h1>
        <div className="page-description">Gerencie uma estrutura independente para cada área do inventário.</div>
      </div>
      <Link className="module-switch" href={modulePath}><Icon name={scope === 'COMPONENT' ? 'chip' : scope === 'STOCK_ITEM' ? 'layers' : 'box'} /><span>Abrir {scopeLabel}</span><Icon name="arrow" /></Link>
    </div>

    <div className="stock-tabs structure-scope-tabs" role="tablist" aria-label="Área de categorias e pastas">{scopes.map(item => <button key={item.kind} type="button" role="tab" disabled={busy} aria-selected={scope === item.kind} className={scope === item.kind ? 'primary' : 'secondary'} onClick={() => changeScope(item.kind)}>{item.label}</button>)}</div>
    <div className="module-purpose"><Icon name={scope === 'COMPONENT' ? 'chip' : scope === 'STOCK_ITEM' ? 'layers' : 'hierarchy'} /><p><strong>Estrutura de {scopeLabel}.</strong> As categorias, pastas e subpastas desta área são exclusivas. Criar, editar ou excluir aqui não altera a estrutura dos outros módulos.</p></div>
    <nav className="structure-sections" aria-label="Seções de configuração"><a href="#categories"><Icon name="hierarchy" />Categorias <span>{categories.length}</span></a><a href="#folders"><Icon name="folder" />Pastas e subpastas <span>{folders.length}</span></a></nav>

    {(error || success) && <div className={`notice ${error ? 'notice-error' : 'notice-success'}`}>{error || success}</div>}
    {!canCreateCategory && !canEditCategory && !canDeleteCategory && !canCreateFolder && !canDeleteFolder && <div className="notice notice-info">Você pode consultar categorias e pastas, mas não possui permissões para alterá-las.</div>}

    {(canCreateCategory || canEditCategory || canCreateFolder) && <section className="management-grid">
      {(canCreateCategory || (canEditCategory && !!editingCategoryId)) && <div className="card form-card">
        <div className="card-heading"><div className="card-icon"><Icon name="hierarchy" /></div><div><h2>{editingCategoryId ? 'Editar categoria' : 'Nova categoria'}</h2><p>{editingCategoryId ? 'Altere nome, descrição ou posição na hierarquia.' : 'Defina o grupo e suas especificações, sem cadastrar unidades.'}</p></div></div>
        <form onSubmit={saveCategory} className="stack-form">
          <div className="form-field"><label htmlFor="category-parent">Categoria pai</label><select id="category-parent" value={categoryParent} onChange={e => setCategoryParent(e.target.value)}><option value="">Raiz das categorias</option>{categoryParentOptions.map(c => <option key={c.id} value={c.id}>{categoryPath(categories,c.id)}</option>)}</select><div className="field-help">{scope === 'COMPONENT' ? 'Exemplo: Memória RAM / DDR4 / 4 GB ou Memória RAM / DDR3 / 4 GB.' : scope === 'STOCK_ITEM' ? 'Exemplo: Periféricos / Fones de ouvido ou Computadores / Desktops.' : 'Exemplo: Equipamentos / Notebooks ou Mobiliário / Cadeiras.'} Nomes precisam ser únicos apenas entre irmãos desta área.</div></div>
          <div className="form-field"><label htmlFor="category-name">Nome</label><input id="category-name" value={categoryName} onChange={e => setCategoryName(e.target.value)} placeholder={scope === 'COMPONENT' ? 'Ex.: Memória RAM, Processadores' : scope === 'STOCK_ITEM' ? 'Ex.: Fones, Teclados, Monitores' : 'Ex.: Projetor, Veículo, Cadeira'} required /></div>
          <div className="form-field"><label htmlFor="category-description">Descrição</label><textarea id="category-description" rows={3} value={categoryDescription} onChange={e => setCategoryDescription(e.target.value)} placeholder="Opcional" /></div>
          <div className="form-actions-row">{editingCategoryId && <button type="button" className="secondary" onClick={resetCategoryForm}>Cancelar</button>}<button className="primary" disabled={busy || loading || (editingCategoryId ? !canEditCategory : !canCreateCategory)}>{editingCategoryId ? 'Salvar categoria' : 'Criar categoria'}</button></div>
        </form>
      </div>}

      {canCreateFolder && <div className="card form-card">
        <div className="card-heading"><div className="card-icon"><Icon name="folder" /></div><div><h2>Nova pasta</h2><p>Organize os itens desta área por setor e local.</p></div></div>
        <form onSubmit={createFolder} className="stack-form">
          <div className="form-field"><label htmlFor="folder-pool">Setor</label><select id="folder-pool" value={folderPool} onChange={e => { setFolderPool(e.target.value); setParentId(''); }} required><option value="" disabled>Selecione</option>{pools.map(pool => <option key={pool.id} value={pool.id}>{pool.name}</option>)}</select></div>
          <div className="form-field"><label htmlFor="folder-name">Nome da pasta</label><input id="folder-name" value={folderName} onChange={e => setFolderName(e.target.value)} placeholder="Ex.: Sala de reunião, Administrativo" required /></div>
          <div className="form-field"><label htmlFor="folder-parent">Pasta pai</label><select id="folder-parent" value={parentId} onChange={e => setParentId(e.target.value)}><option value="">Raiz do setor</option>{availableParents.map(folder => <option key={folder.id} value={folder.id}>{categoryPath(folders, folder.id)}</option>)}</select></div>
          <button className="primary full-button" disabled={loading || !folderPool}>Criar pasta</button>
        </form>
      </div>}
    </section>}

    <div className="notice notice-info">Categorias são compartilhadas apenas dentro desta área. Pastas pertencem ao módulo selecionado e aos setores permitidos.</div>
    <section className="card section-card" id="categories">
      <div className="section-heading"><div><h2>Categorias cadastradas</h2><p>Gerencie nomes e hierarquia. Categorias em uso precisam ser desvinculadas antes da exclusão.</p></div><span className="result-count">{categories.length} categorias</span></div>
      <div className="table-wrap"><table className="structure-category-table">
        <thead><tr><th scope="col">Categoria</th><th scope="col">Categoria pai</th><th scope="col">Consultar itens vinculados</th>{(canEditCategory || canDeleteCategory) && <th scope="col" className="align-right">Configurar</th>}</tr></thead>
        <tbody>{categories.map(category => <tr key={category.id}>
          <td><div className="structure-category-name"><span className="category-symbol"><Icon name="hierarchy" /></span><div><strong>{category.name}</strong><div className="entity-subtitle">{category.effectiveKind === 'COMPONENT' ? 'Componentes' : category.effectiveKind === 'STOCK_ITEM' ? 'Estoque' : 'Geral'}</div>{category.description && <div className="entity-subtitle">{category.description}</div>}</div></div></td>
          <td>{category.parentId ? categoryPath(categories, category.parentId) : <span className="structure-root">Categoria principal</span>}</td>
          <td><div className="structure-item-links">{scope === 'GENERAL' ? <><Link href={`/assets?categoryId=${encodeURIComponent(category.id)}`}>Ativos ({category._count.assets})</Link><Link href={`/non-patrimonial?categoryId=${encodeURIComponent(category.id)}`}>Não patrimoniados ({category._count.nonPatrimonialItems || 0})</Link></> : scope === 'STOCK_ITEM' ? <><Link href={`/stock?tab=assets&categoryId=${encodeURIComponent(category.id)}`}>Com patrimônio ({category._count.stockAssets || 0})</Link><Link href={`/stock?tab=catalog&categoryId=${encodeURIComponent(category.id)}`}>Por quantidade <Icon name="arrow" /></Link></> : <Link href={`${modulePath}?categoryId=${encodeURIComponent(category.id)}`}>Ver em {scopeLabel} <Icon name="arrow" /></Link>}</div></td>
          {(canEditCategory || canDeleteCategory) && <td><div className="row-actions">{canEditCategory && <button type="button" className="table-action" disabled={busy} onClick={() => startEditCategory(category)} aria-label={`Editar categoria ${category.name}`}>Editar</button>}{canDeleteCategory && <button type="button" className="mini-delete" disabled={busy} onClick={() => removeCategory(category)} aria-label={`Excluir categoria ${category.name}`}>Excluir</button>}</div></td>}
        </tr>)}
        {categories.length === 0 && <tr><td colSpan={canEditCategory || canDeleteCategory ? 4 : 3}><div className="empty-state">{loading ? 'Carregando categorias...' : 'Nenhuma categoria cadastrada nesta área.'}</div></td></tr>}
        </tbody>
      </table></div>
    </section>

    <ClassificationReview canEdit={canManageStock} revision={revision} />
    <section className="card section-card" id="folders">
      <div className="section-heading"><div><h2>Pastas e subpastas</h2><p>Pastas com ativos, itens, componentes ou subpastas precisam ser esvaziadas antes da exclusão.</p></div></div>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Setor</th><th>Pasta</th><th>Pasta pai</th><th>{scope === 'GENERAL' ? 'Ativos' : scopeLabel}</th><th>Subpastas</th>{canDeleteFolder && <th className="align-right">Ações</th>}</tr></thead>
          <tbody>
            {folders.map(folder => <tr key={folder.id}>
              <td><span className="pool-badge">{folder.pool.name}</span></td>
              <td><div className="entity-title">{folder.name}</div></td>
              <td>{folder.parentId ? categoryPath(folders, folder.parentId) : 'Raiz'}</td>
              <td>{scope === 'GENERAL' ? folder._count.assets : (folder._count.profiles || 0) + (folder._count.stockAssets || 0)}</td><td>{folder._count.children}</td>
              {canDeleteFolder && <td className="align-right"><button type="button" className="icon-danger" disabled={busy} onClick={() => removeFolder(folder)}>Excluir</button></td>}
            </tr>)}
            {folders.length === 0 && <tr><td colSpan={canDeleteFolder ? 6 : 5}><div className="empty-state">{loading ? 'Carregando pastas...' : 'Nenhuma pasta cadastrada nesta área.'}</div></td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  </div>;
}
