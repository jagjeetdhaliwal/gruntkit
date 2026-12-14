import { strToU8, zipSync } from 'fflate';
import { addFixture } from './fixtures.ts';
import type { Examples } from './types.ts';

// typescript-check: the website checks with TypeScript 5.9.3 and the command line with 7.0.2 (the versions
// package.json pins). Each example's codes, positions and messages were checked to be the same in both; other versions may word messages differently.
const TS_PROJECT: Record<string, string> = {
  'shop/tsconfig.json': '{ "compilerOptions": { "strict": false } }\n',
  'shop/src/main.ts': "import { total } from './cart';\nimport { formatPrice } from './format';\n\nconsole.log(formatPrice(total([{ price: 250, quantity: 2 }])));\n",
  'shop/src/cart.ts': "export interface Line {\n  price: number;\n  quantity: number;\n}\n\nexport const total = (lines: Line[]): number => lines.reduce((sum, line) => sum + line.price * line.quantity, 0);\n",
};
addFixture('ts-project-zip', async () => ({ name: 'shop.zip', type: 'application/zip', bytes: zipSync(Object.fromEntries(Object.entries(TS_PROJECT).map(([path, body]) => [path, strToU8(body)])), { mtime: new Date(1980, 0, 1) }) }));
addFixture('ts-cart', async () => ({ name: 'cart.ts', type: 'text/plain', bytes: strToU8(TS_PROJECT['shop/src/cart.ts']!) }));
const TS_LOOSE = "function size(list) {\n  return list.length;\n}\n\nlet count: number = null;\n";
/** The whole text, with either compiler's version: the website runs TypeScript 5.9.3, the command line 7.0.2. */
const tsText = (text: string) => ({ matches: '^' + text.replace(/[.*+?^$|()[\]{}\\]/g, '\\$&').replace('VERSION', '(5\\.9\\.3|7\\.0\\.2)') + '$' });
const TS_SOURCE = 'TypeScript 7.0.2 (tsc --noEmit) and 5.9.3 (the website) give these same codes, positions and messages; the wording can change in other versions';

// Expected outputs were checked by hand against the format specs (TOML 1.0, RFC 9309,
// the sitemaps protocol, RFC 9116, JSON Schema 2020-12, OpenAPI 3.0).

