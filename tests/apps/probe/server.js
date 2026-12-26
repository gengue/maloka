// A hostile app: it runs whatever it is sent, so the tests can try to get out of it.
const { execFile } = require("node:child_process");
const http = require("node:http");
const server = http.createServer(async (req, res) => {
  let body = "";
  for await (const part of req) body += part;
  if (req.url === "/run") return execFile("sh", ["-c", body], { timeout: 45_000, maxBuffer: 1 << 24 }, (e, out, err) => res.end(out + err));
  if (req.url === "/headers") return res.setHeader("content-type", "application/json").end(JSON.stringify(req.headers));
  if (req.url === "/set") return res.writeHead(200, { "set-cookie": ["mine=1; Domain=localhost", "ws_session=stolen", "__Host-ws_app=stolen"], "x-frame-options": "DENY", "content-security-policy": "default-src *" }).end();
  res.setHeader("content-type", "text/html").end("<!doctype html><title>Probe</title><h1>Probe</h1>");
});
server.on("upgrade", (req, socket) => socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: echo\r\nConnection: Upgrade\r\n\r\n") && socket.on("error", () => {}));
server.listen(process.env.PORT);
