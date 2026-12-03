When the requested setup includes app integration, connect the verified base URL
to the existing HotUpdater.init call.
<!-- if credential -->
Send the saved client {{CREDENTIAL_LABEL}} in its {{CREDENTIAL_HEADER}} request
header.
<!-- end -->
<!-- if clientPlugins -->
Add {{CLIENT_PLUGIN_LIST}} to that call's `plugins` once, so the app works with
the server's plugins.
<!-- end -->
Preserve the project's update strategy, update UX and other plugins. If
integration is missing, follow the matching version's [app setup](https://hot-updater.dev/docs/get-started/app-setup#configure-the-update-client)
and [native setup](https://hot-updater.dev/docs/get-started/app-setup#native-code-setup)
to add initialization and an actual update-check entry point using the
project's conventions. Inspect the final JS code as well as native
wiring; doctor does not verify JS initialization or that checkForUpdate is called.
