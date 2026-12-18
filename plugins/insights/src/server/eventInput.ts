import { createUUIDv7, isUUIDv7 } from "@hot-updater/plugin-core";

import type {
  BundleEventFailureInput,
  InsightsHttpResponse,
  CreateBundleEventRequest,
  CreateBundleEventRequestBase,
} from "./domain";
import {
  InsightsBadRequestError,
  InsightsPayloadTooLargeError,
} from "./errors";
import type { BundleEventRow } from "./eventRow";

const MAX_EVENT_STRING_LENGTH = 1_024;
const MAX_IDENTITY_LENGTH = 255;
export const EVENT_BODY_MAX_BYTES = 16 * 1_024;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireStringField(
  payload: Readonly<Record<string, unknown>>,
  key: string,
): string {
  const value = payload[key];
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > MAX_EVENT_STRING_LENGTH ||
    new TextDecoder("utf-8", { ignoreBOM: true }).decode(
      new TextEncoder().encode(value),
    ) !== value
  ) {
    throw new InsightsBadRequestError(`Invalid event field: ${key}`);
  }
  return value;
}

function requireNullableStringField(
  payload: Readonly<Record<string, unknown>>,
  key: string,
): string | null {
  if (payload[key] === null) return null;
  return requireStringField(payload, key);
}

function requireIdentityField(
  payload: Readonly<Record<string, unknown>>,
  key: "installId" | "userId",
): string {
  const value = requireStringField(payload, key);
  if (value.length > MAX_IDENTITY_LENGTH) {
    throw new InsightsBadRequestError(`Invalid event field: ${key}`);
  }
  return value;
}

/**
 * The report's idempotency key, when the client sends one: it creates the
 * UUIDv7 once and repeats it on every retry of that report.
 */
function readEventId(
  payload: Readonly<Record<string, unknown>>,
): string | undefined {
  const value = payload.eventId;
  if (value === undefined) return undefined;
  if (!isUUIDv7(value)) {
    throw new InsightsBadRequestError("Invalid event field: eventId");
  }
  return value;
}

/**
 * The native build's built-in bundle ID: a bundle ID's length at most, and
 * left out when it is missing or malformed, so the report still records.
 */
const readMinBundleId = (value: unknown): string | null =>
  typeof value === "string" && value.length > 0 && value.length <= 36
    ? value
    : null;

/** One value of an open set: any other value reads as `unknown`. */
const oneOf = <const T extends string>(
  values: readonly T[],
  value: unknown,
): T | "unknown" => (values.includes(value as T) ? (value as T) : "unknown");

const STAGES = ["check", "download", "install"] as const;
const REASONS = [
  "network",
  "http",
  "invalid_response",
  "hash_mismatch",
  "signature",
  "patch",
  "extract",
  "storage",
] as const;
const RESOURCES = [
  "catalog",
  "artifact",
  "manifest",
  "file",
  "patch",
  "archive",
] as const;
const TRANSPORTS = [
  "timeout",
  "dns",
  "tls",
  "connection",
  "offline",
  "cancelled",
] as const;
const DELIVERIES = ["patch", "manifest", "archive"] as const;

/** A storage error code: letters, digits, and `._-`. */
const CODE = /^[A-Za-z0-9._-]{1,64}$/;
const readCode = (value: unknown): string | undefined =>
  typeof value === "string" && CODE.test(value) ? value : undefined;

