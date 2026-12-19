import { INVALID_COHORT_ERROR_MESSAGE } from "@hot-updater/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nativeModuleMock = vi.hoisted(() => {
  const getManifest = vi.fn<() => Record<string, unknown> | string>();
  const getCrashHistory = vi.fn<() => string[] | string>(() => []);

  return {
    getActiveUpdateState: vi.fn<() => unknown>(),
    clearCrashHistory: vi.fn(() => true),
    getBaseURL: vi.fn<() => string | null>(() => null),
    getBundleId: vi.fn<() => string | null>(() => "bundle-id"),
    getCohort: vi.fn<() => string>(() => "123"),
    getInstallId: vi.fn<() => string>(() => "install-id"),
    getStorageItem: vi.fn<(key: string) => string | null>(() => null),
    getManifest,
    getCrashHistory,
    getConstants: vi.fn(() => ({
      APP_VERSION: null as string | null,
      CHANNEL: "production",
      DEFAULT_CHANNEL: "production",
      FINGERPRINT_HASH: null as string | null,
      MIN_BUNDLE_ID: "min-bundle-id",
    })),
    notifyAppReady: vi.fn(),
    reload: vi.fn(),
    reloadProcess: vi.fn(),
    resetChannel: vi.fn(),
    isReleaseSelectionCurrent: vi.fn<(guard: unknown) => boolean>(() => true),
    setCohort: vi.fn(),
    setStorageItem: vi.fn<(key: string, value: string | null) => void>(),
    setBundleURL: vi.fn(),
    switchChannel: vi.fn(),
    updateBundle: vi.fn(),
  };
});

const platformMock = vi.hoisted(() => ({ OS: "ios" }));

vi.mock("react-native", () => ({
  NativeEventEmitter: class {
    addListener() {
      return { remove: () => {} };
    }
  },
  Platform: platformMock,
}));

vi.mock("./specs/NativeHotUpdater", () => ({
  default: nativeModuleMock,
}));

