import type { AppMeta, WebApp } from './types.ts';

/** An app listed from its metadata whose code is fetched the first time it is opened. */
export function lazyApp(meta: AppMeta, load: () => Promise<WebApp>): WebApp {
  return {
    ...meta,
    async mount(root, preset) {
      const app = await load();
      return app.mount(root, preset);
    },
  };
}
