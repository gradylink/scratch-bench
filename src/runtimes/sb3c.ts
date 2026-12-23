import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ADAPTERS, RUNTIME_DIR } from "../paths.ts";
import { run } from "../webbundle.ts";
import type { Runtime, SetupInfo } from "./types.ts";

const REPO = "https://github.com/LordCat0/sb3c.git";
const ROOT_DIR = path.join(RUNTIME_DIR, "sb3c");
const OUTPUT_SHIM = path.join(ADAPTERS, "sb3c", "output.c");

let ready: { compiler: string; shim: string; key: string } | undefined;

const headOf = (dir: string): string => {
  const r = Bun.spawnSync(["git", "rev-parse", "HEAD"], {
    cwd: dir,
    stdout: "pipe",
    stderr: "pipe",
  });
  if (r.exitCode !== 0) throw new Error(`cannot read sb3c's commit: ${r.stderr}`);
  return r.stdout.toString().trim();
};

const source = async (offline: boolean): Promise<string> => {
  const dir = path.join(ROOT_DIR, "src");
  if (!fs.existsSync(path.join(dir, ".git"))) {
    if (offline) {
      throw new Error("no cached sb3c clone; run without --offline once");
    }
    fs.mkdirSync(ROOT_DIR, { recursive: true });
    await run(["git", "clone", "--quiet", "--depth", "1", REPO, dir], ROOT_DIR);
  } else if (!offline) {
    await run(["git", "fetch", "--quiet", "--depth", "1", "origin", "HEAD"], dir);
    await run(["git", "checkout", "--quiet", "--detach", "FETCH_HEAD"], dir);
  }
  return dir;
};

/**
 * Compiles the project to a native executable, once per project and sb3c version, and returns it. This runs before
 * the measured process starts, so compile time is not counted.
 */
const compiled = (sb3: string): string => {
  if (!ready) throw new Error("sb3c was not set up");
  const { compiler, shim, key } = ready;
  const name = createHash("sha1").update(fs.readFileSync(sb3)).update(key)
    .digest("hex").slice(0, 12);
  const dir = path.join(ROOT_DIR, "compiled");
  const out = path.join(dir, name);
  if (fs.existsSync(out)) return out;
  fs.mkdirSync(dir, { recursive: true });
  // Parallel runs may compile the same project; each writes its own file and the rename settles it.
  const tmp = `${out}.${process.pid}.${Math.random().toString(36).slice(2)}`;
  const r = Bun.spawnSync([
    "node",
    compiler,
    sb3,
    "-o",
    tmp,
    `--cflag=${shim}`,
    "--cflag=-Wl,--wrap=sb_render_frame",
  ], {
    env: { ...process.env, SB3C_CACHE: path.join(ROOT_DIR, "objects") },
    stdout: "pipe",
    stderr: "pipe",
  });
  if (r.exitCode !== 0 || !fs.existsSync(tmp)) {
    fs.rmSync(tmp, { force: true });
    const lines = `${r.stderr}\n${r.stdout}`.split("\n")
      .filter((l) => l.trim() && !/^\s*warning:/.test(l));
    const errors = lines.filter((l) => /\berror:/.test(l))
      .map((l) => l.replace(/^\S*\/(project\.c:)/, "$1"));
    const why = (errors.length ? errors : lines.slice(-6)).slice(0, 3).join(" | ");
    throw new Error(
      `sb3c could not compile the project: ${
        why || (r.signalCode ? `stopped by ${r.signalCode}` : `exit code ${r.exitCode}`)
      }`,
    );
  }
  fs.renameSync(tmp, out);
  return out;
};

export const sb3c: Runtime = {
  id: "sb3c",
  name: "sb3c",
  kind: "native",
  async setup({ offline }): Promise<SetupInfo> {
    ready = undefined;
    const own = process.env.SB3C_DIR && path.resolve(process.env.SB3C_DIR);
    const dir = own || await source(offline);
    const commit = headOf(dir);
    const compiler = path.join(dir, "dist", "sb3c.js");
    const stamp = path.join(ROOT_DIR, "built-commit");
    const built = fs.existsSync(compiler) &&
      (own || (fs.existsSync(stamp) && fs.readFileSync(stamp, "utf8") === commit));
    if (!built) {
      if (!own || !fs.existsSync(path.join(dir, "node_modules"))) {
        await run([
          "npm", "ci", "--include=dev", "--ignore-scripts", "--no-audit", "--no-fund",
          ...(offline ? ["--offline"] : []),
        ], dir);
      }
      await run(["npm", "run", "build"], dir);
      fs.mkdirSync(ROOT_DIR, { recursive: true });
      if (!own) fs.writeFileSync(stamp, commit);
    }

    // Every build of a suite gets its own executable (up to 13 MB), so drop the ones from past runs.
    const programs = path.join(ROOT_DIR, "compiled");
    for (const name of fs.existsSync(programs) ? fs.readdirSync(programs) : []) {
      const file = path.join(programs, name);
      if (Date.now() - fs.statSync(file).mtimeMs > 86_400_000) fs.rmSync(file, { force: true });
    }

    // sb3c links whatever object files it is handed, so the shim is built against this version's headers.
    fs.mkdirSync(ROOT_DIR, { recursive: true });
    const shim = path.join(ROOT_DIR, "output.o");
    await run([
      process.env.SB3C_CC ?? process.env.CC ?? "gcc",
      "-std=gnu11", "-O2", `-I${path.join(dir, "runtime")}`, "-c", OUTPUT_SHIM, "-o", shim,
    ], ROOT_DIR);

    // sb3c compiles its C runtime into every program, so a change to that is a new program too.
    const sources = createHash("sha1").update(fs.readFileSync(compiler))
      .update(fs.readFileSync(OUTPUT_SHIM));
    const runtime = path.join(dir, "runtime");
    for (const f of (fs.readdirSync(runtime, { recursive: true }) as string[]).sort()) {
      if (/\.[ch]$/.test(f)) sources.update(f).update(fs.readFileSync(path.join(runtime, f)));
    }

    const { version } = await Bun.file(path.join(dir, "package.json")).json();
    ready = { compiler, shim, key: sources.digest("hex") };
    return {
      version: `${version}+${commit.slice(0, 7)}`,
      detail: { commit, repo: own ? dir : REPO },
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
