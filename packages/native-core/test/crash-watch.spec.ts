import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

describe.skipIf(process.platform === "win32")(
  "standalone fatal crash marker",
  () => {
    let work: string;
    let executable: string;
    const source = path.resolve(
      import.meta.dirname,
      "../apple/Sources/HotUpdaterCrashMarker",
    );
    beforeAll(() => {
      work = mkdtempSync(path.join(tmpdir(), "hot-updater-crash-watch-"));
      executable = path.join(work, "watch");
      execFileSync("cc", [
        "-std=gnu11",
        "-pthread",
        "-I",
        path.join(source, "include"),
        path.join(source, "HotUpdaterCrashMarker.c"),
        path.join(import.meta.dirname, "crash-watch.c"),
        "-o",
        executable,
      ]);
    });
    afterAll(() => {
      if (work) rmSync(work, { recursive: true, force: true });
    });

    it.each([
      ["normal", false, true],
      ["headless", false, true],
      ["unverified", true, true],
      ["verified", true, false],
      ["prior", true, true],
    ] as const)(
      "records the current candidate only on a fatal foreground exit (%s)",
      (mode, marked, rollback) => {
        const marker = path.join(work, mode + "-marker.json");
        const candidate = path.join(work, mode + "-candidate.json");
        const payload = { bundleId: mode, shouldRollback: rollback };
        writeFileSync(candidate, JSON.stringify(payload));
        const result = spawnSync(executable, [mode, candidate, marker], {
          cwd: work,
        });
        expect(result.error).toBeUndefined();
        if (mode === "normal") expect(result.status).toBe(0);
        else if (mode === "prior") expect(result.status).toBe(128 + 6);
        else expect(result.signal).toBe("SIGABRT");
        expect(existsSync(marker)).toBe(marked);
        if (marked)
          expect(JSON.parse(readFileSync(marker, "utf8"))).toEqual(payload);
      },
    );
  },
);
