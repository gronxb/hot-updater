import { HotUpdater } from "@hot-updater/nitro-ui";
import { Platform } from "nitro-ui-core";
import { Image, Text, type FontAsset } from "nitro-ui-renderer";
import {
  Fonts,
  ImageFactory,
  type Image as NativeImage,
} from "nitro-ui-renderer/hybrids";
import { useEffect, useState } from "react";

const fixtureFont = "qaFixtureH" as FontAsset;

export function OtaImage() {
  const [image, setImage] = useState<NativeImage | null>(null);
  const [failure, setFailure] = useState("");
  useEffect(() => {
    let mounted = true;
    async function decode() {
      const bytes = await HotUpdater.readAsset(
        "assets/src/test/_fixture-multi-asset-a.bmp",
      );
      const decoded = await ImageFactory.loadFromEncodedImageDataAsync(bytes);
      const fontPath = Platform.select({
        ios: "assets/src/test/builtin_reuse.ttf",
        android: "font/src_test_builtin_reuse.ttf",
      });
      Fonts.registerFont(fixtureFont, await HotUpdater.readAsset(fontPath));
      if (mounted) setImage(decoded);
    }
    void decode().catch((error) => {
      if (mounted) setFailure(String(error));
    });
    return () => {
      mounted = false;
    };
  }, []);
  return (
    <>
      {image ? (
        <>
          <Image image={image} layout={{ width: 64, height: 64 }} />
          <Text font={fixtureFont}>H</Text>
        </>
      ) : null}
      <Text>{`runtime-ota-image: ${image ? `${image.width}x${image.height}` : failure || "decoding"}`}</Text>
    </>
  );
}
