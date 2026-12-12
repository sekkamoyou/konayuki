import type { ChatAdapter, Command, Platform, UnifiedMessage } from "./types.js";
import { CommandRouter } from "./commandRouter.js";
import { StateStore } from "./state.js";
import { SendQueue } from "./sendQueue.js";
import type { CommandStore } from "./commandStore.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("bot");

type ConnectionResult = { ok: boolean; error?: string };

interface InstalledAdapter {
  adapter: ChatAdapter;
  generation: number;
  connection?: Promise<ConnectionResult>;
  disconnection?: Promise<void>;
}

export class Bot {
  private readonly adapters = new Map<Platform, InstalledAdapter>();
  private readonly router: CommandRouter;
  private readonly queue = new SendQueue();
  private isActive = true;

  constructor(prefix: string, private readonly store?: CommandStore, readonly state = new StateStore()) {
    this.router = new CommandRouter(prefix);
    if (store) {
      const settings = store.getSettings(prefix);
      this.router.setPrefix(settings.prefix);
      this.router.replaceCustom(store.listCustom());
      for (const [name, enabled] of Object.entries(store.listBuiltinEnabled())) this.router.setBuiltinEnabled(name, enabled);
    }
  }

  get active(): boolean { return this.isActive; }
  registerCommand(command: Command): this { this.router.register(command); return this; }
  get commands(): Command[] { return this.router.list(); }
  listBuiltins(): Array<{ command: Command; enabled: boolean }> { return this.router.listBuiltins(); }
  reloadCustom(): void { this.router.replaceCustom(this.store?.listCustom() ?? []); }
  reloadCommands(): void {
    const saved = this.store?.listBuiltinEnabled() ?? {};
    for (const { command } of this.listBuiltins()) this.router.setBuiltinEnabled(command.name, saved[command.name] ?? true);
    this.reloadCustom();
  }
  setBuiltinEnabled(name: string, enabled: boolean): void { this.store?.setBuiltinEnabled(name, enabled); this.router.setBuiltinEnabled(name, enabled); }
  setPrefix(prefix: string): void { this.router.setPrefix(prefix); }

  addAdapter(adapter: ChatAdapter): this {
    const entry = { adapter, generation: 0 };
    this.adapters.set(adapter.platform, entry);
    adapter.onMessage((message) => {
      void this.dispatch(entry, message).catch((error) => log.error(`${adapter.platform} 메시지 처리 오류:`, error));
    });
    return this;
  }

  async removeAdapter(platform: Platform): Promise<void> {
    const entry = this.adapters.get(platform);
    this.adapters.delete(platform);
    const disconnecting = entry && this.disconnectAdapter(entry);
    this.state.setPlatform(platform, "disconnected");
    this.state.setViewers(platform, undefined);
    if (platform === "youtube") this.state.setYouTubeStreams([]);
    await disconnecting;
  }

  private async dispatch(entry: InstalledAdapter, message: UnifiedMessage): Promise<void> {
    const generation = entry.generation;
    if (!this.isCurrent(entry, generation)) return;
    this.state.recordMessage(message);
    log.debug(`[${message.platform}] ${message.author}: ${message.text}`);
    if (entry.adapter.canSend === false) return;
    await this.router.handle(message, async (text) => {
      if (!this.isCurrent(entry, generation)) return;
      await this.queue.send(entry.adapter.platform, async () => {
        if (this.isCurrent(entry, generation) && entry.adapter.canSend !== false) await entry.adapter.send(message.channelId, text);
      });
    });
  }

  async sendAnnouncement(platform: Platform, channelId: string, text: string, stillScheduled = () => true): Promise<void> {
    const entry = this.adapters.get(platform);
    if (!entry) throw new Error(`${platform} 연결이 없습니다.`);
    const generation = entry.generation;
    const check = () => {
      if (!this.isCurrent(entry, generation) || entry.adapter.canSend === false || this.state.snapshot().platforms[platform].state !== "connected") {
        throw new Error(`${platform} 채팅을 보낼 수 없는 상태입니다.`);
      }
    };
    check();
    await this.queue.send(platform, async () => {
      check();
      if (!stillScheduled()) return;
      await entry.adapter.send(channelId, text);
    });
  }

  private isCurrent(entry: InstalledAdapter, generation: number): boolean {
    return this.isActive && entry.generation === generation && this.adapters.get(entry.adapter.platform) === entry;
  }

  async connectAdapter(platform: Platform): Promise<ConnectionResult> {
    const entry = this.adapters.get(platform);
    if (!entry || !this.isActive) return { ok: true };
    const generation = entry.generation;
    entry.connection ??= this.connect(entry, generation);
    return entry.connection;
  }

  private async connect(entry: InstalledAdapter, generation: number): Promise<ConnectionResult> {
    await entry.disconnection;
    if (!this.isCurrent(entry, generation)) return { ok: true };
    const { adapter } = entry;
    this.state.setPlatform(adapter.platform, "reconnecting");
    try {
      adapter.onStatus?.((state, message) => {
        if (!this.isCurrent(entry, generation)) return;
        if (state !== "connected") this.queue.clear(adapter.platform);
        this.state.setPlatform(adapter.platform, state, message);
      });
      await adapter.connect();
      if (!adapter.onStatus && this.isCurrent(entry, generation) && this.state.snapshot().platforms[adapter.platform].state !== "error") {
        this.state.setPlatform(adapter.platform, "connected");
        log.info(`${adapter.platform} 연결됨`);
      }
      return { ok: true };
    } catch (error) {
      if (!this.isCurrent(entry, generation)) return { ok: true };
      this.state.setPlatform(adapter.platform, "error", error);
      log.error(`${adapter.platform} 연결 실패:`, error instanceof Error ? error.message : String(error));
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  private disconnectAdapter(entry: InstalledAdapter): Promise<void> {
    entry.generation += 1;
    this.queue.clear(entry.adapter.platform);
    entry.connection = undefined;
    return entry.disconnection ??= (async () => {
      try { await entry.adapter.disconnect(); }
      catch (error) { log.error(`${entry.adapter.platform} 종료 오류:`, error); }
    })().finally(() => { entry.disconnection = undefined; });
  }

  async start(): Promise<void> {
    await Promise.all([...this.adapters.keys()].map((platform) => this.connectAdapter(platform)));
  }

  async setActive(active: boolean): Promise<void> {
    if (this.isActive === active) return;
    this.isActive = active;
    if (active) await this.start();
    else await this.stop();
  }

  async stop(): Promise<void> {
    this.isActive = false;
    await Promise.all([...this.adapters.entries()].map(async ([platform, entry]) => {
      const disconnecting = this.disconnectAdapter(entry);
      this.state.setPlatform(platform, "disconnected");
      this.state.setViewers(platform, undefined);
      await disconnecting;
    }));
  }
}
