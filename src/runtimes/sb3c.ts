import fs from "node:fs";
import path from "node:path";
import { ADAPTERS, RUNTIME_DIR } from "../paths.ts";
import { run } from "../webbundle.ts";
import type { Runtime, SetupInfo } from "./types.ts";

// sb3c: https://github.com/LordCat0/sb3c
//
// sb3c works by converting a project to C, then compiling with whatever C compiler is installed.

const PACKAGE = "@lordcat/sb3c";
const ROOT_DIR = path.join(RUNTIME_DIR, "sb3c");
const ADAPTER = path.join(ADAPTERS, "sb3c", "main.c");

interface Toolchain {
  cli: string;
  cc: string;
  buildDir: string;
  adapter: string;
}

let toolchain: Toolchain | undefined;

const findCompiler = (): string => {
  const wanted = process.env.SB3C_CC;
  const cc = (wanted ? [wanted] : ["gcc", "clang", "cc"])
    .map((name) => Bun.which(name))
    .find((found) => found !== null);
  if (!cc) {
    throw new Error(
      wanted ? `SB3C_CC ${wanted} was not found` : "sb3c needs a C compiler (gcc or clang)",
    );
  }
  return cc;
};

const install = async (offline: boolean): Promise<string> => {
  const dir = path.join(ROOT_DIR, "npm");
  const installed = path.join(dir, "node_modules", PACKAGE);
  if (!offline) {
    fs.mkdirSync(dir, { recursive: true });
    // Its own package.json keeps bun from adding sb3c to this repository's.
    const manifest = path.join(dir, "package.json");
    if (!fs.existsSync(manifest)) {
      fs.writeFileSync(manifest, '{ "private": true }\n');
    }

    await run([
      "bun",
      "add",
      "--exact",
      `${PACKAGE}@latest`
    ], dir);
  } else if (!fs.existsSync(installed)) {
    throw new Error("no cached sb3c; run without --offline once");
  }
  return installed;
};

// fingerprint sb3c so it can be detected when it changes
const fingerprint = (cli: string, runtime: string, cc: string): string => {
  const version = Bun.spawnSync([cc, "--version"], {
    stdout: "pipe",
    stderr: "ignore"
  });
  const hash = new Bun.CryptoHasher("sha256")
  .update(cc)
  .update(version.stdout);
  const sources = fs.readdirSync(runtime)
    .filter((name) => /\.[ch]$/.test(name))
    .sort()
    .map((name) => path.join(runtime, name));
  for (const file of [cli, ADAPTER, ...sources]) {
    hash.update(fs.readFileSync(file));
  }
  return hash.digest("hex").slice(0, 12);
};

const compiled = (sb3: string): string => {
  if (!toolchain) throw new Error("sb3c was not set up");
  const { cli, cc, buildDir, adapter } = toolchain;
  const key = new Bun.CryptoHasher("sha256")
    .update(fs.readFileSync(sb3))
    .digest("hex")
    .slice(0, 12);
  const out = path.join(buildDir, `${path.basename(sb3, ".sb3")}-${key}`);
  if (fs.existsSync(out)) return out;

  const tmp = `${out}.${process.pid}`;
  const result = Bun.spawnSync([
    "node",
    // Large projects outgrow node's default heap.
    "--max-old-space-size=4096",
    cli,
    sb3,
    `--output=${tmp}`,
    `--cc=${cc}`,
    // The adapter's main takes the place of the generated one.
    "--cflag=-Dmain=sb3c_main",
    `--cflag=${adapter}`,
  ], {
    env: {
      ...process.env,
      SB3C_CACHE: path.join(ROOT_DIR, "objects")
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  if (result.exitCode !== 0 || !fs.existsSync(tmp)) {
    fs.rmSync(tmp, { force: true });
    const lines = `${result.stderr}\n${result.stdout}`.trim().split("\n");
    const errors = lines.filter((line) => /error/i.test(line));
    const why = (errors.length ? errors.slice(0, 3) : lines.slice(-6)).join(" | ") ||
      `stopped by ${result.signalCode ?? result.exitCode}`;
    throw new Error(`sb3c could not compile ${path.basename(sb3)}: ${why}`);
  }
  fs.renameSync(tmp, out);
  return out;
};

export const sb3c: Runtime = {
  id: "sb3c",
  name: "sb3c",
  kind: "native",
  async setup({ offline }): Promise<SetupInfo> {
    toolchain = undefined;
    const local = process.env.SB3C_DIR;
    const dir = local ? path.resolve(local) : await install(offline);
    const cli = path.join(dir, "dist", "sb3c.js");
    if (!fs.existsSync(cli)) {
      throw new Error(`${cli} does not exist${local ? " (npm run build in SB3C_DIR)" : ""}`);
    }

    const cc = findCompiler();
    const runtime = path.join(dir, "runtime");
    const buildDir = path.join(ROOT_DIR, "build", fingerprint(cli, runtime, cc));
    const adapter = path.join(buildDir, "adapter.o");
    fs.mkdirSync(buildDir, { recursive: true });

    await run([
      cc,
      "-std=gnu11",
      "-O2", `-I${runtime}`,
      "-c", ADAPTER,
      "-o",
      adapter
  ], buildDir);

    toolchain = { cli, cc, buildDir, adapter };

    const { version } = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    return {
      version: local ? `${version}+local` : version,
      detail: { package: local ? dir : `${PACKAGE}@${version}`, cc, fps: "30" },
    };
  },
  headless: {
    command: (sb3) => ({ cmd: [compiled(sb3), "--headless"] }),
  },
  gui: {
    display: true,
    command: (sb3) => ({ cmd: [compiled(sb3)] }),
  },
};
