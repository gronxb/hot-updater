  - Report the verified client base URL, runtime channel and a ready-to-copy
    `src/hotUpdater.ts` client configuration for the Nitro UI app.
<!-- if credential -->
    Replace both placeholders below with the actual base URL and registered
    client {{CREDENTIAL_LABEL}} that passed verification, escaping them as
    JavaScript strings.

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
    verification, escaping it as a JavaScript string.

    ```ts
    {{APP_IMPORTS}}

    export const hotUpdater = HotUpdater.init({
      baseURL: "<verified-base-url>",
      plugins: [{{CLIENT_PLUGINS}}],
    });
    ```
<!-- end -->

    Show the app's JavaScript check with the strategy in its config (`appVersion`
    for a new Nitro UI scaffold, or `fingerprint` when configured):

    ```ts
    const update = await hotUpdater.checkForUpdate({ updateStrategy: "appVersion" });
    if (update) await update.updateBundle();
    ```
