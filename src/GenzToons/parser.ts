import {
  ContentRating,
  type Chapter,
  type ChapterDetails,
  type DiscoverSection,
  type DiscoverSectionItem,
  type MangaInfo,
  type PagedResults,
  type SearchQuery,
  type SourceManga,
  type Tag,
  type TagSection,
} from "@paperback/types";
import * as cheerio from "cheerio";

import {
  type GenzToonsSearchResultItem,
  type GenzToonsSearchResultMetadata,
  type SearchMetadata,
  type WebsiteCategory,
} from "./models";

export const parseSelectorsSearch = (page: string): Record<string, WebsiteCategory> => {
  const $ = cheerio.load(page);
  const res: Record<string, WebsiteCategory> = {};
  for (const [type, selector, param] of [
    ["genre", "genres", "tag[]"],
    ["type", "type", "type"],
    ["status", "status", "status"],
  ]) {
    const items: WebsiteCategory["items"] = [];
    $(`#fsel-${selector} a[href]`).each((_, element) => {
      const href = $(element).attr("href") ?? "";
      const query = href.split("?")[1] ?? "";
      const value = query
        .split("&")
        .map((part) => part.split("="))
        .find(([key]) => decodeURIComponent(key) === param)?.[1];
      if (value)
        items.push({
          value: decodeURIComponent(value.replace(/\+/g, " ")),
          displayName: $(element).text().trim(),
        });
    });
    res[type] = {
      type,
      placeholder: "",
      multi: true,
      removable: true,
      toggle: true,
      observer: false,
      search_id: "",
      url_value: true,
      items,
    };
  }
  return res;
};

export const parseSearch = (page: string): GenzToonsSearchResultItem[] => {
  const $ = cheerio.load(page);
  let results: GenzToonsSearchResultItem[] = [];

  const seriesElements = $("a[data-type][data-status]");
  seriesElements.each((i: number) => {
    const el = seriesElements.eq(i);
    const sri: GenzToonsSearchResultItem = {
      title: $("h2", el).text().trim(),
      mangaId: (el.attr("href") ?? "").replace(/^\/+|\/+$/g, ""),
      imageUrl: $("img", el).attr("data-src") ?? $("img", el).attr("src") ?? "",
      metadata: {
        tags: [],
        type: el.attr("data-type")?.trim(),
        status: el.attr("data-status")?.trim(),
      } as GenzToonsSearchResultMetadata,
    };
    results.push(sri);
  });
  return results;
};

const textCache = new Map<string, string>();

const normalizeSearchText = (value: string | undefined): string => {
  if (!value) return "";

  const cached = textCache.get(value);
  if (cached !== undefined) return cached;

  const normalized = value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

  textCache.set(value, normalized);
  return normalized;
};

const isTokenMatch = (titleToken: string, queryToken: string): boolean => {
  if (!queryToken) return false;
  if (queryToken.length === 1) {
    return titleToken.startsWith(queryToken);
  }

  return (
    titleToken === queryToken ||
    titleToken.startsWith(queryToken) ||
    queryToken.startsWith(titleToken)
  );
};

const getSearchMatchScore = (title: string, query: string): number => {
  const normalizedTitle = normalizeSearchText(title);
  const normalizedQuery = normalizeSearchText(query);

  if (!normalizedQuery) return 0;
  if (normalizedTitle === normalizedQuery) return 10000;
  if (normalizedTitle.includes(normalizedQuery)) return 9000 + normalizedTitle.length;

  const titleTokens = normalizedTitle.split(/\s+/).filter(Boolean);
  const queryTokens = normalizedQuery.split(/\s+/).filter(Boolean);

  if (queryTokens.length === 0) return 0;

  const matchedTokens = queryTokens.filter((token) =>
    titleTokens.some((titleToken) => isTokenMatch(titleToken, token)),
  );

  if (matchedTokens.length !== queryTokens.length) return 0;

  const exactWordMatches = matchedTokens.filter((token) =>
    titleTokens.some((titleToken) => titleToken === token),
  ).length;
  const startsWithMatches = matchedTokens.filter((token) =>
    titleTokens.some((titleToken) => titleToken.startsWith(token)),
  ).length;

  let score = matchedTokens.length * 200 + exactWordMatches * 120 + startsWithMatches * 40;

  if (normalizedTitle.startsWith(queryTokens[0])) {
    score += 300;
  }

  return score;
};

const normalizeOptionValue = (value: string | undefined): string => {
  if (!value) return "";

  try {
    return normalizeSearchText(decodeURIComponent(value));
  } catch {
    return normalizeSearchText(value);
  }
};

type NormalizedMetadataFilters = {
  genres: Array<{ id: string; state: "included" | "excluded" }>;
  genresMode: "or" | "and";
  types: string[];
  statuses: string[];
};

const buildNormalizedMetadataFilters = (
  metadata: SearchMetadata | undefined,
): NormalizedMetadataFilters => ({
  genres: Object.entries(metadata?.genres ?? {})
    .map(([genreId, state]) => ({
      id: normalizeOptionValue(genreId),
      state: state as "included" | "excluded",
    }))
    .filter(({ id }) => id.length > 0),
  genresMode: metadata?.genresMode === "and" ? "and" : "or",
  types: (metadata?.types ?? []).map((type) => normalizeOptionValue(type)).filter(Boolean),
  statuses: (metadata?.status ?? []).map((status) => normalizeOptionValue(status)).filter(Boolean),
});

