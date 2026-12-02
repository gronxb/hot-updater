import { HotUpdater } from "@hot-updater/nitro-ui";
import { Image, Text } from "nitro-ui-renderer";
import {
  ImageFactory,
  type Image as NativeImage,
} from "nitro-ui-renderer/hybrids";
import { useEffect, useState } from "react";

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
        <Image image={image} layout={{ width: 64, height: 64 }} />
      ) : null}
      <Text>{`runtime-ota-image: ${image ? `${image.width}x${image.height}` : failure || "decoding"}`}</Text>
    </>
  );
}
