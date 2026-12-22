import fs from "node:fs";
import path from "node:path";
import { ADAPTERS, RUNTIME_DIR } from "../paths.ts";
import type { Runtime, SetupInfo } from "./types.ts";

const REPO = process.env.XYO_SCRATCH2WASM_REPO ??
  "https://github.com/spriteone-dev/xyo-cpp.git";
const CLONE_DIR = path.join(RUNTIME_DIR, "xyo-scratch2wasm");

const spawnChecked = async (
  cmd: string[],
  cwd?: string,
): Promise<{ out: string; err: string }> => {
  const proc = Bun.spawn(cmd, {
    cwd,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  const code = await proc.exited;
  if (code !== 0) {
    throw new Error(
      `${cmd.join(" ")} failed (${code}):\n${
        (err || out).trim().split("\n").slice(-15).join("\n")
      }`,
    );
  }
  return { out, err };
};

let resolvedWasmDir: string | null = null;

export const xyoScratch2wasm: Runtime = {
  id: "xyo-scratch2wasm",
  name: "xyo-scratch2wasm",
  kind: "node",
  setup: async (opts): Promise<SetupInfo> => {
    const localDir = process.env.XYO_SCRATCH2WASM_DIR;
    if (localDir) {
      resolvedWasmDir = path.resolve(localDir);
      if (!fs.existsSync(path.join(resolvedWasmDir, "src", "index.ts"))) {
        throw new Error(
          `XYO_SCRATCH2WASM_DIR does not contain src/index.ts: ${resolvedWasmDir}`,
        );
      }
      let commit = "local";
      try {
        const { out } = await spawnChecked(
          ["git", "rev-parse", "--short", "HEAD"],
          resolvedWasmDir,
        );
        commit = out.trim() || "local";
      } catch {
        // ignore if not a git checkout
      }
      return {
        version: `local+${commit}`,
        detail: { dir: resolvedWasmDir },
      };
    }

    fs.mkdirSync(RUNTIME_DIR, { recursive: true });
    if (!fs.existsSync(path.join(CLONE_DIR, ".git"))) {
      if (opts.offline) {
        throw new Error(
          `xyo-scratch2wasm not cloned at ${CLONE_DIR} and --offline is set (or set XYO_SCRATCH2WASM_DIR)`,
        );
      }
      await spawnChecked(["git", "clone", "--depth", "1", REPO, CLONE_DIR]);
    } else if (!opts.offline) {
      await spawnChecked(["git", "pull", "--ff-only"], CLONE_DIR);
    }

    const wasmDir = path.join(CLONE_DIR, "packages", "wasm");
    if (!fs.existsSync(path.join(wasmDir, "node_modules"))) {
      await spawnChecked(["bun", "install", "--frozen-lockfile"], wasmDir);
    }
    resolvedWasmDir = wasmDir;

    const { out } = await spawnChecked(
      ["git", "rev-parse", "--short", "HEAD"],
      CLONE_DIR,
    );
    const commit = out.trim() || "unknown";
    return {
      version: `0.1.0+${commit}`,
      detail: { commit, repo: REPO },
    };
  },
  headless: {
    command: (sb3) => {
      if (!resolvedWasmDir) {
        throw new Error("xyo-scratch2wasm setup() must run before command()");
      }
      return {
        cmd: [process.execPath, path.join(ADAPTERS, "xyo-scratch2wasm.ts"), sb3],
        env: { XYO_SCRATCH2WASM_DIR: resolvedWasmDir },
      };
    },
  },
};
