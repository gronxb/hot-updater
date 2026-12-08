import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { flattenTree } from "fumadocs-core/page-tree";
import { afterEach, describe, expect, it } from "vitest";

import { getLLMText } from "../src/lib/get-llm-text";
import { orderedPages, parseDocument, readDocumentation } from "./docs-content";
import { generateDocumentationFiles, llmsIndex } from "./llms-txt-plugin";
import { validateDocumentation } from "./validate-docs";

const temporaryDirectories: string[] = [];
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "hot-updater-docs-"));
  temporaryDirectories.push(dir);
  function write(path: string, content: string | object) {
    const target = join(dir, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(
      target,
      typeof content === "string" ? content : JSON.stringify(content),
    );
  }
  write("meta.json", { root: true, pages: ["start", "operate"] });
  write("start/meta.json", { title: "Start here", pages: ["../guides/start"] });
  write("operate/meta.json", {
    title: "Operate",
    pages: ["../guides/console-deployment"],
  });
  write(
    "guides/start.mdx",
    "---\ntitle: Start\n---\n## Verify\n\n[Console](/docs/guides/console-deployment#connect)\n",
  );
  write("guides/console-deployment/meta.json", {
    title: "Console hosting",
    pages: ["index", "zeta", "alpha"],
  });
  write(
    "guides/console-deployment/index.mdx",
    "---\ntitle: Console\n---\n## Connect\n",
  );
  write(
    "guides/console-deployment/zeta.mdx",
    "---\ntitle: Zeta\n---\n## Deploy\n",
  );
  write(
    "guides/console-deployment/alpha.mdx",
    "---\ntitle: Alpha\n---\n## Deploy\n",
  );
  return { dir, write };
}