const matchesMetadataFilters = (
  item: GenzToonsSearchResultItem,
  filters: NormalizedMetadataFilters,
): boolean => {
  const itemGenres = new Set(
    (item.metadata?.tags ?? []).map((tag) => normalizeOptionValue(tag)).filter(Boolean),
  );

  const includedGenres = filters.genres.filter(({ state }) => state === "included");
  const excludedGenres = filters.genres.filter(({ state }) => state === "excluded");

  if (includedGenres.length > 0) {
    const hasIncludedMatch =
      filters.genresMode === "and"
        ? includedGenres.every(({ id }) => itemGenres.has(id))
        : includedGenres.some(({ id }) => itemGenres.has(id));

    if (!hasIncludedMatch) return false;
  }

  for (const { id, state } of excludedGenres) {
    const hasGenre = itemGenres.has(id);
    if (state === "excluded" && hasGenre) return false;
  }

  if (filters.types.length > 0) {
    const itemType = normalizeOptionValue(item.metadata?.type);
    if (!filters.types.includes(itemType)) return false;
  }

  if (filters.statuses.length > 0) {
    const itemStatus = normalizeOptionValue(item.metadata?.status);
    if (!filters.statuses.includes(itemStatus)) return false;
  }

  return true;
};

export const filterSearchResults = (
  items: GenzToonsSearchResultItem[],
  query: SearchQuery<SearchMetadata>,
): GenzToonsSearchResultItem[] => {
  const searchTerm = typeof query.title === "string" ? query.title.trim() : "";
  const metadata = query.metadata as
    | (SearchMetadata & { mode?: "include" | "exclude" })
    | undefined;
  const hasTitleQuery = searchTerm.length > 0;
  const isExclude = metadata?.mode === "exclude";
  const filters = buildNormalizedMetadataFilters(metadata);

  if (!hasTitleQuery) {
    return items.filter((item) => matchesMetadataFilters(item, filters));
  }

  const scoredItems: Array<{ item: GenzToonsSearchResultItem; score: number }> = [];

  for (const item of items) {
    if (!matchesMetadataFilters(item, filters)) continue;

    const score = getSearchMatchScore(item.title ?? "", searchTerm);
    if (isExclude ? score === 0 : score > 0) {
      scoredItems.push({ item, score });
    }
  }

  return scoredItems.sort((a, b) => b.score - a.score).map(({ item }) => item);
};

