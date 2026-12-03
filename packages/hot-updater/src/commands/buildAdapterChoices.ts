import {
  BUILD_TYPES,
  type BuildType,
  initBuildAdapters,
} from "@hot-updater/cli-tools";

// The flag can differ from the ID saved in older infrastructure manifests.
export const buildFlag = (build: BuildType) => initBuildAdapters[build].flag;

export const buildFlags = BUILD_TYPES.map(buildFlag);

export const parseBuildFlag = (value: string | undefined) =>
  BUILD_TYPES.find((build) => value === buildFlag(build) || value === build);

export const buildAdapterChoices = BUILD_TYPES.map((value) => ({
  value,
  label: initBuildAdapters[value].label,
}));
