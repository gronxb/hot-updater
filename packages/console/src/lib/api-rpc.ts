import {
  extractTimestampFromUUIDv7,
  type ChannelDeleteResult,
  type ChannelRow,
  type ReleaseFilter,
  type ReleasePolicyPatch,
  rowToBundle,
} from "@hot-updater/plugin-core";
import { assertCanonicalChannelName } from "@hot-updater/protocol";
import { createServerFn } from "@tanstack/react-start";

import { OVERVIEW_BUILD_LIMIT, overviewBuild } from "./build-overview";
import { consoleAccess } from "./console-access";
import { channelIdOf, releaseNativeBuildScope } from "./native-builds";
import { withPublicBundleMutationErrors } from "./public-bundle-error";
import {
  listReleaseFolds,
  readReleaseFilter,
  readReleaseFold,
} from "./server/listReleases";

type GetBundleInput = {
  bundleId: string;
};

type GetBundleChildrenInput = {
  baseBundleId: string;
};

type GetBundleChildCountsInput = {
  bundleIds: string[];
};

type GetReleasesInput = {
  /** One of the filter sets the release indexes serve. */
  filter?: ReleaseFilter;
  /** Releases older than this id: the next page. */
  beforeReleaseId?: string;
  /** Releases newer than this id: the previous page. */
  afterReleaseId?: string;
  /** The selected release, which never folds. */
  releaseId?: string;
};

/** A fold of a list's page, as the page gave it, and where its last chunk ended. */
type FoldInput = { from?: string; to: string; after?: string };

/** The bounds of a fold, checked: IDs as text. */
const readFoldInput = (input: FoldInput) => {
  const text = (value: unknown) => typeof value === "string" && value !== "";
  if (
    !text(input.to) ||
    (input.from !== undefined && !text(input.from)) ||
    (input.after !== undefined && !text(input.after))
  ) {
    throw new Error("A fold is its to, and optionally from and after.");
  }
  return {
    to: input.to,
    ...(input.from === undefined ? {} : { from: input.from }),
    ...(input.after === undefined ? {} : { after: input.after }),
  };
};

type ReleaseMutationInput = {
  expectedRevision?: number;
  patch: ReleasePolicyPatch;
  releaseId: string;
};

type DeleteReleaseInput = {
  expectedRevision?: number;
  releaseId: string;
};

const prepare = async () => {
  const { prepareConfig } = await import("./server/config.server");
  return prepareConfig();
};

export const getReleases = createServerFn({ method: "GET" })
  .middleware([consoleAccess])
  .validator((input: GetReleasesInput | undefined) => ({
    filter: readReleaseFilter(input?.filter),
    ...(input?.afterReleaseId === undefined
      ? {}
      : { afterReleaseId: input.afterReleaseId }),
    ...(input?.beforeReleaseId === undefined
      ? {}
      : { beforeReleaseId: input.beforeReleaseId }),
    ...(input?.releaseId === undefined ? {} : { releaseId: input.releaseId }),
  }))
  .handler(async ({ data }) => listReleaseFolds((await prepare()).core, data));

/** One chunk of a release page's fold. */
export const getReleaseFold = createServerFn({ method: "GET" })
  .middleware([consoleAccess])
  .validator((input: FoldInput & { filter?: ReleaseFilter }) => ({
    filter: readReleaseFilter(input.filter),
    ...readFoldInput(input),
  }))
  .handler(async ({ data }) => readReleaseFold((await prepare()).core, data));

export const getRelease = createServerFn({ method: "GET" })
  .middleware([consoleAccess])
  .validator((input: { releaseId: string }) => input)
  .handler(async ({ data }) =>
    (await prepare()).core.getRelease(data.releaseId),
  );

export const updateRelease = createServerFn({ method: "POST" })
  .middleware([consoleAccess])
  .validator((input: ReleaseMutationInput) => input)
  .handler(async ({ data }) => {
    const { core } = await prepare();
    return withPublicBundleMutationErrors(() => core.updateReleasePolicy(data));
  });

