import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { Worker, parentPort, workerData, type MessagePort } from "node:worker_threads";
import type { Bot } from "./core/bot.js";
import type { BotStatus } from "./core/state.js";
import { createLogger } from "./utils/logger.js";

const log = createLogger("tray");
const exec = promisify(execFile);
const trayWorker = "konayuki-tray";
type TrayAction = "dashboard" | "log" | "toggle" | "shutdown";
type TrayStatus = { active: boolean; connected: string };

export async function startWindowsTray(bot: Bot, dashboardPort: number, shutdown: () => Promise<void>): Promise<(() => void) | undefined> {
  if (process.platform !== "win32") return undefined;
  try {
    // trayicon은 초기 연결 전에도 오류를 발생시킬 수 있어 봇 프로세스와 격리한다.
    const worker = new Worker(new URL(import.meta.url), { workerData: trayWorker });
    let stopped = false;
    let lastStatus: TrayStatus | undefined;
    const refresh = (snapshot: BotStatus = bot.state.snapshot()) => {
      const active = bot.active;
      const connected = Object.entries(snapshot.platforms).filter(([, status]) => status.state === "connected").map(([platform]) => platform).join(", ");
      if (lastStatus?.active === active && lastStatus.connected === connected) return;
      lastStatus = { active, connected };
      worker.postMessage(lastStatus);
    };
    worker.on("message", (action: TrayAction) => {
      if (stopped) return;
      switch (action) {
        case "dashboard":
          void exec("cmd.exe", ["/d", "/c", "start", "", `http://localhost:${dashboardPort}`]).catch((error) => log.warn("대시보드 열기 실패:", error));
          break;
        case "log":
          // 메모장은 봇이 쓰고 있는 로그도 공유 읽기로 열 수 있다.
          void exec("notepad.exe", [join(process.cwd(), "logs", "konayuki.log")]).catch((error) => log.warn("로그 열기 실패:", error));
          break;
        case "toggle":
          void bot.setActive(!bot.active).then(() => { if (!stopped) refresh(); }).catch((error) => log.warn("상태 전환 실패:", error));
          break;
        case "shutdown":
          void shutdown().catch((error) => log.warn("봇 종료 실패:", error));
          break;
      }
    });
    const detach = () => {
      if (stopped) return false;
      stopped = true;
      bot.state.off("change", refresh);
      return true;
    };
    worker.on("error", (error) => log.warn("트레이 아이콘 오류(봇은 계속 실행합니다):", error));
    worker.once("exit", detach);
    bot.state.on("change", refresh);
    refresh();
    return () => {
      if (detach()) void worker.terminate().catch((error) => log.warn("트레이 종료 실패:", error));
    };
  } catch (error) {
    log.warn("트레이 아이콘을 만들지 못했지만 봇은 계속 실행합니다:", error);
    return undefined;
  }
}

async function startNativeTray(port: MessagePort): Promise<void> {
  const { default: trayicon } = await import("trayicon");
  const icon = await readFile(join(process.cwd(), "assets", "konayuki.ico"));
  const action = (name: TrayAction) => () => port.postMessage(name);
  const tray = await trayicon.create({ icon, title: "konayuki", action: action("dashboard") });
  tray.on("error", (cause) => { throw new Error("트레이 아이콘 연결이 끊겼습니다.", { cause }); });

  const open = tray.item("대시보드 열기", { action: action("dashboard") });
  const pause = tray.item("봇 대기", { action: action("toggle") });
  const resume = tray.item("봇 활성", { action: action("toggle") });
  const logItem = tray.item("로그 열기", { action: action("log") });
  const quit = tray.item("konayuki 종료", { action: action("shutdown") });
  const firstSeparator = tray.separator();
  const secondSeparator = tray.separator();
  let lastActive: boolean | undefined;
  port.on("message", ({ active, connected }: TrayStatus) => {
    tray.setTitle(active ? `konayuki — 활성${connected ? ` (${connected})` : ""}` : "konayuki — 대기");
    if (lastActive !== active) {
      tray.setMenu(open, firstSeparator, active ? pause : resume, secondSeparator, logItem, quit);
      lastActive = active;
    }
  });
}

if (parentPort && workerData === trayWorker) await startNativeTray(parentPort);