it("permits install report queries and listeners on binaries built before install reporting", async () => {
  vi.useFakeTimers();
  try {
    const { addListener, getLastInstallReport } = await import("./native");
    const notify = vi.fn();
    const unsubscribe = addListener("onInstallProgress", notify);
    expect(vi.getTimerCount()).toBe(0);
    unsubscribe();
    await expect(getLastInstallReport()).resolves.toBeNull();
    expect(notify).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it("publishes the current native install and reads its terminal report after the snapshot clears", async () => {
  vi.useFakeTimers();
  const selection = {
    releaseId: "release",
    bundleId: "artifact",
    downloadedBytes: 42,
    transfers: [],
  };
  const phase = { ...selection, phase: "verifying", totalBytes: null };
  const getInstallProgress = vi.fn<() => string | null>(() =>
    JSON.stringify(phase),
  );
  const report = {
    ...selection,
    outcome: "staged",
    durationMs: 31,
    patchFallback: false,
  };
  const getLastInstallReport = vi.fn(() => JSON.stringify(report));
  const native = Object.assign(nativeModuleMock, {
    getInstallProgress,
    getLastInstallReport,
  });
  let unsub: (() => void) | undefined;
  try {
    const client = await import("./native");
    const notify = vi.fn();
    unsub = client.addListener("onInstallProgress", notify);
    vi.advanceTimersByTime(250);
    expect(notify.mock.calls).toEqual([[phase]]);
    getInstallProgress.mockReturnValue(null);
    vi.advanceTimersByTime(250);
    await expect(client.getLastInstallReport()).resolves.toEqual(report);
  } finally {
    unsub?.();
    Reflect.deleteProperty(native, "getInstallProgress");
    Reflect.deleteProperty(native, "getLastInstallReport");
    vi.useRealTimers();
  }
});

describe("notifyAppReady", () => {
  beforeEach(() => {
    vi.resetModules();
    nativeModuleMock.getActiveUpdateState.mockReset();
    nativeModuleMock.getActiveUpdateState.mockReturnValue({
      activeSelection: null,
      stableSelection: null,
      verificationPending: false,
      highestSeenCatalogs: {},
    });
    nativeModuleMock.notifyAppReady.mockReset();
    nativeModuleMock.getBaseURL.mockReset();
    nativeModuleMock.getBundleId.mockReset();
    nativeModuleMock.getCrashHistory.mockReset();
    nativeModuleMock.getConstants.mockReturnValue({
      APP_VERSION: null,
      CHANNEL: "production",
      DEFAULT_CHANNEL: "production",
      FINGERPRINT_HASH: null,
      MIN_BUNDLE_ID: "min-bundle-id",
    });
    nativeModuleMock.getBundleId.mockReturnValue("bundle-id");
    nativeModuleMock.getBaseURL.mockReturnValue(null);
    nativeModuleMock.getCrashHistory.mockReturnValue([]);
    nativeModuleMock.getCohort.mockReset();
    nativeModuleMock.getCohort.mockReturnValue("123");
    nativeModuleMock.getInstallId.mockReset();
    nativeModuleMock.getInstallId.mockReturnValue("install-id");
    nativeModuleMock.getManifest.mockReset();
    nativeModuleMock.getManifest.mockReturnValue({
      assets: {
        "index.android.bundle": {
          fileHash: "hash-123",
        },
      },
      bundleId: "bundle-id",
    });
    nativeModuleMock.resetChannel.mockReset();
    nativeModuleMock.setCohort.mockReset();
    nativeModuleMock.getStorageItem.mockReset();
    nativeModuleMock.getStorageItem.mockReturnValue(null);
    nativeModuleMock.setStorageItem.mockReset();
    nativeModuleMock.updateBundle.mockReset();
  });

  it("exposes active Release state without internal Catalog identity or history", async () => {
    const receipt = {
      bundleId: "bundle-123",
      releaseId: "release-123",
      kind: "BUNDLE",
      channel: "production",
      catalogId: "private-catalog",
      scopeKey: "private-scope",
      generation: 10,
      catalogHash: "private-hash",
      selectionContextHash: "private-context",
    };
    nativeModuleMock.getActiveUpdateState.mockReturnValue({
      activeSelection: receipt,
      stableSelection: receipt,
      verificationPending: true,
      highestSeenCatalogs: {
        "private-catalog|private-scope": {
          generation: 10,
          catalogHash: "private-hash",
        },
      },
    });
    const { getPublicActiveUpdateState } = await import("./native");
    const selection = {
      bundleId: "bundle-123",
      releaseId: "release-123",
      kind: "BUNDLE",
      channel: "production",
    };
    expect(getPublicActiveUpdateState()).toEqual({
      activeSelection: selection,
      stableSelection: selection,
      verificationPending: true,
    });
  });

  it("tracks same-file promotions without changing artifact or crash identities", async () => {
    const state = {
      activeSelection: {
        kind: "BUNDLE",
        bundleId: "bundle-123",
        releaseId: "release-1",
      },
    };
    nativeModuleMock.getActiveUpdateState.mockImplementation(() => state);
    nativeModuleMock.getBundleId.mockReturnValue("bundle-123");
    nativeModuleMock.getManifest.mockReturnValue({ assets: {} });
    nativeModuleMock.getCrashHistory.mockReturnValue(["bundle-failed"]);
    const { getUpdateId, getBundleId, getManifest, getCrashHistory } =
      await import("./native");

    expect(getUpdateId()).toBe("release-1");
    state.activeSelection.releaseId = "release-2";
    expect(getUpdateId()).toBe("release-2");
    expect(getBundleId()).toBe("bundle-123");
    expect(getManifest().bundleId).toBe("bundle-123");
    expect(getCrashHistory()).toEqual(["bundle-failed"]);
  });

  it.each([
    [null, "min-bundle-id"],
    ["legacy-bundle", "legacy-bundle"],
  ])(
    "preserves the fallback ID for native bundle %s",
    async (bundleId, expected) => {
      nativeModuleMock.getBundleId.mockReturnValue(bundleId);
      const { getUpdateId } = await import("./native");

      expect(getUpdateId()).toBe(expected);
    },
  );

  it("reports a staged update while the manifest still identifies the running file", async () => {
    const runningSelection = {
      kind: "BUNDLE",
      bundleId: "running-file",
      releaseId: "running-update",
    };
    const state = {
      activeSelection: runningSelection,
      stableSelection: runningSelection,
    };
    nativeModuleMock.getActiveUpdateState.mockImplementation(() => state);
    nativeModuleMock.getBundleId.mockReturnValue("running-file");
    nativeModuleMock.getManifest.mockReturnValue({
      assets: {},
      bundleId: "running-file",
    });
    const { getUpdateId, getBundleId, getManifest } = await import("./native");

    expect(getUpdateId()).toBe("running-update");
    state.activeSelection = {
      kind: "BUNDLE",
      bundleId: "staged-file",
      releaseId: "staged-update",
    };

    expect(getUpdateId()).toBe("staged-update");
    expect(getBundleId()).toBe("running-file");
    expect(getManifest().bundleId).toBe("running-file");
  });

  it("reports the built-in bundle after a built-in rollback", async () => {
    nativeModuleMock.getActiveUpdateState.mockReturnValue(
      JSON.stringify({
        activeSelection: {
          kind: "BUILTIN",
          releaseId: null,
          bundleId: "min-bundle-id",
        },
      }),
    );
    nativeModuleMock.getBundleId.mockReturnValue(null);
    const { getUpdateId, getBundleId } = await import("./native");

    expect(getUpdateId()).toBe("min-bundle-id");
    expect(getBundleId()).toBe("min-bundle-id");
  });

  it("parses UPDATE_APPLIED launch reports from old-arch JSON payloads", async () => {
    nativeModuleMock.notifyAppReady.mockReturnValue(
      JSON.stringify({
        fromBundleId: "bundle-123",
        status: "UPDATE_APPLIED",
        toBundleId: "bundle-456",
      }),
    );

    const { notifyAppReady } = await import("./native");

    expect(notifyAppReady()).toEqual({
      fromBundleId: "bundle-123",
      status: "UPDATE_APPLIED",
      toBundleId: "bundle-456",
    });
    expect(nativeModuleMock.notifyAppReady).toHaveBeenCalledWith();
  });

  it("returns RECOVERED launch reports with directional ids", async () => {
    nativeModuleMock.notifyAppReady.mockReturnValue({
      fromBundleId: "bundle-123",
      status: "RECOVERED",
      toBundleId: "bundle-122",
      updateStrategy: "appVersion",
    });

    const { notifyAppReady, readNotifyAppReady } = await import("./native");

    expect(notifyAppReady()).toEqual({
      fromBundleId: "bundle-123",
      status: "RECOVERED",
      toBundleId: "bundle-122",
    });
    expect(readNotifyAppReady()).toEqual({
      transition: {
        fromBundleId: "bundle-123",
        fromReleaseId: null,
        toBundleId: "bundle-122",
        toReleaseId: null,
        type: "RECOVERED",
        updateStrategy: "appVersion",
      },
      pending: false,
      result: {
        fromBundleId: "bundle-123",
        status: "RECOVERED",
        toBundleId: "bundle-122",
      },
    });
  });

  it("returns UNCHANGED for incomplete recovery payloads", async () => {
    nativeModuleMock.notifyAppReady.mockReturnValue({
      fromBundleId: "bundle-123",
      status: "RECOVERED",
      toBundleId: null,
      updateStrategy: "appVersion",
    });

    const { notifyAppReady, readNotifyAppReady } = await import("./native");

    expect(notifyAppReady()).toEqual({ status: "UNCHANGED" });
    expect(readNotifyAppReady()).toEqual({
      transition: null,
      pending: false,
      result: { status: "UNCHANGED" },
    });
  });

  it("returns UNCHANGED when an applied launch report has no bundle ids", async () => {
    nativeModuleMock.notifyAppReady.mockReturnValue({
      status: "UPDATE_APPLIED",
    });

    const { notifyAppReady, readNotifyAppReady } = await import("./native");

    expect(notifyAppReady()).toEqual({ status: "UNCHANGED" });
    expect(readNotifyAppReady()).toEqual({
      transition: null,
      pending: false,
      result: { status: "UNCHANGED" },
    });
  });

  it("normalizes malformed old-arch notifyAppReady payloads to UNCHANGED", async () => {
    nativeModuleMock.notifyAppReady.mockReturnValue("{");

    const { notifyAppReady, readNotifyAppReady } = await import("./native");

    expect(notifyAppReady()).toEqual({ status: "UNCHANGED" });
    expect(readNotifyAppReady()).toEqual({
      transition: null,
      pending: false,
      result: { status: "UNCHANGED" },
    });
  });

  it("keeps the internal pending state out of the public result", async () => {
    nativeModuleMock.notifyAppReady.mockReturnValue({ status: "PENDING" });

    const { notifyAppReady, readNotifyAppReady } = await import("./native");

    expect(notifyAppReady()).toEqual({ status: "UNCHANGED" });
    expect(readNotifyAppReady()).toEqual({
      transition: null,
      pending: true,
      result: { status: "UNCHANGED" },
    });
  });

  it("returns the native bundle id when available", async () => {
    nativeModuleMock.getBundleId.mockReturnValue("bundle-123");

    const { getBundleId } = await import("./native");

    expect(getBundleId()).toBe("bundle-123");
  });

  it("falls back to MIN_BUNDLE_ID when native reports an empty bundle id", async () => {
    nativeModuleMock.getBundleId.mockReturnValue("");

    const { getBundleId } = await import("./native");

    expect(getBundleId()).toBe("min-bundle-id");
  });

  it("falls back to MIN_BUNDLE_ID when native bundle id is null", async () => {
    nativeModuleMock.getBundleId.mockReturnValue(null);

    const { getBundleId } = await import("./native");

    expect(getBundleId()).toBe("min-bundle-id");
  });

  it("falls back to MIN_BUNDLE_ID for legacy NIL_UUID bundle ids", async () => {
    nativeModuleMock.getBundleId.mockReturnValue(
      "00000000-0000-0000-0000-000000000000",
    );

    const { getBundleId } = await import("./native");

    expect(getBundleId()).toBe("min-bundle-id");
  });

  it("returns manifest from native objects", async () => {
    nativeModuleMock.getManifest.mockReturnValue({
      assets: {
        "assets/logo.png": {
          fileHash: "hash-logo",
          signature: "sig-logo",
        },
        "index.android.bundle": {
          fileHash: "hash-bundle",
        },
      },
      bundleId: "bundle-123",
    });

    const { getManifest } = await import("./native");

    expect(getManifest()).toEqual({
      assets: {
        "assets/logo.png": {
          fileHash: "hash-logo",
          signature: "sig-logo",
        },
        "index.android.bundle": {
          fileHash: "hash-bundle",
        },
      },
      bundleId: "bundle-123",
    });
  });

  it("drops manifest asset entries that are not file descriptors", async () => {
    nativeModuleMock.getManifest.mockReturnValue({
      assets: {
        "assets/logo.png": "hash-logo",
        "index.android.bundle": {
          fileHash: "hash-bundle",
        },
      },
      bundleId: "bundle-123",
    });

    const { getManifest } = await import("./native");

    expect(getManifest()).toEqual({
      assets: {
        "index.android.bundle": {
          fileHash: "hash-bundle",
        },
      },
      bundleId: "bundle-123",
    });
  });

  it("parses manifest from old-arch JSON payloads", async () => {
    nativeModuleMock.getManifest.mockReturnValue(
      JSON.stringify({
        assets: {
          "assets/logo.png": {
            fileHash: "hash-logo",
          },
        },
        bundleId: "bundle-123",
      }),
    );

    const { getManifest } = await import("./native");

    expect(getManifest()).toEqual({
      assets: {
        "assets/logo.png": {
          fileHash: "hash-logo",
        },
      },
      bundleId: "bundle-123",
    });
  });

  it("drops manifest asset entries that are not file descriptors from old-arch JSON payloads", async () => {
    nativeModuleMock.getManifest.mockReturnValue(
      JSON.stringify({
        assets: {
          "assets/logo.png": "hash-logo",
        },
        bundleId: "bundle-123",
      }),
    );

    const { getManifest } = await import("./native");

    expect(getManifest()).toEqual({
      assets: {},
      bundleId: "bundle-123",
    });
  });

  it("returns an empty-assets manifest for malformed payloads", async () => {
    nativeModuleMock.getManifest.mockReturnValue("{");

    const { getManifest } = await import("./native");

    expect(getManifest()).toEqual({
      assets: {},
      bundleId: "bundle-id",
    });
  });

  it("caches active bundle getters within a JS runtime", async () => {
    nativeModuleMock.getBundleId.mockReturnValue("bundle-123");
    nativeModuleMock.getManifest.mockReturnValue({
      assets: {
        "assets/logo.png": {
          fileHash: "hash-logo",
        },
      },
      bundleId: "bundle-123",
    });
    nativeModuleMock.getBaseURL.mockReturnValue("file:///bundle-123");

    const { getBaseURL, getBundleId, getManifest } = await import("./native");

    expect(getBundleId()).toBe("bundle-123");
    expect(getBundleId()).toBe("bundle-123");
    expect(nativeModuleMock.getBundleId).toHaveBeenCalledTimes(1);

    const firstManifest = getManifest();
    firstManifest.assets["assets/logo.png"] = {
      fileHash: "mutated-hash",
    };

    expect(getManifest()).toEqual({
      assets: {
        "assets/logo.png": {
          fileHash: "hash-logo",
        },
      },
      bundleId: "bundle-123",
    });
    expect(nativeModuleMock.getManifest).toHaveBeenCalledTimes(1);

    expect(getBaseURL()).toBe("file:///bundle-123");
    expect(getBaseURL()).toBe("file:///bundle-123");
    expect(nativeModuleMock.getBaseURL).toHaveBeenCalledTimes(1);
  });

  it("uses the launched bundle reported by native after updateBundle succeeds", async () => {
    nativeModuleMock.getBundleId.mockReturnValue("bundle-123");
    nativeModuleMock.getManifest.mockReturnValue({
      assets: {},
      bundleId: "bundle-123",
    });
    nativeModuleMock.getBaseURL.mockReturnValue("file:///bundle-123");
    nativeModuleMock.updateBundle.mockResolvedValue(true);

    const { getBaseURL, getBundleId, getManifest, updateBundle } =
      await import("./native");

    expect(getBundleId()).toBe("bundle-123");
    expect(getManifest()).toEqual({
      assets: {},
      bundleId: "bundle-123",
    });
    expect(getBaseURL()).toBe("file:///bundle-123");

    await updateBundle({
      assets: {},
      bundleId: "bundle-456",
      archiveUrl: "https://example.com/bundle.tar.br",
      manifestFileHash: "manifest-hash",
      manifestUrl: "https://example.com/manifest.json",
      status: "UPDATE",
    });

    expect(getBundleId()).toBe("bundle-123");
    expect(nativeModuleMock.updateBundle).toHaveBeenCalledWith(
      expect.objectContaining({
        archiveUrl: "https://example.com/bundle.tar.br",
      }),
    );
    expect(getManifest()).toEqual({
      assets: {},
      bundleId: "bundle-123",
    });
    expect(getBaseURL()).toBe("file:///bundle-123");
    expect(nativeModuleMock.getBundleId).toHaveBeenCalledTimes(3);
    expect(nativeModuleMock.getManifest).toHaveBeenCalledTimes(2);
    expect(nativeModuleMock.getBaseURL).toHaveBeenCalledTimes(2);
  });

  it("reinstalls a session-installed bundle after native resets to built-in", async () => {
    nativeModuleMock.getConstants.mockReturnValue({
      APP_VERSION: null,
      CHANNEL: "production",
      DEFAULT_CHANNEL: "production",
      FINGERPRINT_HASH: null,
      MIN_BUNDLE_ID: "00000000-0000-0000-0000-000000000001",
    });
    nativeModuleMock.getBundleId.mockReturnValue(
      "00000000-0000-0000-0000-000000000002",
    );
    nativeModuleMock.updateBundle.mockResolvedValue(true);

    const { getBundleId, updateBundle } = await import("./native");

    await updateBundle({
      assets: {},
      bundleId: "00000000-0000-0000-0000-000000000003",
      manifestFileHash: "manifest-hash",
      manifestUrl: "https://example.com/manifest.json",
      status: "UPDATE",
    });

    nativeModuleMock.getBundleId.mockReturnValue(
      "00000000-0000-0000-0000-000000000003",
    );
    expect(getBundleId()).toBe("00000000-0000-0000-0000-000000000003");

    nativeModuleMock.getBundleId.mockReturnValue(null);

    await expect(
      updateBundle({
        assets: {},
        bundleId: "00000000-0000-0000-0000-000000000003",
        manifestFileHash: "manifest-hash",
        manifestUrl: "https://example.com/manifest.json",
        status: "UPDATE",
      }),
    ).resolves.toBe(true);

    expect(nativeModuleMock.updateBundle).toHaveBeenCalledTimes(2);
  });

  it("skips a session-installed bundle when native still reports it active", async () => {
    nativeModuleMock.getConstants.mockReturnValue({
      APP_VERSION: null,
      CHANNEL: "production",
      DEFAULT_CHANNEL: "production",
      FINGERPRINT_HASH: null,
      MIN_BUNDLE_ID: "00000000-0000-0000-0000-000000000001",
    });
    nativeModuleMock.getBundleId.mockReturnValue(
      "00000000-0000-0000-0000-000000000002",
    );
    nativeModuleMock.updateBundle.mockResolvedValue(true);

    const { updateBundle } = await import("./native");

    await updateBundle({
      assets: {},
      bundleId: "00000000-0000-0000-0000-000000000003",
      manifestFileHash: "manifest-hash",
      manifestUrl: "https://example.com/manifest.json",
      status: "UPDATE",
    });

    nativeModuleMock.getBundleId.mockReturnValue(
      "00000000-0000-0000-0000-000000000003",
    );

    await expect(
      updateBundle({
        assets: {},
        bundleId: "00000000-0000-0000-0000-000000000003",
        manifestFileHash: "manifest-hash",
        manifestUrl: "https://example.com/manifest.json",
        status: "UPDATE",
      }),
    ).resolves.toBe(true);

    expect(nativeModuleMock.updateBundle).toHaveBeenCalledTimes(1);
  });

  it("forwards manifest artifact parameters to native updateBundle", async () => {
    nativeModuleMock.getBundleId.mockReturnValue("bundle-123");
    nativeModuleMock.updateBundle.mockResolvedValue(true);

    const { updateBundle } = await import("./native");

    await updateBundle({
      bundleId: "bundle-789",
      assets: {
        "index.ios.bundle": {
          file: {
            compression: "br",
            url: "https://example.com/files/index.ios.bundle.br",
          },
          fileHash: "hash-next",
          patch: {
            algorithm: "bsdiff",
            baseBundleId: "bundle-123",
            baseFileHash: "hash-prev",
            patchFileHash: "hash-patch",
            patchUrl: "https://example.com/files/index.ios.bundle.bsdiff",
          },
        },
      },
      manifestFileHash: "sig:manifest",
      manifestUrl: "https://example.com/manifest.json",
      status: "UPDATE",
    });

    expect(nativeModuleMock.updateBundle).toHaveBeenCalledWith({
      bundleId: "bundle-789",
      assets: {
        "index.ios.bundle": {
          file: {
            compression: "br",
            url: "https://example.com/files/index.ios.bundle.br",
          },
          fileHash: "hash-next",
          patch: {
            algorithm: "bsdiff",
            baseBundleId: "bundle-123",
            baseFileHash: "hash-prev",
            patchFileHash: "hash-patch",
            patchUrl: "https://example.com/files/index.ios.bundle.bsdiff",
          },
        },
      },
      channel: undefined,
      manifestFileHash: "sig:manifest",
      manifestUrl: "https://example.com/manifest.json",
    });
  });

  it("installs an artifact protocol v2 Bundle through native installArtifact", async () => {
    nativeModuleMock.getBundleId.mockReturnValue("bundle-123");
    const installArtifact = vi.fn().mockResolvedValue({
      delivery: "archive",
      patchFallback: false,
    });
    Object.assign(nativeModuleMock, { installArtifact });
    try {
      const { stageBundle } = await import("./native");

      await stageBundle({
        bundleId: "bundle-789",
        filesUrl: "https://example.com/artifacts/v2/bundle-789/files",
        manifestFileHash: "sig:manifest",
        manifestUrl: "https://example.com/manifest.json",
        patch: {
          algorithm: "bsdiff",
          assetPath: "index.ios.bundle",
          baseBundleId: "bundle-123",
          baseFileHash: "hash-prev",
          patchFileHash: "hash-patch",
          patchUrl: "https://example.com/files/index.ios.bundle.bsdiff",
        },
        requestHeaders: { "x-api-key": "key" },
        requestTimeout: 5000,
        status: "UPDATE",
      });

      expect(installArtifact).toHaveBeenCalledWith({
        bundleId: "bundle-789",
        channel: undefined,
        filesUrl: "https://example.com/artifacts/v2/bundle-789/files",
        manifestFileHash: "sig:manifest",
        manifestUrl: "https://example.com/manifest.json",
        patch: {
          algorithm: "bsdiff",
          assetPath: "index.ios.bundle",
          baseBundleId: "bundle-123",
          baseFileHash: "hash-prev",
          patchFileHash: "hash-patch",
          patchUrl: "https://example.com/files/index.ios.bundle.bsdiff",
        },
        requestHeaders: { "x-api-key": "key" },
        requestTimeout: 5000,
      });
      expect(nativeModuleMock.updateBundle).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(nativeModuleMock, "installArtifact");
    }
  });

  it("forwards the released direct updateBundle shape to native updateBundle", async () => {
    nativeModuleMock.getBundleId.mockReturnValue("bundle-123");
    const installArtifact = vi.fn();
    Object.assign(nativeModuleMock, { installArtifact });
    try {
      const { stageBundle } = await import("./native");
      const assets = {
        "index.ios.bundle": {
          patch: {
            algorithm: "bsdiff",
            baseBundleId: "bundle-123",
            baseFileHash: "hash-prev",
            patchFileHash: "hash-patch",
            patchUrl: "https://example.com/files/index.ios.bundle.bsdiff",
          },
        },
      };

      // An app may call `updateBundle` directly with what earlier releases
      // documented; native that predates installArtifact must still stage it.
      await stageBundle({
        assets,
        bundleId: "bundle-789",
        filesUrl: "https://example.com/artifacts/v2/bundle-789/files",
        manifestFileHash: "sig:manifest",
        manifestUrl: "https://example.com/manifest.json",
        requestHeaders: { "x-api-key": "key" },
        requestTimeout: 5000,
        status: "UPDATE",
      });

      expect(nativeModuleMock.updateBundle).toHaveBeenCalledWith({
        assets,
        bundleId: "bundle-789",
        channel: undefined,
        filesUrl: "https://example.com/artifacts/v2/bundle-789/files",
        manifestFileHash: "sig:manifest",
        manifestUrl: "https://example.com/manifest.json",
        requestHeaders: { "x-api-key": "key" },
        requestTimeout: 5000,
      });
      expect(installArtifact).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(nativeModuleMock, "installArtifact");
    }
  });

  it("knows artifact protocol v2 only from native that has installArtifact", async () => {
    const { supportsArtifactFiles } = await import("./native");
    // Native built from an SDK older than protocol v2 has no such method.
    expect(supportsArtifactFiles()).toBe(false);

    Object.assign(nativeModuleMock, { installArtifact: vi.fn() });
    try {
      expect(supportsArtifactFiles()).toBe(true);
    } finally {
      Reflect.deleteProperty(nativeModuleMock, "installArtifact");
    }
  });

  it("resolves how native delivered a staged bundle", async () => {
    nativeModuleMock.getBundleId.mockReturnValue("bundle-123");
    nativeModuleMock.updateBundle.mockResolvedValue({
      delivery: "patch",
      patchFallback: true,
    });
    const { stageBundle, updateBundle } = await import("./native");
    const params = {
      assets: {},
      bundleId: "bundle-789",
      manifestFileHash: "sig:manifest",
      manifestUrl: "https://example.com/manifest.json",
      status: "UPDATE" as const,
    };

    await expect(stageBundle(params)).resolves.toEqual({
      delivery: "patch",
      patchFallback: true,
    });
    // Native still reports bundle-123, so the same bundle downloads again.
    await expect(updateBundle(params)).resolves.toBe(true);
    nativeModuleMock.getBundleId.mockReturnValue("bundle-789");
    // Now native reports it: this runtime already staged it.
    await expect(stageBundle(params)).resolves.toBeNull();
    expect(nativeModuleMock.updateBundle).toHaveBeenCalledTimes(2);
  });

  it("does not coalesce or skip stageBundle calls for the same bundleId on different channels", async () => {
    nativeModuleMock.getBundleId.mockReturnValue("bundle-100");
    let resolveFirst!: (value: unknown) => void;
    let resolveSecond!: (value: unknown) => void;
    nativeModuleMock.updateBundle
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecond = resolve;
          }),
      );

    const { getChannel, stageBundle } = await import("./native");
    const base = {
      assets: {},
      bundleId: "bundle-789",
      manifestFileHash: "sig:manifest",
      manifestUrl: "https://example.com/manifest.json",
      status: "UPDATE" as const,
    };

    const prodInstall = stageBundle({ ...base, channel: "production" });
    const betaInstall = stageBundle({ ...base, channel: "beta" });

    expect(nativeModuleMock.updateBundle).toHaveBeenCalledTimes(2);
    resolveFirst({ delivery: "manifest", patchFallback: false });
    resolveSecond({ delivery: "manifest", patchFallback: false });
    await Promise.all([prodInstall, betaInstall]);
    expect(getChannel()).toBe("beta");

    // Once installed on beta, staging the same bundleId on production must not be skipped.
    nativeModuleMock.getBundleId.mockReturnValue("bundle-789");
    nativeModuleMock.updateBundle.mockResolvedValueOnce({
      delivery: "manifest",
      patchFallback: false,
    });
    await expect(
      stageBundle({
        ...base,
        channel: "production",
        shouldSkipCurrentBundleIdCheck: true,
      }),
    ).resolves.toEqual({ delivery: "manifest", patchFallback: false });
    expect(nativeModuleMock.updateBundle).toHaveBeenCalledTimes(3);
  });

  it("prevents a pre-reset stageBundle from clobbering resetChannel state or a newer in-flight install", async () => {
    nativeModuleMock.getBundleId.mockReturnValue("bundle-100");
    nativeModuleMock.resetChannel.mockResolvedValue(true);
    let resolvePreReset!: (value: unknown) => void;
    let resolvePostReset!: (value: unknown) => void;
    nativeModuleMock.updateBundle
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolvePreReset = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolvePostReset = resolve;
          }),
      );

    const { getChannel, resetChannel, stageBundle } = await import("./native");
    const params = {
      assets: {},
      bundleId: "bundle-789",
      channel: "beta",
      manifestFileHash: "sig:manifest",
      manifestUrl: "https://example.com/manifest.json",
      status: "UPDATE" as const,
    };

    const preReset = stageBundle(params);
    await expect(resetChannel()).resolves.toBe(true);
    expect(getChannel()).toBe("production");

    // Start a post-reset install for the same bundleId & channel.
    const postReset = stageBundle(params);
    expect(nativeModuleMock.updateBundle).toHaveBeenCalledTimes(2);

    // Pre-reset install resolves late: must not overwrite reset channel or clear postReset's in-flight entry.
    resolvePreReset({ delivery: "manifest", patchFallback: false });
    await preReset;
    expect(getChannel()).toBe("production");

    // A duplicate call while postReset is still running must still coalesce with postReset.
    const coalesced = stageBundle(params);
    expect(nativeModuleMock.updateBundle).toHaveBeenCalledTimes(2);

    resolvePostReset({ delivery: "archive", patchFallback: false });
    await expect(Promise.all([postReset, coalesced])).resolves.toEqual([
      { delivery: "archive", patchFallback: false },
      { delivery: "archive", patchFallback: false },
    ]);
    expect(getChannel()).toBe("beta");
  });

  it("invalidates cached bundle getters after resetChannel succeeds", async () => {
    nativeModuleMock.getConstants.mockReturnValue({
      APP_VERSION: null,
      CHANNEL: "beta",
      DEFAULT_CHANNEL: "production",
      FINGERPRINT_HASH: null,
      MIN_BUNDLE_ID: "min-bundle-id",
    });
    nativeModuleMock.getBundleId.mockReturnValue("bundle-beta");
    nativeModuleMock.getManifest.mockReturnValue({
      assets: {},
      bundleId: "bundle-beta",
    });
    nativeModuleMock.getBaseURL.mockReturnValue("file:///bundle-beta");
    nativeModuleMock.resetChannel.mockResolvedValue(true);

    const { getBaseURL, getBundleId, getManifest, resetChannel } =
      await import("./native");

    expect(getBundleId()).toBe("bundle-beta");
    expect(getManifest()).toEqual({
      assets: {},
      bundleId: "bundle-beta",
    });
    expect(getBaseURL()).toBe("file:///bundle-beta");

    nativeModuleMock.getBundleId.mockReturnValue(null);
    nativeModuleMock.getManifest.mockReturnValue({});
    nativeModuleMock.getBaseURL.mockReturnValue("");

    await expect(resetChannel()).resolves.toBe(true);

    expect(getBundleId()).toBe("min-bundle-id");
    expect(getManifest()).toEqual({
      assets: {},
      bundleId: "min-bundle-id",
    });
    expect(getBaseURL()).toBeNull();
    expect(nativeModuleMock.getBundleId).toHaveBeenCalledTimes(2);
    expect(nativeModuleMock.getManifest).toHaveBeenCalledTimes(2);
    expect(nativeModuleMock.getBaseURL).toHaveBeenCalledTimes(2);
  });

  it("delegates resetChannel to native even when exported channel constants already match", async () => {
    nativeModuleMock.getConstants.mockReturnValue({
      APP_VERSION: null,
      CHANNEL: "beta",
      DEFAULT_CHANNEL: "beta",
      FINGERPRINT_HASH: null,
      MIN_BUNDLE_ID: "min-bundle-id",
    });
    nativeModuleMock.resetChannel.mockResolvedValue(true);

    const { resetChannel } = await import("./native");

    await expect(resetChannel()).resolves.toBe(true);
    expect(nativeModuleMock.resetChannel).toHaveBeenCalledTimes(1);
  });

  it("parses crash history from legacy JSON payloads", async () => {
    nativeModuleMock.getCrashHistory.mockReturnValue(
      JSON.stringify(["bundle-1", "bundle-2"]),
    );

    const { getCrashHistory } = await import("./native");

    expect(getCrashHistory()).toEqual(["bundle-1", "bundle-2"]);
  });

  it("falls back to an empty crash history for malformed payloads", async () => {
    nativeModuleMock.getCrashHistory.mockReturnValue("{");

    const { getCrashHistory } = await import("./native");

    expect(getCrashHistory()).toEqual([]);
  });

  it("passes normalized cohort overrides to native", async () => {
    const { setCohort } = await import("./native");

    setCohort(" QA-Group ");

    expect(nativeModuleMock.setCohort).toHaveBeenCalledWith("qa-group");
  });

  it("returns the most recently set cohort before native reads catch up", async () => {
    nativeModuleMock.getCohort.mockReturnValue("123");

    const { getCohort, setCohort } = await import("./native");

    setCohort(" QA-Group ");

    expect(getCohort()).toBe("qa-group");
    expect(nativeModuleMock.getCohort).not.toHaveBeenCalled();
  });

  it("throws when attempting to clear the cohort with an empty value", async () => {
    const { setCohort } = await import("./native");

    expect(() => setCohort("")).toThrow(INVALID_COHORT_ERROR_MESSAGE);
    expect(nativeModuleMock.setCohort).not.toHaveBeenCalled();
  });

  it("throws for invalid cohort overrides", async () => {
    const { setCohort } = await import("./native");

    expect(() => setCohort("Bad Cohort")).toThrow(INVALID_COHORT_ERROR_MESSAGE);
    expect(nativeModuleMock.setCohort).not.toHaveBeenCalled();
  });

  it("throws for cohort overrides longer than the limit", async () => {
    const { setCohort } = await import("./native");

    expect(() => setCohort("a".repeat(65))).toThrow(
      INVALID_COHORT_ERROR_MESSAGE,
    );
    expect(nativeModuleMock.setCohort).not.toHaveBeenCalled();
  });

  it("returns the install id reported by native", async () => {
    nativeModuleMock.getInstallId.mockReturnValue("install-123");

    const { getInstallId } = await import("./native");

    expect(getInstallId()).toBe("install-123");
  });

  it("reads the native constants once per runtime", async () => {
    nativeModuleMock.getConstants.mockClear();
    nativeModuleMock.getConstants.mockReturnValue({
      APP_VERSION: "1.0.0",
      CHANNEL: "production",
      DEFAULT_CHANNEL: "production",
      FINGERPRINT_HASH: "fingerprint",
      MIN_BUNDLE_ID: "min-bundle-id",
    });

    const { getAppVersion, getFingerprintHash, getMinBundleId } =
      await import("./native");

    for (let index = 0; index < 3; index++) {
      expect(getAppVersion()).toBe("1.0.0");
      expect(getFingerprintHash()).toBe("fingerprint");
      expect(getMinBundleId()).toBe("min-bundle-id");
    }
    // Android computes them again, metadata included, on every call.
    expect(nativeModuleMock.getConstants).toHaveBeenCalledTimes(1);
  });

  it("normalizes an omitted native fingerprint constant to null", async () => {
    nativeModuleMock.getConstants.mockReturnValue({
      APP_VERSION: null,
      CHANNEL: "production",
      DEFAULT_CHANNEL: "production",
      FINGERPRINT_HASH: undefined as unknown as null,
      MIN_BUNDLE_ID: "min-bundle-id",
    });

    const { getFingerprintHash } = await import("./native");

    expect(getFingerprintHash()).toBeNull();
  });

  it("reads and writes the native key-value store", async () => {
    nativeModuleMock.getStorageItem.mockImplementation((key) =>
      key === "plugins/example/state" ? "stored" : null,
    );
    const { getStorageItem, setStorageItem } = await import("./native");

    expect(getStorageItem("plugins/example/state")).toBe("stored");
    expect(getStorageItem("plugins/example/missing")).toBeNull();
    setStorageItem("plugins/example/state", "next");
    setStorageItem("plugins/example/state", null);

    expect(nativeModuleMock.setStorageItem).toHaveBeenNthCalledWith(
      1,
      "plugins/example/state",
      "next",
    );
    expect(nativeModuleMock.setStorageItem).toHaveBeenNthCalledWith(
      2,
      "plugins/example/state",
      null,
    );
  });

  it("returns the cohort reported by native", async () => {
    nativeModuleMock.getCohort.mockReturnValue("qa-group");

    const { getCohort } = await import("./native");

    expect(getCohort()).toBe("qa-group");
  });

  it("normalizes the cohort reported by native", async () => {
    nativeModuleMock.getCohort.mockReturnValue(" QA-GROUP ");

    const { getCohort } = await import("./native");

    expect(getCohort()).toBe("qa-group");
  });

  it("throws when native reports an invalid cohort", async () => {
    nativeModuleMock.getCohort.mockReturnValue("1001");

    const { getCohort } = await import("./native");

    expect(() => getCohort()).toThrow(INVALID_COHORT_ERROR_MESSAGE);
  });
});

