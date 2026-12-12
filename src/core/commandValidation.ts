import type { CustomCommand } from "./commandStore.js";
import type { Command, Platform } from "./types.js";

type CommandInput = Omit<CustomCommand, "id">;

export function parseCommand(value: unknown): CommandInput | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const {
    trigger, response, aliases = [], enabled = true, privilegedOnly = false,
    platforms = [], cooldownSec = 0,
  } = value as Record<string, unknown>;
  if (typeof trigger !== "string" || !trigger || /\s/.test(trigger) || typeof response !== "string" || !response.trim()) return undefined;
  if (typeof enabled !== "boolean" || typeof privilegedOnly !== "boolean") return undefined;
  if (typeof cooldownSec !== "number" || !Number.isInteger(cooldownSec) || cooldownSec < 0 ||
      !Number.isSafeInteger(Date.now() + cooldownSec * 1000)) return undefined;
  if (!Array.isArray(platforms) || !platforms.every((p): p is Platform => p === "twitch" || p === "chzzk" || p === "youtube")) return undefined;
  if (!Array.isArray(aliases)) return undefined;

  const seen = new Set([trigger.toLowerCase()]);
  const names: string[] = [];
  for (const alias of aliases) {
    if (typeof alias !== "string") return undefined;
    const name = alias.trim();
    const key = name.toLowerCase();
    if (!name || /\s/.test(name) || seen.has(key)) continue;
    seen.add(key);
    names.push(name);
  }
  return { trigger, response, aliases: names, enabled, privilegedOnly, platforms, cooldownSec };
}

/** 비활성 명령어도 다시 켤 수 있으므로 이름과 별칭을 예약한다. */
export function assertNoCommandConflicts(input: CommandInput, existing: CommandInput[], builtins: Command[]): void {
  const names = new Set([input.trigger, ...input.aliases].map((name) => name.trim().toLowerCase()));
  const check = (trigger: string, aliases: string[], kind: string) => {
    const conflict = [trigger, ...aliases].find((name) => names.has(name.trim().toLowerCase()));
    if (conflict) throw new Error(`'${conflict}'은(는) ${kind} 명령어 '${trigger}'에서 이미 사용 중입니다.`);
  };
  for (const command of builtins) check(command.name, command.aliases ?? [], "기본");
  for (const command of existing) check(command.trigger, command.aliases, "커스텀");
}
