// 試験用の疑似 GA4(Measurement Protocol)。受け取った送信を out.jsonl に1行ずつ書く。/debug/ には「指摘なし」を返す。
// 使い方: node scripts/fake-ga.mjs <port> <outfile>
import { appendFileSync } from "node:fs";
import { createServer } from "node:http";

const [port, out] = [Number(process.argv[2]), process.argv[3]];
createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const debug = req.url.startsWith("/debug/");
    let body = null;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      /* 本文が壊れている */
    }
    appendFileSync(out, `${JSON.stringify({ url: req.url, debug, body })}\n`);
    if (debug) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ validationMessages: [] }));
    } else {
      res.writeHead(204);
      res.end();
    }
  });
}).listen(port, "127.0.0.1");
