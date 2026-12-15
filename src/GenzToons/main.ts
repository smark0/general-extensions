/* SPDX-License-Identifier: GPL-3.0-or-later */
/* Copyright © 2025 Inkdex */

// TODO:
// - Fix exclude search
// - Add additional info to the title view
// - Make getChapterDetails only return new chapters
// - Add content settings support to search

import {
  BasicRateLimiter,
  CookieStorageInterceptor,
  DiscoverSectionType,
  type AdvancedSearchForm,
  type Chapter,
  type ChapterDetails,
  type Cookie,
  type DiscoverSection,
  type DiscoverSectionItem,
  type ExtensionImpl,
  type Form,
  type PagedResults,
  type SearchQuery,
  type SearchResultItem,
  type SortingOption,
  type SourceManga,
  type Request,
} from "@paperback/types";

// Extension forms file
import { GenzToonsAdvancedSearchForm, SettingsForm } from "./forms";
import type {
  GenzToonsSearchResultItem,
  Metadata,
  SearchMetadata,
  WebsiteCategory,
} from "./models";
// Extension network file
import { fetchText, MainInterceptor, makeUrl } from "./network";
import {
  filterSearchResults,
  parseCategoriesForHomepage,
  parseChapterPages,
  parseHomePageFeatured,
  parseHomePageTrending,
  parseLatest,
  parseMangaChapters,
  parseMangaDetail,
  parseChapterListParams,
  parseSearch,
  parseSelectorsSearch,
} from "./parser";
import type GenzToonsConfig from "./pbconfig";

const CANDIDATES_CACHE_TTL = 5 * 60 * 1000;
// Main extension class
export class GenzToonsExtension implements ExtensionImpl<typeof GenzToonsConfig> {
  // Implementation of the main rate limiter
  mainRateLimiter = new BasicRateLimiter("main", {
    numberOfRequests: 20,
    bufferInterval: 5,
    ignoreImages: true,
  });

  // Implementation of the main interceptor

  // Remembers the `cf_clearance` cookie after a Cloudflare challenge is solved.
  cookieStorageInterceptor = new CookieStorageInterceptor({ storage: "stateManager" });
  mainInterceptor = new MainInterceptor("main");

  // Method from the Extension interface which we implement, initializes the rate limiter, interceptor, discover sections and search filters
  async initialise(): Promise<void> {
    this.mainRateLimiter.registerInterceptor();
    this.cookieStorageInterceptor.registerInterceptor();
    this.mainInterceptor.registerInterceptor();
  }

  private searchCandidateCache: {
    data: {
      candidates: GenzToonsSearchResultItem[];
      categories: Record<"genre" | "type" | "status", WebsiteCategory>;
    };
    timestamp: number;
  } | null = null;

  private isSearchCacheValid(): boolean {
    return (
      !!this.searchCandidateCache &&
      Date.now() - this.searchCandidateCache.timestamp < CANDIDATES_CACHE_TTL
    );
  }

  private async ensureSearchCandidateCache() {
    if (!this.isSearchCacheValid()) {
      const page = await fetchText(makeUrl([], { browse: "1" }));
      const candidates = await this.fetchBrowseCandidates(page);
      this.searchCandidateCache = {
        timestamp: Date.now(),
        data: {
          candidates,
          categories: parseSelectorsSearch(page),
        },
      };
    }
  }

  private async fetchBrowseCandidates(
    firstPage: string,
    genre?: string,
  ): Promise<GenzToonsSearchResultItem[]> {
    const candidates = parseSearch(firstPage);
    if (candidates.length < 40) return candidates;
    let offset = candidates.length;
    while (true) {
      const query: Record<string, string> = { _ajax: "search", offset: String(offset) };
      if (genre) query["tag[]"] = genre;
      const response = JSON.parse(await fetchText(makeUrl([], query))) as {
        html: string;
        has_more: boolean;
        next_offset?: number;
      };
      if (typeof response.html !== "string") throw new Error("Failed to load browse results");
      const batch = parseSearch(response.html);
      candidates.push(...batch);
      if (!response.has_more) break;
      const next = response.next_offset ?? offset + batch.length;
      if (next <= offset) throw new Error("Browse pagination did not advance");
      offset = next;
    }
    return candidates;
  }