describe("reload", () => {
  beforeEach(() => {
    vi.resetModules();
    nativeModuleMock.reload.mockReset();
    nativeModuleMock.reloadProcess.mockReset();
  });

  afterEach(() => {
    platformMock.OS = "ios";
  });

  it("restarts the process on Android", async () => {
    platformMock.OS = "android";
    const { reload } = await import("./native");

    await reload();

    expect(nativeModuleMock.reloadProcess).toHaveBeenCalledTimes(1);
    expect(nativeModuleMock.reload).not.toHaveBeenCalled();
  });

  it("reloads React Native in place on iOS", async () => {
    const { reload } = await import("./native");

    await reload();

    expect(nativeModuleMock.reload).toHaveBeenCalledTimes(1);
    expect(nativeModuleMock.reloadProcess).not.toHaveBeenCalled();
  });
});

describe("takeNativeUpdateEvents", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    Reflect.deleteProperty(nativeModuleMock, "takeNativeUpdateEvents");
  });

  it("returns the events native took", async () => {
    const takeNativeUpdateEvents = vi.fn(() => '[{"type":"x"}]');
    Object.assign(nativeModuleMock, { takeNativeUpdateEvents });
    const native = await import("./native");

    expect(native.takeNativeUpdateEvents()).toBe('[{"type":"x"}]');
    expect(takeNativeUpdateEvents).toHaveBeenCalledTimes(1);
  });

  it("returns null on native built from an earlier SDK", async () => {
    const native = await import("./native");

    expect(native.takeNativeUpdateEvents()).toBeNull();
  });
});

