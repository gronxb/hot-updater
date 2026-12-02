export function runtimeLaunchArguments(
  platform: "ios" | "android",
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  const runtimeConfigUrl = env.HOT_UPDATER_E2E_RUNTIME_CONFIG_URL;
  const values = {
    ...(env.HOT_UPDATER_E2E_TARGET === "nitro-ui" && runtimeConfigUrl
      ? {
          NITRO_QA_BASE_URL: new URL("/hot-updater", runtimeConfigUrl).href,
          NITRO_QA_DEFAULT_CHANNEL: "production",
          NITRO_QA_CLIENT_KEY: env.NITRO_QA_CLIENT_KEY,
          NITRO_QA_PUBLIC_KEY: env.NITRO_QA_PUBLIC_KEY,
        }
      : {}),
    HOT_UPDATER_E2E_RUNTIME_CONFIG_URL: env.HOT_UPDATER_E2E_RUNTIME_CONFIG_URL,
    HOT_UPDATER_APP_BASE_URL:
      env.HOT_UPDATER_E2E_APP_BASE_URL || env.HOT_UPDATER_APP_BASE_URL,
  };
  return Object.entries(values).flatMap(([key, value]) =>
    value
      ? platform === "ios"
        ? [`-${key}`, value]
        : ["--es", key, value]
      : [],
  );
}
