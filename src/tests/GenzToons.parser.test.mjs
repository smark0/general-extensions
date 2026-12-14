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
  parseChapterListParams('<div id="chapters-list" data-series-uid="abc" data-series-slug="example"></div>'),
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
