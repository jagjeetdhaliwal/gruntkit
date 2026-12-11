// RTF samples for the worked examples, written by hand the way Word and WordPad save documents.
// They are byte strings (one character per byte), so \'hh escapes and 8-bit text stay as written.
import { addFixture } from './fixtures.ts';

export const latin1 = (text: string) => Uint8Array.from(text, (ch) => ch.charCodeAt(0) & 0xff);

/** A table: a header cell over two rows (\clvmgf/\clvmrg), one across two columns (\clmgf/\clmrg), shading, borders, widths, a centred row. */
export const RTF_TABLE = String.raw`{\rtf1\ansi\deff0{\fonttbl{\f0\fswiss Arial;}}{\colortbl;\red0\green0\blue0;\red221\green235\blue247;}
\pard Sales by region:\par
\trowd\trqc\trleft0\clvmgf\clcbpat2\cellx1440\clmgf\clcbpat2\cellx2880\clmrg\clcbpat2\cellx4320
\pard\intbl\qc{\b Quarter}\cell{\b Sales}\cell\cell\row
\trowd\trqc\trleft0\clvmrg\clcbpat2\cellx1440\clcbpat2\cellx2880\clcbpat2\cellx4320
\pard\intbl\qc\cell North\cell South\cell\row
\trowd\trqc\trleft0\clbrdrb\brdrdb\brdrw15\brdrcf1\cellx1440\clbrdrb\brdrdb\brdrw15\brdrcf1\cellx2880\clbrdrb\brdrdb\brdrw15\brdrcf1\cellx4320
\pard\intbl Q1\cell\qr 120\cell\qr 95\cell\row
\pard Totals follow.\par}`;

/** Lists from \listtable and \listoverridetable: bullets with a lettered sub-list, then a numbered list starting at 3. The \listtext markers repeat what the list says. */
export const RTF_LISTS = String.raw`{\rtf1\ansi\deff0{\fonttbl{\f0\froman Times New Roman;}{\f1\fnil\fcharset2 Symbol;}}
{\*\listtable{\list\listtemplateid1{\listlevel\levelnfc23\levelstartat1{\leveltext\'01舦 ?;}{\levelnumbers;}\fi-360\li720}{\listlevel\levelnfc4\levelstartat1{\leveltext\'02\'01.;}{\levelnumbers\'01;}\fi-360\li1440}\listid100}
{\list\listtemplateid2{\listlevel\levelnfc0\levelstartat3{\leveltext\'02\'00.;}{\levelnumbers\'01;}\fi-360\li720}\listid200}}
{\*\listoverridetable{\listoverride\listid100\listoverridecount0\ls1}{\listoverride\listid200\listoverridecount0\ls2}}
\pard{\listtext\f1\'b7\tab}\ls1\ilvl0\fi-360\li720 Fruit\par
\pard{\listtext a.\tab}\ls1\ilvl1\fi-360\li1440 Apples\par
{\listtext b.\tab}Pears\par
\pard{\listtext\f1\'b7\tab}\ls1\ilvl0\fi-360\li720 Vegetables\par
\pard Steps:\par
\pard{\listtext 3.\tab}\ls2\fi-360\li720 Wash\par
{\listtext 4.\tab}Cut\par}`;

/** Fonts, sizes and colours: a serif and a monospaced run, red, highlighted and blue text, superscript, subscript, small caps and capitals. */
export const RTF_FONTS = String.raw`{\rtf1\ansi\deff0{\fonttbl{\f0\fswiss\fcharset0 Calibri;}{\f1\froman\fcharset0 Times New Roman;}{\f2\fmodern\fcharset0 Courier New;}}
{\colortbl ;\red192\green0\blue0;\red255\green255\blue0;\red0\green112\blue192;}
\pard\f0 Plain, {\f1 serif}, {\f2\fs20 code}, {\cf1 red}, {\highlight2 marked}, {\cf3\b\fs32 big blue}, x{\super 2} H{\sub 2}O, {\scaps Small Caps} and {\caps loud}.\par}`;

