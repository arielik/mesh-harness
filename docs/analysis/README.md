# Design history

These documents record how mesh-harness was designed:
- the proposal;
- the user journeys;
- the critic analyses;
- the decisions taken with its first owner.

Some of them study one team's own repositories and process as input: their names, spec numbers and figures.

**None of that is a dependency.** Nothing in mesh-harness needs those repositories. The process they describe ships here in generic form:
- the SDD kit (`assets/sdd`, `mesh assets install`);
- the plan templates (`mesh preset ls`).

Latest: [agent-to-agent messaging](2026-12-15-agent-to-agent-messaging.md) (2026-12-15, for discussion: how sessions on one mesh message each other, the limits around it, and the path to handing over tasks; reviewed once, [critique](reviews/2026-12-15-agent-messaging-critique-r1.md)). Before it: [harness efficiency and insights](2026-11-19-harness-efficiency-and-insights.md) (2026-11-19, for discussion: what mesh should measure and expose so a dashboard can show harness efficiency), [OpenCode integration](2026-11-10-opencode-integration.md) (2026-11-10, built: verified facts about OpenCode v2 and the design as built), and [hub scale-out on Postgres](2026-11-06-hub-scale-out.md) (2026-11-06).

For using mesh, start with [the guide](../guide/overview.md).
