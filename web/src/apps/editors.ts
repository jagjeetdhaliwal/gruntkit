import { latexEditor } from './latex.ts';
import { photoEditor } from './photo.ts';
import type { WebApp } from './types.ts';

export const editorApps: WebApp[] = [photoEditor, latexEditor];
