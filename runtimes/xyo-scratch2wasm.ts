import path from "node:path";
import { pathToFileURL } from "node:url";

const [file] = process.argv.slice(2);
const wasmDir = process.env.XYO_SCRATCH2WASM_DIR;
if (!file || !wasmDir) {
  console.error("usage: XYO_SCRATCH2WASM_DIR=<packages/wasm> bun xyo-scratch2wasm.ts <project.sb3>");
  process.exit(2);
}

process.stdout.on("error", () => process.exit(0));

const modUrl = pathToFileURL(path.join(wasmDir, "src", "index.ts")).href;
const { compileSb3, instantiate } = (await import(modUrl)) as {
  compileSb3: (bytes: Uint8Array) => unknown;
  instantiate: (compiled: unknown) => Promise<{
    greenFlag: () => void;
    step: (dtMs?: number) => void;
    getList: (name: string) => unknown[] | undefined;
    host: { threads: { alive: boolean }[] };
  }>;
};

const bytes = new Uint8Array(await Bun.file(file).arrayBuffer());
const compiled = compileSb3(bytes);
const rt = await instantiate(compiled);
rt.greenFlag();

let printed = 0;
const flush = () => {
  const list = rt.getList("output");
  if (!list) return;
  while (printed < list.length) {
    process.stdout.write(`[PROJECT] ${list[printed++]}\n`);
  }
};

const STEP_MS = 1000 / 30;
let idleSince: number | null = null;

for (;;) {
  const t0 = performance.now();
  rt.step(STEP_MS);
  flush();

  const alive = rt.host.threads.some((t) => t.alive);
  if (alive) {
    idleSince = null;
  } else {
    idleSince ??= Date.now();
    if (Date.now() - idleSince > 2000) {
      process.exit(0);
    }
  }

  const elapsed = performance.now() - t0;
  if (elapsed < STEP_MS) {
    await Bun.sleep(STEP_MS - elapsed);
  }
}
