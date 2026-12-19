import { describe, expect, it } from "vitest";
import { compileCacheDir, fetchNeedsCa, meshCacheDir, trustSystemCaOnFirstRemoteFetch } from "./startup.ts";

describe("cache folder and compile cache (RL-59 WP2)", () => {
  it("MESH_CACHE_DIR, else XDG_CACHE_HOME/mesh, else ~/.cache/mesh", () => {
    expect(meshCacheDir({ MESH_CACHE_DIR: "/c" }, "/h")).toBe("/c");
    expect(meshCacheDir({ XDG_CACHE_HOME: "/x" }, "/h")).toBe("/x/mesh");
    expect(meshCacheDir({}, "/h")).toBe("/h/.cache/mesh");
  });

  it("the compile cache is off when asked, or when Node already has one", () => {
    expect(compileCacheDir({}, "/h")).toBe("/h/.cache/mesh/compile-cache");
    expect(compileCacheDir({ MESH_COMPILE_CACHE: "off" }, "/h")).toBeUndefined();
    expect(compileCacheDir({ NODE_DISABLE_COMPILE_CACHE: "1" }, "/h")).toBeUndefined();
    expect(compileCacheDir({ NODE_COMPILE_CACHE: "/n" }, "/h")).toBeUndefined();
  });
});

describe("system CA merge on the first remote https fetch (RL-59 WP2)", () => {
  it("only https to a host other than loopback checks a certificate", () => {
    expect(fetchNeedsCa("http://127.0.0.1:7777/local/sessions")).toBe(false);
    expect(fetchNeedsCa("https://localhost:7700/x")).toBe(false);
    expect(fetchNeedsCa("https://127.0.0.1/x")).toBe(false);
    expect(fetchNeedsCa("https://[::1]:7700/x")).toBe(false);
    expect(fetchNeedsCa("http://hub.example/x")).toBe(false);
    expect(fetchNeedsCa("https://hub.example/x")).toBe(true);
    expect(fetchNeedsCa(new URL("https://hub.example/x"))).toBe(true);
    expect(fetchNeedsCa({ url: "https://hub.example/x" })).toBe(true);
    expect(fetchNeedsCa("not a url")).toBe(true);
  });

  it("merges once, before the first remote fetch, never for local ones", async () => {
    const calls: string[] = [];
    let trusted = 0;
    const g = { fetch: (async (input: unknown) => {
      calls.push(`${String(input)} trusted=${trusted}`);
      return new Response("ok");
    }) as typeof fetch };
    trustSystemCaOnFirstRemoteFetch(() => void trusted++, g);
    await g.fetch("http://127.0.0.1:1/local");
    expect(trusted).toBe(0);
    await g.fetch("https://hub.example/a");
    await g.fetch("https://hub.example/b");
    expect(trusted).toBe(1);
    expect(calls).toEqual(["http://127.0.0.1:1/local trusted=0", "https://hub.example/a trusted=1", "https://hub.example/b trusted=1"]);
  });

  it("a merge that throws still lets the fetch run", async () => {
    const g = { fetch: (async () => new Response("ok")) as typeof fetch };
    trustSystemCaOnFirstRemoteFetch(() => {
      throw new Error("no store");
    }, g);
    expect(await (await g.fetch("https://hub.example/")).text()).toBe("ok");
  });

  it("does not read the global fetch until it is called", () => {
    let reads = 0;
    const g = {} as { fetch: typeof fetch };
    Object.defineProperty(g, "fetch", { configurable: true, enumerable: true, get: () => (reads++, (async () => new Response("")) as typeof fetch) });
    trustSystemCaOnFirstRemoteFetch(() => undefined, g);
    expect(reads).toBe(0);
  });
});
