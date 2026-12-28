/* SPDX-License-Identifier: GPL-3.0-or-later */
/* Copyright © 2025 Inkdex */

import {
  ContentRating,
  DiscoverSectionType,
  URL,
  type AdvancedSearchForm,
  type Chapter,
  type ChapterDetails,
  type Cookie,
  type DiscoverSection,
  type DiscoverSectionItem,
  type ExtensionImpl,
  type Form,
  type PagedResults,
  type Request,
  type SearchQuery,
  type SearchResultItem,
  type SourceManga,
} from "@paperback/types";

import { GenzToonAdvancedSearchForm, getIncludeNovels, SettingsForm } from "./forms";
import {
  DOMAIN,
  MATURE_TAGS,
  type DiscoverPage,
  type SearchMetadata,
  type SearchPage,
} from "./models";
import { cookieStorageInterceptor, mainInterceptor, makeRequest, rateLimiter } from "./network";
import {
  parseChapterDetails,
  parseChapterListParams,
  parseChapters,
  parseFilters,
  parseHomepage,
  parseLatest,
  parseMangaDetails,
  parseSearchResults,
} from "./parsers";
import type config from "./pbconfig";

class GenzToon implements ExtensionImpl<typeof config> {
  async initialise(): Promise<void> {
    rateLimiter.registerInterceptor();
    cookieStorageInterceptor.registerInterceptor();
    mainInterceptor.registerInterceptor();
  }

  async getSettingsForm(): Promise<Form> {
    return new SettingsForm();
  }

  async getDiscoverSections(): Promise<DiscoverSection[]> {
    return [
      { id: "featured", title: "Featured", type: DiscoverSectionType.featured },
      { id: "collections", title: "Collections", type: DiscoverSectionType.genres },
      { id: "latest", title: "Latest", type: DiscoverSectionType.chapterUpdates },
      { id: "trending", title: "Trending", type: DiscoverSectionType.prominentCarousel },
      { id: "types", title: "Formats", type: DiscoverSectionType.genres },
      { id: "status", title: "Status", type: DiscoverSectionType.genres },
    ];
  }

  async getDiscoverSectionItems(
    section: DiscoverSection,
    metadata?: DiscoverPage,
  ): Promise<PagedResults<DiscoverSectionItem>> {
    const id = section.id;
    if (id === "featured" || id === "trending" || id === "latest") {
      const page = metadata?.page ?? 1;
      const url =
        id === "latest" ? `${DOMAIN}/?_ajax=recent-chapters&type=comic&page=${page}` : DOMAIN + "/";
      const body = await makeRequest({ url, method: "GET" });
      const { items, hasNextPage } =
        id === "latest"
          ? parseLatest(body)
          : { items: parseHomepage(body)[id], hasNextPage: false };
      const includeNovels = getIncludeNovels();
      // Discover cards don't carry a complete genre list.
      const hidden = new Set<string>();
      if (Application.filterMatureTitles) {
        for (const tag of MATURE_TAGS) {
          let offset = 0;
          while (true) {
            const response = await makeRequest({
              url: `${DOMAIN}/?_ajax=search&tag%5B%5D=${tag}&offset=${offset}`,
              method: "GET",
            });
            const batch = parseSearchResults(response);
            for (const item of batch.items) hidden.add(item.mangaId);
            if (!batch.hasNextPage) break;
            offset += batch.items.length;
          }
        }
      }
      return {
        items: items.filter(
          (item) =>
            "mangaId" in item &&
            !hidden.has(item.mangaId) &&
            (includeNovels || !(item.mangaId.endsWith("-novel") || /\[novel\]$/i.test(item.title))),
        ),
        metadata: hasNextPage ? { page: page + 1 } : undefined,
      };
    }
    if (id === "collections" || id === "types" || id === "status") {
      const body = await makeRequest({ url: DOMAIN + "/?browse=1", method: "GET" });
      const filters = parseFilters(body);
      const key = id === "collections" ? "genres" : id;
      return {
        items: filters[key].map((tag) => ({
          type: "genresCarouselItem",
          name: tag.title,
          searchQuery: {
            title: "",
            metadata: key === "genres" ? { genres: { [tag.id]: "included" } } : { [key]: [tag.id] },
          },
        })),
      };
    }
    throw new Error(`Unknown discover section: ${id}`);
  }

  async getAdvancedSearchForm(query: SearchQuery<SearchMetadata>): Promise<AdvancedSearchForm> {
    const body = await makeRequest({ url: DOMAIN + "/?browse=1", method: "GET" });
    return new GenzToonAdvancedSearchForm(parseFilters(body), query.metadata);
  }