export const preflightRelease = createServerFn({ method: "POST" })
  .middleware([consoleAccess])
  .validator((input: ReleaseMutationInput) => input)
  .handler(async ({ data }) => {
    const { core } = await prepare();
    return withPublicBundleMutationErrors(() =>
      core.preflightReleasePolicy(data),
    );
  });

export const deleteRelease = createServerFn({ method: "POST" })
  .middleware([consoleAccess])
  .validator((input: DeleteReleaseInput) => input)
  .handler(async ({ data }) => {
    const { core } = await prepare();
    return withPublicBundleMutationErrors(() => core.deleteRelease(data));
  });

export const promoteRelease = createServerFn({ method: "POST" })
  .middleware([consoleAccess])
  .validator(
    (input: {
      action: "copy" | "move";
      expectedRevision?: number;
      releaseId: string;
      targetChannel: string;
    }) => input,
  )
  .handler(async ({ data }) => {
    const { core } = await prepare();
    return withPublicBundleMutationErrors(() => core.promoteRelease(data));
  });

export const getReleaseCatalogDiagnostics = createServerFn({ method: "GET" })
  .middleware([consoleAccess])
  .validator((input: { scopeKey: string }) => input)
  .handler(async ({ data }) =>
    (await prepare()).core.getReleaseCatalogRow(data.scopeKey),
  );

export const getConfig = createServerFn()
  .middleware([consoleAccess])
  .handler(async () => {
    try {
      const { config } = await prepare();
      return { console: { gitUrl: config.gitUrl } };
    } catch (error) {
      console.error("Error during config retrieval:", error);
      throw error;
    }
  });

export const getChannels = createServerFn()
  .middleware([consoleAccess])
  .handler(async (): Promise<ChannelRow[]> => {
    try {
      return await (await prepare()).core.listChannels();
    } catch (error) {
      console.error("Error during channel retrieval:", error);
      throw error;
    }
  });

export const createChannel = createServerFn({ method: "POST" })
  .middleware([consoleAccess])
  .validator((input: { name: string }) => {
    const name = typeof input?.name === "string" ? input.name.trim() : "";
    if (name.length === 0) throw new Error("Channel name is required.");
    return { name };
  })
  .handler(async ({ data }) => {
    try {
      const { core } = await prepare();
      const existing = await core.findChannelByName(data.name);
      if (existing !== null) {
        return { data: { row: existing, inserted: false } };
      }
      return {
        data: { row: await core.ensureChannel(data.name), inserted: true },
      };
    } catch (error) {
      console.error("Error during channel creation:", error);
      throw error;
    }
  });

export const deleteChannel = createServerFn({ method: "POST" })
  .middleware([consoleAccess])
  .validator((input: { id: string }) => input)
  .handler(async ({ data }): Promise<{ data: ChannelDeleteResult }> => {
    try {
      return { data: await (await prepare()).core.deleteChannel(data.id) };
    } catch (error) {
      console.error("Error during channel deletion:", error);
      throw error;
    }
  });

export const getBundle = createServerFn({ method: "GET" })
  .middleware([consoleAccess])
  .validator((input: GetBundleInput) => input)
  .handler(async ({ data }) => {
    try {
      const detail = await (await prepare()).core.getBundle(data.bundleId);
      return detail === null
        ? null
        : rowToBundle(detail.bundle, detail.patches);
    } catch (error) {
      console.error("Error during bundle retrieval:", error);
      throw error;
    }
  });

export const getBundleChildren = createServerFn({ method: "GET" })
  .middleware([consoleAccess])
  .validator((input: GetBundleChildrenInput) => input)
  .handler(async ({ data }) => {
    try {
      const [{ core }, { getBundleChildren: readBundleChildren }] =
        await Promise.all([prepare(), import("./server/getBundleChildren")]);
      return await readBundleChildren(core, data.baseBundleId);
    } catch (error) {
      console.error("Error during bundle children retrieval:", error);
      throw error;
    }
  });

