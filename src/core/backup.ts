import type { CommandSettings, CustomCommand } from "./commandStore.js";
import { parseCommand } from "./commandValidation.js";
import type { Command } from "./types.js";

export interface Backup {
  version: 1;
  settings: CommandSettings;
  custom: Omit<CustomCommand, "id">[];
  builtin: Record<string, boolean>;
}

export function parseSettings(value: unknown): CommandSettings | undefined {
  if (!value || typeof value !== "object") return;
  const { prefix, platformEnabled, youtubePollingEnabled, viewerCountEnabled } = value as Record<string, unknown>;
  if (typeof prefix !== "string" || !prefix || /^\s/.test(prefix) || prefix.length > 10 ||
      typeof youtubePollingEnabled !== "boolean" || typeof viewerCountEnabled !== "boolean" ||
      !platformEnabled || typeof platformEnabled !== "object") return;
  const { twitch, chzzk, youtube } = platformEnabled as Record<string, unknown>;
  if (typeof twitch !== "boolean" || typeof chzzk !== "boolean" || typeof youtube !== "boolean") return;
  return { prefix, platformEnabled: { twitch, chzzk, youtube }, youtubePollingEnabled, viewerCountEnabled };
}

export function parseBackup(value: unknown, builtins: Command[]): Backup {
  const input = value as Partial<Backup> | null;
  if (input?.version !== 1 || !Array.isArray(input.custom) || !input.builtin || typeof input.builtin !== "object" || Array.isArray(input.builtin)) {
    throw new Error("Konayuki 백업 파일을 선택하세요.");
  }
  const settings = parseSettings(input.settings);
  if (!settings) throw new Error("백업의 설정 형식이 올바르지 않습니다.");
  const builtin = input.builtin;
  const names = new Set<string>();
  for (const command of builtins) {
    if (typeof builtin[command.name] !== "boolean") throw new Error(`기본 명령어 설정 누락 · ${command.name}`);
    for (const name of [command.name, ...(command.aliases ?? [])]) names.add(name.toLowerCase());
  }
  if (Object.keys(builtin).length !== builtins.length) throw new Error("알 수 없는 기본 명령어가 있습니다.");
  const custom = input.custom.map((row, index) => {
    const command = parseCommand(row);
    if (!command || !Array.isArray(row.aliases) || row.aliases.length !== command.aliases.length ||
        !Array.isArray(row.platforms) || typeof row.enabled !== "boolean" ||
        typeof row.privilegedOnly !== "boolean" || typeof row.cooldownSec !== "number") {
      throw new Error(`백업의 ${index + 1}번째 명령어 형식이 올바르지 않습니다.`);
    }
    for (const name of [command.trigger, ...command.aliases]) {
      if (names.has(name.toLowerCase())) throw new Error(`명령어 이름 또는 별칭이 겹칩니다 · ${name}`);
      names.add(name.toLowerCase());
    }
    return command;
  });
  return { version: 1, settings, builtin, custom };
}
