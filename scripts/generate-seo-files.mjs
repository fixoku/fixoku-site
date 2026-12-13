import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildSiteUrl } from "../src/config/site.js";
import { indexableRoutePaths, publicRouteRegistry } from "../src/data/contentRoutes.js";
import { getPageFaqs, SEO_FAQ_LAST_MODIFIED } from "../src/data/seoFaqs.js";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDirectory, "..");
const publicDirectory = path.join(projectRoot, "public");

const sitemapEntries = indexableRoutePaths
  .map((routePath) => {
    const lastmod = getPageFaqs(routePath).length ? `\n    <lastmod>${SEO_FAQ_LAST_MODIFIED}</lastmod>` : "";
    return `  <url>\n    <loc>${buildSiteUrl(routePath)}</loc>${lastmod}\n  </url>`;
  })
  .join("\n");

// llms.txt (https://llmstxt.org): a plain-text map of the site for AI assistants.
// llms-full.txt adds every page's visible questions and answers, word for word.
const routesByPath = new Map(publicRouteRegistry.map((route) => [route.path, route]));
const faqAnswer = (item) => (item.list?.length ? `${item.a}\n${item.list.map((line) => `  - ${line}`).join("\n")}` : item.a);
const llmsIntro = `# Fixoku Akademi

> Fixoku Akademi; yapay zekâ destekli yazılımı, akıcı okuma, hızlı okuma, okuduğunu anlama, paragraf teknikleri, dikkat ve odaklanma programlarıyla öğrencilerin ve yetişkinlerin öğrenme becerilerini kitap, yazılım ve uzman eğitmen desteğiyle geliştiren İzmir merkezli bir eğitim sistemidir. Eğitimler Türkiye genelinde online veya yüz yüze verilir.

- Web: ${buildSiteUrl("/")}
- 21 günlük temel program, 9 kategoride 126 egzersiz
- Ücretsiz okuma hızı, okuduğunu anlama ve dikkat testleri: ${buildSiteUrl("/")}#testler
- İletişim: ${buildSiteUrl("/iletisim")}
`;
const llmsPages = indexableRoutePaths
  .map((routePath) => routesByPath.get(routePath))
  .filter((route) => route && !String(route.robots ?? "").includes("noindex"))
  .map((route) => `- [${route.title}](${buildSiteUrl(route.path)}): ${route.description ?? ""}`.trim())
  .join("\n");
const llms = `${llmsIntro}
## Sayfalar

${llmsPages}

## Ayrıntılı soru-cevaplar

- [Tüm sayfaların sık sorulan soruları](${buildSiteUrl("/llms-full.txt")})
`;
const llmsFullSections = indexableRoutePaths
  .filter((routePath) => getPageFaqs(routePath).length)
  .map((routePath) => {
    const route = routesByPath.get(routePath);
    const faqs = getPageFaqs(routePath)
      .map((item) => `### ${item.q}\n\n${faqAnswer(item)}`)
      .join("\n\n");
    return `## ${route?.title ?? routePath}\n\nKaynak: ${buildSiteUrl(routePath)}\n\n${faqs}`;
  })
  .join("\n\n");
const llmsFull = `${llmsIntro}
Son güncelleme: ${SEO_FAQ_LAST_MODIFIED}

${llmsFullSections}
`;

const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${sitemapEntries}
</urlset>
`;

const robots = `User-agent: *
Allow: /
Disallow: /panel/
Disallow: /api/

Sitemap: ${buildSiteUrl("/sitemap.xml")}
`;

await mkdir(publicDirectory, { recursive: true });
await Promise.all([
  writeFile(path.join(publicDirectory, "sitemap.xml"), sitemap, "utf8"),
  writeFile(path.join(publicDirectory, "robots.txt"), robots, "utf8"),
  writeFile(path.join(publicDirectory, "llms.txt"), llms, "utf8"),
  writeFile(path.join(publicDirectory, "llms-full.txt"), llmsFull, "utf8"),
]);

console.log(`SEO dosyaları üretildi: ${indexableRoutePaths.length} indexlenebilir route.`);
