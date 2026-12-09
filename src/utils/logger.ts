/** 플랫폼 태그가 붙은 최소 로거. 필요하면 pino 등으로 교체. */
type Level = "info" | "warn" | "error" | "debug";

function ts(): string {
  return new Date().toISOString().replace("T", " ").slice(0, 19);
}

function log(level: Level, scope: string, ...args: unknown[]): void {
  const tag = `[${ts()}] [${level.toUpperCase()}] [${scope}]`;
  if (level === "error") console.error(tag, ...args);
  else if (level === "warn") console.warn(tag, ...args);
  else console.log(tag, ...args);
}

export function createLogger(scope: string) {
  return {
    info: (...a: unknown[]) => log("info", scope, ...a),
    warn: (...a: unknown[]) => log("warn", scope, ...a),
    error: (...a: unknown[]) => log("error", scope, ...a),
    debug: (...a: unknown[]) => {
      if (process.env.DEBUG) log("debug", scope, ...a);
    },
  };
}

export type Logger = ReturnType<typeof createLogger>;
