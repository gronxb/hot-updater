---
"@hot-updater/cloudflare": patch
---

Upgrade the bundled `toml` parser in `@hot-updater/cloudflare`'s `./init` entry from `3.0.0` to `5.0.1` to address CVE-2026-63376 (prototype pollution via `__proto__` key-path desynchronization) and CVE-2026-77465 (uncontrolled recursion on deeply nested TOML input).