describe("withBackgroundTask", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    Reflect.deleteProperty(nativeModuleMock, "beginBackgroundTask");
    Reflect.deleteProperty(nativeModuleMock, "endBackgroundTask");
  });

  const installTasks = () => {
    const events: string[] = [];
    const beginBackgroundTask = vi.fn(() => {
      events.push("begin");
      return 7;
    });
    const endBackgroundTask = vi.fn((taskId: number) => {
      events.push(`end ${taskId}`);
    });
    Object.assign(nativeModuleMock, { beginBackgroundTask, endBackgroundTask });
    return events;
  };

  it("holds native background time while the work runs", async () => {
    const events = installTasks();
    const native = await import("./native");

    await expect(
      native.withBackgroundTask(async () => {
        events.push("work");
        return "done";
      }),
    ).resolves.toBe("done");
    expect(events).toEqual(["begin", "work", "end 7"]);
  });

  it("ends the background time when the work fails", async () => {
    const events = installTasks();
    const native = await import("./native");

    await expect(
      native.withBackgroundTask(async () => {
        throw new Error("offline");
      }),
    ).rejects.toThrow("offline");
    expect(events).toEqual(["begin", "end 7"]);
  });

  it("runs the work alone on native built from an earlier SDK", async () => {
    const native = await import("./native");

    await expect(native.withBackgroundTask(async () => "done")).resolves.toBe(
      "done",
    );
  });
});

