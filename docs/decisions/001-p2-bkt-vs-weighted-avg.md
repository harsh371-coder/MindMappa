# DEC-001: Exploratory P2 Comparison — BKT vs Weighted Average

## What changed
Added an exploratory `weightedAverageEstimate(outcomes, decay=0.7)` pure function in `packages/domain/src/bkt.ts` and displayed its output alongside the official BKT `p_known` value in the teacher evidence drawer (`/api/v1/mastery/:enrolment_id/:competency_id/evidence`). It does **not** replace BKT for mastery status or grouping.

## Why
The PRD encourages one measured P2 innovation comparing Bayesian Knowledge Tracing with a simple weighted average on identical response sequences, while preserving teacher authority and transparent evidence thresholds.

## Alternatives
- Replacing BKT outright with a moving average: rejected because it ignores guess/slip uncertainty and breaks the documented `0.710, 0.349, 0.751, 0.942` contract.
- Running a separate Python ML service: rejected as unnecessary infrastructure overhead for the student demonstration.

## How tested
Unit-tested in `tests/unit/domain.spec.ts` alongside `T-01` and `T-02` to confirm BKT matches the exact worked sequence while the weighted average remains strictly informational.

## Requirement affected
`AC-M5 LearnMap`, `AC-S1` evidence drawer, and P2 innovation scope.
