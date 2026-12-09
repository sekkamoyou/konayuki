import { ChzzkAdapter } from "../adapters/chzzk.js";
import { TwitchAdapter } from "../adapters/twitch.js";
import { YouTubeAdapter } from "../adapters/youtube.js";
import type { AppConfig } from "../config.js";
import type { CommandSettings } from "./commandStore.js";
import type { Bot } from "./bot.js";
import type { ChatAdapter, Platform } from "./types.js";

export interface AdapterFactoryHooks {
  onYouTubePollingChange(enabled: boolean): void;
  onYouTubeStreamToggle(liveChatId: string, enabled: boolean): boolean;
  onViewerCountChange(enabled: boolean): void;
}

export class AdapterFactory {
  private readonly adapters = new Map<Platform, ChatAdapter>();
  private readonly generations = new Map<Platform, number>();
  private youtubePollingEnabled?: boolean;
  private viewerCountEnabled?: boolean;

  constructor(private readonly bot: Bot) {}

  createAdapters(config: AppConfig, settings: CommandSettings): Partial<Record<Platform, ChatAdapter>> {
    const adapters: Partial<Record<Platform, ChatAdapter>> = {};
    const viewerCountEnabled = this.viewerCountEnabled ?? settings.viewerCountEnabled;
    if (config.twitch && settings.platformEnabled.twitch) adapters.twitch = new TwitchAdapter(config.twitch, (viewers) => this.bot.state.setViewers("twitch", viewers), viewerCountEnabled);
    if (config.chzzk && settings.platformEnabled.chzzk) adapters.chzzk = new ChzzkAdapter(config.chzzk, (viewers) => this.bot.state.setViewers("chzzk", (this.viewerCountEnabled ?? settings.viewerCountEnabled) ? viewers : undefined), (message) => this.bot.state.setPlatform("chzzk", "error", message));
    if (config.youtube && settings.platformEnabled.youtube) adapters.youtube = new YouTubeAdapter({ ...config.youtube, pollingEnabled: this.youtubePollingEnabled ?? settings.youtubePollingEnabled }, (kind) => this.bot.state.recordYouTubeCall(kind), (streams) => this.bot.state.setYouTubeStreams(streams), (viewers) => this.bot.state.setViewers("youtube", viewers), viewerCountEnabled, (message) => this.bot.state.setPlatform("youtube", "error", message));
    return adapters;
  }

  install(config: AppConfig, settings: CommandSettings): void {
    for (const [platform, adapter] of Object.entries(this.createAdapters(config, settings)) as Array<[Platform, ChatAdapter]>) {
      this.adapters.set(platform, adapter);
      this.bot.addAdapter(adapter);
    }
  }

  async detachPlatform(platform: Platform): Promise<void> {
    this.generations.set(platform, (this.generations.get(platform) ?? 0) + 1);
    this.adapters.delete(platform);
    await this.bot.removeAdapter(platform);
  }

  async reconnectPlatform(platform: Platform, config: AppConfig, settings: CommandSettings): Promise<{ ok: boolean; error?: string }> {
    const detaching = this.detachPlatform(platform);
    const generation = this.generations.get(platform);
    await detaching;
    if (this.generations.get(platform) !== generation) return { ok: true };
    const adapter = this.createAdapters(config, settings)[platform];
    if (!adapter) return { ok: true };
    this.adapters.set(platform, adapter);
    this.bot.addAdapter(adapter);
    return this.bot.connectAdapter(platform);
  }

  hooks(): AdapterFactoryHooks {
    return {
      onYouTubePollingChange: (enabled) => {
        this.youtubePollingEnabled = enabled;
        (this.adapters.get("youtube") as YouTubeAdapter | undefined)?.setPollingEnabled(enabled);
      },
      onYouTubeStreamToggle: (id, enabled) => (this.adapters.get("youtube") as YouTubeAdapter | undefined)?.setStreamEnabled(id, enabled) ?? false,
      onViewerCountChange: (enabled) => {
        this.viewerCountEnabled = enabled;
        (this.adapters.get("twitch") as TwitchAdapter | undefined)?.setViewerCountEnabled(enabled);
        (this.adapters.get("youtube") as YouTubeAdapter | undefined)?.setViewerCountEnabled(enabled);
        if (!enabled) for (const platform of ["twitch", "chzzk", "youtube"] as Platform[]) this.bot.state.setViewers(platform, undefined);
      },
    };
  }
}
