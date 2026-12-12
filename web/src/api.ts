export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

const messages: Record<string, string> = {
  unauthorized: "토큰이 올바르지 않습니다.",
  "invalid command": "명령어 이름, 응답 및 쿨다운을 확인하세요.",
  "invalid settings": "접두사와 플랫폼 설정을 확인하세요.",
};

export function createApi(token: string, onUnauthorized: () => void) {
  return async function api<T = unknown>(path: string, options?: RequestInit): Promise<T> {
    const headers = new Headers(options?.headers);
    headers.set("Authorization", `Bearer ${token}`);
    if (options?.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
    const response = await fetch(`/api${path}`, { ...options, headers });
    if (!response.ok) {
      if (response.status === 401) onUnauthorized();
      const body = await response.json().catch(() => null);
      const message = typeof body?.error === "string" ? body.error : `요청을 처리할 수 없습니다 (HTTP ${response.status}).`;
      throw new ApiError(messages[message] ?? message.replace(/^Error: /, ""), response.status);
    }
    return response.status === 204 ? undefined as T : response.json();
  };
}
