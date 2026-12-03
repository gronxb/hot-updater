    Check JS initialization and
    update checks, Expo prebuild or React Native CLI/Rock native wiring, and expo-updates
    compatibility. A native release OTA check is a separate result.
  - For setup, finish with a ready-to-copy client configuration, like the final
    output of hot-updater init.
<!-- if credential -->
    Read only the saved client {{CREDENTIAL_LABEL}}, not the entire environment
    file. Replace both placeholders below with the actual base URL and
    registered client {{CREDENTIAL_LABEL}} that passed common.verify, escaping
    them as JavaScript strings. Preserve any Function path in the base URL; do
    not append a catalog or update-check route. Do not return masked values,
    environment variable names or a file path instead of the client
    {{CREDENTIAL_LABEL}}.

    ```ts
    {{APP_IMPORTS}}

    export const hotUpdater = HotUpdater.init({
      baseURL: "<verified-base-url>",
      requestHeaders: {
        "{{CREDENTIAL_HEADER}}": "<registered-client-credential>",
      },
      plugins: [{{CLIENT_PLUGINS}}],
    });
    ```
<!-- else -->
    Replace the placeholder below with the actual base URL that passed
    common.verify, escaping it as a JavaScript string. Preserve any Function
    path in the base URL; do not append a catalog or update-check route. The
    server's client routes are public, so the app sends no credential.

    ```ts
    {{APP_IMPORTS}}

    export const hotUpdater = HotUpdater.init({
      baseURL: "<verified-base-url>",
      plugins: [{{CLIENT_PLUGINS}}],
    });
    ```
<!-- end -->

    Explain that this belongs in its own module, such as `src/hotUpdater.ts`,
    that init runs once at its top level and returns the instance the app
    imports, and that it does not check for updates by itself.
<!-- if clientPlugins -->
    Without its client plugins, the app sends the server's plugins nothing.
<!-- end -->
    Show the check with the app's actual strategy, for example
    `export default hotUpdater.wrap({ updateStrategy: "fingerprint" })(App);`
    around the app's root, or
    `hotUpdater.checkForUpdate({ updateStrategy: "appVersion" })` in the
    app's own update flow. Preserve existing initialization options and
    plugins, and keep a single init call.
