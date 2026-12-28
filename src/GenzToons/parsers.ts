/* SPDX-License-Identifier: GPL-3.0-or-later */
/* Copyright © 2025 Inkdex */

import {
  ContentRating,
  parseURL,
  type DiscoverSectionItem,
  type MangaInfo,
  type Tag,
} from "@paperback/types";
import * as cheerio from "cheerio";

import { getIncludeNovels } from "./forms";
import {
  MATURE_TAGS,
  type ChapterResponse,
  type Filters,
  type ParsedChapter,
  type SearchItem,
  type SearchResponse,
} from "./models";

function contentRating(tags: string[]): ContentRating {
  if (tags.includes("adult")) return ContentRating.ADULT;
  return tags.some((tag) => MATURE_TAGS.includes(tag))
    ? ContentRating.MATURE
    : ContentRating.EVERYONE;
}

function slug(href: string | undefined) {
  const id = href?.trim().replace(/^\/+|\/+$/g, "");
  if (!id || /[/?#]/.test(id)) throw new Error("Missing or invalid series or chapter link");
  return id;
}

function title(value: string | undefined) {
  const text = value?.trim();
  if (!text) throw new Error("No title found for series");
  return text;
}

export function parseFilters(body: string): Filters {
  const $ = cheerio.load(body);
  const filters: Filters = { genres: [], types: [], status: [] };
  for (const [key, selector, param] of [
    ["genres", "genres", "tag[]"],
    ["types", "type", "type"],
    ["status", "status", "status"],
  ] as const) {
    $("#fsel-" + selector + " a[href]").each((_, el) => {
      const value = parseURL($(el).attr("href") ?? "").queryItems?.[param];
      if (typeof value === "string" && value)
        filters[key].push({ id: encodeURIComponent(value), title: title($(el).text()) });
    });
    if (!filters[key].length) throw new Error(`No ${key} filters found on browse page`);
  }
  const includeNovels = getIncludeNovels();
  if (!includeNovels) filters.types = filters.types.filter((tag) => tag.id !== "novel");
  filters.genres = filters.genres.filter(
    ({ id }) =>
      (id !== "novel" || includeNovels) &&
      !(Application.filterMatureTitles && MATURE_TAGS.includes(id)) &&
      !(Application.filterAdultTitles && id === "adult"),
  );
  return filters;
}

export function parseSearchResults(body: string) {
  const response = JSON.parse(body) as SearchResponse;
  if (typeof response?.html !== "string" || typeof response.has_more !== "boolean")
    throw new Error("Invalid search response");
  const $ = cheerio.load(response.html);
  const items: SearchItem[] = [];
  $("a").each((_, el) => {
    const card = $(el);
    const format = card.attr("data-type");
    const status = card.attr("data-status");
    if (!format || !status) throw new Error("Missing series format or status in search results");
    const img = card.find("img").first();
    const rating = contentRating(
      card
        .find("span.rounded-full")
        .map((_, el) => $(el).text().trim().toLowerCase())
        .get(),
    );
    items.push({
      ...(rating !== ContentRating.EVERYONE ? { contentRating: rating } : {}),
      mangaId: slug(card.attr("href")),
      title: title(card.find("h2").text()),
      imageUrl: img.attr("data-src") ?? img.attr("src") ?? "",
      format,
      status,
    });
  });
  if (!items.length && (response.html.trim() || response.has_more))
    throw new Error("No series cards found in search response");
  return { items, hasNextPage: response.has_more };
}

export function parseHomepage(body: string) {
  const $ = cheerio.load(body);
  const sliders = { featured: [] as DiscoverSectionItem[], trending: [] as DiscoverSectionItem[] };
  for (const [key, heading, type] of [
    ["featured", "Featured Series", "featuredCarouselItem"],
    ["trending", "Trending Now", "prominentCarouselItem"],
  ] as const) {
    const section = $("section")
      .filter((_, el) => $(el).find("h2").first().text().trim() === heading)
      .first();
    section.find("a[data-slide-card]").each((_, el) => {
      const img = $(el).find("img").first();
      sliders[key].push({
        type,
        mangaId: slug($(el).attr("href")),
        title: title(img.attr("alt")),
        imageUrl: img.attr("data-src") ?? img.attr("src") ?? "",
      });
    });
    if (!sliders[key].length) throw new Error(`No series found in ${heading}`);
  }
  return sliders;
}

export function parseLatest(body: string) {
  const $ = cheerio.load(body);
  const items: DiscoverSectionItem[] = [];
  const section = $("#recent-updated-section");
  section.find("article.ru-card").each((_, el) => {
    const card = $(el);
    const rows = card.find("a.ru-row");
    if (!rows.length) throw new Error("No chapter links found in latest update");
    const chapter = rows.not('[data-ch-locked="1"]').first();
    if (!chapter.length) return;
    const date = chapter.find("time").attr("datetime");
    items.push({
      type: "chapterUpdatesCarouselItem",
      mangaId: slug(card.find("a.ru-cover").attr("href")),
      chapterId: slug(chapter.attr("href")),
      title: title(card.find(".ru-title").text()),
      subtitle: chapter.find(".ru-ch").text().trim(),
      imageUrl: card.find("a.ru-cover img").attr("data-src") ?? "",
      publishDate: date ? new Date(date) : undefined,
    });
  });
  if (!section.find("article.ru-card").length) throw new Error("No recent updates section found");
  return {
    items,
    hasNextPage: section.find('[aria-label="Next page of Recently Updated"][hx-get]').length > 0,
  };
}

export function parseMangaDetails(body: string): MangaInfo {
  const $ = cheerio.load(body);
  const heading = $("h1").first();
  const details: Record<string, string> = {};
  $("span,div.text-xs").each((_, el) => {
    const label = $(el);
    if (label.children().length) return;
    const name = label.text().trim();
    if (name === "Author" || name === "Artist") details[name] = label.parent().next().text().trim();
    if (name === "Type" || name === "Status") details[name] = label.next().text().trim();
  });
  const tags: Tag[] = [];
  heading
    .parent()
    .parent()
    .find("a[href]")
    .each((_, el) => {
      const value = parseURL($(el).attr("href") ?? "").queryItems?.["tag[]"];
      if (typeof value === "string" && value)
        tags.push({ id: encodeURIComponent(value), title: title($(el).text()) });
    });
  const alt = heading.next("p[title]").text().trim();
  return {
    primaryTitle: title(heading.text()),
    secondaryTitles: alt ? [alt] : [],
    thumbnailUrl: $('meta[property="og:image"]').attr("content")?.trim() ?? "",
    synopsis:
      $("#series-desc").text().trim() ||
      $('meta[property="og:description"]').attr("content")?.trim() ||
      "",
    contentRating: contentRating(tags.map((tag) => tag.id)),
    contentType: details.Type?.toLowerCase() === "novel" ? "novel" : "comic",
    status: details.Status || undefined,
    author: details.Author || undefined,
    artist: details.Artist || undefined,
    tagGroups: tags.length ? [{ id: "genre", title: "Genres", tags }] : undefined,
    shareUrl: $('meta[property="og:url"]').attr("content")?.trim(),
  };
}

export function parseChapterListParams(body: string) {
  const list = cheerio.load(body)("#chapters-list");
  const uid = list.attr("data-series-uid");
  const seriesSlug = list.attr("data-series-slug");
  if (!uid || !seriesSlug) throw new Error("Could not find chapter list information");
  return { series_uid: uid, series_slug: seriesSlug };
}

export function parseChapters(body: string): ParsedChapter[] {
  const response = JSON.parse(body) as ChapterResponse;
  if (response?.success !== true || typeof response.rows_html !== "string")
    throw new Error("Failed to load the chapter list");
  const $ = cheerio.load(response.rows_html);
  const rows = $("a.chapter-row");
  if (rows.length !== response.chapter_count)
    throw new Error("Chapter list does not match the reported chapter count");

  const chapters: ParsedChapter[] = [];
  rows.not('[data-ch-locked="1"]').each((_, el) => {
    const row = $(el);
    const chapterId = slug(row.attr("href"));
    // The full label can contain typos even when the grid title is correct.
    const label = row.attr("data-ch-label") ?? "";
    const number =
      (label + " " + row.find(".ch-title-grid").text()).match(
        /\bchapter\s+(\d+(?:\.\d+)?)/i,
      )?.[1] ?? chapterId.match(/-chapter-(\d+(?:\.\d+)?)$/i)?.[1];
    if (!number) throw new Error(`No chapter number found for ${chapterId}`);
    const timestamp = Number(row.attr("data-ch-date"));
    chapters.push({
      chapterId,
      chapNum: Number(number),
      langCode: "en",
      publishDate: timestamp > 0 ? new Date(timestamp * 1000) : undefined,
    });
  });
  return chapters;
}

export function parseChapterDetails(body: string) {
  const $ = cheerio.load(body);
  const pages: string[] = [];
  $("img.reader-page").each((_, el) => {
    const src = $(el).attr("src")?.trim();
    if (!src) throw new Error("Missing chapter page image URL");
    pages.push(src);
  });
  if (pages.length) return { type: "images" as const, pages };
  const prose = $(".reader-note .prose-note");
  if (prose.text().trim()) {
    const html = prose
      .map((_, el) => $(el).html())
      .get()
      .join("\n");
    return { type: "html" as const, html };
  }
  if ($("main").text().includes("This Chapter is locked"))
    throw new Error("This chapter is locked on Genz Toon");
  throw new Error("No readable chapter pages found");
}
