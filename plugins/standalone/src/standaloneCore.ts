import {
  compareUtf8,
  DatabaseBundleNotFoundError,
  DatabaseStorageFullError,
  DatabaseTransactionError,
  ReleaseCatalogCompilationError,
  ReleaseCatalogMutationError,
  ReleaseManagementError,
} from "@hot-updater/plugin-core";
import type {
  BundleDetail,
  BundlePatchRow,
  ChannelDeleteResult,
  ChannelRow,
  HotUpdaterCoreApi,
  IosDeviceAccount,
  IosDeviceAccountClaim,
  IosDeviceRequestResult,
  IosDeviceRow,
  KeysetInput,
  NativeBuildDeleteResult,
  NativeBuildMarkResult,
  NativeBuildRow,
  NativeBuildScope,
  PromoteReleaseResult,
  ReleaseCatalogMutationPreflight,
  ReleaseCatalogMutationResult,
  ReleaseCatalogRebuildPreflight,
  ReleaseLabelFill,
  ReleaseCatalogRebuildResult,
  ReleaseCatalogRow,
  ReleaseFilter,
  ReleaseRow,
} from "@hot-updater/plugin-core";

import {
  createStandaloneHttp,
  StandaloneDatabaseError,
} from "./standaloneHttp";
import type { StandaloneRepositoryConfig } from "./standaloneRoutes";

/** The admin API protocol this client speaks; the server's `/version` must report it or a later one. */
export const STANDALONE_ADMIN_PROTOCOL = 2;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

type ManagementCode = ReleaseManagementError["code"];
type CatalogCode = ReleaseCatalogMutationError["code"];

const MANAGEMENT_CODES = new Set<string>([
  "ENABLED_RELEASE",
  "RELEASE_NOT_FOUND",
  "SCOPE_MOVE_UNSUPPORTED",
  "TARGET_RELEASE_INVALID",
  "VERSION_CONFLICT",
] satisfies ManagementCode[]);
const CATALOG_CODES = new Set<string>([
  "CATALOG_GENERATION_EXHAUSTED",
  "CATALOG_IDENTITY_MISSING",
  "CATALOG_FROM_LATER_RELEASE",
  "INVALID_SCOPE",
  "NON_MONOTONIC_RELEASE_ID",
] satisfies CatalogCode[]);

/** A refusal the server named, as the error core throws in process; anything else as a request failure. */
const refusal = (status: number, value: unknown, fallback: string): Error => {
  const code = isRecord(value) ? value.code : undefined;
  const message =
    isRecord(value) && typeof value.error === "string" ? value.error : fallback;
  if (typeof code === "string" && MANAGEMENT_CODES.has(code)) {
    return new ReleaseManagementError(code as ManagementCode, message);
  }
  if (typeof code === "string" && CATALOG_CODES.has(code)) {
    return new ReleaseCatalogMutationError(code as CatalogCode, message);
  }
  if (code === "CATALOG_OVERSIZE") {
    return new ReleaseCatalogCompilationError(code, message);
  }
  if (code === "DATABASE_STORAGE_FULL") {
    return new DatabaseStorageFullError(message);
  }
  if (code === "DATABASE_TRANSACTION_REJECTED") {
    return new DatabaseTransactionError(message);
  }
  if (code === "BUNDLE_NOT_FOUND" && isRecord(value)) {
    const id = /"([^"]+)"/u.exec(message)?.[1] ?? "";
    return new DatabaseBundleNotFoundError(id);
  }
  return new StandaloneDatabaseError("request-failed", message, status);
};

const nativeBuildScopeParams = ({
  platform,
  channel,
  fingerprintHash,
  appVersion,
  sandbox,
}: NativeBuildScope): Record<string, string> => ({
  platform,
  channel,
  ...(fingerprintHash === null ? { appVersion } : { fingerprintHash }),
  ...(sandbox === undefined || sandbox === null
    ? {}
    : {
        sandboxAppId: sandbox.appId,
        sandboxUrlScheme: sandbox.urlScheme,
        artifactKind: sandbox.artifactKind,
        distribution: sandbox.distribution,
      }),
});

/** The most IDs the admin API takes in one request. */
const MAX_IDS = 100;

const keysetParams = ({ order, after, through, limit }: KeysetInput) => ({
  limit: String(limit),
  ...(order === undefined ? {} : { order }),
  ...(after === undefined ? {} : { cursor: after }),
  ...(through === undefined ? {} : { through }),
});

