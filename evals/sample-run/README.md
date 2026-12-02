# Sample eval run (1 Dec 2026, build after task 26)

All 17 scenarios ran against the live assistant over the Telnyx chat API, with a simulated caller (GLM-5.3).
`report.md` has every check. `timelines/` holds the turn-by-turn record for nine scenarios: each bot reply, the exact
tool request that reached the edge function, and its response.

This run was recorded before two renames: the assistant was then called Arjun (now Priya), and the mock customer on
+919800000001 was called Priya (now Kavya).

**Strict correctness: 11 of 17 pass.** Naturalness is 3/5 for 15 scenarios and 2/5 for two.

The six failures fall into these groups:

| Failure | Scenarios | What it means for a caller |
|---|---|---|
| The call ends in the wrap-up or log step instead of the goodbye node | english-only, status-installation-on-track, agent-request | Nothing. The bot does say goodbye, but in chat the last edge is processed after the final message, so the goodbye node is never recorded. Voice processes edges within the turn. |
| A next text was paraphrased: the agent request leaves out "no agent is available", and an online order asks "anything else?" instead of closing | agent-request, installation-online | The meaning stays correct. |
| A new caller was asked for the address before the first name | new-caller-unserviceable | Minor ordering. |
| **The model invented a pincode the caller never gave**, then refused to register | installation-pincode-unknown | **A real defect.** The prompt says never guess a pincode, but nothing on the server enforces it yet, because the server can't see what the caller said. |

Earlier runs on the same day scored 14 of 17 (task 25 build) and showed that results vary from run to run with a
simulated caller. The scenarios that exercise the server guards pass consistently: duplicates, new-address pincode,
safety, overdue escalation, the online/store/canteen check, and the full install → complaint → status call.

## Added after the fixes (1 Dec 2026, targeted reruns)

Two timelines from targeted reruns after the later fixes. They come from separate runs, not from the run in
`report.md` above.

| Timeline | What it shows |
|---|---|
| [`installation-pincode-unknown-FIXED.md`](timelines/installation-pincode-unknown-FIXED.md) | The same scenario as the pincode defect above, after tasks 27 and 28. The bot asks for the pincode as a separate question, the caller says "I don't know the pincode", and the bot registers the installation with the location to be confirmed. No pincode is invented. From run `20261201-pincode`, 5 of 5 pincode scenarios passed. |
| [`status-unregistered-caller.md`](timelines/status-unregistered-caller.md) | A caller from an unregistered number asks for a complaint's status. The status tool returns `not_registered`, and the bot asks them to call again from their registered number, without asking for a ticket number (task 32). From run `20261201-unreg2`. |

Both were recorded before the rename, so the assistant is still called Arjun in them.

