import { describe, expect, it } from "vitest";

import { isDatabaseBusyError } from "./busy";
import {
  DatabaseAmbiguousCommitError,
  DatabaseConflictError,
  DatabaseStorageFullError,
  DatabaseTransactionError,
  isDatabaseAmbiguousCommitError,
  isDatabaseStorageFullError,
  isDatabaseTransactionError,
} from "./errors";

const failure = (message: string, fields: object) =>
  Object.assign(new Error(message), fields);

describe("isDatabaseBusyError", () => {
  it.each([
    [
      "a transaction out of retries",
      new DatabaseConflictError("The transaction conflicted 8 times."),
    ],
    [
      "a throttled DynamoDB read",
      failure("Throughput exceeds the current capacity of your table.", {
        name: "ProvisionedThroughputExceededException",
      }),
    ],
    ["an HTTP 429", failure("Too Many Requests", { status: 429 })],
    [
      "an AWS SDK 429",
      failure("Too Many Requests", { $metadata: { httpStatusCode: 429 } }),
    ],
    [
      "Firestore's RESOURCE_EXHAUSTED",
      failure("8 RESOURCE_EXHAUSTED: Quota exceeded.", { code: 8 }),
    ],
  ])("holds for %s", (_case, error) => {
    expect(isDatabaseBusyError(error)).toBe(true);
  });

  it.each([
    ["a gauge below zero", new DatabaseTransactionError("gauge below zero")],
    [
      "a storage-full error (even wrapping gRPC 8)",
      new DatabaseStorageFullError("full", {
        cause: failure("8 RESOURCE_EXHAUSTED: Storage quota exceeded.", {
          code: 8,
        }),
      }),
    ],
    ["MongoDB's unknown error, also code 8", failure("unknown", { code: 8 })],
    [
      "a refused connection",
      failure("connect ECONNREFUSED", { code: "ECONNREFUSED" }),
    ],
    ["a thrown string", "busy"],
  ])("does not hold for %s", (_case, error) => {
    expect(isDatabaseBusyError(error)).toBe(false);
  });
});

describe("isDatabaseStorageFullError", () => {
  it("matches instances, symbol-branded cross-package errors, and causes", () => {
    const direct = new DatabaseStorageFullError();
    expect(isDatabaseStorageFullError(direct)).toBe(true);
    expect(
      isDatabaseStorageFullError(new Error("wrapped", { cause: direct })),
    ).toBe(true);
    const foreign = Object.assign(new Error("foreign"), {
      [Symbol.for("@hot-updater/plugin-core/database-storage-full")]: true,
    });
    expect(isDatabaseStorageFullError(foreign)).toBe(true);
    expect(isDatabaseStorageFullError(new Error("unrelated"))).toBe(false);
  });
});

describe("isDatabaseTransactionError", () => {
  it("matches instances, subclasses (DatabaseStorageFullError), symbol-branded copies, and causes", () => {
    const direct = new DatabaseTransactionError("rejected");
    const full = new DatabaseStorageFullError();
    expect(full).toBeInstanceOf(DatabaseTransactionError);
    expect(isDatabaseTransactionError(direct)).toBe(true);
    expect(isDatabaseTransactionError(full)).toBe(true);
    expect(isDatabaseStorageFullError(direct)).toBe(false);
    expect(
      isDatabaseTransactionError(new Error("wrapped", { cause: direct })),
    ).toBe(true);
    const foreign = Object.assign(new Error("foreign"), {
      [Symbol.for("@hot-updater/plugin-core/database-transaction")]: true,
    });
    expect(isDatabaseTransactionError(foreign)).toBe(true);
    expect(isDatabaseTransactionError(new Error("unrelated"))).toBe(false);

    // An ambiguous commit error (same-realm or cross-realm) must NEVER be
    // misclassified as definite even if its cause chain contains one.
    const sameRealmAmbig = new DatabaseAmbiguousCommitError("unknown", {
      cause: direct,
    });
    const crossRealmAmbig = Object.assign(
      new Error("unknown", { cause: full }),
      {
        name: "DatabaseAmbiguousCommitError",
        [Symbol.for("@hot-updater/plugin-core/database-ambiguous-commit")]:
          true,
      },
    );
    expect(isDatabaseAmbiguousCommitError(sameRealmAmbig)).toBe(true);
    expect(isDatabaseAmbiguousCommitError(crossRealmAmbig)).toBe(true);
    expect(isDatabaseTransactionError(sameRealmAmbig)).toBe(false);
    expect(isDatabaseTransactionError(crossRealmAmbig)).toBe(false);
    expect(isDatabaseStorageFullError(crossRealmAmbig)).toBe(false);
  });
});
