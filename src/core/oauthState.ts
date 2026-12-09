import { randomBytes } from "node:crypto";

export class OAuthStateRegistry {
  private readonly states = new Map<string, number>();
  create(): string { const value = randomBytes(32).toString("hex"); this.states.set(value, Date.now() + 600_000); return value; }
  consume(value: string | undefined): boolean { if (!value) return false; const expiresAt = this.states.get(value); this.states.delete(value); return Boolean(expiresAt && expiresAt > Date.now()); }
  clear(): void { this.states.clear(); }
}
