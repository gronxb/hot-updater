import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";

type StoredMetadata = {
  contentType: string;
  etag: string;
  lastModified: string;
};

type MultipartUpload = {
  bucket: string;
  key: string;
  contentType: string;
  parts: Map<number, Buffer>;
};

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function decodeXml(value: string): string {
  return value
    .replaceAll("&apos;", "'")
    .replaceAll("&quot;", '"')
    .replaceAll("&gt;", ">")
    .replaceAll("&lt;", "<")
    .replaceAll("&amp;", "&");
}

function md5Hex(data: Buffer): string {
  return createHash("md5").update(data).digest("hex");
}

function decodeAwsChunked(raw: Buffer): Buffer {
  const chunks: Buffer[] = [];
  let offset = 0;
  while (offset < raw.length) {
    const lineEnd = raw.indexOf("\r\n", offset);
    if (lineEnd < 0) break;
    const header = raw.subarray(offset, lineEnd).toString("utf8");
    const semi = header.indexOf(";");
    const sizeHex = (semi >= 0 ? header.slice(0, semi) : header).trim();
    const size = Number.parseInt(sizeHex, 16);
    if (!Number.isFinite(size) || size < 0) break;
    offset = lineEnd + 2;
    if (size === 0) break;
    chunks.push(raw.subarray(offset, offset + size));
    offset += size + 2;
  }
  return Buffer.concat(chunks);
}

async function readBody(req: http.IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks);
  const shaHeader = String(req.headers["x-amz-content-sha256"] ?? "");
  const encoding = String(req.headers["content-encoding"] ?? "");
  if (shaHeader.startsWith("STREAMING-") || encoding.includes("aws-chunked")) {
    return decodeAwsChunked(raw);
  }
  return raw;
}

function safeResolve(baseDir: string, ...segments: string[]): string {
  const root = path.resolve(baseDir);
  const target = path.resolve(root, ...segments);
  if (target !== root && !target.startsWith(root + path.sep)) {
    throw new Error("Invalid S3 path");
  }
  return target;
}

async function listFilesRecursive(
  dir: string,
  prefix = "",
): Promise<{ key: string; size: number; mtime: Date; etag: string }[]> {
  const entries = await fs
    .readdir(dir, { withFileTypes: true })
    .catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return [];
      throw error;
    });
  const results: { key: string; size: number; mtime: Date; etag: string }[] =
    [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const nested = await listFilesRecursive(
        full,
        prefix ? `${prefix}/${entry.name}` : entry.name,
      );
      results.push(...nested);
    } else if (entry.isFile() && !entry.name.endsWith(".s3meta.json")) {
      const stat = await fs.stat(full);
      const key = prefix ? `${prefix}/${entry.name}` : entry.name;
      let etag = `"${stat.size}-${Math.floor(stat.mtimeMs)}"`;
      try {
        const meta = JSON.parse(
          await fs.readFile(`${full}.s3meta.json`, "utf8"),
        ) as StoredMetadata;
        if (meta.etag) etag = meta.etag;
      } catch {
        /* Metadata is optional. */
      }
      results.push({ key, size: stat.size, mtime: stat.mtime, etag });
    }
  }
  results.sort((a, b) => a.key.localeCompare(b.key));
  return results;
}

