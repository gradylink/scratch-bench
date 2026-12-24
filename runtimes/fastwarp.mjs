// Runs a project with FastWarp's web engine and its WebGL renderer in Chromium.
// usage: node fastwarp.mjs <unpacked fastwarp-engine> <project.sb3>
import fs from "fs";
import http from "http";
import path from "path";
import { chromium } from "playwright-core";

process.stdout.on("error", () => process.exit(0));
const [dir, file] = process.argv.slice(2);
if (!dir || !file || !fs.existsSync(path.join(dir, "headless/index.html"))) {
  console.error("usage: node fastwarp.mjs <unpacked fastwarp-engine> <project.sb3>");
  process.exit(2);
}
const types = {
  ".js": "text/javascript",
  ".html": "text/html",
  ".wasm": "application/wasm",
};
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split("?")[0]);
  const p = url === "/project.sb3"
    ? path.resolve(file)
    : path.join(dir, path.normalize(url).replace(/^(\.\.[/\\])+/, ""));
  fs.readFile(p, (e, d) => {
    if (e) res.writeHead(404).end();
    else {
      res.writeHead(200, {
        "Content-Type": types[path.extname(p)] || "application/octet-stream",
      }).end(d);
    }
  });
}).listen(0, "127.0.0.1", async () => {
  const exe = process.env.CHROME ||
    (fs.existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined);
  const browser = await chromium.launch({
    executablePath: exe,
    args: [
      ...(process.env.CHROME_NO_SANDBOX ? ["--no-sandbox"] : []),
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
      "--autoplay-policy=no-user-gesture-required",
    ],
  });
  for (const sig of ["SIGTERM", "SIGINT"]) {
    process.on(sig, async () => {
      await browser.close().catch(() => {});
      process.exit(143);
    });
  }
  const page = await browser.newPage();
  let ok = true;
  const finished = new Promise((resolve) => {
    // The page catches what a project can do wrong, so an error here is one of the engine.
    page.on("pageerror", (e) => {
      console.error("pageerror", e.message);
      ok = false;
      resolve();
    });
    page.on("console", (m) => {
      const text = m.text();
      if (text.startsWith("[PROJECT] ")) process.stdout.write(`${text}\n`);
      else if (text === "[IDLE]") resolve();
    });
  });
  await page.goto(
    `http://127.0.0.1:${server.address().port}/headless/index.html?project=/project.sb3`,
  );
  await finished;
  await browser.close();
  server.close();
  process.exit(ok ? 0 : 1);
});
