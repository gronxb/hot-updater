import { prepareNitroUIAssets } from "@hot-updater/nitro-ui/adapter";

const dynamicImages = "src/test/**/*.bmp";
const androidResource = (file, directory) => ({
  from: "src/test/" + file,
  to: directory + "/src_test_" + file,
});
export const otaAssets = {
  ios: [dynamicImages, "src/test/builtin_reuse*.{png,ttf,xml}"],
  android: [
    dynamicImages,
    androidResource("builtin_reuse.png", "drawable-mdpi"),
    androidResource("builtin_reuse_uncrunched.png", "drawable-mdpi"),
    androidResource("builtin_reuse_vector.xml", "drawable-mdpi"),
    androidResource("builtin_reuse.ttf", "font"),
  ],
};
if (import.meta.main) {
  const platform = process.argv[2];
  if (platform !== "ios" && platform !== "android")
    throw new Error("Expected ios or android.");
  await prepareNitroUIAssets(import.meta.dir, platform, otaAssets);
}