/** Paragraph alignment, indents and spacing. */
export const RTF_ALIGN = String.raw`{\rtf1\ansi\deff0{\fonttbl{\f0\fswiss Arial;}}
\pard\qc\sa240 A centred title\par
\pard\qj\li720\ri720\fi360 Justified text fills each line to both margins, except the last line of the paragraph, which stays at the left as usual.\par
\pard\qr\sl360\slmult1 Right, at one and a half lines\par}`;

/** A header and footer, two footnotes, a page break and a rule (an empty paragraph with a bottom border). */
export const RTF_NOTES = String.raw`{\rtf1\ansi\deff0{\fonttbl{\f0\fswiss Arial;}}
{\header\pard\qr\plain Draft\par}
{\footer\pard\qc\plain Page {\field{\*\fldinst PAGE}{\fldrslt 1}}\par}
\pard\plain The sky is blue.{\super\chftn}{\footnote\pard\plain{\super\chftn} Rayleigh scattering.}\par
Water is wet.{\super\chftn}{\footnote\pard\plain{\super\chftn} Mostly.}\par
\page
\pard After the break.\par
\pard\brdrb\brdrs\brdrw10\par
\pard End.\par}`;

/**
 * A short report the way Word saves it: theme and font noise, panose groups, a style sheet with
 * "heading 1" and "heading 2", \rtlch/\ltrch pairs, a list from \listtable with \listtext stand-ins,
 * a header, and a bordered, shaded table whose row definition is repeated before \row.
 */
