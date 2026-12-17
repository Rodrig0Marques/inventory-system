import type { IconName } from '../components/Icon';
import type { UserRole } from './session';

export type ModuleTheme = 'overview' | 'assets' | 'non-patrimonial' | 'stock' | 'components' | 'pools' | 'structure' | 'imports' | 'audit' | 'users';
export type NavigationItem = { href: string; label: string; description?: string; icon: IconName; module: ModuleTheme; group: string; roles?: UserRole[] };

export const navigation: NavigationItem[] = [
  { href: '/', label: 'Visão geral', icon: 'grid', module: 'overview', group: 'Workspace' },
  { href: '/assets', label: 'Ativos', icon: 'box', module: 'assets', group: 'Workspace' },
  { href: '/non-patrimonial', label: 'Não patrimoniados', icon: 'clipboard', module: 'non-patrimonial', group: 'Workspace' },
  { href: '/stock', label: 'Estoque', icon: 'layers', module: 'stock', group: 'Workspace' },
  { href: '/components', label: 'Componentes', icon: 'chip', module: 'components', group: 'Workspace' },
  { href: '/pools', label: 'Setores', icon: 'users', module: 'pools', group: 'Organização' },
  { href: '/structure', label: 'Categorias e pastas', icon: 'hierarchy', module: 'structure', group: 'Organização' },
  { href: '/imports', label: 'Importações', icon: 'upload', module: 'imports', group: 'Organização' },
  { href: '/audit', label: 'Auditoria', icon: 'history', module: 'audit', group: 'Administração', roles: ['ADMIN'] },
  { href: '/users', label: 'Usuários', icon: 'shield', module: 'users', group: 'Administração', roles: ['ADMIN'] },
];

export function normalizeSearch(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
}
