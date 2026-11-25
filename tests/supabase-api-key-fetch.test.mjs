import test from "node:test";
import assert from "node:assert/strict";
import { createSupabaseApiKeyFetch } from "../src/lib/supabase/api-key-fetch.mjs";

const secretKey = "sb_secret_test-only";

test("opaque Supabase keys stay in apikey and are not copied into Authorization", async () => {
  let captured;
  const fetcher = async (_input, init) => {
    captured = new Headers(init.headers);
    return new Response(null, { status: 204 });
  };
  const wrapped = createSupabaseApiKeyFetch(secretKey, fetcher);

  await wrapped("https://project.supabase.co/rest/v1/profiles", {
    method: "GET",
    headers: { apikey: secretKey, Authorization: `Bearer ${secretKey}` },
  });

  assert.equal(captured.get("apikey"), secretKey);
  assert.equal(captured.get("authorization"), null);
});

test("a real user JWT is preserved when a request also uses an opaque API key", async () => {
  let captured;
  const userJwt = "eyJhbGciOiJIUzI1NiJ9.user.signature";
  const fetcher = async (_input, init) => {
    captured = new Headers(init.headers);
    return new Response(null, { status: 204 });
  };
  const wrapped = createSupabaseApiKeyFetch(secretKey, fetcher);

  await wrapped("https://project.supabase.co/rest/v1/profiles", {
    headers: { apikey: secretKey, Authorization: `Bearer ${userJwt}` },
  });

  assert.equal(captured.get("apikey"), secretKey);
  assert.equal(captured.get("authorization"), `Bearer ${userJwt}`);
});

test("legacy JWT API keys retain the SDK's normal fetch behavior", () => {
  const fetcher = async () => new Response(null, { status: 204 });
  assert.equal(createSupabaseApiKeyFetch("eyJservice-role-jwt", fetcher), fetcher);
});
