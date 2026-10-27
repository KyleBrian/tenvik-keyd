/**
 * Storage abstraction.
 *
 * Two drivers: a local filesystem driver for development, and a Supabase
 * Storage driver for production. Both satisfy the same interface, so
 * switching is a configuration change rather than a code change across the
 * application.
 *
 * Used for receipts, CPE photographs, and ticket attachments — anything that
 * is a file rather than a row.
 */

export interface StoredObject {
  key: string;
  size: number;
  contentType: string;
}

export interface StorageDriver {
  put(
    key: string,
    body: Buffer | Uint8Array,
    contentType: string,
  ): Promise<StoredObject>;
  get(key: string): Promise<Buffer | null>;
  remove(key: string): Promise<void>;
  publicUrl(key: string): string;
}

export class LocalStorageDriver implements StorageDriver {
  constructor(private readonly root: string) {}

  private pathFor(key: string): string {
    // Keys are generated internally, never from raw user input, but normalise
    // anyway so a key can never escape the storage root.
    const safe = key.replace(/\.\./g, "").replace(/^\/+/, "");
    return `${this.root}/${safe}`;
  }

  async put(
    key: string,
    body: Buffer | Uint8Array,
    contentType: string,
  ): Promise<StoredObject> {
    const { mkdir, writeFile } = await import("node:fs/promises");
    const path = this.pathFor(key);
    await mkdir(path.slice(0, path.lastIndexOf("/")), { recursive: true });
    await writeFile(path, body);
    return { key, size: body.length, contentType };
  }

  async get(key: string): Promise<Buffer | null> {
    const { readFile } = await import("node:fs/promises");
    try {
      return await readFile(this.pathFor(key));
    } catch {
      return null;
    }
  }

  async remove(key: string): Promise<void> {
    const { unlink } = await import("node:fs/promises");
    try {
      await unlink(this.pathFor(key));
    } catch {
      // Already gone — removal is idempotent.
    }
  }

  publicUrl(key: string): string {
    return `/files/${key.replace(/^\/+/, "")}`;
  }
}

export class SupabaseStorageDriver implements StorageDriver {
  constructor(
    private readonly bucket: string,
    private readonly baseUrl: string,
    private readonly serviceKey: string,
  ) {}

  private headers(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.serviceKey}`,
      apikey: this.serviceKey,
    };
  }

  async put(
    key: string,
    body: Buffer | Uint8Array,
    contentType: string,
  ): Promise<StoredObject> {
    const res = await fetch(
      `${this.baseUrl}/storage/v1/object/${this.bucket}/${key}`,
      {
        method: "POST",
        headers: { ...this.headers(), "Content-Type": contentType },
        body: new Uint8Array(body),
      },
    );

    if (!res.ok) {
      throw new Error(`Supabase storage upload failed: ${res.status}`);
    }

    return { key, size: body.length, contentType };
  }

  async get(key: string): Promise<Buffer | null> {
    const res = await fetch(
      `${this.baseUrl}/storage/v1/object/${this.bucket}/${key}`,
      { headers: this.headers() },
    );
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Supabase storage fetch failed: ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  }

  async remove(key: string): Promise<void> {
    await fetch(`${this.baseUrl}/storage/v1/object/${this.bucket}/${key}`, {
      method: "DELETE",
      headers: this.headers(),
    });
  }

  publicUrl(key: string): string {
    return `${this.baseUrl}/storage/v1/object/public/${this.bucket}/${key}`;
  }
}

/**
 * Pick the driver from the environment.
 *
 * SUPABASE_STORAGE_URL and SUPABASE_SERVICE_KEY select the Supabase driver;
 * otherwise files land on the local filesystem under STORAGE_ROOT.
 */
export function getStorage(): StorageDriver {
  const url = process.env.SUPABASE_STORAGE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY;
  const bucket = process.env.SUPABASE_STORAGE_BUCKET ?? "isp-files";

  if (url && key) {
    return new SupabaseStorageDriver(bucket, url, key);
  }

  return new LocalStorageDriver(process.env.STORAGE_ROOT ?? "./storage");
}
