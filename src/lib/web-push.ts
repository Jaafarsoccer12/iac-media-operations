import "server-only";

type PushSubscriptionRecord = { endpoint: string; p256dh: string; auth: string };

function base64UrlEncode(bytes: Uint8Array) {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 1) binary += String.fromCharCode(bytes[index]);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function base64UrlDecode(value: string) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  const binary = atob(base64);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function concatenate(...parts: Uint8Array[]) {
  const result = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let offset = 0;
  for (const part of parts) { result.set(part, offset); offset += part.length; }
  return result;
}

function asArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return copy.buffer as ArrayBuffer;
}

async function hkdf(input: Uint8Array, salt: Uint8Array, info: Uint8Array, length: number) {
  const key = await crypto.subtle.importKey("raw", asArrayBuffer(input), "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: asArrayBuffer(salt), info: asArrayBuffer(info) }, key, length * 8));
}

function endpointIsSupported(value: string) {
  try {
    const endpoint = new URL(value);
    const hostname = endpoint.hostname.toLowerCase();
    return endpoint.protocol === "https:" && !endpoint.username && !endpoint.password && (
      hostname === "fcm.googleapis.com"
      || hostname === "push.services.mozilla.com"
      || hostname.endsWith(".push.services.mozilla.com")
      || hostname === "web.push.apple.com"
      || hostname.endsWith(".notify.windows.com")
    );
  } catch { return false; }
}

async function createVapidAuthorization(endpoint: URL, publicKey: string, privateKey: CryptoKey) {
  const encodeJson = (value: object) => base64UrlEncode(new TextEncoder().encode(JSON.stringify(value)));
  const header = encodeJson({ typ: "JWT", alg: "ES256" });
  const payload = encodeJson({ aud: endpoint.origin, exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60, sub: "https://media.imamalicenter.org/" });
  const unsigned = `${header}.${payload}`;
  const signature = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, privateKey, new TextEncoder().encode(unsigned)));
  return `vapid t=${unsigned}.${base64UrlEncode(signature)}, k=${publicKey}`;
}

async function encryptPayload(subscription: PushSubscriptionRecord, payload: string) {
  const receiverPublicKey = await crypto.subtle.importKey("raw", base64UrlDecode(subscription.p256dh), { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ephemeralKeys = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const senderPublicKey = new Uint8Array(await crypto.subtle.exportKey("raw", ephemeralKeys.publicKey));
  const sharedSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: receiverPublicKey }, ephemeralKeys.privateKey, 256));
  const authSecret = base64UrlDecode(subscription.auth);
  const webPushInfo = concatenate(new TextEncoder().encode("WebPush: info\0"), base64UrlDecode(subscription.p256dh), senderPublicKey);
  const ikm = await hkdf(sharedSecret, authSecret, webPushInfo, 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const contentKey = await hkdf(ikm, salt, new TextEncoder().encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(ikm, salt, new TextEncoder().encode("Content-Encoding: nonce\0"), 12);
  const aesKey = await crypto.subtle.importKey("raw", contentKey, "AES-GCM", false, ["encrypt"]);
  const plaintext = concatenate(new TextEncoder().encode(payload), new Uint8Array([2]));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aesKey, plaintext));
  const recordSize = new Uint8Array([0, 0, 16, 0]);
  const keyLength = new Uint8Array([senderPublicKey.length]);
  return concatenate(salt, recordSize, keyLength, senderPublicKey, ciphertext);
}

export async function sendWebPush(subscription: PushSubscriptionRecord, payload: { title: string; body: string; url: string }) {
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  const encodedPrivateKey = process.env.VAPID_PRIVATE_KEY;
  if (!publicKey || !encodedPrivateKey || !endpointIsSupported(subscription.endpoint)) return "skipped" as const;

  const jwkText = new TextDecoder().decode(base64UrlDecode(encodedPrivateKey));
  const jwk = JSON.parse(jwkText) as JsonWebKey;
  const privateKey = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const endpoint = new URL(subscription.endpoint);
  const body = await encryptPayload(subscription, JSON.stringify({ ...payload, tag: `iac-chat-${crypto.randomUUID()}` }));
  const response = await fetch(endpoint, {
    method: "POST",
    redirect: "manual",
    headers: {
      Authorization: await createVapidAuthorization(endpoint, publicKey, privateKey),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: "86400",
    },
    body,
  });
  if (response.status === 404 || response.status === 410) return "expired" as const;
  return response.ok ? "sent" as const : "failed" as const;
}
