---
"@hot-updater/plugin-insights": patch
---

Fix an Insights migration that could skip retained events when the clock advanced between two reads. If a migration on 1.2.0 finished but events still appear under their artifact instead of their release, run `api.insights.backfillReleaseRefs()` on the updated server. It moves only events that still need repair.
