// Answers Let's Encrypt HTTP-01 challenges for the k3s node while the site's Worker routes still
// catch all traffic. The answer is the token plus the ACME account key's thumbprint, which is
// public, so only that account (the Issuer `letsencrypt` in namespace universitypapers) can use it.
// A new account key needs a new thumbprint. Delete this Worker once the site's routes are gone.
const THUMBPRINT = "LUdvYEJR8HPF3b_Y5q-hXSKEzQCjkk5gGBuofCcEFtE";
const PATH = /^\/\.well-known\/acme-challenge\/([A-Za-z0-9_-]+)$/;

export default {
  fetch(request) {
    const token = PATH.exec(new URL(request.url).pathname)?.[1];
    if (!token) return new Response("Not found", { status: 404 });
    return new Response(`${token}.${THUMBPRINT}`, {
      headers: { "content-type": "text/plain", "cache-control": "no-store" },
    });
  },
};