const readMetadata = (
  payload: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> =>
  isRecord(payload.metadata) ? payload.metadata : {};

/**
 * What an UPDATE_FAILED report says failed. It never refuses the report: an
 * unknown value of a set reads as `unknown`, a missing or malformed failure
 * as an unknown stage and reason, and a malformed optional field is left out,
 * as is a null one.
 */
function readFailure(value: unknown): BundleEventFailureInput {
  const failure = isRecord(value) ? value : {};
  const httpStatus = failure.httpStatus;
  const originCode = readCode(failure.originCode);
  const errorMessage =
    typeof failure.errorMessage === "string" &&
    failure.errorMessage.length <= 2_048
      ? failure.errorMessage
      : undefined;
  const errorStack =
    typeof failure.errorStack === "string" && failure.errorStack.length <= 4_096
      ? failure.errorStack
      : undefined;
  return {
    stage: oneOf(STAGES, failure.stage),
    reason: oneOf(REASONS, failure.reason),
    ...(failure.resource == null
      ? {}
      : { resource: oneOf(RESOURCES, failure.resource) }),
    ...(Number.isSafeInteger(httpStatus) &&
    (httpStatus as number) >= 100 &&
    (httpStatus as number) <= 599
      ? { httpStatus: httpStatus as number }
      : {}),
    ...(failure.transport == null
      ? {}
      : { transport: oneOf(TRANSPORTS, failure.transport) }),
    ...(originCode === undefined ? {} : { originCode }),
    ...(errorMessage === undefined ? {} : { errorMessage }),
    ...(errorStack === undefined ? {} : { errorStack }),
  };
}

function readHttpResponse(value: unknown): InsightsHttpResponse {
  if (
    !isRecord(value) ||
    (value.resource !== "catalog" && value.resource !== "artifact") ||
    typeof value.path !== "string" ||
    value.path.length > 1_024 ||
    !Number.isSafeInteger(value.status) ||
    (value.status as number) < 100 ||
    (value.status as number) > 599 ||
    (value.body !== null &&
      (typeof value.body !== "string" ||
        new TextEncoder().encode(JSON.stringify(value.body)).byteLength >
          4_096)) ||
    typeof value.bodyTruncated !== "boolean" ||
    !Number.isSafeInteger(value.receivedAtMs) ||
    (value.receivedAtMs as number) < 0
  )
    throw new InsightsBadRequestError("Invalid HTTP response details");
  return {
    resource: value.resource,
    path: value.path,
    status: value.status as number,
    body: value.body as string | null,
    bodyTruncated: value.bodyTruncated,
    receivedAtMs: value.receivedAtMs as number,
  };
}

async function readBoundedText(request: Request): Promise<string> {
  const contentLength = request.headers.get("content-length");
  const declaredByteLength = Number(contentLength);
  if (
    contentLength !== null &&
    Number.isSafeInteger(declaredByteLength) &&
    declaredByteLength > EVENT_BODY_MAX_BYTES
  ) {
    throw new InsightsPayloadTooLargeError(EVENT_BODY_MAX_BYTES);
  }
  if (request.body === null) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let byteLength = 0;
  let text = "";
  while (true) {
    const result = await reader.read();
    if (result.done) break;
    byteLength += result.value.byteLength;
    if (byteLength > EVENT_BODY_MAX_BYTES) {
      await reader.cancel();
      throw new InsightsPayloadTooLargeError(EVENT_BODY_MAX_BYTES);
    }
    text += decoder.decode(result.value, { stream: true });
  }
  return text + decoder.decode();
}

async function parseJson(request: Request): Promise<unknown> {
  const text = await readBoundedText(request);
  try {
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new InsightsBadRequestError("Invalid event payload");
    }
    throw error;
  }
}

function requireEvent(payload: unknown): CreateBundleEventRequest {
  // Fields this server does not know are ignored, not refused, so a report
  // from a newer SDK that adds one still records on an older server.
  if (!isRecord(payload)) {
    throw new InsightsBadRequestError("Invalid event payload");
  }
  const platform = requireStringField(payload, "platform");
  if (platform !== "ios" && platform !== "android") {
    throw new InsightsBadRequestError("Invalid event field: platform");
  }
  const eventId = readEventId(payload);
  const metadata = readMetadata(payload);
  const httpMetadata =
    metadata.httpResponse === undefined
      ? {}
      : { httpResponse: readHttpResponse(metadata.httpResponse) };
  const base: CreateBundleEventRequestBase = {
    ...(metadata.httpResponse === undefined ? {} : { metadata: httpMetadata }),
    ...(eventId === undefined ? {} : { eventId }),
    installId: requireIdentityField(payload, "installId"),
    toBundleId: requireStringField(payload, "toBundleId"),
    ...(payload.userId === undefined
      ? {}
      : { userId: requireIdentityField(payload, "userId") }),
    platform,
    appVersion: requireStringField(payload, "appVersion"),
    channel: requireStringField(payload, "channel"),
    cohort: requireStringField(payload, "cohort"),
    fingerprintHash: requireNullableStringField(payload, "fingerprintHash"),
    sdkVersion:
      payload.sdkVersion === undefined
        ? null
        : requireNullableStringField(payload, "sdkVersion"),
    minBundleId: readMinBundleId(payload.minBundleId),
    fromReleaseId: requireNullableStringField(payload, "fromReleaseId"),
    toReleaseId: requireNullableStringField(payload, "toReleaseId"),
  };
  const type = requireStringField(payload, "type");
  const movement = () => {
    const updateStrategy = requireStringField(payload, "updateStrategy");
    if (updateStrategy !== "fingerprint" && updateStrategy !== "appVersion") {
      throw new InsightsBadRequestError("Invalid event field: updateStrategy");
    }
    return {
      ...base,
      fromBundleId: requireStringField(payload, "fromBundleId"),
      updateStrategy,
    } as const;
  };
  switch (type) {
    case "UPDATE_DOWNLOADED": {
      const delivery = metadata.delivery;
      const read = {
        ...httpMetadata,
        ...(delivery == null ? {} : { delivery: oneOf(DELIVERIES, delivery) }),
        ...(metadata.patchFallback === true
          ? { patchFallback: true as const }
          : {}),
      };
      return {
        ...movement(),
        type,
        ...(Object.keys(read).length === 0 ? {} : { metadata: read }),
      };
    }
    case "UPDATE_APPLIED":
    case "RECOVERED":
      return { ...movement(), type };
    case "UPDATE_FAILED":
      return {
        ...movement(),
        type,
        metadata: { ...httpMetadata, failure: readFailure(metadata.failure) },
      };
    case "UNCHANGED":
      if (payload.fromBundleId !== null || payload.updateStrategy !== null) {
        throw new InsightsBadRequestError("Invalid unchanged event shape");
      }
      return {
        ...base,
        type,
        fromBundleId: null,
        updateStrategy: null,
      };
    default:
      throw new InsightsBadRequestError("Invalid event field: type");
  }
}

