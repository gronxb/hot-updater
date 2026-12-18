import { isDatabaseStorageFullError } from "@hot-updater/plugin-core";
import type { Firestore } from "firebase-admin/firestore";
import { describe, expect, it } from "vitest";

import { createFirestoreStore } from "./firestoreStore";

describe("createFirestoreStore storage-full classification", () => {
  const makeStore = (runTransactionImpl: () => Promise<unknown>) =>
    createFirestoreStore({
      collection: "hot_updater_v1",
      firestore: {
        collection: () => ({ doc: () => ({}) }),
        runTransaction: runTransactionImpl,
      } as unknown as Firestore,
    });

  const op = [
    {
      type: "put" as const,
      key: { pk: "t", sk: "k" },
      value: { _v: 0 },
    },
  ];

  it("classifies gRPC code 8 with storage/size-limit message as DatabaseStorageFullError", async () => {
    const store = makeStore(async () => {
      throw Object.assign(
        new Error("8 RESOURCE_EXHAUSTED: Database storage size limit exceeded"),
        { code: 8 },
      );
    });
    await expect(store.write(op)).rejects.toSatisfy(isDatabaseStorageFullError);
  });

  it("keeps transient gRPC code 8 QPS quota errors retryable", async () => {
    const store = makeStore(async () => {
      throw Object.assign(
        new Error("8 RESOURCE_EXHAUSTED: Quota exceeded for write requests"),
        { code: 8 },
      );
    });
    await expect(store.write(op)).resolves.toEqual({ ok: false, retry: true });
  });
});
