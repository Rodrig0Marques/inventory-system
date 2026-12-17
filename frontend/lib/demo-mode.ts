export const DEMO_TOKEN = 'inventory-local-demo';

export function isLocalDemoEnabled() {
  return process.env.NODE_ENV === 'development'
    && process.env.NEXT_PUBLIC_LOCAL_DEMO === 'true'
    && typeof window !== 'undefined'
    && ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
}
