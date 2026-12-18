import {
  DatabaseBundleNotFoundError,
  isDatabaseMetadataObject,
  type NativeBuildSubmissionDestination,
  DatabaseConstraintError,
  ReleaseCatalogCompilationError,
  ReleaseCatalogMutationError,
  ReleaseManagementError,
  type Deployment,
  type KeysetInput,
  type NativeBuildRegistration,
  type NativeBuildSandboxScope,
  type NativeBuildScope,
  type ReleaseFilter,
  type ReleasePolicyPatch,
  DatabaseRowReferencedError,
  isDatabaseStorageFullError,
  isDatabaseTransactionError,
  type IosDeviceOutcome,
  type IosDeviceStatus,
} from "@hot-updater/plugin-core";
import { isNativeCompatibilityKey, type Bundle } from "@hot-updater/protocol";

import type { CoreApi } from "./core/api";
import { IosDeviceInputError } from "./core/iosDevices";
import { NATIVE_BUILD_SUBMISSION_DESTINATIONS } from "./core/nativeBuildDestinations";
import { NativeBuildInputError } from "./core/nativeBuilds";
import { HandlerBadRequestError } from "./handlerErrors";
import {
  decodeMaybe,
  isPlatform,
  parseBooleanSearchParam,
  requireRouteParam,
} from "./handlerParameters";
import type { RouteHandler } from "./handlerTypes";

/**
 * The admin API's protocol, which `/version` reports. Protocol 2 pages by
 * key, lists releases by the filter sets their indexes serve, and writes
 * through core's typed operations.
 */
export const ADMIN_API_PROTOCOL = 2;

const json = (body: unknown, status = 200): Response =>
  Response.json(body, { status });

const notFound = () => json({ error: "Not found" }, 404);

const noContent = () => new Response(null, { status: 204 });

/** Runs `route` on core, answering its refusals. */
const onCore =
  (
    route: (
      core: CoreApi,
      request: Request,
      params: Record<string, string>,
    ) => Promise<Response>,
  ): RouteHandler =>
  async (params, request, api) =>
    answer(() => route(api.core, request, params));

/** Core's refusals as HTTP answers; anything else is a server error. */
export const answer = async (
  operation: () => Promise<Response>,
): Promise<Response> => {
  try {
    return await operation();
  } catch (error) {
    if (
      error instanceof ReleaseManagementError ||
      error instanceof ReleaseCatalogMutationError
    ) {
      const status =
        error.code === "RELEASE_NOT_FOUND"
          ? 404
          : error.code === "VERSION_CONFLICT"
            ? 409
            : 400;
      return json({ code: error.code, error: error.message }, status);
    }
    if (
      error instanceof ReleaseCatalogCompilationError &&
      error.code === "CATALOG_OVERSIZE"
    ) {
      return json({ code: error.code, error: error.message }, 400);
    }
    if (error instanceof DatabaseBundleNotFoundError) {
      return json({ code: "BUNDLE_NOT_FOUND", error: error.message }, 404);
    }
    if (error instanceof DatabaseRowReferencedError) {
      return json({ code: "REFERENCED", error: error.message }, 409);
    }
    if (
      error instanceof DatabaseConstraintError &&
      error.model === "native_builds"
    ) {
      return json(
        {
          code: "NATIVE_BUILD_EXISTS",
          error:
            "A native build with this ID or built-in bundle ID is already registered.",
        },
        409,
      );
    }
    if (isDatabaseStorageFullError(error)) {
      return json(
        {
          code: "DATABASE_STORAGE_FULL",
          error:
            error instanceof Error
              ? error.message
              : "Database storage limit reached.",
        },
        507,
      );
    }
    if (isDatabaseTransactionError(error)) {
      console.error("Hot Updater admin transaction rejected:", error);
      return json(
        {
          code: "DATABASE_TRANSACTION_REJECTED",
          error:
            error instanceof Error && error.message.trim().length > 0
              ? error.message
              : "The database rejected the transaction; no changes were committed.",
        },
        500,
      );
    }
    throw error;
  }
};

const LIMITS = { defaultValue: 50, maxValue: 500 } as const;

/** The most IDs one request names: a lookup's, or a write's. */
const MAX_IDS = 100;

/** `order`, `cursor`, and `limit`: one keyset page. */
const keyset = (
  url: URL,
  maxValue: number = LIMITS.maxValue,
  defaultOrder: "asc" | "desc" = "desc",
): KeysetInput => {
  const order = url.searchParams.get("order") ?? defaultOrder;
  if (order !== "asc" && order !== "desc") {
    throw new HandlerBadRequestError("order must be 'asc' or 'desc'.");
  }
  const limitParam = url.searchParams.get("limit");
  const limit =
    limitParam === null
      ? Math.min(LIMITS.defaultValue, maxValue)
      : Number(limitParam);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > maxValue) {
    throw new HandlerBadRequestError(
      `limit must be between 1 and ${maxValue}.`,
    );
  }
  const cursor = url.searchParams.get("cursor");
  const through = url.searchParams.get("through");
  return {
    order,
    limit,
    ...(cursor === null ? {} : { after: cursor }),
    ...(through === null ? {} : { through }),
  };
};