  private homepageCache: {
    data: { page: string };
    timestamp: number;
  } | null = null;

  private isHomepageCacheValid(): boolean {
    return !!this.homepageCache && Date.now() - this.homepageCache.timestamp < CANDIDATES_CACHE_TTL;
  }

  private async ensureHomepageCache() {
    if (!this.isHomepageCacheValid()) {
      const page = await fetchText(makeUrl([]));
      this.homepageCache = {
        timestamp: Date.now(),
        data: {
          page,
        },
      };
    }
  }

  // Implements the settings form, check SettingsForm.ts for more info
  async getSettingsForm(): Promise<Form> {
    return new SettingsForm();
  }

  async getDiscoverSections(): Promise<DiscoverSection[]> {
    return [
      {
        id: "featured",
        title: "Featured",
        type: DiscoverSectionType.featured,
      },
      {
        id: "collections",
        title: "Collections",
        type: DiscoverSectionType.genres,
      },
      {
        id: "latest",
        title: "Latest",
        type: DiscoverSectionType.chapterUpdates,
      },
      {
        id: "trending",
        title: "Trending",
        type: DiscoverSectionType.prominentCarousel,
      },
      {
        id: "types",
        title: "Formats",
        type: DiscoverSectionType.genres,
      },
      {
        id: "status",
        title: "Status",
        type: DiscoverSectionType.genres,
      },
    ];
  }

  // Populates both the discover sections
  async getDiscoverSectionItems(
    section: DiscoverSection,
    _metadata?: Metadata,
  ): Promise<PagedResults<DiscoverSectionItem>> {
    switch (section.id) {
      case "featured":
        await this.ensureHomepageCache();
        return parseHomePageFeatured(this.homepageCache!.data.page, section);
      case "collections":
        const targetCat: Record<string, string | string[]>[] = [
          { title: "Action", id: "action" },
          { title: "Drama", id: "drama" },
          { title: "Adventure", id: "adventure" },
          { title: "Fantasy", id: "fantasy" },
          { title: "Shounen", id: "shounen" },
          { title: "Comedy", id: "comedy" },
          { title: "Regression", id: "regression" },
          { title: "Reincarnation", id: "reincarnation" },
          { title: "Martial Arts", id: "martial%20arts" },
          { title: "Supernatural", id: "supernatural" },
          { title: "System", id: "system" },
          { title: "Isekai", id: "isekai" },
          { title: "Monsters", id: "monsters" },
          { title: "School Life", id: "school%20life" },
          { title: "Magic", id: "magic" },
          { title: "Slice of Life", id: "slice%20of%20life" },
          { title: "Sports", id: "sports" },
          { title: "Time Travel", id: "time%20travel" },
          { title: "Sci-Fi", id: "sci-fi" },
          { title: "Revenge", id: "revenge" },
          { title: "Historical", id: "historical" },
          { title: "Hunter", id: "hunter" },
          { title: "Romance & Shoujo", id: ["romance", "shoujo"] },
          { title: "Murim", id: "murim" },
          { title: "Delinquents", id: "delinquents" },
          { title: "Law", id: "law" },
          { title: "Seinen", id: "seinen" },
          { title: "Medical", id: "medical" },
          { title: "Gaming", id: "gaming" },
          { title: "Political", id: "political" },
          { title: "Thriller", id: "thriller" },
          { title: "Psychological", id: "psychological" },
          { title: "Crime", id: "crime" },
          { title: "Gang", id: "gang" },
          { title: "Mystery", id: "mystery" },
          { title: "Overpowered", id: "overpowered" },
          { title: "Demons", id: "demons" },
          { title: "Apocalypse", id: "apocalypse" },
          { title: "Cultivation", id: "cultivation" },
          { title: "Shojo", id: "shojo" },
        ];
        return parseCategoriesForHomepage("genres", targetCat, true);
      case "latest":
        await this.ensureHomepageCache();
        return parseLatest(this.homepageCache!.data.page, section);
      case "trending":
        await this.ensureHomepageCache();
        return parseHomePageTrending(this.homepageCache!.data.page, section);
      case "types":
        const targetCatType = [
          { id: "manhwa", title: "Manhwa" },
          { id: "manhua", title: "Manhua" },
          { id: "manga", title: "Manga" },
          { id: "mangatoon", title: "Mangatoon" },
          { id: "comic", title: "Comic" },
        ];
        return parseCategoriesForHomepage("types", targetCatType, false);
      case "status":
        const targetCatStatus = [
          { id: "ongoing", title: "Ongoing" },
          { id: "completed", title: "Completed" },
          { id: "dropped", title: "Dropped" },
          { id: "hiatus", title: "Hiatus" },
        ];
        return parseCategoriesForHomepage("status", targetCatStatus, false);
      default:
        break;
    }
    return {
      items: [],
    };
  }

