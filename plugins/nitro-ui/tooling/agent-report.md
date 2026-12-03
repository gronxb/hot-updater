  - Report the native client's verified base URL, runtime channel and the SDK
    connection in the target app.
<!-- if credential -->
    Include the actual registered client {{CREDENTIAL_LABEL}} under its
    {{CREDENTIAL_HEADER}} request header for the native host.
<!-- end -->
    Show the app's JavaScript check with the strategy in its config. A new
    scaffold uses `appVersion`. For an app configured for `fingerprint`,
    use that strategy in the check.

    ```ts
    {{APP_IMPORTS}}
<!-- if clientPlugins -->
    HotUpdater.init({ plugins: [{{CLIENT_PLUGINS}}] });
<!-- end -->

    const update = await HotUpdater.checkForUpdate({ updateStrategy: "appVersion" });
    if (update) await update.updateBundle();
    ```
