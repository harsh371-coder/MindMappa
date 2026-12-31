# Five-Minute Live Demo Script — Academic Intelligence

1. **Class Workspace (`AC-S1`, ~60s)**: Sign in as `kavya@svn-nashik.example` (Teacher, 10-B). Show **Ideas to address** first — *Current is used up (9 learners)*, *Cannot rearrange V = I × R (7)*, *Voltage changes resistance (6)*. Click **See evidence**, confirm the idea, and assign *Ohm's law experiment, part B* with a due date. Click **Simulate error** on the grid to prove ideas stay usable when the grid fails.
2. **Same Mark, Different Needs (`AC-S1` drawer, ~30s)**: Compare Aarav (`4/8`, `MIS-01`) vs Diya (`4/8`, `GAP-04`) vs Imran (`8/8`). Click Meher's cell to show the teacher override (`nearly_there` after oral check) alongside the preserved calculated BKT value and the P2 BKT vs weighted-average comparison.
3. **TeachPilot AI Lesson Planner (`AC-S9`, ~60s)**: Open `/planner`, select `PHY10-ELE-01` + `02`, `40 min`, click **Generate draft**, open citation `S-14`. Then switch AI mode to `wrong_quote` to show `6 V, 3 Ω` claiming `3 A` is flagged with `2 A` expected. Select only `PHY10-ELE-06` to show `422 NO_APPROVED_SOURCE` with zero model calls.
4. **LabVerse & Notebook Review (`AC-S3` / `AC-S10`, ~60s)**: Sign in as `aarav@svn-nashik.example`, open `/labs`, show prediction lock, two equal ammeters A1/A2, and the `9.94 Ω` reference slope. Briefly switch to P1 **Titration** to show colour word labels. Switch back to Kavya → `/notebooks` to accept Rohan's submitted notebook.
5. **Before/After Report & Privacy (`AC-S7`, `AC-S8`, `AC-S12`, ~60s)**: Open `/classes/:id/report` to show `9 → 2` current cases (7 resolved, 2 small-group follow-up) and CSV export. Sign in as `sameer@svn-nashik.example` (`/review`) to prove reviewers never see learner names. Sign in as `aarav@svn-nashik.example` (`/explore`) to show skills-only CareerPath without "suitability" labels.

## Likely Judge Questions & Short Answers

- **False positives?** A single error never triggers a misconception (`T-04`). Qualifying requires `>= 2` eligible chances and `shown / chances >= 0.60`, plus teacher confirmation.
- **Fast guessing?** Responses `< 3 s` are saved and marked, but excluded from mastery and diagnosis (`T-05`).
- **Noise reproducibility?** Mulberry32 PRNG + Box-Muller normal noise (2% SD) pinned by the run's stored `seed` so server recomputation catches tampering (`T-08`).
- **AI outage?** Mock mode `down` gracefully returns `503 AI_UNAVAILABLE`; manual marking and blank/approved lesson templates always work (`T-21`).
- **What was measured vs synthetic?** Seed data is explicitly labelled synthetic; no learning-gain claims are made from simulated fixtures.
