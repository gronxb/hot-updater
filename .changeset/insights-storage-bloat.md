---
"@hot-updater/aws": patch
"@hot-updater/azure": patch
"@hot-updater/cloudflare": patch
"@hot-updater/console": patch
"@hot-updater/firebase": patch
"@hot-updater/plugin-core": patch
"@hot-updater/plugin-insights": patch
"@hot-updater/server": patch
"@hot-updater/standalone": patch
"@hot-updater/supabase": patch
"@hot-updater/vercel": patch
"hot-updater": patch
---

Prevent Insights storage bloat across all providers by lowering default raw retention to 30 days, defaulting `httpResponse` capture to `"errors"` on both server and client, fixing full-day SQLite/PostgreSQL pruning scans and backlog drain cadence, adding cross-provider `DatabaseStorageFullError` classification with `POST /events` 204 shedding and D1 passive 92% headroom protection, exposing `HOT_UPDATER_INSIGHTS_*` / `HOT_UPDATER_D1_MAX_BYTES` env configuration on all managed servers, and adding `hot-updater insights prune` and passive D1 storage warnings in `hot-updater doctor`.
