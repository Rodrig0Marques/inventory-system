'use client';

import { useRouter } from 'next/navigation';
import { Icon } from './Icon';

export function BackButton({ className = 'table-action asset-detail-back' }: { className?: string }) {
  const router = useRouter();

  return <button type="button" className={className} onClick={() => router.back()} aria-label="Voltar à página anterior" title="Voltar à página anterior"><Icon name="arrow-left" /><span>Voltar</span></button>;
}
