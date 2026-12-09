import type { Command } from "../../core/types.js";

export const builtinCommands: Command[] = [
  { name: "ping", description: "봇 응답 확인", run: (ctx) => ctx.reply("pong") },
  { name: "echo", description: "뒤에 쓴 내용을 반복(관리자 전용)", privilegedOnly: true, run: (ctx) => { const text = ctx.args.join(" "); return text ? ctx.reply(text) : undefined; } },
  { name: "hello", aliases: ["hi", "안녕"], description: "인사", run: (ctx) => ctx.reply(`${ctx.message.author}님 안녕하세요!`) },
  { name: "where", description: "현재 플랫폼 표시", run: (ctx) => ctx.reply(`여기는 ${ctx.message.platform} 채팅입니다.`) },
];

export function createHelpCommand(getCommands: () => Command[]): Command {
  return { name: "help", aliases: ["명령어", "도움말"], description: "명령어 목록 표시", run: (ctx) => ctx.reply(`사용 가능한 명령어: ${getCommands().map((command) => command.name).join(", ")}`) };
}
