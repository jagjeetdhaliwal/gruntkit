import type { Args, Tool } from './registry.ts';
import { coreTools } from './tools/core.ts';
import { dataTools } from './tools/data.ts';
import { developerTools } from './tools/developer.ts';
import { textTools } from './tools/text.ts';
import { calcTools } from './tools/calc.ts';
import { convertTools } from './tools/convert.ts';
import { designTools } from './tools/design.ts';
import { pdfTools } from './tools/pdf.ts';
import { filesTools } from './tools/files.ts';
import { imagesTools } from './tools/images.ts';
import { composeTools } from './tools/compose.ts';
import { pdfRenderTools } from './tools/pdf-render.ts';
import { pdfSecurityTools } from './tools/pdf-security.ts';
import { pdfOfficeTools } from './tools/pdf-office.ts';
import { formatTools } from './tools/format.ts';
import { mediaTools } from './tools/media.ts';
import { numbersTools } from './tools/numbers.ts';
import { sheetsTools } from './tools/sheets.ts';
import { documentsTools } from './tools/documents.ts';
import { everydayTools } from './tools/everyday.ts';
import { moneyTools } from './tools/money.ts';
import { writingTools } from './tools/writing.ts';
import { datesTools } from './tools/dates.ts';
import { codecsTools } from './tools/codecs.ts';
import { hashingTools } from './tools/hashing.ts';
import { authTools } from './tools/auth.ts';
import { mathsTools } from './tools/maths.ts';
import { imageFormatsTools } from './tools/image-formats.ts';
import { statsTools } from './tools/stats.ts';
import { scienceTools } from './tools/science.ts';
import { geoTools } from './tools/geo.ts';
import { configFormatsTools } from './tools/config-formats.ts';
import { siteFilesTools } from './tools/site-files.ts';
import { sourceCodeTools } from './tools/source-code.ts';
import { payloadsTools } from './tools/payloads.ts';
import { webdevTools } from './tools/webdev.ts';
import { cssgenTools } from './tools/cssgen.ts';
import { homeTools } from './tools/home.ts';
import { healthTools } from './tools/health.ts';
import { travelTools } from './tools/travel.ts';
import { gamesTools } from './tools/games.ts';
import { brandTools } from './tools/brand.ts';
import { socialTools } from './tools/social.ts';
import { ciphersTools } from './tools/ciphers.ts';
import { archivesTools } from './tools/archives.ts';
import { textfixTools } from './tools/textfix.ts';
import { ebooksTools } from './tools/ebooks.ts';
import { cadTools } from './tools/cad.ts';
import { businessTools } from './tools/business.ts';
import { wordplayTools } from './tools/wordplay.ts';
import { imageLabTools } from './tools/image-lab.ts';
import { officeTextTools } from './tools/office-text.ts';
import { docConvertTools } from './tools/doc-convert.ts';
import { ratesTools } from './tools/rates.ts';
import { cameraFormatsTools } from './tools/camera-formats.ts';
import { visionTools } from './tools/vision.ts';
import { pdfEngineTools } from './tools/pdf-engines.ts';
import { languageTools } from './tools/language.ts';
import { visionAiTools } from './tools/vision-ai.ts';

import { aliases, getAlias, type Alias } from './aliases.ts';

// Each group lives in src/tools/<group>.ts and exports `<group>Tools`. The website loads one group at a time.
export const groups: Record<string, Tool[]> = {
  core: coreTools, data: dataTools, developer: developerTools, text: textTools, calc: calcTools, convert: convertTools,
  design: designTools, pdf: pdfTools, files: filesTools, images: imagesTools, compose: composeTools, 'pdf-render': pdfRenderTools, 'pdf-security': pdfSecurityTools, 'pdf-office': pdfOfficeTools, format: formatTools,
  media: mediaTools, numbers: numbersTools, sheets: sheetsTools, documents: documentsTools,
  everyday: everydayTools, money: moneyTools,
  writing: writingTools,
  dates: datesTools,
  codecs: codecsTools, hashing: hashingTools, auth: authTools,
  maths: mathsTools,
  'image-formats': imageFormatsTools,
  stats: statsTools, science: scienceTools, geo: geoTools,
  'config-formats': configFormatsTools, 'site-files': siteFilesTools, 'source-code': sourceCodeTools,
  payloads: payloadsTools, webdev: webdevTools, cssgen: cssgenTools,
  home: homeTools, health: healthTools,
  travel: travelTools, games: gamesTools,
  brand: brandTools, social: socialTools,
  ciphers: ciphersTools, archives: archivesTools, textfix: textfixTools, ebooks: ebooksTools, cad: cadTools,
  business: businessTools,
  wordplay: wordplayTools, 'image-lab': imageLabTools, 'office-text': officeTextTools,
  'doc-convert': docConvertTools,
  rates: ratesTools,
  'camera-formats': cameraFormatsTools,
  vision: visionTools,
  'pdf-engines': pdfEngineTools,
  language: languageTools,
  'vision-ai': visionAiTools,
};

/** Every tool, in one list. */
export const tools: Tool[] = Object.values(groups).flat();

const byId = new Map<string, Tool>();
for (const tool of tools) {
  if (byId.has(tool.id)) throw new Error(`Duplicate tool id in registry: ${tool.id}`);
  byId.set(tool.id, tool);
}

export const getTool = (id: string): Tool | undefined => byId.get(id);

/**
 * A tool by its id or by one of its aliases (see aliases.ts). An alias may bring
 * argument defaults, which the caller's own arguments override.
 */
export function resolveTool(id: string): { tool: Tool; alias?: Alias; preset: Args } | undefined {
  const tool = byId.get(id);
  if (tool) return { tool, preset: {} };
  const alias = getAlias(id);
  const target = alias && !alias.app ? byId.get(alias.target) : undefined;
  return alias && target ? { tool: target, alias, preset: alias.preset ?? {} } : undefined;
}

/** The aliases that point at a tool, for search and descriptions. */
export const aliasesOf = (id: string): Alias[] => aliases.filter((alias) => alias.target === id && !alias.app);
