import type { CustomCommand } from "./commandStore.js";
import type { Command, CommandContext, UnifiedMessage } from "./types.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("router");

export class CommandRouter {
  private prefix: string;
  private readonly builtins = new Map<string, Command>();
  private readonly custom = new Map<string, CustomCommand>();
  private readonly builtinEnabled = new Map<string, boolean>();
  private readonly cooldowns = new Map<string, number>();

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
    this.custom.clear();
    for (const command of commands) {
      // 트리거와 별칭을 같은 명령어로 등록한다. 먼저 등록된 이름이 우선한다.
      for (const name of [command.trigger, ...command.aliases]) {
        const key = name.trim().toLowerCase();
        if (key && !this.custom.has(key)) this.custom.set(key, command);
      }
    }
  }
  list(): Command[] { return this.listBuiltins().filter(({ enabled }) => enabled).map(({ command }) => command); }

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
    const cooldownKey = `${custom.id}:${message.platform}:${message.channelId}`;
    const until = this.cooldowns.get(cooldownKey) ?? 0;
    if (until > Date.now()) return true;
    if (custom.cooldownSec > 0) this.cooldowns.set(cooldownKey, Date.now() + custom.cooldownSec * 1000);
    const rendered = custom.response.replaceAll("{author}", message.author).replaceAll("{platform}", message.platform).replaceAll("{channel}", message.channelId).replaceAll("{args}", parts.slice(1).join(" "));
    try { await reply(rendered); } catch (error) { log.error(`커스텀 명령어 "${name}" 응답 전송 오류:`, error); }
    return true;
  }

  private async runBuiltin(command: Command, name: string, message: UnifiedMessage, args: string[], reply: (text: string) => Promise<void>): Promise<boolean> {
    if (command.privilegedOnly && !message.isPrivileged) { log.debug(`권한 없는 사용자 ${message.author}가 "${name}" 시도`); return false; }
    const cooldownKey = `builtin:${command.name}:${message.platform}:${message.channelId}`;
    const until = this.cooldowns.get(cooldownKey) ?? 0;
    if (until > Date.now()) return true;
    if (this.builtinCooldownSec > 0) this.cooldowns.set(cooldownKey, Date.now() + this.builtinCooldownSec * 1000);
    const ctx: CommandContext = { message, args, reply };
    try { await command.run(ctx); } catch (error) { log.error(`명령어 "${name}" 실행 오류:`, error); }
    return true;
  }
}