describe("resetChannelIfSelectionCurrent", () => {
  const guard = {
    catalogId: "catalog-1",
    catalogHash: "sha256:a",
    channel: "pr-2",
    generation: 3,
    scopeKey: "v1:app-version:ios:cHItMg",
    selectionContextHash: "context",
  };

  beforeEach(() => {
    vi.resetModules();
    nativeModuleMock.resetChannel.mockReset();
    nativeModuleMock.isReleaseSelectionCurrent.mockReset();
    Reflect.deleteProperty(nativeModuleMock, "resetChannelIfSelectionCurrent");
  });

  afterEach(() => {
    Reflect.deleteProperty(nativeModuleMock, "resetChannelIfSelectionCurrent");
  });

  it("lets native check the selection and reset in one step", async () => {
    const guarded = vi.fn(async () => false);
    Reflect.set(nativeModuleMock, "resetChannelIfSelectionCurrent", guarded);
    const native = await import("./native");

    await expect(native.resetChannelIfSelectionCurrent(guard)).resolves.toBe(
      false,
    );
    expect(guarded).toHaveBeenCalledWith(guard);
    // The two-step path never runs next to the native one.
    expect(nativeModuleMock.isReleaseSelectionCurrent).not.toHaveBeenCalled();
    expect(nativeModuleMock.resetChannel).not.toHaveBeenCalled();
  });

  it("checks, then resets, on native from an earlier SDK", async () => {
    nativeModuleMock.isReleaseSelectionCurrent.mockReturnValueOnce(false);
    const native = await import("./native");

    await expect(native.resetChannelIfSelectionCurrent(guard)).resolves.toBe(
      false,
    );
    expect(nativeModuleMock.resetChannel).not.toHaveBeenCalled();

    nativeModuleMock.isReleaseSelectionCurrent.mockReturnValueOnce(true);
    nativeModuleMock.resetChannel.mockResolvedValueOnce(true as never);
    await expect(native.resetChannelIfSelectionCurrent(guard)).resolves.toBe(
      true,
    );
    expect(nativeModuleMock.isReleaseSelectionCurrent).toHaveBeenCalledWith(
      guard,
    );
    expect(nativeModuleMock.resetChannel).toHaveBeenCalledTimes(1);
  });
});

