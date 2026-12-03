# S10: the skill hooks (RL-30)

Claude Code 2.1.322 (the lowest installed) and 2.1.335 (the newest installed), run on 2026-12-03 with `pnpm spike skills` (`MESH_SPIKE_CLAUDE=~/.local/share/claude/versions/2.1.322` for the older one). Model `haiku`, print mode, hooks passed with `--settings` as mesh installs them (async `curl`): `PostToolUse` with `matcher: "Skill"` and `UserPromptExpansion`. A project skill `hello` and a plugin `spikeplug` with skill `greet` (`--plugin-dir`). Fixtures: `test/fixtures/claude/hooks/rl30.*.json` (2.1.335, `MESH_SPIKE_FIXTURES=1`). `pnpm test:claude` re-checks S1 to S4 and S6, and that S5 stays false.

## Results

| Check | 2.1.322 | 2.1.335 |
|---|---|---|
| **S1** `PostToolUse` with matcher `Skill` fires for a Skill tool call in a main session | yes | yes |
| **S2** `tool_input.skill` is the skill name, with the plugin prefix when the skill has one (`hello`, `spikeplug:greet`) | yes | yes |
| **S3** inside a workflow `agent()` run and inside a Task subagent, `PostToolUse` carries `agent_id` and `agent_type` (`workflow-subagent`, `general-purpose`) | yes (see note) | yes |
| **S4** `UserPromptExpansion` fires for a typed `/hello` with `command_name: "hello"` and `expansion_type: "slash_command"` | yes | yes |
| **S5** a typed `/<name>` of a skill also fires `PostToolUse` `Skill` | no | no |
| **S6** a settings file holding both hooks loads without an error or warning (exit 0; the only stderr line is the sign-in expiry notice) | yes | yes |
| `PostToolUse` carries a model | no | no |
| `UserPromptExpansion` carries `prompt_id` | yes | yes |

Note on S3 for 2.1.322: in the first run the workflow agent (haiku) did not call the skill, so no hook could fire; the second run shows `agent_id` and `agent_type: "workflow-subagent"`. The Task subagent carried both in both runs.

## Payloads (sanitised)

`PostToolUse` (main session): `session_id`, `transcript_path`, `cwd`, `prompt_id`, `permission_mode`, `effort.level`, `hook_event_name`, `tool_name: "Skill"`, `tool_input: {skill}`, `tool_response`, `tool_use_id`, `duration_ms`. Inside a subagent it adds `agent_id` and `agent_type`. `tool_input` holds `args` when the skill was called with arguments.

`UserPromptExpansion`: `session_id`, `transcript_path`, `cwd`, `prompt_id`, `permission_mode`, `hook_event_name`, `expansion_type: "slash_command"`, `command_name` (without the `/`), `command_args`, `command_source` (`projectSettings`), `prompt`.

## Decisions (RL-30)

- mesh keeps only `tool_input.skill` and `command_name` (one leading `/` removed, for older or other callers), never `tool_input.args`, `tool_response`, `command_args` or `prompt` (REQ-SKILL-8).
- No model on `PostToolUse`: `session.skill_used` takes the subagent run's model when the run already has one, else the session's (REQ-SKILL-5).
- `prompt_id` is present: the id of a `source: command` use is derived from the Claude session id and `prompt_id`, so a repeated hook call adds no second event. A `source: tool` use uses `tool_use_id`.
- S5 is false on both versions: a typed `/<name>` and a later Skill call of the same name are two uses, and mesh drops neither (REQ-SKILL-7). `pnpm test:claude` fails if a later Claude Code makes S5 true.
- Not run below 2.1.322 (no lower version is installed): for 2.1.314 to 2.1.321, S1 to S3 and S6 for the `PostToolUse` group with `matcher: "Skill"` are untested. `mesh setup` still installs that group there (a matcher is a documented hook form, and the async hook's answer is ignored, so a failure costs the skill capture only) and leaves out `UserPromptExpansion` below 2.1.322.
