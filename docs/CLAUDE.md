# Documentation authoring

Read [README.md](README.md) for the version scope, content ownership, navigation,
agent-readable output and verification commands. It is the canonical maintainer
guide; do not duplicate its page inventory here.

## Scope and structure

- Documentation lives in `content/docs/(latest)` and is served at `/docs/...`.
  The frozen v1.0 and v0 archives live in `content/docs/v1.0` and
  `content/docs/v0` at `/docs/v1.0/...` and `/docs/v0/...`, behind the version
  selector; don't edit them. Keep no PRDs, plans, audits or measurement
  records in the repository.
- Describe published behavior. When the versioned onboarding pages on `next`
  require a release candidate, use a verified matching exact release in those
  install commands. Keep stable guidance and the archived trees independent.
  Keep v0/v1 transition steps in `guides/upgrade-to-v1.mdx` and preserve
  resource names, API paths and protocol identifiers.
- Organize the sidebar by tasks using explicit `meta.json` order, including
  cross-directory references. Preserve source URLs and useful old anchors when
  splitting or merging content. Every latest page needs one visible owner.
- Separate tutorials from API contracts. Under the Frameworks sidebar heading, give each supported framework its own install,
  configuration, native/JS integration and verification path. Provider pages
  own resource and authentication details and link to both integrations.
- An agent setup request should discover the app and existing resources first,
  create missing resources within the request, and verify the result. Ask only
  for unresolved choices, login/access or billing. Never ask for secrets in chat.

## Writing

- Write English MDX with `title`, a concise one-sentence `description`, and a
  Lucide or existing brand `icon` in frontmatter.
- After imports, start the body with a `##` heading. Use headings that name the
  task or decision. Keep instructions concrete, short and in execution order.
- Explain prerequisites, the action, its observable result and the next task.
  Do not call scaffolding, deployment or doctor success proof of OTA delivery.
- Use current behavior. Do not add historical comparisons to latest reference
  pages, marketing claims, emojis, or repeated introductions.
- Split a page when its tasks need different prerequisites or execution
  environments. Merge duplicated instructions into one owner with direct links.
  Do not optimize for page count or length alone.

## Examples and package selection

Use a full npm command in a `package-install` fence for interchangeable package managers; use Bun directly for a Nitro UI app with a Bun lockfile. Keep version-sensitive install commands in each runtime’s installation page. A React Native CLI project gets `reactNativeCli()` from `@hot-updater/react-native/adapter`; a Nitro UI app gets `nitroUI()` from `@hot-updater/nitro-ui/adapter`.

Runtime imports are regular dependencies. Build/deploy/config-only packages are
development dependencies. A package used by both belongs in regular dependencies.
Install the SDK, CLI and selected build/provider packages before init/scaffold.
In `hot-updater.config.ts`, import official server plugin factories from
`hot-updater/plugins` and list calls explicitly in `plugins`. Server and hosted
Console examples use `@hot-updater/server/plugins`; app-side plugins come from the selected runtime SDK.

For React Native, prefer `HotUpdater.init` with `checkForUpdate`, the returned `updateBundle`
helper and deliberate reload timing in onboarding and general examples. `init`
does not check or apply an update by itself. Keep `wrap` as the optional
automatic startup flow and retain its focused API reference. Preserve separate
managed/custom hosting, the build/storage/database/secrets adapter groups and
the integration plugin group. Call what fills one config slot an adapter and
what a `plugins` list holds a plugin, and keep authoring guides in the Create
an Adapter and Create a Plugin groups.

- Show complete imports for runnable examples. Label partial configuration
  snippets; retain existing storage/database settings when changing one option.
- Use environment-variable names or placeholders for credentials. The app may
  receive its client API key; provider/admin/signing secrets remain server-side.
- Explain that `.env.hotupdater` does not automatically configure the app. Native
  and OTA builds both need their URL/client-key build inputs.
- Preserve code fences, alternative tab labels and paragraph separation in
  generated Markdown. Use explicit named alternatives rather than unlabeled
  consecutive recipes.
- Validate examples against the current source/CLI. Preserve API return values,
  timing, auth boundaries and native compatibility constraints.
