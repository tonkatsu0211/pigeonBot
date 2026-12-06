// 利用規約・プライバシーポリシーを配信する小さな静的サーバー(依存パッケージなし)
// botを増やすときは、docs に新しいフォルダを足すだけで、このファイルの変更は不要です。
const http = require("http");
const fs = require("fs");
const fsp = fs.promises;
const path = require("path");

const PORT = Number(process.env.PORT) || 3000;
const ROOT = path.join(__dirname, "docs");

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".ico": "image/x-icon",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".xml": "application/xml; charset=utf-8"
};

async function isFile(p) {
  try {
    return (await fsp.stat(p)).isFile();
  } catch {
    return false;
  }
}

async function isDir(p) {
  try {
    return (await fsp.stat(p)).isDirectory();
  } catch {
    return false;
  }
}

async function resolveCaseInsensitive(p) {
  const segments = path.relative(ROOT, p).split(path.sep).filter(Boolean);
  let current = ROOT;

  for (const segment of segments) {
    if (!(await isDir(current))) return null;

    const entries = await fsp.readdir(current);
    const actual = entries.find(name => name.toLowerCase() === segment.toLowerCase());

    if (!actual) return null;

    current = path.join(current, actual);
  }

  return current;
}

// URLのパスを、配信するファイル(またはリダイレクト・エラー)に変換する
async function resolve(pathname) {
  const segments = pathname.split("/").filter(Boolean);

  // .git や .env など、ドットで始まるものは配信しない(".." もここで弾く)
  if (segments.some(s => s.startsWith("."))) return { status: 404 };

  const requestedTarget = path.join(ROOT, ...segments);
  const target = await resolveCaseInsensitive(requestedTarget);
  
  if (!target) return { status: 404 };

  // docs フォルダの外は読ませない
  if (target !== ROOT && !target.startsWith(ROOT + path.sep)) {
    return { status: 403 };
  }

  // フォルダ: /pigeonBot → /pigeonBot/ に転送し、中の index.html を返す。
  // 末尾の / がないと、ページ内の相対リンク(terms.html など)が壊れるため。
  if (await isDir(target)) {
    if (!pathname.endsWith("/")) return { redirect: pathname + "/" };
    const index = path.join(target, "index.html");
    return (await isFile(index)) ? { file: index } : { status: 404 };
  }

  if (await isFile(target)) return { file: target };

  // きれいなURL: /pigeonBot/terms → pigeonBot/terms.html
  if (!path.extname(target) && (await isFile(target + ".html"))) {
    return { file: target + ".html" };
  }

  return { status: 404 };
}

