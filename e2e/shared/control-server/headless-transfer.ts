// One live background transfer per device controller. The background URLSession
// daemon receives a prefix before the app stops and the rest only after release.
import { randomBytes } from "node:crypto";

export class HeadlessTransfer {
  readonly nonce = randomBytes(16).toString("hex");
  readonly bundleId: string;
  readonly originalPid: string;
  requested = false;
  released = false;
  private readonly finish = Promise.withResolvers<boolean>();

  constructor(bundleId: string, originalPid: string) {
    this.bundleId = bundleId;
    this.originalPid = originalPid;
  }

  download(nonce: string, sourcePid: string | null): Response {
    if (nonce !== this.nonce) return new Response(null, { status: 404 });
    if (sourcePid !== this.originalPid)
      return new Response(null, { status: 409 });
    this.requested = true;
    const bytes = Buffer.alloc(65_536, 0x61);
    bytes.write(this.nonce, 0, "ascii");
    bytes[bytes.length - 1] = 0x43;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        controller.enqueue(bytes.subarray(0, 2048));
        void this.finish.promise.then((deliver) => {
          if (cancelled) return;
          if (deliver) controller.enqueue(bytes.subarray(2048));
          controller.close();
        });
      },
      cancel: () => {
        cancelled = true;
      },
    });
    return new Response(body, {
      headers: {
        "content-length": String(bytes.length),
        "content-type": "application/octet-stream",
        "cache-control": "no-store",
      },
    });
  }

  release() {
    if (!this.requested)
      throw new Error("URLSession has not requested its background transfer");
    this.released = true;
    this.finish.resolve(true);
  }

  cancel() {
    this.finish.resolve(false);
  }

  // Logged by the shared app helper only after it verifies the full payload.
  // A process other than the app's, in the background with no foreground
  // scene, ran it, and the target's own evidence shows no UI
  // (`E2eTargetFixture.headlessLaunchShowsNoUi`).
  completedInBackground(
    logs: string,
    showsNoUi: (observation: { windows: number }) => boolean,
  ) {
    const match = new RegExp(
      `HotUpdaterE2EBackgroundTransfer:${this.nonce} from=(\\d+) pid=(\\d+) state=background foregroundScenes=0 windows=(\\d+) bytes=65536`,
    ).exec(logs);
    return (
      this.released &&
      match?.[1] === this.originalPid &&
      match[2] !== this.originalPid &&
      showsNoUi({ windows: Number(match[3]) })
    );
  }
}
