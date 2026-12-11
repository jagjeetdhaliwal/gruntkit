// Other names people search for, each pointing at the Gruntkit tool (or browser
// app) that does the job. Every alias gets its own page on the website and works
// as a tool name in the CLI and MCP server, but agents are shown one canonical tool.
import type { Args } from './registry.ts';

export interface Alias {
  /** The alias id, used as the page URL and accepted wherever a tool id is. */
  id: string;
  /** Display name, written the way people search for it. */
  name: string;
  /** The tool (or, with `app`, the browser app) that does the job. */
  target: string;
  /** Set when the target is a browser-only app rather than a tool. */
  app?: boolean;
  /** Argument defaults this name implies; the caller can still override them. */
  preset?: Args;
  /** One sentence for the page, in the searcher's terms. */
  blurb: string;
  keywords?: string[];
}

export const aliases: Alias[] = [
  // Text
  { id: 'word-counter', name: 'Word Counter', target: 'text-stats', blurb: 'Count the words in any text, along with characters, lines and UTF-8 bytes.', keywords: ['word count', 'how many words'] },
  { id: 'character-counter', name: 'Character Counter', target: 'text-stats', blurb: 'Count characters with and without spaces, plus words, lines and bytes.', keywords: ['character count', 'letter count', 'char count'] },
  { id: 'line-counter', name: 'Line Counter', target: 'text-stats', blurb: 'Count the lines in a block of text, with word and character totals.', keywords: ['count lines', 'number of lines'] },
  { id: 'case-converter', name: 'Case Converter', target: 'case-convert', blurb: 'Change text to lower, UPPER, Title, camelCase, PascalCase, snake_case, kebab-case or CONSTANT_CASE.', keywords: ['change case', 'uppercase lowercase'] },
  { id: 'slug-generator', name: 'Slug Generator', target: 'slugify', blurb: 'Turn a title into a clean, lowercase URL slug with accents removed.', keywords: ['url slug', 'permalink'] },
  { id: 'kebab-case', name: 'kebab-case Converter', target: 'slugify', blurb: 'Convert text to kebab-case: lowercase words joined by hyphens.', keywords: ['kebab case', 'dash case', 'hyphen case'] },
  { id: 'diff-checker', name: 'Diff Checker', target: 'text-diff', blurb: 'Compare two texts line by line and see exactly what was added and removed.', keywords: ['compare text', 'text compare', 'find differences'] },
  { id: 'markdown-diff', name: 'Markdown Diff', target: 'text-diff', blurb: 'Compare two Markdown documents line by line and see what changed.', keywords: ['compare markdown'] },
  { id: 'markdown-editor', name: 'Markdown Editor', target: 'markdown-to-html', blurb: 'Write Markdown and get the HTML it renders to, following CommonMark and GitHub tables.', keywords: ['markdown writer', 'md editor'] },
  { id: 'markdown-preview', name: 'Markdown Preview', target: 'markdown-to-html', blurb: 'Preview Markdown as HTML: headings, lists, links, code and tables.', keywords: ['preview md', 'render markdown'] },
  { id: 'line-break-formatter', name: 'Line Break Formatter', target: 'caption-formatter', blurb: 'Keep the line breaks and spacing of a caption when you paste it into a social app.', keywords: ['instagram line breaks', 'caption spacing'] },

  // Data and developer
  { id: 'json-formatter', name: 'JSON Formatter', target: 'json-format', blurb: 'Pretty-print JSON with clean indentation so it is easy to read.', keywords: ['json beautifier', 'json pretty print'] },
  { id: 'json-validator', name: 'JSON Validator', target: 'json-validate', blurb: 'Check whether JSON is valid and see the line and column where it breaks.', keywords: ['json lint', 'json checker'] },
  { id: 'json-minifier', name: 'JSON Minifier', target: 'json-minify', blurb: 'Strip whitespace from JSON to make it as small as possible.', keywords: ['compress json', 'json compact'] },
  { id: 'json-sort-keys', name: 'JSON Sort Keys', target: 'json-format', preset: { sortKeys: true }, blurb: 'Sort the keys of every JSON object alphabetically and pretty-print the result.', keywords: ['sort json', 'alphabetize json'] },
  { id: 'yaml-json', name: 'YAML to JSON Converter', target: 'yaml-to-json', blurb: 'Convert YAML to JSON (for the other direction, see json-to-yaml).', keywords: ['yaml json', 'convert yaml'] },
  { id: 'sql-insert-generator', name: 'SQL INSERT Generator', target: 'csv-to-sql', blurb: 'Turn CSV rows into SQL INSERT statements, quoted correctly for your database.', keywords: ['csv to insert', 'generate insert statements'] },
  { id: 'mock-json', name: 'Mock JSON Generator', target: 'mock-data-generator', preset: { format: 'json' }, blurb: 'Generate realistic fake JSON records for tests and demos.', keywords: ['fake json', 'dummy json', 'test data'] },
  { id: 'mock-csv', name: 'Mock CSV Generator', target: 'mock-data-generator', preset: { format: 'csv' }, blurb: 'Generate realistic fake CSV rows for tests and demos.', keywords: ['fake csv', 'dummy csv', 'test data'] },
  { id: 'xlsx-to-csv', name: 'XLSX to CSV Converter', target: 'excel-to-csv', blurb: 'Convert a sheet of an .xlsx workbook to CSV, with numbers in full and dates as YYYY-MM-DD.', keywords: ['convert xlsx to csv', 'xlsx csv'] },
  { id: 'convert-excel-to-csv', name: 'Convert Excel to CSV', target: 'excel-to-csv', blurb: 'Save one sheet of an Excel workbook as a CSV file, with the delimiter you choose.', keywords: ['excel csv', 'save excel as csv', 'export excel to csv'] },
  { id: 'xlsx-to-json', name: 'XLSX to JSON Converter', target: 'excel-to-json', blurb: 'Convert a sheet of an .xlsx workbook to JSON objects keyed by its header row.', keywords: ['convert xlsx to json', 'xlsx json', 'spreadsheet to json'] },
  { id: 'csv-missing', name: 'Missing Value Finder', target: 'csv-analyzer', blurb: 'Find empty and missing values in each column of a CSV file.', keywords: ['csv nulls', 'empty cells'] },
  { id: 'csv-formatter', name: 'CSV Formatter', target: 'csv-delimiter-converter', blurb: 'Re-write CSV with a different delimiter and consistent quoting.', keywords: ['csv delimiter', 'semicolon csv'] },
  { id: 'standard-deviation', name: 'Standard Deviation Calculator', target: 'statistics-calculator', blurb: 'Work out standard deviation and variance (sample and population) along with mean, median and quartiles.', keywords: ['std dev', 'variance calculator'] },
  { id: 'base64', name: 'Base64 Encoder', target: 'base64-encode', blurb: 'Encode text as Base64 (UTF-8 safe).', keywords: ['base64 encode', 'to base64'] },
  { id: 'url-encoder', name: 'URL Encoder', target: 'url-encode', blurb: 'Percent-encode text so it is safe to put in a URL.', keywords: ['urlencode', 'percent encoding'] },
  { id: 'url-decoder', name: 'URL Decoder', target: 'url-decode', blurb: 'Decode percent-encoded text from a URL back to readable text.', keywords: ['urldecode', 'decode url'] },
  { id: 'uuid-generator', name: 'UUID Generator', target: 'uuid-generate', blurb: 'Generate random version 4 UUIDs, one or many at a time.', keywords: ['guid generator', 'random uuid'] },
  { id: 'jwt-decoder', name: 'JWT Decoder', target: 'jwt-decode', blurb: 'Decode a JSON Web Token to read its header and payload (the signature is not verified).', keywords: ['decode jwt', 'jwt parser'] },
  { id: 'jwt-inspect', name: 'JWT Inspector', target: 'jwt-decode', blurb: 'Inspect a JWT: header, claims and readable issue and expiry dates.', keywords: ['token inspector', 'jwt claims'] },
  { id: 'timestamp-converter', name: 'Timestamp Converter', target: 'timestamp-convert', blurb: 'Convert between Unix timestamps and readable dates in either direction.', keywords: ['epoch converter', 'date to timestamp'] },
  { id: 'unix-timestamp', name: 'Unix Timestamp', target: 'timestamp-convert', blurb: 'Get the current Unix timestamp, or convert one to a date.', keywords: ['current timestamp', 'epoch time now'] },
  { id: 'hex-viewer', name: 'Hex Viewer', target: 'hex-dump', blurb: 'View any file as hex and ASCII, laid out like xxd.', keywords: ['hex editor', 'view file bytes'] },
  { id: 'zip-tool', name: 'ZIP Extractor', target: 'zip-extract', blurb: 'Extract the files from a ZIP archive, with size and checksum checks.', keywords: ['unzip online', 'open zip'] },
  { id: 'password-generator', name: 'Password Generator', target: 'password-generate', blurb: 'Generate strong random passwords from a secure random source.', keywords: ['random password', 'strong password'] },

  // Maths and everyday
  { id: 'scientific-calculator-pro', name: 'Scientific Calculator Pro', target: 'scientific-calculator', blurb: 'Evaluate expressions with powers, roots, trig, logs and constants, exactly where possible.', keywords: ['advanced calculator'] },
  { id: 'emi-calculator', name: 'EMI Calculator', target: 'loan-calculator', blurb: 'Work out the monthly instalment (EMI) on a loan, with total interest paid.', keywords: ['emi', 'monthly instalment', 'loan emi'] },
  { id: 'split-bill', name: 'Split Bill Calculator', target: 'tip-calculator', blurb: 'Split a bill and tip between people, with the cents shared out fairly.', keywords: ['split the bill', 'bill splitter'] },
  { id: 'countdown-timer', name: 'Countdown Calculator', target: 'duration-calculator', blurb: 'Find how long is left until a date and time, in days, hours and minutes.', keywords: ['time until', 'days until', 'countdown'] },
  { id: 'percent-change-calculator', name: 'Percent Change Calculator', target: 'percentage-change', blurb: 'Work out the percent change from an old value to a new one, with the difference and whether it went up or down.', keywords: ['percent change', 'percent difference', 'change in percent'] },
  { id: 'percentage-increase-calculator', name: 'Percentage Increase Calculator', target: 'percentage-change', blurb: 'Find the percentage increase (or decrease) from one number to another.', keywords: ['percentage increase', 'percent increase', 'percentage decrease', 'how much did it go up'] },
  { id: 'auto-loan-calculator', name: 'Auto Loan Calculator', target: 'loan-calculator', blurb: 'Work out the monthly payment on a car loan from the amount borrowed, the interest rate and the number of months, with the total interest.', keywords: ['car loan calculator', 'car payment', 'auto loan payment', 'vehicle finance'] },
  { id: 'payment-calculator', name: 'Payment Calculator', target: 'loan-calculator', blurb: 'Work out the fixed monthly payment on a loan, with the total paid and the total interest.', keywords: ['monthly payment calculator', 'loan payment', 'repayment calculator'] },
  { id: 'sales-tax-calculator', name: 'Sales Tax Calculator', target: 'vat-calculator', blurb: 'Add sales tax to a price, or work out how much tax is inside a price that already includes it.', keywords: ['sales tax', 'price with tax', 'tax included', 'before tax'] },
  { id: 'gst-calculator', name: 'GST Calculator', target: 'vat-calculator', blurb: 'Add GST to a price, or take the GST out of a price that includes it, at any rate.', keywords: ['gst', 'add gst', 'remove gst', 'gst inclusive', 'gst exclusive'] },
  { id: 'interest-calculator', name: 'Interest Calculator', target: 'compound-interest', blurb: 'Work out how much savings or an investment grows with compound interest, with optional regular deposits.', keywords: ['savings interest', 'interest earned', 'investment growth'] },
  { id: 'hourly-to-salary', name: 'Hourly to Salary Calculator', target: 'salary-calculator', preset: { period: 'hourly' }, blurb: 'Turn an hourly wage into a daily, weekly, monthly and yearly salary, for the hours and weeks you work.', keywords: ['hourly to annual', 'hourly wage to salary', 'per hour to per year', 'hourly rate'] },
  { id: 'bmr-calculator', name: 'BMR Calculator', target: 'calorie-calculator', blurb: 'Work out your basal metabolic rate (BMR) with the Mifflin-St Jeor equation, plus your daily calorie needs for your activity level.', keywords: ['basal metabolic rate', 'bmr', 'resting calories'] },
  { id: 'tdee-calculator', name: 'TDEE Calculator', target: 'calorie-calculator', blurb: 'Work out your total daily energy expenditure (TDEE): the calories you burn a day for your activity level.', keywords: ['tdee', 'maintenance calories', 'calories per day', 'total daily energy expenditure'] },
  { id: 'date-calculator', name: 'Date Calculator', target: 'add-days', blurb: 'Add or subtract days, weeks, months or years from a date and see the date and weekday you land on.', keywords: ['add days to date', 'subtract days from date', 'date plus days', 'what date is'] },
  { id: '30-days-from-today', name: '30 Days From Today', target: 'add-days', preset: { input: 'today', amount: 30 }, blurb: 'See the date 30 days from today, with its weekday; change the number to count any other way.', keywords: ['30 days from now', 'date in 30 days', 'one month from today'] },
  { id: '45-days-from-today', name: '45 Days From Today', target: 'add-days', preset: { input: 'today', amount: 45 }, blurb: 'See the date 45 days from today, with its weekday; change the number to count any other way.', keywords: ['45 days from now', 'date in 45 days'] },
  { id: '60-days-from-today', name: '60 Days From Today', target: 'add-days', preset: { input: 'today', amount: 60 }, blurb: 'See the date 60 days from today, with its weekday; change the number to count any other way.', keywords: ['60 days from now', 'date in 60 days', 'two months from today'] },
  { id: '90-days-from-today', name: '90 Days From Today', target: 'add-days', preset: { input: 'today', amount: 90 }, blurb: 'See the date 90 days from today, with its weekday; change the number to count any other way.', keywords: ['90 days from now', 'date in 90 days', 'three months from today'] },
  { id: 'random-number-generator', name: 'Random Number Generator', target: 'random-number', blurb: 'Pick random whole numbers between a minimum and a maximum, with or without repeats.', keywords: ['rng', 'random number', 'number picker', 'pick a number'] },
  { id: 'random-name-picker', name: 'Random Name Picker', target: 'random-picker', blurb: 'Paste a list of names, one per line, and pick one or more winners at random.', keywords: ['name picker', 'pick a name', 'raffle', 'giveaway winner', 'name draw'] },
  { id: 'online-timer', name: 'Online Timer', target: 'timer', app: true, blurb: 'Set a countdown in hours, minutes and seconds and hear an alarm when it ends.', keywords: ['timer', 'countdown timer', 'set a timer', 'alarm'] },

  // Unit conversions
  { id: 'binary-translator', name: 'Binary Translator', target: 'binary-converter', blurb: 'Translate text to binary (8-bit UTF-8 bytes) or binary back to text.', keywords: ['binary code translator', 'text to binary', 'binary to english'] },
  { id: 'binary-to-text', name: 'Binary to Text Converter', target: 'binary-converter', preset: { direction: 'decode' }, blurb: 'Turn binary such as 01001000 01101001 back into readable text.', keywords: ['binary to english', 'decode binary', 'binary to ascii'] },
  { id: 'cm-to-inches', name: 'cm to Inches Converter', target: 'length-converter', preset: { from: 'cm', to: 'in' }, blurb: 'Convert centimetres to inches exactly (1 inch is 2.54 cm).', keywords: ['centimeters to inches', 'centimetres to inches', 'cm in inches'] },
  { id: 'inches-to-cm', name: 'Inches to cm Converter', target: 'length-converter', preset: { from: 'in', to: 'cm' }, blurb: 'Convert inches to centimetres exactly (1 inch is 2.54 cm).', keywords: ['inches to centimeters', 'inches to centimetres', 'in to cm'] },
  { id: 'ml-to-oz', name: 'mL to oz Converter', target: 'volume-converter', preset: { from: 'mL', to: 'floz' }, blurb: 'Convert millilitres to US fluid ounces; switch to impfloz for UK fluid ounces.', keywords: ['ml to fl oz', 'milliliters to ounces', 'millilitres to ounces'] },
  { id: 'kg-to-lbs', name: 'kg to lbs Converter', target: 'weight-converter', preset: { from: 'kg', to: 'lb' }, blurb: 'Convert kilograms to pounds exactly (1 lb is 0.45359237 kg).', keywords: ['kilograms to pounds', 'kg to lb', 'kg in pounds'] },
  { id: 'lbs-to-kg', name: 'lbs to kg Converter', target: 'weight-converter', preset: { from: 'lb', to: 'kg' }, blurb: 'Convert pounds to kilograms exactly (1 lb is 0.45359237 kg).', keywords: ['pounds to kilograms', 'lb to kg', 'pounds in kg'] },
  { id: 'celsius-to-fahrenheit', name: 'Celsius to Fahrenheit Converter', target: 'temperature-converter', preset: { from: 'C', to: 'F' }, blurb: 'Convert degrees Celsius to Fahrenheit with F = C x 9/5 + 32.', keywords: ['c to f', 'celsius to f', 'centigrade to fahrenheit'] },
  { id: 'fahrenheit-to-celsius', name: 'Fahrenheit to Celsius Converter', target: 'temperature-converter', preset: { from: 'F', to: 'C' }, blurb: 'Convert degrees Fahrenheit to Celsius with C = (F - 32) x 5/9.', keywords: ['f to c', 'fahrenheit to c', 'fahrenheit to centigrade'] },
  { id: 'pst-to-est', name: 'PST to EST Converter', target: 'timezone-converter', preset: { from: 'America/Los_Angeles', to: 'America/New_York' }, blurb: 'Convert Pacific time to Eastern time, with daylight saving (PDT and EDT) handled for the date you enter.', keywords: ['pacific to eastern', 'pt to et', 'pdt to edt', 'california to new york time'] },

  // Design
  { id: 'color-tools', name: 'Color Converter', target: 'color-convert', blurb: 'Convert a colour between HEX, RGB, HSL and other formats.', keywords: ['color picker', 'hex to rgb', 'rgb to hex'] },
  { id: 'responsive-font-calculator', name: 'Responsive Font Size Calculator', target: 'clamp-generator', blurb: 'Make a CSS clamp() font size that scales smoothly between two screen widths.', keywords: ['fluid typography', 'css clamp font'] },
  { id: 'background-generator', name: 'Background Generator', target: 'mesh-gradient-generator', blurb: 'Generate a soft mesh-gradient background as CSS.', keywords: ['gradient background', 'css background'] },
  { id: 'css-pattern-generator', name: 'CSS Pattern Generator', target: 'pattern-generator', blurb: 'Generate repeating CSS background patterns: stripes, dots, grids and more.', keywords: ['css background pattern'] },

  // Images
  { id: 'jpg-to-png', name: 'JPG to PNG Converter', target: 'image-to-png', blurb: 'Convert JPG photos to PNG.', keywords: ['jpeg to png'] },
  { id: 'png-to-jpg', name: 'PNG to JPG Converter', target: 'image-to-jpg', blurb: 'Convert PNG images to JPG, filling transparent areas with a colour you choose.', keywords: ['png to jpeg'] },
  { id: 'jpg-to-webp', name: 'JPG to WebP Converter', target: 'image-to-webp', blurb: 'Convert JPG photos to smaller WebP files.', keywords: ['jpeg to webp'] },
  { id: 'png-to-webp', name: 'PNG to WebP Converter', target: 'image-to-webp', blurb: 'Convert PNG images to WebP, keeping transparency.', keywords: [] },
  { id: 'webp-to-jpg', name: 'WebP to JPG Converter', target: 'image-to-jpg', blurb: 'Convert WebP images to JPG so they open everywhere.', keywords: ['webp to jpeg'] },
  { id: 'webp-to-png', name: 'WebP to PNG Converter', target: 'image-to-png', blurb: 'Convert WebP images to PNG, keeping transparency.', keywords: ['convert webp to png', 'webp converter', 'save webp as png'] },
  { id: 'avif-to-jpg', name: 'AVIF to JPG Converter', target: 'image-to-jpg', blurb: 'Convert AVIF images to JPG.', keywords: ['avif to jpeg'] },
  { id: 'avif-to-png', name: 'AVIF to PNG Converter', target: 'image-to-png', blurb: 'Convert AVIF images to PNG.', keywords: [] },
  { id: 'bmp-to-png', name: 'BMP to PNG Converter', target: 'image-to-png', blurb: 'Convert BMP bitmaps to PNG.', keywords: ['bitmap to png'] },
  { id: 'gif-to-png', name: 'GIF to PNG Converter', target: 'image-to-png', blurb: 'Convert a GIF (its first frame) to PNG.', keywords: [] },
  { id: 'batch-images', name: 'Batch Image Processor', target: 'batch-compress', blurb: 'Resize, convert and compress many images at once with the same settings.', keywords: ['bulk image resize', 'batch convert images'] },
  { id: 'image-transform', name: 'Batch Rotate and Flip', target: 'batch-rotate', blurb: 'Rotate or flip many images at once.', keywords: ['rotate images', 'flip images'] },
  { id: 'exif-remover', name: 'EXIF Remover', target: 'remove-metadata', blurb: 'Remove EXIF data such as GPS location and camera details from photos.', keywords: ['remove exif', 'strip metadata', 'remove gps from photo'] },
  { id: 'social-image-maker', name: 'Social Image Maker', target: 'social-image-resizer', blurb: 'Fit an image to the right size for Instagram, LinkedIn, X, YouTube and other platforms.', keywords: ['social media image size'] },
  { id: 'image-compressor', name: 'Image Compressor', target: 'image-compress', blurb: 'Make an image file smaller by re-saving it at a lower quality, and see the size before and after.', keywords: ['compress image', 'reduce image size', 'shrink image', 'image optimizer'] },
  { id: 'photo-compressor', name: 'Photo Compressor', target: 'image-compress', blurb: 'Shrink a photo’s file size for email or upload forms, optionally limiting its longer side, and see the size before and after.', keywords: ['compress photo', 'reduce photo size', 'smaller photo'] },
  { id: 'jpg-compress', name: 'JPG Compressor', target: 'image-compress', preset: { format: 'jpeg' }, blurb: 'Compress a JPG at the quality you choose and see how many bytes it saves.', keywords: ['compress jpg', 'compress jpeg', 'jpeg compressor', 'reduce jpg size'] },
  { id: 'jpg-size-reducer', name: 'JPG Size Reducer', target: 'image-compress', preset: { format: 'jpeg' }, blurb: 'Reduce the file size of a JPG by lowering its quality or its pixel size, and see the new size.', keywords: ['reduce jpg size', 'jpeg size reducer', 'make jpg smaller'] },
  { id: 'resize-image-to-20kb', name: 'Resize Image to 20 KB', target: 'image-compress-to-size', preset: { maxKb: 20 }, blurb: 'Get a photo under 20 KB for an online form: the quality is lowered first, and the picture is made smaller only if it has to be.', keywords: ['image to 20kb', 'photo 20kb', 'compress to 20kb', 'signature 20kb'] },
  { id: 'resize-image-to-50kb', name: 'Resize Image to 50 KB', target: 'image-compress-to-size', preset: { maxKb: 50 }, blurb: 'Get a photo under 50 KB for an application or exam form, with an optional minimum such as 20 KB.', keywords: ['image to 50kb', 'photo 50kb', 'compress to 50kb', 'photo between 20kb and 50kb'] },
  { id: 'resize-image-to-100kb', name: 'Resize Image to 100 KB', target: 'image-compress-to-size', preset: { maxKb: 100 }, blurb: 'Get an image under 100 KB at the best quality that fits, shrinking its pixel size only if it has to.', keywords: ['image to 100kb', 'photo 100kb', 'jpg under 100kb'] },
  { id: 'resize-image-to-200kb', name: 'Resize Image to 200 KB', target: 'image-compress-to-size', preset: { maxKb: 200 }, blurb: 'Get an image under 200 KB at the best quality that fits, shrinking its pixel size only if it has to.', keywords: ['image to 200kb', 'photo 200kb', 'jpg under 200kb'] },
  { id: 'compress-image-to-100kb', name: 'Compress Image to 100 KB', target: 'image-compress-to-size', preset: { maxKb: 100 }, blurb: 'Compress a JPG, PNG or WebP to 100 KB or less and see the quality and size it ended at.', keywords: ['compress jpg to 100kb', 'compress photo to 100kb', 'reduce image to 100kb'] },
  { id: 'photo-resizer-in-kb', name: 'Photo Resizer in KB', target: 'image-compress-to-size', blurb: 'Make a photo fit the size in KB a form asks for, such as 20 to 50 KB, and see the size, quality and dimensions it ended at.', keywords: ['photo size in kb', 'resize photo kb', 'passport photo kb', 'exam photo size'] },
  { id: 'reduce-image-size-in-kb', name: 'Reduce Image Size in KB', target: 'image-compress-to-size', blurb: 'Bring an image’s file size down to the number of KB you need, at the best quality that fits.', keywords: ['reduce photo size kb', 'image kb reducer', 'decrease image size in kb'] },
  { id: 'resize-image', name: 'Resize Image', target: 'image-resize', blurb: 'Resize an image to a width, a height or a percentage, keeping its proportions unless you say otherwise.', keywords: ['image resize', 'change image size', 'scale image', 'image dimensions'] },
  { id: 'image-resizer', name: 'Image Resizer', target: 'image-resize', blurb: 'Change the pixel size of an image by width, height or percentage, with high-quality smoothing.', keywords: ['resize image', 'picture resizer', 'resize picture'] },
  { id: 'photo-resizer', name: 'Photo Resizer', target: 'image-resize', blurb: 'Resize a photo to the width and height you need, keeping its proportions or cropping to fill.', keywords: ['resize photo', 'photo size', 'passport photo size'] },
  { id: 'photo-collage', name: 'Photo Collage Maker', target: 'image-combine', preset: { direction: 'grid', gap: 10, background: '#ffffff', format: 'jpeg' }, blurb: 'Put several photos into one picture as a grid of equal cells, with a white gap between them.', keywords: ['collage maker', 'make a collage', 'combine photos', 'picture collage'] },
  { id: 'photo-grid', name: 'Photo Grid Maker', target: 'image-combine', preset: { direction: 'grid', format: 'jpeg' }, blurb: 'Arrange several photos in rows and columns as one image; set the number of columns and the gap.', keywords: ['photo grid', 'picture grid', 'grid collage', 'combine images in grid'] },
  { id: 'instagram-grid', name: 'Instagram Grid Maker', target: 'image-split', preset: { columns: 3, rows: 3 }, blurb: 'Cut one image into tiles three across so that, posted in order, they form one big picture on your Instagram profile.', keywords: ['instagram grid', 'grid maker', 'split image for instagram', 'instagram puzzle', 'giant square'] },

  // PDF
  { id: 'pdf-delete-blank', name: 'Remove PDF Pages', target: 'pdf-delete-pages', blurb: 'Remove pages from a PDF by page number or range.', keywords: ['delete pdf pages', 'remove pages from pdf'] },
  { id: 'pdf-screenshot', name: 'PDF Screenshot', target: 'pdf-viewer', app: true, blurb: 'Open a PDF and save any page as a PNG image at the resolution you choose.', keywords: ['pdf page to image', 'capture pdf page'] },
  { id: 'compress-pdf', name: 'Compress PDF', target: 'pdf-compress', blurb: 'Make a PDF smaller by shrinking its pictures and scans, while its text stays sharp, selectable text.', keywords: ['pdf compressor', 'shrink pdf', 'make pdf smaller'] },
  { id: 'reduce-pdf-size', name: 'Reduce PDF Size', target: 'pdf-compress', blurb: 'Cut the file size of a PDF, usually a scanned or photo-heavy one, and see the size before and after.', keywords: ['reduce pdf file size', 'pdf too big', 'smaller pdf'] },
  { id: 'compress-pdf-to-100kb', name: 'Compress PDF to 100 KB', target: 'pdf-compress', preset: { targetKb: 100 }, blurb: 'Bring a PDF under 100 KB by lowering the quality and resolution of its pictures step by step; the result says if the text and fonts alone are bigger than that.', keywords: ['pdf under 100kb', 'pdf to 100kb', 'reduce pdf to 100kb'] },
  { id: 'compress-pdf-to-200kb', name: 'Compress PDF to 200 KB', target: 'pdf-compress', preset: { targetKb: 200 }, blurb: 'Bring a PDF under 200 KB by lowering the quality and resolution of its pictures step by step.', keywords: ['pdf under 200kb', 'pdf to 200kb', 'reduce pdf to 200kb'] },
  { id: 'compress-pdf-to-1mb', name: 'Compress PDF to 1 MB', target: 'pdf-compress', preset: { targetKb: 1000 }, blurb: 'Bring a PDF under 1 MB for an upload form or email by shrinking its pictures step by step.', keywords: ['pdf under 1mb', 'pdf to 1mb', 'reduce pdf to 1mb'] },
  { id: 'pdf-resizer', name: 'PDF Resizer (file size)', target: 'pdf-compress', blurb: 'Make a PDF file smaller by shrinking its pictures; to change the page size instead, use pdf-resize.', keywords: ['resize pdf file', 'pdf file size', 'shrink pdf'] },
  { id: 'pdf-size-reducer', name: 'PDF Size Reducer', target: 'pdf-compress', blurb: 'Reduce the size of a PDF, optionally to a target in KB, and see how many pictures were made smaller.', keywords: ['reduce pdf size', 'pdf reducer', 'make pdf smaller'] },
  { id: 'jpg-to-pdf', name: 'JPG to PDF Converter', target: 'images-to-pdf', blurb: 'Turn one or more JPG photos into a PDF, one per page, without re-compressing them.', keywords: ['jpeg to pdf', 'photo to pdf', 'convert jpg to pdf'] },
  { id: 'png-to-pdf', name: 'PNG to PDF Converter', target: 'images-to-pdf', blurb: 'Turn one or more PNG images into a PDF, one per page, without losing quality.', keywords: ['convert png to pdf'] },
  { id: 'image-to-pdf', name: 'Image to PDF Converter', target: 'images-to-pdf', blurb: 'Turn images (JPG, PNG, WebP and more) into a PDF, one per page, sized to the image or fitted on A4 or Letter.', keywords: ['picture to pdf', 'photo to pdf', 'images to pdf'] },
  { id: 'screenshot-to-pdf', name: 'Screenshot to PDF', target: 'images-to-pdf', blurb: 'Save one or more screenshots as a PDF, one per page, in the order you pick them.', keywords: ['screenshots to pdf', 'screen capture to pdf'] },
  { id: 'merge-pdf', name: 'Merge PDF', target: 'pdf-merge', blurb: 'Combine two or more PDF files into one, in the order you choose.', keywords: ['combine pdf', 'join pdf', 'pdf merger', 'merge pdf files'] },
  { id: 'split-pdf', name: 'Split PDF', target: 'pdf-split', blurb: 'Split a PDF into single pages, into parts of a fixed number of pages, or into the page ranges you list.', keywords: ['pdf splitter', 'separate pdf pages', 'extract pages'] },
  { id: 'word-to-pdf', name: 'Word to PDF Converter', target: 'docx-to-pdf', blurb: 'Turn a Word .docx document into a clean PDF with its headings, lists, tables and pictures; the layout is this tool’s own, not an exact copy of Word’s.', keywords: ['docx to pdf', 'doc to pdf', 'convert word to pdf'] },
  { id: 'excel-to-pdf', name: 'Excel to PDF Converter', target: 'xlsx-to-pdf', blurb: 'Turn an Excel .xlsx workbook into a PDF with one table per sheet, numbers formatted as in Excel.', keywords: ['xlsx to pdf', 'spreadsheet to pdf', 'convert excel to pdf'] },
  { id: 'ppt-to-pdf', name: 'PPT to PDF Converter', target: 'pptx-to-pdf', blurb: 'Turn a PowerPoint .pptx deck into a PDF with each slide’s title, text, tables and pictures on its own page (older .ppt files are not supported).', keywords: ['pptx to pdf', 'powerpoint to pdf', 'slides to pdf'] },
  { id: 'sign-pdf', name: 'Sign PDF', target: 'pdf-editor', app: true, blurb: 'Add your signature to a PDF by drawing it or placing a picture of it, then save the signed copy; this is a visible signature, not a certificate-based digital signature.', keywords: ['sign a pdf', 'add signature to pdf', 'e-sign pdf', 'signature on pdf'] },

  // Audio and video
  { id: 'gif-maker-media', name: 'Images to GIF', target: 'gif-maker', blurb: 'Turn a set of still images into one animated GIF with a frame delay and looping.', keywords: ['images to gif', 'photos to gif', 'animated gif'] },
  { id: 'password-checker', name: 'Password Checker', target: 'password-strength-checker', blurb: 'Check how strong a password is, and what makes it easy to guess, without sending it anywhere.', keywords: ['check my password', 'password test', 'how secure is my password'] },
  { id: 'mp3-cutter', name: 'MP3 Cutter', target: 'audio-trimmer', preset: { format: 'mp3' }, blurb: 'Cut a section out of an MP3 (or any audio) by start and end time and save it as MP3.', keywords: ['cut mp3', 'trim mp3', 'ringtone maker'] },
  { id: 'video-to-mp3', name: 'Video to MP3', target: 'extract-audio', preset: { format: 'mp3' }, blurb: 'Save the soundtrack of a video as an MP3 file.', keywords: ['mp4 to mp3', 'mov to mp3', 'youtube video to mp3'] },
  { id: 'wav-to-mp3', name: 'WAV to MP3 Converter', target: 'audio-converter', preset: { format: 'mp3' }, blurb: 'Convert a WAV recording (or any audio) to MP3 at the bit rate you choose.', keywords: ['convert wav to mp3'] },
  { id: 'mp3-to-wav', name: 'MP3 to WAV Converter', target: 'audio-converter', preset: { format: 'wav' }, blurb: 'Convert an MP3 (or any audio) to an uncompressed WAV file, 16, 24 or 32-bit.', keywords: ['convert mp3 to wav'] },
  { id: 'mov-to-mp4', name: 'MOV to MP4 Converter', target: 'video-converter', preset: { format: 'mp4' }, blurb: 'Convert a MOV video (or MKV, AVI, WebM) to an MP4 that plays everywhere.', keywords: ['convert mov to mp4', 'iphone video to mp4'] },
  { id: 'mp4-to-webm', name: 'MP4 to WebM Converter', target: 'video-converter', preset: { format: 'webm' }, blurb: 'Convert an MP4 video to WebM (VP8 video, Opus audio) for the web.', keywords: ['convert mp4 to webm'] },
  { id: 'mp4-to-mp3', name: 'MP4 to MP3 Converter', target: 'extract-audio', preset: { format: 'mp3' }, blurb: 'Save the sound of an MP4 video as an MP3 file, all of it or just a section.', keywords: ['convert mp4 to mp3', 'mp4 audio', 'video to mp3'] },
  { id: 'mp3-converter', name: 'MP3 Converter', target: 'audio-converter', preset: { format: 'mp3' }, blurb: 'Convert WAV, M4A, FLAC, Ogg or a video’s sound to MP3 at the bit rate you choose.', keywords: ['convert to mp3', 'audio to mp3', 'm4a to mp3', 'flac to mp3'] },
  { id: 'compress-audio', name: 'Compress Audio', target: 'audio-converter', preset: { format: 'mp3', kbps: 96 }, blurb: 'Make an audio file smaller by re-encoding it as a 96 kbit/s MP3; pick a lower bit rate or mono for smaller still.', keywords: ['reduce audio size', 'audio compressor', 'shrink mp3', 'smaller audio file'] },
  { id: 'mp4-converter', name: 'MP4 Converter', target: 'video-converter', preset: { format: 'mp4' }, blurb: 'Convert MOV, MKV, AVI, WebM or an animated GIF to an MP4 (H.264 and AAC) that plays everywhere.', keywords: ['convert to mp4', 'video to mp4'] },
  { id: 'gif-to-mp4', name: 'GIF to MP4 Converter', target: 'video-converter', preset: { format: 'mp4' }, blurb: 'Turn an animated GIF into an MP4 video, usually far smaller, for sharing and posting.', keywords: ['convert gif to mp4', 'gif to video'] },
  { id: 'mkv-to-mp4', name: 'MKV to MP4 Converter', target: 'video-converter', preset: { format: 'mp4' }, blurb: 'Convert an MKV video to an MP4 (H.264 and AAC) that phones, browsers and editors open.', keywords: ['convert mkv to mp4'] },
  { id: 'avi-to-mp4', name: 'AVI to MP4 Converter', target: 'video-converter', preset: { format: 'mp4' }, blurb: 'Convert an AVI video to an MP4 (H.264 and AAC) that plays everywhere.', keywords: ['convert avi to mp4'] },
  { id: 'webm-to-mp4', name: 'WebM to MP4 Converter', target: 'video-converter', preset: { format: 'mp4' }, blurb: 'Convert a WebM video to an MP4 (H.264 and AAC) for phones and editors that do not open WebM.', keywords: ['convert webm to mp4'] },
  { id: 'compress-video-for-email', name: 'Compress Video for Email', target: 'video-compress-to-size', preset: { targetMb: 25 }, blurb: 'Make a video fit under 25 MB, the attachment limit of Gmail and Yahoo Mail; set 20 for Outlook.', keywords: ['video too big to email', 'email video', 'gmail video size', 'video under 25mb'] },
  { id: 'compress-video-to-25mb', name: 'Compress Video to 25 MB', target: 'video-compress-to-size', preset: { targetMb: 25 }, blurb: 'Make any video 25 MB or smaller at the best picture the size allows.', keywords: ['video under 25mb', 'reduce video to 25mb'] },
  { id: 'compress-video-for-discord', name: 'Compress Video for Discord', target: 'video-compress-to-size', preset: { targetMb: 20 }, blurb: 'Make a video fit Discord’s free upload limit of 20 MB (10 MB before August 2026); set 10 for older limits or 50 for Nitro Basic.', keywords: ['discord video size', 'discord file limit', 'video too big for discord', 'discord upload limit'] },
  { id: 'compress-video-for-whatsapp', name: 'Compress Video for WhatsApp', target: 'video-compress-to-size', preset: { targetMb: 16 }, blurb: 'Make a video small enough to send as a normal WhatsApp video on any phone and connection: 16 MB, the long-standing media limit.', keywords: ['whatsapp video size', 'whatsapp video limit', 'video too big for whatsapp'] },
  { id: 'video-compressor', name: 'Video Compressor', target: 'video-compress', blurb: 'Make a video file smaller by re-encoding it at a quality level and limiting its size, and see the size before and after.', keywords: ['compress video', 'reduce video size', 'shrink video'] },
  { id: 'webcam-test', name: 'Webcam Test', target: 'webcam-photo', app: true, blurb: 'Check that your camera works: see its live picture in the browser and take a test photo.', keywords: ['test webcam', 'camera test', 'check my camera', 'is my webcam working'] },
  { id: 'mic-test', name: 'Mic Test', target: 'voice-recorder', app: true, blurb: 'Check that your microphone works: record a few seconds, watch the level meter move as you speak, then play it back.', keywords: ['microphone test', 'test my mic', 'check microphone', 'is my mic working'] },
];

const byId = new Map(aliases.map((alias) => [alias.id, alias]));
export const getAlias = (id: string): Alias | undefined => byId.get(id);