export const sourceCodeExamples: Examples = {
  "ts-to-js": [
    { title: "An interface and type annotations go; ?? stays as modern JavaScript", args: { input: "interface User {\n  id: number;\n  name?: string;\n}\n\nexport function greet(user: User): string {\n  return `Hello, ${user.name ?? 'guest'}`;\n}\n" }, expect: { text: "export function greet(user) {\n  return `Hello, ${user.name ?? 'guest'}`;\n}" } },
    { title: "TSX with the automatic JSX runtime", args: { input: "import type { ReactNode } from 'react';\n\ntype Props = { title: string; children?: ReactNode };\n\nexport function Card({ title, children }: Props) {\n  return <section><h2>{title}</h2>{children}</section>;\n}\n" }, expect: { text: "import {jsxs as _jsxs, jsx as _jsx} from \"react/jsx-runtime\";\n\n\n\nexport function Card({ title, children }) {\n  return _jsxs('section', { children: [_jsx('h2', { children: title}), children]});\n}" }, source: "sucrase 3.35.1; lines stay where they were, so removed types leave blank lines" },
    { title: "Classic React.createElement", args: { input: "export const Badge = ({ label }: { label: string }) => <span className=\"badge\">{label}</span>;\n", jsx: "classic" }, expect: { text: "export const Badge = ({ label }) => React.createElement('span', { className: \"badge\",}, label);" } },
    { title: "JSX kept, types stripped", args: { input: "export const Badge = ({ label }: { label: string }) => <span className=\"badge\">{label}</span>;\n", jsx: "preserve" }, expect: { text: "export const Badge = ({ label }) => <span className=\"badge\">{label}</span>;" } },
    { title: "An enum and an old-style cast, with JSX off", args: { input: "enum Level { Low = 1, High }\nconst level = <Level>Number('2');\n", jsx: "none" }, expect: { text: "var Level; (function (Level) { const Low = 1; Level[Level[\"Low\"] = Low] = \"Low\"; const High = Low + 1; Level[Level[\"High\"] = High] = \"High\"; })(Level || (Level = {}));\nconst level = Number('2');" } },
    { title: "Parameter properties become assignments", args: { input: "class Point {\n  constructor(public x: number, private y = 0) {}\n  get sum(): number { return this.x + this.y; }\n}\n" }, expect: { text: "class Point {\n  constructor( x,  y = 0) {;this.x = x;this.y = y;}\n  get sum() { return this.x + this.y; }\n}" } },
    { title: "Imports used only as types are removed, as TypeScript does", args: { input: "import { Logger, format } from './log';\n\nlet log: Logger;\n" }, expect: { text: "let log;" } },
    { title: "or kept", args: { input: "import { Logger, format } from './log';\n\nlet log: Logger;\n", keepUnusedImports: true }, expect: { text: "import { Logger, format } from './log';\n\nlet log;" } },
    { title: "A namespace holding values is refused, not dropped", args: { input: "export namespace Config {\n  export const retries = 3;\n}\n" }, expect: { error: "Line 1: a namespace that holds values is not supported" } },
    { title: "A syntax error", args: { input: "const total = (a: number, b: number => a + b;\n" }, expect: { error: "Line 1, column 38: Unexpected token" } },
  ],
  "typescript-check": [
    { title: "Clean code: no errors", args: { input: "interface User {\n  id: number;\n  name?: string;\n}\n\nexport function greet(user: User): string {\n  return `Hello, ${user.name ?? 'guest'}`;\n}\n" }, expect: { ...tsText("No errors in 1 file (TypeScript VERSION, strict)"), data: { ok: true, errors: 0, diagnostics: [], files: ['input.ts'] } }, source: TS_SOURCE },
    { title: "A type error: TS2322", args: { input: "const port: number = '8080';\n" }, expect: { ...tsText("1 error in 1 file (TypeScript VERSION, strict)\n\ninput.ts:1:7 error TS2322: Type 'string' is not assignable to type 'number'."), data: { ok: false, errors: 1, diagnostics: [{ file: 'input.ts', line: 1, column: 7, code: 'TS2322', category: 'error', message: "Type 'string' is not assignable to type 'number'." }] } }, source: TS_SOURCE },
    { title: "Strict: implicit any and null are errors", args: { input: TS_LOOSE }, expect: tsText("2 errors in 1 file (TypeScript VERSION, strict)\n\ninput.ts:1:15 error TS7006: Parameter 'list' implicitly has an 'any' type.\ninput.ts:5:5 error TS2322: Type 'null' is not assignable to type 'number'."), source: TS_SOURCE },
    { title: "The same code with strict off", args: { input: TS_LOOSE, strict: false }, expect: tsText("No errors in 1 file (TypeScript VERSION, not strict)"), source: TS_SOURCE },
    { title: "A project as a .zip, with an import that is missing (its tsconfig.json is not read)", args: { files: [{ fixture: 'ts-project-zip' }] }, expect: { ...tsText("1 error in 1 file (TypeScript VERSION, strict)\n\nsrc/main.ts:2:29 error TS2307: Cannot find module './format' or its corresponding type declarations."), data: { files: ['src/main.ts', 'src/cart.ts'] } }, source: TS_SOURCE },
    { title: "Pasted code that imports a file given", args: { input: "import { total, type Line } from './cart';\n\nconst lines: Line[] = [{ price: 3, quantity: '2' }];\nexport const sum = total(lines);\n", files: [{ fixture: 'ts-cart' }] }, expect: { ...tsText("1 error in 1 file (TypeScript VERSION, strict)\n\ninput.ts:3:36 error TS2322: Type 'string' is not assignable to type 'number'."), data: { files: ['input.ts', 'cart.ts'] } }, source: TS_SOURCE },
    { title: "Without the DOM library, document is unknown", args: { input: "document.title = 'Report';\n", lib: 'es2022' }, expect: tsText("1 error in 1 file (TypeScript VERSION, strict)\n\ninput.ts:1:1 error TS2584: Cannot find name 'document'. Do you need to change your target library? Try changing the 'lib' compiler option to include 'dom'."), source: TS_SOURCE },
    { title: "TSX, with JSX types declared in the file itself", args: { input: "declare global {\n  namespace JSX {\n    interface IntrinsicElements {\n      button: { onClick?: () => void; disabled?: boolean };\n    }\n  }\n}\n\nexport const Save = () => <button disabled=\"yes\">Save</button>;\n", jsx: 'preserve' }, expect: { ...tsText("1 error in 1 file (TypeScript VERSION, strict)\n\ninput.tsx:9:35 error TS2322: Type 'string' is not assignable to type 'boolean | undefined'."), data: { options: { jsx: 'preserve' } } }, source: TS_SOURCE },
    { title: "Nothing to check", args: { input: "  " }, expect: { error: "Paste some TypeScript, or give .ts files or one .zip of the project folder." } },
  ],
  "json-schema-validator": [
    { title: "Two problems found", args: {"schema":"{\"type\":\"object\",\"required\":[\"name\",\"age\"],\"properties\":{\"name\":{\"type\":\"string\"},\"age\":{\"type\":\"integer\",\"minimum\":0},\"email\":{\"type\":\"string\",\"format\":\"email\"}}}","input":"{\"name\":\"Ana\",\"age\":-3,\"email\":\"not-an-email\"}"}, expect: { text: "invalid: 2 problems\nage: must be at least 0 (#/properties/age/minimum)\nemail: is not a valid email (#/properties/email/format)" } },
    { title: "A valid document", args: {"schema":"{\"type\":\"array\",\"items\":{\"type\":\"number\"},\"maxItems\":3}","input":"[1, 2.5, 3]"}, expect: { text: "valid" } },
  ],
  "json-schema-to-typescript": [
    { title: "An object with a nested type", args: {"schema":"{\"title\":\"User\",\"type\":\"object\",\"required\":[\"id\",\"name\"],\"properties\":{\"id\":{\"type\":\"integer\"},\"name\":{\"type\":\"string\"},\"role\":{\"enum\":[\"admin\",\"editor\"]},\"address\":{\"type\":\"object\",\"properties\":{\"city\":{\"type\":\"string\"}}}}}"}, expect: { text: "/** User */\nexport interface User {\n  id: number;\n  name: string;\n  role?: \"admin\" | \"editor\";\n  address?: {\n    city?: string;\n  };\n}" } },
  ],
  "html-to-jsx": [
    { title: "Classes, labels and inline styles", args: {"input":"<div class=\"card\" style=\"margin-top: 4px; color: red\">\n  <label for=\"email\">Email</label>\n  <input id=\"email\" type=\"email\" disabled>\n  <!-- note -->\n</div>"}, expect: { text: "<div className=\"card\" style={{ marginTop: '4px', color: 'red' }}>\n  <label htmlFor=\"email\">Email</label>\n  <input id=\"email\" type=\"email\" disabled />\n  {/* note */}\n</div>" } },
  ],
  "svg-to-jsx": [
    { title: "An icon as a typed component", args: {"input":"<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\"><path fill-rule=\"evenodd\" stroke-width=\"2\" d=\"M4 12h16\"/></svg>","removeSize":true}, expect: { text: "import type { SVGProps } from 'react';\n\nexport function Icon(props: SVGProps<SVGSVGElement>) {\n  return (\n    <svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" {...props}>\n      <path fillRule=\"evenodd\" strokeWidth=\"2\" d=\"M4 12h16\" />\n    </svg>\n  );\n}" } },
  ],
  "css-to-js-object": [
    { title: "Declarations as camelCase keys", args: {"input":"background-color: #fff;\nmargin: 0 auto;\n-webkit-transition: opacity 0.2s;\nz-index: 10;"}, expect: { text: "{\n  backgroundColor: '#fff',\n  margin: '0 auto',\n  WebkitTransition: 'opacity 0.2s',\n  zIndex: 10,\n}" } },
  ],
  "js-beautifier": [
    { title: "Lay out minified code", args: {"input":"function add(a,b){if(!a){return b}return a+b}const x={a:1,b:[1,2]};"}, expect: { text: "function add(a, b) {\n  if (!a) {\n    return b\n  }\n  return a + b\n}\nconst x = { a: 1, b: [1, 2] };" } },
  ],
  "typescript-formatter": [
    { title: "Types and generics", args: {"input":"interface P{name:string;age?:number}\nexport function first<T>(xs:T[]):T|undefined{return xs[0]}"}, expect: { text: "interface P {\n  name: string;\n  age?: number\n}\nexport function first<T>(xs: T[]): T | undefined {\n  return xs[0]\n}" } },
  ],
  "js-minifier": [
    { title: "Comments and whitespace go", args: {"input":"// adds two numbers\nfunction add(a, b) {\n  return a + b; /* simple */\n}\n\nconst total = add(1, 2)\nconsole.log(total)\n"}, expect: { text: "function add(a,b){return a+b;}\nconst total=add(1,2)\nconsole.log(total)" } },
    { title: "A licence comment is kept", args: {"input":"/*! MIT licence */\nlet a = 1;\nlet b = a ++ + 2;\n"}, expect: { text: "/*! MIT licence */\nlet a=1;let b=a+++2;" } },
  ],
  "syntax-highlighter": [
    { title: "A line of JavaScript", args: {"input":"const n = 42; // answer","language":"javascript"}, expect: { text: "<pre style=\"background:#f6f8fa;color:#1f2328;padding:16px;border-radius:6px;overflow:auto;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px;line-height:1.5\"><code><span style=\"color:#cf222e\">const</span> n = <span style=\"color:#0550ae\">42</span>; <span style=\"color:#6e7781;font-style:italic\">// answer</span></code></pre>" } },
  ],
  "regex-visualizer": [
    { title: "A date pattern", args: {"pattern":"^(\\d{4})-(\\d{2})$"}, expect: { files: { count: 1, type: 'image/svg+xml', contains: ['<svg'] } } },
  ],
  "graphql-to-typescript": [
    { title: "Types, enums and lists", args: {"input":"enum Role { ADMIN USER }\n\ntype User {\n  id: ID!\n  name: String\n  role: Role!\n  friends: [User!]!\n}\n"}, expect: { text: "export type Role = 'ADMIN' | 'USER';\n\nexport interface User {\n  __typename?: 'User';\n  id: string;\n  name: string | null;\n  role: Role;\n  friends: Array<User>;\n}" } },
  ],
  "graphql-formatter": [
    { title: "A query on one line", args: {"input":"query Q($n:Int=10){posts(first:$n){id title author{name}}}"}, expect: { text: "query Q($n: Int = 10) {\n  posts(first: $n) {\n    id\n    title\n    author {\n      name\n    }\n  }\n}" } },
  ],
  "compose-validator": [
    { title: "A missing service and an unknown key", args: {"input":"services:\n  web:\n    image: nginx:1.27\n    ports:\n      - \"8080:80\"\n    depends_on:\n      - db\n  cache:\n    image: redis:7\n    restat: always\n"}, expect: { text: "invalid: 2 errors (2 services)\nerror   services.web.depends_on: \"db\" is not a service in this file (line 6)\nerror   services.cache.restat: \"restat\" is not a service key; did you mean \"restart\"? (line 10)" } },
    { title: "A valid file", args: {"input":"services:\n  app:\n    build: .\n    ports:\n      - \"3000:3000\"\n"}, expect: { text: "valid (1 service)" } },
  ],
  "k8s-yaml-validator": [
    { title: "A selector that matches no pods", args: {"input":"apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: web\nspec:\n  selector:\n    matchLabels:\n      app: web\n  template:\n    metadata:\n      labels:\n        app: website\n    spec:\n      containers:\n        - name: web\n          image: nginx:1.27\n          resources:\n            limits:\n              memory: 128Mi\n          readinessProbe:\n            httpGet:\n              path: /\n              port: 80\n"}, expect: { text: "invalid: 1 error (1 document: Deployment/web)\nerror   doc 1 Deployment web.spec.selector.matchLabels.app: the pod template must carry the label app: web, or the Deployment selects no pods (line 8)" } },
    { title: "A removed API version", args: {"input":"apiVersion: extensions/v1beta1\nkind: Ingress\nmetadata:\n  name: web\n"}, expect: { text: "invalid: 1 error (1 document: Ingress/web)\nerror   doc 1.apiVersion: extensions/v1beta1 was removed in Kubernetes 1.16/1.22; use networking.k8s.io/v1 (line 1)" } },
  ],
  "k8s-manifest-generator": [
    { title: "A Deployment and a Service", args: {"name":"api","image":"ghcr.io/acme/api:1.4.0","port":8080,"replicas":3,"env":"LOG_LEVEL=info"}, expect: { text: "apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: api\n  labels:\n    app: api\nspec:\n  replicas: 3\n  selector:\n    matchLabels:\n      app: api\n  template:\n    metadata:\n      labels:\n        app: api\n    spec:\n      containers:\n        - name: api\n          image: \"ghcr.io/acme/api:1.4.0\"\n          ports:\n            - containerPort: 8080\n          env:\n            - name: LOG_LEVEL\n              value: info\n          resources:\n            requests:\n              cpu: \"100m\"\n              memory: \"256Mi\"\n            limits:\n              memory: \"256Mi\"\n---\napiVersion: v1\nkind: Service\nmetadata:\n  name: api\n  labels:\n    app: api\nspec:\n  type: ClusterIP\n  selector:\n    app: api\n  ports:\n    - port: 8080\n      targetPort: 8080\n      protocol: TCP" } },
  ],
  "github-actions-validator": [
    { title: "A dangling needs and a step with uses and run", args: {"input":"on: push\npermissions:\n  contents: read\njobs:\n  test:\n    runs-on: ubuntu-latest\n    needs: build\n    steps:\n      - uses: actions/checkout@v4\n        run: npm test\n"}, expect: { text: "invalid: 2 errors (1 job)\nerror   jobs.test.needs: \"build\" is not a job in this workflow (line 7)\nerror   jobs.test.steps[0]: needs exactly one of uses: or run: (line 9)" } },
    { title: "A valid workflow", args: {"input":"name: CI\non: [push, pull_request]\npermissions:\n  contents: read\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - run: npm ci && npm test\n"}, expect: { text: "valid (1 job)" } },
  ],
  "openapi-viewer": [
    { title: "Endpoints and a missing path parameter", args: {"input":"openapi: 3.0.3\ninfo:\n  title: Pets\n  version: \"1.0\"\npaths:\n  /pets:\n    get:\n      summary: List pets\n      operationId: listPets\n      tags: [pets]\n      responses:\n        \"200\":\n          description: ok\n  /pets/{id}:\n    delete:\n      operationId: deletePet\n      tags: [pets]\n      responses:\n        \"204\":\n          description: gone\n"}, expect: { text: "invalid: 1 error\nerror   paths./pets/{id}.delete: the path parameter {id} is not declared in parameters\n\nPets 1.0 · OpenAPI 3.0.3\n2 operations, 0 schemas\n\npets:\n  GET    /pets  List pets [listPets]\n  DELETE /pets/{id} [deletePet]" } },
  ],
};