describe("getReleaseLabel", () => {
  const receipt = (bundleId: string, label?: unknown) => ({
    kind: "BUNDLE",
    releaseId: `release-${bundleId}`,
    bundleId,
    catalogId: "project-a",
    scopeKey: "scope",
    generation: 1,
    catalogHash: "hash",
    channel: "production",
    selectionContextHash: "context",
    ...(label === undefined ? {} : { label }),
  });

  beforeEach(() => {
    vi.resetModules();
    nativeModuleMock.getActiveUpdateState.mockReset();
    nativeModuleMock.getBundleId.mockReset();
  });

  it("reads the running release's label from the receipt native keeps", async () => {
    nativeModuleMock.getBundleId.mockReturnValue("running");
    nativeModuleMock.getActiveUpdateState.mockReturnValue({
      activeSelection: receipt("running", 12),
      stableSelection: receipt("running", 12),
      verificationPending: false,
    });
    const { getReleaseLabel } = await import("./native");

    expect(getReleaseLabel()).toBe(12);
  });

  it("keeps the running release's label while a staged update waits for a restart", async () => {
    nativeModuleMock.getBundleId.mockReturnValue("running");
    nativeModuleMock.getActiveUpdateState.mockReturnValue({
      activeSelection: receipt("staged", 13),
      stableSelection: receipt("running", 12),
      verificationPending: true,
    });
    const { getReleaseLabel } = await import("./native");

    expect(getReleaseLabel()).toBe(12);
  });

  it("keeps the running release's label while a built-in rollback waits for a restart", async () => {
    nativeModuleMock.getBundleId.mockReturnValue("running");
    // The built-in commit replaced both receipts; native kept the launch's.
    nativeModuleMock.getActiveUpdateState.mockReturnValue({
      activeSelection: { ...receipt("builtin"), kind: "BUILTIN" },
      stableSelection: null,
      runningSelection: receipt("running", 12),
      verificationPending: false,
    });
    const { getReleaseLabel } = await import("./native");

    expect(getReleaseLabel()).toBe(12);
  });

  it("reads only the receipt the launch recorded, when native reports one", async () => {
    nativeModuleMock.getBundleId.mockReturnValue("built-in");
    nativeModuleMock.getActiveUpdateState.mockReturnValue({
      activeSelection: receipt("built-in", 12),
      stableSelection: null,
      runningSelection: null,
      verificationPending: false,
    });
    const { getReleaseLabel } = await import("./native");

    expect(getReleaseLabel()).toBeNull();
  });

  it.each([
    ["native before labels, whose receipt has none", receipt("running")],
    ["a release without one", receipt("running", null)],
    ["a malformed one", receipt("running", "12")],
  ])("answers null for %s", async (_, selection) => {
    nativeModuleMock.getBundleId.mockReturnValue("running");
    nativeModuleMock.getActiveUpdateState.mockReturnValue({
      activeSelection: selection,
      stableSelection: null,
      verificationPending: false,
    });
    const { getReleaseLabel } = await import("./native");

    expect(getReleaseLabel()).toBeNull();
  });

  it("answers null for the built-in bundle", async () => {
    nativeModuleMock.getBundleId.mockReturnValue(null);
    nativeModuleMock.getActiveUpdateState.mockReturnValue({
      activeSelection: null,
      stableSelection: receipt("older", 3),
      verificationPending: false,
    });
    const { getReleaseLabel } = await import("./native");

    expect(getReleaseLabel()).toBeNull();
  });
});
