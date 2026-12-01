export function SetupNeeded() {
  return (
    <main className="min-h-screen bg-night p-6 font-body text-mist">
      <div className="mx-auto max-w-md rounded-2xl bg-dusk p-5">
        <h1 className="font-heading text-2xl font-bold text-diya">Supabase not connected</h1>
        <p className="mt-2 text-ash">
          Add <code className="text-mist">VITE_SUPABASE_URL</code> and <code className="text-mist">VITE_SUPABASE_ANON_KEY</code> to{' '}
          <code className="text-mist">apps/web/.env.local</code> (local) and to the Vercel project's Environment Variables, then rebuild.
        </p>
      </div>
    </main>
  );
}
