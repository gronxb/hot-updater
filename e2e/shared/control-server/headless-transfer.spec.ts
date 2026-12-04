import { serve } from "@hono/node-server";
import { expect, it } from "vitest";

import { nitroUiFixture, reactNativeFixture } from "../target-fixtures.ts";
import { HeadlessTransfer } from "./headless-transfer.ts";

const nitroUi = nitroUiFixture.headlessLaunchShowsNoUi;
const reactNative = reactNativeFixture.headlessLaunchShowsNoUi;

it("serves the nonce prefix to its own app and holds the remainder until termination", async () => {
  const transfer = new HeadlessTransfer("staged", "123");
  expect(transfer.download("stale", "123").status).toBe(404);
  expect(transfer.download(transfer.nonce, "another-pid").status).toBe(409);
  expect(() => transfer.release()).toThrow("has not requested");
  const response = transfer.download(transfer.nonce, "123");
  const reader = response.body!.getReader();
  const first = await reader.read();
  expect(first.value?.byteLength).toBe(2048);
  expect(Buffer.from(first.value!).subarray(0, 32).toString()).toBe(
    transfer.nonce,
  );
  let finished = false;
  const tail = reader.read().then((result) => {
    finished = true;
    return result;
  });
  await Promise.resolve();
  expect(finished).toBe(false);
  transfer.release();
  const { value } = await tail;
  expect(value?.length).toBe(65_536 - 2048);
  expect(value?.at(-1)).toBe(0x43);
  expect((await reader.read()).done).toBe(true);
});

it("requires a different process, exact transfer nonce and a verified cold background launch", async () => {
  const transfer = new HeadlessTransfer("staged", "123");
  const line = `HotUpdaterE2EBackgroundTransfer:${transfer.nonce} from=123 pid=456 state=background foregroundScenes=0 windows=0 bytes=65536`;
  expect(transfer.completedInBackground(line, nitroUi)).toBe(false);
  void transfer.download(transfer.nonce, "123").body!.cancel();
  transfer.release();
  expect(transfer.completedInBackground(line, nitroUi)).toBe(true);
  expect(
    transfer.completedInBackground(line.replace("pid=456", "pid=123"), nitroUi),
  ).toBe(false);
  expect(
    transfer.completedInBackground(
      line.replace("windows=0", "windows=1"),
      nitroUi,
    ),
  ).toBe(false);
  // The React Native examples' evidence is no foreground scene alone.
  expect(
    transfer.completedInBackground(
      line.replace("windows=0", "windows=1"),
      reactNative,
    ),
  ).toBe(true);
  expect(
    transfer.completedInBackground(
      line.replace("foregroundScenes=0", "foregroundScenes=1"),
      reactNative,
    ),
  ).toBe(false);
  expect(
    transfer.completedInBackground(
      line.replace(transfer.nonce, "previous"),
      nitroUi,
    ),
  ).toBe(false);
});

it("flushes the prefix over real loopback before the background daemon receives the completed response", async () => {
  const lease = new HeadlessTransfer("new-ota", "718");
  const started = Promise.withResolvers<number>();
  const server = serve(
    {
      port: 0,
      hostname: "127.0.0.1",
      fetch: (request) =>
        lease.download(
          new URL(request.url).pathname.slice(1),
          request.headers.get("x-hot-updater-e2e-source-pid"),
        ),
    },
    ({ port }) => started.resolve(port),
  );
  try {
    const response = await fetch(
      `http://127.0.0.1:${await started.promise}/${lease.nonce}`,
      {
        headers: { "x-hot-updater-e2e-source-pid": "718" },
        signal: AbortSignal.timeout(5000),
      },
    );
    const reader = response.body!.getReader();
    const first = await reader.read();
    expect(Buffer.from(first.value!).subarray(0, 32).toString()).toBe(
      lease.nonce,
    );
    expect(lease.released).toBe(false);
    lease.release();
    const chunks = [first.value!];
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      chunks.push(next.value);
    }
    expect(Buffer.concat(chunks)).toHaveLength(65_536);
    expect(chunks.at(-1)?.at(-1)).toBe(0x43);
  } finally {
    lease.cancel();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
