import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { HUB_API, hubOpenApi, jsonSchemas, MESH_SKILL } from "../src/protocol/index.ts";
import { createApp } from "../src/hub/app.ts";
import type { HubService } from "../src/hub/index.ts";
import { HubStore } from "../src/store/index.ts";

describe("published JSON Schemas", () => {
  it("match the protocol (run `pnpm schemas` after changing src/protocol)", () => {
    for (const [name, schema] of Object.entries(jsonSchemas())) {
      const committed = readFileSync(join(import.meta.dirname, "..", "schemas", `${name}.json`), "utf8");
      expect(`${JSON.stringify(schema, null, 2)}\n`, `schemas/${name}.json is out of date: run pnpm schemas`).toBe(committed);
    }
  });
});

describe("hub API document", () => {
  it("is up to date (run `pnpm schemas`)", () => {
    const committed = readFileSync(join(import.meta.dirname, "..", "schemas", "hub-api.openapi.json"), "utf8");
    expect(`${JSON.stringify(hubOpenApi(), null, 2)}\n`).toBe(committed);
  });

  it("lists exactly the routes the hub serves, with the same rule", () => {
    const svc = { config: { url: "http://127.0.0.1:1" } } as unknown as HubService;
    const served = createApp(svc).routes.map((r) => `${r.method} ${r.path} ${r.rule}`).sort();
    const documented = HUB_API.map((r) => `${r.method} ${r.path} ${r.rule}`).sort();
    expect(documented).toEqual(served);
  });

  it("is a valid-looking OpenAPI 3.1 document", () => {
    const doc = hubOpenApi() as { openapi: string; paths: Record<string, Record<string, { operationId: string }>> };
    expect(doc.openapi).toBe("3.1.0");
    const ids = Object.values(doc.paths).flatMap((ops) => Object.values(ops).map((o) => o.operationId));
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("skills/mesh/SKILL.md", () => {
  it("matches the skill mesh setup installs (run `pnpm schemas`)", () => {
    expect(readFileSync(join(import.meta.dirname, "..", "skills", "mesh", "SKILL.md"), "utf8")).toBe(MESH_SKILL);
  });
});

// MM-1 (AC-24, AC-25, AC-26).
const ROOT = join(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

describe("AC-24 OpenAPI and route table", () => {
  type Op = { summary?: string; description?: string; operationId: string };
  const doc = () => hubOpenApi() as { paths: Record<string, Record<string, Op>> };

  it("test_AC24_openapi_up_to_date", () => {
    expect(`${JSON.stringify(hubOpenApi(), null, 2)}\n`).toBe(read("schemas/hub-api.openapi.json"));
    const committed = JSON.parse(read("schemas/hub-api.openapi.json")) as { paths: Record<string, unknown> };
    expect(Object.keys(committed.paths)).toContain("/v1/fleet");
    expect(Object.keys(committed.paths)).toContain("/v1/machines/{id}/name");
  });

  it("test_AC24_openapi_lists_fleet", () => {
    const op = doc().paths["/v1/fleet"]?.get;
    expect(op).toBeDefined();
    expect(JSON.stringify(op)).toContain("live:read");
  });

  it("test_AC24_openapi_lists_name", () => {
    expect(doc().paths["/v1/machines/{id}/name"]?.post).toBeDefined();
  });

  it("test_AC24_route_table_method_path_rule_scope", () => {
    const svc = { config: { url: "http://127.0.0.1:1" } } as unknown as HubService;
    const served = createApp(svc).routes.map((r) => `${r.method} ${r.path} ${r.rule} ${r.scope ?? "-"}`).sort();
    const documented = HUB_API.map((r) => `${r.method} ${r.path} ${r.rule} ${r.scope ?? "-"}`).sort();
    // Positive control: the pre-existing live route is in the table.
    expect(documented).toContain("GET /v1/live member live:read");
    expect(documented).toContain("GET /v1/fleet member live:read");
    expect(documented).toContain("POST /v1/machines/:id/name member -");
    expect(documented).toEqual(served);
  });
});

describe("AC-25 docs and skill", () => {
  it("test_AC25_skill_mentions_fleet", () => {
    expect(MESH_SKILL.length).toBeGreaterThan(0);
    expect(MESH_SKILL).toContain("mesh_fleet");
    expect(MESH_SKILL).toContain("mesh machines");
  });

  it("test_AC25_skill_file_equal", () => {
    const file = read("skills/mesh/SKILL.md");
    expect(file).toContain("mesh_fleet");
    expect(file).toBe(MESH_SKILL);
  });

  it("test_AC25_install_guide_levels", () => {
    const install = read("docs/guide/install.md");
    expect(install.length).toBeGreaterThan(0);
    for (const t of ["`steps`", "`me`", "`all`", "--share-sessions me"]) expect(install).toContain(t);
    expect(install).toMatch(/`me`[^\n]*default[^\n]*new setups|default[^\n]*new setups[^\n]*`me`/);
  });

  it("test_AC25_concepts_howto", () => {
    const concepts = read("docs/guide/concepts.md");
    const howto = read("docs/guide/howto.md");
    expect(concepts.length).toBeGreaterThan(0);
    expect(howto.length).toBeGreaterThan(0);
    expect(concepts).toContain("mesh machines");
    expect(howto).toContain("mesh machines");
    for (const t of ["See all your machines", "mesh machine name", "workspaceRoots", "Mine"]) expect(howto).toContain(t);
  });

  it("test_AC25_plan_routes", () => {
    const plan = read("docs/plan/implementation-plan.md");
    expect(plan.length).toBeGreaterThan(0);
    expect(plan).toContain("GET /v1/fleet");
    expect(plan).toContain("POST /v1/machines/:id/name");
  });

  it("test_AC25_events_doc", () => {
    const events = read("docs/events.md");
    expect(events.length).toBeGreaterThan(0);
    expect(events).toContain("machine.named");
  });
});

// MM-2 (AC-20, AC-21, AC-22). The MM-1 version pin (AC-26, 0.1.9) is superseded by AC-22.

describe("AC-20 OpenAPI and route table (labels)", () => {
  type Op = { tags?: string[]; requestBody?: unknown; operationId: string };
  const doc = () => hubOpenApi() as { paths: Record<string, Record<string, Op>> };

  it("test_AC20_openapi_fresh", () => {
    expect(`${JSON.stringify(hubOpenApi(), null, 2)}\n`).toBe(read("schemas/hub-api.openapi.json"));
    const committed = JSON.parse(read("schemas/hub-api.openapi.json")) as { paths: Record<string, unknown> };
    expect(Object.keys(committed.paths)).toContain("/v1/machines/{id}/labels");
  });

  it("test_AC20_openapi_lists_labels_route", () => {
    const op = doc().paths["/v1/machines/{id}/labels"]?.post;
    expect(op).toBeDefined();
    expect(op?.tags).toContain("daemon");
    expect(op?.requestBody).toBeDefined();
    expect(JSON.stringify(op?.requestBody)).toMatch(/labels/);
    expect(JSON.stringify(op?.requestBody)).toMatch(/add/);
    expect(JSON.stringify(op?.requestBody)).toMatch(/remove/);
  });

  it("test_AC20_HUB_API_matches_app", () => {
    const svc = { config: { url: "http://127.0.0.1:1" } } as unknown as HubService;
    const served = createApp(svc).routes.map((r) => `${r.method} ${r.path} ${r.rule} ${r.scope ?? "-"}`).sort();
    const documented = HUB_API.map((r) => `${r.method} ${r.path} ${r.rule} ${r.scope ?? "-"}`).sort();
    expect(documented).toContain("POST /v1/machines/:id/name member -");
    expect(documented).toContain("POST /v1/machines/:id/labels member -");
    expect(HUB_API.find((r) => r.method === "POST" && r.path === "/v1/machines/:id/labels")?.tag).toBe("daemon");
    expect(documented).toEqual(served);
  });
});

describe("AC-21 docs and skill (labels)", () => {
  it("test_AC21_skill_mentions_labels", () => {
    for (const t of ["mesh label", ".mesh/agent.yaml", "mesh machines --label"]) expect(MESH_SKILL).toContain(t);
  });

  it("test_AC21_skill_file_equals", () => {
    const file = read("skills/mesh/SKILL.md");
    expect(file).toContain("mesh label");
    expect(file).toBe(MESH_SKILL);
  });

  it("test_AC21_docs_mention", () => {
    const concepts = read("docs/guide/concepts.md");
    // concepts.md is a glossary: a "Labels" heading or a bold "**Label.**" entry.
    expect(concepts).toMatch(/^#+ .*Labels|^\*\*Labels?\.\*\*/m);
    expect(concepts).toContain(".mesh/agent.yaml");
    expect(concepts).toContain("not a topic");
    const howto = read("docs/guide/howto.md");
    for (const t of ["Label sessions and machines", ".mesh/agent.yaml", "mesh run", "--label", "mesh label", "mesh machine label", "mesh machines --label"]) expect(howto).toContain(t);
    const install = read("docs/guide/install.md");
    const hubSees = install.slice(install.indexOf("What the hub sees"));
    expect(install).toContain("What the hub sees");
    expect(hubSees).toMatch(/label/i);
    expect(read("docs/plan/implementation-plan.md")).toContain("POST /v1/machines/:id/labels");
    expect(read("docs/events.md")).toContain("machine.labelled");
  });
});

describe("AC-22 version and placement", () => {
  // The MM-2 version pin (0.1.10) is superseded by MM-3 AC-34 (test_AC34_version below).

  it("test_AC22_placement", async () => {
    const protocol = (await import("../src/protocol/index.ts")) as Record<string, unknown>;
    for (const name of ["parseLabels", "Label", "LABEL_RULE", "MAX_LABELS"]) expect(protocol[name], name).toBeDefined();
    const core = (await import("../src/core/index.ts")) as Record<string, unknown>;
    expect(typeof core.filterFleet).toBe("function");
    // Where `.mesh/agent.yaml` is read (src/daemon) is left to review and `pnpm boundaries`:
    // these tests do not assert on source text.
  });
});

// MM-3 (AC-33, AC-34).
const RL21_SCOPED = new Set(["/v1/steps/:id/assign", "/v1/steps/:id/suggest"]);
const MM3_ROUTES: [string, string, string][] = [
  ["POST", "/v1/steps/:id/assign", "steps"],
  ["POST", "/v1/steps/:id/accept", "steps"],
  ["POST", "/v1/steps/:id/decline", "steps"],
  ["POST", "/v1/steps/:id/withdraw", "steps"],
  ["POST", "/v1/goals/:id/assign", "goals"],
  ["POST", "/v1/goals/:id/withdraw", "goals"],
  ["GET", "/v1/offers", "steps"],
];

describe("AC-33 OpenAPI, route table, docs and skill (offers)", () => {
  type Op = { tags?: string[]; operationId: string };
  const openApiPath = (p: string) => p.replace(/:id/g, "{id}");

  it("test_AC33_openapi_current", () => {
    expect(`${JSON.stringify(hubOpenApi(), null, 2)}\n`).toBe(read("schemas/hub-api.openapi.json"));
  });

  it("test_AC33_openapi_routes", () => {
    const committed = JSON.parse(read("schemas/hub-api.openapi.json")) as { paths: Record<string, Record<string, Op>> };
    // Positive control: an MM-2 route is there.
    expect(committed.paths["/v1/machines/{id}/labels"]?.post).toBeDefined();
    for (const [method, path] of MM3_ROUTES) expect(committed.paths[openApiPath(path)]?.[method.toLowerCase()], `${method} ${path}`).toBeDefined();
  });

  it("test_AC33_hub_api_matches_app", () => {
    const svc = { config: { url: "http://127.0.0.1:1" } } as unknown as HubService;
    const served = createApp(svc).routes.map((r) => `${r.method} ${r.path} ${r.rule} ${r.scope ?? "-"}`).sort();
    const documented = HUB_API.map((r) => `${r.method} ${r.path} ${r.rule} ${r.scope ?? "-"}`).sort();
    for (const [method, path, tag] of MM3_ROUTES) {
      // RL-21: the step assign and suggest routes carry the scope steps:assign.
      expect(documented, `${method} ${path}`).toContain(`${method} ${path} member ${RL21_SCOPED.has(path) ? "steps:assign" : "-"}`);
      expect(HUB_API.find((r) => r.method === method && r.path === path)?.tag, `${method} ${path}`).toBe(tag);
    }
    expect(documented).toEqual(served);
  });

  it("test_AC33_docs_mention", () => {
    const concepts = read("docs/guide/concepts.md");
    expect(concepts).toContain("Offers and accept policy");
    for (const t of ["offer_expiry", "--stick", "assignments"]) expect(concepts, t).toContain(t);
    const howto = read("docs/guide/howto.md");
    for (const t of ["Hand work to another machine", "mesh assign", "mesh offers", "mesh accept", "mesh decline", "mesh withdraw", "mesh session accept", "shareSessions: steps"]) expect(howto, t).toContain(t);
    const install = read("docs/guide/install.md");
    for (const t of ["accept", "assignments"]) expect(install, t).toContain(t);
    const plan = read("docs/plan/implementation-plan.md");
    const s56 = plan.slice(plan.indexOf("### 5.6"), plan.indexOf("\n### ", plan.indexOf("### 5.6") + 1));
    expect(s56).toContain("POST /v1/machines/:id/labels");
    for (const [method, path] of MM3_ROUTES) expect(s56, `${method} ${path}`).toContain(`${method} ${path}`);
    const events = read("docs/events.md");
    for (const e of ["step.offered", "step.accepted", "step.declined", "step.offer_expired", "step.offer_withdrawn"]) expect(events, e).toContain(`\`${e}\``);
  });

  it("test_AC33_skill", () => {
    for (const t of ["mesh_assign", "mesh_offers", "mesh_accept"]) expect(MESH_SKILL, t).toContain(t);
    expect(read("skills/mesh/SKILL.md")).toBe(MESH_SKILL);
  });
});

describe("AC-34 version and placement", () => {
  // The package version is pinned by RL-1 AC-34 below (the only test that asserts it, per the RL-1 spec).

  it("test_AC34_placement", async () => {
    const core = (await import("../src/core/index.ts")) as Record<string, unknown>;
    for (const name of ["acceptMatches", "pickSession", "offerText", "offerLine"]) expect(typeof core[name], name).toBe("function");
    const protocol = (await import("../src/protocol/index.ts")) as Record<string, unknown>;
    for (const name of ["parseAccept", "AcceptRule", "AcceptPolicy", "ACCEPT_RULE_TEXT", "OfferState", "StepOffer"]) expect(protocol[name], name).toBeDefined();
    // Positive control: an MM-2 export is found the same way.
    expect(protocol.parseLabels).toBeDefined();
  });
});

// MM-4 (AC-17, AC-18).
const MM4_ROUTES: [string, string, string][] = [
  ["GET", "/v1/steps/:id/suggest", "steps"],
  ["GET", "/v1/goals/:id/suggest", "goals"],
];

describe("AC-17 OpenAPI and route table (suggest)", () => {
  type Param = { name: string; in: string };
  type Prop = { type?: string; maxLength?: number; minLength?: number };
  type Op = { tags?: string[]; parameters?: Param[]; requestBody?: { content: Record<string, { schema: { properties?: Record<string, Prop> } }> } };
  const committed = () => JSON.parse(read("schemas/hub-api.openapi.json")) as { paths: Record<string, Record<string, Op>> };
  const openApiPath = (p: string) => p.replace(/:id/g, "{id}");

  it("test_AC17_openapi_fresh", () => {
    expect(`${JSON.stringify(hubOpenApi(), null, 2)}\n`).toBe(read("schemas/hub-api.openapi.json"));
  });

  it("test_AC17_suggest_paths", () => {
    const doc = committed();
    // Positive control: an MM-3 route is there.
    expect(doc.paths["/v1/steps/{id}/assign"]?.post).toBeDefined();
    for (const [method, path, tag] of MM4_ROUTES) {
      const op = doc.paths[openApiPath(path)]?.[method.toLowerCase()];
      expect(op, `${method} ${path}`).toBeDefined();
      expect(op?.tags, `${method} ${path}`).toContain(tag);
      const query = (op?.parameters ?? []).filter((p) => p.in === "query").map((p) => p.name);
      expect(query, `${method} ${path}`).toEqual(expect.arrayContaining(["team", "any"]));
    }
  });

  it("test_AC17_message_to", () => {
    const op = committed().paths["/v1/messages"]?.post;
    const props: Record<string, Prop> = op?.requestBody?.content["application/json"]?.schema.properties ?? {};
    // Positive control: the existing field is there.
    expect(props.toSid?.type).toBe("string");
    expect(props.to?.type).toBe("string");
    expect(props.to?.maxLength).toBe(200);
    expect(props.to?.minLength).toBe(1);
  });

  it("test_AC17_hub_api_matches_app", () => {
    const svc = { config: { url: "http://127.0.0.1:1" } } as unknown as HubService;
    const served = createApp(svc).routes.map((r) => `${r.method} ${r.path} ${r.rule} ${r.scope ?? "-"}`).sort();
    const documented = HUB_API.map((r) => `${r.method} ${r.path} ${r.rule} ${r.scope ?? "-"}`).sort();
    for (const [method, path, tag] of MM4_ROUTES) {
      // RL-21: the step assign and suggest routes carry the scope steps:assign.
      expect(documented, `${method} ${path}`).toContain(`${method} ${path} member ${RL21_SCOPED.has(path) ? "steps:assign" : "-"}`);
      expect(HUB_API.find((r) => r.method === method && r.path === path)?.tag, `${method} ${path}`).toBe(tag);
    }
    expect(documented).toEqual(served);
  });
});

describe("AC-18 docs and skill (suggest)", () => {
  it("test_AC18_skill_equals_file", () => {
    expect(read("skills/mesh/SKILL.md")).toBe(MESH_SKILL);
  });

  it("test_AC18_skill_rows", () => {
    // Positive control: an MM-3 row is there.
    expect(MESH_SKILL).toContain("mesh_assign");
    expect(MESH_SKILL).toContain("mesh assign <goal\\|step> --suggest");
    expect(MESH_SKILL).toContain("mesh say <machine>/<session>");
  });

  it("test_AC18_docs_mentions", () => {
    const concepts = read("docs/guide/concepts.md");
    for (const t of ["Suggest", "maxSessions"]) expect(concepts, t).toContain(t);
    const howto = read("docs/guide/howto.md");
    for (const t of ["--suggest", "Assign", "mesh say"]) expect(howto, t).toContain(t);
    const install = read("docs/guide/install.md");
    for (const t of ["maxSessions", "--max-sessions"]) expect(install, t).toContain(t);
    const plan = read("docs/plan/implementation-plan.md");
    const s56 = plan.slice(plan.indexOf("### 5.6"), plan.indexOf("\n### ", plan.indexOf("### 5.6") + 1));
    for (const t of ["/v1/steps/:id/suggest", "/v1/goals/:id/suggest", "v0.1.13"]) expect(s56, t).toContain(t);
  });
});

// RL-1 AC-34 (version, OpenAPI, routes, boundaries) and AC-35 (docs and skill).
describe("RL-1 AC-34 checks, schema, boundaries", () => {
  const ROUTES = [
    { method: "GET", path: "/v1/profiles", scope: "goals:read", tag: "goals" },
    { method: "GET", path: "/v1/profiles/:name", scope: "goals:read", tag: "goals" },
    { method: "POST", path: "/v1/profiles", scope: "profiles:write", tag: "goals" }, // mesh-ai B-178
    { method: "POST", path: "/v1/steps/:id/artifacts", scope: undefined, tag: "steps" },
    { method: "GET", path: "/v1/artifacts/:id", scope: "goals:read", tag: "goals" },
    { method: "GET", path: "/v1/goals/:id/artifacts", scope: "goals:read", tag: "goals" },
    { method: "POST", path: "/v1/steps/:id/run", scope: undefined, tag: "steps" },
  ];

  // The RL-1 version pin (test_AC34_version, 0.1.15) is superseded by RL-2 AC-31 (test_AC31_version below).

  it("test_AC34_seven_routes", () => {
    for (const want of ROUTES) {
      const row = HUB_API.find((x) => x.method === want.method && x.path === want.path);
      expect(row, `${want.method} ${want.path}`).toBeDefined();
      expect(row?.rule, want.path).toBe("member");
      expect(row?.scope, want.path).toBe(want.scope);
      expect(row?.tag, want.path).toBe(want.tag);
    }
    const doc = JSON.parse(read("schemas/hub-api.openapi.json")) as { paths: Record<string, Record<string, unknown>> };
    for (const want of ROUTES) {
      const p = want.path.replace(/:(\w+)/g, "{$1}");
      expect(doc.paths[p]?.[want.method.toLowerCase()], `${want.method} ${p} in the OpenAPI document`).toBeDefined();
    }
  });

  it("test_AC34_boundaries", async () => {
    // Process spawning stays out of src/daemon: that is the depcruise rule processes-only-in-adapters,
    // run by `pnpm boundaries` (part of `pnpm check`). This test checks where the new exports live.
    const claude = (await import("../src/claude/index.ts")) as Record<string, unknown>;
    expect(typeof claude.processRunner, "processRunner in src/claude").toBe("object");
    const core = (await import("../src/core/index.ts")) as Record<string, unknown>;
    for (const name of ["redactSecrets", "telemetryFromStream", "renderTail", "compileProfile", "parseProfile", "profileSha256"]) expect(typeof core[name], name).toBe("function");
    expect(Array.isArray(core.BUILTIN_PROFILES)).toBe(true);
  });
});

describe("RL-1 AC-35 docs and skill", () => {
  it("test_AC35_concepts", () => {
    const concepts = read("docs/guide/concepts.md");
    for (const t of ["Headless steps", "Artifacts", "Telemetry"]) expect(concepts, t).toMatch(new RegExp(`^#+ .*${t}`, "m"));
    for (const t of ["read-only", "cannot stop reads", "maxSessions", "mesh/<slug>", "turnsApprox", "mode: headless", "propose-via-branch"]) expect(concepts, t).toContain(t);
  });

  it("test_AC35_howto_install", () => {
    const howto = read("docs/guide/howto.md");
    expect(howto).toMatch(/^#+ .*Run a step headless/m);
    for (const t of ["mesh profile add", "mesh artifact", "claude --resume", "--params"]) expect(howto, t).toContain(t);
    const install = read("docs/guide/install.md");
    for (const t of ["MESH_CLAUDE_BIN", "max_bytes", "per_round", "retention_days"]) expect(install, t).toContain(t);
  });

  it("test_AC35_plan_events", () => {
    const plan = read("docs/plan/implementation-plan.md");
    const s56 = plan.slice(plan.indexOf("### 5.6"), plan.indexOf("\n### ", plan.indexOf("### 5.6") + 1));
    for (const t of ["/v1/profiles", "/v1/profiles/:name", "/v1/steps/:id/artifacts", "/v1/artifacts/:id", "/v1/goals/:id/artifacts", "/v1/steps/:id/run", "v0.1.15"]) expect(s56, t).toContain(t);
    const events = read("docs/events.md");
    for (const t of ["run.started", "run.finished", "step.artifact", "profile.saved"]) expect(events, t).toContain(t);
  });

  it("test_AC35_skill", () => {
    expect(MESH_SKILL).toContain("mesh_artifact");
    expect(MESH_SKILL).toContain("headless");
    expect(read("skills/mesh/SKILL.md")).toBe(MESH_SKILL);
  });
});

// RL-2 AC-31 (version, OpenAPI, routes, boundaries) and AC-30 (docs and skill). Written from the
// spec's contracts only (docs/specs/RL-2.md).
describe("RL-2 AC-31 checks, schema, boundaries", () => {
  const ROUTES = [
    { method: "POST", path: "/v1/steps/:id/review", scope: undefined, tag: "steps" },
    { method: "GET", path: "/v1/steps/:id/reviews", scope: "goals:read", tag: "steps" },
    { method: "GET", path: "/v1/items", scope: "goals:read", tag: "goals" },
  ];

  // The RL-2 version pin (test_AC31_version, 0.1.16) is superseded by RL-3 AC-27 (test_AC27_version below).

  it("test_AC31_openapi_routes", () => {
    for (const want of ROUTES) {
      const row = HUB_API.find((x) => x.method === want.method && x.path === want.path);
      expect(row, `${want.method} ${want.path}`).toBeDefined();
      expect(row?.rule, want.path).toBe("member");
      expect(row?.scope, want.path).toBe(want.scope);
      expect(row?.tag, want.path).toBe(want.tag);
    }
    const doc = JSON.parse(read("schemas/hub-api.openapi.json")) as { paths: Record<string, Record<string, unknown>> };
    for (const want of ROUTES) {
      const p = want.path.replace(/:(\w+)/g, "{$1}");
      expect(doc.paths[p]?.[want.method.toLowerCase()], `${want.method} ${p} in the OpenAPI document`).toBeDefined();
    }
    expect(`${JSON.stringify(hubOpenApi(), null, 2)}\n`).toBe(read("schemas/hub-api.openapi.json"));
  });

  it("test_AC31_core_boundaries", async () => {
    const core = (await import("../src/core/index.ts")) as Record<string, unknown>;
    for (const name of ["fingerprint", "foldItems", "evidenceHash", "whenHolds", "settle", "normPath", "mapRule", "declaredRules", "normalizeRegion", "lineageKey", "ruleSlug"]) expect(typeof core[name], name).toBe("function");
    // The pure functions live in src/core/review.ts and src/core/dag.ts (no hub or store imports there:
    // that is `pnpm boundaries`).
    const review = (await import("../src/core/review.ts" as string)) as Record<string, unknown>;
    for (const name of ["fingerprint", "foldItems", "evidenceHash", "whenHolds"]) expect(typeof review[name], name).toBe("function");
    const dag = (await import("../src/core/dag.ts")) as Record<string, unknown>;
    expect(typeof dag.settle).toBe("function");
  });
});

describe("RL-2 AC-30 docs and skill", () => {
  it("test_AC30_skill_mentions", () => {
    expect(MESH_SKILL).toContain("mesh_review");
    expect(read("skills/mesh/SKILL.md")).toBe(MESH_SKILL);
  });

  it("test_AC30_docs_present", () => {
    const concepts = read("docs/guide/concepts.md");
    expect(concepts).toMatch(/^#+ .*Review records/m);
    for (const t of ["output: review-record", "mesh-rules", "rules.yaml", "other:", "fingerprint", "lineage", "skipped", "consumes", "may_set", "when"]) expect(concepts, t).toContain(t);
    const howto = read("docs/guide/howto.md");
    expect(howto).toMatch(/^#+ .*Review an agent's findings/m);
    for (const t of ["mesh items", "consumes", "may_set"]) expect(howto, t).toContain(t);
    const events = read("docs/events.md");
    for (const t of ["review.recorded", "item.disposed", "step.skipped"]) expect(events, t).toContain(t);
    const plan = read("docs/plan/implementation-plan.md");
    const s56 = plan.slice(plan.indexOf("### 5.6"), plan.indexOf("\n### ", plan.indexOf("### 5.6") + 1));
    for (const t of ["/v1/steps/:id/review", "/v1/steps/:id/reviews", "/v1/items", "v0.1.16"]) expect(s56, t).toContain(t);
  });
});

// RL-3 AC-27 (version, OpenAPI, routes, boundaries) and AC-26 (docs and skill). Written from the
// spec's contracts only (docs/specs/RL-3.md).
describe("RL-3 AC-27 checks, schema, boundaries", () => {
  const ROUTES = [
    { method: "GET", path: "/v1/pulses", scope: "goals:read" },
    { method: "POST", path: "/v1/pulses", scope: "pulses:write" }, // mesh-ai B-178
    { method: "GET", path: "/v1/pulses/:id", scope: "goals:read" },
    { method: "POST", path: "/v1/pulses/:id/update", scope: "pulses:write" },
    { method: "POST", path: "/v1/pulses/:id/pause", scope: "pulses:write" },
    { method: "POST", path: "/v1/pulses/:id/resume", scope: "pulses:write" },
    { method: "POST", path: "/v1/pulses/:id/fire", scope: "pulses:write" },
    { method: "POST", path: "/v1/pulses/:id/delete", scope: "pulses:write" },
    { method: "POST", path: "/v1/goals/from-preset", scope: "goals:write" },
  ];

  // The RL-3 version pin (test_AC27_version, 0.1.17) is superseded by RL-4 AC-24 (test_AC24_version below).

  it("test_AC27_openapi_routes", () => {
    for (const want of ROUTES) {
      const row = HUB_API.find((x) => x.method === want.method && x.path === want.path);
      expect(row, `${want.method} ${want.path}`).toBeDefined();
      expect(row?.rule, want.path).toBe("member");
      expect(row?.scope, want.path).toBe(want.scope);
      expect(row?.tag, want.path).toBe("goals");
    }
    const goals = HUB_API.find((x) => x.method === "GET" && x.path === "/v1/goals") as { query?: Record<string, string> } | undefined;
    expect(Object.keys(goals?.query ?? {})).toContain("pulses");
    const doc = JSON.parse(read("schemas/hub-api.openapi.json")) as { paths: Record<string, Record<string, { parameters?: { name: string }[] }>> };
    for (const want of ROUTES) {
      const p = want.path.replace(/:(\w+)/g, "{$1}");
      expect(doc.paths[p]?.[want.method.toLowerCase()], `${want.method} ${p} in the OpenAPI document`).toBeDefined();
    }
    expect((doc.paths["/v1/goals"]?.get?.parameters ?? []).map((x) => x.name)).toContain("pulses");
    expect(`${JSON.stringify(hubOpenApi(), null, 2)}\n`).toBe(read("schemas/hub-api.openapi.json"));
  });

  it("test_AC27_core_boundaries", async () => {
    const core = (await import("../src/core/index.ts")) as Record<string, unknown>;
    for (const name of ["parseDurationSpec", "parseCron", "validTimeZone", "nextSlot", "periodMs", "scheduleText", "pulseCandidates", "manualSlot"]) expect(typeof core[name], name).toBe("function");
    // They live in src/core/schedule.ts and src/core/pulse.ts (no hub or store imports there: that is
    // `pnpm boundaries`).
    const schedule = (await import("../src/core/schedule.ts" as string)) as Record<string, unknown>;
    for (const name of ["parseCron", "nextSlot", "periodMs"]) expect(typeof schedule[name], name).toBe("function");
    const pulse = (await import("../src/core/pulse.ts" as string)) as Record<string, unknown>;
    for (const name of ["pulseCandidates", "manualSlot"]) expect(typeof pulse[name], name).toBe("function");
  });
});

describe("RL-3 AC-26 docs and skill", () => {
  it("test_AC26_skill_mentions", () => {
    expect(MESH_SKILL.toLowerCase()).toContain("pulse");
    expect(MESH_SKILL).toContain("mesh pulse");
    expect(MESH_SKILL).toContain("design step");
    expect(read("skills/mesh/SKILL.md")).toBe(MESH_SKILL);
  });

  it("test_AC26_docs_sections", () => {
    const concepts = read("docs/guide/concepts.md");
    expect(concepts).toMatch(/^#+ .*Pulses/m);
    for (const t of ["snapshot", "catch-up-once", "maxGoalAge", "hub_down", "audit-relay", "ingest"]) expect(concepts, t).toContain(t);
    const howto = read("docs/guide/howto.md");
    expect(howto).toContain("Run an agent audit on a schedule");
    expect(howto).toContain("mesh pulse add --preset audit-relay");
    const plan = read("docs/plan/implementation-plan.md");
    const s56 = plan.slice(plan.indexOf("### 5.6"), plan.indexOf("\n### ", plan.indexOf("### 5.6") + 1));
    for (const t of ["/v1/pulses", "/v1/goals/from-preset", "pulses=1", "v0.1.17"]) expect(s56, t).toContain(t);
    const events = read("docs/events.md");
    for (const t of ["pulse.created", "pulse.updated", "pulse.paused", "pulse.resumed", "pulse.deleted", "pulse.fired", "pulse.skipped", "pulse.missed", "pulse.abandoned", "goal.dropped"]) expect(events, t).toContain(t);
  });
});

// RL-4 AC-16 (generated skill file), AC-23 (docs and skill), AC-24 (version, OpenAPI, routes,
// boundaries). Written from the spec's contracts only (docs/specs/RL-4.md).
describe("RL-4 AC-24 checks, schema, boundaries", () => {
  const ROUTES = [
    { method: "POST", path: "/v1/steps/:id/read", scope: undefined },
    { method: "GET", path: "/v1/steps/:id/debrief", scope: "goals:read" },
    { method: "GET", path: "/v1/debriefs", scope: undefined },
    { method: "POST", path: "/v1/steps/:id/dispositions", scope: undefined },
    { method: "POST", path: "/v1/steps/:id/dispositions/revert", scope: undefined },
  ];

  // The RL-4 version pin (test_AC24_version, 0.1.18) is superseded by RL-5 AC-24 (test_AC24_version below).

  it("test_AC24_openapi_routes", () => {
    for (const want of ROUTES) {
      const row = HUB_API.find((x) => x.method === want.method && x.path === want.path) as { rule: string; scope?: string; tag: string } | undefined;
      expect(row, `${want.method} ${want.path}`).toBeDefined();
      expect(row?.rule, want.path).toBe("member");
      expect(row?.scope, want.path).toBe(want.scope);
      expect(row?.tag, want.path).toBe("steps");
    }
    expect((HUB_API.find((x) => x.method === "POST" && x.path === "/v1/steps/:id/dispositions") as { status?: number } | undefined)?.status).toBe(201);
    const doc = JSON.parse(read("schemas/hub-api.openapi.json")) as { paths: Record<string, Record<string, unknown>> };
    for (const want of ROUTES) {
      const p = want.path.replace(/:(\w+)/g, "{$1}");
      expect(doc.paths[p]?.[want.method.toLowerCase()], `${want.method} ${p} in the OpenAPI document`).toBeDefined();
    }
    expect(`${JSON.stringify(hubOpenApi(), null, 2)}\n`).toBe(read("schemas/hub-api.openapi.json"));
  });

  it("test_AC24_boundaries", async () => {
    const core = (await import("../src/core/index.ts")) as Record<string, unknown>;
    expect(typeof core.debriefAssignee).toBe("function");
    // It lives in src/core/policy.ts (no hub or store imports there: that is `pnpm boundaries`).
    const policy = (await import("../src/core/policy.ts" as string)) as Record<string, unknown>;
    expect(typeof policy.debriefAssignee).toBe("function");
  });
});

describe("RL-4 AC-16 generated skill file", () => {
  it("test_AC16_generated_file", async () => {
    const protocol = (await import("../src/protocol/index.ts")) as Record<string, unknown>;
    expect(typeof protocol.MESH_DEBRIEF_SKILL).toBe("string");
    expect(read("skills/mesh-debrief/SKILL.md")).toBe(protocol.MESH_DEBRIEF_SKILL);
  });
});

describe("RL-4 AC-23 docs and skill", () => {
  it("test_AC23_skill", () => {
    expect(MESH_SKILL).toContain("mesh debrief");
    expect(MESH_SKILL).toContain("mesh-debrief");
    expect(read("skills/mesh/SKILL.md")).toBe(MESH_SKILL);
  });

  it("test_AC23_docs", () => {
    const concepts = read("docs/guide/concepts.md");
    expect(concepts).toMatch(/^#+ .*Debriefs/m);
    for (const t of ["mode: debrief", "assignee", "@owner", "mesh debrief", "mesh-debrief", "mesh_dispose", "debrief-session", "revert", "already"]) expect(concepts, t).toContain(t);
    const howto = read("docs/guide/howto.md");
    expect(howto).toContain("Debrief an agent's findings");
    for (const t of ["mesh debrief", "revert"]) expect(howto.toLowerCase(), t).toContain(t);
    const plan = read("docs/plan/implementation-plan.md");
    const s56 = plan.slice(plan.indexOf("### 5.6"), plan.indexOf("\n### ", plan.indexOf("### 5.6") + 1));
    for (const t of ["/v1/steps/:id/read", "/v1/steps/:id/debrief", "/v1/debriefs", "/v1/steps/:id/dispositions", "/v1/steps/:id/dispositions/revert", "v0.1.18"]) expect(s56, t).toContain(t);
    const events = read("docs/events.md");
    for (const t of ["item.reverted", "step.read", "debrief-session", "already"]) expect(events, t).toContain(t);
  });
});

// RL-5 AC-23 (docs and skill) and AC-24 (version, OpenAPI, routes, boundaries). Written from the
// spec's contracts only (docs/specs/RL-5.md).
describe("RL-5 AC-24 checks, schema, routes", () => {
  const ROUTES = [
    { method: "POST", path: "/v1/catalog-sources", rule: "admin", scope: undefined, tag: "admin" },
    { method: "GET", path: "/v1/catalog-sources", rule: "member", scope: "goals:read", tag: "goals" },
    { method: "POST", path: "/v1/catalog-sources/push", rule: "member", scope: undefined, tag: "daemon" },
    { method: "GET", path: "/v1/agents", rule: "member", scope: "goals:read", tag: "goals" },
    { method: "GET", path: "/v1/agents/resolve", rule: "member", scope: "goals:read", tag: "goals" },
  ];

  // The RL-5 version pin (test_AC24_version, 0.1.19) is superseded by RL-6 AC-16 (test_AC16_version below).

  it("test_AC24_openapi_routes", () => {
    for (const want of ROUTES) {
      const row = HUB_API.find((x) => x.method === want.method && x.path === want.path) as { rule: string; scope?: string; tag: string } | undefined;
      expect(row, `${want.method} ${want.path}`).toBeDefined();
      expect(row?.rule, `${want.method} ${want.path}`).toBe(want.rule);
      expect(row?.scope, `${want.method} ${want.path}`).toBe(want.scope);
      expect(row?.tag, `${want.method} ${want.path}`).toBe(want.tag);
    }
    const doc = JSON.parse(read("schemas/hub-api.openapi.json")) as { paths: Record<string, Record<string, unknown>> };
    for (const want of ROUTES) expect(doc.paths[want.path]?.[want.method.toLowerCase()], `${want.method} ${want.path} in the OpenAPI document`).toBeDefined();
    expect(`${JSON.stringify(hubOpenApi(), null, 2)}\n`).toBe(read("schemas/hub-api.openapi.json"));
    const svc = { config: { url: "http://127.0.0.1:1" } } as unknown as HubService;
    const served = createApp(svc).routes.map((r) => `${r.method} ${r.path} ${r.rule}`);
    for (const want of ROUTES) expect(served, `${want.method} ${want.path} served`).toContain(`${want.method} ${want.path} ${want.rule}`);
  });

  it("test_AC24_boundaries", async () => {
    const core = (await import("../src/core/index.ts")) as Record<string, unknown>;
    for (const f of ["catalogDigest", "unifiedDiff", "canonicalKey"]) expect(typeof core[f], f).toBe("function");
    const roster = (await import("../src/core/roster.ts" as string)) as Record<string, unknown>;
    expect(typeof roster.unifiedDiff).toBe("function");
    const protocol = (await import("../src/protocol/index.ts")) as Record<string, unknown>;
    for (const t of ["AgentKind", "AgentFront", "AgentPin", "AgentReport", "AgentsLock", "AgentDef", "CatalogSourceSave", "CatalogPush", "parseRosterKey", "ROSTER_KEY_RULE"]) expect(protocol[t], t).toBeDefined();
  });
});

describe("RL-5 AC-23 docs and skill", () => {
  it("test_AC23_skill", () => {
    expect(MESH_SKILL).toContain("mesh agents");
    expect(MESH_SKILL).toContain("mesh agent add");
    expect(read("skills/mesh/SKILL.md")).toBe(MESH_SKILL);
  });

  it("test_AC23_docs", () => {
    const concepts = read("docs/guide/concepts.md");
    expect(concepts).toMatch(/^#+ .*Roster/m);
    for (const t of [".claude/agents", ".opencode/agent", "agents.lock", "diverged", "behind", "modified", "pinned", "mesh-rules", "rules.yaml", "@"]) expect(concepts, t).toContain(t);
    const howto = read("docs/guide/howto.md");
    expect(howto).toContain("Share agents through the roster");
    for (const t of ["mesh agents", "mesh agent add", "outdated", "diff", "update"]) expect(howto, t).toContain(t);
    const plan = read("docs/plan/implementation-plan.md");
    const s56 = plan.slice(plan.indexOf("### 5.6"), plan.indexOf("\n### ", plan.indexOf("### 5.6") + 1));
    for (const t of ["/v1/catalog-sources", "/v1/catalog-sources/push", "/v1/agents", "/v1/agents/resolve", "v0.1.19"]) expect(s56, t).toContain(t);
    const events = read("docs/events.md");
    for (const t of ["catalog.saved", "catalog.pushed", "agents.reported"]) expect(events, t).toContain(t);
  });
});

// RL-6 AC-07 (route table), AC-15 (docs and skill), AC-16 (version, OpenAPI). Written from the spec's
// contracts only (docs/specs/RL-6.md).
describe("RL-6 AC-16 checks, schema, routes", () => {
  const STATS = { method: "GET", path: "/v1/agents/:key/stats", rule: "member", scope: "goals:read", tag: "goals" };

  it("test_AC16_version", () => {
    // RL-12 AC-12: the release is v0.1.31 (was v0.1.30).
    expect((JSON.parse(read("package.json")) as { version: string }).version).toBe("0.1.104");
  });

  it("test_AC07_route_table", () => {
    const row = HUB_API.find((x) => x.method === STATS.method && x.path === STATS.path) as { rule: string; scope?: string; tag: string } | undefined;
    expect(row, "stats route in HUB_API").toBeDefined();
    expect(row?.rule).toBe(STATS.rule);
    expect(row?.scope).toBe(STATS.scope);
    expect(row?.tag).toBe(STATS.tag);
    const svc = { config: { url: "http://127.0.0.1:1" } } as unknown as HubService;
    const served = createApp(svc).routes.map((r) => `${r.method} ${r.path} ${r.rule}`);
    expect(served).toContain(`${STATS.method} ${STATS.path} ${STATS.rule}`);
    // Control: the RL-5 roster route is still there.
    expect(served).toContain("GET /v1/agents member");
  });

  it("test_AC16_openapi_route", () => {
    expect(`${JSON.stringify(hubOpenApi(), null, 2)}\n`).toBe(read("schemas/hub-api.openapi.json"));
    const doc = JSON.parse(read("schemas/hub-api.openapi.json")) as { paths: Record<string, Record<string, unknown>> };
    const op = doc.paths["/v1/agents/{key}/stats"]?.get;
    expect(op, "GET /v1/agents/{key}/stats in the OpenAPI document").toBeDefined();
    const text = JSON.stringify(op);
    expect(text).toContain("goals:read");
    expect(text).toContain("days");
  });
});

describe("RL-6 AC-15 docs and skill", () => {
  it("test_AC15_skill", () => {
    expect(read("skills/mesh/SKILL.md")).toBe(MESH_SKILL);
    for (const t of ["calibration", "mesh_review", "issues", "clean", "no change:"]) expect(MESH_SKILL, t).toContain(t);
  });

  it("test_AC15_docs", () => {
    const concepts = read("docs/guide/concepts.md");
    expect(concepts).toMatch(/^#+ .*Calibration/m);
    expect(concepts).toMatch(/^#+ .*Agent statistics/m);
    for (const t of ["calibration.threshold", "reinstated", "calibrate", "/v1/agents/:key/stats"]) expect(concepts, t).toContain(t);
    const howto = read("docs/guide/howto.md");
    expect(howto).toContain("Calibrate an agent");
    for (const t of ["calibration", "no change:", "threshold"]) expect(howto, t).toContain(t);
    const install = read("docs/guide/install.md");
    expect(install).toContain("calibration:");
    expect(install).toContain("threshold: 5");
    const plan = read("docs/plan/implementation-plan.md");
    const s56 = plan.slice(plan.indexOf("### 5.6"), plan.indexOf("\n### ", plan.indexOf("### 5.6") + 1));
    for (const t of ["/v1/agents/:key/stats", "v0.1.20"]) expect(s56, t).toContain(t);
    const events = read("docs/events.md");
    for (const t of ["calibration.opened", "calibration.done", "opened calibration of", "done: "]) expect(events, t).toContain(t);
  });
});

// RL-7 AC-17: the OpenAPI document is generated (`pnpm schemas`) and its agent report schema (the
// machine report's `agents` rows of POST /v1/sync) has `invalid` (docs/specs/RL-7.md, Agent front matter).
describe("RL-7 AC-17 OpenAPI", () => {
  it("test_AC17_agent_report_invalid", () => {
    expect(`${JSON.stringify(hubOpenApi(), null, 2)}\n`).toBe(read("schemas/hub-api.openapi.json"));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- JSON document
    const doc = JSON.parse(read("schemas/hub-api.openapi.json")) as any;
    const rows = doc.paths["/v1/sync"].post.requestBody.content["application/json"].schema.properties.machine.properties.agents.items;
    // Control: this is the agent report row (it has the RL-5 fields).
    expect(Object.keys(rows.properties)).toEqual(expect.arrayContaining(["repo", "kind", "path", "name", "hash", "description"]));
    expect(rows.properties.invalid).toMatchObject({ type: "string", maxLength: 300 });
    expect(rows.required ?? []).not.toContain("invalid");
  });
});

// RL-9 AC-18 (route table, OpenAPI) and AC-19 (version, schema version). Written from the spec's
// contracts only (docs/specs/RL-9.md).
describe("RL-9 AC-18/AC-19 routes and schema", () => {
  const ROUTES = [
    { method: "POST", path: "/v1/goals/:id/drop", rule: "member", scope: "goals:write", tag: "goals" },
    { method: "POST", path: "/v1/items/sink", rule: "member", scope: "goals:write", tag: "goals" },
  ];

  it("test_AC18_route_table", () => {
    const svc = { config: { url: "http://127.0.0.1:1" } } as unknown as HubService;
    const served = createApp(svc).routes.map((r) => `${r.method} ${r.path} ${r.rule}`);
    // Control: an existing goals route is there.
    expect(served).toContain("POST /v1/goals member");
    for (const want of ROUTES) {
      const row = HUB_API.find((x) => x.method === want.method && x.path === want.path) as { rule: string; scope?: string; tag: string } | undefined;
      expect(row, `${want.method} ${want.path} in HUB_API`).toBeDefined();
      expect({ rule: row?.rule, scope: row?.scope, tag: row?.tag }).toStrictEqual({ rule: want.rule, scope: want.scope, tag: want.tag });
      expect(served, `${want.method} ${want.path} served`).toContain(`${want.method} ${want.path} ${want.rule}`);
    }
  });

  it("test_AC18_openapi", () => {
    expect(`${JSON.stringify(hubOpenApi(), null, 2)}\n`).toBe(read("schemas/hub-api.openapi.json"));
    const doc = JSON.parse(read("schemas/hub-api.openapi.json")) as { paths: Record<string, Record<string, unknown>> };
    expect(doc.paths["/v1/goals/{id}/drop"]?.post, "POST /v1/goals/{id}/drop in the OpenAPI document").toBeDefined();
    expect(doc.paths["/v1/items/sink"]?.post, "POST /v1/items/sink in the OpenAPI document").toBeDefined();
  });

  it("test_AC19_version", () => {
    expect((JSON.parse(read("package.json")) as { version: string }).version).toBe("0.1.104"); // RL-12 AC-12 (was 0.1.30)
  });

  it("test_AC19_schema_version", () => {
    expect(HubStore.SCHEMA_VERSION).toBe(17);
  });
});

// RL-10 AC-12 (route table, OpenAPI) and AC-13 (version, schema version). Written from the spec's
// contracts only (docs/specs/RL-10.md).
describe("RL-10 AC-12/AC-13 routes and schema", () => {
  const RETARGET = { method: "POST", path: "/v1/items/retarget", rule: "member", scope: "goals:write", tag: "goals" };

  it("test_AC12_route_table", () => {
    const svc = { config: { url: "http://127.0.0.1:1" } } as unknown as HubService;
    const served = createApp(svc).routes.map((r) => `${r.method} ${r.path} ${r.rule}`);
    // Control: the RL-9 backfill route is still there.
    expect(served).toContain("POST /v1/items/sink member");
    const row = HUB_API.find((x) => x.method === RETARGET.method && x.path === RETARGET.path) as { rule: string; scope?: string; tag: string } | undefined;
    expect(row, "POST /v1/items/retarget in HUB_API").toBeDefined();
    expect({ rule: row?.rule, scope: row?.scope, tag: row?.tag }).toStrictEqual({ rule: RETARGET.rule, scope: RETARGET.scope, tag: RETARGET.tag });
    expect(served).toContain(`${RETARGET.method} ${RETARGET.path} ${RETARGET.rule}`);
  });

  it("test_AC12_openapi", () => {
    expect(`${JSON.stringify(hubOpenApi(), null, 2)}\n`).toBe(read("schemas/hub-api.openapi.json"));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- JSON document
    const doc = JSON.parse(read("schemas/hub-api.openapi.json")) as any;
    expect(doc.paths["/v1/items/sink"]?.post, "control: POST /v1/items/sink").toBeDefined();
    expect(doc.paths["/v1/items/retarget"]?.post, "POST /v1/items/retarget in the OpenAPI document").toBeDefined();
    // The review route's item schema (the one with `key`) has `repo` with maxLength 300.
    const body = doc.paths["/v1/steps/{id}/review"].post.requestBody.content["application/json"].schema;
    const itemSchema = body.properties.items.items;
    expect(Object.keys(itemSchema.properties), "control: the ReviewItem schema").toContain("key");
    expect(itemSchema.properties.repo).toMatchObject({ type: "string", maxLength: 300 });
    expect(itemSchema.required ?? []).not.toContain("repo");
  });

  it("test_AC13_version", () => {
    expect((JSON.parse(read("package.json")) as { version: string }).version).toBe("0.1.104"); // RL-12 AC-12 (was 0.1.30)
  });

  it("test_AC13_schema_version", () => {
    expect(HubStore.SCHEMA_VERSION).toBe(17);
  });
});

// RL-45 AC-25 (docs/specs/RL-45.md REQ-AS-10): `pnpm schemas` changes the hub API document only by
// the `role` property of `Session`; `HUB_FEATURES` does not change; the route list test above
// ("lists exactly the routes the hub serves") passes unchanged, so no hub route is added.
describe("RL-45 AC-25 the hub API document gains only Session.role", () => {
  // The SHA-256 of `JSON.stringify` of schemas/hub-api.openapi.json at 0.1.65 (before RL-45).
  const BEFORE = "eba85e0fc82af32b16d72d90038b1dc4708c525deaeba3ad62377b342cd25052";
  const FEATURES_0165 = ["agent-compare", "agent-runs", "alert-notify", "changes", "commits", "debrief-auto-close", "debrief-sla", "decide-for", "decider-suspend", "efficiency", "findings-rollup", "fleet-pause", "goal-members", "health", "items-reopen", "items-resolve", "overlap-policy", "preset-check", "profile-fit", "pulse-runs", "questions-list", "review-decisions", "run-push", "run-stop", "runs", "session-stop", "skills", "spot-checks", "stage-caps", "stage-decide-remote", "stage-overrule", "stage-skip-on-fail", "step-assign-for", "step-park", "step-trial", "team-attention", "team-offers", "trial"];

  /** Every schema object of the document that is a `Session` (it has `claudeSessionIds`). */
  function sessions(v: unknown, out: Record<string, unknown>[] = []): Record<string, unknown>[] {
    if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      const props = o.properties as Record<string, unknown> | undefined;
      if (props && "claudeSessionIds" in props) out.push(o);
      for (const x of Object.values(o)) sessions(x, out);
    }
    return out;
  }

  it("test_AC25_role_is_the_only_change", async () => {
    const doc = JSON.parse(read("schemas/hub-api.openapi.json")) as unknown;
    const found = sessions(doc);
    expect(found.length).toBeGreaterThan(0);
    for (const s of found) {
      const role = (s.properties as Record<string, { enum?: unknown }>).role;
      expect(role, "Session.role").toBeDefined();
      expect(role?.enum).toEqual(["aide"]);
      expect((s.required as string[] | undefined) ?? []).not.toContain("role");
      delete (s.properties as Record<string, unknown>).role;
      // RL-62 WP-P adds the optional, daemon-local `parent`, `parentVia`, `subagents`, `lineageHints` and `ctxPath`;
      // the MODEL column adds the daemon-local `modelAt`.
      for (const k of ["parent", "parentVia", "subagents", "lineageHints", "ctxPath", "modelAt"]) {
        expect((s.properties as Record<string, unknown>)[k], `Session.${k}`).toBeDefined();
        expect((s.required as string[] | undefined) ?? []).not.toContain(k);
        delete (s.properties as Record<string, unknown>)[k];
      }
    }
    // RL-48 REQ-PIN-6 adds the two aide pin paths (and their bodies, inline) and nothing else.
    const paths = (doc as { paths: Record<string, unknown> }).paths;
    delete paths["/v1/machines/{id}/aide"];
    delete paths["/v1/machines/{id}/aide/release"];
    // RL-51 AC-9 adds the optional `escalations` to the body of POST /v1/steps/{id}/review and nothing else.
    const review = paths["/v1/steps/{id}/review"] as { post: { requestBody: { content: Record<string, { schema: { properties: Record<string, unknown> } }> } } };
    delete review.post.requestBody.content["application/json"]?.schema.properties.escalations;
    // RL-54 adds the run activity path (push and read) and the sync's optional machine fact `runActivity`.
    delete paths["/v1/steps/{id}/activity"];
    const sync = paths["/v1/sync"] as { post: { requestBody: { content: Record<string, { schema: { properties: { machine: { properties: Record<string, unknown> } } } }> } } };
    delete sync.post.requestBody.content["application/json"]?.schema.properties.machine.properties.runActivity;
    // RL-58 adds the close path and the optional `closed` of a step (every schema object that is a Step).
    delete paths["/v1/steps/{id}/close"];
    const steps = (v: unknown): void => {
      if (!v || typeof v !== "object") return;
      const props = (v as { properties?: Record<string, unknown> }).properties;
      if (props && "stoppedRun" in props) delete props.closed;
      for (const x of Object.values(v as Record<string, unknown>)) steps(x);
    };
    steps(doc);
    // RL-65 adds the optional `skipUndebriefed` of a pulse, the slot reasons `usage_limit` and `debrief_open`,
    // and the optional `usageLimit` of the body of POST /v1/steps/{id}/run.
    const rl65 = (v: unknown): void => {
      if (!v || typeof v !== "object") return;
      const o = v as { properties?: Record<string, unknown>; enum?: unknown[] };
      if (o.properties) delete o.properties.skipUndebriefed;
      if (Array.isArray(o.enum) && o.enum.includes("fleet_paused")) o.enum = o.enum.filter((x) => x !== "usage_limit" && x !== "debrief_open");
      for (const x of Object.values(v as Record<string, unknown>)) rl65(x);
    };
    rl65(doc);
    const run = paths["/v1/steps/{id}/run"] as { post: { requestBody: { content: Record<string, { schema: { properties: Record<string, unknown> } }> } } };
    delete run.post.requestBody.content["application/json"]?.schema.properties.usageLimit;
    // RL-64 adds the snooze and unsnooze paths and the `snoozed` query of GET /v1/attention and GET /v1/live.
    delete paths["/v1/attention/snooze"];
    delete paths["/v1/attention/unsnooze"];
    for (const p of ["/v1/attention", "/v1/live"]) {
      const get = (paths[p] as { get: { parameters: { name: string }[] } }).get;
      get.parameters = get.parameters.filter((x) => x.name !== "snoozed");
    }
    // RL-68 adds the spot-check read and the two verdict paths and nothing else.
    for (const x of ["spot-check", "spot-verdicts", "spot-decisions"]) delete paths[`/v1/steps/{id}/${x}`];
    // 0.1.100 raises the preset text of a pulse, a preset check and a goal from 20 000 to 60 000 characters.
    let raised = 0;
    const presetText = (v: unknown): void => {
      if (!v || typeof v !== "object") return;
      const o = v as Record<string, unknown>;
      if (o.maxLength === 60_000) {
        o.maxLength = 20_000;
        raised++;
      }
      for (const x of Object.values(o)) presetText(x);
    };
    presetText(doc);
    expect(raised).toBe(6);
    const { createHash } = await import("node:crypto");
    expect(createHash("sha256").update(JSON.stringify(doc)).digest("hex")).toBe(BEFORE);
  });

  it("test_AC25_HUB_FEATURES_unchanged", async () => {
    const { HUB_FEATURES } = await import("../src/protocol/index.ts");
    // RL-46 REQ-PR-12 adds `proposed-by` (sorted: after `profile-fit`); RL-45 adds none.
    const after = [...FEATURES_0165];
    after.splice(after.indexOf("profile-fit") + 1, 0, "proposed-by");
    // RL-48 REQ-PIN-6 adds `aide-pin` (sorted: after `agent-runs`).
    after.splice(after.indexOf("agent-runs") + 1, 0, "aide-pin");
    // RL-50 REQ-S2-5 adds `stage-caps-s2` (sorted: after `stage-caps`).
    after.splice(after.indexOf("stage-caps") + 1, 0, "stage-caps-s2");
    // RL-51 AC-9 adds `debrief-split` (sorted: after `debrief-sla`).
    after.splice(after.indexOf("debrief-sla") + 1, 0, "debrief-split");
    // RL-54 adds `run-activity` (sorted: after `review-decisions`).
    after.splice(after.indexOf("review-decisions") + 1, 0, "run-activity");
    // RL-58 REQ-NY-12 adds `attention-goal-state` (after `alert-notify`) and `step-close` (after `step-assign-for`).
    after.splice(after.indexOf("alert-notify") + 1, 0, "attention-goal-state");
    after.splice(after.indexOf("step-assign-for") + 1, 0, "step-close");
    // RL-62 WP-P adds `debrief-source` (sorted: after `debrief-sla`).
    after.splice(after.indexOf("debrief-sla") + 1, 0, "debrief-source");
    // RL-65 REQ-RL65-1 adds `debrief-skip`, `pulse-spread` and `usage-hold` (the list stays sorted).
    after.push("debrief-skip", "pulse-spread", "usage-hold");
    // RL-64 REQ-NYV-16 adds `attention-snooze`.
    after.push("attention-snooze");
    // RL-68 REQ-SPOT-7 adds `spot-check-decide`.
    after.push("spot-check-decide");
    after.sort();
    expect([...HUB_FEATURES]).toEqual(after);
  });
});

// RL-48 AC-6 (the two pin routes, `aide-pin` in HUB_FEATURES, the OpenAPI document) and AC-7 (no
// migration). Written from docs/specs/RL-48.md only. The tests above ("is up to date", "lists
// exactly the routes the hub serves") cover "passes after `corepack pnpm schemas`".
describe("RL-48 AC-6 AC-7 the aide pin routes, feature and migrations", () => {
  const PIN_ROUTES = [
    { method: "POST", path: "/v1/machines/:id/aide", rule: "member", tag: "daemon" },
    { method: "POST", path: "/v1/machines/:id/aide/release", rule: "member", tag: "daemon" },
  ];

  it("test_AC6_route_list_has_the_two_routes_member_daemon", () => {
    const svc = { config: { url: "http://127.0.0.1:1" } } as unknown as HubService;
    const served = createApp(svc).routes.map((r) => `${r.method} ${r.path} ${r.rule}`);
    for (const want of PIN_ROUTES) {
      const row = HUB_API.find((x) => x.method === want.method && x.path === want.path) as { rule: string; scope?: string; tag: string } | undefined;
      expect(row, `${want.method} ${want.path} in HUB_API`).toBeDefined();
      expect({ rule: row?.rule, scope: row?.scope, tag: row?.tag }).toStrictEqual({ rule: want.rule, scope: undefined, tag: want.tag });
      expect(served, `${want.method} ${want.path} served`).toContain(`${want.method} ${want.path} ${want.rule}`);
    }
    // After the line of /v1/machines/:id/labels.
    const at = (p: string) => HUB_API.findIndex((x) => x.method === "POST" && x.path === p);
    expect(at("/v1/machines/:id/aide")).toBe(at("/v1/machines/:id/labels") + 1);
    expect(at("/v1/machines/:id/aide/release")).toBe(at("/v1/machines/:id/labels") + 2);
  });

  it("test_AC6_openapi_has_the_two_paths_with_strict_bodies", () => {
    expect(`${JSON.stringify(hubOpenApi(), null, 2)}\n`).toBe(readFileSync(join(import.meta.dirname, "..", "schemas/hub-api.openapi.json"), "utf8"));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- JSON document
    const doc = JSON.parse(readFileSync(join(import.meta.dirname, "..", "schemas/hub-api.openapi.json"), "utf8")) as any;
    const pin = doc.paths["/v1/machines/{id}/aide"]?.post;
    const rel = doc.paths["/v1/machines/{id}/aide/release"]?.post;
    expect(pin, "POST /v1/machines/{id}/aide").toBeDefined();
    expect(rel, "POST /v1/machines/{id}/aide/release").toBeDefined();
    const pinBody = pin.requestBody.content["application/json"].schema;
    expect(pinBody.properties.take).toMatchObject({ type: "boolean" });
    expect(pinBody.required).toStrictEqual(["take"]);
    expect(pinBody.additionalProperties).toBe(false);
    const relBody = rel.requestBody.content["application/json"].schema;
    expect(Object.keys(relBody.properties ?? {})).toStrictEqual([]);
    expect(relBody.additionalProperties).toBe(false);
  });

  it("test_AC6_feature_aide_pin_sorted", async () => {
    const { HUB_FEATURES } = (await import("../src/protocol/hub.ts")) as { HUB_FEATURES: readonly string[] };
    expect(HUB_FEATURES).toContain("aide-pin");
    expect([...HUB_FEATURES]).toStrictEqual([...HUB_FEATURES].sort());
    const i = HUB_FEATURES.indexOf("aide-pin");
    expect([HUB_FEATURES[i - 1], HUB_FEATURES[i + 1]]).toStrictEqual(["agent-runs", "alert-notify"]);
  });

  it("test_AC7_no_migration", async () => {
    const { HUB_MIGRATIONS, HUB_MIGRATIONS_PG } = await import("../src/store/hub-store.ts");
    const { DAEMON_MIGRATIONS } = await import("../src/store/daemon-store.ts");
    const aideStore = (await import(/* @vite-ignore */ new URL("../src/store/aide-store.ts", import.meta.url).href)) as { AIDE_MIGRATIONS?: readonly string[]; AIDE_SESSION_MIGRATIONS?: readonly string[] };
    // RL-48 adds none; RL-54 adds migration 16 (run_record, run_activity); RL-64 migration 17 (attention_snooze).
    expect(HUB_MIGRATIONS.length).toBe(17);
    expect(HUB_MIGRATIONS_PG.length).toBe(17);
    expect(HubStore.SCHEMA_VERSION).toBe(17);
    expect(DAEMON_MIGRATIONS.length).toBe(4);
    expect(aideStore.AIDE_MIGRATIONS?.length).toBe(1);
    // RL-45 REQ-AS-14: `AIDE_SESSION_MIGRATIONS` has one entry; RL-48 adds none.
    expect(aideStore.AIDE_SESSION_MIGRATIONS?.length, "AIDE_SESSION_MIGRATIONS (RL-45)").toBe(1);
  });
});

// RL-51 AC-9 (docs/specs/RL-51.md): the review body gets the optional `escalations`, the tool input of
// `mesh_review` gets the same key, and `HUB_FEATURES` gets `debrief-split` (sorted). The tests above
// ("is up to date", "match the protocol") cover "passes after `corepack pnpm schemas`".
describe("RL-51 AC-9 escalations in the review body, the tool input and the feature", () => {
  it("RL-51 AC-9 HUB_FEATURES has debrief-split, sorted", async () => {
    const { HUB_FEATURES } = (await import("../src/protocol/hub.ts")) as { HUB_FEATURES: readonly string[] };
    expect(HUB_FEATURES).toContain("debrief-split");
    expect([...HUB_FEATURES]).toStrictEqual([...HUB_FEATURES].sort());
    const i = HUB_FEATURES.indexOf("debrief-split");
    // RL-62 WP-P puts `debrief-source` between `debrief-sla` and `debrief-split`.
    expect(HUB_FEATURES.slice(i - 2, i)).toStrictEqual(["debrief-sla", "debrief-source"]);
  });

  it("RL-51 AC-9 the OpenAPI body of POST /v1/steps/{id}/review has the optional escalations", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- JSON document
    const doc = JSON.parse(read("schemas/hub-api.openapi.json")) as any;
    const body = doc.paths["/v1/steps/{id}/review"].post.requestBody.content["application/json"].schema;
    const esc = body.properties.escalations;
    expect(esc, "escalations").toBeDefined();
    expect(esc).toMatchObject({ type: "array", maxItems: 500 });
    expect(Object.keys(esc.items.properties).sort()).toStrictEqual(["fingerprint", "reason"]);
    expect([...(esc.items.required as string[])].sort()).toStrictEqual(["fingerprint", "reason"]);
    expect(esc.items.properties.reason).toMatchObject({ type: "string", minLength: 1, maxLength: 500 });
    expect((body.required as string[] | undefined) ?? []).not.toContain("escalations");
  });

  it("RL-51 AC-9 the protocol: ReviewUpload and the mesh_review input take escalations; StoredRecord does not", async () => {
    const P = await import("../src/protocol/index.ts");
    const fp = "a".repeat(16);
    const rec = { coverage: "complete", assessment: "issues", items: [], dispositions: [], summary: "s" };
    expect(P.ReviewUpload.safeParse({ ...rec, escalations: [{ fingerprint: fp, reason: "s1" }] }).success).toBe(true);
    expect(P.ReviewUpload.safeParse({ ...rec, escalations: [{ fingerprint: fp, reason: "" }] }).success).toBe(false);
    expect(P.ReviewUpload.safeParse({ ...rec, escalations: [{ fingerprint: fp, reason: "x".repeat(501) }] }).success).toBe(false);
    expect(P.ReviewUpload.safeParse({ ...rec, escalations: Array.from({ length: 501 }, () => ({ fingerprint: fp, reason: "r" })) }).success).toBe(false);
    expect(P.StoredRecord.safeParse({ ...rec, escalations: [] }).success).toBe(false);
    const input = P.TOOLS.mesh_review.input as Record<string, { isOptional(): boolean }>;
    expect(Object.keys(input)).toContain("escalations");
    expect(input.escalations?.isOptional()).toBe(true);
    expect(P.TOOLS.mesh_review.description).toContain("A stage may list escalations: items it leaves to a person on purpose, each with the item's fingerprint and a short reason.");
  });
});
