/* SPDX-License-Identifier: GPL-3.0-or-later */
/* Copyright © 2025 Inkdex */

import {
  AdvancedSearchForm,
  Form,
  Section,
  SelectSection,
  ToggleRow,
  TriStateSelectRow,
  closureSelector,
} from "@paperback/types";

import type { Filters, SearchMetadata } from "./models";

export function getIncludeNovels(): boolean {
  return (Application.getState("includeNovels") as boolean | undefined) ?? true;
}

export function setIncludeNovels(value: boolean): void {
  Application.setState(value, "includeNovels");
}

// TODO: Add "Show locked chapters" once login and chapter access are supported.
export class SettingsForm extends Form {
  override getSections() {
    return [
      Section("content", [
        ToggleRow("includeNovels", {
          title: "Include novels",
          value: getIncludeNovels(),
          onValueChange: closureSelector(this, "includeNovels", async (value) => {
            setIncludeNovels(value);
            this.reloadForm();
          }),
        }),
      ]),
    ];
  }
}

export class GenzToonAdvancedSearchForm extends AdvancedSearchForm {
  private readonly filters: Filters;
  private genres: Record<string, "included" | "excluded">;
  private readonly mode: ("or" | "and")[];
  private readonly types: string[];
  private readonly status: string[];

  constructor(filters: Filters, metadata: SearchMetadata = {}) {
    super();
    this.filters = filters;
    this.genres = Object.fromEntries(
      Object.entries(metadata.genres ?? {}).filter(([id]) =>
        filters.genres.some((tag) => tag.id === id),
      ),
    );
    this.mode = [metadata.genresMode ?? "or"];
    this.types = filters.types
      .filter((tag) => metadata.types?.includes(tag.id))
      .map((tag) => tag.id);
    this.status = filters.status
      .filter((tag) => metadata.status?.includes(tag.id))
      .map((tag) => tag.id);
  }

  override getSections() {
    return [
      Section("genres", [
        TriStateSelectRow("genres", {
          title: "Genres",
          layout: "flow",
          value: this.genres,
          items: this.filters.genres,
          allowExclusion: true,
          allowEmptySelection: true,
          onValueChange: closureSelector(this, "genres", async (value) => {
            this.genres = value;
          }),
        }),
      ]),
      SelectSection(this, {
        id: "genresMode",
        header: "Match included genres",
        layout: "flow",
        value: this.mode,
        items: [
          { id: "and", title: "All" },
          { id: "or", title: "Any" },
        ],
        minItemCount: 1,
        maxItemCount: 1,
      }),
      SelectSection(this, {
        id: "types",
        header: "Formats",
        layout: "flow",
        value: this.types,
        items: this.filters.types,
        minItemCount: 0,
        maxItemCount: this.filters.types.length,
      }),
      SelectSection(this, {
        id: "status",
        header: "Status",
        layout: "flow",
        value: this.status,
        items: this.filters.status,
        minItemCount: 0,
        maxItemCount: this.filters.status.length,
      }),
    ];
  }

  override getSearchQueryMetadata(): SearchMetadata {
    return {
      genres: this.genres,
      genresMode: this.mode[0],
      types: this.types,
      status: this.status,
    };
  }
}
