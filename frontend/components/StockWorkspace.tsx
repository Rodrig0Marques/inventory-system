'use client';

import Link from 'next/link';
import { Icon } from './Icon';
import { AvailableStockTransfer } from './AvailableStockTransfer';
import { StockAssetList } from './StockAssetList';
import { useRouter } from 'next/navigation';
import { cloneElement, FormEvent, isValidElement, ReactNode, useCallback, useEffect, useId, useRef, useState } from 'react';
import { api } from '../lib/api';
import { getSessionUser, hasPermission } from '../lib/session';
import { categoryPath, descendantIds, requestId, type CategoryNode } from '../lib/inventory';

type Pool = { id: string; name: string; active: boolean };
type Totals = { total: number; available: number; installed: number };
type Folder = CategoryNode & { poolId: string };
type Category = CategoryNode & Totals & { effectiveKind?: string | null; profileCount: number; description?: string | null };
type Profile = Totals & { kind: 'STOCK_ITEM' | 'COMPONENT'; folderId?: string | null; active: boolean; id: string; name: string; poolId: string; categoryId: string; description?: string; specifications?: string; manufacturer?: string; model?: string; pool: Pool };
type Catalog = { profiles: Profile[]; categories: Category[]; totals: Totals };
type Asset = { id: string; name: string; patrimonyNumber: string; poolId: string; stockEnteredAt?: string | null };
type Part = { profileId: string; quantity: number; origin: 'FROM_STOCK' | 'REGISTER_INSTALLED' };
type Movement = { id: string; type: string; quantity: number; availableAfter: number; createdAt: string; notes?: string; profile: { name: string; pool: { name: string } } };
const blankProfile = { folderId: '', name: '', categoryId: '', description: '', manufacturer: '', model: '', specifications: '', initialAvailable: 0 };
const initial: Catalog = { profiles: [], categories: [], totals: { total: 0, available: 0, installed: 0 } };
const number = (value: number) => value.toLocaleString('pt-BR');
const labels: Record<string, string> = { RECEIPT: 'Entrada', WITHDRAWAL: 'Baixa do disponível', INSTALL_FROM_STOCK: 'Instalação com retirada', REGISTER_INSTALLED: 'Registro já instalado', RETURN_TO_STOCK: 'Devolução', RETIRE_INSTALLED: 'Baixa de instalado', TRANSFER_OUT: 'Transferência de componente - saída', TRANSFER_IN: 'Transferência de componente - entrada' };
function Field({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  return <div className="form-field"><label htmlFor={id}>{label}</label>{isValidElement<{ id?: string }>(children) ? cloneElement(children, { id }) : children}</div>;
}

function Components({ value, onChange, profiles, count }: { value: Part[]; onChange: (p: Part[]) => void; profiles: Profile[]; count: number }) {
  return <div className="component-editor">
    <div className="section-heading"><div><h3>Componentes por equipamento</h3><p>O mesmo perfil pode ser utilizado em diversos equipamentos.</p></div><button type="button" className="secondary" disabled={!profiles.length || value.length >= 30} onClick={() => onChange([...value, { profileId: '', quantity: 1, origin: 'FROM_STOCK' }])}>+ Componente</button></div>
    {value.map((part, index) => <div className="component-line" key={index}>
      <Field label="Perfil"><select required value={part.profileId} onChange={e => onChange(value.map((p,i) => i === index ? { ...p, profileId: e.target.value } : p))}><option value="">Selecione</option>{profiles.map(p => <option value={p.id} key={p.id}>{p.name} ({p.available} disponíveis)</option>)}</select></Field>
      <Field label="Unidades por ativo"><input required type="number" min={1} max={10000} value={part.quantity} onChange={e => onChange(value.map((p,i) => i === index ? { ...p, quantity: Number(e.target.value) } : p))} /></Field>
      <Field label="Origem das unidades"><select value={part.origin} onChange={e => onChange(value.map((p,i) => i === index ? { ...p, origin: e.target.value as Part['origin'] } : p))}><option value="FROM_STOCK">Usar componentes disponíveis</option><option value="REGISTER_INSTALLED">Já instalado / sem retirar do disponível</option></select></Field>
      <button type="button" className="icon-danger" onClick={() => onChange(value.filter((_,i) => i !== index))}>Remover</button>
      <small className="component-impact">{number((part.quantity || 0) * count)} unidade(s) no lote. {part.origin === 'FROM_STOCK' ? 'Disponível diminui; total permanece igual.' : 'Disponível permanece igual; total aumenta.'}</small>
    </div>)}
    {value.some(p => p.origin === 'REGISTER_INSTALLED') && <div className="notice notice-info">Use <strong>já instalado</strong> somente para unidades reais que ainda não estejam contabilizadas no sistema. Essa opção não duplica uma unidade disponível.</div>}
  </div>;
}

export function StockWorkspace({ mode }: { mode: 'stock' | 'components' }) {
  const router = useRouter();
  const isComponents = mode === 'components';
  const kind = isComponents ? 'COMPONENT' : 'STOCK_ITEM';
  const [folders, setFolders] = useState<Folder[]>([]), [folderId, setFolderId] = useState('');
  const [pools, setPools] = useState<Pool[]>([]), [poolId, setPoolId] = useState('');
  const [catalog, setCatalog] = useState<Catalog>(initial), [categoryId, setCategoryId] = useState('');
  const [catalogActive, setCatalogActive] = useState('true');
  const [tab, setTab] = useState<'catalog' | 'assets' | 'assign' | 'movements'>(isComponents ? 'catalog' : 'assets');
  const [error, setError] = useState(''), [success, setSuccess] = useState(''), [busy, setBusy] = useState(false);
  const [canEdit, setCanEdit] = useState(false), [canAdmin, setCanAdmin] = useState(false), [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState(blankProfile), [editing, setEditing] = useState(''), [showProfile, setShowProfile] = useState(false);
  const [parts, setParts] = useState<Part[]>([]), [selected, setSelected] = useState<Record<string, Asset>>({});
  const [assets, setAssets] = useState<Asset[]>([]), [assetTotal, setAssetTotal] = useState(0), [assetPage, setAssetPage] = useState(1), [search, setSearch] = useState('');
  const [adjustment, setAdjustment] = useState<{ profile: Profile; type: 'RECEIPT' | 'WITHDRAWAL' } | null>(null);
  const [categoryEditor, setCategoryEditor] = useState<{ id: string; name: string; parentId: string; description: string } | null>(null);
  const [quantity, setQuantity] = useState(1), [notes, setNotes] = useState('');
  const [movements, setMovements] = useState<Movement[]>([]), [movementPage, setMovementPage] = useState(1), [movementTotal, setMovementTotal] = useState(0);
  const pending = useRef<{ signature: string; id: string } | null>(null);

  const refresh = useCallback(async () => {
    const data = await api<Catalog>(`/stock/catalog?kind=${kind}&active=${catalogActive}${folderId ? `&folderId=${encodeURIComponent(folderId)}` : ''}${poolId ? `&poolId=${encodeURIComponent(poolId)}` : ""}`);
    setCatalog(data);
  }, [poolId, catalogActive, kind, folderId]);
  useEffect(() => {
    const session = getSessionUser();
    setCanEdit(hasPermission('STOCK_MANAGE', session));
    setCanAdmin(hasPermission('CATEGORY_EDIT', session));
    api<Pool[]>('/pools').then(setPools).catch(e => setError(e.message));
    api<Folder[]>(`/folders?kind=${kind}`).then(setFolders).catch(e => setError(e.message));
    const q = new URLSearchParams(window.location.search);
    if (!isComponents && q.get('assetId')) { router.replace(`/components?${q.toString()}`); return; }
    if (q.get('poolId')) setPoolId(q.get('poolId')!);
    if (q.get('folderId')) setFolderId(q.get('folderId')!);
    if (q.get('categoryId')) setCategoryId(q.get('categoryId')!);
    if (['false', 'all'].includes(q.get('active') || '')) setCatalogActive(q.get('active')!);
    if (q.get('tab') === 'movements') setTab('movements');
    if (q.get('tab') === 'catalog') setTab('catalog');
    if (!isComponents && q.get('tab') === 'assets') setTab('assets');
    if (isComponents && hasPermission('STOCK_MANAGE', session)) {
      if (q.get('tab') === 'assign') setTab('assign');
      if (q.get('assetId')) api<Asset>(`/assets/${encodeURIComponent(q.get('assetId')!)}`).then(a => { setPoolId(a.poolId); setSelected({ [a.id]: a }); setTab('assign'); }).catch(e => setError(e.message));
    }
  }, [isComponents, router, kind]);
  useEffect(() => { let live = true; setLoading(true); refresh().catch(e => { if (live) setError(e.message); }).finally(() => { if (live) setLoading(false); }); return () => { live = false; }; }, [refresh]);
  useEffect(() => {
    if (tab !== 'assign' || !poolId) return;
    let live = true;
    api<{ items: Asset[]; total: number }>(`/assets?area=all&poolId=${encodeURIComponent(poolId)}&page=${assetPage}&pageSize=25&search=${encodeURIComponent(search)}`).then(r => { if (live) { setAssets(r.items); setAssetTotal(r.total); } }).catch(e => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [tab, poolId, search, assetPage]);
  useEffect(() => {
    if (tab !== 'movements') return;
    let live = true;
    api<{ items: Movement[]; total: number }>(`/stock/movements?kind=${kind}&page=${movementPage}${poolId ? `&poolId=${encodeURIComponent(poolId)}` : ''}`).then(r => { if (live) { setMovements(r.items); setMovementTotal(r.total); } }).catch(e => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [tab, poolId, movementPage, success, kind]);

  const scope = categoryId ? descendantIds(catalog.categories, categoryId) : null;
  const visibleProfiles = catalog.profiles.filter(p => !scope || scope.has(p.categoryId));
  const children = catalog.categories.filter(c => (c.parentId || '') === categoryId);
  const currentCategory = catalog.categories.find(c => c.id === categoryId);
  const tabs = isComponents && canEdit ? ['catalog', 'assign', 'movements'] as const : isComponents ? ['catalog', 'movements'] as const : ['assets', 'catalog', 'movements'] as const;
  const metrics: Array<[string, number]> = isComponents
    ? [['Total de componentes', catalog.totals.total], ['Disponíveis', catalog.totals.available], ['Instalados em máquinas', catalog.totals.installed]]
    : [['Disponíveis sem patrimônio', catalog.totals.available], ['Cadastros por quantidade', catalog.profiles.length], ['Categorias com itens por quantidade', new Set(catalog.profiles.map(p => p.categoryId)).size]];

  function moduleHref(path: '/stock' | '/components', overrides: { poolId?: string; categoryId?: string; tab?: 'assign' | 'movements' } = {}) {
    const query = new URLSearchParams();
    const pool = overrides.poolId ?? poolId, category = overrides.categoryId ?? categoryId;
    if (pool) query.set('poolId', pool);
    if (category) query.set('categoryId', category);
    if (catalogActive !== 'true') query.set('active', catalogActive);
    if (overrides.tab) query.set('tab', overrides.tab);
    return query.size ? `${path}?${query.toString()}` : path;
  }

  async function post(path: string, data: object) {
    const signature = JSON.stringify([path, data]);
    if (pending.current?.signature !== signature) pending.current = { signature, id: requestId() };
    return api<{ message?: string }>(path, { method: 'POST', body: JSON.stringify({ ...data, requestId: pending.current.id }) });
  }
  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError(''); setSuccess('');
    try { await work(); pending.current = null; await refresh().catch(() => setError('Operação concluída. Atualize a página para recarregar os saldos.')); }
    catch (e) { setError(e instanceof Error ? e.message : 'Não foi possível concluir a operação.'); }
    finally { setBusy(false); }
  }
  function changePool(id: string) { setPoolId(id); setFolderId(''); setSelected({}); setParts([]); setAssetPage(1); setMovementPage(1); setEditing(''); setShowProfile(false); setError(''); setSuccess(''); }
  function editProfile(p: Profile) { setEditing(p.id); setProfile({ folderId: p.folderId || '', name: p.name, categoryId: p.categoryId, description: p.description || '', manufacturer: p.manufacturer || '', model: p.model || '', specifications: p.specifications || '', initialAvailable: 0 }); setPoolId(p.poolId); setShowProfile(true); }
  function editCategory(id: string) {
    const category = catalog.categories.find(c => c.id === id);
    if (!category) return;
    setCategoryEditor({ id: category.id, name: category.name, parentId: category.parentId || '', description: category.description || '' });
  }
  async function saveCategory(e: FormEvent) {
    e.preventDefault();
    if (!categoryEditor) return;
    await run(async () => {
      await api(`/categories/${categoryEditor.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: categoryEditor.name,
          description: categoryEditor.description || null,
          parentId: categoryEditor.parentId || null,
        }),
      });
      setCategoryEditor(null);
      setSuccess('Categoria atualizada com sucesso.');
    });
  }
  async function saveProfile(e: FormEvent) {
    e.preventDefault();
    await run(async () => {
      if (editing) { const { initialAvailable, ...data } = profile; await api(`/stock/profiles/${editing}`, { method: 'PUT', body: JSON.stringify({ ...data, folderId: data.folderId || null }) }); }
      else await post('/stock/profiles', { ...profile, folderId: profile.folderId || null, poolId, kind });
      setProfile(blankProfile); setEditing(''); setShowProfile(false); setSuccess('Cadastro salvo. Use Entrada / baixa nesta página para registrar unidades.');
    });
  }
  async function assign(e: FormEvent) {
    e.preventDefault();
    const count = Object.keys(selected).length;
    if (!window.confirm(`Associar os componentes a ${count} equipamento(s)? Confira a origem de cada unidade antes de continuar.`)) return;
    await run(async () => { await post('/stock/assign', { poolId, assetIds: Object.keys(selected), components: parts }); setSelected({}); setParts([]); setSuccess('Componentes associados; saldos atualizados.'); });
  }


  return <div className={`inventory-module stock-module${isComponents ? ' components-module' : ''}`}>
    <div className="page-head module-header"><div><div className="module-label"><Icon name={isComponents ? 'chip' : 'layers'} />{isComponents ? 'Catálogo técnico' : 'Controle de unidades'}</div><h1>{isComponents ? 'Componentes' : 'Estoque'}</h1><div className="page-description">{isComponents ? 'Controle peças eletrônicas internas, seus saldos e instalações em máquinas.' : 'Cadastre e controle fones, teclados, mouses, monitores e computadores montados.'}</div></div>
      <Field label="Setor"><select value={poolId} onChange={e => changePool(e.target.value)}><option value="">Todos os meus Setores</option>{pools.map(p => <option key={p.id} value={p.id}>{p.name}{p.active ? '' : ' (inativo)'}</option>)}</select></Field></div>
    <div className="module-purpose"><Icon name={isComponents ? 'chip' : 'layers'} /><p><strong>{isComponents ? 'Peças que compõem uma máquina.' : 'Produtos e equipamentos completos.'}</strong> {isComponents ? 'Memória RAM, processador, placa-mãe e armazenamento interno. Cadastre, movimente e instale as peças por aqui.' : 'Fone de ouvido, teclado, mouse, monitor e computador montado. Cadastre os itens e acompanhe as unidades disponíveis por aqui.'} <Link href={moduleHref(isComponents ? '/stock' : '/components', { categoryId: '' })}>Abrir {isComponents ? 'Estoque' : 'Componentes'} <Icon name="arrow" /></Link></p></div>
    {(error || success) && <div role="status" className={`notice ${error ? 'notice-error' : 'notice-success'}`}>{error || success}</div>}
    {!pools.length && !loading && <div className="notice notice-info">Nenhum Setor disponível. Solicite ao administrador a liberação dos seus Setores em Usuários.</div>}
    <div className="stock-kpis" hidden={!isComponents && tab === 'assets'}>{metrics.map(([label, value]) => <div className="card stock-kpi" key={label}><span>{label}</span><strong>{number(value)}</strong></div>)}</div>
    <p className="field-help">{isComponents ? 'Total = disponíveis + instalados. Use categorias como Memória RAM / DDR4 / 4 GB para distinguir as especificações.' : 'Itens com patrimônio mantêm seu controle individual. Itens por quantidade possuem saldo e movimentações próprios.'}</p>
    <label className="form-field"><span>Pasta / subpasta</span><select value={folderId} onChange={e => setFolderId(e.target.value)}><option value="">Todas as pastas</option>{folders.filter(f => !poolId || f.poolId === poolId).map(f => <option key={f.id} value={f.id}>{categoryPath(folders, f.id)}</option>)}</select></label><label className="form-field" hidden={tab === 'assets'}><span>Cadastros exibidos</span><select value={catalogActive} onChange={event => setCatalogActive(event.target.value)}><option value="true">Ativos</option><option value="false">Arquivados</option><option value="all">Todos</option></select></label><div className="stock-tabs" role="tablist" aria-label={isComponents ? 'Seções de componentes' : 'Seções de estoque'}>{tabs.map(t => <button role="tab" aria-selected={tab === t} type="button" className={tab === t ? 'primary' : 'secondary'} key={t} onClick={() => { setTab(t); setError(''); }}>{({ catalog: isComponents ? 'Perfis técnicos' : 'Itens por quantidade', assets: 'Itens com patrimônio', assign: 'Associar a ativos', movements: isComponents ? 'Movimentações' : 'Movimentações por quantidade' })[t]}</button>)}</div>

    {!isComponents && tab === 'assets' && <StockAssetList poolId={poolId} folderId={folderId} categories={catalog.categories} initialCategoryId={categoryId} />}
    {tab === 'catalog' && <>
      <section className="card section-card"><div className="section-heading"><div><h2>{isComponents ? 'Perfis por categoria' : 'Consultar estoque por categoria'}</h2><p>{isComponents ? 'Navegue pelas categorias para encontrar as especificações dos componentes.' : 'Selecione uma categoria para conferir os itens e unidades disponíveis.'}</p></div><Link className="module-switch" href={`/structure?module=${isComponents ? 'components' : 'stock'}`}><Icon name="hierarchy" />Configurar categorias e pastas<Icon name="arrow" /></Link></div>
        <div className="stock-breadcrumb"><button type="button" onClick={() => setCategoryId('')}>Todas as categorias</button>{currentCategory && <><span>/ {categoryPath(catalog.categories, categoryId)}</span><button type="button" onClick={() => setCategoryId(currentCategory.parentId || '')}>Voltar um nível</button></>}</div>
        <div className="stock-category-grid">{children.map(c => <button type="button" className="stock-category" key={c.id} onClick={() => setCategoryId(c.id)}><strong>{c.name}</strong>{isComponents ? <><span>Perfis técnicos: <b>{number(c.profileCount)}</b></span>{c.description && <small>{c.description}</small>}</> : <><span>Unidades: <b>{number(c.total)}</b></span><span>Disponíveis: <b>{number(c.available)}</b></span></>}</button>)}</div>
        {currentCategory && <div className="notice notice-info">{isComponents ? `${currentCategory.name}: ${number(currentCategory.profileCount)} perfis técnicos, incluindo subcategorias.` : `${currentCategory.name}: ${number(currentCategory.total)} unidades no total, ${number(currentCategory.available)} disponíveis, incluindo subcategorias.`}</div>}
      </section>
      <section className="card section-card"><div className="section-heading"><div><h2>{isComponents ? 'Componentes cadastrados' : 'Itens de estoque'}</h2><p>{isComponents ? 'Defina nome, fabricante, modelo e especificações de cada perfil.' : 'Controle unidades sem patrimônio individual. Para os itens enviados de Ativos, abra Itens com patrimônio.'}</p></div>{canEdit && <button type="button" className="primary" disabled={!poolId} onClick={() => { setEditing(''); setProfile({ ...blankProfile, categoryId }); setShowProfile(!showProfile); }}>{isComponents ? '+ Novo componente' : '+ Novo item'}</button>}</div>
        {canEdit && !poolId && <p className="field-help">Selecione um Setor no topo para criar um cadastro.</p>}
        {canEdit && showProfile && <form onSubmit={saveProfile} className="stock-profile-form">
          <div className="stock-form-grid"><Field label={isComponents ? "Nome do componente *" : "Nome do item *"}><input required maxLength={200} value={profile.name} onChange={e => setProfile({ ...profile, name: e.target.value })} /></Field>
          <div className="form-field"><label htmlFor="profile-category">Categoria / subcategoria *</label><div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}><select id="profile-category" style={{ flex: '1 1 320px' }} required value={profile.categoryId} onChange={e => setProfile({ ...profile, categoryId: e.target.value })}><option value="">Selecione</option>{catalog.categories.map(c => <option key={c.id} value={c.id}>{categoryPath(catalog.categories, c.id)}</option>)}</select>{canAdmin && profile.categoryId && <button type="button" className="secondary" onClick={() => editCategory(profile.categoryId)}>Editar categoria</button>}</div></div>
          <Field label="Pasta / subpasta"><select value={profile.folderId} onChange={e => setProfile({ ...profile, folderId: e.target.value })}><option value="">Sem pasta</option>{folders.filter(f => f.poolId === poolId).map(f => <option key={f.id} value={f.id}>{categoryPath(folders, f.id)}</option>)}</select></Field><Field label="Fabricante"><input value={profile.manufacturer} onChange={e => setProfile({ ...profile, manufacturer: e.target.value })} /></Field><Field label="Modelo"><input value={profile.model} onChange={e => setProfile({ ...profile, model: e.target.value })} /></Field>
          <Field label="Especificações técnicas"><textarea rows={2} value={profile.specifications} onChange={e => setProfile({ ...profile, specifications: e.target.value })} /></Field></div>
          <p className="field-help">{editing ? 'Alterar o cadastro preserva os saldos e o histórico.' : 'O cadastro será criado com saldo zero. Registre as entradas usando Entrada / baixa nesta página.'}</p>
          <div className="form-actions-row"><button type="button" className="secondary" onClick={() => setShowProfile(false)}>Cancelar</button><button className="primary" disabled={busy || !poolId}>{busy ? 'Salvando...' : 'Salvar cadastro'}</button></div>
        </form>}
        <div className="table-wrap"><table><thead><tr><th>{isComponents ? 'Componente / especificações' : 'Item / especificações'}</th><th>Setor</th><th>Categoria</th><th>Disponível</th>{isComponents && <><th>Instalado</th><th>Total</th></>}<th>Ações</th></tr></thead><tbody>
          {visibleProfiles.map(p => <tr key={p.id}>
            <td><strong>{p.name}</strong><div className="entity-subtitle stock-specs">{p.specifications || [p.manufacturer, p.model].filter(Boolean).join(' - ')}</div></td>
            <td>{p.pool.name}</td><td>{categoryPath(catalog.categories, p.categoryId)}</td>
            <td>{number(p.available)}</td>{isComponents && <><td>{number(p.installed)}</td><td><b>{number(p.total)}</b></td></>}
            <td><div className="row-actions">
              {canEdit && (p.active ? <>
                <button type="button" className="table-action" onClick={() => editProfile(p)}>Editar</button>
                <AvailableStockTransfer profile={p} pools={pools} onSuccess={message => { setSuccess(message); setError(''); void refresh().catch(() => setError('Transferência concluída. Atualize a página para recarregar os saldos.')); }} />
                <button type="button" className="table-action" onClick={() => { setAdjustment({ profile: p, type: 'RECEIPT' }); setQuantity(1); setNotes(''); }}>Entrada / baixa</button>
                <button type="button" className="icon-danger" disabled={busy || p.total > 0} onClick={() => { if (window.confirm('Arquivar este cadastro sem saldo? O histórico permanece.')) run(async () => { await api(`/stock/profiles/${p.id}`, { method: 'DELETE' }); setSuccess('Cadastro arquivado.'); }); }}>Arquivar</button>
              </> : <button type="button" className="table-action" disabled={busy} onClick={() => run(async () => { await api(`/stock/profiles/${p.id}/reactivate`, { method: 'POST' }); setSuccess('Cadastro reativado.'); })}>Reativar</button>)}
            </div></td>
          </tr>)}
          {!visibleProfiles.length && <tr><td colSpan={isComponents ? 7 : 5}><div className="empty-state">{loading ? 'Carregando...' : 'Nenhum perfil neste recorte. Verifique os filtros de setor, categoria e perfis.'}</div></td></tr>}
        </tbody></table></div>
      </section>
    </>}

    {isComponents && tab === 'assign' && canEdit && <section className="card section-card"><div className="section-heading"><div><h2>Associar componentes a ativos existentes</h2><p>Selecione os equipamentos e a quantidade por equipamento. O lote inteiro é validado antes da gravação.</p></div></div>
      {!poolId ? <div className="notice notice-info">Selecione um Setor no topo.</div> : <form onSubmit={assign}>
        <Field label="Buscar equipamento"><input value={search} onChange={e => { setSearch(e.target.value); setAssetPage(1); }} placeholder="Patrimônio ou nome" /></Field>
        <div className="asset-picker">{assets.map(a => <label key={a.id}><input type="checkbox" checked={!!selected[a.id]} onChange={e => setSelected(prev => { const next = { ...prev }; if (e.target.checked) next[a.id] = a; else delete next[a.id]; return next; })} /><span><b>{a.patrimonyNumber}</b> {a.name}{a.stockEnteredAt ? " · Estoque" : ""}</span><Link className="table-action" href={`/assets/${a.id}`}>Detalhes</Link></label>)}</div>
        <div className="stock-pagination"><button type="button" className="secondary" disabled={assetPage === 1} onClick={() => setAssetPage(assetPage - 1)}>Anterior</button><span>Página {assetPage} | {assetTotal} ativos | {Object.keys(selected).length} selecionados</span><button type="button" className="secondary" disabled={assetPage * 25 >= assetTotal} onClick={() => setAssetPage(assetPage + 1)}>Próxima</button></div>
        <Components value={parts} onChange={setParts} profiles={catalog.profiles.filter(p => p.active)} count={Object.keys(selected).length} />
        <div className="form-actions-row"><button type="button" className="secondary" onClick={() => setSelected({})}>Limpar seleção</button><button className="primary" disabled={busy || !Object.keys(selected).length || Object.keys(selected).length > 200 || !parts.length}>{busy ? 'Associando...' : `Associar a ${Object.keys(selected).length} ativo(s)`}</button></div>
      </form>}
    </section>}


    {tab === 'movements' && <section className="card section-card"><div className="section-heading"><div><h2>{isComponents ? 'Movimentações de componentes' : 'Movimentações de estoque'}</h2><p>{isComponents ? 'Histórico dos Setores aos quais você tem acesso, somente dos cadastros deste módulo.' : 'Histórico dos itens por quantidade. Para patrimônios individuais, abra Detalhes / histórico na aba Itens com patrimônio.'}</p></div></div><div className="table-wrap"><table><thead><tr><th>Data</th><th>Setor</th><th>Perfil</th><th>Operação</th><th>Quantidade</th><th>Disponível após</th><th>Observação</th></tr></thead><tbody>{movements.map(m => <tr key={m.id}><td>{new Date(m.createdAt).toLocaleString('pt-BR')}</td><td>{m.profile.pool.name}</td><td>{m.profile.name}</td><td>{labels[m.type] || m.type}</td><td>{m.quantity}</td><td>{m.availableAfter}</td><td>{m.notes || '-'}</td></tr>)}{!movements.length && <tr><td colSpan={7}><div className="empty-state">Nenhuma movimentação.</div></td></tr>}</tbody></table></div><div className="stock-pagination"><button className="secondary" disabled={movementPage === 1} onClick={() => setMovementPage(movementPage - 1)}>Anterior</button><span>Página {movementPage} | {movementTotal} registros</span><button className="secondary" disabled={movementPage * 50 >= movementTotal} onClick={() => setMovementPage(movementPage + 1)}>Próxima</button></div></section>}

    {categoryEditor && <div className="modal-backdrop"><div className="modal-card"><div className="modal-heading"><div><h2>Editar categoria</h2><p>Altere o nome, a descrição ou a posição da categoria na hierarquia.</p></div><button type="button" className="modal-close" onClick={() => setCategoryEditor(null)}>×</button></div>
      <form className="stack-form" onSubmit={saveCategory}>
        <Field label="Nome *"><input required maxLength={200} value={categoryEditor.name} onChange={e => setCategoryEditor({ ...categoryEditor, name: e.target.value })} /></Field>
        <Field label="Categoria pai"><select value={categoryEditor.parentId} onChange={e => setCategoryEditor({ ...categoryEditor, parentId: e.target.value })}><option value="">Raiz das categorias</option>{catalog.categories.filter(c => !descendantIds(catalog.categories, categoryEditor.id).has(c.id)).map(c => <option key={c.id} value={c.id}>{categoryPath(catalog.categories, c.id)}</option>)}</select></Field>
        <Field label="Descrição"><textarea rows={3} maxLength={4000} value={categoryEditor.description} onChange={e => setCategoryEditor({ ...categoryEditor, description: e.target.value })} /></Field>
        <p className="field-help">Renomear ou mover a categoria altera o caminho exibido nos perfis e ativos vinculados, sem alterar os saldos.</p>
        <div className="form-actions-row"><button type="button" className="secondary" onClick={() => setCategoryEditor(null)}>Cancelar</button><button className="primary" disabled={busy}>{busy ? 'Salvando...' : 'Salvar categoria'}</button></div>
      </form>
    </div></div>}

    {adjustment && <div className="modal-backdrop"><div className="modal-card"><div className="modal-heading"><div><h2>Saldo disponível</h2><p>{adjustment.profile.name} | {adjustment.profile.pool.name}</p></div><button type="button" className="modal-close" onClick={() => setAdjustment(null)}>×</button></div>
      <form className="stack-form" onSubmit={e => { e.preventDefault(); run(async () => { await post(`/stock/profiles/${adjustment.profile.id}/stock`, { type: adjustment.type, quantity, notes }); setAdjustment(null); setSuccess('Movimentação registrada.'); }); }}>
        <Field label="Operação"><select value={adjustment.type} onChange={e => setAdjustment({ ...adjustment, type: e.target.value as 'RECEIPT' | 'WITHDRAWAL' })}><option value="RECEIPT">Entrada de novas unidades</option><option value="WITHDRAWAL">Baixa do inventário (não instalar)</option></select></Field>
        <Field label="Quantidade"><input type="number" min={1} max={1000000} required value={quantity} onChange={e => setQuantity(Number(e.target.value))} /></Field><Field label="Motivo *"><textarea minLength={3} maxLength={2000} required value={notes} onChange={e => setNotes(e.target.value)} /></Field>{isComponents && <p className="field-help">Para instalar em um computador, use a aba Associar a ativos. A instalação retira unidades disponíveis sem diminuir o total.</p>}<button className="primary" disabled={busy}>{busy ? 'Salvando...' : 'Registrar movimentação'}</button>
      </form></div></div>}
  </div>;
}