export async function parseBundleEventRequest(
  request: Request,
): Promise<CreateBundleEventRequest> {
  const payload = await parseJson(request);
  return requireEvent(payload);
}

/**
 * Which events persist `metadata.http_response` snapshots:
 * - `"errors"` (default): persist only on `UPDATE_FAILED` reports, avoiding
 *   duplicating multi-KB 200 OK catalog JSON across every successful event and
 *   400-day installation head.
 * - `"all"`: persist on every report that carries `metadata.httpResponse`.
 * - `"none"`: never persist `http_response`.
 */
export type InsightsHttpResponsePolicy = "errors" | "all" | "none";

export const DEFAULT_INSIGHTS_HTTP_RESPONSE: InsightsHttpResponsePolicy =
  "errors";

export function createBundleEventRow(
  input: CreateBundleEventRequest,
  options?: { readonly httpResponse?: InsightsHttpResponsePolicy },
): BundleEventRow {
  input = requireEvent(input);
  const base = {
    app_version: input.appVersion,
    channel: input.channel,
    from_release_id: input.fromReleaseId,
    // The client's ID makes a retried report the same row, which records once.
    id: input.eventId ?? createUUIDv7(),
    install_id: input.installId,
    platform: input.platform,
    received_at_ms: Date.now(),
    to_bundle_id: input.toBundleId,
    to_release_id: input.toReleaseId,
    user_id: input.userId ?? null,
  };
  const policy = options?.httpResponse ?? DEFAULT_INSIGHTS_HTTP_RESPONSE;
  const keepResponse =
    policy === "all" || (policy === "errors" && input.type === "UPDATE_FAILED");
  const response = keepResponse ? input.metadata?.httpResponse : undefined;
  const metadata = {
    ...(response
      ? {
          http_response: {
            resource: response.resource,
            path: response.path,
            status: response.status,
            body: response.body,
            body_truncated: response.bodyTruncated,
            received_at_ms: response.receivedAtMs,
          },
        }
      : {}),
    cohort: input.cohort,
    fingerprint_hash: input.fingerprintHash,
    sdk_version: input.sdkVersion ?? null,
    ...(input.minBundleId ? { min_bundle_id: input.minBundleId } : {}),
    update_strategy: input.updateStrategy,
  };
  switch (input.type) {
    case "UPDATE_DOWNLOADED": {
      const { delivery, patchFallback } = input.metadata ?? {};
      return {
        ...base,
        from_bundle_id: input.fromBundleId,
        type: input.type,
        metadata: {
          ...metadata,
          ...(delivery === undefined ? {} : { delivery }),
          ...(patchFallback ? { patch_fallback: true } : {}),
        },
      };
    }
    case "UPDATE_APPLIED":
    case "RECOVERED":
      return {
        ...base,
        from_bundle_id: input.fromBundleId,
        type: input.type,
        metadata,
      };
    case "UPDATE_FAILED": {
      const { failure } = input.metadata;
      return {
        ...base,
        from_bundle_id: input.fromBundleId,
        type: input.type,
        metadata: {
          ...metadata,
          failure: {
            stage: failure.stage,
            reason: failure.reason,
            ...(failure.errorMessage === undefined
              ? {}
              : { error_message: failure.errorMessage }),
            ...(failure.errorStack === undefined
              ? {}
              : { error_stack: failure.errorStack }),
            ...(failure.resource === undefined
              ? {}
              : { resource: failure.resource }),
            ...(failure.httpStatus === undefined
              ? {}
              : { http_status: failure.httpStatus }),
            ...(failure.transport === undefined
              ? {}
              : { transport: failure.transport }),
            ...(failure.originCode === undefined
              ? {}
              : { origin_code: failure.originCode }),
          },
        },
      };
    }
    case "UNCHANGED":
      return {
        ...base,
        from_bundle_id: null,
        type: input.type,
        metadata,
      };
  }
}
