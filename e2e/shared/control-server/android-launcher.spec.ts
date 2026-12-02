import { expect, it, vi } from "vitest";

import { startAndroidLauncher } from "./android-launcher.ts";

const appId = "com.hotupdaterexample";
const component = appId + "/.MainActivity";
const main = [
  "-a",
  "android.intent.action.MAIN",
  "-c",
  "android.intent.category.LAUNCHER",
];

it("reopens the brownfield host after a widget crash on an emulator with no physical keys", () => {
  const shell = vi
    .fn()
    .mockReturnValueOnce(`priority=0 isDefault=false\r\n${component}\r\n`)
    .mockReturnValueOnce("Status: ok");
  expect(startAndroidLauncher(appId, [], shell)).toBe("Status: ok");
  expect(shell.mock.calls).toEqual([
    [["cmd", "package", "resolve-activity", "--brief", ...main, "-p", appId]],
    [["am", "start", "-W", ...main, "-n", `'${component}'`]],
  ]);
});

it("keeps the resolved alias and runtime intent arguments intact in the device shell", () => {
  const shell = vi
    .fn()
    .mockReturnValueOnce(appId + "/dev.host.Activity$Alias")
    .mockReturnValueOnce("Status: ok");
  startAndroidLauncher(appId, ["--es", "channel", "one two"], shell);
  expect(shell.mock.calls[1]?.[0]).toEqual([
    "am",
    "start",
    "-W",
    ...main,
    "-n",
    "'com.hotupdaterexample/dev.host.Activity$Alias'",
    "'--es'",
    "'channel'",
    "'one two'",
  ]);
});

it.each([
  "No activity found",
  "android/com.android.internal.app.ResolverActivity",
])("refuses a missing or foreign launcher (%s)", (resolved) => {
  const shell = vi.fn().mockReturnValue(resolved);
  expect(() => startAndroidLauncher(appId, [], shell)).toThrow(
    "No launcher activity resolved",
  );
  expect(shell).toHaveBeenCalledTimes(1);
});

it("surfaces ActivityManager errors even if adb exited successfully", () => {
  const shell = vi
    .fn()
    .mockReturnValueOnce(component)
    .mockReturnValueOnce("Error: Activity not started");
  expect(() => startAndroidLauncher(appId, [], shell)).toThrow(
    "Error: Activity not started",
  );
});

it("validates the package name before passing it to the device shell", () => {
  const shell = vi.fn();
  expect(() => startAndroidLauncher("other package", [], shell)).toThrow(
    "Invalid Android application ID",
  );
  expect(shell).not.toHaveBeenCalled();
});
