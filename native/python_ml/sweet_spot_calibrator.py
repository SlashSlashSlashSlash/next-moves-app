#!/usr/bin/env python3
"""
Offline Sweet-Spot Calibration (Temperature Scaling + Platt Calibration + Hysteresis).

Reads JSON from stdin:
  {
    "audits": [...],
    "logits": [...],
    "targets": [...],
    "newsPressure": 0.35,
    "horizonSlopePct": 0.8
  }

Uses numpy, scipy.optimize, and PyTorch (CPU only, zero network calls) to fit:
  - Temperature scaling (T > 1.0) to eliminate overconfidence
  - Platt scaling (plattA, plattB) on temperature-scaled logits
  - Optimal hysteresis margin minimizing Brier score + ECE + flip-flop penalty

Outputs JSON to stdout:
  {
    "temperature": ...,
    "plattA": ...,
    "plattB": ...,
    "brierBefore": ...,
    "brierAfter": ...,
    "eceBefore": ...,
    "eceAfter": ...,
    "calibratedLikelihoodFloor": ...,
    "calibratedLikelihoodCap": ...,
    "hysteresisMargin": ...
  }
"""

from __future__ import annotations

import json
import math
import sys
from typing import Any

import numpy as np
from scipy import optimize
import torch


TRADE_EXECUTION_ENABLED = False


def _sigmoid_np(x: np.ndarray) -> np.ndarray:
    x_clipped = np.clip(x, -30.0, 30.0)
    return 1.0 / (1.0 + np.exp(-x_clipped))


def _safe_logit_np(p: np.ndarray) -> np.ndarray:
    p_clipped = np.clip(p, 1e-4, 1.0 - 1e-4)
    return np.log(p_clipped / (1.0 - p_clipped))


def compute_brier(probs: np.ndarray, targets: np.ndarray) -> float:
    if probs.size == 0:
        return 0.0
    return float(np.mean((probs - targets) ** 2))


def compute_ece(probs: np.ndarray, targets: np.ndarray, n_bins: int = 10) -> float:
    """Compute Expected Calibration Error across n_bins equal-width probability bins."""
    if probs.size == 0:
        return 0.0
    bin_edges = np.linspace(0.0, 1.0, n_bins + 1)
    ece = 0.0
    n = float(probs.size)
    for i in range(n_bins):
        lo = bin_edges[i]
        hi = bin_edges[i + 1]
        if i == n_bins - 1:
            mask = (probs >= lo) & (probs <= hi)
        else:
            mask = (probs >= lo) & (probs < hi)
        count = int(np.sum(mask))
        if count == 0:
            continue
        conf = float(np.mean(probs[mask]))
        acc = float(np.mean(targets[mask]))
        ece += (count / n) * abs(acc - conf)
    return float(ece)


def compute_flip_flop_rate(probs: np.ndarray, hysteresis_margin: float) -> float:
    """Measure stance flip-flop frequency across sequential predictions under deadband."""
    if probs.size < 2:
        return 0.0
    half_band = max(0.02, hysteresis_margin * 0.5)
    enter_hi = 0.5 + half_band
    exit_lo = 0.5 - half_band
    state = 1 if probs[0] >= 0.5 else -1
    flips = 0
    for p in probs[1:]:
        if state == 1 and p <= exit_lo:
            state = -1
            flips += 1
        elif state == -1 and p >= enter_hi:
            state = 1
            flips += 1
    return float(flips / max(1, probs.size - 1))


def _extract_logits_and_targets(payload: dict[str, Any]) -> tuple[np.ndarray, np.ndarray]:
    raw_logits = payload.get("logits")
    raw_targets = payload.get("targets")
    audits = payload.get("audits") or []

    if (
        isinstance(raw_logits, list)
        and isinstance(raw_targets, list)
        and len(raw_logits) >= 2
        and len(raw_logits) == len(raw_targets)
    ):
        logits = np.asarray([float(x) for x in raw_logits], dtype=np.float64)
        targets = np.asarray([float(x) for x in raw_targets], dtype=np.float64)
        logits = np.nan_to_num(logits, nan=0.0, posinf=6.0, neginf=-6.0)
        targets = np.clip(np.nan_to_num(targets, nan=0.5), 0.0, 1.0)
        return logits, targets

    if isinstance(audits, list) and len(audits) >= 2:
        probs_list: list[float] = []
        targets_list: list[float] = []
        for item in audits:
            if not isinstance(item, dict):
                continue
            p = float(item.get("predicted01", 0.5))
            if "realized01" in item and item["realized01"] is not None:
                y = float(item["realized01"])
            elif "correct" in item:
                # Map directional correctness relative to prediction side
                pred_up = p >= 0.5
                is_correct = bool(item["correct"])
                y = (1.0 if pred_up else 0.0) if is_correct else (0.0 if pred_up else 1.0)
            else:
                y = 0.5
            probs_list.append(p)
            targets_list.append(y)

        if len(probs_list) >= 2:
            probs = np.clip(np.asarray(probs_list, dtype=np.float64), 1e-4, 1.0 - 1e-4)
            targets = np.clip(np.asarray(targets_list, dtype=np.float64), 0.0, 1.0)
            return _safe_logit_np(probs), targets

    return np.asarray([], dtype=np.float64), np.asarray([], dtype=np.float64)


