import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { describe, expect, it, vi } from "vitest";

import { signalProcessGroup } from "../shared/process-group.ts";
import { localCommand } from "./prepare.ts";

describe("signalProcessGroup", () => {
  it("ignores ESRCH on all platforms", () => {
    const esrch = Object.assign(new Error("kill ESRCH"), { code: "ESRCH" });
    const kill = vi.fn(() => {
      throw esrch;
    });
    const childKill = vi.fn();

    expect(() =>
      signalProcessGroup(
        { pid: 1234, exitCode: 0, signalCode: null, kill: childKill },
        "SIGKILL",
        { kill: kill as unknown as typeof process.kill, platform: "linux" },
      ),
    ).not.toThrow();
    expect(kill).toHaveBeenCalledWith(-1234, "SIGKILL");
    expect(childKill).not.toHaveBeenCalled();
  });

  it("ignores darwin EPERM after the group leader has already exited", () => {
    const eperm = Object.assign(new Error("kill EPERM"), { code: "EPERM" });
    const kill = vi.fn(() => {
      throw eperm;
    });
    const childKill = vi.fn();

    expect(() =>
      signalProcessGroup(
        { pid: 4321, exitCode: null, signalCode: "SIGTERM", kill: childKill },
        "SIGKILL",
        { kill: kill as unknown as typeof process.kill, platform: "darwin" },
      ),
    ).not.toThrow();
    expect(childKill).not.toHaveBeenCalled();
  });

  it("falls back to direct child.kill on darwin EPERM when the leader has not exited", () => {
    const eperm = Object.assign(new Error("kill EPERM"), { code: "EPERM" });
    const kill = vi.fn(() => {
      throw eperm;
    });
    const childKill = vi.fn(() => true);

    expect(() =>
      signalProcessGroup(
        { pid: 4321, exitCode: null, signalCode: null, kill: childKill },
        "SIGTERM",
        { kill: kill as unknown as typeof process.kill, platform: "darwin" },
      ),
    ).not.toThrow();
    expect(childKill).toHaveBeenCalledWith("SIGTERM");
  });

  it("rethrows EPERM on non-darwin platforms", () => {
    const eperm = Object.assign(new Error("kill EPERM"), { code: "EPERM" });
    const kill = vi.fn(() => {
      throw eperm;
    });

    expect(() =>
      signalProcessGroup(
        { pid: 4321, exitCode: 0, signalCode: null, kill: vi.fn() },
        "SIGKILL",
        { kill: kill as unknown as typeof process.kill, platform: "linux" },
      ),
    ).toThrow("kill EPERM");
  });

  it("does not fail when sweeping a detached group whose descendants are exiting", async () => {
    for (let attempt = 0; attempt < 15; attempt += 1) {
      const child = spawn(
        process.execPath,
        [
          "-e",
          `const { spawn } = require("node:child_process");
           for (let k = 0; k < 4; k++) {
             spawn(process.execPath, ["-e", "process.on('SIGTERM', () => process.exit(0)); setInterval(() => {}, 1000)"], { stdio: "ignore" });
           }
           process.on("SIGTERM", () => process.exit(0));
           setInterval(() => {}, 1000);`,
        ],
        { detached: true, stdio: "ignore" },
      );
      await sleep(120);
      const exited = new Promise<void>((resolve) => {
        child.once("exit", () => resolve());
      });
      signalProcessGroup(child, "SIGTERM");
      await exited;
      expect(() => signalProcessGroup(child, "SIGKILL")).not.toThrow();
    }
  }, 15_000);
});

describe("local preparation cancellation", () => {
  it("kills an owned compiler descendant even when its wrapper exits on SIGTERM", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "hu-local-cancel-"));
    const pidPath = path.join(dir, "child.pid");
    const cancellation = new AbortController();
    let descendant: number | undefined;
    const childScript = `require("node:fs").writeFileSync(process.argv[1], String(process.pid)); process.on("SIGTERM", () => {}); setInterval(() => {}, 1000);`;
    const wrapper = `require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(childScript)}, process.argv[1]], { stdio: "inherit" }); process.on("SIGTERM", () => process.exit(0)); setInterval(() => {}, 1000);`;
    const command = localCommand(process.execPath, ["-e", wrapper, pidPath], {
      cwd: dir,
      env: process.env,
      signal: cancellation.signal,
      capture: true,
    });
    // Attach the rejection handler before requesting cancellation.
    const result = command.catch((error: unknown) => error);
    try {
      const deadline = Date.now() + 5_000;
      while (Date.now() < deadline) {
        try {
          descendant = Number(await fs.readFile(pidPath, "utf8"));
          break;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
          await sleep(20);
        }
      }
      expect(descendant).toBeGreaterThan(0);
      cancellation.abort(new Error("cancel during native build"));
      expect(await result).toMatchObject({
        message: "cancel during native build",
      });
      await expect
        .poll(
          () => {
            try {
              process.kill(descendant!, 0);
              return true;
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code !== "ESRCH")
                throw error;
              return false;
            }
          },
          { timeout: 5_000 },
        )
        .toBe(false);
    } finally {
      cancellation.abort();
      await result;
      if (descendant) {
        try {
          process.kill(descendant, "SIGKILL");
        } catch {
          /* Already stopped. */
        }
      }
      await fs.rm(dir, { recursive: true, force: true });
    }
  }, 15_000);
});
