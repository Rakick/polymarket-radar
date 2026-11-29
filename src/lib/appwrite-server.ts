import "server-only";
import { Account, Client, TablesDB, Query } from "node-appwrite";

const endpoint = process.env.APPWRITE_SITE_API_ENDPOINT || process.env.APPWRITE_ENDPOINT || process.env.NEXT_PUBLIC_APPWRITE_ENDPOINT;
const projectId = process.env.APPWRITE_SITE_PROJECT_ID || process.env.APPWRITE_PROJECT_ID || process.env.NEXT_PUBLIC_APPWRITE_PROJECT_ID;

export function tablesDB(requestKey?: string) {
  const key = requestKey || process.env.APPWRITE_SITE_API_KEY || process.env.APPWRITE_API_KEY;
  if (!endpoint || !projectId || !key) {
    throw new Error("Missing Appwrite Site ephemeral key (x-appwrite-key) or server key.");
  }
  const client = new Client().setEndpoint(endpoint).setProject(projectId).setKey(key);
  return new TablesDB(client);
}

export async function authenticatedUser(jwt: string) {
  if (!endpoint || !projectId || !jwt) return null;
  try {
    const client = new Client().setEndpoint(endpoint).setProject(projectId).setJWT(jwt);
    return await new Account(client).get();
  } catch { return null; }
}

export { Query };
export const DATABASE_ID = process.env.APPWRITE_DATABASE_ID || "polymarket_radar";\nexport const unwrapRow = (row: any) => row?.data ? { ...row.data, $id: row.$id, $createdAt: row.$createdAt, $updatedAt: row.$updatedAt } : row;

export async function listAllRows(tableId: string, queries: string[] = [], pageSize = 100, apiKey?: string) {
  const db = tablesDB(apiKey), rows: any[] = [];
  let offset = 0;
  while (true) {
    const page = await db.listRows({ databaseId: DATABASE_ID, tableId, queries: [...queries, Query.limit(pageSize), Query.offset(offset)] });
    rows.push(...page.rows.map(unwrapRow));
    if (page.rows.length < pageSize || rows.length >= page.total) break;
    offset += pageSize;
  }
  return rows;
}

export async function safeCount(tableId: string, apiKey?: string) {
  const page = await tablesDB(apiKey).listRows({ databaseId: DATABASE_ID, tableId, queries: [Query.limit(1)] });
  return page.total;
}
