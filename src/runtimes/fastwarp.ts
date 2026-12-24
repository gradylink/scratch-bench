import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ADAPTERS, ROOT, RUNTIME_DIR } from "../paths.ts";
import { run } from "../webbundle.ts";
import type { Command, Runtime, SetupInfo } from "./types.ts";

// FastWarp: https://github.com/rbstxt/fastwarp
//
// A compiler from Scratch projects to WebAssembly, used in two ways:
//   fastwarp         the engine of the web editor. Headless it runs in Node, like the scratch-vm runtimes; where a
//                    picture is needed it runs in Chromium with its own WebGL renderer (runtimes/fastwarp.mjs).
//   fastwarp-native  the same compiled code as machine code, in one program without a browser or a JavaScript engine.
//
// Both are downloaded from the newest `engine-*` release. FASTWARP_DIR and FASTWARP_NATIVE_BIN use local builds.
const REPO = "rbstxt/fastwarp";
const CACHE_DIR = path.join(RUNTIME_DIR, "fastwarp");
const SUMS = "SHA256SUMS.txt";
const headers = { "User-Agent": "scratch-bench/fastwarp-runtime" };

interface Asset {
  name: string;
  browser_download_url: string;
}
export interface Release {
  tag_name: string;
  draft?: boolean;
  assets?: Asset[];
}

/** The newest published engine release that has `archive` and its checksums (GitHub lists the newest first). */
export const selectRelease = (releases: Release[], archive: string) => {
  for (const release of releases) {
    if (release.draft || !release.tag_name.startsWith("engine-")) continue;
    const find = (name: string) => release.assets?.find((a) => a.name === name);
    const file = find(archive), sums = find(SUMS);
    if (file && sums) return { tag: release.tag_name, file, sums };
  }
  return null;
};

const get = async (url: string): Promise<Response> => {
  const response = await fetch(url, { headers });
  if (!response.ok) throw new Error(`download failed (${response.status}): ${url}`);
  return response;
};

/** Unpacks the newest release of `name` once and returns its directory. */
const install = async (name: string, archive: string, offline: boolean): Promise<string> => {
  const base = path.join(CACHE_DIR, name), current = path.join(base, "current");
  if (offline) {
    if (!fs.existsSync(current)) throw new Error(`no cached ${name}; run without --offline once`);
    return path.join(base, fs.readFileSync(current, "utf8"), name);
  }
  const releases = await (await get(`https://api.github.com/repos/${REPO}/releases?per_page=50`)).json();
  const release = selectRelease(releases as Release[], archive);
  if (!release) throw new Error(`no ${REPO} release has ${archive}`);
  const dir = path.join(base, release.tag);
  if (!fs.existsSync(dir)) {
    const [data, sums] = await Promise.all([
      get(release.file.browser_download_url).then((r) => r.arrayBuffer()),
      get(release.sums.browser_download_url).then((r) => r.text()),
    ]);
    const want = sums.split("\n").map((line) => line.trim().split(/\s+\*?/)).find(([, file]) => file === archive)?.[0];
    const sum = crypto.createHash("sha256").update(new Uint8Array(data)).digest("hex");
    if (sum !== want) throw new Error(`${archive}: checksum is ${sum}, expected ${want}`);
    const tmp = `${dir}.${process.pid}.tmp`;
    fs.mkdirSync(tmp, { recursive: true });
    fs.writeFileSync(path.join(tmp, archive), new Uint8Array(data));
    await run(["tar", "-xzf", archive], tmp);
    fs.rmSync(path.join(tmp, archive));
    fs.renameSync(tmp, dir);
  }
  fs.writeFileSync(current, release.tag);
  return path.join(dir, name);
};

const describe = (dir: string): SetupInfo => {
  const commit = fs.readFileSync(path.join(dir, "COMMIT"), "utf8").trim();
  return { version: commit.slice(0, 7), detail: { commit, repo: `https://github.com/${REPO}` } };
};

let engine: string | undefined;
const needEngine = () => {
  if (!engine) throw new Error("fastwarp was not set up");
  return engine;
};

export const fastwarp: Runtime = {
  id: "fastwarp",
  name: "FastWarp",
  kind: "node",
  async setup({ offline }) {
    if (process.env.FASTWARP_DIR) {
      engine = path.resolve(process.env.FASTWARP_DIR);
      return { version: "local", detail: { dir: engine } };
    }
    engine = await install("fastwarp-engine", "fastwarp-engine.tar.gz", offline);
    return describe(engine);
  },
  headless: {
    command: (sb3) => ({ cmd: ["node", path.join(needEngine(), "headless", "node.mjs"), sb3], cwd: ROOT }),
  },
  gui: {
    command: (sb3) => ({ cmd: ["node", path.join(ADAPTERS, "fastwarp.mjs"), needEngine(), sb3], cwd: ROOT }),
  },
};

let binary: string | undefined;
const native = (sb3: string): Command => {
  if (!binary) throw new Error("fastwarp-native was not set up");
  return { cmd: [binary, "run", sb3], cwd: path.dirname(binary) };
};

export const fastwarpNative: Runtime = {
  id: "fastwarp-native",
  name: "FastWarp Native",
  kind: "native",
  async setup({ offline }) {
    if (process.env.FASTWARP_NATIVE_BIN) {
      binary = path.resolve(process.env.FASTWARP_NATIVE_BIN);
      if (!fs.existsSync(binary)) throw new Error(`FASTWARP_NATIVE_BIN ${binary} does not exist`);
      return { version: "local", detail: { binary } };
    }
    if (process.platform !== "linux" || process.arch !== "x64") {
      throw new Error(`no FastWarp Native release for ${process.platform} ${process.arch}`);
    }
    const dir = await install("fastwarp-native", "fastwarp-native-linux-x86_64.tar.gz", offline);
    binary = path.join(dir, "fastwarp-run");
    return describe(dir);
  },
  // It has a renderer of its own that needs no window, so what looks at the picture works the same way.
  headless: { command: native },
  gui: { command: native },
};
