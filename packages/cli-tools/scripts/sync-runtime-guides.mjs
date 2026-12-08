// Embed the SDKs' tooling data so init can offer setup before installing an SDK.
// Reading their public manifests at build time avoids a CLI → mobile SDK dependency.
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const cliTools = fileURLToPath(new URL("..", import.meta.url));
const workspace = path.resolve(cliTools, "../..");
const manifestOf = (directory) => {
  const file = path.join(directory, "package.json");
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
};
const descriptorOf = (directory) => {
  const file = path.join(directory, "metadata.json");
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
};
// Every workspace package whose metadata registers an init choice, in menu
// order: the SDKs under packages/, then the adapters under plugins/, each by
// directory name. Each package owns its flags, factory, SDK requirements and
// setup text.
const sdkDirectories = ["packages", "plugins"].flatMap((root) =>
  readdirSync(path.join(workspace, root), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(workspace, root, entry.name))
    .sort(),
);
const adapters = {};
const descriptors = [];
const onboarding = {};
for (const sdk of sdkDirectories) {
  const descriptor = descriptorOf(sdk);
  if (!descriptor?.init) continue;
  const read = (file) => readFileSync(path.join(sdk, file), "utf8");
  const { name, exports } = manifestOf(sdk);
  const { init, runtime: hotUpdaterRuntime } = descriptor;
  if (!exports[init.entry] || Object.hasOwn(adapters, init.id)) {
    throw new Error(`Invalid init registration for ${name}`);
  }
  adapters[init.id] = {
    packageName: name,
    specifier: init.entry === "." ? name : name + init.entry.slice(1),
    factory: init.factory,
    flag: init.flag ?? init.id,
    label: init.label,
    // A hidden adapter still builds, but setup menus and help leave it out.
    hidden: init.hidden === true,
    runtime: init.runtime ?? hotUpdaterRuntime.id,
  };
  if (!hotUpdaterRuntime) continue;
  if (name !== hotUpdaterRuntime.sdkPackage) {
    throw new Error(
      `Runtime SDK must match package name in ${path.relative(workspace, sdk)}`,
    );
  }
  descriptors.push(hotUpdaterRuntime);
  onboarding[hotUpdaterRuntime.id] = {
    app: read("tooling/app-setup.txt").trimEnd(),
    agent: Object.fromEntries(
      ["packages", "strategy", "integration", "report"].map((section) => [
        section.toUpperCase(),
        read(`tooling/agent-${section}.md`).trimEnd(),
      ]),
    ),
  };
}

const dir = path.join(cliTools, "src/generated");
mkdirSync(dir, { recursive: true });
// TypeScript literals keep the init choice union available to the public .d.ts.
const generate = (name, value) => {
  const source = `export default ${JSON.stringify(value, null, 2)} as const;\n`;
  const file = path.join(dir, name + ".ts");
  if (existsSync(file) && readFileSync(file, "utf8") === source) return;
  const temporaryFile = `${file}.${process.pid}.tmp`;
  writeFileSync(temporaryFile, source);
  renameSync(temporaryFile, file);
};
generate("runtimeGuides", descriptors);
generate("runtimeOnboarding", onboarding);
for (const { packageName, runtime } of Object.values(adapters)) {
  if (!onboarding[runtime])
    throw new Error(`Missing ${runtime} SDK guide for ${packageName}.`);
}
generate("initAdapters", adapters);
