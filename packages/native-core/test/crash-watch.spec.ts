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

describe
  .skipIf(process.platform === "win32")
  .each(["apple", "android"] as const)(
  "%s standalone fatal crash marker",
  (platform) => {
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
        ...(platform === "android"
          ? ["-DHU_CRASH_WATCH_TEST_ANDROID", "-Dlink=hu_test_denied_link"]
          : []),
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
      ["handled", false, true],
      ["handled-once", false, true],
      ["handled-once-fatal", true, false],
      ["handled-fatal", true, true],
      ["java-exit", true, false],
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
        if (
          mode === "normal" ||
          mode === "handled" ||
          mode === "handled-once" ||
          mode === "java-exit"
        )
          expect(result.status).toBe(0);
        else if (mode === "handled-once-fatal")
          expect(result.signal).toBe("SIGFPE");
        else if (mode === "prior") expect(result.status).toBe(128 + 6);
        else expect(result.signal).toBe("SIGABRT");
        expect(existsSync(marker)).toBe(marked);
        if (marked)
          expect(JSON.parse(readFileSync(marker, "utf8"))).toEqual(payload);
      },
    );
    it("preserves an earlier crash marker across repeated uncaught reports", () => {
      const candidate = path.join(work, "new-candidate.json");
      const marker = path.join(work, "earlier-marker.json");
      writeFileSync(candidate, "new");
      writeFileSync(marker, "original");
      expect(
        spawnSync(executable, ["java-exit", candidate, marker], { cwd: work })
          .status,
      ).toBe(0);
      expect(readFileSync(marker, "utf8")).toBe("original");
      expect(readFileSync(candidate, "utf8")).toBe("new");
    });

    it("keeps the crash marker when a recoverable signal races with a concurrent uncaught crash", () => {
      const candidate = path.join(work, "concurrent-candidate.json");
      const marker = path.join(work, "concurrent-marker.json");
      const payload = { bundleId: "concurrent", shouldRollback: true };
      writeFileSync(candidate, JSON.stringify(payload));
      const result = spawnSync(
        executable,
        ["handled-concurrent-uncaught", candidate, marker],
        { cwd: work },
      );
      expect(result.error).toBeUndefined();
      expect(result.status).toBe(0);
      expect(existsSync(marker)).toBe(true);
      expect(JSON.parse(readFileSync(marker, "utf8"))).toEqual(payload);
    });

    it.each(["ambiguous", "handoff"])(
      "attributes a fatal only to a sole foreground client (%s)",
      (mode) => {
        const named = (id: string) =>
          [
            path.join(work, mode + "-" + id + "-candidate"),
            path.join(work, mode + "-" + id + "-marker"),
          ] as const;
        const first = named("first");
        const second = named("second");
        writeFileSync(first[0], "first client");
        writeFileSync(second[0], "second client");
        expect(
          spawnSync(executable, [mode, ...first, ...second], { cwd: work })
            .signal,
        ).toBe("SIGABRT");
        expect(existsSync(first[1])).toBe(false);
        if (mode === "handoff")
          expect(readFileSync(second[1], "utf8")).toBe("second client");
        else expect(existsSync(second[1])).toBe(false);
      },
    );
  },
);
