/* SPDX-License-Identifier: GPL-3.0-or-later */
/* Copyright © 2025 Inkdex */

import type { Chapter, Tag, SearchResultItem } from "@paperback/types";

export const DOMAIN = "https://genztoons.net";
export const MATURE_TAGS = ["mature", "ecchi"];
export type SearchMetadata = {
  genres?: Record<string, "included" | "excluded">;
  genresMode?: "or" | "and";
  types?: string[];
  status?: string[];
};
export type Filters = { genres: Tag[]; types: Tag[]; status: Tag[] };
export type SearchPage = { offset: number; group?: number; exclusionOffsets?: (number | null)[] };
export type DiscoverPage = { page: number };
export type SearchResponse = { html: string; has_more: boolean };
export type SearchItem = SearchResultItem & { format: string; status: string };
export type ChapterResponse = { success: boolean; rows_html: string; chapter_count: number };
export type ParsedChapter = Omit<Chapter, "sourceManga">;
