import {
  BUILD_TYPES,
  type BuildType,
  initBuildAdapters,
} from "@hot-updater/cli-tools";

// The flag can differ from the ID saved in older infrastructure manifests.
export const buildFlag = (build: BuildType) => initBuildAdapters[build].flag;

// Adapters whose metadata sets `init.hidden` stay accepted by `--build` and
// saved manifests, but menus and help list only these.
const listedBuildTypes = BUILD_TYPES.filter(
  (build) => !initBuildAdapters[build].hidden,
);

export const buildFlags = listedBuildTypes.map(buildFlag);

export const parseBuildFlag = (value: string | undefined) =>
  BUILD_TYPES.find((build) => value === buildFlag(build) || value === build);

export const buildAdapterChoices = listedBuildTypes.map((value) => ({
  value,
  label: initBuildAdapters[value].label,
}));
