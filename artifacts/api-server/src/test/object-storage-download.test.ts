/**
 * downloadFileToBuffer must never destroy the storage stream before the storage response arrived:
 * @google-cloud/storage then pipes the response into the destroyed stream and throws
 * ERR_STREAM_UNABLE_TO_PIPE from its response handler, uncaught, which ended the Hasi server process
 * twice on 24 Dec 2026 (invoice finalization on slow storage). This fake does what the library does:
 * emit 'response', then pipeline(raw, stream) in the same tick.
 */
import { describe, expect, it } from "vitest";
import { PassThrough, pipeline } from "node:stream";
import { ObjectStorageService } from "../lib/objectStorage.js";

function fakeFile(responseAfterMs: number, body = "image-bytes") {
  const crashes: unknown[] = [];
  const file = {
    createReadStream() {
      const through = new PassThrough();
      setTimeout(() => {
        try {
          through.emit("response", { statusCode: 200 });
          const raw = new PassThrough();
          pipeline(raw, through, () => {});
          raw.end(Buffer.from(body));
        } catch (err) {
          // In production this throw is uncaught and ends the process.
          crashes.push(err);
        }
      }, responseAfterMs);
      return through;
    },
  };
  return { file: file as never, crashes };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("object storage: bounded media download", () => {
  const storage = new ObjectStorageService();

  it("downloads normally when the response is in time", async () => {
    const { file, crashes } = fakeFile(5);
    const buf = await storage.downloadFileToBuffer(file, { maxBytes: 1000, timeoutMs: 500 });
    expect(buf.toString()).toBe("image-bytes");
    expect(crashes).toEqual([]);
  });

  it("a timeout before the storage response rejects at once and the late response does not crash", async () => {
    const { file, crashes } = fakeFile(80);
    await expect(storage.downloadFileToBuffer(file, { maxBytes: 1000, timeoutMs: 10 })).rejects.toThrow("Media download timed out");
    await wait(150);
    expect(crashes).toEqual([]);
  });

  it("an object over the byte limit is refused without a crash", async () => {
    const { file, crashes } = fakeFile(5, "x".repeat(50));
    await expect(storage.downloadFileToBuffer(file, { maxBytes: 10, timeoutMs: 500 })).rejects.toThrow("regeneration limit");
    await wait(50);
    expect(crashes).toEqual([]);
  });
});
