"use client";
import { Account, Client } from "appwrite";

const endpoint = process.env.NEXT_PUBLIC_APPWRITE_ENDPOINT!;
const projectId = process.env.NEXT_PUBLIC_APPWRITE_PROJECT_ID!;
let account: Account | null = null;

export function appwriteAccount(): Account {
  if (!account) {
    const client = new Client().setEndpoint(endpoint).setProject(projectId);
    account = new Account(client);
  }
  return account;
}

export async function getAccessToken(): Promise<string | null> {
  try {
    await appwriteAccount().get();
    const jwt = await appwriteAccount().createJWT();
    return jwt.jwt;
  } catch {
    return null;
  }
}

export async function isAuthenticated(): Promise<boolean> {
  return !!(await getAccessToken());
}
