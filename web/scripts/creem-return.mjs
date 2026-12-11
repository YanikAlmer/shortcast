// Local runs only: where the browser comes back to after paying in CREEM's hosted checkout.
//
// CREEM's test API takes a return address (success_url, built from APP_URL in lib/creem.ts) with a port only when the
// host is localhost, and refuses bare IP addresses. That is fine on the machine that runs the app
// (APP_URL=http://localhost:3000) and on a deployment (APP_URL=https://your.domain). It fails when you open a local
// run from another device by IP address and port.
//
// For that case: give APP_URL a plain name without a port that points at this machine (for example
// http://<this machine's IP>.nip.io) and run this. It listens on port 80 and sends whoever arrives on to the app's
// port at the very address they reached this machine on, so the browser keeps the sign-in cookie it has for it.
//
//   node scripts/creem-return.mjs [app port, default 3000]
//
// The purchase itself never depends on this: the plan and the credits are unlocked by the signed webhook.
import http from "node:http";

const port = Number(process.argv[2]) || 3000;
http.createServer((req, res) => {
  const at = (req.socket.localAddress || "127.0.0.1").replace(/^::ffff:/, "");
  const host = at === "127.0.0.1" || at === "::1" ? "localhost" : at;
  res.writeHead(302, { Location: `http://${host}:${port}${req.url}` });
  res.end();
}).listen(80, "0.0.0.0", () => console.log(`port 80 → ${port} ready`));
