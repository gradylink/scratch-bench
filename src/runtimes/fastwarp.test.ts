import { expect, test } from "bun:test";
import { selectRelease } from "./fastwarp.ts";

const asset = (name: string) => ({ name, browser_download_url: `https://example.invalid/${name}` });
const engine = (tag_name: string, names = ["a.tar.gz", "SHA256SUMS.txt"], draft = false) => ({ tag_name, draft, assets: names.map(asset) });

test("takes the newest engine release that has the archive and its checksums", () => {
  const releases = [
    engine("v0.2.0"),
    engine("engine-4", undefined, true),
    engine("engine-3", ["a.tar.gz"]),
    engine("engine-2"),
    engine("engine-1"),
  ];
  expect(selectRelease(releases, "a.tar.gz")?.tag).toBe("engine-2");
  expect(selectRelease(releases, "b.tar.gz")).toBeNull();
});
