// 試験用の疑似 Turnstile siteverify。response が "good" のときだけ success。secret が "down" のときは 500(接続できない状況の再現)。
// 使い方: node scripts/fake-turnstile.mjs <port>
import { createServer } from "node:http";
createServer((req, res) => {
  let b = "";
  req.on("data", (c) => (b += c));
  req.on("end", () => {
    const p = new URLSearchParams(b);
    if (p.get("secret") === "down") {
      res.writeHead(500);
      return res.end("x");
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ success: p.get("secret") === "sekret-ok" && p.get("response") === "good" }));
  });
}).listen(Number(process.argv[2]), "127.0.0.1");
