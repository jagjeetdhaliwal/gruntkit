import type { Examples } from './types.ts';

// Expected values worked out by hand: link encoding by encodeURIComponent's rules, chapter
// rules from YouTube's help page on video chapters (first at 0:00, at least three, each at
// least 10 seconds), engagement as interactions / audience x 100.

const PNG = { fixture: 'png' };

export const socialExamples: Examples = {
  'whatsapp-link': [
    {
      args: { phone: '+1 (202) 555-0143', message: 'Hi! Is it free?' },
      expect: { contains: ['https://wa.me/12025550143?text=Hi!%20Is%20it%20free%3F', 'HTML: <a href="https://wa.me/12025550143?text=Hi!%20Is%20it%20free%3F">Chat on WhatsApp</a>'], data: { phone: '+12025550143', valid: true } },
      source: 'encodeURIComponent leaves ! alone and encodes space and ?',
    },
    { title: '00 instead of +, no message', args: { phone: '0044 20 7946 0958' }, expect: { data: { link: 'https://wa.me/442079460958' } } },
    { title: 'no number: pick a chat when sending', args: { message: 'a&b' }, expect: { data: { link: 'https://wa.me/?text=a%26b', phone: '' } } },
    { title: 'letters in the number', args: { phone: '+44 CALL ME' }, expect: { error: 'phone may hold only digits' } },
  ],
  'whatsapp-text-formatter': [
    {
      args: { input: '# Notice\n**Bold**, *italic* and ~~gone~~ with `code`\n* item\nSee [the site](https://example.com)' },
      expect: { text: '*Notice*\n*Bold*, _italic_ and ~gone~ with `code`\n- item\nSee the site (https://example.com)' },
      source: 'WhatsApp help: *bold*, _italic_, ~strikethrough~, `inline code`, "- " lists',
    },
    { title: 'preview as HTML', args: { input: '*bold* _it_ ~no~ 2*3*4 `x<y`', mode: 'preview' }, expect: { text: '<strong>bold</strong> <em>it</em> <s>no</s> 2*3*4 <code>x&lt;y</code>' }, source: 'markers inside a word do not count' },
    { title: 'plain', args: { input: 'Meet at *noon*, _sharp_', mode: 'plain' }, expect: { text: 'Meet at noon, sharp' } },
  ],
  'youtube-timestamp-link': [
    {
      args: { input: '0:00 Intro\nSetup - 1:05\n12:30 Wrap up', video: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
      expect: {
        text: '0:00 Intro\n1:05 Setup\n12:30 Wrap up\n\nPaste these lines into the video description; YouTube turns them into chapters.\n\nLinks to each chapter:\nIntro: https://youtu.be/dQw4w9WgXcQ\nSetup: https://youtu.be/dQw4w9WgXcQ?t=65\nWrap up: https://youtu.be/dQw4w9WgXcQ?t=750',
        data: { ok: true },
      },
      source: '1:05 = 65 s, 12:30 = 750 s',
    },
    { title: 'rules broken', args: { input: '0:05 Start\n0:10 Too soon' }, expect: { data: { ok: false, problems: ['The first chapter must start at 0:00.', 'YouTube needs at least 3 chapters.', '"Start" lasts 5 s; each chapter must be at least 10 seconds long.'] } } },
    { title: 'over an hour uses h:mm:ss', args: { input: '0:00 A\n30:00 B\n1:02:03 C' }, expect: { contains: ['0:00:00 A\n0:30:00 B\n1:02:03 C'] } },
    { title: 'times in brackets or after a list marker', args: { input: '(0:00) Intro\n[1:00] Setup\n- 2:00 Wrap up' }, expect: { contains: ['0:00 Intro\n1:00 Setup\n2:00 Wrap up\n'] } },
    { title: 'a line with no time', args: { input: 'Intro' }, expect: { error: 'no time' } },
  ],
  'engagement-rate': [
    { args: { likes: 1200, comments: 80, shares: 15, saves: 5, audience: 40000 }, expect: { text: 'Engagement rate: 3.25% by followers\n1,300 interactions ÷ 40,000 followers × 100', data: { rate: 3.25 } }, source: '1300 / 40000 x 100 = 3.25' },
    { title: 'averaged over posts, by reach', args: { likes: 900, comments: 60, audience: 8000, by: 'reach', posts: 3 }, expect: { data: { rate: 4, perPost: 320 } }, source: '960 / 3 = 320; 320 / 8000 x 100 = 4' },
    { title: 'no audience', args: { likes: 1, audience: 0 }, expect: { error: 'followers must be more than 0' } },
    { title: 'counts are whole numbers', args: { likes: 2.5, audience: 100 }, expect: { error: 'whole number' } },
  ],
  'quote-card-maker': [
    { args: { quote: '"Simplicity is prerequisite for reliability."', author: 'Edsger Dijkstra' }, expect: { files: { count: 1, type: 'image/png', image: { width: 1080, height: 1080 } }, data: { fontSize: 84 } } },
    { title: 'story size', args: { quote: 'Less, but better.', size: 'story', font: 'helvetica' }, expect: { files: { image: { width: 1080, height: 1920 } } } },
    { title: 'a word too long for a line sets the type smaller', args: { quote: 'Antidisestablishmentarianismfloccinaucinihilipilification is long', size: 'landscape' }, expect: { data: { fontSize: 42, broken: false } } },
    { title: 'no quote', args: { quote: '""' }, expect: { error: 'Give the quotation' } },
  ],
  'carousel-maker': [
    { args: { input: 'Five habits of tidy code\nA short guide\n\nName things well\nGood names save comments.\n---\nKeep functions small', handle: '@example' }, expect: { files: { count: 1, pdfPages: 3, pdfText: ['Five habits of tidy code', 'Good names save comments.', '3 / 3', '@example'] } } },
    { title: 'as PNG slides', args: { input: 'One\n\nTwo', format: 'png', size: 'square' }, expect: { files: { count: 2, type: 'image/png', image: { width: 1080, height: 1080 } } } },
    { title: 'empty', args: { input: '\n---\n' }, expect: { error: 'at least one slide' } },
  ],
  'instagram-grid-preview': [
    { args: { inputs: [PNG, PNG, PNG, PNG], gap: 3 }, expect: { files: { count: 1, image: { width: 1086, height: 963 } }, data: { rows: 2 } }, source: '3 x 360 + 2 x 3 = 1086; 3:4 cells 480 high: 2 x 480 + 3 = 963' },
    { title: 'square tiles, two across', args: { inputs: [PNG, PNG], shape: '1:1', columns: 2, gap: 0 }, expect: { files: { image: { width: 720, height: 360 } } } },
  ],
  'reels-safe-zone': [
    {
      args: { platform: 'instagram-reels', box: '100,1500,800,200' },
      expect: { contains: ['keep text and logos inside x 65-1015, y 270-1250.', 'Your box is under the app\'s buttons or captions: it crosses the bottom by 450 px.'], data: { inside: false, margins: { top: 270, right: 65, bottom: 670, left: 65 } }, files: { count: 1, type: 'image/svg+xml' } },
      source: '1920 - 670 = 1250; 1500 + 200 - 1250 = 450',
    },
    { title: 'a 720p video, inside', args: { platform: 'tiktok', width: 720, height: 1280, box: '100,200,300,100' }, expect: { data: { inside: true, margins: { top: 100, right: 93, bottom: 320, left: 40 } } }, source: 'margins x 2/3' },
    { title: 'a bad box', args: { box: '1,2,3' }, expect: { error: 'box must be four numbers' } },
  ],
};
