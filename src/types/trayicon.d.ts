declare module "trayicon" {
  interface TrayItem { add(...items: TrayItem[]): void; }
  interface Tray { item(label: string, options?: { action?: () => void }): TrayItem; separator(): TrayItem; setMenu(...items: TrayItem[]): void; setTitle(title: string): void; setIcon(icon: Buffer): void; kill(): void; on(event: "error", listener: (error: unknown) => void): this; }
  const trayicon: { create(options: { icon: Buffer; title: string; action?: () => void }): Promise<Tray> };
  export = trayicon;
}