const server = http.createServer(async (req, res) => {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { Allow: "GET, HEAD" });
    return res.end();
  }
  console.log("[HTTP]", req.method, req.url);
  let url;
  let pathname;
  try {
    url = new URL(req.url, "http://localhost");
    pathname = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400);
    return res.end("Bad Request");
  }

  // Render のヘルスチェック用
  if (pathname === "/healthz") {
    res.writeHead(200, { "Content-Type": "text/plain" });
    return res.end("ok");
  }

  if (
    pathname === "/stream" ||
    (pathname === "/" && url.searchParams.has("frame_id"))
  ) {
    console.log("[Stream] Activity HTML配信:", pathname, url.searchParams.get("frame_id"));

    const clientId = JSON.stringify(process.env.DISCORD_CLIENT_ID || "");
      
    const html = `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ぽっぽ Stream</title>
<style>
*{box-sizing:border-box}
html,body{margin:0;width:100%;height:100%;background:#111;color:#fff;font-family:system-ui,sans-serif}
body{display:flex;flex-direction:column}
#status{padding:12px 16px;background:#202020;font-size:14px}
#iframe{border:0;width:100%;height:100%;flex:1;background:#fff}
</style>
</head>
<body>
<div style="position:fixed;z-index:999999;top:0;left:0;background:red;color:white;padding:20px;font-size:20px">
  STREAM HTML LOADED
</div>
<div id="status">Discordに接続しています...</div>
<iframe id="iframe" allow="autoplay; fullscreen; picture-in-picture" referrerpolicy="no-referrer"></iframe>
<script type="module">
console.log("[Stream Activity] JavaScript実行開始");
const status = document.getElementById("status");
status.textContent = "JavaScriptを実行しています...";
const frame = document.getElementById("iframe");

let discordSdk;

async function getStreamUrl(channelId) {
  for (let i = 0; i < 15; i++) {
    const response = await fetch(
      "/api/stream?channel_id=" + encodeURIComponent(channelId),
      { cache: "no-store" }
    );

    if (response.ok) {
      return await response.json();
    }

    if (response.status !== 404) {
      throw new Error("URL取得失敗: HTTP " + response.status);
    }

    await new Promise(resolve => setTimeout(resolve, 500));
  }

  throw new Error("配信URLの保存を確認できませんでした。");
}

async function start() {
  try {
    status.textContent = "SDKを読み込んでいます...";

    const { DiscordSDK } = await import("/stream-sdk/index.mjs");

    discordSdk = new DiscordSDK(${clientId});

    status.textContent = "Discordに接続しています...";

    await discordSdk.ready();

    const channelId = discordSdk.channelId;

    if (!channelId) {
      throw new Error("チャンネルIDを取得できませんでした。");
    }

    status.textContent = "配信URLを取得しています...";

    const data = await getStreamUrl(channelId);
    
    frame.src = data.url;
    status.textContent = "表示中: " + data.url;

    frame.src = data.url;
    status.textContent = "表示中: " + data.url;
  } catch (error) {
    status.textContent = "エラー: " + error.message;
    console.error("[Stream Activity]", error);
  }
}

start();
</script>
</body>
</html>`;

    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    });

    console.log("[Stream] HTML送信:", html.length, "bytes");
    res.end(req.method === "HEAD" ? undefined : html);
    return;
  }

  if (pathname === "/api/stream") {
    const channelId = url.searchParams.get("channel_id");

    if (!channelId || !/^\d{17,20}$/.test(channelId)) {
      res.writeHead(400, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store"
      });
      res.end(req.method === "HEAD" ? undefined : JSON.stringify({
        error: "invalid_channel_id"
      }));
      return;
    }

    try {
      const result = await streamPool.query(
        "SELECT url FROM stream_targets WHERE channel_id = $1",
        [channelId]
      );

      if (result.rowCount === 0) {
        res.writeHead(404, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store"
        });
        res.end(req.method === "HEAD" ? undefined : JSON.stringify({
          error: "not_found"
        }));
        return;
      }

      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store"
      });

      res.end(req.method === "HEAD" ? undefined : JSON.stringify({
        url: result.rows[0].url
      }));
    } catch (error) {
      console.error("[Stream API] エラー:", error);

      res.writeHead(500, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store"
      });

      res.end(req.method === "HEAD" ? undefined : JSON.stringify({
        error: "internal_error"
      }));
    }

    return;
  }

  if (pathname.startsWith("/stream-sdk/")) {
    const sdkRoot = path.join(
      __dirname,
      "node_modules",
      "@discord",
      "embedded-app-sdk",
      "output"
    );

    const relativePath = pathname.slice("/stream-sdk/".length);
    const filePath = path.resolve(sdkRoot, relativePath);

    if (!filePath.startsWith(sdkRoot + path.sep)) {
      res.writeHead(403);
      res.end();
      return;
    }

    try {
      const data = await fsp.readFile(filePath);

      res.writeHead(200, {
        "Content-Type": filePath.endsWith(".mjs")
          ? "text/javascript; charset=utf-8"
          : "application/octet-stream",
        "Cache-Control": "public, max-age=3600"
      });

      res.end(req.method === "HEAD" ? undefined : data);
    } catch {
      res.writeHead(404);
      res.end();
    }

    return;
  }
  
  console.log("[HTTP] 通常ページとして処理:", pathname, url.searchParams.get("frame_id"));

  try {
    const r = await resolve(pathname);

    if (r.redirect) {
      res.writeHead(301, { Location: r.redirect + url.search });
      return res.end();
    }

    if (r.status) {
      res.writeHead(r.status, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end(r.status === 403 ? "Forbidden" : "404 Not Found");
    }

    const data = await fsp.readFile(r.file);
    res.writeHead(200, {
      "Content-Type": TYPES[path.extname(r.file)] || "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "public, max-age=300"
    });
    res.end(req.method === "HEAD" ? undefined : data);
  } catch (error) {
    console.error(error);
    res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("500 Internal Server Error");
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Webページを配信中: ポート ${PORT}`);
});

module.exports = server;
