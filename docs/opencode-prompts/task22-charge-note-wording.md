# Task 22: charge notes short enough to be said in full

Run evals/runs/20261201-0234: the bot shortened the charge notes and dropped required parts (unknown warranty dropped
"in warranty, no charges"; out of warranty dropped "the technician will tell you any repair charges"). Relative paths
only; edit only `edge/src/**` and `edge/test/**`. Do not ship.

1. charge_note_spoken texts (complaint created):
   - active: "There are no charges, as it is under warranty."
   - expired: "There is a visit charge of two hundred and seventy-nine rupees, and the technician will tell you any
     repair charges."
   - unknown: "If it is under warranty, there are no charges; if not, there is a visit charge of two hundred and
     seventy-nine rupees, and the technician will tell you any repair charges."
2. create_complaint created `next`: "Tell the caller the complaint is registered and give the ticket number using its
   spoken form. Then say the charge note word for word[, then tell them someone from the service team will call to
   confirm the exact location]. Then ask if they need anything else." Duplicate next unchanged (no charge note there).
3. Tests: each note text exactly as above; created next contains "word for word"; duplicate result has no charge note.
Run in edge/: `npx tsc --noEmit` and `npx tsx --test test/*.test.ts`; at the root `npx tsc --noEmit -p .`. All must pass.
