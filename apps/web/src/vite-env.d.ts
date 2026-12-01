/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string
  readonly VITE_SUPABASE_ANON_KEY?: string
  readonly VITE_NTFY_TOPIC_DEFAULT?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
