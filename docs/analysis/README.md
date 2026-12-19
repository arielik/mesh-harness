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

Latest: the TUI redesign (2026-12-19, for discussion): [v1 proposal](2026-12-19-tui-redesign-v1.md), [its critique](2026-12-19-tui-redesign-v1-critique.md), [v2 after the critique](2026-12-19-tui-redesign-v2.md) (three layouts, List / Band / Detail, one cursor, FOR YOU rows, aide line), and [performance and tech stack](2026-12-19-tui-performance-stack.md) with [its critique](2026-12-19-tui-performance-stack-critique.md). Before it: [harness efficiency and insights](2026-11-19-harness-efficiency-and-insights.md) (2026-11-19, for discussion: what mesh should measure and expose so a dashboard can show harness efficiency). Before that: [OpenCode integration](2026-11-10-opencode-integration.md) (2026-11-10, built: verified facts about OpenCode v2 and the design as built), and [hub scale-out on Postgres](2026-11-06-hub-scale-out.md) (2026-11-06).

For using mesh, start with [the guide](../guide/overview.md).