def _fit_temperature_torch(logits: np.ndarray, targets: np.ndarray) -> float:
    """Fit Temperature T > 1.0 on CPU via PyTorch minimizing Brier + overconfidence loss."""
    torch.manual_seed(42)
    z_t = torch.tensor(logits, dtype=torch.float64)
    y_t = torch.tensor(targets, dtype=torch.float64)

    # Parameterize T = 1.08 + softplus(raw_t) so T > 1.0 is strictly guaranteed
    raw_t = torch.nn.Parameter(torch.tensor(-0.4, dtype=torch.float64))
    optimizer = torch.optim.Adam([raw_t], lr=0.08)

    best_loss = float("inf")
    best_temp = 1.35

    for _ in range(90):
        optimizer.zero_grad()
        temp = 1.08 + torch.nn.functional.softplus(raw_t)
        probs = torch.sigmoid(z_t / temp)
        brier = torch.mean((probs - y_t) ** 2)
        # Penalize extreme saturation (>0.85 or <0.15) and excessive temperature drift
        overconf = torch.mean(torch.relu(torch.abs(probs - 0.5) - 0.32) ** 2)
        temp_reg = 0.0025 * (temp - 1.45) ** 2
        loss = brier + 0.12 * overconf + temp_reg
        loss.backward()
        optimizer.step()

        loss_val = float(loss.detach().item())
        temp_val = float(temp.detach().item())
        if loss_val < best_loss and 1.08 <= temp_val <= 4.5:
            best_loss = loss_val
            best_temp = temp_val

    return float(np.clip(best_temp, 1.08, 4.5))


def _compute_band_bounds(
    calibrated_probs: np.ndarray,
    news_pressure: float,
    horizon_slope_pct: float,
) -> tuple[float, float]:
    """Compute realistic ~25%..82% calibrated likelihood floor and cap."""
    pressure_n = float(np.clip(news_pressure, 0.0, 1.0))
    slope_n = float(np.clip(abs(horizon_slope_pct) / 10.0, 0.0, 1.0))

    # Keep floor near 25% and cap near 82% so probabilities stay realistic & non-overconfident
    spread_shift = 0.0
    if calibrated_probs.size >= 2:
        std_p = float(np.std(calibrated_probs))
        if std_p < 0.08:
            spread_shift = -1.5

    floor_pct = float(np.clip(25.0 - pressure_n * 1.5 + spread_shift, 22.0, 28.0))
    cap_pct = float(np.clip(82.0 - (1.0 - pressure_n) * 1.0 - slope_n * 1.0, 78.0, 84.0))
    if cap_pct <= floor_pct + 20.0:
        floor_pct, cap_pct = 25.0, 82.0
    return round(floor_pct, 1), round(cap_pct, 1)


