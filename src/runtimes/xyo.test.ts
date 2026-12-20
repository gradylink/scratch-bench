import { afterEach, describe, expect, test } from "bun:test";
import { fetchRelease, type ReleaseEntry, selectRelease } from "./xyo.ts";

const ARCHIVE = "xyo-linux-x86_64.tar.gz";

const releaseWithAssets = (
  tag: string,
  extra: Partial<ReleaseEntry> = {},
): ReleaseEntry => ({
  tag_name: tag,
  draft: false,
  prerelease: false,
  assets: [
    { name: ARCHIVE, browser_download_url: `https://example.invalid/${tag}/${ARCHIVE}` },
    { name: "SHA256SUMS.txt", browser_download_url: `https://example.invalid/${tag}/SHA256SUMS.txt` },
  ],
  ...extra,
});

describe("selectRelease", () => {
  test("skips unrelated monorepo package releases and picks the latest xyo-cpp release", () => {
    const releases: ReleaseEntry[] = [
      { tag_name: "xyo-plus@0.0.1", draft: false, prerelease: false, assets: [] },
      { tag_name: "xyo-optimizer@0.0.1", draft: false, prerelease: false, assets: [] },
      { tag_name: "xyo-fmt@0.0.1", draft: false, prerelease: false, assets: [] },
      releaseWithAssets("v1.3.8"),
      releaseWithAssets("v1.3.7"),
    ];
    const selected = selectRelease(releases, ARCHIVE);
    expect(selected?.version).toBe("v1.3.8");
    expect(selected?.archive.name).toBe(ARCHIVE);
    expect(selected?.sums.name).toBe("SHA256SUMS.txt");
  });

  test("skips drafts and prereleases in a release list", () => {
    const releases: ReleaseEntry[] = [
      releaseWithAssets("v1.4.0-draft", { draft: true }),
      releaseWithAssets("v1.4.0-rc.1", { prerelease: true }),
      {
        tag_name: "web-assets",
        draft: false,
        prerelease: true,
        assets: [{ name: "llvm-assets.tar.gz", browser_download_url: "https://example.invalid/llvm" }],
      },
      releaseWithAssets("v1.3.8"),
    ];
    expect(selectRelease(releases, ARCHIVE)?.version).toBe("v1.3.8");
  });

  test("accepts a single release object for explicit XYO_RELEASE_API overrides", () => {
    const single = releaseWithAssets("v1.3.7", { prerelease: true });
    expect(selectRelease(single, ARCHIVE)?.version).toBe("v1.3.7");
  });

  test("returns null when no release has both archive and SHA256SUMS.txt", () => {
    const releases: ReleaseEntry[] = [
      { tag_name: "xyo-fmt@0.0.1", assets: [] },
      {
        tag_name: "v1.3.9",
        assets: [{ name: ARCHIVE, browser_download_url: "https://example.invalid/a" }],
      },
    ];
    expect(selectRelease(releases, ARCHIVE)).toBeNull();
  });
});

describe("fetchRelease", () => {
  const servers: ReturnType<typeof Bun.serve>[] = [];
  afterEach(() => {
    for (const s of servers.splice(0)) s.stop(true);
  });

  test("follows Link rel=next pagination when earlier pages only contain other monorepo releases", async () => {
    const server = Bun.serve({
      port: 0,
      fetch(req) {
        const url = new URL(req.url);
        const page = url.searchParams.get("page") ?? "1";
        if (page === "1") {
          const next = `${url.origin}/releases?page=2`;
          return new Response(
            JSON.stringify([
              { tag_name: "xyo-plus@0.0.2", draft: false, prerelease: false, assets: [] },
              { tag_name: "xyo-fmt@0.0.2", draft: false, prerelease: false, assets: [] },
            ]),
            {
              headers: {
                "content-type": "application/json",
                link: `<${next}>; rel="next", <${url.origin}/releases?page=2>; rel="last"`,
              },
            },
          );
        }
        return Response.json([releaseWithAssets("v1.3.8")]);
      },
    });
    servers.push(server);

    const result = await fetchRelease(`${server.url}releases?page=1`, ARCHIVE);
    expect(result.version).toBe("v1.3.8");
  });

  test("throws when no matching release exists across pages", async () => {
    const server = Bun.serve({
      port: 0,
      fetch() {
        return Response.json([
          { tag_name: "xyo-optimizer@0.0.1", draft: false, prerelease: false, assets: [] },
        ]);
      },
    });
    servers.push(server);

    await expect(
      fetchRelease(`${server.url}releases`, ARCHIVE),
    ).rejects.toThrow(`latest xyo-cpp release is missing ${ARCHIVE} or SHA256SUMS.txt`);
  });
});
