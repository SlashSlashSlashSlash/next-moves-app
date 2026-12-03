#!/usr/bin/env python3
"""
Local SQLite (SQL) Offline Store for Next Moves Native Desktop App.
Persists pretrain runs, RVOL subswarm tickers, sub-sub-swarm ticker relations,
and AI-predicted + unconfirmed articles into agent_memory/next_moves_offline.db.
"""

from __future__ import annotations

import json
import sqlite3
import sys
import time
from pathlib import Path
from typing import Any

DEFAULT_DB = Path(__file__).resolve().parents[2] / "agent_memory" / "next_moves_offline.db"

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS articles (
    id TEXT PRIMARY KEY,
    country TEXT NOT NULL,
    article_kind TEXT NOT NULL,
    topic TEXT NOT NULL,
    section TEXT NOT NULL,
    headline TEXT NOT NULL,
    deck TEXT NOT NULL,
    body_json TEXT NOT NULL,
    likelihood_pct REAL NOT NULL,
    importance_score REAL NOT NULL,
    importance_rank INTEGER NOT NULL,
    expected_date TEXT,
    expected_time_range TEXT,
    sources_json TEXT NOT NULL,
    updated_at_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS rvol_tickers (
    symbol TEXT PRIMARY KEY,
    base_asset TEXT NOT NULL,
    last_price REAL NOT NULL,
    price_change_pct REAL NOT NULL,
    rvol REAL NOT NULL,
    z_score REAL NOT NULL,
    regime TEXT NOT NULL,
    updated_at_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS ticker_relations (
    pair_key TEXT PRIMARY KEY,
    source_symbol TEXT NOT NULL,
    target_symbol TEXT NOT NULL,
    return_corr REAL NOT NULL,
    cosine_sim REAL NOT NULL,
    relation_type TEXT NOT NULL,
    updated_at_ms INTEGER NOT NULL
);
"""


def init_db(db_path: Path = DEFAULT_DB) -> sqlite3.Connection:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path))
    conn.executescript(SCHEMA_SQL)
    conn.commit()
    return conn


def save_bundle(payload: dict[str, Any], db_path: Path = DEFAULT_DB) -> dict[str, Any]:
    conn = init_db(db_path)
    now_ms = int(time.time() * 1000)
    country = str(payload.get("countryName", "United States"))
    articles = payload.get("articles") or []
    rvol_assets = payload.get("rvolAssets") or []
    relations = payload.get("subSubSwarmRelations") or []

    with conn:
        conn.execute(
            "INSERT OR REPLACE INTO meta(key, value, updated_at_ms) VALUES (?, ?, ?)",
            ("last_country", country, now_ms),
        )
        if payload.get("pretrain"):
            conn.execute(
                "INSERT OR REPLACE INTO meta(key, value, updated_at_ms) VALUES (?, ?, ?)",
                ("last_pretrain", json.dumps(payload["pretrain"]), now_ms),
            )

        for idx, art in enumerate(articles):
            conn.execute(
                """INSERT OR REPLACE INTO articles(
                    id, country, article_kind, topic, section, headline, deck, body_json,
                    likelihood_pct, importance_score, importance_rank, expected_date,
                    expected_time_range, sources_json, updated_at_ms
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    str(art.get("id", f"art-{idx}")),
                    country,
                    str(art.get("articleKind", "AI_PREDICTION")),
                    str(art.get("topic", "GENERAL")),
                    str(art.get("section", "World")),
                    str(art.get("headline", "")),
                    str(art.get("deck", "")),
                    json.dumps(art.get("bodyParagraphs") or art.get("paragraphs") or []),
                    float(art.get("likelihoodPct", 55.0)),
                    float(art.get("importanceScore", 70.0)),
                    int(art.get("importanceRank", idx + 1)),
                    str(art.get("expectedDate", "")),
                    str(art.get("expectedTimeRange", "")),
                    json.dumps(art.get("sources") or []),
                    now_ms,
                ),
            )

        for asset in rvol_assets:
            conn.execute(
                """INSERT OR REPLACE INTO rvol_tickers(
                    symbol, base_asset, last_price, price_change_pct, rvol, z_score, regime, updated_at_ms
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    str(asset.get("symbol", "")),
                    str(asset.get("baseAsset", "")),
                    float(asset.get("lastPrice", 0.0)),
                    float(asset.get("priceChangePct", 0.0)),
                    float(asset.get("rvol", 1.0)),
                    float(asset.get("zScore", 0.0)),
                    str(asset.get("regime", "QUIET")),
                    now_ms,
                ),
            )

        for rel in relations:
            s = str(rel.get("sourceSymbol", ""))
            t = str(rel.get("targetSymbol", ""))
            conn.execute(
                """INSERT OR REPLACE INTO ticker_relations(
                    pair_key, source_symbol, target_symbol, return_corr, cosine_sim, relation_type, updated_at_ms
                ) VALUES (?, ?, ?, ?, ?, ?, ?)""",
                (
                    f"{s}::{t}",
                    s,
                    t,
                    float(rel.get("returnCorrelation", 0.0)),
                    float(rel.get("cosineSimilarity", 0.5)),
                    str(rel.get("relationType", "WEAK_LINK")),
                    now_ms,
                ),
            )
    conn.close()
    return {"saved": True, "articles": len(articles), "rvolTickers": len(rvol_assets), "relations": len(relations)}


def load_bundle(country: str | None = None, db_path: Path = DEFAULT_DB) -> dict[str, Any]:
    conn = init_db(db_path)
    cur = conn.cursor()
    meta_rows = dict((r[0], r[1]) for r in cur.execute("SELECT key, value FROM meta").fetchall())
    target_country = country or meta_rows.get("last_country", "United States")

    art_rows = cur.execute(
        """SELECT id, country, article_kind, topic, section, headline, deck, body_json,
                  likelihood_pct, importance_score, importance_rank, expected_date,
                  expected_time_range, sources_json
           FROM articles WHERE country = ? ORDER BY importance_rank ASC, importance_score DESC LIMIT 40""",
        (target_country,),
    ).fetchall()
    if not art_rows:
        art_rows = cur.execute(
            """SELECT id, country, article_kind, topic, section, headline, deck, body_json,
                      likelihood_pct, importance_score, importance_rank, expected_date,
                      expected_time_range, sources_json
               FROM articles ORDER BY updated_at_ms DESC, importance_rank ASC LIMIT 40"""
        ).fetchall()

    articles = [
        {
            "id": r[0],
            "countryName": r[1],
            "articleKind": r[2],
            "topic": r[3],
            "section": r[4],
            "headline": r[5],
            "deck": r[6],
            "bodyParagraphs": json.loads(r[7]),
            "likelihoodPct": r[8],
            "importanceScore": r[9],
            "importanceRank": r[10],
            "expectedDate": r[11],
            "expectedTimeRange": r[12],
            "sources": json.loads(r[13]),
        }
        for r in art_rows
    ]

    rvol_rows = cur.execute(
        "SELECT symbol, base_asset, last_price, price_change_pct, rvol, z_score, regime FROM rvol_tickers ORDER BY rvol DESC"
    ).fetchall()
    rvol_assets = [
        {
            "symbol": r[0],
            "baseAsset": r[1],
            "lastPrice": r[2],
            "priceChangePct": r[3],
            "rvol": r[4],
            "zScore": r[5],
            "regime": r[6],
        }
        for r in rvol_rows
    ]

    rel_rows = cur.execute(
        "SELECT source_symbol, target_symbol, return_corr, cosine_sim, relation_type FROM ticker_relations ORDER BY ABS(return_corr) DESC LIMIT 18"
    ).fetchall()
    relations = [
        {
            "sourceSymbol": r[0],
            "targetSymbol": r[1],
            "returnCorrelation": r[2],
            "cosineSimilarity": r[3],
            "relationType": r[4],
        }
        for r in rel_rows
    ]

    conn.close()
    return {
        "offlineDb": str(db_path),
        "countryName": target_country,
        "pretrain": json.loads(meta_rows["last_pretrain"]) if "last_pretrain" in meta_rows else None,
        "articles": articles,
        "rvolAssets": rvol_assets,
        "subSubSwarmRelations": relations,
    }


def main() -> None:
    cmd = sys.argv[1] if len(sys.argv) > 1 else "load"
    if cmd == "save":
        payload = json.loads(sys.stdin.read() or "{}")
        print(json.dumps(save_bundle(payload)))
    else:
        country = sys.argv[2] if len(sys.argv) > 2 else None
        print(json.dumps(load_bundle(country)))


if __name__ == "__main__":
    main()
