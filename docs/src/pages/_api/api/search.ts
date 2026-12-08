import type { StructuredData } from "fumadocs-core/mdx-plugins";
import { createFromSource } from "fumadocs-core/search/server";

import { source } from "@/lib/source";

// Unlisted pages stay reachable by URL but out of search.
const listedSource = {
  ...source,
  getPages: (language?: string) =>
    source.getPages(language).filter((page) => page.data.unlisted !== true),
};

export const { staticGET: GET } = createFromSource(listedSource, {
  async buildIndex(page) {
    const sourceData = page.data.structuredData;
    const structuredData = (
      typeof sourceData === "function" ? await sourceData() : sourceData
    ) as StructuredData | undefined;

    if (!structuredData) {
      throw new Error(`Cannot index documentation page: ${page.path}`);
    }

    return {
      title: page.data.title ?? page.path,
      description: page.data.description,
      url: page.url,
      id: page.url,
      structuredData,
      tag:
        page.slugs[0] === "v1.0" || page.slugs[0] === "v0"
          ? page.slugs[0]
          : "latest",
    };
  },
});

export const getConfig = async () => {
  return {
    render: "static" as const,
  };
};
