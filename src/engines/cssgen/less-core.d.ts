// Less ships no types for its environment-neutral core; preprocess.ts describes what it uses.
declare module 'less/lib/less/index.js' {
  const create: (environment: object, fileManagers: object[], version?: string) => unknown;
  export default create;
}