  // Populates search filters in a form
  async getAdvancedSearchForm(query: SearchQuery<SearchMetadata>): Promise<AdvancedSearchForm> {
    await this.ensureSearchCandidateCache();
    if (!this.searchCandidateCache)
      throw new Error("no CandidateCache even after this.ensureSearchCandidateCache()");

    return new GenzToonsAdvancedSearchForm(query, this.searchCandidateCache.data.categories);
  }

  // Populates search
  async getSearchResults(
    query: SearchQuery<SearchMetadata>,
    _metadata?: Metadata,
    _sortingOption?: SortingOption,
  ): Promise<PagedResults<SearchResultItem>> {
    await this.ensureSearchCandidateCache();
    const genres = Object.keys(query.metadata?.genres ?? {});
    const matches = await Promise.all(
      genres.map(async (genre) => {
        const decoded = decodeURIComponent(genre);
        const page = await fetchText(makeUrl([], { browse: "1", "tag[]": decoded }));
        const items = await this.fetchBrowseCandidates(page, decoded);
        return new Set(items.map((item) => item.mangaId));
      }),
    );
    const parsed = this.searchCandidateCache!.data.candidates.map((item) => ({
      ...item,
      metadata: {
        ...item.metadata,
        tags: genres.filter((_, index) => matches[index].has(item.mangaId)),
      },
    }));
    return { items: filterSearchResults(parsed, query) };
  }

  // Populates the title details
  async getMangaDetails(mangaId: string): Promise<SourceManga> {
    const RAWPage = await fetchText(makeUrl(["series", mangaId]));

    return {
      mangaId,
      mangaInfo: parseMangaDetail(RAWPage),
    } as SourceManga;
  }

  // Populates the chapter list
  async getChapters(sourceManga: SourceManga, _sinceDate?: Date): Promise<Chapter[]> {
    const RAWPage = await fetchText(makeUrl(["series", sourceManga.mangaId]));
    const params = parseChapterListParams(RAWPage);
    const response = JSON.parse(
      await fetchText(makeUrl([], { _chapters_html: "1", ...params })),
    ) as {
      success: boolean;
      rows_html: string;
    };
    if (!response.success || typeof response.rows_html !== "string") {
      throw new Error("Failed to load the chapter list");
    }
    return parseMangaChapters(response.rows_html, sourceManga);
  }

  // Populates a chapter with images
  async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
    const RAWPage = await fetchText(makeUrl([chapter.chapterId]));
    return parseChapterPages(RAWPage, chapter);
    // throw new Error("No title with this id exists");
  }

  async cloudflareBypassCompleted(
    _request: Request,
    cookies: Cookie[],
    _localStorage: Record<string, string>,
  ): Promise<void> {
    for (const cookie of cookies) {
      if (
        cookie.name.startsWith("cf") ||
        cookie.name.startsWith("_cf") ||
        cookie.name.startsWith("__cf")
      ) {
        this.cookieStorageInterceptor.setCookie(cookie);
      }
    }
  }
}

export const GenzToons = new GenzToonsExtension();
