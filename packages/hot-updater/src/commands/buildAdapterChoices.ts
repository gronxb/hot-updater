import { BUILD_TYPES, type BuildType } from "@hot-updater/cli-tools";

export const initAdapters = {
  bare: { label: "React Native CLI", devDependencies: [] },
  expo: {
    label: "Expo (React Native)",
    devDependencies: ["@hot-updater/expo"],
  },
  "nitro-ui": { label: "Nitro UI", devDependencies: [] },
  rock: {
    label: "Rock (React Native)",
    devDependencies: ["@hot-updater/rock"],
  },
} satisfies Record<BuildType, { label: string; devDependencies: string[] }>;

// Provider initializers and existing infrastructure manifests use "bare".
export const buildFlag = (build: BuildType) =>
  build === "bare" ? "react-native-cli" : build;

export const buildFlags = BUILD_TYPES.map(buildFlag);

export const parseBuildFlag = (value: string | undefined) =>
  BUILD_TYPES.find((build) => value === buildFlag(build) || value === build);

export const buildAdapterChoices = BUILD_TYPES.map((value) => ({
  value,
  label: initAdapters[value].label,
}));
