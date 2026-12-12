import type { CustomCommand } from "./commandStore.js";
import type { Command, CommandContext, UnifiedMessage } from "./types.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("router");

export class CommandRouter {
  private prefix: string;
  private readonly builtins = new Map<string, Command>();
  private readonly custom = new Map<string, CustomCommand>();
  private readonly builtinEnabled = new Map<string, boolean>();
  // 커스텀 ID(숫자)와 기본 명령어 이름(문자열)별로 채널 쿨다운을 관리한다.
  private readonly cooldowns = new Map<number | string, Map<string, number>>();
  private nextCleanup = 0;

  constructor(prefix: string, private readonly builtinCooldownSec = 2) { this.prefix = prefix; }
  setPrefix(prefix: string): void { this.prefix = prefix; }

  register(command: Command): void {
    for (const name of [command.name, ...(command.aliases ?? [])]) this.builtins.set(name.toLowerCase(), command);
    if (!this.builtinEnabled.has(command.name)) this.builtinEnabled.set(command.name, true);
  }

  setBuiltinEnabled(name: string, enabled: boolean): void { this.builtinEnabled.set(name, enabled); }
  listBuiltins(): Array<{ command: Command; enabled: boolean }> {
    return [...new Set(this.builtins.values())].map((command) => ({ command, enabled: this.builtinEnabled.get(command.name) ?? true }));
  }
  replaceCustom(commands: CustomCommand[]): void {
    const byId = new Map(commands.map((command) => [command.id, command]));
    for (const previous of this.custom.values()) {
      const next = byId.get(previous.id);
      if (!next || next.trigger !== previous.trigger || next.cooldownSec !== previous.cooldownSec) {
        this.cooldowns.delete(previous.id);
      }
    }
    this.custom.clear();
    // 이전 버전에서 별칭이 다른 트리거와 겹쳤다면 명시적인 트리거가 우선한다.
    for (const command of commands) this.custom.set(command.trigger.toLowerCase(), command);
    for (const command of commands) {
      if (!command.enabled) continue;
      for (const name of command.aliases) {
        const key = name.trim().toLowerCase();
        if (key && !this.custom.has(key)) this.custom.set(key, command);
      }
    }
  }
  list(): Command[] { return this.listBuiltins().filter(({ enabled }) => enabled).map(({ command }) => command); }

  private reserveCooldown(id: number | string, seconds: number, message: UnifiedMessage): boolean {
    const now = Date.now();
    if (now >= this.nextCleanup) {
      this.nextCleanup = now + 60_000;
      for (const [key, channels] of this.cooldowns) {
        for (const [channel, until] of channels) if (until <= now) channels.delete(channel);
        if (!channels.size) this.cooldowns.delete(key);
      }
    }
    if (seconds <= 0) return true;
    const channel = `${message.platform}:${message.channelId}`;
    const channels = this.cooldowns.get(id) ?? new Map<string, number>();
    if ((channels.get(channel) ?? 0) > now) return false;
    channels.set(channel, now + seconds * 1000);
    this.cooldowns.set(id, channels);
    return true;
  }

  async handle(message: UnifiedMessage, reply: (text: string) => Promise<void>): Promise<boolean> {
    const text = message.text.trim();
    if (!text.startsWith(this.prefix)) return false;
    const parts = text.slice(this.prefix.length).trim().split(/\s+/);
    if (!parts[0]) return false;
    const name = parts[0].toLowerCase();
    const builtin = this.builtins.get(name);
    if (builtin && (this.builtinEnabled.get(builtin.name) ?? true)) return this.runBuiltin(builtin, name, message, parts.slice(1), reply);
    const custom = this.custom.get(name);
    if (!custom || !custom.enabled || (custom.platforms.length > 0 && !custom.platforms.includes(message.platform))) return false;
    if (custom.privilegedOnly && !message.isPrivileged) return false;
    if (!this.reserveCooldown(custom.id, custom.cooldownSec, message)) return true;
    const values: Record<string, string> = {
      author: message.author, platform: message.platform, channel: message.channelId, args: parts.slice(1).join(" "),
    };
    const rendered = custom.response.replace(/\{(author|platform|channel|args)\}/g, (_, key) => values[key]);
    try { await reply(rendered); } catch (error) { log.error(`커스텀 명령어 "${name}" 응답 전송 오류:`, error); }
    return true;
  }

  private async runBuiltin(command: Command, name: string, message: UnifiedMessage, args: string[], reply: (text: string) => Promise<void>): Promise<boolean> {
    if (command.privilegedOnly && !message.isPrivileged) { log.debug(`권한 없는 사용자 ${message.author}가 "${name}" 시도`); return false; }
    if (!this.reserveCooldown(command.name, this.builtinCooldownSec, message)) return true;
    const ctx: CommandContext = { message, args, reply };
    try { await command.run(ctx); } catch (error) { log.error(`명령어 "${name}" 실행 오류:`, error); }
    return true;
  }
}
