import { randomUUID } from "node:crypto";
import { renameSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export interface OAuthToken {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  scope?: string[];
  tokenType?: string;
}

/** Small, atomic file store for OAuth credentials. Files must remain gitignored. */
export class TokenStore {
  constructor(private readonly path: string) {}

  async load(): Promise<OAuthToken | undefined> {
    try {
      return JSON.parse(await readFile(this.path, "utf8")) as OAuthToken;
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
  }

  async save(token: OAuthToken, isCurrent = () => true): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
    const temporaryPath = `${this.path}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporaryPath, JSON.stringify(token, null, 2), { mode: 0o600, flag: "wx" });
      // A disconnect cannot interleave between the generation check and the rename.
      if (isCurrent()) renameSync(temporaryPath, this.path);
    } finally {
      await rm(temporaryPath, { force: true });
    }
  }
}
