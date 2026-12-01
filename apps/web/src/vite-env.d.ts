/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string
  readonly VITE_SUPABASE_ANON_KEY?: string
  readonly VITE_NTFY_TOPIC_DEFAULT?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

/** Short git commit of this build ("local" outside Vercel). Set in vite.config.ts. */
declare const __BUILD_ID__: string;
