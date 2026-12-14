import type { Examples } from './types.ts';

// The shared "svg" fixture's markup, passed as text because the SVG tools take source text.
const SAMPLE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20" viewBox="0 0 40 20"><rect width="40" height="20" fill="#00ff00"/></svg>';

const EDITOR_SVG = '<?xml version="1.0"?>\n<!-- made by hand -->\n'
  + '<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="10" height="10" inkscape:version="1.3">\n'
  + '  <metadata><rdf:RDF/></metadata>\n  <rect width="10" height="10" fill="red"/>\n  <text x="1" y="9"> hi  there </text>\n</svg>\n';

export const designExamples: Examples = {
  'color-convert': [
    {
      args: { input: '#3366cc' },
      expect: { text: 'hex: #3366cc\nrgb: rgb(51, 102, 204)\nhsl: hsl(220, 60%, 50%)\nhsv: hsv(220, 75%, 80%)\nhwb: hwb(220 20% 20%)\ncmyk: cmyk(75%, 50%, 0%, 20%)\noklch: oklch(53.25% 0.1679 262.29)' },
      source: 'Python colorsys rgb_to_hls / rgb_to_hsv; HWB and CMYK by hand; OKLCH from Ottosson\'s matrices in Python',
    },
    { title: 'red, green and blue as three numbers, as a design tool shows them', args: { input: '255, 99, 71' }, expect: { data: { hex: '#ff6347', rgb: { r: 255, g: 99, b: 71 } }, contains: ['hex: #ff6347'] }, source: 'CSS Color 4: tomato is rgb(255, 99, 71) = #ff6347' },
    { title: 'with alpha', args: { input: 'rgba(255, 0, 0, 0.5)' }, expect: { data: { hex: '#ff000080', hsl: { h: 0, s: 100, l: 50 }, alpha: 0.5 } }, source: '0.5 x 255 = 127.5, rounded to 128 = 0x80' },
    { title: 'CSS names and modern syntax', args: { input: 'cornflowerblue' }, expect: { data: { hex: '#6495ed' } }, source: 'CSS Color 4 named colours' },
    { args: { input: 'oklch(62.8% 0.2577 29.23)' }, expect: { data: { hex: '#ff0000' } }, source: 'CSS Color 4: red is oklch(62.8% 0.2577 29.23)' },
    { title: 'a fourth value needs a slash', args: { input: 'rgb(10 20 30 40)' }, expect: { error: 'without a slash' } },
    { title: 'not a colour', args: { input: 'banana' }, expect: { error: 'Cannot read colour' } },
  ],
  'palette-generator': [
    { args: { input: '#ff0000', scheme: 'triadic' }, expect: { text: '#ff0000\n#00ff00\n#0000ff' }, source: 'hue 0, 120, 240 at full saturation' },
    { args: { input: '#3366cc', scheme: 'complementary' }, expect: { text: '#3366cc\n#cc9933' }, source: 'by hand: hsl(40, 60%, 50%) = rgb(204, 153, 51)' },
    { title: 'tints and shades mix towards white and black', args: { input: '#808080', scheme: 'monochromatic', count: 1 }, expect: { text: '#404040\n#808080\n#c0c0c0' }, source: 'by hand: 128/2 = 64, 128 + 127/2 = 191.5 -> 192' },
    { title: 'count out of range is an error', args: { input: '#808080', scheme: 'tints', count: 0 }, expect: { error: 'count must be' } },
  ],
  'contrast-checker': [
    {
      args: { input: '#777777', background: '#ffffff' },
      expect: { contains: ['Contrast ratio: 4.48:1 (#777777 on #ffffff)', 'AA normal text (4.5:1): fail', 'AA large text (3:1): pass'], data: { ratio: 4.48, aaNormalText: false, luminance: { foreground: 0.1845 } } },
      source: 'WCAG 2.x formula in Python: 1.05 / (0.18447 + 0.05) = 4.478',
    },
    { args: { input: '#000', background: '#fff' }, expect: { data: { ratio: 21, aaaNormalText: true } }, source: '1.05 / 0.05' },
    { title: 'a see-through background is an error', args: { input: '#000', background: '#ffffff80' }, expect: { error: 'background must be opaque' } },
    { title: 'APCA', args: { input: '#888888', method: 'apca' }, expect: { contains: ['APCA contrast: Lc 63.1 (#888888 on #ffffff), dark text on a light background'], data: { lc: 63.1, passes: { lc60: true, lc75: false } } }, source: 'APCA reference value: #888 on #fff is Lc 63.06' },
    { title: 'APCA, light on dark is negative', args: { input: '#ffffff', background: '#000000', method: 'apca' }, expect: { data: { lc: -107.9 } }, source: 'APCA reference value: white on black is Lc -107.88' },
  ],
  'gradient-generator': [
    { args: { input: '#ff0080 0%, #7928ca 100%' }, expect: { text: 'background: linear-gradient(90deg, #ff0080 0%, #7928ca 100%);' } },
    { title: 'commas inside rgb() do not split stops', args: { input: 'rgb(255, 0, 0), blue', type: 'radial', shape: 'ellipse' }, expect: { text: 'background: radial-gradient(ellipse, rgb(255, 0, 0), blue);' } },
    { args: { input: 'red\nblue 25%', type: 'conic', angle: 45, repeating: true }, expect: { text: 'background: repeating-conic-gradient(from 45deg, red, blue 25%);' } },
    { title: 'one stop is an error', args: { input: '#ff0080' }, expect: { error: 'at least two colour stops' } },
    { title: 'a stop that is not a colour is an error', args: { input: 'banana, blue' }, expect: { error: 'Cannot read stop 1' } },
  ],
  'css-shadow': [
    { args: { x: 0, y: 4, blur: 12, color: '#000000', opacity: 0.25 }, expect: { text: 'box-shadow: 0 4px 12px 0 rgba(0, 0, 0, 0.25);' } },
    { title: 'inset, opacity multiplies the colour alpha', args: { x: 2, y: 2, blur: 0, spread: 1, color: '#ff000080', opacity: 0.5, inset: true }, expect: { text: 'box-shadow: inset 2px 2px 0 1px rgba(255, 0, 0, 0.251);' }, source: '128/255 x 0.5 = 0.25098' },
    { title: 'opacity above 1 is an error', args: { opacity: 2 }, expect: { error: 'opacity must be' } },
  ],
  'border-radius': [
    { args: { radius: 8 }, expect: { text: 'border-radius: 8px;' } },
    { title: 'shortest shorthand', args: { radius: 8, topLeft: 0 }, expect: { text: 'border-radius: 0 8px 8px;' }, source: 'CSS: three values are top-left, top-right and bottom-left, bottom-right' },
    { args: { radius: 50, unit: '%', topRight: 10, bottomLeft: 10 }, expect: { text: 'border-radius: 50% 10%;' } },
    { title: 'a negative radius is an error', args: { radius: -1 }, expect: { error: 'cannot be negative' } },
  ],
  'text-shadow-generator': [
    { args: { x: 1, y: 1, blur: 2, color: '#000000', opacity: 0.5 }, expect: { text: 'text-shadow: 1px 1px 2px rgba(0, 0, 0, 0.5);' } },
    { title: 'a glow', args: { x: 0, y: 0, blur: 8, color: 'hsl(200, 100%, 50%)', opacity: 1 }, expect: { text: 'text-shadow: 0 0 8px rgb(0, 170, 255);' }, source: 'hsl(200, 100%, 50%) = rgb(0, 170, 255) (CSS Color 4)' },
  ],
  'glassmorphism-generator': [
    {
      args: {},
      expect: { text: 'background: rgba(255, 255, 255, 0.2);\nbackdrop-filter: blur(10px);\n-webkit-backdrop-filter: blur(10px);\nborder: 1px solid rgba(255, 255, 255, 0.3);\nborder-radius: 16px;' },
    },
    { args: { color: '#000000', opacity: 0.4, saturation: 180, borderOpacity: 0 }, expect: { data: { declarations: { background: 'rgba(0, 0, 0, 0.4)', 'backdrop-filter': 'blur(10px) saturate(180%)' } } } },
  ],
  'neumorphism-generator': [
    {
      args: { color: '#e0e0e0' },
      expect: { text: 'background: #e0e0e0;\nborder-radius: 20px;\nbox-shadow: 10px 10px 20px #b6b6b6, -10px -10px 20px #ffffff;' },
      source: 'CIE L* of #e0e0e0 is 89.2; 74.2 is #b6b6b6 and 104.2 stops at white (Python, from the CIE formulas)',
    },
    { args: { color: '#e0e0e0', shape: 'pressed', distance: 5, blur: 10 }, expect: { contains: ['box-shadow: inset 5px 5px 10px #b6b6b6, inset -5px -5px 10px #ffffff;'] } },
    { title: 'a white surface still gets a dark shadow', args: { color: '#ffffff' }, expect: { data: { dark: '#d4d4d4', light: '#ffffff' } }, source: 'L* 85 is #d4d4d4 (Python, from the CIE formulas)' },
  ],
  'neo-brutalism-generator': [
    { args: {}, expect: { text: 'background: #ffde59;\nborder: 3px solid #000000;\nborder-radius: 0;\nbox-shadow: 6px 6px 0 0 #000000;' } },
    { title: 'text that could break out of the declaration is an error', args: { background: 'red;} body{display:none' }, expect: { error: 'plain CSS value' } },
  ],
  'css-button-generator': [
    {
      args: { background: '#2563eb' },
      expect: { contains: ['.button {\n  display: inline-block;\n  padding: 10px 20px;', '.button:hover {\n  background: #2159d4;\n}', '.button:disabled {'], data: { hoverBackground: '#2159d4' } },
      source: 'by hand: (37, 99, 235) x 0.9 = (33.3, 89.1, 211.5) -> (33, 89, 212)',
    },
    { title: 'each selector in a list gets the states', args: { selector: 'a.btn, button.btn' }, expect: { contains: ['a.btn:hover, button.btn:hover {', 'a.btn:disabled, button.btn:disabled {'] } },
    { title: 'a black button gets lighter on hover', args: { background: 'black' }, expect: { data: { hoverBackground: '#1a1a1a' } }, source: 'by hand: 255 x 0.1 = 25.5 -> 26 = 0x1a' },
    { title: 'a selector with braces is an error', args: { selector: '.a { }' }, expect: { error: 'selector must be' } },
  ],
  'css-blob-generator': [
    { title: 'seeded: checks shape only', args: { seed: 'logo', irregularity: 20 }, expect: { matches: '^border-radius: ([3-7]\\d)% ([3-7]\\d)% ([3-7]\\d)% ([3-7]\\d)% / ([3-7]\\d)% ([3-7]\\d)% ([3-7]\\d)% ([3-7]\\d)%;$' } },
    { title: 'irregularity 0 is an ellipse', args: { irregularity: 0 }, expect: { text: 'border-radius: 50% 50% 50% 50% / 50% 50% 50% 50%;' } },
  ],
  'css-noise-generator': [
    {
      args: { size: 100, opacity: 0.1 },
      expect: { contains: ['background-image: url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%22100%22', 'feTurbulence', 'background-size: 100px 100px;', 'background-repeat: repeat;'] },
    },
  ],
  'clamp-generator': [
    { args: { minSize: 16, maxSize: 24 }, expect: { text: 'clamp(1rem, 0.8333rem + 0.8333vw, 1.5rem)' }, source: 'by hand: slope 8/960, intercept 16 - 320 x 8/960 = 13.333px' },
    { args: { minSize: 16, maxSize: 24, unit: 'px', property: 'font-size' }, expect: { text: 'font-size: clamp(16px, 13.3333px + 0.8333vw, 24px);' } },
    { title: 'shrinking as the viewport grows', args: { minSize: 24, maxSize: 16 }, expect: { text: 'clamp(1rem, 1.6667rem - 0.8333vw, 1.5rem)' }, source: 'by hand: intercept 24 + 320 x 8/960 = 26.667px' },
    { title: 'viewports the wrong way round are an error', args: { minSize: 16, maxSize: 24, minViewport: 1280, maxViewport: 320 }, expect: { error: 'maxViewport must be greater' } },
  ],
  'type-scale': [
    { args: { base: 16, ratio: '1.25', stepsUp: 2, stepsDown: 1 }, expect: { text: 'step\tpx\trem\n2\t25\t1.563\n1\t20\t1.25\n0\t16\t1\n-1\t12.8\t0.8' }, source: 'by hand: 16 x 1.25^n' },
    { args: { ratio: 'golden', stepsUp: 1, stepsDown: 0, format: 'css' }, expect: { text: ':root {\n  --step-1: 1.618rem;\n  --step-0: 1rem;\n}' }, source: '(1 + sqrt 5) / 2 = 1.618034' },
    { title: 'a fraction', args: { base: 16, ratio: '3/2', stepsUp: 1, stepsDown: 0 }, expect: { text: 'step\tpx\trem\n1\t24\t1.5\n0\t16\t1' }, source: '16 x 3/2 = 24' },
    { title: 'a ratio of 1 or less is an error', args: { ratio: '0.9' }, expect: { error: 'ratio must be a number above 1' } },
  ],
  'spacing-calculator': [
    { args: { base: 4, count: 5, progression: 'fibonacci' }, expect: { text: 'step\tpx\trem\n1\t4\t0.25\n2\t8\t0.5\n3\t12\t0.75\n4\t20\t1.25\n5\t32\t2' }, source: 'by hand: 4 x 1, 2, 3, 5, 8' },
    { args: { base: 8, count: 3, progression: 'geometric', ratio: 2, format: 'css' }, expect: { text: ':root {\n  --space-1: 0.5rem;\n  --space-2: 1rem;\n  --space-3: 2rem;\n}' } },
  ],
  'pattern-generator': [
    { args: { pattern: 'dots' }, expect: { text: 'background-color: #ffffff;\nbackground-image: radial-gradient(circle, #94a3b8 2px, transparent 2px);\nbackground-size: 20px 20px;' } },
    { args: { pattern: 'stripes', foreground: '#000', background: '#fff', size: 10, thickness: 5, angle: 45 }, expect: { text: 'background: repeating-linear-gradient(45deg, #000 0, #000 5px, #fff 5px, #fff 10px);' } },
    { title: 'lines as thick as the repeat are an error', args: { pattern: 'grid', size: 20, thickness: 20 }, expect: { error: 'thickness must be above 0 and smaller than size' } },
  ],
  'mesh-gradient-generator': [
    {
      args: { input: '#ff0000, #0000ff' },
      expect: { text: 'background-color: #ff0000;\nbackground-image: radial-gradient(at 0% 0%, #ff0000 0px, transparent 50%), radial-gradient(at 100% 0%, #0000ff 0px, transparent 50%);' },
    },
    { title: 'seeded: checks shape only', args: { input: '#f00\n#0f0\n#00f', seed: 'aurora', spread: 40 }, expect: { matches: '^background-color: #ff0000;\\nbackground-image: (radial-gradient\\(at \\d{1,3}% \\d{1,3}%, #[0-9a-f]{6} 0px, transparent 40%\\)(, )?){3};$' } },
    { title: 'one colour is an error', args: { input: '#ff0000' }, expect: { error: 'two to nine colours' } },
  ],
  'noise-texture-generator': [
    {
      args: { width: 100, height: 50, frequency: 0.65, octaves: 3, seed: 7 },
      expect: { contains: ['<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50">', 'baseFrequency="0.65" numOctaves="3" seed="7"', '<feColorMatrix type="saturate" values="0"/>'], data: { width: 100, height: 50 } },
    },
    { title: 'too many octaves is an error', args: { octaves: 11 }, expect: { error: 'octaves must be' } },
  ],
  'placeholder-image': [
    { args: { width: 600, height: 400 }, expect: { contains: ['width="600" height="400"', 'fill="#cccccc"', '>600 × 400</text>'], data: { fontSize: 80 } }, source: 'default size: a fifth of the shorter side, 400 / 5' },
    { args: { width: 300, height: 150, input: 'Tom & Jerry <hero>', format: 'data-uri' }, expect: { matches: '^data:image/svg\\+xml,%3Csvg%20', contains: ['Tom%20%26amp%3B%20Jerry%20%26lt%3Bhero%26gt%3B'] } },
  ],
  'svg-optimizer': [
    {
      args: { input: EDITOR_SVG },
      expect: {
        text: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="red"/><text x="1" y="9"> hi  there </text></svg>',
        data: { removed: { comments: 1, metadataElements: 1, editorAttributes: 1, namespaceDeclarations: 1, declarations: 1, whitespaceRuns: 7 } },
      },
      source: 'by hand; the whitespace inside <text> is kept',
    },
    { title: 'non-SVG input is an error', args: { input: '<html><body/></html>' }, expect: { error: 'not an SVG document' } },
  ],
  'svg-inspector': [
    {
      args: { input: SAMPLE_SVG },
      expect: { data: { width: '40', height: '20', viewBox: { minX: 0, minY: 0, width: 40, height: 20 }, aspectRatio: 2, elementCount: 2, maxDepth: 2, colors: ['#00ff00'], hasScript: false } },
    },
    {
      title: 'flags scripts and external references',
      args: { input: '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://example.com/a.png"/><circle r="1" onclick="go()"/></svg>' },
      expect: { contains: ['width: (not set)', 'scripts or event handlers: yes', 'external references: https://example.com/a.png'] },
    },
  ],
  'qr-generator': [
    { args: { input: 'https://example.com' }, expect: { contains: ['in qr-code.svg. It holds:\nhttps://example.com'], data: { version: 2, errorCorrection: 'M', modules: 25 } }, source: 'ISO/IEC 18004 capacity: 19 bytes exceed version 1-M (14) and fit 2-M (26); output decoded by macOS Vision and by qr-scanner' },
    { args: { input: 'HELLO', errorCorrection: 'H', scale: 1, margin: 0 }, expect: { data: { version: 1, errorCorrection: 'H', modules: 21 } }, source: 'version 1-H holds 7 bytes; decoded by macOS Vision' },
    { title: 'light modules on a dark ground are warned about', args: { input: 'HELLO', dark: '#ffffff', light: '#000000' }, expect: { data: { warnings: ['The modules are lighter than the background (an inverted code): many phone cameras and scanners cannot read it, so test it before printing, or swap dark and light.'] } } },
    { title: 'more than version 40 holds is an error', args: { input: 'x'.repeat(2400), errorCorrection: 'H' }, expect: { error: 'holds at most 1273' }, source: 'ISO/IEC 18004 table 7: version 40-H holds 1273 bytes' },
  ],
  'wifi-qr': [
    { args: { input: 'Home;Net', password: 'p:ss"1' }, expect: { data: { payload: 'WIFI:T:WPA;S:Home\\;Net;P:p\\:ss\\"1;;' } }, source: 'ZXing Wi-Fi payload escaping; decoded by macOS Vision' },
    { args: { input: 'Cafe', encryption: 'nopass', hidden: true }, expect: { data: { payload: 'WIFI:T:nopass;S:Cafe;H:true;;' } } },
    { title: 'a password too short for WPA is warned about', args: { input: 'Home', password: 'short' }, expect: { data: { warnings: ['A WPA password is 8 to 63 characters (or 64 hex digits); this one is 5, so the code cannot join a WPA network'] } } },
    { title: 'WPA without a password is an error', args: { input: 'Home' }, expect: { error: 'password is required' } },
  ],
  'vcard-qr': [
    {
      args: { input: 'Ada Lovelace', organization: 'Analytical Engines, Ltd', phone: '+44 20 7946 0000', email: 'ada@example.com' },
      expect: { data: { payload: 'BEGIN:VCARD\r\nVERSION:3.0\r\nN:Lovelace;Ada;;;\r\nFN:Ada Lovelace\r\nORG:Analytical Engines\\, Ltd\r\nTEL;TYPE=CELL:+44 20 7946 0000\r\nEMAIL:ada@example.com\r\nEND:VCARD' } },
      source: 'RFC 2426 (vCard 3.0); decoded by macOS Vision',
    },
    { title: 'an empty name is an error', args: { input: '   ' }, expect: { error: 'contact name is empty' } },
  ],
  'upi-qr': [
    {
      args: { input: 'shop@okhdfcbank', name: 'Asha Stores', amount: '250.5', note: 'Order 42', reference: 'INV-42' },
      expect: { data: { link: 'upi://pay?pa=shop@okhdfcbank&pn=Asha%20Stores&am=250.50&cu=INR&tn=Order%2042&tr=INV-42' } },
      source: 'NPCI UPI linking specification (pa, pn, am, cu, tn, tr)',
    },
    { title: 'no amount, so the payer types it', args: { input: 'asha@upi', name: 'Asha' }, expect: { data: { link: 'upi://pay?pa=asha@upi&pn=Asha&cu=INR' } } },
    { title: 'a UPI ID without a provider is an error', args: { input: '9876543210', name: 'Asha' }, expect: { error: 'is not a UPI ID' } },
    { title: 'more than two decimals is an error', args: { input: 'asha@upi', name: 'Asha', amount: '10.005' }, expect: { error: 'up to two decimals' } },
    { title: 'a decimal comma is read as one, never dropped', args: { input: 'asha@upi', name: 'Asha', amount: '12,50' }, expect: { data: { link: 'upi://pay?pa=asha@upi&pn=Asha&am=12.50&cu=INR' } } },
  ],
  'barcode-generator': [
    {
      args: { input: '9638507', format: 'ean8' },
      expect: { data: { value: '96385074', checkDigit: 4, moduleCount: 67, modules: '1010001011010111101111010110111010101001110111001010001001011100101' } },
      source: 'GS1 check digit and EAN L/R code tables in Python; decoded by macOS Vision',
    },
    { args: { input: 'ABC-123', format: 'code39', showText: false }, expect: { data: { value: 'ABC-123', checkDigit: null, moduleCount: 143 } }, source: '9 characters x (6 narrow + 3 wide x 3 = 15 modules) + 8 gaps; decoded by macOS Vision' },
    { args: { input: '12345670', format: 'itf' }, expect: { data: { moduleCount: 81 } }, source: '4 start + 8 digits x 9 + 5 stop; decoded by macOS Vision' },
    { title: 'Code 39 lower case is written in capitals', args: { input: 'abc-123', format: 'code39' }, expect: { data: { value: 'ABC-123', moduleCount: 143 } } },
    { title: 'ITF with an odd digit count is an error', args: { input: '123', format: 'itf' }, expect: { error: 'even number of digits' } },
  ],
  'ean-barcode': [
    {
      args: { input: '590123412345' },
      expect: { contains: ['EAN-13 barcode for 5901234123457 (check digit 7)'], files: { count: 1, type: 'image/svg+xml', contains: ['>5901234123457</text>'] }, data: { value: '5901234123457', checkDigit: 7, modules: '10100010110100111011001100100110111101001110101010110011011011001000010101110010011101000100101' } },
      source: 'GS1 check digit and EAN L/G/R code tables in Python; decoded by macOS Vision',
    },
    { title: 'a wrong check digit is an error', args: { input: '5901234123450' }, expect: { error: 'should end in 7, not 0' } },
  ],
  'upc-barcode': [
    {
      args: { input: '03600029145' },
      expect: { data: { value: '036000291452', checkDigit: 2, modules: '10100011010111101010111100011010001101000110101010110110011101001100110101110010011101101100101' } },
      source: 'GS1 check digit; modules from the EAN-13 tables for 0036000291452 in Python; decoded by macOS Vision',
    },
    { title: 'the wrong number of digits is an error', args: { input: '1234' }, expect: { error: 'UPC-A needs 11 digits' } },
  ],
};
