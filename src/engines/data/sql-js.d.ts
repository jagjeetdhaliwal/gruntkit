// sql.js ships without type declarations; these cover the loader the platforms call.
declare module 'sql.js' {
  import type { SqlJs } from '../../platform.ts';
  const initSqlJs: (config?: { locateFile?: (file: string) => string }) => Promise<SqlJs>;
  export default initSqlJs;
}
