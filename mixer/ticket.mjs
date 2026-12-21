const bytes = new TextEncoder();
async function key(secret) {
  if (typeof secret !== "string" || secret.length < 43) throw Error("Missing mixer key");
  return crypto.subtle.importKey("raw", bytes.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
    "verify",
  ]);
}
export async function sign(data, secret) {
  const body = JSON.stringify(data);
  const mac = await crypto.subtle.sign("HMAC", await key(secret), bytes.encode(body));
  return { body, mac: btoa(String.fromCharCode(...new Uint8Array(mac))) };
}
export async function verify(ticket, secret, scope, nonce) {
  if (
    typeof ticket?.body !== "string" ||
    typeof ticket.mac !== "string" ||
    !(await crypto.subtle.verify(
      "HMAC",
      await key(secret),
      Uint8Array.from(atob(ticket.mac), (c) => c.charCodeAt(0)),
      bytes.encode(ticket.body),
    ))
  )
    throw Error("Invalid signature");
  const data = JSON.parse(ticket.body);
  if (
    data.scope !== scope ||
    data.nonce !== nonce ||
    !Number.isSafeInteger(data.exp) ||
    data.exp <= Date.now() ||
    data.exp > Date.now() + 65000
  )
    throw Error("Invalid or expired message");
  return data;
}
