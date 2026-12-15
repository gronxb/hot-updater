---
"@hot-updater/server": patch
"@hot-updater/plugin-core": patch
"@hot-updater/plugin-remote-config": patch
---

On Cloudflare Workers, a client that disconnects mid-request no longer makes later requests in the same isolate fail with 500 or 503. When a shared Release Catalog read, schema check, Remote Config read, Drizzle first use, or aggregate batching check or compaction fails for a request that was waiting on it, that request now runs it once more instead of returning the error.