/** A page and the cursor of the next one, when the page is full. */
const page = <T>(
  rows: readonly T[],
  { limit }: KeysetInput,
  keyOf: (row: T) => string,
  extra: Record<string, unknown> = {},
) =>
  json({
    data: rows,
    ...(rows.length === limit && rows.length > 0
      ? { next: keyOf(rows.at(-1)!) }
      : {}),
    ...extra,
  });

const platformOf = (url: URL) => {
  const platform = url.searchParams.get("platform");
  if (platform === null) return undefined;
  if (!isPlatform(platform)) {
    throw new HandlerBadRequestError(
      `Invalid platform: ${platform}. Expected 'ios' or 'android'.`,
    );
  }
  return platform;
};

/** The one filter set a release list names; any other mix of filters is refused. */
const releaseFilter = (url: URL): ReleaseFilter => {
  const params = url.searchParams;
  const named = ["channelId", "platform", "bundleId", "scopeKey"].filter(
    (name) => params.has(name),
  );
  const enabled = parseBooleanSearchParam(url, "enabled");
  const withEnabled = enabled === undefined ? {} : { enabled };
  const set = named.join(",");
  if (set === "" && enabled === undefined) return { kind: "all" };
  if (set === "channelId,platform") {
    const platform = platformOf(url)!;
    return {
      kind: "channelPlatform",
      channelId: params.get("channelId")!,
      platform,
      ...withEnabled,
    };
  }
  if (set === "bundleId" && enabled === undefined) {
    return { kind: "bundle", bundleId: params.get("bundleId")! };
  }
  if (set === "scopeKey") {
    return { kind: "scope", scopeKey: params.get("scopeKey")!, ...withEnabled };
  }
  throw new HandlerBadRequestError(
    "Releases filter by none, channelId and platform (with enabled), bundleId, or scopeKey (with enabled).",
  );
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const body = async (request: Request): Promise<Record<string, unknown>> => {
  const value: unknown = await request.json();
  if (!isRecord(value)) throw new HandlerBadRequestError("Invalid body");
  return value;
};

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0;
const isTextOrNull = (value: unknown) => value === null || isText(value);

const isBundle = (bundle: unknown): boolean =>
  isRecord(bundle) &&
  isText(bundle.id) &&
  typeof bundle.platform === "string" &&
  isPlatform(bundle.platform) &&
  isTextOrNull(bundle.gitCommitHash) &&
  isText(bundle.manifestStorageUri) &&
  isText(bundle.manifestFileHash) &&
  isText(bundle.assetBaseStorageUri) &&
  (bundle.metadata === undefined ||
    isDatabaseMetadataObject(bundle.metadata)) &&
  (bundle.patches === undefined ||
    bundle.patches === null ||
    Array.isArray(bundle.patches));

const isReleasePolicy = (release: unknown): boolean =>
  isRecord(release) &&
  isText(release.channel) &&
  typeof release.enabled === "boolean" &&
  typeof release.shouldForceUpdate === "boolean" &&
  isTextOrNull(release.fingerprintHash) &&
  isTextOrNull(release.targetAppVersion) &&
  (release.message === null || typeof release.message === "string") &&
  (release.rolloutCohortCount === undefined ||
    (Number.isSafeInteger(release.rolloutCohortCount) &&
      (release.rolloutCohortCount as number) >= 0 &&
      (release.rolloutCohortCount as number) <= 1000)) &&
  (release.targetCohorts === undefined ||
    (Array.isArray(release.targetCohorts) &&
      release.targetCohorts.every(isText))) &&
  (release.nativeCompatibilityKey === undefined ||
    release.nativeCompatibilityKey === null ||
    isNativeCompatibilityKey(release.nativeCompatibilityKey));

/** A deployment's shape: a new bundle or a stored bundle's id, and its release policy. */
const isDeployment = (value: unknown): value is Deployment =>
  isRecord(value) &&
  isReleasePolicy(value.release) &&
  ("bundleId" in value
    ? isText(value.bundleId) && !("bundle" in value)
    : isBundle(value.bundle));

/** An expected release revision from a body number or a query string. */
const revisionOf = (value: unknown): number | undefined => {
  if (value === undefined || value === null || value === "") return undefined;
  const revision = typeof value === "string" ? Number(value) : value;
  if (
    typeof revision !== "number" ||
    !Number.isSafeInteger(revision) ||
    revision < 1
  ) {
    throw new HandlerBadRequestError("Invalid expected Release revision");
  }
  return revision;
};

/** A policy change's body: `{ expectedRevision?, patch }`. */
const policyInput = async (request: Request) => {
  const input = await body(request);
  if (!isRecord(input.patch)) {
    throw new HandlerBadRequestError("Invalid Release policy mutation");
  }
  const expectedRevision = revisionOf(input.expectedRevision);
  return {
    patch: input.patch as ReleasePolicyPatch,
    ...(expectedRevision === undefined ? {} : { expectedRevision }),
  };
};

type BundleUpdate = Parameters<CoreApi["updateBundle"]>[1];

/** A bundle update's body: the fields it changes, never another bundle's id. */
const bundleUpdateOf = (value: unknown, bundleId: string): BundleUpdate => {
  if (
    !isRecord(value) ||
    (value.metadata !== undefined && !isDatabaseMetadataObject(value.metadata))
  ) {
    throw new HandlerBadRequestError("Invalid bundle payload");
  }
  const { id, ...update } = value as Partial<Bundle>;
  if (id !== undefined && id !== bundleId) {
    throw new HandlerBadRequestError("Bundle id mismatch");
  }
  return update as BundleUpdate;
};

const NATIVE_BUILD_ARTIFACT_KINDS = new Set(["apk", "aab", "ipa", "app"]);

/** A native build's scope: `fingerprintHash` or `appVersion`, never both. */
const nativeBuildScopeOf = (url: URL): NativeBuildScope => {
  const params = url.searchParams;
  const platform = platformOf(url);
  const channel = params.get("channel");
  const fingerprintHash = params.get("fingerprintHash");
  const appVersion = params.get("appVersion");
  if (
    platform === undefined ||
    !isText(channel) ||
    (fingerprintHash === null) === (appVersion === null) ||
    fingerprintHash === "" ||
    appVersion === ""
  ) {
    throw new HandlerBadRequestError(
      "A native build lookup needs platform, channel, and fingerprintHash or appVersion.",
    );
  }
  const sandbox = sandboxScopeOf(params);
  const scope: NativeBuildScope =
    fingerprintHash !== null
      ? { platform, channel, fingerprintHash, appVersion: null }
      : { platform, channel, fingerprintHash: null, appVersion: appVersion! };
  return sandbox === null ? scope : { ...scope, sandbox };
};

/** The query parameters a sandbox lookup names, all four or none. */
const SANDBOX_SCOPE_PARAMS = [
  "sandboxAppId",
  "sandboxUrlScheme",
  "artifactKind",
  "distribution",
] as const;

/**
 * A lookup's sandbox scope: null without one, and a bad request for one
 * named in part. Core checks each value.
 */
const sandboxScopeOf = (
  params: URLSearchParams,
): NativeBuildSandboxScope | null => {
  const [appId, urlScheme, artifactKind, distribution] =
    SANDBOX_SCOPE_PARAMS.map((name) => params.get(name));
  const named = [appId, urlScheme, artifactKind, distribution].filter(
    (value) => value !== null,
  ).length;
  if (named === 0) return null;
  if (named !== SANDBOX_SCOPE_PARAMS.length) {
    throw new HandlerBadRequestError(
      `A sandbox build lookup needs ${SANDBOX_SCOPE_PARAMS.join(", ")}.`,
    );
  }
  return {
    appId: appId!,
    urlScheme: urlScheme!,
    artifactKind: artifactKind as NativeBuildSandboxScope["artifactKind"],
    distribution: distribution as NativeBuildSandboxScope["distribution"],
  };
};

/** A native build or scope core refuses: a bad request. */
const refusingInvalid = async <T>(operation: () => Promise<T>): Promise<T> => {
  try {
    return await operation();
  } catch (error) {
    if (
      error instanceof NativeBuildInputError ||
      error instanceof IosDeviceInputError
    ) {
      throw new HandlerBadRequestError(error.message);
    }
    throw error;
  }
};

const isNativeBuildRegistration = (
  value: unknown,
): value is NativeBuildRegistration =>
  isRecord(value) &&
  isText(value.id) &&
  isText(value.minBundleId) &&
  typeof value.platform === "string" &&
  isPlatform(value.platform) &&
  isText(value.channel) &&
  isTextOrNull(value.fingerprintHash) &&
  isTextOrNull(value.appVersion) &&
  (value.fingerprintHash === null) !== (value.appVersion === null) &&
  isTextOrNull(value.gitCommitHash) &&
  isTextOrNull(value.buildKey) &&
  (value.buildNumber === undefined || isTextOrNull(value.buildNumber)) &&
  (value.isSandbox === undefined || typeof value.isSandbox === "boolean") &&
  (value.sandboxUrlScheme === undefined ||
    isTextOrNull(value.sandboxUrlScheme)) &&
  (value.sandboxAppId === undefined || isTextOrNull(value.sandboxAppId)) &&
  (value.exportMethod === undefined || isTextOrNull(value.exportMethod)) &&
  (value.nativeAppVersion === undefined ||
    isTextOrNull(value.nativeAppVersion)) &&
  isRecord(value.artifact) &&
  typeof value.artifact.kind === "string" &&
  NATIVE_BUILD_ARTIFACT_KINDS.has(value.artifact.kind) &&
  isText(value.artifact.storageUri) &&
  Number.isSafeInteger(value.artifact.byteSize) &&
  (value.artifact.byteSize as number) >= 0 &&
  isRecord(value.embeddedBundle) &&
  isText(value.embeddedBundle.manifestStorageUri) &&
  isText(value.embeddedBundle.manifestFileHash) &&
  isText(value.embeddedBundle.assetBaseStorageUri) &&
  (value.embeddedBundle.metadata === undefined ||
    isDatabaseMetadataObject(value.embeddedBundle.metadata));

const scopeKeyOf = (params: Record<string, string>) =>
  decodeMaybe(requireRouteParam(params, "scopeKey")) ?? "";

/** Every admin route's handler, by the name `ADMIN_ROUTES` mounts it under. */
export const createAdminRouteHandlers = (): Record<string, RouteHandler> => ({
  listBundles: onCore(async (core, request) => {
    const url = new URL(request.url);
    const input = keyset(url, 100);
    const platform = platformOf(url);
    const withTotal = parseBooleanSearchParam(url, "total") === true;
    const [rows, total] = await Promise.all([
      core.listBundles({ ...input, ...(platform ? { platform } : {}) }),
      withTotal ? core.countBundles(platform) : undefined,
    ]);
    return page(
      rows,
      input,
      (row) => row.bundle.id,
      total === undefined ? {} : { total },
    );
  }),

  getBundle: onCore(async (core, _request, params) => {
    const detail = await core.getBundle(requireRouteParam(params, "id"));
    return detail === null ? notFound() : json({ data: detail });
  }),

  listReleases: onCore(async (core, request) => {
    const url = new URL(request.url);
    const input = keyset(url);
    const rows = await core.listReleases({
      ...input,
      filter: releaseFilter(url),
    });
    return page(rows, input, (row) => row.id);
  }),

  listReleaseCatalogs: onCore(async (core, request) => {
    const input = keyset(new URL(request.url));
    const rows = await core.listReleaseCatalogs(input);
    return page(rows, input, (row) => row.scope_key);
  }),

  /** Up to 100 scope keys that have releases, after `cursor`: one seek each. */
  listReleaseScopeKeys: onCore(async (core, request) => {
    const input = keyset(new URL(request.url), 100, "asc");
    if (input.order !== "asc" || input.through !== undefined) {
      throw new HandlerBadRequestError(
        "Release scopes are listed ascending, by limit and cursor only.",
      );
    }
    const rows = await core.listReleaseScopeKeys({
      limit: input.limit,
      ...(input.after === undefined ? {} : { after: input.after }),
    });
    return page(rows, input, (scopeKey) => scopeKey);
  }),

  /**
   * With `name`, the one channel of that name: 1 read. With `ids`, the
   * channels of up to 100 IDs: 1 batch read. With `limit` or `cursor`, one
   * page by name. With none, every channel, as servers before pages answered.
   */
  getChannels: onCore(async (core, request) => {
    const url = new URL(request.url);
    const name = url.searchParams.get("name");
    if (name !== null) {
      const channel = await core.findChannelByName(name);
      return channel === null ? notFound() : json({ data: channel });
    }
    const ids = url.searchParams.get("ids");
    if (ids !== null) {
      const list = ids.split(",").filter((id) => id.length > 0);
      if (list.length === 0 || list.length > MAX_IDS) {
        throw new HandlerBadRequestError(
          `Channels by ID take ids=<channel id>,... with 1 to ${MAX_IDS} ids.`,
        );
      }
      return json({ data: await core.getChannels(list) });
    }
    if (url.searchParams.has("limit") || url.searchParams.has("cursor")) {
      const input = keyset(url, LIMITS.maxValue, "asc");
      const rows = await core.listChannels(input);
      return page(rows, input, (row) => row.name);
    }
    return json({ data: await core.listChannels() });
  }),

  /** The channel named in the body, created when missing. */
  createChannel: onCore(async (core, request) => {
    const { name } = await body(request);
    if (typeof name !== "string" || name.trim().length === 0) {
      throw new HandlerBadRequestError("Invalid channel name");
    }
    return json({ data: await core.ensureChannel(name) });
  }),

  /** 204 when deleted; 404 or 409 with the reason otherwise. */
  deleteChannel: onCore(async (core, _request, params) => {
    const result = await core.deleteChannel(
      decodeMaybe(requireRouteParam(params, "id")) ?? "",
    );
    if (result.deleted) return noContent();
    return json({ data: result }, result.reason === "not_found" ? 404 : 409);
  }),

  getRelease: onCore(async (core, _request, params) => {
    const row = await core.getRelease(requireRouteParam(params, "id"));
    return row === null ? notFound() : json({ data: row });
  }),

  updateRelease: onCore(async (core, request, params) =>
    json({
      data: await core.updateReleasePolicy({
        ...(await policyInput(request)),
        releaseId: requireRouteParam(params, "id"),
      }),
    }),
  ),

  preflightRelease: onCore(async (core, request, params) =>
    json({
      data: await core.preflightReleasePolicy({
        ...(await policyInput(request)),
        releaseId: requireRouteParam(params, "id"),
      }),
    }),
  ),

  /** Hard deletion names the release twice: in the path and as `confirm`. */
  deleteRelease: onCore(async (core, request, params) => {
    const releaseId = requireRouteParam(params, "id");
    const url = new URL(request.url);
    if (url.searchParams.get("confirm") !== releaseId) {
      throw new HandlerBadRequestError(
        "Release hard deletion requires confirm=<release-id>",
      );
    }
    const expectedRevision = revisionOf(
      url.searchParams.get("expectedRevision"),
    );
    return json({
      data: await core.deleteRelease({
        releaseId,
        ...(expectedRevision === undefined ? {} : { expectedRevision }),
      }),
    });
  }),

  getReleaseCatalogRow: onCore(async (core, _request, params) => {
    const row = await core.getReleaseCatalogRow(scopeKeyOf(params));
    return row === null ? notFound() : json({ data: row });
  }),

  rebuildReleaseCatalog: onCore(async (core, _request, params) =>
    json({ data: await core.rebuildReleaseCatalog(scopeKeyOf(params)) }),
  ),

  /**
   * The release a label names, or `null`: never 404, which tells a client
   * the server has no such route.
   */
  getReleaseByLabel: onCore(async (core, request) => {
    const url = new URL(request.url);
    const channel = url.searchParams.get("channel");
    const platform = platformOf(url);
    const label = Number(url.searchParams.get("label"));
    if (
      channel === null ||
      channel.length === 0 ||
      platform === undefined ||
      !Number.isSafeInteger(label) ||
      label < 1
    ) {
      throw new HandlerBadRequestError(
        "A release label lookup takes channel, platform, and a label of 1 or more.",
      );
    }
    return json({
      data: await core.getReleaseByLabel({ channel, platform, label }),
    });
  }),

  fillReleaseLabels: onCore(async (core, request) => {
    const body: unknown = await request.json().catch(() => ({}));
    const input = (
      body !== null && typeof body === "object" ? body : {}
    ) as Record<string, unknown>;
    return json({
      data: await core.fillReleaseLabels({
        dryRun: input.dryRun === true,
        catalogs: input.catalogs !== false,
      }),
    });
  }),

  updateBundle: onCore(async (core, request, params) => {
    const bundleId = requireRouteParam(params, "id");
    const update = bundleUpdateOf(await request.json(), bundleId);
    await refusingInvalid(() => core.updateBundle(bundleId, update));
    return noContent();
  }),

  countBundles: onCore(async (core, request) =>
    json({ data: await core.countBundles(platformOf(new URL(request.url))) }),
  ),

  countBundleChildren: onCore(async (core, request) => {
    const ids = (new URL(request.url).searchParams.get("ids") ?? "")
      .split(",")
      .filter((id) => id.length > 0);
    if (ids.length === 0 || ids.length > MAX_IDS) {
      throw new HandlerBadRequestError(
        `Bundle child counts take ids=<bundle id>,... with 1 to ${MAX_IDS} ids.`,
      );
    }
    return json({ data: await core.countBundleChildren(ids) });
  }),

  listBundleChildren: onCore(async (core, request, params) => {
    const input = keyset(new URL(request.url));
    const rows = await core.listPatchesFromBase(
      requireRouteParam(params, "id"),
      input,
    );
    return page(rows, input, (row) => row.bundle_id);
  }),

  findBaseCandidates: onCore(async (core, request, params) => {
    const url = new URL(request.url);
    const before = url.searchParams.get("before");
    const limit = Number(url.searchParams.get("limit") ?? "3");
    if (
      before === null ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 100
    ) {
      throw new HandlerBadRequestError(
        "Base candidates need before=<bundle id> and a limit between 1 and 100.",
      );
    }
    return json({
      data: await core.findBaseBundleIds(
        decodeMaybe(requireRouteParam(params, "candidateKey")) ?? "",
        before,
        limit,
      ),
    });
  }),

  deployReleases: onCore(async (core, request) => {
    const { deployments } = await body(request);
    if (
      !Array.isArray(deployments) ||
      deployments.length === 0 ||
      !deployments.every(isDeployment)
    ) {
      throw new HandlerBadRequestError(
        "Deploy needs deployments, each a bundle and its release policy.",
      );
    }
    return json(
      { data: await refusingInvalid(() => core.deploy(deployments)) },
      201,
    );
  }),

  promoteRelease: onCore(async (core, request, params) => {
    const input = await body(request);
    if (
      typeof input.targetChannel !== "string" ||
      (input.action !== undefined &&
        input.action !== "copy" &&
        input.action !== "move")
    ) {
      throw new HandlerBadRequestError("Invalid Release promotion");
    }
    const expectedRevision = revisionOf(input.expectedRevision);
    return json({
      data: await core.promoteRelease({
        releaseId: requireRouteParam(params, "id"),
        targetChannel: input.targetChannel,
        ...(input.action === undefined ? {} : { action: input.action }),
        ...(expectedRevision === undefined ? {} : { expectedRevision }),
      }),
    });
  }),

  preflightReleaseCatalogRebuild: onCore(async (core, _request, params) =>
    json({
      data: await core.preflightReleaseCatalogRebuild(scopeKeyOf(params)),
    }),
  ),

  registerNativeBuild: onCore(async (core, request) => {
    const input = await body(request);
    if (!isNativeBuildRegistration(input)) {
      throw new HandlerBadRequestError("Invalid native build");
    }
    return json(
      { data: await refusingInvalid(() => core.registerNativeBuild(input)) },
      201,
    );
  }),

  // A scope without a build answers 200 with null data, so a 404 means a
  // server without these routes.
  // With `buildKey`, the newest build of the scope with that native build key;
  // with `storeBuild=true`, its marked build; with `builtInOlderThan`, its newest
  // build older than that bundle among the newest and the 100 before it; with
  // `kind`, its newest build of that artifact kind (`artifactKind` names a
  // sandbox scope's).
  findNativeBuild: onCore(async (core, request) => {
    const url = new URL(request.url);
    const scope = nativeBuildScopeOf(url);
    const buildKey = url.searchParams.get("buildKey");
    const builtInOlderThan = url.searchParams.get("builtInOlderThan");
    // Core refuses a kind the platform doesn't build.
    const kind = url.searchParams.get("kind");
    const options = {
      ...(buildKey === null ? {} : { buildKey }),
      ...(url.searchParams.get("storeBuild") === "true"
        ? { storeBuild: true as const }
        : {}),
      ...(builtInOlderThan === null ? {} : { builtInOlderThan }),
      ...(kind === null
        ? {}
        : { artifactKind: kind as NativeBuildSandboxScope["artifactKind"] }),
    };
    return json({
      data: await refusingInvalid(() =>
        Object.keys(options).length === 0
          ? core.findNativeBuild(scope)
          : core.findNativeBuild(scope, options),
      ),
    });
  }),

  // The other install target of a sandbox build's native code; an unknown ID,
  // or a build with none, answers 200 with null data.
  findNativeBuildSibling: onCore(async (core, _request, params) => {
    const build = await core.getNativeBuild(requireRouteParam(params, "id"));
    return json({
      data: build === null ? null : await core.findNativeBuildSibling(build),
    });
  }),

  // An unknown ID answers 200 with null data, as a scope without a build
  // does, so a 404 means a server without the route.
  getNativeBuild: onCore(async (core, _request, params) =>
    json({
      data: await core.getNativeBuild(requireRouteParam(params, "id")),
    }),
  ),

  // The build that compiled in this bundle; none answers 200 with null data.
  findNativeBuildByBuiltInBundle: onCore(async (core, _request, params) =>
    json({
      data: await core.findNativeBuildByBuiltInBundle(
        requireRouteParam(params, "bundleId"),
      ),
    }),
  ),

  listNativeBuilds: onCore(async (core, request) => {
    const url = new URL(request.url);
    const input = keyset(url);
    const channelId = url.searchParams.get("channelId");
    return page(
      await core.listNativeBuilds({
        ...input,
        ...(channelId === null ? {} : { channelId }),
      }),
      input,
      ({ id }) => id,
    );
  }),

  // An unknown ID answers 200 with the not_found result, so a 404 means a
  // server without the route.
  // An unknown ID answers 200 with null data, so a 404 means a server
  // without the route.
  recordNativeBuildSubmission: onCore(async (core, request, params) => {
    const input = await body(request);
    if (
      !isRecord(input) ||
      !Object.values(NATIVE_BUILD_SUBMISSION_DESTINATIONS)
        .flat()
        .includes(input.destination as NativeBuildSubmissionDestination) ||
      !isText(input.version)
    ) {
      throw new HandlerBadRequestError(
        "A native build submission needs a valid store destination and version.",
      );
    }
    const submission = {
      destination: input.destination as NativeBuildSubmissionDestination,
      version: input.version,
    } as const;
    return json({
      data: await refusingInvalid(() =>
        core.recordNativeBuildSubmission(
          requireRouteParam(params, "id"),
          submission,
        ),
      ),
    });
  }),

  // An unknown ID answers 200 with null data, so a 404 means a server without
  // the route.
  markNativeBuild: onCore(async (core, request, params) => {
    const input = await body(request);
    if (!isRecord(input) || typeof input.storeBuild !== "boolean") {
      throw new HandlerBadRequestError(
        "A native build's store build mark needs storeBuild, true or false.",
      );
    }
    const mark = { storeBuild: input.storeBuild };
    return json({
      data: await refusingInvalid(() =>
        core.markNativeBuild(requireRouteParam(params, "id"), mark),
      ),
    });
  }),

  deleteNativeBuild: onCore(async (core, _request, params) =>
    json({
      data: await core.deleteNativeBuild(requireRouteParam(params, "id")),
    }),
  ),

  // The iOS device registry. An unknown ID or UDID answers 200 with null
  // data, so a 404 means a server without these routes.
  listIosDevices: onCore(async (core, request) => {
    const url = new URL(request.url);
    const input = keyset(url);
    const status = url.searchParams.get("status");
    return page(
      await refusingInvalid(() =>
        core.listIosDevices({
          ...input,
          ...(status === null ? {} : { status: status as IosDeviceStatus }),
        }),
      ),
      input,
      ({ id }) => id,
    );
  }),

  findIosDevice: onCore(async (core, _request, params) =>
    json({ data: await core.findIosDevice(requireRouteParam(params, "udid")) }),
  ),

  requestIosDevice: onCore(async (core, request) => {
    const input = await body(request);
    if (
      !isText(input.udid) ||
      !isText(input.name) ||
      !isTextOrNull(input.requestedBy)
    ) {
      throw new HandlerBadRequestError(
        "An iOS device request needs udid, name, and requestedBy, an email or null.",
      );
    }
    const device = {
      udid: input.udid,
      name: input.name,
      requestedBy: input.requestedBy as string | null,
    };
    return json({
      data: await refusingInvalid(() => core.requestIosDevice(device)),
    });
  }),

  approveIosDevice: onCore(async (core, request, params) => {
    const input = await body(request);
    if (
      !isTextOrNull(input.approvedBy) ||
      (input.name !== undefined && !isText(input.name))
    ) {
      throw new HandlerBadRequestError(
        "An iOS device approval needs approvedBy, an email or null, and an optional name.",
      );
    }
    const approval = {
      approvedBy: input.approvedBy as string | null,
      ...(input.name === undefined ? {} : { name: input.name as string }),
    };
    return json({
      data: await refusingInvalid(() =>
        core.approveIosDevice(requireRouteParam(params, "id"), approval),
      ),
    });
  }),

  renameIosDevice: onCore(async (core, request, params) => {
    const input = await body(request);
    if (!isText(input.name)) {
      throw new HandlerBadRequestError("An iOS device's new name is required.");
    }
    const name = input.name;
    return json({
      data: await refusingInvalid(() =>
        core.renameIosDevice(requireRouteParam(params, "id"), name),
      ),
    });
  }),

  recordIosDeviceOutcome: onCore(async (core, request, params) => {
    const input = await body(request);
    const seen = input.seen;
    if (
      !isRecord(seen) ||
      typeof seen.status !== "string" ||
      !(
        seen.approvedAtMs === null || Number.isSafeInteger(seen.approvedAtMs)
      ) ||
      !isText(input.issuerId) ||
      typeof input.outcome !== "string" ||
      (input.reason !== undefined && typeof input.reason !== "string")
    ) {
      throw new HandlerBadRequestError(
        "An iOS device outcome needs seen { status, approvedAtMs }, issuerId, outcome, and an optional reason.",
      );
    }
    const outcome = {
      id: requireRouteParam(params, "id"),
      seen: {
        status: seen.status as IosDeviceStatus,
        approvedAtMs: seen.approvedAtMs as number | null,
      },
      issuerId: input.issuerId,
      outcome: input.outcome as IosDeviceOutcome,
      ...(input.reason === undefined ? {} : { reason: input.reason as string }),
    };
    return json({
      data: await refusingInvalid(() => core.recordIosDeviceOutcome(outcome)),
    });
  }),

  claimIosDeviceAccount: onCore(async (core, request) => {
    const { issuerId } = await body(request);
    if (!isText(issuerId)) {
      throw new HandlerBadRequestError(
        "Claiming the iOS device account needs issuerId.",
      );
    }
    return json({
      data: await refusingInvalid(() => core.claimIosDeviceAccount(issuerId)),
    });
  }),

  // No account yet answers 200 with null data, so a 404 means a server
  // without the route.
  findIosDeviceAccount: onCore(async (core) =>
    json({ data: await core.findIosDeviceAccount() }),
  ),

  markIosDevicesInBuild: onCore(async (core, request) => {
    const input = await body(request);
    const { buildId, ids } = input;
    if (
      !isText(buildId) ||
      !Array.isArray(ids) ||
      !ids.every((id): id is string => isText(id))
    ) {
      throw new HandlerBadRequestError(
        "Marking iOS devices in a build needs buildId and ids.",
      );
    }
    if (ids.length > MAX_IDS) {
      throw new HandlerBadRequestError(
        `Marking iOS devices in a build takes at most ${MAX_IDS} ids a request.`,
      );
    }
    await core.markIosDevicesInBuild({ buildId, ids });
    return noContent();
  }),

  // With `status` or `requestedBy`, only a row that still has them.
  deleteIosDevice: onCore(async (core, request, params) => {
    const url = new URL(request.url);
    const status = url.searchParams.get("status");
    const requestedBy = url.searchParams.get("requestedBy");
    const only = {
      ...(status === null ? {} : { status: status as IosDeviceStatus }),
      ...(requestedBy === null ? {} : { requestedBy }),
    };
    return json({
      data: await refusingInvalid(() =>
        Object.keys(only).length === 0
          ? core.deleteIosDevice(requireRouteParam(params, "id"))
          : core.deleteIosDevice(requireRouteParam(params, "id"), only),
      ),
    });
  }),

  deleteBundles: onCore(async (core, request) => {
    const { ids } = await body(request);
    if (
      !Array.isArray(ids) ||
      !ids.every((id): id is string => typeof id === "string" && id.length > 0)
    ) {
      throw new HandlerBadRequestError("Bundle deletion needs ids");
    }
    // Uncapped: a released 1.1.x `doctor --fix` sends every unreferenced
    // artifact in one request.
    await core.deleteBundles(ids);
    return noContent();
  }),
});

/** The admin mount's routes, by the handler that serves each. */
export const ADMIN_ROUTES: readonly {
  readonly method: string;
  readonly path: string;
  readonly handler: string;
}[] = [
  { method: "POST", path: "/releases", handler: "deployReleases" },
  { method: "POST", path: "/releases/:id/promote", handler: "promoteRelease" },
  { method: "GET", path: "/releases/:id", handler: "getRelease" },
  { method: "GET", path: "/releases", handler: "listReleases" },
  { method: "PATCH", path: "/releases/:id", handler: "updateRelease" },
  {
    method: "POST",
    path: "/releases/:id/preflight",
    handler: "preflightRelease",
  },
  { method: "DELETE", path: "/releases/:id", handler: "deleteRelease" },
  {
    method: "GET",
    path: "/release-catalogs/:scopeKey",
    handler: "getReleaseCatalogRow",
  },
  { method: "GET", path: "/release-catalogs", handler: "listReleaseCatalogs" },
  { method: "GET", path: "/release-scopes", handler: "listReleaseScopeKeys" },
  { method: "GET", path: "/release-labels", handler: "getReleaseByLabel" },
  {
    method: "POST",
    path: "/release-labels/fill",
    handler: "fillReleaseLabels",
  },
  {
    method: "POST",
    path: "/release-catalogs/:scopeKey/rebuild",
    handler: "rebuildReleaseCatalog",
  },
  {
    method: "POST",
    path: "/release-catalogs/:scopeKey/preflight",
    handler: "preflightReleaseCatalogRebuild",
  },
  { method: "GET", path: "/channels", handler: "getChannels" },
  { method: "POST", path: "/channels", handler: "createChannel" },
  { method: "DELETE", path: "/channels/:id", handler: "deleteChannel" },
  { method: "GET", path: "/bundles/count", handler: "countBundles" },
  {
    method: "GET",
    path: "/bundles/child-counts",
    handler: "countBundleChildren",
  },
  { method: "GET", path: "/bundles/:id", handler: "getBundle" },
  { method: "GET", path: "/bundles", handler: "listBundles" },
  { method: "PATCH", path: "/bundles/:id", handler: "updateBundle" },
  { method: "POST", path: "/bundles/delete", handler: "deleteBundles" },
  {
    method: "GET",
    path: "/bundles/:id/children",
    handler: "listBundleChildren",
  },
  {
    method: "GET",
    path: "/base-candidates/:candidateKey",
    handler: "findBaseCandidates",
  },
  { method: "POST", path: "/native-builds", handler: "registerNativeBuild" },
  { method: "GET", path: "/native-builds/latest", handler: "findNativeBuild" },
  {
    method: "GET",
    path: "/native-builds/built-in/:bundleId",
    handler: "findNativeBuildByBuiltInBundle",
  },
  {
    method: "GET",
    path: "/native-builds/:id/sibling",
    handler: "findNativeBuildSibling",
  },
  { method: "GET", path: "/native-builds/:id", handler: "getNativeBuild" },
  { method: "GET", path: "/native-builds", handler: "listNativeBuilds" },
  {
    method: "POST",
    path: "/native-builds/:id/submission",
    handler: "recordNativeBuildSubmission",
  },
  {
    method: "POST",
    path: "/native-builds/:id/store-build",
    handler: "markNativeBuild",
  },
  {
    method: "DELETE",
    path: "/native-builds/:id",
    handler: "deleteNativeBuild",
  },
  { method: "GET", path: "/ios-devices", handler: "listIosDevices" },
  { method: "POST", path: "/ios-devices", handler: "requestIosDevice" },
  {
    method: "GET",
    path: "/ios-devices/udid/:udid",
    handler: "findIosDevice",
  },
  {
    method: "POST",
    path: "/ios-devices/in-build",
    handler: "markIosDevicesInBuild",
  },
  {
    method: "GET",
    path: "/ios-devices/account",
    handler: "findIosDeviceAccount",
  },
  {
    method: "POST",
    path: "/ios-devices/account",
    handler: "claimIosDeviceAccount",
  },
  {
    method: "POST",
    path: "/ios-devices/:id/approval",
    handler: "approveIosDevice",
  },
  {
    method: "POST",
    path: "/ios-devices/:id/outcome",
    handler: "recordIosDeviceOutcome",
  },
  { method: "PATCH", path: "/ios-devices/:id", handler: "renameIosDevice" },
  { method: "DELETE", path: "/ios-devices/:id", handler: "deleteIosDevice" },
];
