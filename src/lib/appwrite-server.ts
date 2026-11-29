import "server-only";
import { Account, Client, TablesDB, Query } from "node-appwrite";

const endpoint = process.env.APPWRITE_ENDPOINT || process.env.NEXT_PUBLIC_APPWRITE_ENDPOINT;
const projectId = process.env.APPWRITE_PROJECT_ID || process.env.NEXT_PUBLIC_APPWRITE_PROJECT_ID;
const apiKey = process.env.APPWRITE_API_KEY;

function configuredClient() {
  if (!endpoint || !projectId || !apiKey) {
    throw new Error("Appwrite server configuration missing (APPWRITE_ENDPOINT, APPWRITE_PROJECT_ID, APPWRITE_API_KEY).");
  }
  return new Client().setEndpoint(endpoint).setProject(projectId).setKey(apiKey);
}

export function tablesDB() {
  return new TablesDB(configuredClient());
}

export async function authenticatedUser(jwt: string) {
  if (!endpoint || !projectId || !jwt) return null;
  try {
    const client = new Client().setEndpoint(endpoint).setProject(projectId).setJWT(jwt);
    return await new Account(client).get();
  } catch {
    return null;
  }
}

export { Query };
export const DATABASE_ID = process.env.APPWRITE_DATABASE_ID || "polymarket_radar";

export async function listAllRows(tableId: string, queries: string[] = [], pageSize = 100) {
  const db = tablesDB();
  const rows: any[] = [];
  let offset = 0;
  while (true) {
    const page = await db.listRows({ databaseId: DATABASE_ID, tableId, queries: [...queries, Query.limit(pageSize), Query.offset(offset)] });
    rows.push(...page.rows);
    if (page.rows.length < pageSize || rows.length >= page.total) break;
    offset += pageSize;
  }
  return rows;
}

export async function safeCount(tableId: string) {
  const page = await tablesDB().listRows({ databaseId: DATABASE_ID, tableId, queries: [Query.limit(1)] });
  return page.total;
}
