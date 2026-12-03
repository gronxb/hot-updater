import fs from "fs";
import os from "os";
import path from "path";

/**
 * The init script every Windows build runs with. ninja 1.10.2, which the
 * Android SDK's CMake 3.22.1 ships, can't reach a path over MAX_PATH (260
 * characters). A framework may also set this CMake limit via a Gradle
 * project property. Respect the project's setting (including zero).
 */
export const windowsInitScript = (property?: string | null) => {
  if (property && !/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(property)) {
    throw new Error(
      `Invalid Gradle property for the CMake object path limit: ${property}`,
    );
  }
  return `// Written by hot-updater for one Windows build: object paths within MAX_PATH.
${
  property
    ? `def frameworkLimitSetElsewhere = false
gradle.rootProject { root ->
  if (root.hasProperty('${property}')) {
    frameworkLimitSetElsewhere = true
  } else {
    root.ext.set('${property}', '259')
  }
}
`
    : ""
}allprojects { project ->
  ['com.android.application', 'com.android.library'].each { id ->
    project.plugins.withId(id) {
      project.extensions.getByName('androidComponents').finalizeDsl { android ->
        def configs = [android.defaultConfig] + android.buildTypes.toList() + android.productFlavors.toList()
        def own = configs.any { config ->
          config.externalNativeBuild.cmake.arguments.any { it.startsWith('-DCMAKE_OBJECT_PATH_MAX') }
        }
        if (!own${property ? " && !frameworkLimitSetElsewhere" : ""}) {
          android.defaultConfig.externalNativeBuild.cmake.arguments.add('-DCMAKE_OBJECT_PATH_MAX=259')
        }
      }
    }
  }
}
`;
};
/**
 * Runs `build` with the Gradle arguments a Windows build needs: none
 * elsewhere. The init script is written outside the project, and removed
 * after.
 */
export const withWindowsGradleArgs = async <T>(
  build: (args: string[]) => Promise<T>,
  property?: string | null,
): Promise<T> => {
  if (!process.platform.startsWith("win")) return build([]);
  const directory = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), "hot-updater-windows-"),
  );
  try {
    const script = path.join(directory, "windows.init.gradle");
    await fs.promises.writeFile(script, windowsInitScript(property));
    return await build(["--init-script", script]);
  } finally {
    await fs.promises.rm(directory, { recursive: true, force: true });
  }
};
