Follow [Connect Nitro UI](https://hot-updater.dev/docs/get-started/nitro-ui) to
install the release loader hooks, register the process's native HotUpdaterClient
and import HotUpdater from @hot-updater/nitro-ui in app JavaScript. Supply the
verified server base URL to the native host on each platform.
<!-- if credential -->
Set the client's {{CREDENTIAL_HEADER}} request header to the registered
{{CREDENTIAL_LABEL}} in the native host configuration.
<!-- end -->
For a shared backend, choose a channel reserved for this app's compatible
binaries, configure it on both native hosts, and deploy to the same channel.
Check and stage updates from JavaScript. Confirm the old screen stays visible
after installation and that the next cold launch of the same binary shows the
new code.
