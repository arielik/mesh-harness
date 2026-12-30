import { describe, expect, it } from "vitest";
import { baseProblem, checkRelease, decideUpdate, fetchHubVersion, manifestUrl, nodeSatisfies, packageUrl, releaseBase } from "./update.ts";

const SHA = "a".repeat(64);
const MANIFEST = { version: "0.1.52", package: "mesh-harness-0.1.52.tgz", sha256: SHA, hooksVersion: 3, extra: "dropped" };

function fakeFetch(answer: (url: string) => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return answer(String(url));
  }) as typeof fetch;
  return { f, calls };
}
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });

describe("AC-02 decideUpdate and the engines check", () => {
  it("test_AC02_decide_target", () => {
    // solo and none: no gate.
    expect(decideUpdate({ current: "0.1.50", latest: "0.1.52", mode: "solo" })).toStrictEqual({ target: "0.1.52" });
    expect(decideUpdate({ current: "0.1.50", latest: "0.1.52", mode: "none", hubVersion: "0.1.10" })).toStrictEqual({ target: "0.1.52" });
    // team: latest <= hub gives the target; an older or unknown hub holds it.
    expect(decideUpdate({ current: "0.1.50", latest: "0.1.52", mode: "team", hubVersion: "0.1.52" })).toStrictEqual({ target: "0.1.52" });
    expect(decideUpdate({ current: "0.1.50", latest: "0.1.52", mode: "team", hubVersion: "0.1.60" })).toStrictEqual({ target: "0.1.52" });
    expect(decideUpdate({ current: "0.1.50", latest: "0.1.52", mode: "team", hubVersion: "0.1.51" })).toStrictEqual({ held: "hub" });
    expect(decideUpdate({ current: "0.1.50", latest: "0.1.52", mode: "team" })).toStrictEqual({ held: "hub" });
    expect(decideUpdate({ current: "0.1.50", latest: "0.1.52", mode: "team", hubVersion: "dev" })).toStrictEqual({ held: "hub" });
    // minHub: the hub needs only that version; an older or unknown one still holds.
    const min = { current: "0.1.50", latest: "0.1.52", minHub: "0.1.49", mode: "team" } as const;
    expect(decideUpdate({ ...min, hubVersion: "0.1.49" })).toStrictEqual({ target: "0.1.52" });
    expect(decideUpdate({ ...min, hubVersion: "0.1.51" })).toStrictEqual({ target: "0.1.52" });
    expect(decideUpdate({ ...min, hubVersion: "0.1.48" })).toStrictEqual({ held: "hub" });
    expect(decideUpdate(min)).toStrictEqual({ held: "hub" });
    // a pre-release latest is never offered; a newer local build gets nothing; equal gets nothing.
    expect(decideUpdate({ current: "0.1.50", latest: "0.1.52-rc.1", mode: "solo" })).toBeUndefined();
    expect(decideUpdate({ current: "0.1.53", latest: "0.1.52", mode: "solo" })).toBeUndefined();
    expect(decideUpdate({ current: "0.1.52", latest: "0.1.52", mode: "solo" })).toBeUndefined();
    // running a pre-release of X is offered X; an unparsable version is never offered anything.
    expect(decideUpdate({ current: "0.1.52-rc.2", latest: "0.1.52", mode: "solo" })).toStrictEqual({ target: "0.1.52" });
    expect(decideUpdate({ current: "dev", latest: "0.1.52", mode: "solo" })).toBeUndefined();
    expect(decideUpdate({ current: "0.1.50", latest: "latest", mode: "solo" })).toBeUndefined();
  });

  it("test_AC02_engines", () => {
    const r = "^22.13.0 || >=24";
    expect(nodeSatisfies(r, "v22.12.0")).toBe(false);
    expect(nodeSatisfies(r, "v22.13.0")).toBe(true);
    expect(nodeSatisfies(r, "v22.13.1")).toBe(true);
    expect(nodeSatisfies(r, "v23.11.0")).toBe(false);
    expect(nodeSatisfies(r, "v24.0.0")).toBe(true);
    expect(nodeSatisfies(r, "24.22.2")).toBe(true);
    expect(nodeSatisfies(">=26", "v24.22.2")).toBe(false);
    expect(nodeSatisfies("22.13.0", "v22.13.0")).toBe(true);
    // a form it does not understand, or a version that does not parse: not checked.
    expect(nodeSatisfies("~22.13.0", "v22.13.0")).toBeUndefined();
    expect(nodeSatisfies("22.x", "v22.13.0")).toBeUndefined();
    expect(nodeSatisfies(r, "nightly")).toBeUndefined();
  });
});

