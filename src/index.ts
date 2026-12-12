import { isPlaceholderDashboardToken, loadConfig, resolveConfig } from "./config.js";
import { builtinCommands, createHelpCommand } from "./commands/index.js";
import { AdapterFactory } from "./core/adapterFactory.js";
import { Bot } from "./core/bot.js";
import { CommandStore } from "./core/commandStore.js";
import { CredentialStore } from "./core/credentialStore.js";
import { StateStore } from "./core/state.js";
import { startDashboard } from "./server.js";
import { createLogger } from "./utils/logger.js";
import { startWindowsTray } from "./tray.js";

const log = createLogger("main");

async function main(): Promise<void> {
  const envConfig = loadConfig();
  if (envConfig.dashboard && isPlaceholderDashboardToken(envConfig.dashboard.token)) {
    throw new Error("DASHBOARD_TOKEN이 .env.example 기본값입니다. 보안을 위해 .env에서 긴 랜덤 문자열로 변경한 뒤 다시 실행하세요.");
  }
  const store = new CommandStore();
  const credentials = new CredentialStore();
  const getConfig = () => resolveConfig(envConfig, credentials);
  const getSettings = () => store.getSettings(envConfig.prefix, envConfig.youtubePollingEnabled);
  const settings = getSettings();
  const bot = new Bot(settings.prefix, store, new StateStore(undefined, store));
  for (const command of builtinCommands) bot.registerCommand(command);
  bot.registerCommand(createHelpCommand(() => bot.commands));
  const factory = new AdapterFactory(bot);
  factory.install(getConfig(), settings);
  const dashboard = envConfig.dashboard
    ? await startDashboard(envConfig.dashboard, bot, store, {
      ...factory.hooks(),
      credentials,
      getConfig,
      detachPlatform: (platform) => factory.detachPlatform(platform),
      reconnectPlatform: (platform) => factory.reconnectPlatform(platform, getConfig(), getSettings()),
    })
    : undefined;
  if (!dashboard) log.warn("DASHBOARD_TOKEN이 없어 대시보드를 시작하지 않음");
  const stopSchedules = store.schedules.start(bot);
  let stopTray: (() => void) | undefined;
  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info("종료 중...");
    stopTray?.();
    stopSchedules();
    const results = await Promise.allSettled([dashboard?.close(), bot.stop()]);
    bot.state.dispose();
    store.close();
    credentials.close();
    for (const result of results) if (result.status === "rejected") log.error("종료 오류:", result.reason);
    process.exit(results.some((result) => result.status === "rejected") ? 1 : 0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  process.on("unhandledRejection", (reason) => log.error("처리되지 않은 Promise 거부:", reason));
  const starting = bot.start();
  if (envConfig.dashboard) {
    void startWindowsTray(bot, envConfig.dashboard.port, shutdown).then((stop) => {
      if (shuttingDown) stop?.();
      else stopTray = stop;
    }).catch((error) => log.warn("트레이 시작 실패:", error));
  }
  await starting;
}

main().catch((error) => { log.error("치명적 오류:", error); process.exit(1); });
