// The browser apps, for scripts that run in Node: their code uses browser-only modules, so it is only importable
// through Vite. Nothing is mounted; the scripts read what each app says about itself (its id, name and description).
import { createServer } from 'vite';
import type { WebApp } from '../web/src/apps/types.ts';

export async function loadApps(): Promise<WebApp[]> {
  const server = await createServer({ root: 'web', logLevel: 'error', server: { middlewareMode: true }, appType: 'custom' });
  try {
    return ((await server.ssrLoadModule('/src/apps/index.ts')) as { apps: WebApp[] }).apps;
  } finally {
    await server.close();
  }
}
