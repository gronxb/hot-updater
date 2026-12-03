import { legacyGeneratedProject } from "@hot-updater-internal/react-native-tools/generated-project";
import {
  type ConfigResponse,
  configuredBuildAdapter,
  getCwd,
  loadConfig,
  p,
} from "@hot-updater/cli-tools";
import type { BuildAdapter } from "@hot-updater/plugin-core";

import { declaredAppDependencies, appRuntime } from "./appRuntime";

export async function prebuildConfig(
  cwd = getCwd(),
  config?: Pick<ConfigResponse, "build">,
) {
  const loaded = config ?? (await loadConfig(null));
  const adapter = await configuredBuildAdapter(loaded)?.({ cwd });
  const getProject = adapter?.nativeBuild?.generatedProject;
  if (getProject) {
    const project = getProject();
    return project ? { project, adapter } : null;
  }
  // Current adapters without a generated-project hook have app-owned files.
  if (adapter?.runtime) return null;
  const project = legacyGeneratedProject(
    cwd,
    adapter?.name,
    adapter ? appRuntime(adapter, declaredAppDependencies(cwd)) : undefined,
  );
  return project ? { project, adapter } : null;
}

const readHotUpdaterSetup = async (
  adapter: BuildAdapter | undefined,
): Promise<{ listed: boolean; publicKeyPath: string | null } | null> => {
  try {
    const values = await adapter?.nativeBuild?.getNativeProjectValues?.({
      platform: "ios",
    });
    return values === undefined
      ? null
      : {
          listed: values.channel !== undefined,
          publicKeyPath: values.publicKeyPath ?? null,
        };
  } catch {
    return null;
  }
};

export async function warnIfPrebuildGenerated({
  cwd = getCwd(),
  config,
  publicKey = false,
}: {
  cwd?: string;
  config?: Pick<ConfigResponse, "build">;
  publicKey?: boolean;
} = {}): Promise<{ command: string; publicKeyPath: string | null } | null> {
  const generated = await prebuildConfig(cwd, config);
  if (!generated) return null;
  const { project, adapter } = generated;
  const setup = await readHotUpdaterSetup(adapter);
  const publicKeyPath = setup?.listed ? setup.publicKeyPath : null;
  if (publicKey ? !publicKeyPath : !setup?.listed) {
    const [warning, ...details] = publicKey
      ? project.configurePublicKey
      : project.configureLoader;
    if (warning) p.log.warn(warning);
    for (const line of details) p.log.message(line);
  }
  return { command: project.command, publicKeyPath };
}