  async getSearchResults(
    query: SearchQuery<SearchMetadata>,
    metadata?: SearchPage,
  ): Promise<PagedResults<SearchResultItem>> {
    const { genres = {}, genresMode, types = [], status = [] } = query.metadata ?? {};
    const includeNovels = getIncludeNovels();
    if (!includeNovels && types.length === 1 && types[0] === "novel") return { items: [] };
    const included: string[] = [];
    const excluded: string[] = [];
    for (const [id, state] of Object.entries(genres)) {
      (state === "included" ? included : excluded).push(decodeURIComponent(id));
    }
    if (Application.filterMatureTitles) {
      for (const tag of MATURE_TAGS) if (!excluded.includes(tag)) excluded.push(tag);
    }
    const url = new URL(DOMAIN + "/");
    url.setQueryItem("_ajax", "search");
    if (query.title?.trim()) url.setQueryItem("q", query.title.trim());
    if (types.length === 1 && types[0]) url.setQueryItem("type", types[0]);
    if (status.length === 1 && status[0]) url.setQueryItem("status", status[0]);

    // Repeated tags mean AND. For Any, exclude earlier groups to avoid duplicates.
    const groups =
      genresMode === "and" || included.length < 2 ? [included] : included.map((tag) => [tag]);
    let exclusionOffsets = [...(metadata?.exclusionOffsets ?? [])];
    let group = metadata?.group ?? 0;
    let offset = metadata?.offset ?? 0;
    while (group < groups.length) {
      const tags = groups[group] ?? [];
      url.setQueryItem("tag[]", tags);
      url.setQueryItem("offset", String(offset));
      const body = await makeRequest({ url: url.toString(), method: "GET" });
      const batch = parseSearchResults(body);
      const blocked = new Set<string>();
      const ids = new Set(batch.items.map((item) => item.mangaId));
      for (const [index, genre] of [...excluded, ...included.slice(0, group)].entries()) {
        const cursor = exclusionOffsets[index];
        if (cursor === null || !ids.size) continue;

        // Each intersection is an ordered subset with the same page size. Only
        // consume matches on this page; later matches belong to the next request.
        url.setQueryItem("tag[]", [...tags, genre]);
        url.setQueryItem("offset", String(cursor ?? 0));
        const response = await makeRequest({ url: url.toString(), method: "GET" });
        const matches = parseSearchResults(response);
        let consumed = 0;
        for (const item of matches.items) {
          if (!ids.has(item.mangaId)) continue;
          blocked.add(item.mangaId);
          consumed++;
        }
        exclusionOffsets[index] =
          !matches.hasNextPage && consumed === matches.items.length
            ? null
            : (cursor ?? 0) + consumed;
      }
      const items: SearchResultItem[] = [];
      for (const { format, status: itemStatus, ...item } of batch.items) {
        if (blocked.has(item.mangaId)) continue;
        if (!includeNovels && format === "novel") continue;
        if (Application.filterAdultTitles && item.contentRating === ContentRating.ADULT) continue;
        if (Application.filterMatureTitles && item.contentRating === ContentRating.MATURE) continue;
        if (types.length && !types.includes(format)) continue;
        if (status.length && !status.includes(itemStatus)) continue;
        items.push(item);
      }
      if (batch.hasNextPage) offset += batch.items.length;
      else {
        group++;
        offset = 0;
        exclusionOffsets = [];
      }
      if (items.length) {
        return {
          items,
          metadata:
            group < groups.length
              ? {
                  offset,
                  ...(groups.length > 1 ? { group } : {}),
                  ...(exclusionOffsets.length ? { exclusionOffsets } : {}),
                }
              : undefined,
        };
      }
    }
    return { items: [] };
  }

  async getMangaDetails(mangaId: string): Promise<SourceManga> {
    const body = await makeRequest({
      url: `${DOMAIN}/${encodeURIComponent(mangaId)}`,
      method: "GET",
    });
    return { mangaId, mangaInfo: parseMangaDetails(body) };
  }

  async getChapters(sourceManga: SourceManga): Promise<Chapter[]> {
    const body = await makeRequest({
      url: `${DOMAIN}/${encodeURIComponent(sourceManga.mangaId)}`,
      method: "GET",
    });
    const url = new URL(DOMAIN + "/").setQueryItems({
      _chapters_html: "1",
      ...parseChapterListParams(body),
    });
    const chapters = await makeRequest({ url: url.toString(), method: "GET" });
    return parseChapters(chapters).map((chapter) => ({ ...chapter, sourceManga }));
  }

  async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
    const body = await makeRequest({
      url: `${DOMAIN}/${encodeURIComponent(chapter.chapterId)}`,
      method: "GET",
    });
    return {
      id: chapter.chapterId,
      mangaId: chapter.sourceManga.mangaId,
      ...parseChapterDetails(body),
    };
  }

  async cloudflareBypassCompleted(_request: Request, cookies: Cookie[]): Promise<void> {
    for (const cookie of cookies) cookieStorageInterceptor.setCookie(cookie);
  }
}

// Keep the published extension ID for existing libraries.
export const GenzToons = new GenzToon();