afterEach(() => {
  for (const dir of temporaryDirectories.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

describe("agent documentation", () => {
  it("uses task metadata and canonical nested index URLs for every machine output", async () => {
    const { dir } = fixture();
    const documentation = readDocumentation(dir);
    expect(orderedPages(documentation).map((page) => page.url)).toEqual([
      "/docs/guides/start",
      "/docs/guides/console-deployment",
      "/docs/guides/console-deployment/zeta",
      "/docs/guides/console-deployment/alpha",
    ]);
    const output = join(dir, "output");
    await generateDocumentationFiles({
      baseUrl: "https://hot-updater.dev",
      contentDir: dir,
      outputDir: output,
    });
    const index = readFileSync(join(output, "llms.txt"), "utf8");
    expect(
      [...index.matchAll(/https:\/\/hot-updater.dev([^)]*)/g)].map(
        (match) => match[1],
      ),
    ).toEqual(orderedPages(documentation).map((page) => `${page.url}.md`));
    const canonical = readFileSync(
      join(output, "docs/guides/console-deployment.md"),
      "utf8",
    );
    expect(canonical).toContain(
      "# Console (https://hot-updater.dev/docs/guides/console-deployment)",
    );
    expect(
      readFileSync(
        join(output, "api/markdown/guides/console-deployment.md"),
        "utf8",
      ),
    ).toBe(canonical);
    expect(
      await getLLMText({
        url: "/docs/guides/console-deployment",
        data: {
          title: "Console",
          getText: async () =>
            readFileSync(
              join(dir, "guides/console-deployment/index.mdx"),
              "utf8",
            ),
        },
      }),
    ).toBe(canonical);
    expect(
      readFileSync(
        join(output, "docs/guides/console-deployment/index.md"),
        "utf8",
      ),
    ).toBe(canonical);
    expect(index).not.toContain("console-deployment/index.md");

    const legacy = fixture();
    legacy.write(
      "guides/start.mdx",
      "---\ntitle: Legacy v0 setup\n---\n## Set up\n",
    );
    await generateDocumentationFiles({
      baseUrl: "https://hot-updater.dev",
      contentDir: legacy.dir,
      outputDir: output,
      urlPrefix: "v0",
      generateIndex: false,
    });
    expect(
      readFileSync(join(output, "docs/v0/guides/start.md"), "utf8"),
    ).toContain("Legacy v0 setup");
    expect(readFileSync(join(output, "llms.txt"), "utf8")).toBe(index);
    expect(readFileSync(join(output, "llms-full.txt"), "utf8")).not.toContain(
      "Legacy v0 setup",
    );
  });

  it("keeps alternative labels, paragraphs and native integration code in Markdown", () => {
    const code =
      'import React from "react";\nreturn oldBundle; // [!code --]\nreturn <App />; // [!code ++]';
    const raw = `---\ntitle: Setup\n---\nimport { Tabs, Tab } from "components";\n\n<Steps>\n<Step>\n## Choose\n\n<Tabs items={["Agent", "Terminal"]}>\n<Tab value="Agent">\nFirst paragraph.\n\nSecond paragraph.\n</Tab>\n<Tab value="Terminal">\n\n\`\`\`tsx\n${code}\n\`\`\`\n\n</Tab>\n</Tabs>\n</Step>\n</Steps>\n\n<Accordion title="Troubleshooting">\nTry again.\n</Accordion>\n`;
    const document = parseDocument(
      `${raw}\n[**Action**](https://example.org)\n\n![Preview](/preview.png)\n\n<a href="/docs/get-started/introduction">Start here</a>\n`,
    );
    expect(document.markdown).toContain("## Choose");
    expect(document.markdown).toContain("[**Action**](https://example.org)");
    expect(document.markdown).toContain("![Preview](/preview.png)");
    expect(document.markdown).toContain(
      "[Start here](/docs/get-started/introduction)",
    );
    expect(document.markdown).toContain("**Agent**");
    expect(document.markdown).toContain("**Terminal**");
    expect(document.markdown).toContain("**Troubleshooting**");
    expect(document.markdown).toContain(
      "First paragraph.\n\nSecond paragraph.",
    );
    expect(document.markdown).toContain(code);
    expect(document.markdown).not.toMatch(/<\/?(?:Steps?|Tabs?|Accordion)\b/);
    expect(document.markdown).not.toContain('from "components"');
  });

  it("rejects missing navigation, root links and fragments while accepting explicit anchors and assets", () => {
    const { dir, write } = fixture();
    write(
      "guides/start.mdx",
      '---\ntitle: Start\n---\n## Verify\n\n<a id="old-verify" />\n\n[Alias](#old-verify)\n\n[Existing](/docs/guides/console-deployment#connect)\n\n[Missing](/docs/missing)\n\n[Wrong heading](/docs/guides/console-deployment#missing)\n\n![Screenshot](/docs/screenshot.png)\n\n```md\n[Example](/docs/example-not-a-real-route)\n```\n',
    );
    write(
      "guides/forgotten.mdx",
      "---\ntitle: Forgotten\n---\n## Missing navigation\n",
    );
    write("operate/meta.json", {
      title: "Operate",
      pages: ["../guides/console-deployment", "missing-target"],
    });
    write("public/docs/screenshot.png", "fixture");
    write("public/docs/asset-directory/image.png", "fixture");
    write(
      "guides/console-deployment/alpha.mdx",
      "---\ntitle: Alpha\n---\n## Deploy\n\n[Directory is not a page](/docs/asset-directory#missing)\n",
    );
    const issues = validateDocumentation(
      readDocumentation(dir),
      join(dir, "public"),
    );
    expect(issues).toHaveLength(5);
    expect(issues.join("\n")).toContain(
      "guides/forgotten.mdx: appears 0 times in navigation",
    );
    expect(issues.join("\n")).toContain("missing page /docs/missing");
    expect(issues.join("\n")).toContain(
      "missing anchor /docs/guides/console-deployment#missing",
    );
    expect(issues.join("\n")).toContain(
      "missing navigation target missing-target",
    );
    expect(issues.join("\n")).toContain(
      "missing page /docs/asset-directory#missing",
    );
  });

  it("keeps every latest page discoverable exactly once with valid links and anchors", () => {
    const documentation = readDocumentation("content/docs/(latest)");
    const site = readDocumentation("content/docs");
    const issues = validateDocumentation(documentation, "public", site);
    expect(issues).toEqual([]);
    const index = llmsIndex(documentation, "https://hot-updater.dev");
    expect(
      orderedPages(site)
        .filter(
          (page) =>
            !page.url.startsWith("/docs/v1.0/") &&
            !page.url.startsWith("/docs/v0/"),
        )
        .map((page) => page.url),
    ).toEqual(orderedPages(documentation).map((page) => page.url));
    expect(index).not.toContain("/docs/v1.0/");
    expect(index).not.toContain("/docs/v0/");
    expect(index).not.toContain("(latest)");
    expect(index).toContain("/docs/guides/bundle-diffing.md");
    expect(orderedPages(documentation)[0]?.url).toBe(
      "/docs/get-started/introduction",
    );
  });

  it("keeps the v1.0 archive's links within the archive", () => {
    const archive = readDocumentation("content/docs/v1.0", "v1.0");
    // Cross-links to the v0 archive are checked by the v0 site, not here.
    const issues = validateDocumentation(archive, "public").filter(
      (issue) => !/ \/docs\/v0\//.test(issue),
    );
    expect(issues).toEqual([]);
    expect(orderedPages(archive)[0]?.url).toBe(
      "/docs/v1.0/get-started/introduction",
    );
  });

  it("resolves setup links printed by released CLIs and packaged agent guides", () => {
    const anchors = (page: string) =>
      parseDocument(readFileSync(`content/docs/(latest)/${page}.mdx`, "utf8"))
        .anchors;

    for (const provider of [
      "aws",
      "azure",
      "cloudflare",
      "firebase",
      "supabase",
      "vercel",
    ]) {
      expect(anchors(`managed/${provider}`), provider).toContain(
        "step-3-add-hotupdater-to-your-project",
      );
    }
    expect(anchors("get-started/app-setup")).toEqual(
      expect.arrayContaining([
        "configure-the-update-client",
        "native-code-setup",
      ]),
    );
  });

  it("gives each framework its own sidebar folder and keeps hosting shared", () => {
    const { source } = readDocumentation("content/docs/(latest)");
    const sections = source.pageTree.children.filter(
      (node) => node.type === "folder",
    );
    const folderPages = (name: string) => {
      const group = sections.find((node) => node.name === name);
      if (group?.type !== "folder")
        throw new Error(`Missing ${name} sidebar group`);
      return group;
    };
    expect(
      flattenTree(source.pageTree.children.slice(0, 4)).map((page) => page.url),
    ).toEqual([
      "/docs/get-started/introduction",
      "/docs/get-started/quick-start",
      "/docs/get-started/first-update",
      "/docs/get-started/choose-provider",
    ]);
    for (const [name, sdk] of [
      ["React Native", "/docs/get-started/installation"],
      ["React Native API", "/docs/react-native-api"],
    ] as const) {
      const urls = flattenTree([folderPages(name)]).map((item) => item.url);
      expect(urls).toContain(sdk);
      expect(urls).not.toContain("/docs/managed/supabase");
    }
    for (const [section, url] of [
      ["Managed providers", "/docs/managed/supabase"],
      ["Plugins", "/docs/guides/insights"],
      ["AI resources", "/docs/guides/ai-agents"],
      ["Extend", "/docs/concepts/release-catalog-contract"],
    ] as const) {
      expect(
        flattenTree([folderPages(section)]).map((page) => page.url),
      ).toContain(url);
    }
  });

  it("keeps the sidebar one folder deep", () => {
    const { source } = readDocumentation("content/docs/(latest)");
    for (const section of source.pageTree.children) {
      if (section.type !== "folder") continue;
      for (const child of section.children)
        expect(child.type, `${section.name} > ${child.name}`).not.toBe(
          "folder",
        );
    }
  });

  it("lets each runtime reach its first OTA using its own SDK throughout", () => {
    const start = "/docs/get-started/";
    const read = (page: string) =>
      parseDocument(
        readFileSync(`content/docs/(latest)/get-started/${page}.mdx`, "utf8"),
      );
    const entryLinks = read("introduction").links.map(({ url }) => url);
    const journeys = [
      {
        steps: ["installation", "basic-usage", "app-setup", "test-ota"],
        sdk: "@hot-updater/react-native",
        otherSdk: "@hot-updater/nitro-ui",
        listed: true,
      },
      {
        steps: [
          "nitro/installation",
          "nitro/configure",
          "nitro-ui",
          "nitro/test-ota",
        ],
        sdk: "@hot-updater/nitro-ui",
        otherSdk: "@hot-updater/react-native",
        // Nitro UI's guides stay unlisted until its SDK is released.
        listed: false,
      },
    ];
    for (const { steps, sdk, otherSdk, listed } of journeys) {
      if (listed) expect(entryLinks).toContain(start + steps[0]);
      else expect(entryLinks).not.toContain(start + steps[0]);
      expect(read(steps[0]!).markdown).toContain(sdk);
      for (const [index, step] of steps.entries()) {
        const page = read(step);
        const code = [...page.markdown.matchAll(/```[^\n]*\n([\s\S]*?)```/g)]
          .map((match) => match[1])
          .join("\n");
        expect(code, step).not.toContain(otherSdk);
        const next = steps[index + 1];
        if (next) {
          expect(
            page.links.map(({ url }) => url.split("#")[0]),
            step,
          ).toContain(start + next);
        }
      }
    }
  });
});
