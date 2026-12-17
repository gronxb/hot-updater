import fs from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { REPOSITORY_ROOT } from "../shared/targets.ts";
import { startLocalS3Server } from "./s3-server.ts";

const s3Require = createRequire(
  path.join(REPOSITORY_ROOT, "plugins/storage-s3/package.json"),
);
const {
  CreateBucketCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} = s3Require("@aws-sdk/client-s3");
const { Upload } = s3Require("@aws-sdk/lib-storage");
const { getSignedUrl } = s3Require("@aws-sdk/s3-request-presigner");

describe("local Node S3 server", () => {
  it("supports bucket creation, uploads, presigned GETs, listing, and deletion with AWS SDK v3", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "hu-local-s3-"));
    const server = await startLocalS3Server({ port: 0, dataDir: dir });
    const client = new S3Client({
      endpoint: `http://127.0.0.1:${server.port}`,
      region: "us-east-1",
      credentials: {
        accessKeyId: "hot-updater-local",
        secretAccessKey: "secret",
      },
      forcePathStyle: true,
    });
    const bucket = "hot-updater-test";
    try {
      await client.send(new CreateBucketCommand({ Bucket: bucket }));

      await new Upload({
        client,
        params: {
          Bucket: bucket,
          Key: "bundles/b1/bundle.zip",
          Body: Buffer.from("zip-payload-1"),
          ContentType: "application/zip",
        },
      }).done();

      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: "bundles/b2/bundle.zip",
          Body: Buffer.from("zip-payload-2"),
          ContentType: "application/zip",
        }),
      );

      const head = await client.send(
        new HeadObjectCommand({
          Bucket: bucket,
          Key: "bundles/b1/bundle.zip",
        }),
      );
      expect(head.ContentLength).toBe(13);
      expect(head.ContentType).toBe("application/zip");

      const get = await client.send(
        new GetObjectCommand({
          Bucket: bucket,
          Key: "bundles/b1/bundle.zip",
        }),
      );
      expect(await get.Body?.transformToString()).toBe("zip-payload-1");

      const signed = await getSignedUrl(
        client,
        new GetObjectCommand({
          Bucket: bucket,
          Key: "bundles/b1/bundle.zip",
        }),
        { expiresIn: 60 },
      );
      const fetched = await fetch(signed);
      expect(fetched.status).toBe(200);
      expect(await fetched.text()).toBe("zip-payload-1");

      const listed = await client.send(
        new ListObjectsV2Command({ Bucket: bucket, Prefix: "bundles/" }),
      );
      expect(
        listed.Contents?.map((item: { Key?: string }) => item.Key),
      ).toEqual(["bundles/b1/bundle.zip", "bundles/b2/bundle.zip"]);

      await client.send(
        new DeleteObjectCommand({
          Bucket: bucket,
          Key: "bundles/b1/bundle.zip",
        }),
      );
      await client.send(
        new DeleteObjectsCommand({
          Bucket: bucket,
          Delete: { Objects: [{ Key: "bundles/b2/bundle.zip" }] },
        }),
      );

      const afterDelete = await client.send(
        new ListObjectsV2Command({ Bucket: bucket, Prefix: "bundles/" }),
      );
      expect(afterDelete.Contents ?? []).toEqual([]);
    } finally {
      client.destroy();
      await server.stop();
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
