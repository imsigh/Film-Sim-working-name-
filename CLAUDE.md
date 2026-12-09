# Monochrome Process Simulator

Black and white film emulation that simulates the process itself: photons forming latent image on silver halide
crystals, then developer chemistry reacting and diffusing in the emulsion. Not a set of tone curves.

**Read `HANDOVER.md` before doing anything.** It carries the full context from the session that built this: what
exists, how the model works, what is fitted versus derived, what is unverified, and what to build next.

## Working with the owner

- Clipped and professional. Wait for the ask, then execute. No openers like "good point", no hedging filler.
- Push back or give feedback when it matters, stated plainly.
- The owner is technical about photography and darkroom practice. Don't explain film basics.
- Report honestly: say what was verified, what was only written, and what is a guess. This project's value is
  physical fidelity, so never present a fitted constant as measured.
- Product name is "Monochrome Process Simulator" ("Process Sim" where space is short). The owner rejected an earlier
  evocative name and wants it to sound like a boring industry tool.

## Rules for the model code

- `web/model.js` is the reference implementation. Any port must reproduce its numbers; `ios/ProcessCore` has tests
  that do this. Change the model in `web/model.js` first, regenerate reference values, then update ports.
- Behaviour should emerge from mechanism. If something needs a new dial, look for the physical cause first.
- When a constant is fitted, say so in a comment and say what it was fitted to.
