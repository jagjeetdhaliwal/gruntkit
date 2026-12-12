import { defineTool, type Tool } from '../registry.ts';
import { carousel, profileGrid, quoteCard, safeZone } from '../engines/social/images.ts';
import { engagementRate, whatsappFormat, whatsappLink, youtubeChapters } from '../engines/social/posts.ts';

export const socialTools: Tool[] = [
  defineTool(whatsappLink, { id: 'whatsapp-link', name: 'WhatsApp Link Generator', category: 'social',
    description: 'Make a wa.me click-to-chat link for a phone number, with a message ready to send, plus a QR code and an HTML button; the number is checked for its country.',
    keywords: ['whatsapp link', 'wa.me', 'click to chat', 'whatsapp qr', 'whatsapp button'] }),
  defineTool(whatsappFormat, { id: 'whatsapp-text-formatter', name: 'WhatsApp Text Formatter', category: 'social',
    description: 'Turn Markdown bold, italic, strikethrough and headings into WhatsApp\'s *bold* _italic_ ~strike~ markers, preview a message as formatted text, or strip the markers.',
    keywords: ['whatsapp bold', 'whatsapp italic', 'whatsapp formatting', 'whatsapp strikethrough', 'whatsapp monospace'] }),
  defineTool(youtubeChapters, { id: 'youtube-timestamp-link', name: 'YouTube Chapters & Timestamps', category: 'social',
    description: 'Tidy a list of times and titles into YouTube chapters, check the rules (start at 0:00, three or more, ten seconds each) and make a link to each moment.',
    keywords: ['youtube chapters', 'youtube timestamps', 'timestamp link', 'video chapters', 'youtube description'] }),
  defineTool(engagementRate, { id: 'engagement-rate', name: 'Engagement Rate Calculator', category: 'social',
    description: 'Work out a post\'s or account\'s engagement rate from likes, comments, shares and saves, by followers, reach or impressions, averaged over several posts.',
    keywords: ['engagement rate', 'instagram engagement', 'influencer engagement', 'er calculator', 'tiktok engagement'] }),
  defineTool(quoteCard, { id: 'quote-card-maker', name: 'Quote Card Maker', category: 'social',
    description: 'Set a quotation in Latin script on a share-ready PNG card, sized to fit, with the author, a large quote mark and your handle, square, portrait, story or landscape.',
    keywords: ['quote image', 'quote maker', 'quote card', 'instagram quote', 'quote generator'] }),
  defineTool(carousel, { id: 'carousel-maker', name: 'Text Carousel Maker', category: 'social',
    description: 'Turn short sections of text into carousel slides: a PDF for a LinkedIn document post or PNGs for Instagram, with headings, page numbers and your handle.',
    keywords: ['linkedin carousel', 'carousel maker', 'instagram carousel', 'slides from text', 'pdf carousel'] }),
  defineTool(profileGrid, { id: 'instagram-grid-preview', name: 'Instagram Grid Preview', category: 'social',
    description: 'See how planned posts will look on a profile grid: your images cropped to 3:4 (or square) tiles in rows of three, newest first, as one PNG.',
    keywords: ['instagram grid', 'grid planner', 'feed preview', 'profile grid', 'instagram feed planner'] }),
  defineTool(safeZone, { id: 'reels-safe-zone', name: 'Reels & TikTok Safe Zones', category: 'social',
    description: 'Show where Reels, TikTok and Shorts buttons and captions cover a vertical video, as an SVG overlay, and check whether your text box stays clear of them.',
    keywords: ['safe zone', 'reels safe zone', 'tiktok safe zone', 'shorts safe area', 'vertical video template'] }),
];