export const RTF_WORD = String.raw`{\rtf1\adeflang1025\ansi\ansicpg1252\uc1\adeff31507\deff0\stshfdbch31505\stshfloch31506\stshfhich31506\stshfbi31507\deflang2057\deflangfe2057\themelang2057\themelangfe0\themelangcs0
{\fonttbl{\f0\fbidi \froman\fcharset0\fprq2{\*\panose 02020603050405020304}Times New Roman;}{\f3\fbidi \froman\fcharset2\fprq2{\*\panose 05050102010706020507}Symbol;}
{\f37\fbidi \fswiss\fcharset0\fprq2{\*\panose 020f0502020204030204}Calibri;}{\f38\fbidi \fswiss\fcharset0\fprq2{\*\panose 020f0302020204030204}Calibri Light;}}
{\colortbl;\red0\green0\blue0;\red0\green0\blue255;\red47\green84\blue150;\red242\green242\blue242;}
{\*\defchp \f37\fs22\lang2057\langfe1033 }{\*\defpap \ql \li0\ri0\sa160\sl259\slmult1\widctlpar\wrapdefault\aspalpha\aspnum\faauto\adjustright\rin0\lin0\itap0 }
{\stylesheet{\ql \li0\ri0\sa160\sl259\slmult1\widctlpar\wrapdefault\aspalpha\aspnum\faauto\adjustright\rin0\lin0\itap0 \rtlch\fcs1 \af0\afs22\alang1025 \ltrch\fcs0 \f37\fs22\lang2057\langfe1033\cgrid\langnp2057\langfenp1033 \snext0 \sqformat \spriority0 Normal;}
{\s1\ql \li0\ri0\sb240\keepn\widctlpar\wrapdefault\aspalpha\aspnum\faauto\outlinelevel0\adjustright\rin0\lin0\itap0 \rtlch\fcs1 \af0\afs32\alang1025 \ltrch\fcs0 \f38\fs32\cf3 \sbasedon0 \snext0 \slink15 \sqformat \spriority9 heading 1;}
{\s2\ql \li0\ri0\sb40\keepn\widctlpar\wrapdefault\aspalpha\aspnum\faauto\outlinelevel1\adjustright\rin0\lin0\itap0 \rtlch\fcs1 \af0\afs26\alang1025 \ltrch\fcs0 \f38\fs26\cf3 \sbasedon0 \snext0 \slink16 \sqformat \spriority9 heading 2;}
{\*\cs10 \additive \ssemihidden \sunhideused \spriority1 Default Paragraph Font;}}
{\*\listtable{\list\listtemplateid-1452396442\listhybrid{\listlevel\levelnfc23\levelnfcn23\leveljc0\leveljcn0\levelfollow0\levelstartat1\levelspace0\levelindent0{\leveltext\leveltemplateid134807553\'01\u-3913 ?;}{\levelnumbers;}\f3\fbias0 \fi-360\li720\lin720 }
{\listlevel\levelnfc4\levelnfcn4\leveljc0\leveljcn0\levelfollow0\levelstartat1\levelspace0\levelindent0{\leveltext\leveltemplateid134807555\'02\'01.;}{\levelnumbers\'01;}\fi-360\li1440\lin1440 }{\listname ;}\listid1550612301}}
{\*\listoverridetable{\listoverride\listid1550612301\listoverridecount0\ls1}}
{\*\rsidtbl \rsid1\rsid2}{\mmathPr\mmathFont34\mbrkBin0}{\info{\title Quarterly plan}{\author Ada Lovelace}{\creatim\yr2024\mo3\dy4\hr9\min15}{\version1}}
{\*\xmlnstbl {\xmlns1 http://schemas.microsoft.com/office/word/2003/wordml}}\paperw11906\paperh16838\margl1440\margr1440\margt1440\margb1440\gutter0\ltrsect
\widowctrl\ftnbj\aenddoc\trackmoves0\trackformatting1\donotembedsysfont1\relyonvml0\donotembedlingdata0\grfdocevents0\validatexml1\showplaceholdtext0
\sectd \ltrsect\linex0\endnhere\sectlinegrid360\sectdefaultcl\sftnbj
{\header \ltrpar \pard\plain \ltrpar\qr \li0\ri0\widctlpar\wrapdefault\aspalpha\aspnum\faauto\adjustright\rin0\lin0\itap0 \rtlch\fcs1 \af0\afs22\alang1025 \ltrch\fcs0 \f37\fs22\lang2057\langfe1033\cgrid\langnp2057\langfenp1033 {\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid1 Confidential}{\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid1 \par }}
{\*\pnseclvl1\pnucrm\pnstart1\pnindent720\pnhang {\pntxta .}}{\*\pnseclvl2\pnucltr\pnstart1\pnindent720\pnhang {\pntxta .}}
\pard\plain \ltrpar\s1\ql \li0\ri0\sb240\keepn\widctlpar\wrapdefault\aspalpha\aspnum\faauto\outlinelevel0\adjustright\rin0\lin0\itap0 \rtlch\fcs1 \af0\afs32\alang1025 \ltrch\fcs0 \f38\fs32\cf3\lang2057\langfe1033 {\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid1 Quarterly plan}{\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid1 \par }
\pard\plain \ltrpar\ql \li0\ri0\sa160\sl259\slmult1\widctlpar\wrapdefault\aspalpha\aspnum\faauto\adjustright\rin0\lin0\itap0 \rtlch\fcs1 \af0\afs22\alang1025 \ltrch\fcs0 \f37\fs22\lang2057\langfe1033 {\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid1 We will focus on three things this quarter, in this order:\par }
\pard \ltrpar\ql \fi-360\li720\ri0\sa160\sl259\slmult1\widctlpar\wrapdefault\aspalpha\aspnum\faauto\ls1\adjustright\rin0\lin720\itap0 {\listtext\pard\plain\ltrpar \rtlch\fcs1 \af0\afs22 \ltrch\fcs0 \f3\fs22\lang2057\langfe1033 \loch\af3\hich\af3\dbch\af0\insrsid1 \u-3913 ?\tab}{\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid1 Ship the reader\par }
{\listtext\pard\plain\ltrpar \rtlch\fcs1 \af0\afs22 \ltrch\fcs0 \f37\fs22 \insrsid1 a.\tab}\pard \ltrpar\ql \fi-360\li1440\ri0\sa160\sl259\slmult1\widctlpar\wrapdefault\aspalpha\aspnum\faauto\ls1\ilvl1\adjustright\rin0\lin1440\itap0 {\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid1 Write the tests }{\rtlch\fcs1 \af0 \ltrch\fcs0 \b\insrsid1 first}{\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid1 \par }
{\listtext\pard\plain\ltrpar \rtlch\fcs1 \af0\afs22 \ltrch\fcs0 \f3\fs22\lang2057\langfe1033 \loch\af3\hich\af3\dbch\af0\insrsid1 \u-3913 ?\tab}\pard \ltrpar\ql \fi-360\li720\ri0\sa160\sl259\slmult1\widctlpar\wrapdefault\aspalpha\aspnum\faauto\ls1\adjustright\rin0\lin720\itap0 {\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid1 Hire two people\par }
\pard\plain \ltrpar\s2\ql \li0\ri0\sb40\keepn\widctlpar\wrapdefault\aspalpha\aspnum\faauto\outlinelevel1\adjustright\rin0\lin0\itap0 \rtlch\fcs1 \af0\afs26\alang1025 \ltrch\fcs0 \f38\fs26\cf3\lang2057\langfe1033 {\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid1 Owners\par }
\trowd \irow0\irowband0\ltrrow\ts11\trgaph108\trleft-108\trbrdrt\brdrs\brdrw4 \trbrdrl\brdrs\brdrw4 \trbrdrb\brdrs\brdrw4 \trbrdrr\brdrs\brdrw4 \trbrdrh\brdrs\brdrw4 \trbrdrv\brdrs\brdrw4 \trftsWidth1\trftsWidthB3\trftsWidthA3\trautofit1\trpaddl108\trpaddr108\trpaddfl3\trpaddft3\trpaddfb3\trpaddfr3\tblrsid1\tbllkhdrrows\tbllklastrow\tbllkhdrcols\tbllklastcol\tblind0\tblindtype3 \clvertalt\clbrdrt\brdrs\brdrw4 \clbrdrl\brdrs\brdrw4 \clbrdrb\brdrs\brdrw4 \clbrdrr\brdrs\brdrw4 \clcbpat4\cltxlrtb\clftsWidth3\clwWidth4508\clcbpatraw4 \cellx4400\clvertalt\clbrdrt\brdrs\brdrw4 \clbrdrl\brdrs\brdrw4 \clbrdrb\brdrs\brdrw4 \clbrdrr\brdrs\brdrw4 \clcbpat4\cltxlrtb\clftsWidth3\clwWidth4508\clcbpatraw4 \cellx8908\pard\plain \ltrpar\ql \li0\ri0\widctlpar\intbl\wrapdefault\aspalpha\aspnum\faauto\adjustright\rin0\lin0 \rtlch\fcs1 \af0\afs22\alang1025 \ltrch\fcs0 \f37\fs22\lang2057\langfe1033 {\rtlch\fcs1 \af0 \ltrch\fcs0 \b\insrsid1 Task\cell Owner\cell }\pard\plain \ltrpar\ql \li0\ri0\sa160\sl259\slmult1\widctlpar\intbl\wrapdefault\aspalpha\aspnum\faauto\adjustright\rin0\lin0 \rtlch\fcs1 \af0\afs22\alang1025 \ltrch\fcs0 \f37\fs22\lang2057\langfe1033 {\rtlch\fcs1 \af0 \ltrch\fcs0 \b\insrsid1 \trowd \irow0\irowband0\ltrrow\ts11\trgaph108\trleft-108\trftsWidth1\clvertalt\clbrdrt\brdrs\brdrw4 \clbrdrl\brdrs\brdrw4 \clbrdrb\brdrs\brdrw4 \clbrdrr\brdrs\brdrw4 \clcbpat4\cltxlrtb\clftsWidth3\clwWidth4508 \cellx4400\clvertalt\clbrdrt\brdrs\brdrw4 \clbrdrl\brdrs\brdrw4 \clbrdrb\brdrs\brdrw4 \clbrdrr\brdrs\brdrw4 \clcbpat4\cltxlrtb\clftsWidth3\clwWidth4508 \cellx8908\row }
\trowd \irow1\irowband1\lastrow \ltrrow\ts11\trgaph108\trleft-108\trftsWidth1\clvertalt\clbrdrt\brdrs\brdrw4 \clbrdrl\brdrs\brdrw4 \clbrdrb\brdrs\brdrw4 \clbrdrr\brdrs\brdrw4 \cltxlrtb\clftsWidth3\clwWidth4508 \cellx4400\clvertalt\clbrdrt\brdrs\brdrw4 \clbrdrl\brdrs\brdrw4 \clbrdrb\brdrs\brdrw4 \clbrdrr\brdrs\brdrw4 \cltxlrtb\clftsWidth3\clwWidth4508 \cellx8908\pard\plain \ltrpar\ql \li0\ri0\widctlpar\intbl\wrapdefault\aspalpha\aspnum\faauto\adjustright\rin0\lin0 \rtlch\fcs1 \af0\afs22\alang1025 \ltrch\fcs0 \f37\fs22\lang2057\langfe1033 {\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid1 Ship the reader\cell Grace\cell }\pard\plain \ltrpar\ql \li0\ri0\sa160\sl259\slmult1\widctlpar\intbl\wrapdefault\aspalpha\aspnum\faauto\adjustright\rin0\lin0 \rtlch\fcs1 \af0\afs22\alang1025 \ltrch\fcs0 \f37\fs22\lang2057\langfe1033 {\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid1 \trowd \irow1\irowband1\lastrow \ltrrow\ts11\trgaph108\trleft-108\trftsWidth1\clvertalt\clbrdrt\brdrs\brdrw4 \clbrdrl\brdrs\brdrw4 \clbrdrb\brdrs\brdrw4 \clbrdrr\brdrs\brdrw4 \cltxlrtb\clftsWidth3\clwWidth4508 \cellx4400\clvertalt\clbrdrt\brdrs\brdrw4 \clbrdrl\brdrs\brdrw4 \clbrdrb\brdrs\brdrw4 \clbrdrr\brdrs\brdrw4 \cltxlrtb\clftsWidth3\clwWidth4508 \cellx8908\row }
\pard \ltrpar\ql \li0\ri0\sa160\sl259\slmult1\widctlpar\wrapdefault\aspalpha\aspnum\faauto\adjustright\rin0\lin0\itap0 {\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid1 Questions to }{\field{\*\fldinst {\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid1 HYPERLINK "mailto:ada@example.com" }}{\fldrslt {\rtlch\fcs1 \af0 \ltrch\fcs0 \cs15\ul\cf2\insrsid1 Ada}}}{\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid1 .\par }
{\*\themedata 504b030414000600080000002100e9de0fbfff0000001c020000130000005b436f6e74656e745f54797065735d2e786d6cac91cb4ec3301045f748fc83e52d4a}
{\*\colorschememapping 3c3f786d6c2076657273696f6e3d22312e302220656e636f64696e673d225554462d3822207374616e64616c6f6e653d22796573223f3e}
{\*\latentstyleslsdstimax376\lsdlockeddef0\lsdsemihiddendef0{\lsdlockedexcept \lsdqformat1 \lsdpriority0 \lsdlocked0 Normal;}}
{\*\datastore }}`;

