// SPDX-FileCopyrightText: 2026 The Inkdex maintainers
//
// SPDX-License-Identifier: AGPL-3.0-or-later

import { ContentRating, type TestLogger } from "@paperback/types";
import { expect } from "chai";

import { GenzToons } from "../GenzToons/main.js";
import {
  parseChapterDetails,
  parseChapters,
  parseMangaDetails,
  parseSearchResults,
} from "../GenzToons/parsers.js";
import sourceInfo from "../GenzToons/pbconfig.js";
import { TestSuite, registerDefaultTests } from "./suite.js";

export async function runTests(logger: TestLogger) {
  const suite = new TestSuite("GenzToons tests", logger);
  registerDefaultTests(suite, GenzToons, sourceInfo, {
    searchResultsProviding: {
      getSearchResults: [
        { title: "", metadata: { genres: { action: "included", romance: "excluded" } } },
        undefined,
        undefined,
      ],
    },
    // Pin the reader test to a series with a public chapter.
    mangaProviding: { getMangaDetails: ["magic-academys-genius-blinker"] },
  });

  suite.test("Distinguish empty search results from a broken page", async () => {
    expect(parseSearchResults('{"html":"","has_more":false}')).to.deep.equal({
      items: [],
      hasNextPage: false,
    });
    expect(() => parseSearchResults('{"html":"","has_more":true}')).to.throw();
    expect(() => parseSearchResults('{"html":"<p>Unavailable</p>","has_more":false}')).to.throw();
  });

  suite.test("Read maturity from the full genre list", async () => {
    const details = parseMangaDetails(
      '<div><div><h1>Example</h1></div><a href="/?tag[]=mature">Mature</a></div>',
    );
    expect(details.contentRating).to.equal(ContentRating.MATURE);
  });

  suite.test("Hide locked chapters while preserving readable decimal chapters", async () => {
    const rows = `
      <a class="chapter-row" href="/example-12-5" data-ch-label="Chapter 12.5"></a>
      <a class="chapter-row" href="/example-13" data-ch-label="Chapter 13" data-ch-locked="1"></a>`;
    const chapters = parseChapters(
      JSON.stringify({ success: true, chapter_count: 2, rows_html: rows }),
    );
    expect(chapters[0]).to.include({ chapterId: "example-12-5", chapNum: 12.5 });
    expect(chapters).to.have.length(1);
    expect(() =>
      parseChapters(JSON.stringify({ success: true, chapter_count: 3, rows_html: rows })),
    ).to.throw(/chapter count/);
  });

  suite.test(
    "Recover chapter numbers from the grid title or URL when labels are malformed",
    async () => {
      const rows = `
      <a class="chapter-row" href="/example-chapter-164" data-ch-label="Chater 164">
        <div class="ch-title-grid">Chapter 164</div>
      </a>
      <a class="chapter-row" href="/example-special"><div class="ch-title-grid">Chapter 163.5</div></a>
      <a class="chapter-row" href="/example-chapter-163"></a>`;
      const chapters = parseChapters(
        JSON.stringify({ success: true, chapter_count: 3, rows_html: rows }),
      );
      expect(chapters.map((chapter) => chapter.chapNum)).to.deep.equal([164, 163.5, 163]);
    },
  );

  suite.test("Return novel HTML and reject unreadable chapters", async () => {
    const novel = '<div class="reader-note"><div class="prose-note"><p>Text</p></div></div>';
    expect(parseChapterDetails(novel)).to.deep.equal({ type: "html", html: "<p>Text</p>" });
    expect(() => parseChapterDetails("<main>This Chapter is locked.</main>")).to.throw(/locked/);
    expect(() =>
      parseChapterDetails('<img class="reader-page" src="1"><img class="reader-page">'),
    ).to.throw();
  });

  await suite.run();
}
