/**
 * Supabase's current opaque API keys are not JWTs. Keep them in the apikey
 * header and remove only the SDK's fallback Bearer copy of that same key.
 * A real signed-in user's JWT must remain untouched.
 * @param {string} apiKey
 * @param {typeof fetch} fetcher
 * @returns {typeof fetch}
 */
export function createSupabaseApiKeyFetch(apiKey, fetcher = fetch) {
  if (!apiKey.startsWith("sb_secret_") && !apiKey.startsWith("sb_publishable_")) return fetcher;

  return async (input, init) => {
    const headers = new Headers(init?.headers);
    if (headers.get("authorization") === `Bearer ${apiKey}`) {
      headers.delete("authorization");
      return fetcher(input, { ...init, headers });
    }
    return fetcher(input, init);
  };
}
