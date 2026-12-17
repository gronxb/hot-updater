import fs from "node:fs/promises";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";

import { expect, it } from "vitest";

import {
  defaultProfileShell,
  profileService,
  profileServiceCleanupReceipt,
} from "./profile-service.ts";

it("selects a platform-appropriate default shell for macOS and Linux runners", () => {
  expect(defaultProfileShell("darwin")).toBe("/bin/zsh");
  expect(defaultProfileShell("linux")).toBe("/bin/bash");
});

it("boots the prepared provider after restoring its env and receipts a clean shutdown", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "hu-profile-service-"));
  const port = await new Promise<number>((resolve, reject) => {
    const socket = createServer();
    socket.once("error", reject);
    socket.listen(0, "127.0.0.1", () => {
      const address = socket.address();
      if (!address || typeof address === "string")
        throw new Error("No TCP port");
      socket.close((error) => (error ? reject(error) : resolve(address.port)));
    });
  });
  const script = path.join(root, "provider.cjs");
  const config = path.join(root, "service.json");
  await fs.writeFile(
    path.join(root, ".env"),
    "SERVICE_CUSTOM_VAR=owned-provider-env\n",
  );
  await fs.writeFile(
    script,
    `
    const body = require("node:fs").readFileSync(".env", "utf8") + "|" + (process.env.SERVICE_CUSTOM_VAR || "missing");
    require("node:http").createServer((req, res) => res.end(body))
      .listen(${port}, "127.0.0.1");
  `,
  );
  const readyUrl = `http://127.0.0.1:${port}/`;
  await fs.writeFile(
    config,
    JSON.stringify({
      cwd: root,
      command: `exec '${process.execPath}' '${script}'`,
      cleanupCommand: "rm -f .env",
      envPath: path.join(root, ".env"),
      readyUrl,
    }),
  );
  const run = profileService(config, root, "provider-run", "/bin/sh").start({
    signal: AbortSignal.timeout(10_000),
  });
  try {
    const yielded = await run.next();
    expect(yielded).toEqual({ done: false, value: { readyUrl } });
    expect(await (await fetch(readyUrl)).text()).toBe(
      "SERVICE_CUSTOM_VAR=owned-provider-env\n|owned-provider-env",
    );
    await run.return();
    await expect(fetch(readyUrl)).rejects.toThrow();
    await expect(fs.access(path.join(root, ".env"))).rejects.toMatchObject({
      code: "ENOENT",
    });
    expect(
      JSON.parse(
        await fs.readFile(
          path.join(root, profileServiceCleanupReceipt),
          "utf8",
        ),
      ),
    ).toBe("provider-run");
  } finally {
    await run.return();
    await fs.rm(root, { recursive: true, force: true });
  }
});
