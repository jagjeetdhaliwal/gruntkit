// Writing a .pptx presentation whose slides are each one full-slide picture. The package holds one
// slide master, one blank layout and a small theme: the parts PowerPoint, Keynote, LibreOffice and
// Google Slides need to open it.
import { strToU8, zipSync } from 'fflate';

export interface SlidePicture {
  bytes: Uint8Array;
  /** "png" or "jpeg". */
  format: 'png' | 'jpeg';
  /** Size of the picture on the slide, in EMU (914400 per inch); it is centred. */
  width: number;
  height: number;
  /** Alternative text for the picture. */
  description: string;
}

export const PPTX_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PML = 'application/vnd.openxmlformats-officedocument.presentationml';

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const rels = (list: [string, string, string][]) =>
  `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, type, target]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`).join('')}</Relationships>`;
const GROUP = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';

const COLOURS: [string, string][] = [['accent1', '2F62D8'], ['accent2', 'E07B24'], ['accent3', '2A9D6F'], ['accent4', 'C8414B'], ['accent5', '8A5CC2'], ['accent6', 'C9A227'], ['hlink', '2F62D8'], ['folHlink', '8A5CC2']];
const THEME = `${HEAD}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Plain"><a:themeElements>`
  + '<a:clrScheme name="Plain"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1D2329"/></a:dk2><a:lt2><a:srgbClr val="E7EAEE"/></a:lt2>'
  + `${COLOURS.map(([name, value]) => `<a:${name}><a:srgbClr val="${value}"/></a:${name}>`).join('')}</a:clrScheme>`
  + '<a:fontScheme name="Plain"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>'
  + '<a:fmtScheme name="Plain">'
  + `<a:fillStyleLst>${'<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'.repeat(3)}</a:fillStyleLst>`
  + `<a:lnStyleLst>${[6350, 12700, 19050].map((w) => `<a:ln w="${w}"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>`).join('')}</a:lnStyleLst>`
  + `<a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)}</a:effectStyleLst>`
  + `<a:bgFillStyleLst>${'<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'.repeat(3)}</a:bgFillStyleLst>`
  + '</a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>';

const MASTER = `${HEAD}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${GROUP}</p:spTree></p:cSld>`
  + '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>'
  + '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>'
  + '<p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz="4400"/></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr><a:defRPr sz="2800"/></a:lvl1pPr></p:bodyStyle><p:otherStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>';

const LAYOUT = `${HEAD}<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${GROUP}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;

/** Slide sizes PowerPoint accepts run from 1 to 56 inches a side. */
export const MIN_SLIDE = 914400;
export const MAX_SLIDE = 51206400;

export function writePictureDeck(slideWidth: number, slideHeight: number, pictures: SlidePicture[], title: string): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  const n = pictures.length;
  const ct = [
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>',
    '<Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/>',
    `<Override PartName="/ppt/presentation.xml" ContentType="${PML}.presentation.main+xml"/>`,
    `<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="${PML}.slideMaster+xml"/>`,
    `<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="${PML}.slideLayout+xml"/>`,
    '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>',
    `<Override PartName="/ppt/presProps.xml" ContentType="${PML}.presProps+xml"/><Override PartName="/ppt/viewProps.xml" ContentType="${PML}.viewProps+xml"/>`,
    `<Override PartName="/ppt/tableStyles.xml" ContentType="${PML}.tableStyles+xml"/>`,
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>',
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>',
    ...pictures.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="${PML}.slide+xml"/>`),
  ];
  files['[Content_Types].xml'] = strToU8(`${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${ct.join('')}</Types>`);
  files['_rels/.rels'] = strToU8(rels([['rId1', 'officeDocument', 'ppt/presentation.xml'], ['rId2', 'extended-properties', 'docProps/app.xml']])
    .replace('</Relationships>', '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>'));
  files['docProps/app.xml'] = strToU8(`${HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Gruntkit</Application><Slides>${n}</Slides></Properties>`);
  files['docProps/core.xml'] = strToU8(`${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${escape(title)}</dc:title></cp:coreProperties>`);
  files['ppt/presentation.xml'] = strToU8(`${HEAD}<p:presentation ${NS} saveSubsetFonts="1">`
    + '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>'
    + `<p:sldIdLst>${pictures.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`).join('')}</p:sldIdLst>`
    + `<p:sldSz cx="${slideWidth}" cy="${slideHeight}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`);
  files['ppt/_rels/presentation.xml.rels'] = strToU8(rels([
    ['rId1', 'slideMaster', 'slideMasters/slideMaster1.xml'],
    ...pictures.map((_, i): [string, string, string] => [`rId${i + 2}`, 'slide', `slides/slide${i + 1}.xml`]),
    [`rId${n + 2}`, 'theme', 'theme/theme1.xml'], [`rId${n + 3}`, 'presProps', 'presProps.xml'], [`rId${n + 4}`, 'viewProps', 'viewProps.xml'], [`rId${n + 5}`, 'tableStyles', 'tableStyles.xml'],
  ]));
  files['ppt/presProps.xml'] = strToU8(`${HEAD}<p:presentationPr ${NS}/>`);
  files['ppt/viewProps.xml'] = strToU8(`${HEAD}<p:viewPr ${NS}/>`);
  files['ppt/tableStyles.xml'] = strToU8(`${HEAD}<a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>`);
  files['ppt/theme/theme1.xml'] = strToU8(THEME);
  files['ppt/slideMasters/slideMaster1.xml'] = strToU8(MASTER);
  files['ppt/slideMasters/_rels/slideMaster1.xml.rels'] = strToU8(rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['rId2', 'theme', '../theme/theme1.xml']]));
  files['ppt/slideLayouts/slideLayout1.xml'] = strToU8(LAYOUT);
  files['ppt/slideLayouts/_rels/slideLayout1.xml.rels'] = strToU8(rels([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']]));
  pictures.forEach((picture, i) => {
    const media = `image${i + 1}.${picture.format}`;
    files[`ppt/media/${media}`] = picture.bytes;
    const x = Math.round((slideWidth - picture.width) / 2), y = Math.round((slideHeight - picture.height) / 2);
    files[`ppt/slides/slide${i + 1}.xml`] = strToU8(`${HEAD}<p:sld ${NS}><p:cSld><p:spTree>${GROUP}`
      + `<p:pic><p:nvPicPr><p:cNvPr id="2" name="Picture ${i + 1}" descr="${escape(picture.description)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>`
      + '<p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>'
      + `<p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${Math.round(picture.width)}" cy="${Math.round(picture.height)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`
      + '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>');
    files[`ppt/slides/_rels/slide${i + 1}.xml.rels`] = strToU8(rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['rId2', 'image', `../media/${media}`]]));
  });
  // Pictures are already compressed, so they are stored; the XML parts are deflated.
  const entries: Record<string, [Uint8Array, { level: 0 | 6 }]> = {};
  for (const [path, bytes] of Object.entries(files)) entries[path] = [bytes, { level: path.startsWith('ppt/media/') ? 0 : 6 }];
  return zipSync(entries, { mtime: new Date(1980, 0, 1) });
}
