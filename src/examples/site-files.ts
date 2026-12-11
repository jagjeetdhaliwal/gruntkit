import type { Examples } from './types.ts';

// Expected outputs were checked by hand against the format specs (TOML 1.0, RFC 9309,
// the sitemaps protocol, RFC 9116, JSON Schema 2020-12, OpenAPI 3.0).

export const siteFilesExamples: Examples = {
  "robots-txt-generator": [
    { title: "Block a folder and AI crawlers", args: {"disallow":"/admin/\n/tmp/","sitemap":"https://example.com/sitemap.xml","aiCrawlers":"block"}, expect: { text: "User-agent: GPTBot\nUser-agent: ChatGPT-User\nUser-agent: OAI-SearchBot\nUser-agent: ClaudeBot\nUser-agent: Claude-User\nUser-agent: Claude-SearchBot\nUser-agent: anthropic-ai\nUser-agent: Google-Extended\nUser-agent: Applebot-Extended\nUser-agent: CCBot\nUser-agent: PerplexityBot\nUser-agent: Perplexity-User\nUser-agent: Bytespider\nUser-agent: meta-externalagent\nUser-agent: Amazonbot\nUser-agent: cohere-ai\nUser-agent: Diffbot\nUser-agent: DuckAssistBot\nUser-agent: MistralAI-User\nDisallow: /\n\nUser-agent: *\nDisallow: /admin/\nDisallow: /tmp/\n\nSitemap: https://example.com/sitemap.xml\n" } },
    { title: "Block everything", args: {"blockAll":true}, expect: { text: "User-agent: *\nDisallow: /\n" } },
  ],
  "robots-txt-tester": [
    { title: "The longest matching rule wins", args: {"robots":"User-agent: *\nDisallow: /shop/\nAllow: /shop/sale/\n","url":"https://example.com/shop/sale/shoes"}, expect: { text: "ALLOWED: /shop/sale/shoes for Googlebot\nUsing the group for all crawlers (*); line 3: Allow: /shop/sale/ is the longest matching rule." } },
    { title: "A blocked URL", args: {"robots":"User-agent: *\nDisallow: /shop/\nAllow: /shop/sale/\n","url":"/shop/cart?x=1"}, expect: { text: "BLOCKED: /shop/cart?x=1 for Googlebot\nUsing the group for all crawlers (*); line 2: Disallow: /shop/ is the longest matching rule." } },
  ],
  "sitemap-generator": [
    { title: "Three pages, one with its own date", args: {"urls":"https://example.com/\nhttps://example.com/about 2026-01-15\nhttps://example.com/blog","lastmod":"2026-03-01","changefreq":"weekly"}, expect: { text: "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<urlset xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\">\n  <url>\n    <loc>https://example.com/</loc>\n    <lastmod>2026-03-01</lastmod>\n    <changefreq>weekly</changefreq>\n  </url>\n  <url>\n    <loc>https://example.com/about</loc>\n    <lastmod>2026-01-15</lastmod>\n    <changefreq>weekly</changefreq>\n  </url>\n  <url>\n    <loc>https://example.com/blog</loc>\n    <lastmod>2026-03-01</lastmod>\n    <changefreq>weekly</changefreq>\n  </url>\n</urlset>\n" } },
  ],
  "meta-tag-generator": [
    { title: "Title, description and a share image", args: {"title":"Acme Widgets","description":"Sturdy widgets made in Leeds.","url":"https://acme.example/","image":"https://acme.example/card.png","siteName":"Acme"}, expect: { text: "<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n<title>Acme Widgets</title>\n<meta name=\"description\" content=\"Sturdy widgets made in Leeds.\">\n<link rel=\"canonical\" href=\"https://acme.example/\">\n\n<meta property=\"og:type\" content=\"website\">\n<meta property=\"og:title\" content=\"Acme Widgets\">\n<meta property=\"og:description\" content=\"Sturdy widgets made in Leeds.\">\n<meta property=\"og:url\" content=\"https://acme.example/\">\n<meta property=\"og:site_name\" content=\"Acme\">\n<meta property=\"og:image\" content=\"https://acme.example/card.png\">\n\n<meta name=\"twitter:card\" content=\"summary_large_image\">" } },
  ],
  "og-preview": [
    { title: "Read the share tags from a page head", args: {"html":"<head><title>Acme</title><meta property=\"og:title\" content=\"Acme Widgets\"><meta property=\"og:description\" content=\"Sturdy widgets.\"><meta property=\"og:image\" content=\"https://acme.example/card.png\"><meta name=\"twitter:card\" content=\"summary_large_image\"></head>"}, expect: { text: "┌ [image: https://acme.example/card.png]\n│ UNKNOWN SITE\n│ Acme Widgets\n│ Sturdy widgets.\n└\n\ntitle: Acme Widgets\ndescription: Sturdy widgets.\nimage: https://acme.example/card.png\nimageAlt: -\nurl: -\nsiteName: -\ntwitterCard: summary_large_image\n\nWarnings:\n- no og:image:alt text for the image\n- no og:url or canonical link" } },
  ],
  "schema-markup-generator": [
    { title: "An FAQ page", args: {"type":"faq","input":"Q: Do you ship abroad?\nA: Yes, to most of Europe.\n\nQ: How long does delivery take?\nA: Two to four working days."}, expect: { text: "<script type=\"application/ld+json\">\n{\n  \"@context\": \"https://schema.org\",\n  \"@type\": \"FAQPage\",\n  \"mainEntity\": [\n    {\n      \"@type\": \"Question\",\n      \"name\": \"Do you ship abroad?\",\n      \"acceptedAnswer\": {\n        \"@type\": \"Answer\",\n        \"text\": \"Yes, to most of Europe.\"\n      }\n    },\n    {\n      \"@type\": \"Question\",\n      \"name\": \"How long does delivery take?\",\n      \"acceptedAnswer\": {\n        \"@type\": \"Answer\",\n        \"text\": \"Two to four working days.\"\n      }\n    }\n  ]\n}\n</script>" } },
    { title: "A breadcrumb trail", args: {"type":"breadcrumb","input":"Home | https://example.com/\nShoes | https://example.com/shoes\nTrainers | https://example.com/shoes/trainers"}, expect: { text: "<script type=\"application/ld+json\">\n{\n  \"@context\": \"https://schema.org\",\n  \"@type\": \"BreadcrumbList\",\n  \"itemListElement\": [\n    {\n      \"@type\": \"ListItem\",\n      \"position\": 1,\n      \"name\": \"Home\",\n      \"item\": \"https://example.com/\"\n    },\n    {\n      \"@type\": \"ListItem\",\n      \"position\": 2,\n      \"name\": \"Shoes\",\n      \"item\": \"https://example.com/shoes\"\n    },\n    {\n      \"@type\": \"ListItem\",\n      \"position\": 3,\n      \"name\": \"Trainers\",\n      \"item\": \"https://example.com/shoes/trainers\"\n    }\n  ]\n}\n</script>" } },
  ],
  "web-manifest-generator": [
    { title: "A basic installable app", args: {"name":"Notes Plus","shortName":"Notes","themeColor":"#1e40af"}, expect: { text: "{\n  \"name\": \"Notes Plus\",\n  \"short_name\": \"Notes\",\n  \"start_url\": \"/\",\n  \"display\": \"standalone\",\n  \"theme_color\": \"#1e40af\",\n  \"background_color\": \"#ffffff\",\n  \"icons\": [\n    {\n      \"src\": \"/icon-192.png\",\n      \"sizes\": \"192x192\",\n      \"type\": \"image/png\"\n    },\n    {\n      \"src\": \"/icon-512.png\",\n      \"sizes\": \"512x512\",\n      \"type\": \"image/png\"\n    }\n  ]\n}" } },
  ],
  "security-txt-generator": [
    { title: "Contact, expiry and policy", args: {"contact":"mailto:security@example.com","expires":"2027-06-30","policy":"https://example.com/security","preferredLanguages":"en, fr","today":"2026-12-01"}, expect: { text: "Contact: mailto:security@example.com\nExpires: 2027-06-30T23:59:59Z\nPreferred-Languages: en, fr\nPolicy: https://example.com/security\n" } },
  ],
  "htaccess-redirects": [
    { title: "Apache redirects", args: {"input":"/old-page /new-page\n/blog/2020 https://blog.example.com/"}, expect: { text: "RedirectMatch 301 ^/old-page$ /new-page\nRedirectMatch 301 ^/blog/2020$ https://blog.example.com/" } },
    { title: "The same as Netlify _redirects", args: {"input":"/old-page /new-page\n/blog/2020 https://blog.example.com/","server":"netlify"}, expect: { text: "/old-page /new-page 301\n/blog/2020 https://blog.example.com/ 301" } },
    { title: "Nginx, temporary", args: {"input":"/sale /offers","server":"nginx","status":"302"}, expect: { text: "location = /sale {\n    return 302 /offers;\n}" } },
  ],
};
