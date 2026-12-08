# Hot Updater documentation

The Waku/Fumadocs site serves the current documentation from
`content/docs/(latest)` at `/docs/...`, and two frozen archives: the 1.0 and
1.1 documentation from `content/docs/v1.0` at `/docs/v1.0/...`, and the v0
documentation from `content/docs/v0` at `/docs/v0/...`. The sidebar's version
selector switches between them (`v1.2`, `v1.0` and `v0.36`). An archive links
only within itself, and stays out of `llms.txt` and the latest search. Don't
edit the archives; change content for current behavior and keep
v0-to-v1 transition instructions in `guides/upgrade-to-v1.mdx`. Current guides describe published behavior. When a v1.2 onboarding path on `next` requires a published release candidate, pin compatible package versions in that path so a fresh install selects its documented APIs. Keep release-candidate migration procedures out of the stable and archived guides. Use “Hot Updater” without a major-version label in
general setup and agent workflows. Reserve “v1” for v0 migration guidance; keep
literal resource names, API paths and protocol identifiers.

Do not commit PRDs, plans, audits, measurements or other working notes to the
repository. Describe shipped behavior in `content/docs`; link to a
commit-pinned GitHub URL when a page must cite a record that is no longer on
the branch.

## Content ownership

The sidebar is one folder deep: Introduction, Your first OTA update and Choose infrastructure sit at the top, and every other page is in a folder under the **Frameworks**, **Guides**, **Infrastructure** or **Reference** separator. Keep it that way; `plugins/docs-content.spec.ts` checks it.

**Frameworks** has a folder for each supported framework. The **React Native** folder owns `get-started/installation`, `basic-usage`, `app-setup`, and `test-ota`, its build adapters, update timing and channel-switch recipes, sandbox, sourcemap integrations, Brownfield and Expo migration; its API is the **React Native API** folder under Reference. The **Nitro UI** pages (`get-started/nitro/installation`, `nitro/configure`, `get-started/nitro-ui`, `nitro/test-ota`, the Nitro UI API and its build adapter) are unlisted until its release; list them by adding `get-started/nitro` under Frameworks. Each path should take a reader through a Release install, an OTA and a rollback using that runtime’s own client.

**Guides** holds **OTA updates** (how it works, deploy, targeting, rollback, update strategies, compatibility), **Native builds**, **Plugins** (API keys, Insights and Remote Config), **Operate** (Console, diagnosis, security, migration) and **AI resources**. **Infrastructure** owns managed providers, the custom server, storage, databases and secrets. **Reference** owns the React Native API and **Extend** (the release catalog contract and adapter and plugin authoring). A sidebar folder can own pages outside its physical directory. Keep one owner per page and preserve the original URLs when moving sidebar entries.

- App guides own the native loaders and JS examples. A React Native app can use the initialized SDK to check, stage and reload. A Nitro UI app registers a native client, checks from JS and can apply the selection on the next cold launch.
- Infrastructure recipes own provider-specific resources, configuration and
  verified endpoint/client-key outputs. Custom CLI setup owns the connection
  task; adapter references own configuration and transport contracts.
- Operating guides own deployment, diagnosis and reporting workflows. Console
  links to the Insights guide; signing recipes link to shared native-key rollout
  and rotation instructions.
- Symbol, adapter and plugin references stay individually addressable. Link to a tutorial
  instead of repeating it in every method or provider page.
- Authoring pages teach one adapter or plugin kind each with an example that
  type-checks against the current packages, and link to Test and publish for
  packaging. The Adapters and Plugins overview owns the list of kinds, the
  official ones and community packages.

## Navigation and links

Each visible group has a `meta.json` with an explicit `pages` order. Entries can
refer to sibling directories, for example `../guides/ai-agents`. Use a single
sidebar owner per page. Group pages by their purpose, not their old directory.

Keep public URLs when renaming a title or changing sidebar ownership. When
splitting content, preserve useful original heading anchors with short links to
the new owner. Link to canonical folder indexes without `/index`, such as
`/docs/guides/console-deployment`. Prefer root-absolute `/docs/...` links and
verify fragments after moving or renaming headings.

## Agent-readable output

Production builds generate `/llms.txt`, `/llms-full.txt`, `/docs/<path>.md` and
`/api/markdown/<path>.md` from the current content. The LLM index follows the
Fumadocs page tree used for human navigation. Tab and accordion labels remain readable so
agents can distinguish alternative procedures. Fenced code must survive
serialization without losing imports or JSX.

## Develop and verify

Use the repository's `.node-version` and package manager. From the repository
root:

```sh
pnpm install --frozen-lockfile
pnpm --dir docs dev
```

Before submitting a docs restructure:

```sh
pnpm --dir docs test:docs
pnpm --dir docs build
pnpm --dir docs test:type
pnpm -w lint
pnpm -w test
```

The docs checks cover page ownership, routes, fragments, assets and Markdown
output. The build also checks current documentation integrity. Inspect the
rendered entry page, both runtime journeys, mobile navigation and Markdown
copy behavior after changing navigation. Repository unit tests require built
packages on a fresh checkout (`pnpm -w build`).
