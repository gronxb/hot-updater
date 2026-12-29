---
"@hot-updater/aws": patch
"@hot-updater/cloudflare": patch
"@hot-updater/firebase": patch
"@hot-updater/supabase": patch
---

Migrate Hono runtime templates and dependencies to Hono v5 (`hono` 5.0.6, `@hono/lambda-edge` 1.0.3), replacing removed `app.mount()` calls with `mount()` from `hono/mount` and resolving subpath npm specifiers in Supabase Edge Function import maps.
