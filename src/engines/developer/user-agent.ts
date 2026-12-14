import { ToolError, type Engine } from '../../registry.ts';

type Named = { name: string; version: string | null };

const find = (ua: string, pattern: RegExp): string | null => pattern.exec(ua)?.[1] ?? null;

// Order matters: browsers built on Chromium also say "Chrome" and "Safari".
const BROWSERS: [string, RegExp][] = [
  ['Edge', /\bEdg(?:e|A|iOS)?\/([\d.]+)/],
  ['Opera', /\b(?:OPR|OPT)\/([\d.]+)/],
  ['Samsung Internet', /\bSamsungBrowser\/([\d.]+)/],
  ['Vivaldi', /\bVivaldi\/([\d.]+)/],
  ['Yandex Browser', /\bYaBrowser\/([\d.]+)/],
  ['DuckDuckGo', /\bDuckDuckGo\/([\d.]+)/],
  ['Nintendo Browser', /\bNintendoBrowser\/([\d.]+)/],
  ['Silk', /\bSilk\/([\d.]+)/],
  ['Firefox', /\b(?:Firefox|FxiOS)\/([\d.]+)/],
  ['Chrome', /\b(?:Chrome|CriOS)\/([\d.]+)/],
  ['Internet Explorer', /\bMSIE ([\d.]+)/],
  ['Internet Explorer', /\bTrident\/.*\brv:([\d.]+)/],
  ['Safari', /\bVersion\/([\d.]+).*\bSafari\//],
];

const CLIENTS: [string, RegExp][] = [
  ['curl', /^curl\/([\d.]+)/], ['Wget', /^Wget\/([\d.]+)/], ['HTTPie', /^HTTPie\/([\d.]+)/], ['python-requests', /^python-requests\/([\d.]+)/],
  ['Python-urllib', /^Python-urllib\/([\d.]+)/], ['aiohttp', /\baiohttp\/([\d.]+)/], ['axios', /^axios\/([\d.]+)/], ['node-fetch', /^node-fetch(?:\/([\d.]+))?/],
  ['Node.js', /^(?:node|undici)\b(?:\/([\d.]+))?/], ['Go-http-client', /^Go-http-client\/([\d.]+)/], ['Java', /^Java\/([\d._]+)/],
  ['okhttp', /^okhttp\/([\d.]+)/], ['Apache-HttpClient', /^Apache-HttpClient\/([\d.]+)/], ['PostmanRuntime', /^PostmanRuntime\/([\d.]+)/],
  ['insomnia', /^insomnia\/([\d.]+)/], ['Dart', /^Dart\/([\d.]+)/], ['libwww-perl', /^libwww-perl\/([\d.]+)/], ['Ruby', /^Ruby\b/],
];

const BOTS: [string, RegExp][] = [
  ['Googlebot', /Googlebot(?:-[A-Za-z]+)?(?:\/([\d.]+))?/], ['Bingbot', /bingbot(?:\/([\d.]+))?/i], ['DuckDuckBot', /DuckDuckBot(?:\/([\d.]+))?/],
  ['YandexBot', /Yandex(?:Bot|Images)(?:\/([\d.]+))?/], ['Baiduspider', /Baiduspider(?:\/([\d.]+))?/i], ['Applebot', /Applebot(?:\/([\d.]+))?/],
  ['GPTBot', /GPTBot(?:\/([\d.]+))?/], ['ClaudeBot', /ClaudeBot(?:\/([\d.]+))?/], ['facebookexternalhit', /facebookexternalhit(?:\/([\d.]+))?/],
  ['Twitterbot', /Twitterbot(?:\/([\d.]+))?/], ['Slackbot', /Slackbot(?:-LinkExpanding)?(?: |\/)?([\d.]+)?/], ['LinkedInBot', /LinkedInBot(?:\/([\d.]+))?/],
  ['AhrefsBot', /AhrefsBot(?:\/([\d.]+))?/], ['SemrushBot', /SemrushBot(?:\/([\d.]+))?/], ['HeadlessChrome', /HeadlessChrome\/([\d.]+)/],
];

// Apps that open links in their own web view; their token names the app, not a browser.
const APPS: [string, RegExp][] = [
  ['Instagram', /\bInstagram ([\d.]+)/], ['Facebook', /\bFBAV\/([\d.]+)/], ['Facebook', /\bFBAN\/|\bFB_IAB\//], ['TikTok', /\b(?:musical_ly|TikTok|BytedanceWebview)(?:[_/ ]([\d.]+))?/],
  ['Snapchat', /\bSnapchat\/([\d.]+)/], ['LINE', /\bLine\/([\d.]+)/], ['WeChat', /\bMicroMessenger\/([\d.]+)/], ['LinkedIn', /\bLinkedInApp(?:\/([\d.]+))?/],
  ['Pinterest', /\bPinterest(?:\/([\d.]+))?/],
];

// Televisions, streaming sticks and game consoles, checked before the phone/tablet/desktop guesses.
const TV = /\bSMART-TV\b|\bSmartTV\b|\bTizen\b.*\bTV\b|\bWeb0S\b|\bwebOS\.TV\b|\bNetCast\b|\bHbbTV\b|\bAFT[A-Z0-9]+\b|\bCrKey\/|\bRoku\b|\bBRAVIA\b|\bGoogleTV\b|\bAndroid TV\b|\bAppleTV\b/;
const CONSOLE = /\bPlayStation\b|\bXbox\b|\bNintendo\b/;

const WINDOWS: Record<string, string> = { '10.0': '10 or 11', '6.3': '8.1', '6.2': '8', '6.1': '7', '6.0': 'Vista', '5.2': 'XP x64 / Server 2003', '5.1': 'XP' };

function detectOs(ua: string): Named | null {
  const dots = (version: string | null) => version?.replaceAll('_', '.') ?? null;
  const playStation = find(ua, /\bPlayStation (\d+|Vita|Portable)\b/);
  if (playStation) return { name: `PlayStation ${playStation}`, version: find(ua, /\bPlayStation \w+[/ ]([\d.]+)/) };
  if (/\bXbox\b/.test(ua)) return { name: find(ua, /\bXbox; (Xbox [\w ]+?)\)/) ?? 'Xbox', version: null };
  const nintendo = find(ua, /\bNintendo ([\w ]+?)[;)]/);
  if (nintendo) return { name: `Nintendo ${nintendo}`, version: null };
  if (/\bTizen\b/.test(ua)) return { name: 'Tizen', version: find(ua, /\bTizen ([\d.]+)/) };
  if (/\bWeb0S\b|\bwebOS\b/.test(ua)) return { name: 'webOS', version: null };
  if (/\bRoku\b/.test(ua)) return { name: 'Roku OS', version: find(ua, /\bRoku\/DVP-([\d.]+)/) };
  const windows = find(ua, /\bWindows NT ([\d.]+)/);
  if (windows) return { name: 'Windows', version: WINDOWS[windows] ?? `NT ${windows}` };
  if (/\bWindows Phone\b/.test(ua)) return { name: 'Windows Phone', version: find(ua, /\bWindows Phone(?: OS)? ([\d.]+)/) };
  if (/\b(?:iPhone|iPod)\b/.test(ua)) return { name: 'iOS', version: dots(find(ua, /\bOS ([\d_]+) like Mac OS X/)) };
  if (/\biPad\b/.test(ua)) return { name: 'iPadOS', version: dots(find(ua, /\bOS ([\d_]+) like Mac OS X/)) };
  if (/\bAndroid\b/.test(ua)) return { name: 'Android', version: find(ua, /\bAndroid ([\d.]+)/) };
  if (/\bCrOS\b/.test(ua)) return { name: 'ChromeOS', version: find(ua, /\bCrOS \S+ ([\d.]+)/) };
  if (/\bMac OS X\b|\bMacintosh\b/.test(ua)) return { name: 'macOS', version: dots(find(ua, /\bMac OS X ([\d_.]+)/)) };
  if (/\bLinux\b|\bX11\b/.test(ua)) return { name: 'Linux', version: null };
  return null;
}

