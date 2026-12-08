import { type } from "arktype";
import { remarkNpm } from "fumadocs-core/mdx-plugins";
import {
  defineCollections,
  defineConfig,
  defineDocs,
} from "fumadocs-mdx/config";

import { codeSnippetTransformers } from "./plugins/code-snippets";
import { blogAuthors } from "./src/lib/blog-authors";

export const blogPosts = defineCollections({
  type: "doc",
  dir: "content/blog",
  schema: type({
    title: "string",
    description: "string",
    date: "string",
    author: type.enumerated(...Object.keys(blogAuthors)),
    "image?": "string",
  }),
});

export const docs = defineDocs({
  dir: "content/docs",
  docs: {
    postprocess: {
      includeProcessedMarkdown: true,
    },
    // Every page states what it is for in one sentence and has a sidebar icon.
    schema: type({
      title: "string > 0",
      description: "string > 0",
      icon: "string > 0",
      "version?": "string",
      // Reachable by URL, but left out of navigation, search and llms.txt.
      "unlisted?": "boolean",
    }),
  },
});

const convert = (cmd: string, pm: string): string => {
  // Convert each line independently to handle multi-line code blocks
  const lines = cmd.split(/\r?\n/);

  const convertLine = (line: string): string => {
    const isInstall = line.includes("install") || line.includes("add");

    if (pm === "npm") return line;

    if (/^\s*npm install\s*$/.test(line)) {
      return line.replace("npm install", `${pm} install`);
    }

    line = line.replace(/\bnpm run\b/, `${pm} run`);

    if (pm === "pnpm") {
      // npx -> pnpm (drop -y/--yes)
      line = line.replace(/^(\s*)npx\s+(?:-y\s+|--yes\s+)?/i, "$1pnpm ");
      if (isInstall) {
        line = line
          .replace("npm install", "pnpm add")
          .replace(" --save-dev", " -D");
      }
      return line;
    }

    if (pm === "yarn") {
      // npx -> yarn (drop -y/--yes)
      line = line.replace(/^(\s*)npx\s+(?:-y\s+|--yes\s+)?/i, "$1yarn ");
      if (isInstall) {
        line = line
          .replace("npm install", "yarn add")
          .replace(" --save-dev", " -D");
      }
      return line;
    }

    return line;
  };

  return lines.map(convertLine).join("\n");
};

export default defineConfig({
  mdxOptions: {
    rehypeCodeOptions: {
      themes: { light: "github-light", dark: "github-dark" },
      transformers: codeSnippetTransformers,
    },
    remarkPlugins: [
      [
        remarkNpm,
        {
          persist: {
            id: "package-manager",
          },
          packageManagers: [
            { command: (cmd: string) => convert(cmd, "npm"), name: "npm" },
            { command: (cmd: string) => convert(cmd, "pnpm"), name: "pnpm" },
            { command: (cmd: string) => convert(cmd, "yarn"), name: "yarn" },
          ],
        },
      ],
    ],
  },
});
