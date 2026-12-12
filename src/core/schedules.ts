import type Database from "better-sqlite3";
import type { AppConfig } from "../config.js";
import type { Bot } from "./bot.js";
import type { Platform } from "./types.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("schedule");
export interface Target { platform: Platform; channelId: string; label: string }
export interface ScheduleInput extends Target {
  message: string;
  nextAt: number;
  intervalMinutes: number;
}
interface Schedule extends Omit<ScheduleInput, "nextAt"> {
  id: number;
  nextAt: number | null;
  lastResult: string | null;
}

export function targets(config: AppConfig, bot: Bot): Target[] {
  const result: Target[] = [];
  for (const id of config.twitch?.broadcasterIds ?? []) result.push({ platform: "twitch", channelId: id, label: `Twitch · ${id}` });
  if (config.chzzk) result.push({ platform: "chzzk", channelId: config.chzzk.channelId, label: `CHZZK · ${config.chzzk.channelId}` });
  for (const stream of bot.state.snapshot().youtubeStreams) {
    if (stream.polling) result.push({ platform: "youtube", channelId: stream.liveChatId, label: `YouTube · ${stream.title}` });
  }
  return result;
}

export function parseSchedule(body: unknown, available: Target[], now = Date.now()): ScheduleInput | undefined {
  if (!body || typeof body !== "object") return;
  const { platform, channelId, message, nextAt, intervalMinutes } = body as Record<string, unknown>;
  const target = available.find((item) => item.platform === platform && item.channelId === channelId);
  if (!target || typeof message !== "string" || !message.trim() || message.length > 200 ||
      typeof nextAt !== "number" || !Number.isSafeInteger(nextAt) || nextAt <= now || nextAt > 8.64e15 ||
      typeof intervalMinutes !== "number" || !Number.isInteger(intervalMinutes) || intervalMinutes < 0 || intervalMinutes > 525600) return;
  return { ...target, message: message.trim(), nextAt, intervalMinutes };
}

export class Schedules {
  constructor(private readonly db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS schedules (
      id INTEGER PRIMARY KEY AUTOINCREMENT, platform TEXT NOT NULL, channelId TEXT NOT NULL,
      label TEXT NOT NULL, message TEXT NOT NULL, nextAt INTEGER, intervalMinutes INTEGER NOT NULL, lastResult TEXT
    )`);
  }

  list(): Schedule[] {
    return this.db.prepare("SELECT * FROM schedules ORDER BY nextAt IS NULL, nextAt, id").all() as Schedule[];
  }

  add(input: ScheduleInput): void {
    this.db.prepare("INSERT INTO schedules (platform,channelId,label,message,nextAt,intervalMinutes) VALUES (@platform,@channelId,@label,@message,@nextAt,@intervalMinutes)").run(input);
  }

  remove(id: number): boolean {
    return this.db.prepare("DELETE FROM schedules WHERE id=?").run(id).changes > 0;
  }

  // 전송 전에 다음 시각을 확정한다. 중복 실행과 재시작 후 밀린 공지의 연속 전송을 방지한다.
  async tick(bot: Bot, now = Date.now()): Promise<void> {
    const due = this.db.prepare("SELECT * FROM schedules WHERE nextAt <= ? ORDER BY nextAt, id").all(now) as (Schedule & { nextAt: number })[];
    await Promise.all(due.map(async (item) => {
      const period = item.intervalMinutes * 60_000;
      const late = now - item.nextAt;
      const next = period ? item.nextAt + (Math.floor(late / period) + 1) * period : null;
      const skip = late >= 60_000 || !bot.active;
      const claimed = this.db.prepare("UPDATE schedules SET nextAt=?, lastResult=? WHERE id=? AND nextAt=?")
        .run(next, skip ? "건너뜀" : "전송 시도", item.id, item.nextAt);
      if (!claimed.changes || skip) return;
      let result = "전송 완료";
      try {
        // 전송 대기 중 삭제한 예약은 취소한다. 행 ID는 재사용하지 않는다.
        await bot.sendAnnouncement(item.platform, item.channelId, item.message,
          () => this.db.open && !!this.db.prepare("SELECT 1 FROM schedules WHERE id=?").get(item.id));
      } catch {
        result = "전송 실패";
        log.warn(`예약 #${item.id} 전송 실패 (${item.platform})`);
      }
      if (this.db.open) this.db.prepare("UPDATE schedules SET lastResult=? WHERE id=?").run(result, item.id);
    }));
  }

  start(bot: Bot): () => void {
    const timer = setInterval(() => {
      void this.tick(bot).catch((error) => log.error("예약 확인 실패", error));
    }, 5000);
    timer.unref();
    return () => clearInterval(timer);
  }
}