function detectEngine(ua: string): Named | null {
  if (/\bEdge\/[\d.]+/.test(ua)) return { name: 'EdgeHTML', version: find(ua, /\bEdge\/([\d.]+)/) };
  if (/\bTrident\//.test(ua)) return { name: 'Trident', version: find(ua, /\bTrident\/([\d.]+)/) };
  if (/\bGecko\/\d/.test(ua) && /\brv:/.test(ua)) return { name: 'Gecko', version: find(ua, /\brv:([\d.]+)/) };
  // Every browser on iOS and iPadOS reports WebKit, including Chrome (CriOS) and Firefox (FxiOS).
  if (/\b(?:Chrome|Chromium)\/[\d.]+/.test(ua)) return { name: 'Blink', version: find(ua, /\b(?:Chrome|Chromium)\/([\d.]+)/) };
  if (/\bAppleWebKit\//.test(ua)) return { name: 'WebKit', version: find(ua, /\bAppleWebKit\/([\d.]+)/) };
  return null;
}

export const userAgent: Engine = {
  id: 'user-agent',
  params: { input: { type: 'text', description: 'A User-Agent header value.', required: true } },
  run({ input }) {
    const ua = (input as string).trim().replace(/^User-Agent:\s*/i, '');
    if (ua === '') throw new ToolError('input is empty; pass a User-Agent string such as "Mozilla/5.0 (...) ..."');
    const pick = (rules: [string, RegExp][]): Named | null => {
      for (const [name, pattern] of rules) {
        const match = pattern.exec(ua);
        if (match) return { name, version: match[1] ?? null };
      }
      return null;
    };
    const bot = pick(BOTS) ?? (/\b(?:bot|crawler|spider)\b|bot\/|crawl/i.test(ua) ? { name: 'Unknown bot', version: null } : null);
    const client = pick(CLIENTS);
    const os = client ? null : detectOs(ua);
    const engine = client ? null : detectEngine(ua);
    const device = bot ? 'bot' : client ? 'http-client'
      : CONSOLE.test(ua) ? 'console'
      : TV.test(ua) ? 'tv'
      : /\biPad\b|\bTablet\b/.test(ua) || (/\bAndroid\b/.test(ua) && !/\bMobile\b/.test(ua)) ? 'tablet'
      : /\bMobile\b|\biPhone\b|\biPod\b|\bWindows Phone\b/.test(ua) ? 'mobile'
      : os ? 'desktop' : 'unknown';
    const app = client || bot ? null : pick(APPS);
    let browser = client ?? pick(BROWSERS);
    // "; wv)" marks an Android WebView: an app's embedded browser, though it also says Chrome and Version/4.0.
    if (!client && /;\s*wv\)/.test(ua)) browser = { name: 'Android WebView', version: find(ua, /\bChrome\/([\d.]+)/) };
    else if (app && !browser && /\b(?:iPhone|iPad|iPod)\b/.test(ua)) browser = { name: 'iOS WebView', version: null };
    // On TVs and consoles "Version/6.0 ... Safari" is the platform's own WebKit browser, not Safari.
    else if (browser?.name === 'Safari' && (device === 'tv' || device === 'console') && os) browser = { name: `${os.name} browser`, version: null };
    const data = { browser, engine, os, device, bot: bot?.name ?? null, app, userAgent: ua };
    const show = (item: Named | null) => (item ? `${item.name}${item.version ? ` ${item.version}` : ''}` : 'unknown');
    const text = [`browser: ${show(browser)}`, `engine: ${show(engine)}`, `os: ${show(os)}`, `device: ${device}`, ...(app ? [`app: ${show(app)} (in-app browser)`] : []), `bot: ${bot ? show(bot) : 'no'}`].join('\n');
    return { text, data };
  },
};
