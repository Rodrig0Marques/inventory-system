'use client';

import Link from 'next/link';
import { ClassificationReview } from '../../components/ClassificationReview';
import { Icon } from '../../components/Icon';
import { categoryPath, descendantIds } from '../../lib/inventory';
import { FormEvent, useEffect, useMemo, useState } from 'react';
import { api } from '../../lib/api';
import { getSessionUser, hasPermission } from '../../lib/session';

type Pool = { id: string; name: string };
type Folder = {
  id: string;
  name: string;
  poolId: string;
  parentId?: string | null;
  pool: Pool;
  _count: { assets: number; children: number; profiles?: number };
};
type Category = {
  itemKind?: 'STOCK_ITEM' | 'COMPONENT' | null;
  effectiveKind?: 'STOCK_ITEM' | 'COMPONENT' | null;
  parentId?: string | null;
  id: string;
  name: string;
  description?: string | null;
  _count: { assets: number; nonPatrimonialItems?: number };
};

export default function StructurePage() {
  const [pools, setPools] = useState<Pool[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [canCreateCategory, setCanCreateCategory] = useState(false);
  const [canEditCategory, setCanEditCategory] = useState(false);
  const [canDeleteCategory, setCanDeleteCategory] = useState(false);
  const [categoryKind, setCategoryKind] = useState('');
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

  async function load() {
    const [poolData, folderData, categoryData] = await Promise.all([
      api<Pool[]>('/pools'),
      api<Folder[]>('/folders'),
      api<Category[]>('/categories'),
    ]);
    setPools(poolData);
    setFolders(folderData);
    setCategories(categoryData);
    setFolderPool(value => value || poolData[0]?.id || '');
  }

  useEffect(() => {
    const session = getSessionUser();
    setCanManageStock(hasPermission('STOCK_MANAGE', session));
    setCanCreateCategory(hasPermission('CATEGORY_CREATE', session));
    setCanEditCategory(hasPermission('CATEGORY_EDIT', session));
    setCanDeleteCategory(hasPermission('CATEGORY_DELETE', session));
    setCanCreateFolder(hasPermission('FOLDER_CREATE', session));
    setCanDeleteFolder(hasPermission('FOLDER_DELETE', session));
    load().catch(() => setError('Não foi possível carregar as categorias e pastas.'));
  }, []);

  const availableParents = useMemo(() => folders.filter(folder => folder.poolId === folderPool), [folders, folderPool]);
  const categoryParentOptions = useMemo(() => {
    if (!editingCategoryId) return categories;
    const blocked = descendantIds(categories, editingCategoryId);
    return categories.filter(category => !blocked.has(category.id));
  }, [categories, editingCategoryId]);

  function resetCategoryForm() {
    setEditingCategoryId('');
    setCategoryKind('');
    setCategoryName('');
    setCategoryDescription('');
    setCategoryParent('');
  }

  function startEditCategory(category: Category) {
    setEditingCategoryId(category.id);
    setCategoryKind(category.itemKind || '');
    setCategoryName(category.name);
    setCategoryDescription(category.description || '');
    setCategoryParent(category.parentId || '');
    setError('');
    setSuccess('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function saveCategory(event: FormEvent) {
    event.preventDefault();
    setError('');
    setSuccess('');
    try {
      await api(editingCategoryId ? `/categories/${editingCategoryId}` : '/categories', {
        method: editingCategoryId ? 'PUT' : 'POST',
        body: JSON.stringify({ itemKind: categoryKind || null, name: categoryName, description: categoryDescription || null, parentId: categoryParent || null }),
      });
      const wasEditing = !!editingCategoryId;
      resetCategoryForm();
      setSuccess(wasEditing ? 'Categoria atualizada com sucesso.' : 'Categoria criada com sucesso.');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : editingCategoryId ? 'Falha ao editar categoria.' : 'Falha ao criar categoria.');
    }
  }

  async function createFolder(event: FormEvent) {
    event.preventDefault();
    setError('');
    setSuccess('');
    try {
      await api('/folders', {
        method: 'POST',
        body: JSON.stringify({ name: folderName, poolId: folderPool, parentId: parentId || null }),
      });
      setFolderName('');
      setParentId('');
      setSuccess('Pasta criada com sucesso.');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao criar pasta.');
    }
  }

  async function removeCategory(category: Category) {
    if (!window.confirm(`Excluir a categoria "${category.name}"?`)) return;
    setError('');
    setSuccess('');
    try {
      const result = await api<{ message: string }>(`/categories/${category.id}`, { method: 'DELETE' });
      setSuccess(result.message);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao excluir categoria.');
    }
  }

  async function removeFolder(folder: Folder) {
    if (!window.confirm(`Excluir a pasta "${folder.name}" do setor "${folder.pool.name}"?`)) return;
    setError('');
    setSuccess('');
    try {
      const result = await api<{ message: string }>(`/folders/${folder.id}`, { method: 'DELETE' });
      setSuccess(result.message);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao excluir pasta.');
    }
  }

  return <div className="inventory-module structure-module">
    <div className="page-head module-header">
      <div>
        <div className="module-label"><Icon name="hierarchy" />Configuração do inventário</div>
        <h1>Categorias e pastas</h1>
        <div className="page-description">Defina como os itens são classificados e organize as pastas de cada setor.</div>
      </div>
      <Link className="module-switch" href="/stock"><Icon name="layers" /><span>Consultar saldos no estoque</span><Icon name="arrow" /></Link>
    </div>

    <div className="module-purpose"><Icon name="hierarchy" /><p><strong>Organize o inventário por aqui.</strong> Crie e edite categorias, subcategorias e pastas. Agrupe itens de <Link href="/stock">Estoque</Link> e peças de <Link href="/components">Componentes <Icon name="arrow" /></Link>.</p></div>
    <nav className="structure-sections" aria-label="Seções de configuração"><a href="#categories"><Icon name="hierarchy" />Categorias <span>{categories.length}</span></a><a href="#folders"><Icon name="folder" />Pastas e subpastas <span>{folders.length}</span></a></nav>

    {(error || success) && <div className={`notice ${error ? 'notice-error' : 'notice-success'}`}>{error || success}</div>}
    {!canCreateCategory && !canEditCategory && !canDeleteCategory && !canCreateFolder && !canDeleteFolder && <div className="notice notice-info">Você pode consultar categorias e pastas, mas não possui permissões para alterá-las.</div>}

    {(canCreateCategory || canEditCategory || canCreateFolder) && <section className="management-grid">
      {(canCreateCategory || (canEditCategory && !!editingCategoryId)) && <div className="card form-card">
        <div className="card-heading"><div className="card-icon"><Icon name="hierarchy" /></div><div><h2>{editingCategoryId ? 'Editar categoria' : 'Nova categoria'}</h2><p>{editingCategoryId ? 'Altere nome, descrição ou posição na hierarquia.' : 'Defina o grupo e suas especificações, sem cadastrar unidades.'}</p></div></div>
        <form onSubmit={saveCategory} className="stack-form">
          <div className="form-field"><label>Categoria pai</label><select value={categoryParent} onChange={e => setCategoryParent(e.target.value)}><option value="">Raiz das categorias</option>{categoryParentOptions.map(c => <option key={c.id} value={c.id}>{categoryPath(categories,c.id)}</option>)}</select><div className="field-help">Exemplo: Memória RAM / DDR4 / 4 GB e Memória RAM / DDR3 / 4 GB. Nomes precisam ser únicos apenas dentro da mesma categoria pai.</div></div>
          <div className="form-field"><label>Nome</label><input value={categoryName} onChange={e => setCategoryName(e.target.value)} placeholder="Ex.: Projetor, Veículo, Cadeira" required /></div>
          <label className="form-field"><span>Aplicação da categoria</span><select value={categoryKind} onChange={e => setCategoryKind(e.target.value)}><option value="">Geral / herdar da categoria pai</option><option value="STOCK_ITEM">Estoque — itens completos</option><option value="COMPONENT">Componentes — peças de máquina</option></select><span className="field-help">Subcategorias herdam a aplicação. Itens do outro módulo não podem usar uma categoria restrita.</span></label><div className="form-field"><label>Descrição</label><textarea rows={3} value={categoryDescription} onChange={e => setCategoryDescription(e.target.value)} placeholder="Opcional" /></div>
          <div className="form-actions-row">{editingCategoryId && <button type="button" className="secondary" onClick={resetCategoryForm}>Cancelar</button>}<button className="primary" disabled={editingCategoryId ? !canEditCategory : !canCreateCategory}>{editingCategoryId ? 'Salvar categoria' : 'Criar categoria'}</button></div>
        </form>
      </div>}

      {canCreateFolder && <div className="card form-card">
        <div className="card-heading"><div className="card-icon"><Icon name="folder" /></div><div><h2>Nova pasta</h2><p>Agrupe ativos, itens de estoque e componentes por setor e local.</p></div></div>
        <form onSubmit={createFolder} className="stack-form">
          <div className="form-field"><label>Setor</label><select value={folderPool} onChange={e => { setFolderPool(e.target.value); setParentId(''); }} required><option value="" disabled>Selecione</option>{pools.map(pool => <option key={pool.id} value={pool.id}>{pool.name}</option>)}</select></div>
          <div className="form-field"><label>Nome da pasta</label><input value={folderName} onChange={e => setFolderName(e.target.value)} placeholder="Ex.: Sala de reunião, Administrativo" required /></div>
          <div className="form-field"><label>Pasta pai</label><select value={parentId} onChange={e => setParentId(e.target.value)}><option value="">Raiz do setor</option>{availableParents.map(folder => <option key={folder.id} value={folder.id}>{folder.name}</option>)}</select></div>
          <button className="primary full-button" disabled={!folderPool}>Criar pasta</button>
        </form>
      </div>}
    </section>}

    <div className="notice notice-info">Categorias são globais; pastas e ativos respeitam os Setores permitidos. As ações exibidas dependem das permissões adicionais do usuário.</div>
    <section className="card section-card" id="categories">
      <div className="section-heading"><div><h2>Categorias cadastradas</h2><p>Gerencie nomes e hierarquia. Categorias em uso precisam ser desvinculadas antes da exclusão.</p></div><span className="result-count">{categories.length} categorias</span></div>
      <div className="table-wrap"><table className="structure-category-table">
        <thead><tr><th scope="col">Categoria</th><th scope="col">Categoria pai</th><th scope="col">Consultar itens vinculados</th>{(canEditCategory || canDeleteCategory) && <th scope="col" className="align-right">Configurar</th>}</tr></thead>
        <tbody>{categories.map(category => <tr key={category.id}>
          <td><div className="structure-category-name"><span className="category-symbol"><Icon name="hierarchy" /></span><div><strong>{category.name}</strong><div className="entity-subtitle">{category.effectiveKind === 'COMPONENT' ? 'Componentes' : category.effectiveKind === 'STOCK_ITEM' ? 'Estoque' : 'Geral'}</div>{category.description && <div className="entity-subtitle">{category.description}</div>}</div></div></td>
          <td>{category.parentId ? categoryPath(categories, category.parentId) : <span className="structure-root">Categoria principal</span>}</td>
          <td><div className="structure-item-links"><Link href={`/assets?categoryId=${encodeURIComponent(category.id)}`}>Ativos ({category._count.assets})</Link><Link href={`/non-patrimonial?categoryId=${encodeURIComponent(category.id)}`}>Não patrimoniados ({category._count.nonPatrimonialItems || 0})</Link>{category.effectiveKind !== 'COMPONENT' && <Link href={`/stock?categoryId=${encodeURIComponent(category.id)}`}>Estoque <Icon name="arrow" /></Link>}{category.effectiveKind !== 'STOCK_ITEM' && <Link href={`/components?categoryId=${encodeURIComponent(category.id)}`}>Componentes <Icon name="arrow" /></Link>}</div></td>
          {(canEditCategory || canDeleteCategory) && <td><div className="row-actions">{canEditCategory && <button type="button" className="table-action" onClick={() => startEditCategory(category)} aria-label={`Editar categoria ${category.name}`}>Editar</button>}{canDeleteCategory && <button type="button" className="mini-delete" onClick={() => removeCategory(category)} aria-label={`Excluir categoria ${category.name}`}>Excluir</button>}</div></td>}
        </tr>)}
        {categories.length === 0 && <tr><td colSpan={canEditCategory || canDeleteCategory ? 4 : 3}><div className="empty-state">Nenhuma categoria cadastrada.</div></td></tr>}
        </tbody>
      </table></div>
    </section>

    <ClassificationReview categories={categories} canEdit={canManageStock} />
    <section className="card section-card" id="folders">
      <div className="section-heading"><div><h2>Pastas e subpastas</h2><p>Pastas com ativos, itens, componentes ou subpastas precisam ser esvaziadas antes da exclusão.</p></div></div>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Setor</th><th>Pasta</th><th>Pasta pai</th><th>Ativos</th><th>Itens e componentes</th><th>Subpastas</th>{canDeleteFolder && <th className="align-right">Ações</th>}</tr></thead>
          <tbody>
            {folders.map(folder => <tr key={folder.id}>
              <td><span className="pool-badge">{folder.pool.name}</span></td>
              <td><div className="entity-title">{folder.name}</div></td>
              <td>{folders.find(item => item.id === folder.parentId)?.name || 'Raiz'}</td>
              <td>{folder._count.assets}</td>
              <td>{folder._count.profiles || 0}</td><td>{folder._count.children}</td>
              {canDeleteFolder && <td className="align-right"><button type="button" className="icon-danger" onClick={() => removeFolder(folder)}>Excluir</button></td>}
            </tr>)}
            {folders.length === 0 && <tr><td colSpan={canDeleteFolder ? 7 : 6}><div className="empty-state">Nenhuma pasta cadastrada.</div></td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  </div>;
}