/**
 * A table nested in a table cell, the way Word saves it: the outer rows with \cell and \row, the inner
 * ones at \itap2 with \nestcell, their row definitions in {\*\nesttableprops ... \nestrow} and a
 * {\nonesttables} stand-in for old readers. Outer cells have single 0.5 pt borders and a grey header;
 * the inner table has blue borders, a shaded header row with a 1.5 pt double line under it, and
 * dotted lines between its body rows.
 */
export const RTF_NESTED = String.raw`{\rtf1\ansi\ansicpg1252\uc1\deff0\deflang2057{\fonttbl{\f0\froman\fcharset0 Times New Roman;}{\f37\fswiss\fcharset0 Calibri;}}
{\colortbl;\red0\green0\blue0;\red68\green114\blue196;\red217\green226\blue243;\red192\green0\blue0;\red242\green242\blue242;}
{\*\defchp \f37\fs22\lang2057\langfe1033 }{\*\defpap \ql \li0\ri0\sa160\sl259\slmult1\widctlpar\itap0 }
\paperw11906\paperh16838\margl1440\margr1440\margt1440\margb1440\sectd
\pard\plain \ql \sa160\sl259\slmult1\itap0 \f37\fs22 {\b Project status, week 12}{\par }
\trowd \irow0\irowband0\ts11\trgaph108\trleft-108\trbrdrt\brdrs\brdrw10 \trbrdrl\brdrs\brdrw10 \trbrdrb\brdrs\brdrw10 \trbrdrr\brdrs\brdrw10 \trbrdrh\brdrs\brdrw10 \trbrdrv\brdrs\brdrw10 \trftsWidth1\tblind0\tblindtype3 \clvertalt\clbrdrt\brdrs\brdrw10 \clbrdrl\brdrs\brdrw10 \clbrdrb\brdrs\brdrw10 \clbrdrr\brdrs\brdrw10 \clcbpat5\cltxlrtb\clftsWidth3\clwWidth2268 \cellx2160\clvertalt\clbrdrt\brdrs\brdrw10 \clbrdrl\brdrs\brdrw10 \clbrdrb\brdrs\brdrw10 \clbrdrr\brdrs\brdrw10 \clcbpat5\cltxlrtb\clftsWidth3\clwWidth6740 \cellx8900\pard\plain \ql \li0\ri0\widctlpar\intbl \f37\fs22 {\b Team\cell Work in progress\cell }\pard\plain \ql \li0\ri0\sa160\sl259\slmult1\widctlpar\intbl \f37\fs22 {\b \trowd \irow0\irowband0\ts11\trgaph108\trleft-108\trftsWidth1\clvertalt\clbrdrt\brdrs\brdrw10 \clbrdrl\brdrs\brdrw10 \clbrdrb\brdrs\brdrw10 \clbrdrr\brdrs\brdrw10 \clcbpat5\cltxlrtb\clftsWidth3\clwWidth2268 \cellx2160\clvertalt\clbrdrt\brdrs\brdrw10 \clbrdrl\brdrs\brdrw10 \clbrdrb\brdrs\brdrw10 \clbrdrr\brdrs\brdrw10 \clcbpat5\cltxlrtb\clftsWidth3\clwWidth6740 \cellx8900\row }
\trowd \irow1\irowband1\ts11\trgaph108\trleft-108\trftsWidth1\clvertalt\clbrdrt\brdrs\brdrw10 \clbrdrl\brdrs\brdrw10 \clbrdrb\brdrs\brdrw10 \clbrdrr\brdrs\brdrw10 \cltxlrtb\clftsWidth3\clwWidth2268 \cellx2160\clvertalt\clbrdrt\brdrs\brdrw10 \clbrdrl\brdrs\brdrw10 \clbrdrb\brdrs\brdrw10 \clbrdrr\brdrs\brdrw10 \cltxlrtb\clftsWidth3\clwWidth6740 \cellx8900\pard\plain \ql \li0\ri0\widctlpar\intbl \f37\fs22 {Platform\cell }
\pard\plain \ql \li0\ri0\widctlpar\intbl\itap2 \f37\fs22 {\b Item\nestcell Owner\nestcell Due\nestcell }\pard\plain \ql \li0\ri0\widctlpar\intbl\itap2 \f37\fs22 {\*\nesttableprops\trowd \irow0\irowband0\ts11\trgaph108\trleft0\trftsWidth1 \clvertalt\clbrdrt\brdrs\brdrw10\brdrcf2 \clbrdrl\brdrs\brdrw10\brdrcf2 \clbrdrb\brdrdb\brdrw30\brdrcf2 \clbrdrr\brdrs\brdrw10\brdrcf2 \clcbpat3\cltxlrtb\clftsWidth3\clwWidth2600 \cellx2600\clvertalt\clbrdrt\brdrs\brdrw10\brdrcf2 \clbrdrl\brdrs\brdrw10\brdrcf2 \clbrdrb\brdrdb\brdrw30\brdrcf2 \clbrdrr\brdrs\brdrw10\brdrcf2 \clcbpat3\cltxlrtb\clftsWidth3\clwWidth2100 \cellx4700\clvertalt\clbrdrt\brdrs\brdrw10\brdrcf2 \clbrdrl\brdrs\brdrw10\brdrcf2 \clbrdrb\brdrdb\brdrw30\brdrcf2 \clbrdrr\brdrs\brdrw10\brdrcf2 \clcbpat3\cltxlrtb\clftsWidth3\clwWidth1700 \cellx6400\nestrow}{\nonesttables \par }
\pard\plain \ql \li0\ri0\widctlpar\intbl\itap2 \f37\fs22 {Login page\nestcell Ada\nestcell 14 March\nestcell }\pard\plain \ql \li0\ri0\widctlpar\intbl\itap2 \f37\fs22 {\*\nesttableprops\trowd \irow1\irowband1\ts11\trgaph108\trleft0\trftsWidth1 \clvertalt\clbrdrt\brdrdb\brdrw30\brdrcf2 \clbrdrl\brdrs\brdrw10\brdrcf2 \clbrdrb\brdrdot\brdrw10\brdrcf2 \clbrdrr\brdrs\brdrw10\brdrcf2 \cltxlrtb\clftsWidth3\clwWidth2600 \cellx2600\clvertalt\clbrdrt\brdrdb\brdrw30\brdrcf2 \clbrdrl\brdrs\brdrw10\brdrcf2 \clbrdrb\brdrdot\brdrw10\brdrcf2 \clbrdrr\brdrs\brdrw10\brdrcf2 \cltxlrtb\clftsWidth3\clwWidth2100 \cellx4700\clvertalt\clbrdrt\brdrdb\brdrw30\brdrcf2 \clbrdrl\brdrs\brdrw10\brdrcf2 \clbrdrb\brdrdot\brdrw10\brdrcf2 \clbrdrr\brdrs\brdrw10\brdrcf2 \cltxlrtb\clftsWidth3\clwWidth1700 \cellx6400\nestrow}{\nonesttables \par }
\pard\plain \ql \li0\ri0\widctlpar\intbl\itap2 \f37\fs22 {Search\nestcell Grace\nestcell {\cf4 overdue}\nestcell }\pard\plain \ql \li0\ri0\widctlpar\intbl\itap2 \f37\fs22 {\*\nesttableprops\trowd \irow2\irowband2\lastrow \ts11\trgaph108\trleft0\trftsWidth1 \clvertalt\clbrdrt\brdrdot\brdrw10\brdrcf2 \clbrdrl\brdrs\brdrw10\brdrcf2 \clbrdrb\brdrs\brdrw10\brdrcf2 \clbrdrr\brdrs\brdrw10\brdrcf2 \cltxlrtb\clftsWidth3\clwWidth2600 \cellx2600\clvertalt\clbrdrt\brdrdot\brdrw10\brdrcf2 \clbrdrl\brdrs\brdrw10\brdrcf2 \clbrdrb\brdrs\brdrw10\brdrcf2 \clbrdrr\brdrs\brdrw10\brdrcf2 \cltxlrtb\clftsWidth3\clwWidth2100 \cellx4700\clvertalt\clbrdrt\brdrdot\brdrw10\brdrcf2 \clbrdrl\brdrs\brdrw10\brdrcf2 \clbrdrb\brdrs\brdrw10\brdrcf2 \clbrdrr\brdrs\brdrw10\brdrcf2 \cltxlrtb\clftsWidth3\clwWidth1700 \cellx6400\nestrow}{\nonesttables \par }
\pard\plain \ql \li0\ri0\widctlpar\intbl \f37\fs22 {Two items left this week.\cell }\pard\plain \ql \li0\ri0\sa160\sl259\slmult1\widctlpar\intbl \f37\fs22 {\trowd \irow1\irowband1\ts11\trgaph108\trleft-108\trftsWidth1\clvertalt\clbrdrt\brdrs\brdrw10 \clbrdrl\brdrs\brdrw10 \clbrdrb\brdrs\brdrw10 \clbrdrr\brdrs\brdrw10 \cltxlrtb\clftsWidth3\clwWidth2268 \cellx2160\clvertalt\clbrdrt\brdrs\brdrw10 \clbrdrl\brdrs\brdrw10 \clbrdrb\brdrs\brdrw10 \clbrdrr\brdrs\brdrw10 \cltxlrtb\clftsWidth3\clwWidth6740 \cellx8900\row }
\trowd \irow2\irowband2\lastrow \ts11\trgaph108\trleft-108\trftsWidth1\clvertalt\clbrdrt\brdrs\brdrw10 \clbrdrl\brdrs\brdrw10 \clbrdrb\brdrs\brdrw10 \clbrdrr\brdrs\brdrw10 \cltxlrtb\clftsWidth3\clwWidth2268 \cellx2160\clvertalt\clbrdrt\brdrs\brdrw10 \clbrdrl\brdrs\brdrw10 \clbrdrb\brdrs\brdrw10 \clbrdrr\brdrs\brdrw10 \cltxlrtb\clftsWidth3\clwWidth6740 \cellx8900\pard\plain \ql \li0\ri0\widctlpar\intbl \f37\fs22 {Design\cell Mock-ups approved; nothing open.\cell }\pard\plain \ql \li0\ri0\sa160\sl259\slmult1\widctlpar\intbl \f37\fs22 {\trowd \irow2\irowband2\lastrow \ts11\trgaph108\trleft-108\trftsWidth1\clvertalt\clbrdrt\brdrs\brdrw10 \clbrdrl\brdrs\brdrw10 \clbrdrb\brdrs\brdrw10 \clbrdrr\brdrs\brdrw10 \cltxlrtb\clftsWidth3\clwWidth2268 \cellx2160\clvertalt\clbrdrt\brdrs\brdrw10 \clbrdrl\brdrs\brdrw10 \clbrdrb\brdrs\brdrw10 \clbrdrr\brdrs\brdrw10 \cltxlrtb\clftsWidth3\clwWidth6740 \cellx8900\row }
\pard\plain \ql \sa160\sl259\slmult1\itap0 \f37\fs22 {Next review on Friday.\par }}`;

