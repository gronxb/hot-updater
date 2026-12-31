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

  const runtimeState = {
    bundleId: "running-artifact",
    minBundleId: "built-in",
    releaseId: "running-release",
    releaseLabel: 2,
    activeReleaseId: "staged-release",
    channel: "beta",
    defaultChannel: "production",
    cohort: "7",
    installId: "install",
    appVersion: "1.0.0",
    launchStatus: "UNCHANGED",
    crashHistory: ["crashed"],
  };

  it("answers React Native's getters from one native state until an operation changes it", async () => {
    const getRuntimeState = vi.fn(() => ({ ...runtimeState }));
    const setCohort = vi.fn();
    const clearCrashHistory = vi.fn(() => true);
    getHybridClass.mockReturnValue({
      getRuntimeState,
      setCohort,
      clearCrashHistory,
    });
    expect(HotUpdater.getRuntimeState()).toEqual(runtimeState);
    expect(HotUpdater.getBundleId()).toBe("staged-release");
    expect(HotUpdater.getMinBundleId()).toBe("built-in");
    expect(HotUpdater.getReleaseLabel()).toBe(2);
    expect(HotUpdater.getChannel()).toBe("beta");
    expect(HotUpdater.getDefaultChannel()).toBe("production");
    expect(HotUpdater.isChannelSwitched()).toBe(true);
    expect(HotUpdater.getInstallId()).toBe("install");
    expect(HotUpdater.getFingerprintHash()).toBeNull();
    HotUpdater.getCrashHistory().push("changed");
    expect(HotUpdater.getCrashHistory()).toEqual(["crashed"]);
    expect(getRuntimeState).toHaveBeenCalledOnce();

    HotUpdater.setCohort("qa");
    expect(setCohort).toHaveBeenCalledWith("qa");
    getRuntimeState.mockReturnValue({ ...runtimeState, cohort: "qa" });
    expect(HotUpdater.getCohort()).toBe("qa");
    expect(HotUpdater.clearCrashHistory()).toBe(true);
    getRuntimeState.mockReturnValue({ ...runtimeState, crashHistory: [] });
    expect(HotUpdater.getCrashHistory()).toEqual([]);
    expect(getRuntimeState).toHaveBeenCalledTimes(3);
  });

  it("reads the running manifest and the selections as React Native reports them", async () => {
    const receipt = {
      kind: "BUNDLE",
      releaseId: "staged-release",
      bundleId: "staged-artifact",
      channel: "beta",
      catalogId: "catalog",
      generation: 3,
    };
    const getManifest = vi.fn(() =>
      JSON.stringify({
        bundleId: "running-artifact",
        assets: {
          "index.ios.bundle": { fileHash: "hash", signature: "sig" },
          "assets/logo.png": { fileHash: "logo" },
          "": { fileHash: "blank-path" },
          "broken.png": { signature: "no-hash" },
        },
      }),
    );
    getHybridClass.mockReturnValue({
      getRuntimeState: () => runtimeState,
      getManifest,
      getActiveUpdateState: () =>
        JSON.stringify({
          activeSelection: receipt,
          stableSelection: null,
          runningSelection: receipt,
          verificationPending: true,
          highestSeenCatalogs: {},
        }),
    });
    expect(HotUpdater.getManifest()).toEqual({
      bundleId: "running-artifact",
      assets: {
        "index.ios.bundle": { fileHash: "hash", signature: "sig" },
        "assets/logo.png": { fileHash: "logo" },
      },
    });
    await expect(HotUpdater.getActiveUpdateState()).resolves.toEqual({
      activeSelection: {
        kind: "BUNDLE",
        releaseId: "staged-release",
        bundleId: "staged-artifact",
        channel: "beta",
      },
      stableSelection: null,
      verificationPending: true,
    });

    getManifest.mockReturnValue("{}");
    expect(HotUpdater.getManifest()).toEqual({
      bundleId: "running-artifact",
      assets: {},
    });
  });

  it("reports the native reason for a rejected cohort and reads the state again", () => {
    const reason = "Invalid cohort";
    const nativeError = new Error(
      `p.a: ${reason}\n\tat p.b.setCohort(Unknown Source:5)\n`,
    );
    const getRuntimeState = vi.fn(() => runtimeState);
    getHybridClass.mockReturnValue({
      getRuntimeState,
      setCohort: () => {
        throw nativeError;
      },
    });
    HotUpdater.getRuntimeState();
    expect(() => HotUpdater.setCohort("??")).toThrow(reason);
    HotUpdater.getCohort();
    expect(getRuntimeState).toHaveBeenCalledTimes(2);
  });

  it("reports this launch's transition as React Native's notifyAppReady does", () => {
    const launch = (value: object) =>
      getHybridClass.mockReturnValue({
        getPluginContext: () =>
          JSON.stringify({ minBundleId: "built-in", launch: value }),
      });
    launch({ status: "PENDING" });
    expect(HotUpdater.notifyAppReady()).toEqual({ status: "UNCHANGED" });
    launch({
      status: "RECOVERED",
      fromBundleId: "crashed",
      fromReleaseId: "release",
      toBundleId: "00000000-0000-0000-0000-000000000000",
    });
    expect(HotUpdater.notifyAppReady()).toEqual({
      status: "RECOVERED",
      fromBundleId: "crashed",
      fromReleaseId: "release",
      toBundleId: "built-in",
    });
  });

  it("marks an installed update until the channel resets, and reloads natively", async () => {
    const reload = vi.fn();
    getHybridClass.mockReturnValue({ checkForUpdate, resetChannel, reload });
    checkForUpdate.mockResolvedValue({
      id: "release",
      status: "UPDATE",
      transitionKind: "INSTALL",
      updateBundle: async () => true,
    });
    const update = await HotUpdater.checkForUpdate({
      updateStrategy: "appVersion",
    });
    expect(HotUpdater.isUpdateDownloaded()).toBe(false);
    await update!.updateBundle();
    expect(HotUpdater.isUpdateDownloaded()).toBe(true);
    await HotUpdater.reload();
    expect(reload).toHaveBeenCalledOnce();
    resetChannel.mockResolvedValue(true);
    await HotUpdater.resetChannel();
    expect(HotUpdater.isUpdateDownloaded()).toBe(false);
  });

  it("doesn't mark a release adopted by the running bundle as downloaded", async () => {
    checkForUpdate.mockResolvedValue({
      id: "release",
      status: "UPDATE",
      transitionKind: "ADOPT_RELEASE",
      updateBundle: async () => true,
    });
    const update = await HotUpdater.checkForUpdate({
      updateStrategy: "appVersion",
    });
    expect(await update!.updateBundle()).toBe(true);
    expect(HotUpdater.isUpdateDownloaded()).toBe(false);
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
    expect(checkForUpdate).toHaveBeenCalledWith(
      "appVersion",
      undefined,
      "beta",
      undefined,
      undefined,
      undefined,
    );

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

  it("reports native reset success", async () => {
    resetChannel.mockResolvedValue(true);
    expect(await HotUpdater.resetChannel()).toBe(true);
    expect(resetChannel).toHaveBeenCalledOnce();
  });

  it("checks with the binary's namespaced compatibility key without init", async () => {
    checkForUpdate.mockResolvedValue(undefined);
    globalThis.__nitroUIFramework = { id: "framework-a" };
    await HotUpdater.checkForUpdate({
      updateStrategy: "fingerprint",
      channel: "beta",
    });
    expect(checkForUpdate).toHaveBeenCalledWith(
      "fingerprint",
      "nitro-ui.static-framework.v1:framework-a",
      "beta",
      undefined,
      undefined,
      undefined,
    );

    // A Debug build has no static framework and can only run releases that require no key.
    globalThis.__nitroUIFramework = undefined;
    await HotUpdater.checkForUpdate({ updateStrategy: "appVersion" });
    expect(checkForUpdate).toHaveBeenLastCalledWith(
      "appVersion",
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    );
  });

  it("explains the required native integration when the app binary lacks it", async () => {
    hasHybridClass.mockReturnValue(false);
    await expect(
      HotUpdater.checkForUpdate({ updateStrategy: "appVersion" }),
    ).rejects.toThrow("Rebuild the native app");
    expect(getHybridClass).not.toHaveBeenCalled();
  });

  it("configures manualLaunchConfirmation and confirms launch while clearing cached runtime state", () => {
    const setManualLaunchConfirmation = vi.fn();
    const confirmLaunch = vi.fn();
    const getRuntimeState = vi
      .fn()
      .mockReturnValueOnce({ ...runtimeState, launchStatus: "PENDING" })
      .mockReturnValueOnce({ ...runtimeState, launchStatus: "UPDATE_APPLIED" });
    getHybridClass.mockReturnValue({
      setManualLaunchConfirmation,
      confirmLaunch,
      getRuntimeState,
    });

    const updater = HotUpdater.init({ manualLaunchConfirmation: true });
    expect(setManualLaunchConfirmation).toHaveBeenCalledWith(true);

    expect(updater.getRuntimeState().launchStatus).toBe("PENDING");
    updater.confirmLaunch();
    expect(confirmLaunch).toHaveBeenCalledOnce();
    // Cached snapshot was cleared so the next getter reads fresh native state.
    expect(updater.getBundleId()).toBe("staged-release");
    expect(getRuntimeState).toHaveBeenCalledTimes(2);
  });

  it("rejects manualLaunchConfirmation: true on older binaries while keeping false and confirmLaunch safe", () => {
    getHybridClass.mockReturnValue({ checkForUpdate });

    expect(() => HotUpdater.init({ manualLaunchConfirmation: true })).toThrow(
      /Rebuild the native app.*manualLaunchConfirmation/,
    );
    expect(() =>
      HotUpdater.init({ manualLaunchConfirmation: false }),
    ).not.toThrow();
    expect(() => HotUpdater.confirmLaunch()).not.toThrow();
  });

  // Runs last: init keeps the server for the rest of the module's life, as in an app.
  it("sends the server from init with every check", async () => {
    expect(() => HotUpdater.init({ baseURL: "updates.example.com" })).toThrow(
      "http(s) baseURL",
    );
    checkForUpdate.mockResolvedValue(undefined);
    globalThis.__nitroUIFramework = { id: "framework-a" };
    const updater = HotUpdater.init({
      baseURL: "https://updates.example.com/hot-updater",
      requestHeaders: { "x-api-key": "client-key" },
    });

    await updater.checkForUpdate({
      updateStrategy: "appVersion",
      channel: "beta",
    });
    expect(checkForUpdate).toHaveBeenCalledWith(
      "appVersion",
      "nitro-ui.static-framework.v1:framework-a",
      "beta",
      "https://updates.example.com/hot-updater",
      JSON.stringify({ "x-api-key": "client-key" }),
      5000,
    );
  });
});
