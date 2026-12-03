# Learned Operational Skills & Win/Fail Guardrails (SKILLS.md)

- **Execution Lock:** `TRADE_EXECUTION_ENABLED = false` (strictly non-trading).
- **Cumulative Record:** `0` Wins / `2` Fails (`0.0%` within `±1.50%` tolerance).
- **8-Failure Rollbacks Triggered:** `0`.
- **System Integrity Score:** `0.0/100`.
- **Active 64-Bit Register:** `0x0c103600070955ce`.

## Bit-Lane Reliability Attribution
- `RVOL_LANE`: 0 wins / 0 fails
- `ZSCORE_LANE`: 0 wins / 0 fails
- `TREND_LANE`: 0 wins / 0 fails
- `NEWS_PRESSURE_LANE`: 0 wins / 0 fails
- `STANCE_MOMENTUM_LANE`: 0 wins / 1 fails
- `SWARM_SCORE_LANE`: 0 wins / 1 fails

## What Went Right (Recent Verified Wins)
- No verified wins logged yet.

## What Went Wrong (Recent Audited Failures & Self-Punishments)
- **FAIL #1** (`United States`, `6M`): SWARM_SCORE_LANE shifted unexpectedly by 2/255 (7/64 bit flips) and over-projected upside impulse (err `45.770%`, subtracted `18.000` pts).
- **FAIL #2** (`United States`, `6M`): STANCE_MOMENTUM_LANE shifted unexpectedly by 1/255 (2/64 bit flips) and over-projected upside impulse (err `16.660%`, subtracted `8.488` pts).

## Active Operational Rules
1. **TradingView & Multi-Horizon Grounding:** Anchor real-time microstructure directly against 8y-to-6m cascading exchange baselines.
2. **Stance Hysteresis Lock:** Hold active stance across micro-ticks until smoothed momentum decisively crosses entry/exit deadbands.
3. **8-Task Rollback Guard:** Restore best snapshot automatically whenever 8 consecutive settled tasks fail tolerance.
4. **Self-Authored Dispatch Composer:** Publish forensic intelligence reports and next-move synthesis directly into the country-ranked feed every 5 seconds.
