import { beforeEach, describe, expect, it, vi } from "vitest";

const { hasHybridClass, getHybridClass, checkForUpdate, resetChannel } =
  vi.hoisted(() => ({
    hasHybridClass: vi.fn(),
    getHybridClass: vi.fn(),
    checkForUpdate: vi.fn(),
    resetChannel: vi.fn(),
  }));

vi.mock("nitro-core", () => ({
  NitroModules: { hasHybridClass, getHybridClass },
}));

import { HotUpdater } from "./index";

describe("Nitro UI app SDK", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    hasHybridClass.mockReturnValue(true);
    getHybridClass.mockReturnValue({ checkForUpdate, resetChannel });
  });

  it("reads the running receipt even while a different release is staged", async () => {
    const state = {
      bundleId: "running-artifact",
      releaseId: "running-release",
      releaseLabel: 2,
      activeReleaseId: "staged-release",
    };
    const setCohort = vi.fn().mockResolvedValue(undefined);
    getHybridClass.mockReturnValue({
      getRuntimeState: () => Promise.resolve(state),
      setCohort,
    });
    expect(await HotUpdater.getRuntimeState()).toEqual(state);
    expect(await HotUpdater.setCohort("qa")).toBe(true);
    expect(setCohort).toHaveBeenCalledWith("qa");
  });

  it("detects state and cohort methods when OTA JavaScript runs on an older binary", async () => {
    expect(await HotUpdater.getRuntimeState()).toBeNull();
    expect(await HotUpdater.setCohort("qa")).toBe(false);
  });

  it("keeps diagnostics optional on an older binary and preserves the last report when the catalog has no update", async () => {
    vi.useFakeTimers();
    try {
      const notify = vi.fn();
      const off = HotUpdater.addListener("onInstallProgress", notify);
      expect(vi.getTimerCount()).toBe(0);
      off();
      await expect(HotUpdater.getLastInstallReport()).resolves.toBeNull();
      const last = {
        bundleId: "a",
        releaseId: "r",
        outcome: "staged",
        durationMs: 2,
        downloadedBytes: 0,
        transfers: [],
        patchFallback: false,
      };
      const getLastInstallReport = vi.fn(() => JSON.stringify(last));
      getHybridClass.mockReturnValue({ checkForUpdate, getLastInstallReport });
      checkForUpdate.mockResolvedValue(undefined);
      await expect(
        HotUpdater.checkForUpdate({ updateStrategy: "appVersion" }),
      ).resolves.toBeNull();
      await expect(HotUpdater.getLastInstallReport()).resolves.toEqual(last);
      expect(notify).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the update API on binaries built before client plugins", async () => {
    expect(HotUpdater.supportsClientPlugins()).toBe(false);
    const updater = HotUpdater.init({ plugins: [] });
    checkForUpdate.mockResolvedValue(null);
    await expect(
      updater.checkForUpdate({ updateStrategy: "appVersion" }),
    ).resolves.toBeNull();
  });

  it("stages the handle from that check even after checking another release", async () => {
    const apply = vi.fn(function (this: { id: string }) {
      return this.id === "release-one";
    });
    const handle = {
      id: "release-one",
      releaseId: "release-one",
      message: "First",
      shouldForceUpdate: false,
      status: "UPDATE",
      transitionKind: "ADOPT_RELEASE",
      updateBundle: apply,
    };
    checkForUpdate.mockResolvedValueOnce(handle).mockResolvedValueOnce({
      ...handle,
      id: "release-two",
      transitionKind: "INSTALL",
    });

    const update = await HotUpdater.checkForUpdate({
      updateStrategy: "appVersion",
      channel: "beta",
    });
    expect(update).toMatchObject({
      id: "release-one",
      message: "First",
      transitionKind: "ADOPT_RELEASE",
    });
    expect(checkForUpdate).toHaveBeenCalledWith("appVersion", "beta");

    await HotUpdater.checkForUpdate({ updateStrategy: "fingerprint" });
    const { updateBundle } = update!;
    expect(await updateBundle()).toBe(true);
    expect(apply.mock.contexts).toEqual([handle]);
  });

  it("reports the native reason when a captured release loses its selection guard on Android", async () => {
    const reason =
      "Release catalog selection became stale before it was committed";
    const nativeError = new Error(
      `p.a: ${reason}\n\tat p.b.commit(Unknown Source:5)\n`,
    );
    checkForUpdate.mockResolvedValue({
      id: "old-release",
      status: "UPDATE",
      updateBundle: () => Promise.reject(nativeError),
    });
    const captured = await HotUpdater.checkForUpdate({
      updateStrategy: "appVersion",
    });
    await expect(captured!.updateBundle()).rejects.toMatchObject({
      message: reason,
      cause: nativeError,
    });
  });

  it("returns null for no change and rejects a failed check", async () => {
    checkForUpdate
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("offline"));
    const options = { updateStrategy: "appVersion" } as const;
    expect(await HotUpdater.checkForUpdate(options)).toBeNull();
    await expect(HotUpdater.checkForUpdate(options)).rejects.toThrow("offline");
  });

  it("returns no selection after a handler receives the rejected native catalog check", async () => {
    const onError = vi.fn();
    const cause = new Error(
      "java.io.IOException: unexpected end of stream\n\tat okhttp3.RealCall.run(Unknown Source:3)",
    );
    checkForUpdate.mockRejectedValue(cause);
    await expect(
      HotUpdater.checkForUpdate({ updateStrategy: "appVersion", onError }),
    ).resolves.toBeNull();
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ message: "unexpected end of stream", cause }),
    );
    const failure = new Error("retry later");
    onError.mockImplementation(() => {
      throw failure;
    });
    await expect(
      HotUpdater.checkForUpdate({ updateStrategy: "appVersion", onError }),
    ).rejects.toBe(failure);
  });

  it("keeps native binding, argument and installation failures outside the check handler", async () => {
    const onError = vi.fn();
    const options = { updateStrategy: "appVersion", onError } as const;
    hasHybridClass.mockReturnValueOnce(false);
    await expect(HotUpdater.checkForUpdate(options)).rejects.toThrow("Rebuild");
    checkForUpdate.mockImplementationOnce(() => {
      throw new TypeError("Invalid strategy");
    });
    await expect(HotUpdater.checkForUpdate(options)).rejects.toThrow(
      "Invalid strategy",
    );
    checkForUpdate.mockResolvedValue({
      id: "staged",
      status: "UPDATE",
      updateBundle: async () => {
        throw new Error("invalid signature");
      },
    });
    const update = await HotUpdater.checkForUpdate(options);
    await expect(update!.updateBundle()).rejects.toThrow("invalid signature");
    expect(onError).not.toHaveBeenCalled();
  });

  it("propagates a stale install and a failed install", async () => {
    const updateBundle = vi
      .fn()
      .mockResolvedValueOnce(false)
      .mockRejectedValueOnce(new Error("verification failed"));
    checkForUpdate.mockResolvedValue({
      id: "release",
      status: "UPDATE",
      shouldForceUpdate: false,
      updateBundle,
    });
    const update = await HotUpdater.checkForUpdate({
      updateStrategy: "appVersion",
    });
    expect(update?.transitionKind).toBeUndefined();
    expect(await update!.updateBundle()).toBe(false);
    await expect(update!.updateBundle()).rejects.toThrow("verification failed");
  });

  it("reports native reset success and gracefully declines an older binding without reset", async () => {
    resetChannel.mockResolvedValue(true);
    expect(await HotUpdater.resetChannel()).toBe(true);
    expect(resetChannel).toHaveBeenCalledOnce();
    getHybridClass.mockReturnValue({ checkForUpdate });
    expect(await HotUpdater.resetChannel()).toBe(false);
  });

  it("explains the required native integration when the app binary lacks it", async () => {
    hasHybridClass.mockReturnValue(false);
    await expect(
      HotUpdater.checkForUpdate({ updateStrategy: "appVersion" }),
    ).rejects.toThrow("Rebuild the native app");
    expect(getHybridClass).not.toHaveBeenCalled();
  });
  // Runs last: init keeps the server for the rest of the module's life, as in an app.
  it("sends the server from init with every check, and keeps older binaries on their native server", async () => {
    expect(() => HotUpdater.init({ baseURL: "updates.example.com" })).toThrow(
      "http(s) baseURL",
    );
    const checkForUpdateFrom = vi.fn().mockResolvedValue(undefined);
    getHybridClass.mockReturnValue({ checkForUpdate, checkForUpdateFrom });
    const updater = HotUpdater.init({
      baseURL: "https://updates.example.com/hot-updater",
      requestHeaders: { "x-api-key": "client-key" },
    });

    await updater.checkForUpdate({
      updateStrategy: "appVersion",
      channel: "beta",
    });
    expect(checkForUpdateFrom).toHaveBeenCalledWith(
      "https://updates.example.com/hot-updater",
      JSON.stringify({ "x-api-key": "client-key" }),
      5000,
      "appVersion",
      "beta",
    );
    expect(checkForUpdate).not.toHaveBeenCalled();

    // Legacy: a binary built before checkForUpdateFrom checks its native client's server.
    getHybridClass.mockReturnValue({ checkForUpdate });
    checkForUpdate.mockResolvedValue(undefined);
    await HotUpdater.checkForUpdate({ updateStrategy: "fingerprint" });
    expect(checkForUpdate).toHaveBeenCalledWith("fingerprint", undefined);
  });
});
