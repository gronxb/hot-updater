import { Image, Text } from "nitro-ui-renderer";
import type { ImageLoader } from "nitro-ui-renderer/hybrids";
import { useEffect, useState } from "react";

import builtInImage from "../test/builtin_reuse.png";
import uncrunchedBuiltInImage from "../test/builtin_reuse_uncrunched.png";
import otaImage from "../test/_fixture-multi-asset-a.png";

function useImageSize(image: ImageLoader) {
  const [size, setSize] = useState("decoding");
  useEffect(() => {
    let mounted = true;
    image.loadImage().then(
      (loaded) => {
        if (mounted) setSize(`${loaded.width}x${loaded.height}`);
      },
      (error: unknown) => {
        if (mounted) setSize(String(error));
      },
    );
    return () => {
      mounted = false;
    };
  }, [image]);
  return size;
}

export function OtaImage() {
  const size = useImageSize(otaImage);
  return (
    <>
      <Image image={otaImage} layout={{ width: 64, height: 64 }} />
      <Image image={builtInImage} layout={{ width: 24, height: 24 }} />
      <Image image={uncrunchedBuiltInImage} layout={{ width: 24, height: 24 }} />
      <Text>{`runtime-ota-image: ${size}`}</Text>
    </>
  );
}
