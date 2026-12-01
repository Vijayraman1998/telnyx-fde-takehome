# Task 30: speech recognition on Azure, Indian English

The live assistant's speech recognition was switched by hand to Azure: `transcription` = `{ "model": "azure/fast",
"language": "en-IN", "region": "centralindia" }`. Azure takes explicit locale codes, and en-IN is Indian English;
centralindia keeps recognition close to Indian callers. scripts/push-assistant.ts does not set `transcription`, so the
setting lives only in the portal. Put it in the deploy script so every push sets it.

Relative paths only. Edit only `scripts/push-assistant.ts` and `evals/test/**`. Do not run the push for real.

1. In scripts/push-assistant.ts, add a constant
   `const TRANSCRIPTION = { model: "azure/fast", language: "en-IN", region: "centralindia" } as const;`
   and include `transcription: TRANSCRIPTION` in the assistant body that the script writes (both the dry-run
   assistant/assistant.json and the real create/update request).
2. Print one extra line after the push summary: `transcription=azure/fast en-IN centralindia`.
3. In evals/test/assistant-compliance.test.ts, add a test that the dry-run assistant has exactly that transcription
   object.

Run at the root `npx tsc --noEmit -p .`, `npx tsx --test evals/test/*.test.ts` and
`npx tsx scripts/push-assistant.ts --dry-run`. All must pass. Afterwards run `git checkout assistant/assistant.json`.
