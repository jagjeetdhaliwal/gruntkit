import type { Tool } from './registry.ts';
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

// Each group lives in src/tools/<group>.ts and exports `<group>Tools`. The website loads one group at a time.
export const groups: Record<string, Tool[]> = {
  core: coreTools, data: dataTools, developer: developerTools, text: textTools, calc: calcTools, convert: convertTools,
  design: designTools, pdf: pdfTools, files: filesTools, images: imagesTools, compose: composeTools,
};

/** Every tool, in one list. */
export const tools: Tool[] = Object.values(groups).flat();

const byId = new Map<string, Tool>();
for (const tool of tools) {
  if (byId.has(tool.id)) throw new Error(`Duplicate tool id in registry: ${tool.id}`);
  byId.set(tool.id, tool);
}

export const getTool = (id: string): Tool | undefined => byId.get(id);
