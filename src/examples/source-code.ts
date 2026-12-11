import type { Examples } from './types.ts';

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
    { title: "A missing service and an unknown key", args: {"input":"services:\n  web:\n    image: nginx:1.27\n    ports:\n      - \"8080:80\"\n    depends_on:\n      - db\n  cache:\n    image: redis:7\n    restat: always\n"}, expect: { text: "invalid: 2 errors (2 services)\nerror   services.web.depends_on: \"db\" is not a service in this file\nerror   services.cache.restat: \"restat\" is not a service key" } },
    { title: "A valid file", args: {"input":"services:\n  app:\n    build: .\n    ports:\n      - \"3000:3000\"\n"}, expect: { text: "valid (1 service)" } },
  ],
  "k8s-yaml-validator": [
    { title: "A selector that matches no pods", args: {"input":"apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: web\nspec:\n  selector:\n    matchLabels:\n      app: web\n  template:\n    metadata:\n      labels:\n        app: website\n    spec:\n      containers:\n        - name: web\n          image: nginx:1.27\n          resources:\n            limits:\n              memory: 128Mi\n          readinessProbe:\n            httpGet:\n              path: /\n              port: 80\n"}, expect: { text: "invalid: 1 error (1 document: Deployment/web)\nerror   doc 1 Deployment web.spec.selector.matchLabels.app: the pod template must carry the label app: web, or the Deployment selects no pods" } },
    { title: "A removed API version", args: {"input":"apiVersion: extensions/v1beta1\nkind: Ingress\nmetadata:\n  name: web\n"}, expect: { text: "invalid: 1 error (1 document: Ingress/web)\nerror   doc 1.apiVersion: extensions/v1beta1 was removed in Kubernetes 1.16/1.22; use networking.k8s.io/v1" } },
  ],
  "k8s-manifest-generator": [
    { title: "A Deployment and a Service", args: {"name":"api","image":"ghcr.io/acme/api:1.4.0","port":8080,"replicas":3,"env":"LOG_LEVEL=info"}, expect: { text: "apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: api\n  labels:\n    app: api\nspec:\n  replicas: 3\n  selector:\n    matchLabels:\n      app: api\n  template:\n    metadata:\n      labels:\n        app: api\n    spec:\n      containers:\n        - name: api\n          image: \"ghcr.io/acme/api:1.4.0\"\n          ports:\n            - containerPort: 8080\n          env:\n            - name: LOG_LEVEL\n              value: info\n          resources:\n            requests:\n              cpu: \"100m\"\n              memory: \"256Mi\"\n            limits:\n              memory: \"256Mi\"\n---\napiVersion: v1\nkind: Service\nmetadata:\n  name: api\n  labels:\n    app: api\nspec:\n  type: ClusterIP\n  selector:\n    app: api\n  ports:\n    - port: 8080\n      targetPort: 8080\n      protocol: TCP" } },
  ],
  "github-actions-validator": [
    { title: "A dangling needs and a step with uses and run", args: {"input":"on: push\npermissions:\n  contents: read\njobs:\n  test:\n    runs-on: ubuntu-latest\n    needs: build\n    steps:\n      - uses: actions/checkout@v4\n        run: npm test\n"}, expect: { text: "invalid: 2 errors (1 job)\nerror   jobs.test.needs: \"build\" is not a job in this workflow\nerror   jobs.test.steps[0]: needs exactly one of uses: or run:" } },
    { title: "A valid workflow", args: {"input":"name: CI\non: [push, pull_request]\npermissions:\n  contents: read\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - run: npm ci && npm test\n"}, expect: { text: "valid (1 job)" } },
  ],
  "openapi-viewer": [
    { title: "Endpoints and a missing path parameter", args: {"input":"openapi: 3.0.3\ninfo:\n  title: Pets\n  version: \"1.0\"\npaths:\n  /pets:\n    get:\n      summary: List pets\n      operationId: listPets\n      tags: [pets]\n      responses:\n        \"200\":\n          description: ok\n  /pets/{id}:\n    delete:\n      operationId: deletePet\n      tags: [pets]\n      responses:\n        \"204\":\n          description: gone\n"}, expect: { text: "Pets 1.0 · OpenAPI 3.0.3\n2 operations, 0 schemas\n\npets:\n  GET    /pets  List pets [listPets]\n  DELETE /pets/{id} [deletePet]\n\ninvalid: 1 error\nerror   paths./pets/{id}.delete: the path parameter {id} is not declared in parameters" } },
  ],
};
