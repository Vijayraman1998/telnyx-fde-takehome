# Task 29: the goodbye step hangs up the call

The live assistant has no hang-up tool on any step, so on a phone call Arjun says goodbye and the line stays open
until the caller hangs up or the 30-minute limit ends it. The account already has a Telnyx hang-up tool, "Default
hangup" (type `hangup`, id `tool-c197145f-507c-4aae-81af-e27119417232`). Attach it to the goodbye step N13 only.

Relative paths only. Edit only `scripts/push-assistant.ts` and, if a test for it exists, `evals/test/**`. Do not run
the push for real.

1. Find the hang-up tool (scripts/push-assistant.ts, in the real push, before building nodes):
   - `GET /v2/ai/tools` (follow pagination if the response has it) and take the first tool whose `type` is "hangup".
   - If there is none, create one with `POST /v2/ai/tools` and body
     `{ "type": "hangup", "display_name": "Default hangup", "tool_definition": { "description": "To be used whenever the conversation has ended and it would be appropriate to hangup the call." } }`.
   - Record its id in assistant/deployed.json as `tool_ids.hangup`, next to the other tool ids.
   - In `--dry-run`, make no API call and use the placeholder id "tool-hangup-dry-run".

2. Attach it to N13 only. The N13 prompt node gets `shared_tool_ids: [<hangup id>]` and `tools_mode: "append"`. Every
   other node stays exactly as it is today: N1 (speak) gets no tools, and the other prompt nodes keep the three action
   tools and nothing else.

3. Print one extra line after the push summary: `hangup=<id> on N13`.

4. If evals/test has tests that cover the generated assistant JSON, add one asserting that in the dry run N13 has
   `shared_tool_ids` equal to ["tool-hangup-dry-run"] and that no other node lists the hang-up id.

Run at the root `npx tsc --noEmit -p .`, `npx tsx --test evals/test/*.test.ts` and
`npx tsx scripts/push-assistant.ts --dry-run`, and check that in assistant/assistant.json N13 lists the placeholder id.
All must pass. Afterwards run `git checkout assistant/assistant.json` so the dry run's placeholder ids are not left in the
working copy.
