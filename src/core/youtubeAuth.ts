import { createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { auth as googleAuth } from "@googleapis/youtube";
import type { OAuthToken } from "./tokenStore.js";

const SCOPE = "https://www.googleapis.com/auth/youtube.force-ssl";
export const AUTH_EXPIRED_MESSAGE = "YouTube 인증이 만료됐습니다(invalid_grant). Google Cloud 콘솔의 OAuth 동의 화면이 '테스트' 상태면 refresh token이 7일마다 만료됩니다. 동의 화면을 '프로덕션'으로 게시하거나, .tokens/youtube.json 을 삭제하고 다시 인증하세요.";

export function beginAuthorization(config: { clientId: string; clientSecret: string; redirectUri: string }): {
  url: string;
  ready: Promise<void>;
  completion: Promise<OAuthToken>;
  cancel(): void;
} {
  const redirect = new URL(config.redirectUri);
  if (redirect.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(redirect.hostname) ||
      redirect.username || redirect.password || redirect.search || redirect.hash || redirect.port === "0") {
    throw new Error("YouTube 데스크톱 OAuth 리디렉션 URI는 HTTP 루프백 주소여야 합니다.");
  }
  const abort = new AbortController();
  const oauth = new googleAuth.OAuth2({
    clientId: config.clientId,
    clientSecret: config.clientSecret,
    redirectUri: config.redirectUri,
    transporterOptions: { signal: abort.signal },
  });
  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const url = new URL(oauth.generateAuthUrl({ access_type: "offline", prompt: "consent", scope: [SCOPE], state, code_challenge: challenge }));
  url.searchParams.set("code_challenge_method", "S256");

  const { promise: ready, resolve: resolveReady, reject: rejectReady } = Promise.withResolvers<void>();
  const { promise: completion, resolve, reject } = Promise.withResolvers<OAuthToken>();
  const servers: Server[] = [];
  let settled = false;
  let exchanging = false;

  const closeServers = (force: boolean) => {
    settled = true;
    clearTimeout(timeout);
    if (force) abort.abort();
    for (const server of servers) {
      server.close();
      if (force) server.closeAllConnections();
    }
  };

  const finishReject = (error: unknown, force = false) => {
    if (settled) return;
    closeServers(force);
    rejectReady(error);
    reject(error);
  };

  const handler = async (request: IncomingMessage, response: ServerResponse) => {
    const reply = (status: number, message: string) => {
      response.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", Connection: "close" });
      response.end(message);
    };

    let callback: URL;
    try {
      callback = new URL(request.url ?? "/", redirect);
    } catch {
      reply(400, "유효하지 않은 요청입니다.");
      return;
    }
    if (request.method !== "GET" || request.headers.host?.toLowerCase() !== redirect.host ||
        callback.origin !== redirect.origin || callback.pathname !== redirect.pathname) {
      reply(404, "Not Found");
      return;
    }

    const states = callback.searchParams.getAll("state");
    const errors = callback.searchParams.getAll("error");
    const codes = callback.searchParams.getAll("code");
    const denied = errors.length === 1 && Boolean(errors[0]) && codes.length === 0;
    const code = errors.length === 0 && codes.length === 1 ? codes[0] : undefined;
    if (states.length !== 1 || states[0] !== state || (!denied && !code)) {
      reply(400, "유효하지 않거나 만료된 YouTube OAuth 요청입니다.");
      return;
    }
    if (exchanging || settled) {
      reply(409, "YouTube 인증을 이미 처리 중입니다.");
      return;
    }
    if (!code) {
      const error = "YouTube 인증이 취소되었거나 거부되었습니다.";
      reply(400, `${error} 이 창을 닫고 대시보드로 돌아가세요.`);
      finishReject(new Error(error));
      return;
    }

    exchanging = true;
    try {
      const result = await oauth.getToken({ code, codeVerifier: verifier });
      if (settled) return;
      if (!result.tokens.access_token) throw new Error("YouTube OAuth가 access token을 반환하지 않았습니다.");
      reply(200, "Konayuki YouTube 인증 완료. 대시보드로 돌아가도 됩니다.");
      closeServers(false);
      resolve({
        accessToken: result.tokens.access_token,
        refreshToken: result.tokens.refresh_token ?? undefined,
        expiresAt: result.tokens.expiry_date ?? undefined,
        scope: [SCOPE],
        tokenType: result.tokens.token_type ?? undefined,
      });
    } catch {
      if (settled) return;
      const error = "YouTube 인증 처리에 실패했습니다. 대시보드로 돌아가 다시 시도하세요.";
      reply(500, error);
      finishReject(new Error(error));
    }
  };

  const timeout = setTimeout(() => finishReject(new Error("YouTube OAuth 인증 시간이 만료됐습니다."), true), 300_000);
  const loopback = redirect.hostname === "[::1]" ? "::1" : "127.0.0.1";
  const port = Number(redirect.port || 80);
  const primary = createServer(handler);
  servers.push(primary);
  primary.once("error", (error) => finishReject(error, true));
  primary.once("listening", resolveReady);
  primary.listen({ port, host: loopback, signal: abort.signal });
  if (redirect.hostname === "localhost") {
    const ipv6 = createServer(handler);
    servers.push(ipv6);
    ipv6.once("error", (error) => console.warn(`[youtube] IPv6 loopback(::1) 바인딩을 건너뜁니다: ${error.message}`));
    ipv6.listen({ port, host: "::1", signal: abort.signal });
  }
  return {
    url: url.toString(),
    ready,
    completion,
    cancel: () => finishReject(new Error("YouTube OAuth 인증이 취소됐습니다."), true),
  };
}
