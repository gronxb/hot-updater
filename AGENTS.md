# Hot Updater

A pnpm and Nx monorepo. CI runs `pnpm build && pnpm test:type && pnpm lint && pnpm test`.

## E2E & Interactive QA

- Predefined E2E profiles (`standalone-kysely` by default; managed hosting profiles for authorized maintainers via `.github/workflows/e2e.yml`): read [.agents/skills/e2e/SKILL.md](.agents/skills/e2e/SKILL.md).
- Interactive exploratory QA and scenario authoring via `e2e mcp` (`.mcp.json`): read [.agents/skills/e2e-qa/SKILL.md](.agents/skills/e2e-qa/SKILL.md).
