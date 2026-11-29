import { DEFAULT_SETTINGS, Settings } from "./types";
import { DATABASE_ID, tablesDB } from "./appwrite-server";

export async function getSettings(apiKey?: string): Promise<Settings> {
  try {
    const row = await tablesDB(apiKey).getRow({ databaseId: DATABASE_ID, tableId: "app_settings", rowId: "singleton" });
    const data = row?.data ?? row;\n    const stored = JSON.parse(String(data.data_json || "{}")) as Partial<Settings>;
    return { ...DEFAULT_SETTINGS, ...stored, weights: { ...DEFAULT_SETTINGS.weights, ...(stored.weights ?? {}) } };
  } catch { return { ...DEFAULT_SETTINGS }; }
}

export async function saveSettings(settings: Settings, apiKey?: string): Promise<void> {
  const db = tablesDB(apiKey), current = await getSettings(apiKey);
  const merged = { ...current, ...settings, weights: { ...current.weights, ...(settings.weights ?? {}) } };
  const data = { data_json: JSON.stringify(merged), updated_at: new Date().toISOString() };
  try { await db.updateRow({ databaseId: DATABASE_ID, tableId: "app_settings", rowId: "singleton", data }); }
  catch { await db.createRow({ databaseId: DATABASE_ID, tableId: "app_settings", rowId: "singleton", data }); }
}
