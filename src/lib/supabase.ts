"use client";
import { Account, Client, ID } from "appwrite";

const endpoint = process.env.NEXT_PUBLIC_APPWRITE_ENDPOINT!;
const projectId = process.env.NEXT_PUBLIC_APPWRITE_PROJECT_ID!;

function createAccount() {
  return new Account(new Client().setEndpoint(endpoint).setProject(projectId));
}

// Transitional auth facade keeps existing UI call sites stable while Supabase
// Auth is replaced by Appwrite Account sessions.
export function browserClient() {
  const account = createAccount();
  return {
    auth: {
      async getSession() {
        try {
          await account.get();
          const jwt = await account.createJWT();
          return { data: { session: { access_token: jwt.jwt } }, error: null };
        } catch {
          return { data: { session: null }, error: null };
        }
      },
      onAuthStateChange(callback: (event: string, session: unknown) => void) {
        let active = true;
        let previous: boolean | null = null;
        const check = async () => {
          try {
            await account.get();
            if (active && previous !== true) callback("SIGNED_IN", { user: true });
            previous = true;
          } catch {
            if (active && previous !== false) callback("SIGNED_OUT", null);
            previous = false;
          }
        };
        void check();
        const timer = window.setInterval(() => void check(), 1500);
        return { data: { subscription: { unsubscribe: () => { active = false; window.clearInterval(timer); } } } };
      },
      async signInWithPassword({ email, password }: { email: string; password: string }) {
        try {
          await account.createEmailPasswordSession({ email, password });
          return { error: null };
        } catch (error) {
          return { error };
        }
      },
      async signUp({ email, password, options }: { email: string; password: string; options?: { data?: { name?: string } } }) {\n        try {\n          await account.create({ userId: ID.unique(), email, password, name: options?.data?.name || email.split("@")[0] });\n          await account.createEmailPasswordSession({ email, password });\n          return { error: null };\n        } catch (error) { return { error }; }\n      },\n      async signOut() {
        try { await account.deleteSession({ sessionId: "current" }); } finally { window.location.assign("/"); }
      },
    },
  };
}