describe("release source", () => {
  it("releaseBase, baseProblem and the URLs", () => {
    expect(releaseBase({})).toBe("https://github.com/arielik/mesh-harness/releases");
    expect(releaseBase({ MESH_REPO: "someone/fork" })).toBe("https://github.com/someone/fork/releases");
    expect(releaseBase({ MESH_REPO: "someone/fork", MESH_RELEASE_URL: "https://mirror.example/rel/" })).toBe("https://mirror.example/rel");
    expect(baseProblem("https://mirror.example/rel")).toBeUndefined();
    expect(baseProblem("http://127.0.0.1:8080/rel")).toBeUndefined();
    expect(baseProblem("http://localhost:8080/rel")).toBeUndefined();
    expect(baseProblem("http://[::1]:8080/rel")).toBeUndefined();
    expect(baseProblem("http://mirror.example/rel")).toMatch(/must use https/);
    expect(baseProblem("file:///tmp/rel")).toMatch(/must use https/);
    expect(baseProblem("not a url")).toMatch(/not a URL/);
    expect(manifestUrl("https://m.example/r")).toBe("https://m.example/r/latest/download/mesh-harness.json");
    expect(manifestUrl("https://m.example/r", "0.1.52")).toBe("https://m.example/r/download/v0.1.52/mesh-harness.json");
    expect(packageUrl("https://m.example/r", MANIFEST)).toBe("https://m.example/r/download/v0.1.52/mesh-harness-0.1.52.tgz");
  });

  it("checkRelease sends only the User-Agent and parses the manifest", async () => {
    const { f, calls } = fakeFetch(() => json(MANIFEST));
    const m = await checkRelease({ fetch: f, base: "https://m.example/r", version: "0.1.50" });
    expect(m).toStrictEqual({ version: "0.1.52", package: "mesh-harness-0.1.52.tgz", sha256: SHA, hooksVersion: 3 });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://m.example/r/latest/download/mesh-harness.json");
    expect(calls[0]?.init?.headers).toStrictEqual({ "user-agent": "mesh-harness/0.1.50" });
    expect(calls[0]?.init?.redirect).toBe("follow");
    expect(calls[0]?.init?.body).toBeUndefined();
    await checkRelease({ fetch: f, base: "https://m.example/r", tag: "0.1.52", version: "0.1.50" });
    expect(calls[1]?.url).toBe("https://m.example/r/download/v0.1.52/mesh-harness.json");
  });

  it("checkRelease failures name the reason", async () => {
    const base = "https://m.example/r";
    await expect(checkRelease({ fetch: fakeFetch(() => json({}, 404)).f, base, version: "1.0.0" })).rejects.toThrow(/HTTP 404/);
    await expect(checkRelease({ fetch: fakeFetch(() => new Response("<html>")).f, base, version: "1.0.0" })).rejects.toThrow(/not JSON/);
    await expect(checkRelease({ fetch: fakeFetch(() => json({ ...MANIFEST, package: "../evil.tgz" })).f, base, version: "1.0.0" })).rejects.toThrow(/not a release manifest \(package\)/);
    await expect(checkRelease({ fetch: fakeFetch(() => Promise.reject(new TypeError("fetch failed"))).f, base, version: "1.0.0" })).rejects.toThrow(/fetch failed/);
    const never = fakeFetch(() => json(MANIFEST));
    await expect(checkRelease({ fetch: never.f, base: "http://mirror.example/r", version: "1.0.0" })).rejects.toThrow(/must use https/);
    expect(never.calls).toHaveLength(0);
    // the timeout aborts the request.
    const slow = ((_u: unknown, init?: RequestInit) =>
      new Promise((_r, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)))) as typeof fetch;
    await expect(checkRelease({ fetch: slow, base, version: "1.0.0", timeoutMs: 20 })).rejects.toThrow(/timed out/);
  });

  it("fetchHubVersion reads /healthz, undefined on any failure", async () => {
    const ok = fakeFetch(() => json({ ok: true, version: "0.1.51", schema: 15 }));
    expect(await fetchHubVersion({ fetch: ok.f, hubUrl: "https://hub.example/", version: "0.1.50" })).toBe("0.1.51");
    expect(ok.calls[0]?.url).toBe("https://hub.example/healthz");
    expect(await fetchHubVersion({ fetch: fakeFetch(() => json({ ok: true })).f, hubUrl: "https://hub.example", version: "x" })).toBeUndefined();
    expect(await fetchHubVersion({ fetch: fakeFetch(() => json({}, 503)).f, hubUrl: "https://hub.example", version: "x" })).toBeUndefined();
    expect(await fetchHubVersion({ fetch: fakeFetch(() => Promise.reject(new Error("down"))).f, hubUrl: "https://hub.example", version: "x" })).toBeUndefined();
  });
});
