// Tell IndexNow search engines (Bing, Yandex, Seznam, Naver…) about the live
// sitemap URLs. Run after a release that adds or changes public pages:
//   npm run seo:indexnow
// The key file is public/<key>.txt and is served at https://fixoku.com/<key>.txt.
const HOST = "fixoku.com";
const KEY = "555f1456f5920253c7e95c864435583f";
const origin = `https://${HOST}`;

const sitemap = await fetch(`${origin}/sitemap.xml`, { cache: "no-store" });
if (!sitemap.ok) throw new Error(`SITEMAP_HTTP_${sitemap.status}`);
const urlList = [...(await sitemap.text()).matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gu)]
  .map((match) => match[1])
  .filter((url) => url.startsWith(`${origin}/`) || url === origin);
if (!urlList.length) throw new Error("SITEMAP_EMPTY");

const keyCheck = await fetch(`${origin}/${KEY}.txt`, { cache: "no-store" });
if (!keyCheck.ok || (await keyCheck.text()).trim() !== KEY) throw new Error("INDEXNOW_KEY_FILE_NOT_LIVE");

const response = await fetch("https://api.indexnow.org/indexnow", {
  method: "POST",
  headers: { "content-type": "application/json; charset=utf-8" },
  body: JSON.stringify({ host: HOST, key: KEY, keyLocation: `${origin}/${KEY}.txt`, urlList: urlList.slice(0, 10000) }),
});
console.log(JSON.stringify({ indexnowStatus: response.status, submitted: urlList.length }));
if (![200, 202].includes(response.status)) process.exitCode = 1;
