import { e2eTargetFixture } from "../target-fixtures.ts";
import { currentE2eTarget } from "../targets.ts";

export function runtimeLaunchArguments(
  platform: "ios" | "android",
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  const runtimeConfigUrl = env.HOT_UPDATER_E2E_RUNTIME_CONFIG_URL;
  const values = {
    ...(runtimeConfigUrl
      ? e2eTargetFixture(currentE2eTarget(env)).launchValues(
          runtimeConfigUrl,
          env,
        )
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