export const textToId = (text: string): string =>
  encodeURIComponent(text).replace(
    /[!'()*~]/g,
    (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase(),
  );

export const parseMangaDetail = (page: string): MangaInfo => {
  const $ = cheerio.load(page);

  let altTitles: string[] = [];
  const altTitlesElem = $("div.grid.flex-wrap.gap-2.w-full.mb-2.opacity-80").children();
  if (altTitlesElem.length > 0) {
    const list = altTitlesElem.first().children();
    list.each((i: number) => {
      altTitles.push(list.eq(i).text().trim());
    });
  }

  let metaTable: Record<string, string> = {};
  const metaTableElems = $("div.grid.gap-4 > div.w-full.flex.gap-3.flex-wrap").children();

  metaTableElems.each((i: number) => {
    const el = metaTableElems.eq(i);
    const name = $("span", el).text().trim();
    if (!name) return;

    metaTable[name] = el.children().last().text().trim();
  });

  // console.log(JSON.stringify(metaTable, null, 4));

  let genres: Tag[] = [];
  const genresElems = $(
    "div.w-full.grid.gap-2 > div.grid.gap-4 > div.flex.flex-wrap.gap-3.justify-start.items-start.-mb-2 > div.gap-1",
  ).children();
  genresElems.each((i: number) => {
    const el = genresElems.eq(i);
    genres.push({
      id: textToId(el.attr("href")?.trim().split("?genre=")[1] ?? ""),
      title: el.attr("alt")?.trim() ?? "",
    });
  });
  const genreObj: TagSection = {
    id: "genre",
    title: "Genres",
    tags: genres,
  };
  // console.log(JSON.stringify(genreObj, null, 4));

  const image = $('meta[property="og:image"]').attr("content")?.trim();
  const slug: string = image?.split("/uploads/")[1] ?? "";
  return {
    thumbnailUrl: image ?? "",
    synopsis:
      $('meta[property="og:description"]')
        .attr("content")
        ?.trim()
        ?.split(" - A Standard scanlation")[0] ?? "",
    primaryTitle: $('meta[property="og:title"]').attr("content")?.trim() ?? "",
    secondaryTitles: [],
    contentRating: ContentRating.EVERYONE,
    contentType: "comic",
    status: metaTable["Status"] ?? undefined,
    artist: metaTable["Artist"] ?? undefined,
    author: metaTable["Author"] ?? undefined,
    // bannerUrl?: string,
    // rating?: number,
    tagGroups: [genreObj],
    // artworkUrls?: string[],
    additionalInfo: slug == "" ? { slug } : undefined,
    shareUrl: $('meta[property="og:url"]').attr("content")?.trim() ?? "",
  };
};

export const parseChapterListParams = (page: string): Record<string, string> => {
  const $ = cheerio.load(page);
  const list = $("#chapters-list");
  const uid = list.attr("data-series-uid");
  const slug = list.attr("data-series-slug");
  if (!uid || !slug) throw new Error("Could not find chapter list information");
  return { series_uid: uid, series_slug: slug };
};

export const parseMangaChapters = (page: string, sourceManga: SourceManga): Chapter[] => {
  let chaps: Chapter[] = [];
  const $ = cheerio.load(page);

  const chaptersElems = $("a.chapter-row");
  chaptersElems.each((i: number) => {
    const el = chaptersElems.eq(i);

    if (el.attr("data-ch-locked") === "1") return;
    const chapterId = el.attr("href")?.replace(/^\/+|\/+$/g, "");
    const number = el.attr("data-ch-label")?.match(/\bchapter\s+(\d+(?:\.\d+)?)/i)?.[1];
    if (!chapterId || !number) return;
    const timestamp = Number(el.attr("data-ch-date"));

    chaps.push({
      volume: 0,
      chapNum: Number(number),
      chapterId,
      publishDate: timestamp > 0 ? new Date(timestamp * 1000) : undefined,
      sourceManga,
      langCode: "en",
    });
  });

  return chaps;
};

export const parseChapterPages = (page: string, chapter: Chapter): ChapterDetails => {
  const $ = cheerio.load(page);

  let pages: string[] = [];
  const pageElems = $("img.reader-page");
  pageElems.each((i: number) => {
    const src = pageElems.eq(i).attr("src");
    if (src) pages.push(src);
  });

  return {
    id: chapter.chapterId,
    mangaId: chapter.sourceManga.mangaId,
    type: "images",
    pages: pages,
  };
};

const parseHomeSlider = (page: string, heading: string) => {
  const $ = cheerio.load(page);
  const section = $("section")
    .filter((_, el) => $("h2", el).first().text().trim() === heading)
    .first();
  return section
    .find("a[data-slide-card]")
    .map((_, el) => {
      const link = $(el);
      const img = link.find("img").first();
      return {
        mangaId: (link.attr("href") ?? "").replace(/^\/+|\/+$/g, ""),
        title: img.attr("alt") ?? "",
        imageUrl: img.attr("data-src") ?? img.attr("src") ?? "",
      };
    })
    .get();
};

export const parseHomePageFeatured = (
  page: string,
  _section?: DiscoverSection,
): PagedResults<DiscoverSectionItem> => ({
  items: parseHomeSlider(page, "Featured Series").map((item) => ({
    ...item,
    type: "featuredCarouselItem",
  })),
});

export const parseHomePageTrending = (
  page: string,
  _section?: DiscoverSection,
): PagedResults<DiscoverSectionItem> => ({
  items: parseHomeSlider(page, "Trending Now").map((item) => ({
    ...item,
    type: "prominentCarouselItem",
  })),
});

export const parseLatest = (
  page: string,
  _section?: DiscoverSection,
): PagedResults<DiscoverSectionItem> => {
  const $ = cheerio.load(page);
  const items: DiscoverSectionItem[] = [];
  $("article.ru-card").each((_, el) => {
    const card = $(el);
    const chapter = card.find("a.ru-row").not('[data-ch-locked="1"]').first();
    const chapterId = chapter.attr("href")?.replace(/^\/+|\/+$/g, "");
    const mangaId = card
      .find("a.ru-cover")
      .attr("href")
      ?.replace(/^\/+|\/+$/g, "");
    if (!chapterId || !mangaId) return;
    const date = chapter.find("time").attr("datetime");
    items.push({
      type: "chapterUpdatesCarouselItem",
      mangaId,
      chapterId,
      imageUrl: card.find("a.ru-cover img").attr("data-src") ?? "",
      title: card.find(".ru-title").text().trim(),
      subtitle: chapter.find(".ru-ch").text().trim(),
      publishDate: date ? new Date(date) : undefined,
    });
  });
  return { items };
};
export const parseCategoriesForHomepage = (
  catId: string,
  targetsCat: Record<string, string | string[]>[],
  triState = false,
): PagedResults<DiscoverSectionItem> => {
  let items: DiscoverSectionItem[] = [];
  targetsCat.forEach((target: Record<string, string | string[]>) => {
    const targets = Array.isArray(target.id) ? target.id : [target.id];
    const metadataValue = triState
      ? Object.fromEntries(targets.map((id) => [id, "included" as const]))
      : targets;

    const sq: SearchQuery<SearchMetadata> = {
      title: "",
      metadata: {
        [catId]: metadataValue,
        genresMode: "or",
      } as SearchMetadata,
    };

    items.push({
      type: "genresCarouselItem",
      name: target.title,
      searchQuery: sq,
    } as DiscoverSectionItem);
  });

  return { items };
};
