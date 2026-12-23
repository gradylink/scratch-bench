import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { RUNTIME_DIR } from "../paths.ts";
import { run } from "../webbundle.ts";
import type { Runtime } from "./types.ts";

const REPO = "https://github.com/shymohn99/Glaucus.git";
const VERSION = "0.3.1";
const COMMIT = "4767e5ca062d17efc6f7265dcf4565caf2443f4c";
const CACHE = path.join(RUNTIME_DIR, "glaucus");
const SOURCE = path.join(CACHE, COMMIT);
const ENTRY = "glaucus.cjs";

function verifyCheckout(dir: string) {
  const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
  if (head !== COMMIT) throw new Error(`Glaucus v${VERSION} expected ${COMMIT}, found ${head}`);
  if (!fs.existsSync(path.join(dir, ENTRY))) throw new Error(`Missing Glaucus entry point in ${dir}`);
  execFileSync("git", ["diff", "--quiet", "HEAD", "--"], { cwd: dir });
}

export const glaucus: Runtime = {
  id: "glaucus",
  name: "Glaucus",
  kind: "node",
  async setup({ offline }) {
    if (!fs.existsSync(SOURCE)) {
      if (offline) throw new Error("no cached Glaucus release; run without --offline once");
      fs.mkdirSync(CACHE, { recursive: true });
      const stage = fs.mkdtempSync(path.join(CACHE, ".install-"));
      try {
        await run(["git", "clone", "--quiet", "--depth", "1", "--branch", `v${VERSION}`, REPO, stage], CACHE);
        verifyCheckout(stage);
        try {
          fs.renameSync(stage, SOURCE);
        } catch (error) {
          // A concurrent setup may already have installed the same pinned release.
          if (!fs.existsSync(SOURCE)) throw error;
        }
      } finally {
        fs.rmSync(stage, { recursive: true, force: true });
      }
    }
    verifyCheckout(SOURCE);
    return { version: VERSION, detail: { commit: COMMIT, repo: REPO } };
  },
  headless: {
    command(sb3) {
      return {
        cmd: ["node", path.join(SOURCE, ENTRY), sb3, "--print-list", "output", "--fps", "30"],
        projectLine: /^(.*)$/,
      };
    },
  },
};
