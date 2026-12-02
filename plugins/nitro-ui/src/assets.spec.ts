import { createHash } from "node:crypto";
import {
  mkdtemp,
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { expect, it } from "vitest";

import { copyNitroUIAssets, prepareNitroUIAssets } from "./assets";

it("keeps real OTA media paths across replacements and indexes only re-encodable native resources", async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), "nitro-media-"));
  try {
    await mkdir(path.join(cwd, "src"));
    const data = Buffer.from([0x42, 0x4d, 0x10]);
    await writeFile(path.join(cwd, "src/art.bmp"), data);
    await writeFile(path.join(cwd, "src/icon.png"), data);
    await writeFile(path.join(cwd, "src/vector.xml"), "<vector/>");
    const assets = [
      "src/*.bmp",
      { from: "src/icon.png", to: "drawable-mdpi/icon.png" },
      { from: "src/vector.xml", to: "drawable-mdpi/vector.xml" },
    ];
    const output = path.join(cwd, "ota");
    await copyNitroUIAssets(cwd, "android", assets, output);
    expect(await readFile(path.join(output, "assets/src/art.bmp"))).toEqual(
      data,
    );
    expect(
      await readFile(path.join(output, "drawable-mdpi/vector.xml"), "utf8"),
    ).toBe("<vector/>");
    await prepareNitroUIAssets(cwd, "android", assets);
    const embedded = path.join(cwd, ".nitro/hot-updater/android");
    const index = JSON.parse(
      await readFile(
        path.join(embedded, "assets/hot-updater-builtin-assets.json"),
        "utf8",
      ),
    );
    expect(index.assets).toEqual({
      "drawable-mdpi/icon.png": createHash("sha256").update(data).digest("hex"),
    });
    expect(
      await readFile(
        path.join(embedded, "res/drawable-mdpi/vector.xml"),
        "utf8",
      ),
    ).toBe("<vector/>");
    await rename(path.join(cwd, "src/art.bmp"), path.join(cwd, "src/new.bmp"));
    await prepareNitroUIAssets(cwd, "android", assets);
    await expect(
      readFile(path.join(embedded, "assets/assets/src/art.bmp")),
    ).rejects.toMatchObject({ code: "ENOENT" });
    expect(
      await readFile(path.join(embedded, "assets/assets/src/new.bmp")),
    ).toEqual(data);
    await expect(
      copyNitroUIAssets(
        cwd,
        "ios",
        [{ from: "src/new.bmp", to: "assets/../Info.plist" }],
        output,
      ),
    ).rejects.toThrow("Invalid Nitro UI asset mapping");
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});