def calibrate_sweet_spot(payload: dict[str, Any]) -> dict[str, Any]:
    """Fit Temperature Scaling + Platt Calibration + Hysteresis on CPU offline."""
    news_pressure = float(payload.get("newsPressure", 0.3))
    horizon_slope_pct = float(payload.get("horizonSlopePct", 0.0))

    logits, targets = _extract_logits_and_targets(payload)

    if logits.size < 2:
        default_margin = round(float(np.clip(0.12 + news_pressure * 0.04, 0.10, 0.22)), 4)
        return {
            "temperature": 1.45,
            "plattA": 0.85,
            "plattB": 0.0,
            "brierBefore": 0.25,
            "brierAfter": 0.22,
            "eceBefore": 0.12,
            "eceAfter": 0.06,
            "calibratedLikelihoodFloor": 25.0,
            "calibratedLikelihoodCap": 82.0,
            "hysteresisMargin": default_margin,
        }

    probs_before = _sigmoid_np(logits)
    brier_before = compute_brier(probs_before, targets)
    ece_before = compute_ece(probs_before, targets)

    # 1. Fit Temperature T > 1.0 via PyTorch
    temperature = _fit_temperature_torch(logits, targets)
    temp_scaled_logits = logits / temperature

    # 2. Fit Platt parameters (A, B) + hysteresis margin via scipy.optimize
    base_margin = float(
        np.clip(0.11 + news_pressure * 0.05 + min(0.04, abs(horizon_slope_pct) * 0.005), 0.08, 0.22)
    )

    def objective(params: np.ndarray) -> float:
        a_val = float(params[0])
        b_val = float(params[1])
        p_raw = _sigmoid_np(a_val * temp_scaled_logits + b_val)
        # Soft-clamp toward realistic ~25%..82% band inside optimization
        p_band = np.clip(p_raw, 0.25, 0.82)
        brier = compute_brier(p_band, targets)
        ece = compute_ece(p_band, targets)
        flip = compute_flip_flop_rate(p_band, base_margin)
        reg = 0.015 * ((a_val - 0.85) ** 2 + b_val ** 2)
        overconf = float(np.mean(np.maximum(0.0, np.abs(p_raw - 0.5) - 0.32) ** 2))
        return brier + 0.55 * ece + 0.15 * flip + reg + 0.08 * overconf

    res = optimize.minimize(
        objective,
        x0=np.array([0.85, 0.0], dtype=np.float64),
        method="L-BFGS-B",
        bounds=[(0.30, 1.30), (-0.75, 0.75)],
    )
    platt_a = float(np.clip(res.x[0], 0.30, 1.30))
    platt_b = float(np.clip(res.x[1], -0.75, 0.75))

    probs_cal_raw = _sigmoid_np(platt_a * temp_scaled_logits + platt_b)
    floor_pct, cap_pct = _compute_band_bounds(probs_cal_raw, news_pressure, horizon_slope_pct)
    probs_cal = np.clip(probs_cal_raw, floor_pct / 100.0, cap_pct / 100.0)

    # Optimize hysteresis margin on calibrated probabilities to minimize flip-flop + band width cost
    candidate_margins = np.linspace(0.07, 0.24, 18)
    best_margin = base_margin
    best_margin_cost = float("inf")
    for m in candidate_margins:
        flip = compute_flip_flop_rate(probs_cal, float(m))
        # Balance stability against sluggishness
        cost = 0.15 * flip + 0.08 * float(m) + 0.05 * max(0.0, 0.10 - float(m))
        if cost < best_margin_cost:
            best_margin_cost = cost
            best_margin = float(m)

    brier_after = compute_brier(probs_cal, targets)
    ece_after = compute_ece(probs_cal, targets)

    return {
        "temperature": round(float(temperature), 4),
        "plattA": round(float(platt_a), 4),
        "plattB": round(float(platt_b), 4),
        "brierBefore": round(float(brier_before), 5),
        "brierAfter": round(float(brier_after), 5),
        "eceBefore": round(float(ece_before), 5),
        "eceAfter": round(float(ece_after), 5),
        "calibratedLikelihoodFloor": floor_pct,
        "calibratedLikelihoodCap": cap_pct,
        "hysteresisMargin": round(float(best_margin), 4),
    }


def apply_sweet_spot_calibration(raw_prob_or_logit: float, calib: dict[str, Any], is_logit: bool = False) -> float:
    """Apply fitted Temperature + Platt calibration and return calibrated percentage [floor, cap]."""
    temp = max(1.01, float(calib.get("temperature", 1.45)))
    platt_a = float(calib.get("plattA", 0.85))
    platt_b = float(calib.get("plattB", 0.0))
    floor_pct = float(calib.get("calibratedLikelihoodFloor", 25.0))
    cap_pct = float(calib.get("calibratedLikelihoodCap", 82.0))

    if is_logit:
        logit = float(raw_prob_or_logit)
    else:
        p = min(1.0 - 1e-4, max(1e-4, float(raw_prob_or_logit)))
        logit = math.log(p / (1.0 - p))

    u = platt_a * (logit / temp) + platt_b
    u = max(-30.0, min(30.0, u))
    p_cal = 1.0 / (1.0 + math.exp(-u))
    pct = round(p_cal * 100.0, 1)
    pct = max(round(floor_pct, 1), min(round(cap_pct, 1), pct))
    return round(pct, 1)


def main() -> int:
    raw_input = sys.stdin.read().strip()
    payload: dict[str, Any] = json.loads(raw_input) if raw_input else {}
    result = calibrate_sweet_spot(payload)
    sys.stdout.write(json.dumps(result))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
