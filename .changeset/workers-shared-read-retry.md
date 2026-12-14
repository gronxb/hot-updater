---
"@hot-updater/server": patch
"@hot-updater/plugin-core": patch
"@hot-updater/plugin-remote-config": patch
---

On Cloudflare Workers, a client that disconnects mid-request no longer makes later requests in the same isolate fail with 500 or 503. When a shared Release Catalog read, schema check or Remote Config read fails for a request that was waiting on it, that request now reads once more instead of returning the error.
