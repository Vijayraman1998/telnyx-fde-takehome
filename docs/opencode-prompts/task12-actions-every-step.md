# Task 12: action tools usable from every step; the server keeps the order

Decision from Vijay (30 Nov 2026), after runs 4 and 6: tying `create_complaint` and `book_installation` to one step
fails in chat, because the flow trails the conversation by one or two turns. In run 6 the caller confirmed a complaint
three times while the flow sat at N12, and the tool was never available. The server guards in `edge/src/run.ts`
(product looked up, charge accepted, caller confirmed, slot offered, pincode checked) already enforce the order, so the
tools become available from every step. Relative paths only; edit only `scripts/push-assistant.ts`. Do not run it
without `--dry-run`.

1. In `scripts/push-assistant.ts`, every prompt node except N13 gets `shared_tool_ids` with all three action tools
   (`create_complaint`, `book_installation`, `request_human`) and `tools_mode: "append"`. N7 keeps
   `instructions_mode: "replace"` and also gets all three. Speak nodes and N13 get no `shared_tool_ids`.
2. The ` | actions: ...` suffix in `assistant/prompts.md` headings is still parsed (it is documentation of where each
   tool is expected), but no longer limits the tools. Print in the summary line `actions=every-step`.
3. Run `npx tsc --noEmit -p .` and `npx tsx scripts/push-assistant.ts --dry-run`, then check in the written
   `assistant/assistant.json` that N2, N3, N4a, N4e, N5a, N5b, N6, N7, N9, N10 and N12 list all three tool ids and N1
   and N13 list none.
