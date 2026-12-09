import { chmodSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import Database from "better-sqlite3";

/** Flat SQLite-backed connection settings. Callers must keep these values out of logs and API responses. */
export class CredentialStore {
  private readonly db: Database.Database;

  constructor(path = "./data/konayuki.db") {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.db = new Database(path);
    chmodSync(path, 0o600);
    this.db.exec("CREATE TABLE IF NOT EXISTS credentials (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  }

  get(key: string): string | undefined {
    return (this.db.prepare("SELECT value FROM credentials WHERE key = ?").get(key) as { value: string } | undefined)?.value;
  }

  getAll(): Record<string, string> {
    return Object.fromEntries((this.db.prepare("SELECT key, value FROM credentials").all() as Array<{ key: string; value: string }>).map((row) => [row.key, row.value]));
  }

  set(entries: Record<string, string>): void {
    const insert = this.db.prepare("INSERT INTO credentials(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value");
    const remove = this.db.prepare("DELETE FROM credentials WHERE key = ?");
    this.db.transaction(() => {
      for (const [key, value] of Object.entries(entries)) {
        if (value === "") remove.run(key);
        else insert.run(key, value);
      }
    })();
  }

  clearPrefix(prefix: string): void {
    this.db.prepare("DELETE FROM credentials WHERE key LIKE ?").run(`${prefix}%`);
  }

  close(): void {
    this.db.close();
  }
}