function sendXml(res: http.ServerResponse, status: number, body: string) {
  const payload = Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>${body}`);
  res.writeHead(status, {
    "Content-Type": "application/xml",
    "Content-Length": String(payload.length),
  });
  res.end(payload);
}

function sendError(
  res: http.ServerResponse,
  status: number,
  code: string,
  message: string,
) {
  sendXml(
    res,
    status,
    `<Error><Code>${escapeXml(code)}</Code><Message>${escapeXml(message)}</Message></Error>`,
  );
}

export async function startLocalS3Server(options: {
  port: number;
  dataDir: string;
}): Promise<{ port: number; stop: () => Promise<void> }> {
  const rootDir = path.resolve(options.dataDir);
  await fs.mkdir(rootDir, { recursive: true, mode: 0o700 });
  const uploads = new Map<string, MultipartUpload>();

  async function writeObject(
    bucket: string,
    key: string,
    body: Buffer,
    contentType: string,
  ): Promise<StoredMetadata> {
    const filePath = safeResolve(rootDir, bucket, key);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, body);
    const meta: StoredMetadata = {
      contentType: contentType || "application/octet-stream",
      etag: `"${md5Hex(body)}"`,
      lastModified: new Date().toUTCString(),
    };
    await fs.writeFile(`${filePath}.s3meta.json`, JSON.stringify(meta));
    return meta;
  }

  async function deleteObject(bucket: string, key: string): Promise<void> {
    const filePath = safeResolve(rootDir, bucket, key);
    await fs.rm(filePath, { force: true });
    await fs.rm(`${filePath}.s3meta.json`, { force: true });
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (url.pathname === "/minio/health/ready") {
        res.writeHead(200);
        res.end("ok");
        return;
      }

      const rawSegments = url.pathname
        .replace(/^\/+/, "")
        .split("/")
        .filter((s) => s.length > 0)
        .map((s) => decodeURIComponent(s));

      const bucket = rawSegments[0];
      const key = rawSegments.slice(1).join("/");

      if (!bucket) {
        sendXml(res, 200, "<ListAllMyBucketsResult><Buckets/></ListAllMyBucketsResult>");
        return;
      }

      const bucketDir = safeResolve(rootDir, bucket);

      // Bucket-level operations
      if (!key) {
        if (req.method === "PUT") {
          await fs.mkdir(bucketDir, { recursive: true });
          res.writeHead(200);
          res.end();
          return;
        }
        if (req.method === "HEAD") {
          const exists = await fs
            .stat(bucketDir)
            .then((s) => s.isDirectory())
            .catch(() => false);
          res.writeHead(exists ? 200 : 404);
          res.end();
          return;
        }
        if (req.method === "GET" && url.searchParams.get("list-type") === "2") {
          const prefix = url.searchParams.get("prefix") ?? "";
          const maxKeys = Math.max(
            1,
            Number.parseInt(url.searchParams.get("max-keys") ?? "1000", 10) ||
              1000,
          );
          const token = url.searchParams.get("continuation-token") ?? "";
          const all = (await listFilesRecursive(bucketDir)).filter((item) =>
            item.key.startsWith(prefix),
          );
          const startIndex = token ? Number.parseInt(token, 10) || 0 : 0;
          const page = all.slice(startIndex, startIndex + maxKeys);
          const isTruncated = startIndex + page.length < all.length;
          const contents = page
            .map(
              (item) =>
                `<Contents><Key>${escapeXml(item.key)}</Key><LastModified>${item.mtime.toISOString()}</LastModified><ETag>${escapeXml(item.etag)}</ETag><Size>${item.size}</Size></Contents>`,
            )
            .join("");
          const nextToken = isTruncated
            ? `<NextContinuationToken>${startIndex + page.length}</NextContinuationToken>`
            : "";
          sendXml(
            res,
            200,
            `<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>${escapeXml(bucket)}</Name><Prefix>${escapeXml(prefix)}</Prefix><KeyCount>${page.length}</KeyCount><MaxKeys>${maxKeys}</MaxKeys><IsTruncated>${isTruncated}</IsTruncated>${nextToken}${contents}</ListBucketResult>`,
          );
          return;
        }
        if (req.method === "POST" && url.searchParams.has("delete")) {
          const body = (await readBody(req)).toString("utf8");
          const deleted: string[] = [];
          for (const match of body.matchAll(/<Key>([\s\S]*?)<\/Key>/g)) {
            const targetKey = decodeXml(match[1]!);
            await deleteObject(bucket, targetKey);
            deleted.push(`<Deleted><Key>${escapeXml(targetKey)}</Key></Deleted>`);
          }
          sendXml(
            res,
            200,
            `<DeleteResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">${deleted.join("")}</DeleteResult>`,
          );
          return;
        }
        sendError(res, 405, "MethodNotAllowed", "Unsupported bucket operation");
        return;
      }

      // Multipart upload operations
      if (req.method === "POST" && url.searchParams.has("uploads")) {
        const uploadId = randomUUID();
        uploads.set(uploadId, {
          bucket,
          key,
          contentType:
            String(req.headers["content-type"] ?? "") ||
            "application/octet-stream",
          parts: new Map(),
        });
        sendXml(
          res,
          200,
          `<InitiateMultipartUploadResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Bucket>${escapeXml(bucket)}</Bucket><Key>${escapeXml(key)}</Key><UploadId>${uploadId}</UploadId></InitiateMultipartUploadResult>`,
        );
        return;
      }

      const uploadId = url.searchParams.get("uploadId");
      if (uploadId) {
        const upload = uploads.get(uploadId);
        if (!upload) {
          sendError(res, 404, "NoSuchUpload", "Multipart upload not found");
          return;
        }
        if (req.method === "PUT") {
          const partNumber = Number.parseInt(
            url.searchParams.get("partNumber") ?? "0",
            10,
          );
          const body = await readBody(req);
          upload.parts.set(partNumber, body);
          res.writeHead(200, { ETag: `"${md5Hex(body)}"` });
          res.end();
          return;
        }
        if (req.method === "POST") {
          await readBody(req);
          const ordered = [...upload.parts.entries()]
            .sort((a, b) => a[0] - b[0])
            .map(([, buf]) => buf);
          const combined = Buffer.concat(ordered);
          const meta = await writeObject(
            upload.bucket,
            upload.key,
            combined,
            upload.contentType,
          );
          uploads.delete(uploadId);
          sendXml(
            res,
            200,
            `<CompleteMultipartUploadResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Bucket>${escapeXml(bucket)}</Bucket><Key>${escapeXml(key)}</Key><ETag>${escapeXml(meta.etag)}</ETag></CompleteMultipartUploadResult>`,
          );
          return;
        }
        if (req.method === "DELETE") {
          uploads.delete(uploadId);
          res.writeHead(204);
          res.end();
          return;
        }
      }

      // Object-level operations
      if (req.method === "PUT") {
        const body = await readBody(req);
        const contentType =
          String(req.headers["content-type"] ?? "") ||
          "application/octet-stream";
        const meta = await writeObject(bucket, key, body, contentType);
        res.writeHead(200, { ETag: meta.etag });
        res.end();
        return;
      }

      if (req.method === "DELETE") {
        await deleteObject(bucket, key);
        res.writeHead(204);
        res.end();
        return;
      }

      if (req.method === "HEAD" || req.method === "GET") {
        const filePath = safeResolve(rootDir, bucket, key);
        let data: Buffer;
        try {
          data = await fs.readFile(filePath);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            if (req.method === "HEAD") {
              res.writeHead(404);
              res.end();
            } else {
              sendError(res, 404, "NoSuchKey", "The specified key does not exist.");
            }
            return;
          }
          throw error;
        }
        let meta: StoredMetadata = {
          contentType: "application/octet-stream",
          etag: `"${md5Hex(data)}"`,
          lastModified: new Date().toUTCString(),
        };
        try {
          meta = JSON.parse(
            await fs.readFile(`${filePath}.s3meta.json`, "utf8"),
          ) as StoredMetadata;
        } catch {
          /* Default metadata. */
        }

        const rangeHeader = req.headers.range;
        if (req.method === "GET" && rangeHeader) {
          const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader);
          if (match) {
            const start = match[1] ? Number.parseInt(match[1], 10) : 0;
            const end = match[2]
              ? Math.min(Number.parseInt(match[2], 10), data.length - 1)
              : data.length - 1;
            const slice = data.subarray(start, end + 1);
            res.writeHead(206, {
              "Content-Type": meta.contentType,
              "Content-Length": String(slice.length),
              "Content-Range": `bytes ${start}-${end}/${data.length}`,
              "Accept-Ranges": "bytes",
              ETag: meta.etag,
              "Last-Modified": meta.lastModified,
            });
            res.end(slice);
            return;
          }
        }

        res.writeHead(200, {
          "Content-Type": meta.contentType,
          "Content-Length": String(data.length),
          "Accept-Ranges": "bytes",
          ETag: meta.etag,
          "Last-Modified": meta.lastModified,
        });
        if (req.method === "HEAD") res.end();
        else res.end(data);
        return;
      }

      sendError(res, 405, "MethodNotAllowed", "Unsupported object operation");
    } catch (error) {
      sendError(
        res,
        500,
        "InternalError",
        error instanceof Error ? error.message : String(error),
      );
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });

  const address = server.address();
  const actualPort =
    typeof address === "object" && address ? address.port : options.port;

  return {
    port: actualPort,
    stop: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}
