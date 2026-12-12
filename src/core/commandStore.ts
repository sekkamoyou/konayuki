import Database from "better-sqlite3";
import { chmodSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { Platform } from "./types.js";
import type { YouTubeQuota } from "./state.js";
import { Schedules } from "./schedules.js";

export interface CustomCommand {
  id: number;
  trigger: string;
  /** 같은 응답을 실행하는 대체 이름들. 트리거와 함께 라우터에 등록된다. */
  aliases: string[];
  response: string;
  enabled: boolean;
  privilegedOnly: boolean;
  cooldownSec: number;
  platforms: Platform[];
}

export interface CommandSettings {
  prefix: string;
  platformEnabled: Record<Platform, boolean>;
  youtubePollingEnabled: boolean;
  /** 동시 시청자 수 표시. YouTube 는 조회에 쿼터를 쓰므로 기본값은 꺼짐. */
  viewerCountEnabled: boolean;
}

export class CommandStore {
  private readonly db: Database.Database;
  readonly schedules: Schedules;

  constructor(path = "./data/konayuki.db") {
    mkdirSync(dirname(path), { recursive: true });
    this.db = new Database(path);
    chmodSync(path, 0o600);
    this.db.pragma("journal_mode = WAL");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS custom_commands (
        id INTEGER PRIMARY KEY, trigger TEXT NOT NULL COLLATE NOCASE UNIQUE,
        response TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
        privileged_only INTEGER NOT NULL DEFAULT 0, cooldown_sec INTEGER NOT NULL DEFAULT 0,
        platforms TEXT NOT NULL DEFAULT '[]',
        aliases TEXT NOT NULL DEFAULT '[]'
      );
      CREATE TABLE IF NOT EXISTS builtin_commands (name TEXT PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS youtube_quota (day TEXT PRIMARY KEY, totals TEXT NOT NULL);
    `);
    this.migrate();
    this.schedules = new Schedules(this.db);
  }

  close(): void { this.db.close(); }

  loadQuota(day: string): YouTubeQuota | undefined {
    const totals = this.db.prepare("SELECT totals FROM youtube_quota WHERE day=?").pluck().get(day);
    return typeof totals === "string" ? JSON.parse(totals) as YouTubeQuota : undefined;
  }

  saveQuota(quota: YouTubeQuota): void {
    this.db.prepare("INSERT OR REPLACE INTO youtube_quota (day, totals) VALUES (?, ?)").run(quota.day, JSON.stringify(quota));
  }

  restore(settings: CommandSettings, custom: Omit<CustomCommand, "id">[], builtin: Record<string, boolean>): void {
    this.db.transaction(() => {
      this.db.exec("DELETE FROM custom_commands; DELETE FROM builtin_commands");
      for (const command of custom) this.createCustom(command);
      for (const [name, enabled] of Object.entries(builtin)) this.setBuiltinEnabled(name, enabled);
      this.setSettings(settings);
    })();
  }

  /** 이전 버전 DB 에 없던 컬럼을 채운다. CREATE TABLE IF NOT EXISTS 로는 컬럼이 추가되지 않는다. */
  private migrate(): void {
    const columns = (this.db.prepare("PRAGMA table_info(custom_commands)").all() as Array<{ name: string }>).map((row) => row.name);
    if (!columns.includes("aliases")) {
      this.db.exec("ALTER TABLE custom_commands ADD COLUMN aliases TEXT NOT NULL DEFAULT '[]'");
    }
  }

  listCustom(): CustomCommand[] {
    return (this.db.prepare("SELECT * FROM custom_commands ORDER BY trigger COLLATE NOCASE").all() as Array<Record<string, unknown>>).map((row) => this.toCustom(row));
  }

  createCustom(input: Omit<CustomCommand, "id">): CustomCommand {
    const result = this.db.prepare("INSERT INTO custom_commands (trigger,response,enabled,privileged_only,cooldown_sec,platforms,aliases) VALUES (?,?,?,?,?,?,?)").run(
      input.trigger.trim(), input.response, Number(input.enabled), Number(input.privilegedOnly), input.cooldownSec, JSON.stringify(input.platforms), JSON.stringify(input.aliases),
    );
    return this.getCustom(Number(result.lastInsertRowid))!;
  }

  getCustom(id: number): CustomCommand | undefined {
    const row = this.db.prepare("SELECT * FROM custom_commands WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    return row ? this.toCustom(row) : undefined;
  }

  updateCustom(id: number, input: Omit<CustomCommand, "id">): CustomCommand | undefined {
    this.db.prepare("UPDATE custom_commands SET trigger=?,response=?,enabled=?,privileged_only=?,cooldown_sec=?,platforms=?,aliases=? WHERE id=?").run(
      input.trigger.trim(), input.response, Number(input.enabled), Number(input.privilegedOnly), input.cooldownSec, JSON.stringify(input.platforms), JSON.stringify(input.aliases), id,
    );
    return this.getCustom(id);
  }

  deleteCustom(id: number): boolean { return this.db.prepare("DELETE FROM custom_commands WHERE id = ?").run(id).changes > 0; }

  listBuiltinEnabled(): Record<string, boolean> {
    return Object.fromEntries((this.db.prepare("SELECT name, enabled FROM builtin_commands").all() as Array<{ name: string; enabled: number }>).map((row) => [row.name, Boolean(row.enabled)]));
  }

  setBuiltinEnabled(name: string, enabled: boolean): void { this.db.prepare("INSERT INTO builtin_commands(name,enabled) VALUES(?,?) ON CONFLICT(name) DO UPDATE SET enabled=excluded.enabled").run(name, Number(enabled)); }

  getSettings(defaultPrefix: string, defaultYoutubePollingEnabled = true): CommandSettings {
    const values = Object.fromEntries((this.db.prepare("SELECT key, value FROM settings").all() as Array<{ key: string; value: string }>).map((row) => [row.key, row.value]));
    return {
      prefix: values.prefix ?? defaultPrefix,
      platformEnabled: JSON.parse(values.platformEnabled ?? '{"twitch":true,"chzzk":true,"youtube":true}') as Record<Platform, boolean>,
      youtubePollingEnabled: values.youtubePollingEnabled !== undefined ? values.youtubePollingEnabled !== "false" : defaultYoutubePollingEnabled,
      viewerCountEnabled: values.viewerCountEnabled === "true",
    };
  }

  setSettings(settings: CommandSettings): void {
    const save = this.db.prepare("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value");
    const transaction = this.db.transaction(() => {
      save.run("prefix", settings.prefix);
      save.run("platformEnabled", JSON.stringify(settings.platformEnabled));
      save.run("youtubePollingEnabled", String(settings.youtubePollingEnabled));
      save.run("viewerCountEnabled", String(settings.viewerCountEnabled));
    });
    transaction();
  }

  private toCustom(row: Record<string, unknown>): CustomCommand {
    return { id: Number(row.id), trigger: String(row.trigger), response: String(row.response), enabled: Boolean(row.enabled), privilegedOnly: Boolean(row.privileged_only), cooldownSec: Number(row.cooldown_sec), platforms: JSON.parse(String(row.platforms)) as Platform[], aliases: JSON.parse(String(row.aliases ?? "[]")) as string[] };
  }
}
