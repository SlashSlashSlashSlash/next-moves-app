import json
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CALIBRATOR = ROOT / "sweet_spot_calibrator.py"
COMPOSER = ROOT / "local_article_composer.py"


class TestPythonMl(unittest.TestCase):
    def test_sweet_spot_calibrator_reduces_overconfidence(self):
        audits = []
        for i in range(60):
            # Intentionally overconfident raw predictions vs noisy binary outcomes
            raw_p = 0.92 if (i % 2 == 0) else 0.08
            target = 1.0 if (i % 3 != 0) else 0.0
            audits.append({
                "guessIndex": i + 1,
                "horizonSec": 30,
                "predicted01": raw_p,
                "realized01": target,
                "rvol": 1.45 if i % 4 == 0 else 1.05,
                "noiseRatio": 0.12,
                "correct": abs(raw_p - target) < 0.5,
            })

        payload = {
            "audits": audits,
            "newsPressure": 0.48,
            "horizonSlopePct": 0.9,
        }
        proc = subprocess.run(
            [sys.executable, str(CALIBRATOR)],
            input=json.dumps(payload),
            text=True,
            capture_output=True,
            check=True,
        )
        out = json.loads(proc.stdout)
        self.assertGreaterEqual(out["temperature"], 1.0)
        self.assertLessEqual(out["brierAfter"], out["brierBefore"] + 1e-6)
        self.assertGreaterEqual(out["calibratedLikelihoodFloor"], 20.0)
        self.assertLessEqual(out["calibratedLikelihoodCap"], 88.0)
        self.assertGreater(out["hysteresisMargin"], 0.0)

    def test_local_article_composer_generates_predictions_without_urls(self):
        payload = {
            "countryName": "Japan",
            "symbol": "BTCUSDT",
            "events": [
                {
                    "id": "ev-jp-1",
                    "title": "Japan energy ministry may review solar grid storage incentives amid shipping talks",
                    "source": "NHK World",
                    "url": "https://example.com/jp-1",
                    "publishedAtMs": 1796200000000,
                    "eventScore": 0.64,
                    "matchedTerms": ["energy", "shipping", "talks"],
                    "greenEnergyTerms": ["solar", "grid"],
                    "corroborations": 1,
                    "origin": "NHK_WORLD",
                }
            ],
            "mlSignals": {
                "rvol": 1.48,
                "marketIndicator": "Directional shift",
                "horizonLabel": "Past 4 Years",
                "slopePct": 1.15,
                "forecastPct": 1.42,
                "likelihoodPct": 62.5,
                "newsPressure": 0.44,
                "stance": "ALERT",
                "swarmAccuracyPct": 68.3,
                "swarmGuessesCount": 60,
                "expectedDate": "December 3, 2026",
                "expectedTimeRange": "14:00–15:30 UTC",
                "solarAvgMjM2": 13.8,
                "solarAnomalyPct": 4.2,
                "sweetSpot": {
                    "temperature": 1.45,
                    "plattA": 0.85,
                    "plattB": 0.0,
                    "calibratedLikelihoodFloor": 25.0,
                    "calibratedLikelihoodCap": 82.0,
                },
            },
            "allSourcesSummary": {
                "activeFeeds": ["Google News JP", "NHK World", "GDELT DOC 2.0", "Open-Meteo Solar"],
                "excludedConfirmedCount": 7,
            },
            "rvolAssets": [
                {"symbol": "BTCUSDT", "rvol": 1.48, "priceChangePct": 1.2, "regime": "BREAKOUT_DRIFT"},
                {"symbol": "ETHUSDT", "rvol": 1.62, "priceChangePct": 1.8, "regime": "ACCUMULATION"},
            ],
        }
        proc = subprocess.run(
            [sys.executable, str(COMPOSER)],
            input=json.dumps(payload),
            text=True,
            capture_output=True,
            check=True,
        )
        out = json.loads(proc.stdout)
        self.assertEqual(out["model"], "next-moves-local-ml-v2")
        self.assertEqual(len(out["articles"]), 1)
        self.assertGreaterEqual(len(out["scenarioArticles"]), 6)

        for art in out["articles"] + out["scenarioArticles"]:
            self.assertEqual(len(art["paragraphs"]), 6)
            self.assertGreaterEqual(art["likelihoodPct"], 20.0)
            self.assertLessEqual(art["likelihoodPct"], 88.0)
            self.assertNotIn("http://", art["greenEnergyLink"].lower())
            self.assertNotIn("https://", art["greenEnergyLink"].lower())
            self.assertTrue(art["byAi"])

    def test_upgraded_ensemble_meets_50x_and_preserves_accuracy(self):
        import numpy as np
        sys.path.insert(0, str(ROOT))
        from upgraded_ensemble import train_and_evaluate_v3

        rng = np.random.default_rng(7)
        n = 180
        t = np.arange(n, dtype=np.float64)
        closes = 100.0 + 0.15 * t + 2.5 * np.sin(t * 0.25) + rng.normal(0.0, 0.05, size=n)
        highs = closes + np.abs(rng.normal(0.2, 0.05, size=n))
        lows = closes - np.abs(rng.normal(0.2, 0.05, size=n))
        volumes = rng.uniform(1000.0, 4000.0, size=n)

        res = train_and_evaluate_v3(closes, highs, lows, volumes, epochs=12)
        self.assertGreaterEqual(res["paramCount"], 8050)
        self.assertEqual(res["featureDim"], 32)
        self.assertGreater(res["accuracyPct"], 50.0)
        self.assertLess(res["brierScore"], 0.30)

    def test_river_stream_learner_learns_incrementally_signal_only(self):
        river_script = ROOT / "river_stream_learner.py"
        payload = {
            "ticks": [
                {"symbol": "BTCUSDT", "price": 95000.0, "rvol": 1.42, "momentumPct": 1.1, "newsPressure": 0.45},
                {"symbol": "BTCUSDT", "price": 95180.0, "rvol": 1.56, "momentumPct": 1.4, "newsPressure": 0.48},
                {"symbol": "ETHUSDT", "price": 3400.0, "rvol": 1.25, "momentumPct": 0.8, "newsPressure": 0.42},
                {"symbol": "ETHUSDT", "price": 3425.0, "rvol": 1.61, "momentumPct": 1.5, "newsPressure": 0.50},
            ]
        }
        proc = subprocess.run(
            [sys.executable, str(river_script)],
            input=json.dumps(payload),
            text=True,
            capture_output=True,
            check=True,
        )
        out = json.loads(proc.stdout)
        self.assertFalse(out["tradeExecutionEnabled"])
        self.assertTrue(out["noTxMode"])
        self.assertGreaterEqual(out["ticksSeen"], 4)
        self.assertEqual(len(out["signals"]), 4)
        for sig in out["signals"]:
            self.assertFalse(sig["tradeExecutionEnabled"])
            self.assertIn(sig["stance"], ("ALERT", "WATCH", "HOLD"))


if __name__ == "__main__":
    unittest.main()
