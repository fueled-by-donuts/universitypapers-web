// Passkeys against papersd: sign in, create an account, add a passkey. The
// browser and the device do the cryptography; papersd keeps the public key.

import { api, type Json } from "./review-api";

export const supported = () =>
  typeof PublicKeyCredential !== "undefined" &&
  "parseCreationOptionsFromJSON" in PublicKeyCredential &&
  "parseRequestOptionsFromJSON" in PublicKeyCredential;

/** The person closed the browser's passkey prompt, or it had nothing to offer. */
export const cancelled = (err: unknown) => ["NotAllowedError", "AbortError"].includes((err as Error)?.name);

const b64 = (buf: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

// toJSON() is native everywhere passkeys are, but some password managers
// return an object on which it throws, so fall back to encoding by hand.
function credentialJSON(c: PublicKeyCredential): Json {
  try {
    return c.toJSON();
  } catch {}
  const r = c.response as any;
  const response: Json = { clientDataJSON: b64(r.clientDataJSON) };
  if (r.attestationObject) {
    response.attestationObject = b64(r.attestationObject);
    response.transports = r.getTransports?.() ?? [];
  } else {
    response.authenticatorData = b64(r.authenticatorData);
    response.signature = b64(r.signature);
    if (r.userHandle) response.userHandle = b64(r.userHandle);
  }
  return { id: c.id, rawId: b64(c.rawId), type: c.type, response, clientExtensionResults: {} };
}

export async function signIn() {
  const options = await api("auth/login/begin", {});
  const cred = await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options.publicKey) });
  if (!cred) throw new DOMException("No passkey was chosen.", "NotAllowedError");
  await api("auth/login/finish", credentialJSON(cred as PublicKeyCredential));
}

/**
 * Makes a passkey. door is signup (a new account), register (a code) or
 * passkey (one more for the account that is signed in).
 */
export async function create(door: "signup" | "register" | "passkey", body: Json, made?: () => void) {
  const options = await api(`auth/${door}/begin`, body);
  const cred = (await navigator.credentials.create({ publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options.publicKey) })) as PublicKeyCredential | null;
  if (!cred) throw new DOMException("No passkey was created.", "NotAllowedError");
  made?.();
  try {
    await api(`auth/${door}/finish`, credentialJSON(cred));
  } catch (err) {
    // The device saved a passkey that opens nothing here: ask it to drop it.
    const status = (err as { status?: number }).status ?? 0;
    if (status >= 400 && status < 500)
      await (PublicKeyCredential as any).signalUnknownCredential?.({ rpId: options.publicKey.rp.id, credentialId: cred.id }).catch(() => {});
    throw err;
  }
}

/** What papersd does to a handle before checking it, and its rules, so most mistakes show while typing. */
export const cleanHandle = (s: string) => s.trim().toLowerCase();
export function handleProblem(s: string): string {
  const h = cleanHandle(s);
  if (!h) return "Pick a handle first.";
  if (/[^a-z0-9-]/.test(h)) return "Use only letters a to z, digits and dashes.";
  if (!/^[a-z]/.test(h)) return "Start with a letter.";
  if (h.length < 3) return "Use at least 3 characters.";
  if (h.length > 24) return "Use at most 24 characters.";
  if (/--|-$/.test(h)) return "Put single dashes between letters or digits, none at the end.";
  return "";
}
