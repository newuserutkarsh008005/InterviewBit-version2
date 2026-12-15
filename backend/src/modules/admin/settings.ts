/*
 * Runtime switches. The environment stays the default; a row in AppSetting overrides it, but only for the keys listed here.
 * A short cache keeps every request from reading the table.
 */
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";

export const SETTINGS = {
  voice_interviews_enabled: { description: "Voice interviews: starting one and answering in one", schema: z.boolean(), fallback: (env: Environment) => env.VOICE_INTERVIEWS_ENABLED === "true" },
  contests_enabled: { description: "Contests: registering, starting and submitting", schema: z.boolean(), fallback: () => true },
  site_analytics_enabled: { description: "Site analytics: accepting telemetry events", schema: z.boolean(), fallback: () => true }
} as const;
export type SettingKey = keyof typeof SETTINGS;
export const isSettingKey = (key: string): key is SettingKey => Object.prototype.hasOwnProperty.call(SETTINGS, key);

const TTL_MS = 30_000;

export class Settings {
  private cache = new Map<string, { at: number; override: unknown | undefined }>();
  constructor(private prisma: PrismaClient, private env: Environment) {}

  private async override(key: SettingKey) {
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.override;
    let override: unknown;
    try { override = (await this.prisma.appSetting.findUnique({ where: { key } }))?.value; } catch { override = undefined; /* table not migrated yet: use the default */ }
    this.cache.set(key, { at: Date.now(), override });
    return override;
  }

  async bool(key: SettingKey): Promise<boolean> {
    const stored = await this.override(key);
    const parsed = SETTINGS[key].schema.safeParse(stored);
    return parsed.success ? parsed.data : SETTINGS[key].fallback(this.env);
  }

  forget(key?: SettingKey) { if (key) this.cache.delete(key); else this.cache.clear(); }

  async all() {
    const rows = await this.prisma.appSetting.findMany();
    const byKey = new Map(rows.map((row) => [row.key, row]));
    return (Object.keys(SETTINGS) as SettingKey[]).map((key) => {
      const row = byKey.get(key);
      const stored = row && SETTINGS[key].schema.safeParse(row.value);
      return { key, description: SETTINGS[key].description, value: stored?.success ? stored.data : SETTINGS[key].fallback(this.env), source: stored?.success ? "override" : "environment", updatedAt: stored?.success ? row!.updatedAt : null, updatedBy: stored?.success ? row!.updatedBy : null };
    });
  }
}

/** One Settings per prisma client, so every route sees the same cache. */
const instances = new WeakMap<PrismaClient, Settings>();
export function settingsFor(prisma: PrismaClient, env: Environment) {
  let existing = instances.get(prisma);
  if (!existing) { existing = new Settings(prisma, env); instances.set(prisma, existing); }
  return existing;
}
