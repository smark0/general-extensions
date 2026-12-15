import assert from "node:assert/strict";
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.includes("/src/GenzToons/") && /^\.\/[^.]+$/.test(specifier)) {
      specifier += ".ts";
    }
    return nextResolve(specifier, context);
  },
});

const { parseChapterListParams, parseMangaChapters, parseChapterPages } =
  await import("../GenzToons/parser.ts");
const {
  parseSearch,
  parseSelectorsSearch,
  parseHomePageFeatured,
  parseHomePageTrending,
  parseLatest,
} = await import("../GenzToons/parser.ts");
const browse = `<details id="fsel-genres"><a href="/?browse=1&tag[]=action">Action</a></details>
<details id="fsel-type"><a href="/?browse=1&type=manhwa">Manhwa</a></details>
<details id="fsel-status"><a href="/?browse=1&status=ongoing">Ongoing</a></details>
<a href="/example" data-type="manhwa" data-status="ongoing"><img data-src="https://example.com/cover"><h2>Example</h2></a>`;
assert.equal(parseSearch(browse)[0]?.mangaId, "example");
assert.equal(parseSelectorsSearch(browse).genre.items[0].value, "action");
const home = `<section><h2>Featured Series</h2><a data-slide-card href="/example"><img alt="Example" data-src="https://example.com/cover"></a></section>
<section><h2>Trending Now</h2><a data-slide-card href="/example"><img alt="Example" data-src="https://example.com/cover"></a></section>
<article class="ru-card"><a class="ru-cover" href="/example"><img data-src="https://example.com/cover"></a><h2 class="ru-title">Example</h2><a class="ru-row" href="/example-chapter-1"><span class="ru-ch">Chapter 1</span></a></article>`;
assert.equal(parseHomePageFeatured(home).items[0]?.mangaId, "example");
assert.equal(parseHomePageTrending(home).items[0]?.mangaId, "example");
assert.equal(parseLatest(home).items[0]?.chapterId, "example-chapter-1");
const { fetchText, makeUrl } = await import("../GenzToons/network.ts");
assert.equal(
  makeUrl([], { _chapters_html: "1", series_uid: "abc", series_slug: "example" }),
  "https://genztoons.net/?_chapters_html=1&series_uid=abc&series_slug=example",
);
globalThis.Application = {
  scheduleRequest: async () => [{ status: 522, url: "https://genztoons.net/" }, new ArrayBuffer(0)],
  arrayBufferToUTF8String: () => "Cloudflare error page",
};
await assert.rejects(() => fetchText("https://genztoons.net/"), /522/);
const manga = { mangaId: "example" };
assert.deepEqual(
  parseChapterListParams(
    '<div id="chapters-list" data-series-uid="abc" data-series-slug="example"></div>',
  ),
  { series_uid: "abc", series_slug: "example" },
);
const html = `<a class="chapter-row" href="/example-chapter-12-5" data-ch-label="Chapter 12.5" data-ch-date="1796833510" data-ch-locked="0"></a>
<a class="chapter-row" href="/example-chapter-13" data-ch-label="Chapter 13" data-ch-date="1796833510" data-ch-locked="1"></a>`;
const chapters = parseMangaChapters(html, manga);
assert.equal(chapters.length, 1);
assert.equal(chapters[0].chapterId, "example-chapter-12-5");
assert.equal(chapters[0].chapNum, 12.5);
assert.equal(chapters[0].publishDate.getTime(), 1796833510000);
assert.deepEqual(
  parseChapterPages(
    '<img class="reader-page" src="https://cdn.example/1.avif"><img class="reader-page" src="https://cdn.example/2.avif">',
    chapters[0],
  ).pages,
  ["https://cdn.example/1.avif", "https://cdn.example/2.avif"],
);

const cards = (start, count) =>
  Array.from(
    { length: count },
    (_, i) =>
      `<a href="/series-${start + i}" data-type="manhwa" data-status="ongoing"><h2>Series ${start + i}</h2><img data-src="https://example.com/cover"></a>`,
  ).join("");
const offsets = [];
globalThis.Application = {
  getState: () => undefined,
  scheduleRequest: async ({ url }) => {
    const request = new URL(url);
    const genre = request.searchParams.get("tag[]");
    let body;
    if (genre) body = cards(65, 1);
    else if (!request.searchParams.has("_ajax")) body = cards(0, 40);
    else {
      const offset = Number(request.searchParams.get("offset"));
      offsets.push(offset);
      body = JSON.stringify({ html: cards(offset, 20), has_more: offset === 40 });
    }
    return [{ status: 200, url }, new TextEncoder().encode(body).buffer];
  },
  arrayBufferToUTF8String: (buffer) => new TextDecoder().decode(buffer),
};
const { GenzToonsExtension } = await import("../GenzToons/main.ts");
const extension = new GenzToonsExtension();
assert.equal((await extension.getSearchResults({ title: "" })).items.length, 80);
assert.deepEqual(offsets, [40, 60]);
const filtered = await extension.getSearchResults({
  title: "",
  metadata: { genres: { action: "included" } },
});
assert.deepEqual(
  filtered.items.map((item) => item.mangaId),
  ["series-65"],
);
