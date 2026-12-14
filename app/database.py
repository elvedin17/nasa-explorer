"""Small SQLite store for the user's saved APOD pictures."""

import json
import os
import sqlite3
from pathlib import Path


DATABASE_PATH = Path(
    os.environ.get(
        "NASA_EXPLORER_DATABASE",
        str(Path(__file__).resolve().parent / "favorites.sqlite3"),
    )
)


def _connect():
    DATABASE_PATH.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(DATABASE_PATH, timeout=10)
    connection.row_factory = sqlite3.Row
    return connection


def initialize_database():
    with _connect() as connection:
        connection.execute(
            """CREATE TABLE IF NOT EXISTS favorites (
                date TEXT PRIMARY KEY,
                picture_json TEXT NOT NULL,
                saved_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            )"""
        )


def get_favorites():
    with _connect() as connection:
        rows = connection.execute(
            "SELECT picture_json FROM favorites ORDER BY date DESC"
        ).fetchall()
    return [json.loads(row["picture_json"]) for row in rows]


def save_favorite(picture):
    with _connect() as connection:
        connection.execute(
            "INSERT OR REPLACE INTO favorites (date, picture_json) VALUES (?, ?)",
            (picture["date"], json.dumps(picture, ensure_ascii=False)),
        )


def remove_favorite(date):
    with _connect() as connection:
        cursor = connection.execute("DELETE FROM favorites WHERE date = ?", (date,))
        return cursor.rowcount > 0


initialize_database()