/** WordPad's way: \pn bullets and numbers (with \pntext stand-ins), \sa200\sl276\slmult1 on every paragraph, colour by \cf. */
export const RTF_WORDPAD = String.raw`{\rtf1\ansi\ansicpg1252\deff0\nouicompat\deflang1033{\fonttbl{\f0\fnil\fcharset0 Calibri;}{\f1\fnil\fcharset2 Symbol;}}
{\colortbl ;\red255\green0\blue0;\red0\green77\blue187;}
{\*\generator Riched20 10.0.19041}\viewkind4\uc1
\pard\sa200\sl276\slmult1\qc\b\f0\fs32\lang9 Meeting notes\b0\fs22\par
\pard\sa200\sl276\slmult1 Attendees: Ada, Grace and \cf1 Alan\cf0 .\par
\pard{\pntext\f1\'B7\tab}{\*\pn\pnlvlblt\pnf1\pnindent0{\pntxtb\'B7}}\fi-360\li720\sa200\sl276\slmult1 Budget approved\par
{\pntext\f1\'B7\tab}Hiring \i paused\i0\par
\pard{\pntext\f0 1.\tab}{\*\pn\pnlvlbody\pnf0\pnindent0\pnstart1\pndec{\pntxta.}}
\fi-360\li720\sa200\sl276\slmult1 Send the minutes\par
{\pntext\f0 2.\tab}Book the room\par
\pard\sa200\sl276\slmult1\cf2\ul See you Friday\ulnone\cf0\par
}`;

addFixture('rtf-table', async () => ({ name: 'table.rtf', type: 'application/rtf', bytes: latin1(RTF_TABLE) }));
addFixture('rtf-lists', async () => ({ name: 'lists.rtf', type: 'application/rtf', bytes: latin1(RTF_LISTS) }));
addFixture('rtf-fonts', async () => ({ name: 'fonts.rtf', type: 'application/rtf', bytes: latin1(RTF_FONTS) }));
addFixture('rtf-align', async () => ({ name: 'align.rtf', type: 'application/rtf', bytes: latin1(RTF_ALIGN) }));
addFixture('rtf-notes', async () => ({ name: 'notes.rtf', type: 'application/rtf', bytes: latin1(RTF_NOTES) }));
addFixture('rtf-word', async () => ({ name: 'plan.rtf', type: 'application/rtf', bytes: latin1(RTF_WORD) }));
addFixture('rtf-wordpad', async () => ({ name: 'meeting.rtf', type: 'application/rtf', bytes: latin1(RTF_WORDPAD) }));
addFixture('rtf-nested', async () => ({ name: 'status.rtf', type: 'application/rtf', bytes: latin1(RTF_NESTED) }));