const filterParams = (filter: ReleaseFilter): Record<string, string> => {
  switch (filter.kind) {
    case "all":
      return {};
    case "bundle":
      return { bundleId: filter.bundleId };
    case "scope":
      return {
        scopeKey: filter.scopeKey,
        ...(filter.enabled === undefined
          ? {}
          : { enabled: String(filter.enabled) }),
      };
    case "channelPlatform":
      return {
        channelId: filter.channelId,
        platform: filter.platform,
        ...(filter.enabled === undefined
          ? {}
          : { enabled: String(filter.enabled) }),
      };
  }
};

/**
 * Core's API over a self-hosted server's admin handler, protocol 2: the CLI's
 * path to a database it cannot open itself. The first call checks that the
 * server speaks protocol 2, so a baseUrl without it fails before any read.
 */
export const createStandaloneCoreApi = (
  config: StandaloneRepositoryConfig,
): HotUpdaterCoreApi => {
  const http = createStandaloneHttp(config);
  let checked: Promise<void> | undefined;

  const checkProtocol = async () => {
    const response = await fetch(http.buildUrl("/version"), {
      headers: await http.headers({ "Cache-Control": "no-cache" }),
    });
    const body: unknown =
      response.status === 404 ? {} : await http.parseJson(response);
    const protocol = isRecord(body) ? body.adminProtocol : undefined;
    if (typeof protocol !== "number" || protocol < STANDALONE_ADMIN_PROTOCOL) {
      throw new StandaloneDatabaseError(
        "request-failed",
        `The server at ${config.baseUrl} does not report Hot Updater admin API protocol ${STANDALONE_ADMIN_PROTOCOL} at /version. Set baseUrl to the path where the server mounts handlers.admin, such as https://example.com/hot-updater/admin.`,
        response.status,
      );
    }
    // The client mount's /version reports the protocol too, but only the
    // admin mount lists plugins. Without this, every read of the client
    // mount answers 404 and reads as an empty server.
    if (!isRecord(body) || !Array.isArray(body.plugins)) {
      throw new StandaloneDatabaseError(
        "request-failed",
        `The server at ${config.baseUrl} answered /version as its client mount, without the plugins list of handlers.admin. Set baseUrl to the path where the server mounts handlers.admin, such as https://example.com/hot-updater/admin.`,
        response.status,
      );
    }
  };

  /** One admin request's JSON body, or null for 204 and for a GET that finds nothing; `/version` is checked once before the first. */
  const request = async (
    method: "GET" | "POST" | "PATCH" | "DELETE",
    path: string,
    {
      query = {},
      body,
      requiredRoute,
    }: {
      readonly query?: Readonly<Record<string, string>>;
      readonly body?: unknown;
      /** What the route serves, for a route an older server may not have: its 404 asks for an upgrade. */
      readonly requiredRoute?: string;
    } = {},
  ): Promise<Record<string, unknown> | null> => {
    checked ??= checkProtocol().catch((error: unknown) => {
      checked = undefined;
      throw error;
    });
    await checked;
    const url = new URL(http.buildUrl(path));
    for (const [key, value] of Object.entries(query)) {
      url.searchParams.set(key, value);
    }
    const response = await fetch(url, {
      method,
      headers: await http.headers(
        method === "GET" ? { "Cache-Control": "no-cache" } : undefined,
      ),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (response.status === 204) return null;
    if (requiredRoute !== undefined && response.status === 404) {
      throw new StandaloneDatabaseError(
        "request-failed",
        `The server at ${config.baseUrl} has no ${requiredRoute} route (${method} ${path} answered 404). Upgrade the server's @hot-updater/server, migrate its database, and try again.`,
        404,
      );
    }
    if (method === "GET" && response.status === 404) return null;
    if (response.status === 503) {
      // The server's schema fence answers 503 until its database is migrated.
      throw new StandaloneDatabaseError(
        "request-failed",
        `The server at ${config.baseUrl} answered ${method} ${path} with 503: its database is not ready. If it needs migrations, run \`hot-updater db migrate\` in the server's project as you deploy it.`,
        503,
      );
    }
    if (!response.ok) {
      const failure: unknown = await response.json().catch(() => null);
      throw refusal(
        response.status,
        failure,
        `${method} ${path} failed with status ${response.status}.`,
      );
    }
    const value = await http.parseJson(response);
    if (!isRecord(value)) {
      throw new StandaloneDatabaseError(
        "invalid-response",
        `The server answered ${method} ${path} with no JSON object.`,
        response.status,
      );
    }
    return value;
  };

  /** A request's `data`, or null when it found nothing. */
  const call = async <T>(
    ...args: Parameters<typeof request>
  ): Promise<T | null> => {
    const value = await request(...args);
    if (value === null) return null;
    if (!("data" in value)) {
      throw new StandaloneDatabaseError(
        "invalid-response",
        `The server answered ${args[0]} ${args[1]} without data.`,
      );
    }
    return value.data as T;
  };

  const list = async <T>(
    path: string,
    query: Readonly<Record<string, string>>,
  ): Promise<T[]> => (await call<T[]>("GET", path, { query })) ?? [];

  const encode = encodeURIComponent;

  return {
    ready: async () => {
      await list("/release-catalogs", { limit: "1" });
    },
    getBundle: (id) => call<BundleDetail>("GET", `/bundles/${encode(id)}`),
    listBundles: ({ platform, ...input }) =>
      list<BundleDetail>("/bundles", {
        ...keysetParams(input),
        ...(platform === undefined ? {} : { platform }),
      }),
    countBundles: async (platform) => {
      const total = await call<unknown>("GET", "/bundles/count", {
        query: platform === undefined ? {} : { platform },
      });
      if (typeof total !== "number") {
        throw new StandaloneDatabaseError(
          "invalid-response",
          "The server answered a bundle count without a number.",
        );
      }
      return total;
    },
    countBundleChildren: async (baseBundleIds) => {
      const ids = [...new Set(baseBundleIds)];
      if (ids.length === 0) return {};
      return (
        (await call<Record<string, number>>("GET", "/bundles/child-counts", {
          query: { ids: ids.join(",") },
        })) ?? {}
      );
    },
    listPatchesFromBase: (baseBundleId, input) =>
      list<BundlePatchRow>(
        `/bundles/${encode(baseBundleId)}/children`,
        keysetParams(input),
      ),
    findBaseBundleIds: (candidateKey, bundleId, limit) =>
      list<string>(`/base-candidates/${encode(candidateKey)}`, {
        before: bundleId,
        limit: String(limit),
      }),
    getRelease: (id) => call<ReleaseRow>("GET", `/releases/${encode(id)}`),
    getReleaseByLabel: ({ channel, platform, label }) =>
      call<ReleaseRow>("GET", "/release-labels", {
        query: { channel, platform, label: String(label) },
        requiredRoute: "release label",
      }),
    listReleases: ({ filter, ...input }) =>
      list<ReleaseRow>("/releases", {
        ...keysetParams(input),
        ...filterParams(filter),
      }),
    getReleaseCatalogRow: (scopeKey) =>
      call<ReleaseCatalogRow>("GET", `/release-catalogs/${encode(scopeKey)}`),
    listReleaseCatalogs: (input) =>
      list<ReleaseCatalogRow>("/release-catalogs", keysetParams(input)),
    listReleaseScopeKeys: async ({ after, limit }) =>
      (await call<string[]>("GET", "/release-scopes", {
        query: {
          limit: String(limit),
          ...(after === undefined ? {} : { cursor: after }),
        },
        requiredRoute: "release scope",
      })) ?? [],
    listChannels: async (input) => {
      if (input === undefined) return list<ChannelRow>("/channels", {});
      const rows = await list<ChannelRow>("/channels", keysetParams(input));
      // A server before channel pages ignores the page and answers every
      // channel by name, so the page is cut here by the same keyset rule;
      // a newer server's page passes through unchanged.
      const desc = input.order === "desc";
      const { after, through } = input;
      // `after` excludes its name and `through` includes its, in the
      // requested direction.
      const past = (name: string, bound: string) =>
        desc ? compareUtf8(name, bound) < 0 : compareUtf8(name, bound) > 0;
      return rows
        .filter(
          ({ name }) =>
            (after === undefined || past(name, after)) &&
            (through === undefined || !past(name, through)),
        )
        .sort((left, right) =>
          desc
            ? compareUtf8(right.name, left.name)
            : compareUtf8(left.name, right.name),
        )
        .slice(0, input.limit);
    },
    getChannels: async (ids) => {
      const unique = [...new Set(ids)];
      const found = new Map<string, ChannelRow>();
      for (let start = 0; start < unique.length; start += MAX_IDS) {
        const chunk = unique.slice(start, start + MAX_IDS);
        // A server before channel lookups by ID ignores `ids` and answers
        // every channel, so only the asked IDs are kept.
        const asked = new Set(chunk);
        for (const row of await list<ChannelRow>("/channels", {
          ids: chunk.join(","),
        })) {
          if (asked.has(row.id)) found.set(row.id, row);
        }
      }
      return unique.flatMap((id) => {
        const row = found.get(id);
        return row === undefined ? [] : [row];
      });
    },
    findChannelByName: (name) =>
      call<ChannelRow>("GET", "/channels", { query: { name } }),
    getNativeBuild: (id) =>
      call<NativeBuildRow>("GET", `/native-builds/${encode(id)}`, {
        requiredRoute: "native build",
      }),
    findNativeBuildByBuiltInBundle: (bundleId) =>
      call<NativeBuildRow>(
        "GET",
        `/native-builds/built-in/${encode(bundleId)}`,
        { requiredRoute: "native build" },
      ),
    // A server that predates native build keys or the store build mark ignores
    // `buildKey` or `storeBuild` and answers the scope's newest build, whose
    // key or mark then differs: no build.
    findNativeBuild: async (scope, options) => {
      const buildKey = options?.buildKey;
      const row = await call<NativeBuildRow>("GET", "/native-builds/latest", {
        query: {
          ...nativeBuildScopeParams(scope),
          ...(buildKey === undefined ? {} : { buildKey }),
          ...(options?.storeBuild ? { storeBuild: "true" } : {}),
          ...(options?.builtInOlderThan === undefined
            ? {}
            : { builtInOlderThan: options.builtInOlderThan }),
          ...(options?.artifactKind === undefined
            ? {}
            : { kind: options.artifactKind }),
        },
        requiredRoute: "native build",
      });
      if (buildKey !== undefined && row?.build_key !== buildKey) return null;
      // A server that predates `kind` answers the scope's newest build.
      if (
        options?.artifactKind !== undefined &&
        row !== null &&
        row.artifact_kind !== options.artifactKind
      ) {
        return null;
      }
      if (options?.storeBuild && row?.is_store_build !== true) return null;
      // A server without sandbox lookups answers the channel's scope, whose
      // newest build may be a normal build or another sandbox scope's.
      const sandbox = scope.sandbox;
      if (
        sandbox &&
        row !== null &&
        (row.is_sandbox !== true ||
          row.artifact_kind !== sandbox.artifactKind ||
          row.sandbox_url_scheme !== sandbox.urlScheme)
      ) {
        return null;
      }
      return row;
    },
    // A server that predates the route answers 404: no sibling.
    findNativeBuildSibling: (build) =>
      call<NativeBuildRow>("GET", `/native-builds/${encode(build.id)}/sibling`),
    // A server without the native build routes holds no native builds: its
    // schema fence refuses a database whose schema has them. So its 404
    // lists none, which keeps doctor working against it.
    listNativeBuilds: ({ channelId, ...input }) =>
      list<NativeBuildRow>("/native-builds", {
        ...keysetParams(input),
        ...(channelId === undefined ? {} : { channelId }),
      }),

    deploy: async (deployments) =>
      (await call<ReleaseCatalogMutationResult[]>("POST", "/releases", {
        body: { deployments },
      }))!,
    updateReleasePolicy: async ({ releaseId, ...input }) =>
      (await call<ReleaseCatalogMutationResult>(
        "PATCH",
        `/releases/${encode(releaseId)}`,
        { body: input },
      ))!,
    preflightReleasePolicy: async ({ releaseId, ...input }) =>
      (await call<ReleaseCatalogMutationPreflight>(
        "POST",
        `/releases/${encode(releaseId)}/preflight`,
        { body: input },
      ))!,
    deleteRelease: async ({ releaseId, expectedRevision }) =>
      (await call<ReleaseCatalogMutationResult>(
        "DELETE",
        `/releases/${encode(releaseId)}`,
        {
          query: {
            confirm: releaseId,
            ...(expectedRevision === undefined
              ? {}
              : { expectedRevision: String(expectedRevision) }),
          },
        },
      ))!,
    promoteRelease: async ({ releaseId, ...input }) =>
      (await call<PromoteReleaseResult>(
        "POST",
        `/releases/${encode(releaseId)}/promote`,
        { body: input },
      ))!,
    rebuildReleaseCatalog: async (scopeKey) =>
      (await call<ReleaseCatalogRebuildResult>(
        "POST",
        `/release-catalogs/${encode(scopeKey)}/rebuild`,
      ))!,
    fillReleaseLabels: async (input = {}) =>
      (await call<ReleaseLabelFill>("POST", "/release-labels/fill", {
        body: input,
        requiredRoute: "release label",
      }))!,
    preflightReleaseCatalogRebuild: async (scopeKey) =>
      (await call<ReleaseCatalogRebuildPreflight>(
        "POST",
        `/release-catalogs/${encode(scopeKey)}/preflight`,
      ))!,
    ensureChannel: async (name) =>
      (await call<ChannelRow>("POST", "/channels", { body: { name } }))!,
    deleteChannel: async (id) => {
      const response = await call<ChannelDeleteResult>(
        "DELETE",
        `/channels/${encode(id)}`,
      ).catch((error: unknown) => {
        if (error instanceof StandaloneDatabaseError && error.status === 409) {
          return { deleted: false, reason: "not_empty" } as const;
        }
        if (error instanceof StandaloneDatabaseError && error.status === 404) {
          return { deleted: false, reason: "not_found" } as const;
        }
        throw error;
      });
      return response ?? { deleted: true };
    },
    updateBundle: async (id, update) => {
      await request("PATCH", `/bundles/${encode(id)}`, { body: update });
    },
    deleteBundles: async (ids) => {
      await request("POST", "/bundles/delete", { body: { ids } });
    },
    registerNativeBuild: async (registration) =>
      (await call<NativeBuildRow>("POST", "/native-builds", {
        body: registration,
        requiredRoute: "native build",
      }))!,
    // An unknown ID answers 200 with null data; a 404 means a server
    // without the route.
    recordNativeBuildSubmission: (id, submission) =>
      call<NativeBuildRow>("POST", `/native-builds/${encode(id)}/submission`, {
        body: submission,
        requiredRoute: "native build submission",
      }),
    // An unknown ID answers 200 with null data; a 404 means a server without
    // the route.
    markNativeBuild: (id, mark) =>
      call<NativeBuildMarkResult>(
        "POST",
        `/native-builds/${encode(id)}/store-build`,
        { body: mark, requiredRoute: "native build store mark" },
      ),
    // A server without the device registry's routes answers 404, which these
    // turn into an upgrade request: an empty list would make a build skip the
    // devices a team approved.
    listIosDevices: async ({ status, ...input }) =>
      (await call<IosDeviceRow[]>("GET", "/ios-devices", {
        query: {
          ...keysetParams(input),
          ...(status === undefined ? {} : { status }),
        },
        requiredRoute: "iOS device registry",
      })) ?? [],
    findIosDevice: (udid) =>
      call<IosDeviceRow>("GET", `/ios-devices/udid/${encode(udid)}`, {
        requiredRoute: "iOS device registry",
      }),
    requestIosDevice: async (input) =>
      (await call<IosDeviceRequestResult>("POST", "/ios-devices", {
        body: input,
        requiredRoute: "iOS device registry",
      }))!,
    approveIosDevice: (id, input) =>
      call<IosDeviceRow>("POST", `/ios-devices/${encode(id)}/approval`, {
        body: input,
        requiredRoute: "iOS device registry",
      }),
    renameIosDevice: (id, name) =>
      call<IosDeviceRow>("PATCH", `/ios-devices/${encode(id)}`, {
        body: { name },
        requiredRoute: "iOS device registry",
      }),
    recordIosDeviceOutcome: ({ id, ...input }) =>
      call<IosDeviceRow>("POST", `/ios-devices/${encode(id)}/outcome`, {
        body: input,
        requiredRoute: "iOS device registry",
      }),
    // Each device is marked by itself, so the IDs go in requests of 100.
    markIosDevicesInBuild: async ({ buildId, ids }) => {
      let start = 0;
      do {
        await request("POST", "/ios-devices/in-build", {
          body: { buildId, ids: ids.slice(start, start + MAX_IDS) },
          requiredRoute: "iOS device registry",
        });
        start += MAX_IDS;
      } while (start < ids.length);
    },
    findIosDeviceAccount: () =>
      call<IosDeviceAccount>("GET", "/ios-devices/account", {
        requiredRoute: "iOS device registry",
      }),
    claimIosDeviceAccount: async (issuerId) =>
      (await call<IosDeviceAccountClaim>("POST", "/ios-devices/account", {
        body: { issuerId },
        requiredRoute: "iOS device registry",
      }))!,
    deleteIosDevice: (id, only) =>
      call<IosDeviceRow>("DELETE", `/ios-devices/${encode(id)}`, {
        query: {
          ...(only?.status === undefined ? {} : { status: only.status }),
          ...(only?.requestedBy === undefined
            ? {}
            : { requestedBy: only.requestedBy }),
        },
        requiredRoute: "iOS device registry",
      }),
    deleteNativeBuild: async (id) =>
      (await call<NativeBuildDeleteResult>(
        "DELETE",
        `/native-builds/${encode(id)}`,
        { requiredRoute: "native build deletion" },
      ))!,
  };
};