export const getBundleChildCounts = createServerFn({ method: "GET" })
  .middleware([consoleAccess])
  .validator((input: GetBundleChildCountsInput) => {
    if (!Array.isArray(input?.bundleIds) || input.bundleIds.length > 100) {
      throw new Error("Choose up to 100 bundles.");
    }
    return input;
  })
  .handler(async ({ data }) => {
    try {
      const [{ core }, { getBundleChildCounts: readBundleChildCounts }] =
        await Promise.all([prepare(), import("./server/getBundleChildren")]);
      return await readBundleChildCounts(core, data.bundleIds);
    } catch (error) {
      console.error("Error during bundle child count retrieval:", error);
      throw error;
    }
  });

/** A channel name the list filters by, as its channel ID. */
const channelIdFilter = (channel: unknown) => {
  if (channel === undefined) return {};
  if (typeof channel !== "string") throw new Error("channel must be a name.");
  assertCanonicalChannelName(channel);
  return { channelId: channelIdOf(channel) };
};

export const getNativeBuilds = createServerFn({ method: "GET" })
  .middleware([consoleAccess])
  .validator(
    (
      input: { before?: string; after?: string; channel?: string } | undefined,
    ) => ({
      ...(input?.before === undefined ? {} : { before: input.before }),
      ...(input?.after === undefined ? {} : { after: input.after }),
      ...channelIdFilter(input?.channel),
    }),
  )
  .handler(async ({ data }) => {
    const [{ core }, { listNativeBuildFolds }] = await Promise.all([
      prepare(),
      import("./server/nativeBuilds"),
    ]);
    return listNativeBuildFolds(core, data);
  });

/**
 * The newest native builds of every channel, in one read, and the time they
 * were read. It reads one build past the limit, and sends only when that one
 * was registered, so the page can tell whether the limit left out builds of
 * the period.
 */
export const getBuildOverview = createServerFn({ method: "GET" })
  .middleware([consoleAccess])
  .handler(async () => {
    const { core } = await prepare();
    const rows = await core.listNativeBuilds({
      order: "desc",
      limit: OVERVIEW_BUILD_LIMIT + 1,
    });
    const next = rows[OVERVIEW_BUILD_LIMIT];
    return {
      builds: rows.slice(0, OVERVIEW_BUILD_LIMIT).map(overviewBuild),
      nextBuildAtMs: next ? extractTimestampFromUUIDv7(next.id) : null,
      nowMs: Date.now(),
    };
  });

/** One chunk of a native build page's fold. */
export const getNativeBuildFold = createServerFn({ method: "GET" })
  .middleware([consoleAccess])
  .validator((input: FoldInput & { channel?: string }) => ({
    ...channelIdFilter(input.channel),
    ...readFoldInput(input),
  }))
  .handler(async ({ data }) => {
    const [{ core }, { readNativeBuildFold }] = await Promise.all([
      prepare(),
      import("./server/nativeBuilds"),
    ]);
    return readNativeBuildFold(core, data);
  });

/** A native build's page: the build, its built-in bundle, what it is served, and its patches. */
export const getNativeBuildDetail = createServerFn({ method: "GET" })
  .middleware([consoleAccess])
  .validator((input: { id: string }) => input)
  .handler(async ({ data }) => {
    const [{ core }, { getNativeBuildDetail: readNativeBuildDetail }] =
      await Promise.all([prepare(), import("./server/nativeBuilds")]);
    return readNativeBuildDetail(core, data.id);
  });

/** One page of the patches from a native build's built-in bundle. */
export const getNativeBuildPatches = createServerFn({ method: "GET" })
  .middleware([consoleAccess])
  .validator(
    (input: { minBundleId: string; before?: string; after?: string }) => ({
      minBundleId: input.minBundleId,
      ...(input.before === undefined ? {} : { before: input.before }),
      ...(input.after === undefined ? {} : { after: input.after }),
    }),
  )
  .handler(async ({ data: { minBundleId, ...page } }) => {
    const [{ core }, { listNativeBuildPatches, NATIVE_BUILD_PATCH_PAGE_SIZE }] =
      await Promise.all([prepare(), import("./server/nativeBuilds")]);
    return listNativeBuildPatches(core, minBundleId, {
      ...page,
      limit: NATIVE_BUILD_PATCH_PAGE_SIZE,
    });
  });

