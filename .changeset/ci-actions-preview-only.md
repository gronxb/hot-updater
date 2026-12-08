---
"hot-updater": minor
---

Hot Updater ships one GitHub Action, `hot-updater/actions/preview`, from the hot-updater/actions repository. The `actions/release` and `actions/native-build` actions are removed before 1.2.0: a job runs `native-build <platform> --submit <store>` itself, with its credentials in the environment like the CLI on your machine, and the "Release from CI" guide has the script that deploys a bundle when a store build has the project's fingerprint and builds and submits one when none does.
