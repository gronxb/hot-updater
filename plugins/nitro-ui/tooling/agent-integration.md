Follow [Connect Nitro UI](https://hot-updater.dev/docs/get-started/nitro-ui) to
enable `"ota": { "enabled": true }` in `app.json` (Nitro UI 0.8.0+). Call
`HotUpdater.register()` in the iOS `AppDelegate` before `super.application(...)`
and `HotUpdater.register(this)` in the Android `MainActivity` before
`super.onCreate(savedInstanceState)`. In app JavaScript, import `HotUpdater`
from `@hot-updater/nitro-ui` and pass the verified server base URL to
`HotUpdater.init`.
<!-- if credential -->
Set `HotUpdater.init`'s {{CREDENTIAL_HEADER}} request header to the registered
{{CREDENTIAL_LABEL}}.
<!-- end -->
For a shared backend, choose a channel reserved for this app's compatible
binaries, configure it on both native hosts, and deploy to the same channel.
Check and stage updates from JavaScript. Confirm the old screen stays visible
after installation and that the next cold launch of the same binary shows the
new code.
