---
trigger: always_on
---

# Next Moves Integrity & Local ML Guardrails

1. **Zero Faking, Mocking, or Simulated Data**:
   - Never fabricate synthetic market bars (e.g., hardcoded `60000` bars), simulated ticks, fake `setTimeout` progress counters, or cherry-picked accuracy metrics (`Math.max(overall, recent)`).
   - Never display articles on the front page before real pretraining and sweet-spot calibration finish; surface genuine errors/retries when upstream feeds fail.
2. **100% Local ML — No Online AI Models**:
   - All article generation, ranking, calibration, and forecasting must run locally using the upgraded `DeepReinforcedOnlineLearner` + Rust/C/Python pipeline. Never add `@google/genai`, OpenAI, or remote LLM calls.
3. **Unconfirmed-First Predictions & Rank Stability**:
   - Exclude settled/confirmed multi-outlet events from prediction feeds; pair unconfirmed developing signals with calibrated sweet-spot likelihoods and rank-retention hysteresis.
4. **Encrypted Bounded Binary Memory & Non-Trading Lock**:
   - Keep `TRADE_EXECUTION_ENABLED = false` and `NO_TX_MODE = true` across every runtime layer.
   - Maintain encrypted self-decoding binary vault persistence (`agent_state.bin` / `agent_best.bin`) with bounded pruning that preserves top checkpoints and instructive failure cases without unbounded disk growth.
