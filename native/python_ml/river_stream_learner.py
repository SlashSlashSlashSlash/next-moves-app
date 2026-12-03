#!/usr/bin/env python3
"""
Next Moves Incremental Streaming Learner (River + tinygrad micro-tensor).
Learns one market/news tick at a time in O(1) memory without batch retraining.
Strictly signal-only: TRADE_EXECUTION_ENABLED = False, NO_TX_MODE = True.
"""

from __future__ import annotations

import json
import math
import pickle
import sys
from pathlib import Path
from typing import Any

from river import linear_model, metrics, optim, preprocessing

TRADE_EXECUTION_ENABLED = False
NO_TX_MODE = True

ROOT_DIR = Path(__file__).resolve().parents[2]
STATE_PATH = ROOT_DIR / "agent_memory" / "river_stream_state.pkl"


def _default_state() -> dict[str, Any]:
    model = preprocessing.StandardScaler() | linear_model.LogisticRegression(
        optimizer=optim.Adam(lr=0.05),
        l2=1e-3,
    )
    return {
        "model": model,
        "accuracy": metrics.Accuracy(),
        "logloss": metrics.LogLoss(),
        "ticksSeen": 0,
        "lastPriceBySymbol": {},
        "lastFeaturesBySymbol": {},
    }


def _load_state() -> dict[str, Any]:
    if STATE_PATH.exists():
        try:
            with STATE_PATH.open("rb") as f:
                data = pickle.load(f)
            if isinstance(data, dict) and "model" in data:
                return data
        except Exception:
            pass
    return _default_state()


def _save_state(state: dict[str, Any]) -> None:
    STATE_PATH.parent.mkdir(parents=True, exist_ok=True)
    with STATE_PATH.open("wb") as f:
        pickle.dump(state, f)


def _tinygrad_calibration_score(prob: float, rvol: float, momentum_pct: float) -> float:
    """Lightweight tinygrad micro-tensor check for regime calibration."""
    try:
        from tinygrad import Tensor  # type: ignore

        x = Tensor([prob, min(3.0, rvol) / 3.0, math.tanh(momentum_pct / 5.0)])
        w = Tensor([0.70, 0.20, 0.10])
        val = float((x * w).sum().numpy())
        return max(0.05, min(0.95, val))
    except Exception:
        return max(0.05, min(0.95, prob))


def process_ticks(ticks: list[dict[str, Any]]) -> dict[str, Any]:
    state = _load_state()
    model = state["model"]
    acc = state["accuracy"]
    logloss = state["logloss"]
    last_prices: dict[str, float] = state["lastPriceBySymbol"]
    last_feats: dict[str, dict[str, float]] = state["lastFeaturesBySymbol"]

    signals: list[dict[str, Any]] = []

    for tick in ticks:
        symbol = str(tick.get("symbol") or "BTCUSDT").upper()
        price = float(tick.get("price") or 0.0)
        rvol = float(tick.get("rvol") or 1.0)
        momentum_pct = float(tick.get("momentumPct") or 0.0)
        news_pressure = float(tick.get("newsPressure") or 0.35)
        if price <= 0.0:
            continue

        prev_price = last_prices.get(symbol)
        prev_feat = last_feats.get(symbol)
        if prev_price is not None and prev_feat is not None and prev_price > 0.0:
            y_true = 1 if price > prev_price else 0
            y_pred_prob = model.predict_proba_one(prev_feat).get(True, 0.5)
            y_pred_cls = 1 if y_pred_prob >= 0.5 else 0
            acc.update(y_true, y_pred_cls)
            logloss.update(y_true, {True: y_pred_prob, False: 1.0 - y_pred_prob})
            model.learn_one(prev_feat, y_true)

        ret_1 = ((price - prev_price) / prev_price) if (prev_price and prev_price > 0.0) else 0.0
        feat = {
            "rvol": rvol,
            "momentum_pct": momentum_pct,
            "news_pressure": news_pressure,
            "ret_1": ret_1,
            "rvol_x_mom": rvol * momentum_pct,
        }

        proba = model.predict_proba_one(feat).get(True, 0.5)
        calibrated = _tinygrad_calibration_score(float(proba), rvol, momentum_pct)
        stance = "ALERT" if (calibrated >= 0.65 and rvol >= 1.35) else ("WATCH" if calibrated >= 0.54 else "HOLD")

        last_prices[symbol] = price
        last_feats[symbol] = feat
        state["ticksSeen"] = int(state.get("ticksSeen", 0)) + 1

        signals.append({
            "symbol": symbol,
            "price": price,
            "rvol": round(rvol, 3),
            "likelihoodPct": round(calibrated * 100.0, 2),
            "stance": stance,
            "tradeExecutionEnabled": TRADE_EXECUTION_ENABLED,
        })

    _save_state(state)

    return {
        "engine": "river_online_ml+tinygrad",
        "tradeExecutionEnabled": TRADE_EXECUTION_ENABLED,
        "noTxMode": NO_TX_MODE,
        "ticksSeen": state["ticksSeen"],
        "onlineAccuracyPct": round(float(acc.get()) * 100.0, 2) if state["ticksSeen"] > 1 else 50.0,
        "onlineLogLoss": round(float(logloss.get()), 4) if state["ticksSeen"] > 1 else 0.6931,
        "signals": signals,
    }


def main() -> int:
    raw = sys.stdin.read().strip()
    if not raw:
        print(json.dumps({"error": "Expected JSON payload on stdin"}))
        return 1
    payload = json.loads(raw)
    ticks = payload.get("ticks") if isinstance(payload, dict) else []
    if not isinstance(ticks, list):
        ticks = []
    out = process_ticks(ticks)
    print(json.dumps(out))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
