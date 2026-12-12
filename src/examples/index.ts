// Examples for every tool, one file per group. See types.ts for the format.
import type { Examples } from './types.ts';
import { coreExamples } from './core.ts';
import { dataExamples } from './data.ts';
import { developerExamples } from './developer.ts';
import { textExamples } from './text.ts';
import { calcExamples } from './calc.ts';
import { convertExamples } from './convert.ts';
import { designExamples } from './design.ts';
import { pdfExamples } from './pdf.ts';
import { filesExamples } from './files.ts';
import { imagesExamples } from './images.ts';
import { composeExamples } from './compose.ts';
import { pdfRenderExamples } from './pdf-render.ts';
import { pdfSecurityExamples } from './pdf-security.ts';
import { pdfOfficeExamples } from './pdf-office.ts';
import { formatExamples } from './format.ts';
import { mediaExamples } from './media.ts';
import { audioAiExamples } from './audio-ai.ts';
import { numbersExamples } from './numbers.ts';
import { sheetsExamples } from './sheets.ts';
import { spreadsheetExamples } from './spreadsheets.ts';
import { documentsExamples } from './documents.ts';
import { everydayExamples } from './everyday.ts';
import { moneyExamples } from './money.ts';

const all: Examples[] = [] = [coreExamples, dataExamples, developerExamples, textExamples, calcExamples, convertExamples, designExamples, pdfExamples, filesExamples, imagesExamples, composeExamples, pdfRenderExamples, pdfSecurityExamples, pdfOfficeExamples, formatExamples, mediaExamples, numbersExamples, sheetsExamples, documentsExamples, everydayExamples, moneyExamples, writingExamples, datesExamples, spreadsheetExamples, codecsExamples, hashingExamples, authExamples, mathsExamples, imageFormatsExamples, pdfExtraExamples, statsExamples, scienceExamples, geoExamples, configFormatsExamples, siteFilesExamples, sourceCodeExamples, payloadsExamples, webdevExamples, cssgenExamples, homeExamples, healthExamples, travelExamples, gamesExamples, brandExamples, socialExamples, ciphersExamples, archivesExamples, textfixExamples, ebooksExamples, cadExamples, cadModelExamples, businessExamples, wordplayExamples, imageLabExamples, officeTextExamples, ratesExamples, docConvertExamples, cameraFormatsExamples, visionExamples, pdfEngineExamples, languageExamples, visionAiExamples, audioAiExamples];
import { writingExamples } from './writing.ts';
import { datesExamples } from './dates.ts';
import { codecsExamples } from './codecs.ts';
import { hashingExamples } from './hashing.ts';
import { configFormatsExamples } from './config-formats.ts';
import { siteFilesExamples } from './site-files.ts';
import { sourceCodeExamples } from './source-code.ts';
import { authExamples } from './auth.ts';
import { mathsExamples } from './maths.ts';
import { imageFormatsExamples } from './image-formats.ts';
import { pdfExtraExamples } from './pdf-extra.ts';
import { statsExamples } from './stats.ts';
import { scienceExamples } from './science.ts';
import { geoExamples } from './geo.ts';
import { payloadsExamples } from './payloads.ts';
import { webdevExamples } from './webdev.ts';
import { cssgenExamples } from './cssgen.ts';
import { homeExamples } from './home.ts';
import { healthExamples } from './health.ts';
import { travelExamples } from './travel.ts';
import { gamesExamples } from './games.ts';
import { brandExamples } from './brand.ts';
import { socialExamples } from './social.ts';
import { ciphersExamples } from './ciphers.ts';
import { archivesExamples } from './archives.ts';
import { textfixExamples } from './textfix.ts';
import { ebooksExamples } from './ebooks.ts';
import { cadExamples } from './cad.ts';
import { cadModelExamples } from './cad-models.ts';
import { businessExamples } from './business.ts';
import { wordplayExamples } from './wordplay.ts';
import { imageLabExamples } from './image-lab.ts';
import { officeTextExamples } from './office-text.ts';
import { docConvertExamples } from './doc-convert.ts';
import { ratesExamples } from './rates.ts';
import { cameraFormatsExamples } from './camera-formats.ts';
import { visionExamples } from './vision.ts';
import { pdfEngineExamples } from './pdf-engines.ts';
import { languageExamples } from './language.ts';
import { visionAiExamples } from './vision-ai.ts';

export const examples: Examples = {};
for (const group of all) {
  for (const [id, list] of Object.entries(group)) {
    if (id in examples) throw new Error(`examples for ${id} are defined twice`);
    examples[id] = list;
  }
}
