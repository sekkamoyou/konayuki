import type { CommandForm, Custom, Draft, LiveStream } from "./types";

export function showStreamSelection(streams: LiveStream[]) {
  return streams.length > 1 || streams.some((stream) => !stream.enabled || !stream.polling);
}

// 편집 폼을 열어 둔 동안 목록에서 바꾼 활성 상태를 유지한다.
export function commandDraft(form: CommandForm, id: number | undefined, commands: Custom[]): Draft | undefined {
  const current = commands.find((command) => command.id === id);
  if (id !== undefined && !current) return undefined;
  return {
    ...form,
    enabled: current?.enabled ?? true,
    aliases: form.aliases.split(",").map((alias) => alias.trim()).filter(Boolean),
  };
}