/**
 * The native build new deploys to a release's scope patch from: the scope's
 * store build in one read, or with no mark its newest build in one more. A
 * release of an app version range has no one build: it reads nothing. A
 * sandbox build is never in the scope, so it is never the one.
 */
export const getReleaseNativeBuild = createServerFn({ method: "GET" })
  .middleware([consoleAccess])
  .validator(
    (input: {
      platform: "ios" | "android";
      channel: string;
      fingerprintHash: string | null;
      targetAppVersion: string | null;
    }) => input,
  )
  .handler(async ({ data }) => {
    const scope = releaseNativeBuildScope(data);
    if (scope === null) return null;
    const { core } = await prepare();
    return (
      (await core.findNativeBuild(scope, { storeBuild: true })) ??
      core.findNativeBuild(scope)
    );
  });

/**
 * Marks a build as what the store sells, replacing its scope's mark, or clears
 * its mark: only for a signed-in caller. It creates no patch: a hosted Console
 * doesn't run the diff.
 */
export const markNativeBuild = createServerFn({ method: "POST" })
  .middleware([consoleAccess])
  .validator((input: { id: string; storeBuild: boolean }) => input)
  .handler(async ({ data }) =>
    (await prepare()).core.markNativeBuild(data.id, {
      storeBuild: data.storeBuild,
    }),
  );

/**
 * The URL a phone downloads a build from when the Console can't sign a link,
 * or null when the storage gives none: the storage's download URL, resolved
 * again each time it is read, since it may expire.
 */
export const getNativeBuildDownloadUrl = createServerFn({ method: "GET" })
  .middleware([consoleAccess])
  .validator((input: { id: string }) => input)
  .handler(async ({ data }) => {
    const [deps, { resolveNativeBuildDownloadUrl }] = await Promise.all([
      prepare(),
      import("./server/nativeBuilds"),
    ]);
    return { url: await resolveNativeBuildDownloadUrl(data.id, deps) };
  });

/**
 * A new signed link to one build's download, which works without the
 * console's sign-in until it expires: only for a signed-in caller.
 */
export const createNativeBuildDownloadLink = createServerFn({ method: "POST" })
  .middleware([consoleAccess])
  .validator((input: { id: string }) => input)
  .handler(async ({ data }) => {
    const { issueNativeBuildDownloadLink } =
      await import("./server/nativeBuildDownloadLink");
    return issueNativeBuildDownloadLink(data.id);
  });

/**
 * What an iPhone can do with one build: read from the IPA on demand, one row
 * and a few storage requests, with the Install button's link when it can
 * install. A POST, since it signs that link, and only for a signed-in caller.
 */
export const getNativeBuildInstallEligibility = createServerFn({
  method: "POST",
})
  .middleware([consoleAccess])
  .validator((input: { id: string; udid?: string }) => input)
  .handler(async ({ data }) => {
    const [deps, { checkNativeBuildInstall }] = await Promise.all([
      prepare(),
      import("./server/nativeBuildInstall"),
    ]);
    return checkNativeBuildInstall(data.id, data.udid, deps, {
      // Under Apple's refusal only: an approver gets the iOS devices page.
      canApprove: async () => {
        const [{ getRequest }, { requireConsoleAccess }, { iosDeviceViewer }] =
          await Promise.all([
            import("@tanstack/react-start/server"),
            import("./server/auth.server"),
            import("./server/iosDevices"),
          ]);
        const principal = await requireConsoleAccess(getRequest());
        return (await iosDeviceViewer(principal, deps.config.deviceApprovers))
          .canApprove;
      },
    });
  });
