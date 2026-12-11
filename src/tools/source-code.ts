import { defineTool, type Tool } from '../registry.ts';
import { jsonSchemaValidate } from '../engines/source/json-schema.ts';
import { jsonSchemaToTs } from '../engines/source/schema-ts.ts';
import { cssToJs, htmlToJsx, svgToJsx } from '../engines/source/jsx.ts';
import { jsFormat } from '../engines/source/js-format.ts';
import { jsMinify } from '../engines/source/js-minify.ts';
import { tsToJs } from '../engines/source/ts-strip.ts';
import { typescriptCheck } from '../engines/source/ts-check.ts';
import { syntaxHighlight } from '../engines/source/highlight.ts';
import { regexDiagram } from '../engines/source/regex-diagram.ts';
import { graphqlFormat, graphqlToTs } from '../engines/source/graphql.ts';
import { openapiView } from '../engines/source/openapi.ts';
import { actionsValidate, composeValidate, k8sGenerate, k8sValidate } from '../engines/source/devops.ts';

export const sourceCodeTools: Tool[] = [
  defineTool(jsonSchemaValidate, { id: 'json-schema-validator', name: 'JSON Schema Validator', category: 'data',
    description: 'Check a JSON or YAML document against a JSON Schema (draft 2020-12, and the older drafts\' spellings), listing every problem with its path and the schema keyword that failed. $ref works within the schema; formats such as email and date-time are checked too.',
    keywords: ['validate json', 'schema', 'draft 2020-12', 'draft-07', 'ajv', 'lint'] }),
  defineTool(jsonSchemaToTs, { id: 'json-schema-to-typescript', name: 'JSON Schema to TypeScript', category: 'developer',
    description: 'Write TypeScript interfaces and types from a JSON Schema: required properties, enums as literal unions, arrays, tuples, anyOf and allOf, and each $defs entry as a named type, with descriptions kept as doc comments.',
    keywords: ['types', 'interface', 'codegen', 'json schema', 'typings'] }),
  defineTool(htmlToJsx, { id: 'html-to-jsx', name: 'HTML to JSX', category: 'developer',
    description: 'Convert HTML to JSX for React: class becomes className, for htmlFor, style strings objects, value and checked their default forms, void tags self-close and comments become {/* */}. Inline event handlers are dropped with a note, as JSX needs functions.',
    keywords: ['react', 'jsx', 'classname', 'convert html', 'component'] }),
  defineTool(svgToJsx, { id: 'svg-to-jsx', name: 'SVG to React Component', category: 'developer',
    description: 'Turn an SVG into a React component: attributes such as stroke-width and xlink:href become strokeWidth and xlinkHref, editor metadata and comments go, and props spread onto the root <svg>, typed for TypeScript if wanted.',
    keywords: ['react', 'icon component', 'svgr', 'jsx', 'tsx'] }),
  defineTool(cssToJs, { id: 'css-to-js-object', name: 'CSS to JS Object', category: 'developer',
    description: 'Turn CSS declarations or rules into a JavaScript object for React inline styles or CSS-in-JS: properties become camelCase (vendor prefixes as WebkitX and msX), plain numbers become numbers, and custom properties keep their names.',
    keywords: ['react style', 'inline style', 'css in js', 'camelcase', 'styled'] }),
  defineTool(jsFormat, { id: 'js-beautifier', name: 'JavaScript Formatter', category: 'developer', preset: { language: 'javascript' },
    description: 'Lay out minified or messy JavaScript: one statement per line, blocks indented, operators spaced, and the author\'s own line breaks kept. Only whitespace changes; the result is lexed again and must give the same tokens.',
    keywords: ['beautify', 'unminify', 'pretty print', 'js', 'deobfuscate', 'prettier'] }),
  defineTool(jsFormat, { id: 'typescript-formatter', name: 'TypeScript Formatter', category: 'developer', preset: { language: 'typescript' },
    description: 'Lay out TypeScript: one statement per line, blocks indented, operators spaced and type arguments such as Promise<string> kept tight. Only whitespace changes, checked by lexing the result again; JSX is not supported.',
    keywords: ['ts', 'beautify', 'pretty print', 'prettier', 'format'] }),
  defineTool(syntaxHighlight, { id: 'syntax-highlighter', name: 'Syntax Highlighter', category: 'developer',
    description: 'Turn code into highlighted HTML with inline colours, so it keeps its look when pasted into an email, a blog editor or slides: JavaScript, TypeScript, JSON, CSS, HTML, XML, Python, SQL, shell and YAML, light or dark, with optional line numbers.',
    keywords: ['code to html', 'highlight', 'colour code', 'pretty code', 'email code', 'blog'] }),
  defineTool(regexDiagram, { id: 'regex-visualizer', name: 'Regex Visualiser', category: 'developer',
    description: 'Draw a JavaScript regular expression as a railroad diagram (SVG) and spell out what it matches step by step: groups, alternatives, character classes, repeats, anchors and lookarounds.',
    keywords: ['railroad diagram', 'regexp', 'explain regex', 'regex diagram', 'visualize'] }),
  defineTool(graphqlToTs, { id: 'graphql-to-typescript', name: 'GraphQL to TypeScript', category: 'developer',
    description: 'Write TypeScript types from a GraphQL schema (SDL): object, input and interface types as interfaces, enums, unions, scalars and an Args interface for each field with arguments. Nullable fields become T | null; descriptions and @deprecated become doc comments.',
    keywords: ['graphql codegen', 'sdl', 'schema', 'types', 'typescript'] }),
  defineTool(graphqlFormat, { id: 'graphql-formatter', name: 'GraphQL Formatter', category: 'developer',
    description: 'Lay out a GraphQL query, mutation, fragment or schema: one field per line, selections indented, arguments and variables separated by commas, and a blank line between definitions. Only whitespace and commas change, which is checked.',
    keywords: ['graphql', 'prettify', 'beautify', 'query', 'sdl'] }),
  defineTool(composeValidate, { id: 'compose-validator', name: 'Docker Compose Validator', category: 'developer',
    description: 'Check a docker-compose.yml: unknown keys (with spelling hints), services without an image or build, malformed or clashing ports, depends_on pointing at missing services or looping, and networks, volumes and secrets used but not defined.',
    keywords: ['docker compose', 'compose.yaml', 'lint', 'validate', 'docker'] }),
  defineTool(k8sValidate, { id: 'k8s-yaml-validator', name: 'Kubernetes YAML Validator', category: 'developer',
    description: 'Check Kubernetes manifests (several documents allowed): apiVersion for each kind and removed beta APIs, names and labels, selectors that miss their pod template, containers, ports, env values that must be quoted, resource quantities, Services, Ingress paths and Secrets. Not the full OpenAPI schema.',
    keywords: ['kubernetes', 'k8s', 'kubectl', 'lint', 'manifest', 'deployment', 'helm'] }),
  defineTool(k8sGenerate, { id: 'k8s-manifest-generator', name: 'Kubernetes Manifest Generator', category: 'developer',
    description: 'Write a Kubernetes Deployment for an image, with a Service, an optional Ingress, environment variables, resource requests and limits, and HTTP probes, as multi-document YAML that passes k8s-yaml-validator.',
    keywords: ['kubernetes', 'k8s', 'deployment yaml', 'service', 'ingress', 'kubectl apply'] }),
  defineTool(actionsValidate, { id: 'github-actions-validator', name: 'GitHub Actions Validator', category: 'developer',
    description: 'Check a GitHub Actions workflow: events, jobs and steps (unknown keys, uses and run together, missing runs-on), needs that point nowhere or loop, permission scopes, unclosed ${{ }} expressions, actions pinned to a branch, and event text pasted into shell scripts.',
    keywords: ['github actions', 'workflow yaml', 'ci', 'lint', 'actionlint', '.github/workflows'] }),
  defineTool(openapiView, { id: 'openapi-viewer', name: 'OpenAPI Viewer and Validator', category: 'developer',
    description: 'Read an OpenAPI 3.0 / 3.1 or Swagger 2.0 spec (YAML or JSON): every endpoint grouped by tag with its summary and operationId, the servers and schemas, and checks for undeclared path parameters, missing responses, duplicate operationIds and broken $refs.',
    keywords: ['swagger', 'openapi', 'api spec', 'endpoints', 'lint', 'rest api'] }),
  defineTool(jsMinify, { id: 'js-minifier', name: 'JavaScript Minifier', category: 'developer',
    description: 'Shrink JavaScript by removing comments and whitespace (licence comments kept if wanted), without renaming anything. A line break stays wherever automatic semicolon insertion could depend on it, and the result is lexed again to prove the tokens are unchanged.',
    keywords: ['minify js', 'compress javascript', 'uglify', 'strip comments', 'terser'] }),
  defineTool(tsToJs, { id: 'ts-to-js', name: 'TypeScript to JavaScript', category: 'developer',
    description: 'Turn TypeScript or TSX into JavaScript with Sucrase: types are stripped and JSX compiled. It does not type-check, so code with type errors converts all the same.',
    keywords: ['typescript to javascript', 'ts to js', 'tsx to jsx', 'strip types', 'remove typescript types', 'sucrase', 'transpile typescript'] }),
  defineTool(typescriptCheck, { id: 'typescript-check', name: 'TypeScript Type Checker', category: 'developer',
    description: 'Type-check TypeScript or TSX: each error with its file, line, column, code (TS2322...) and message, from pasted code, files or a .zip. The website runs TypeScript 5.9 and the command line TypeScript 7, so results may occasionally differ.',
    keywords: ['tsc', 'type check', 'typecheck', 'type errors', 'tsc --noEmit', 'ts2322', 'typescript compiler', 'tsgo'] }),
];
