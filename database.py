
import sqlite3
from flask import current_app, g
from werkzeug.security import generate_password_hash

SEED_BINS = [
    ("VVCE Main Block", 85),
    ("VVCE Canteen", 45),
    ("VVCE Library", 95),
    ("VVCE Parking Area", 30),
]

SEED_WORKERS = [
    ("Ramesh", "9000000001"),
    ("Suresh", "9000000002"),
]


def status_for(level):
    if level >= 90:
        return "Full"
    if level >= 70:
        return "Almost Full"
    return "Normal"


def get_db():
    if "db" not in g:
        g.db = sqlite3.connect(current_app.config["DATABASE"])
        g.db.row_factory = sqlite3.Row
        g.db.execute("PRAGMA foreign_keys = ON")
    return g.db


def close_db(_error=None):
    db = g.pop("db", None)
    if db is not None:
        db.close()


def init_db(app):
    with app.app_context():
        db = get_db()

        db.executescript("""
        CREATE TABLE IF NOT EXISTS bins (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            location TEXT NOT NULL,
            fill_level INTEGER NOT NULL DEFAULT 0
                CHECK(fill_level BETWEEN 0 AND 100),
            status TEXT NOT NULL DEFAULT 'Normal',
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS workers (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            phone TEXT DEFAULT '',
            availability TEXT NOT NULL DEFAULT 'Available'
        );

        CREATE TABLE IF NOT EXISTS collections (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            bin_id INTEGER NOT NULL REFERENCES bins(id),
            worker_id INTEGER NOT NULL REFERENCES workers(id),
            collection_status TEXT NOT NULL DEFAULT 'Pending',
            assigned_date TEXT DEFAULT CURRENT_TIMESTAMP,
            completed_date TEXT
        );

        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT NOT NULL UNIQUE,
            password_hash TEXT NOT NULL,
            role TEXT NOT NULL CHECK(role IN ('admin', 'worker')),
            worker_id INTEGER UNIQUE REFERENCES workers(id)
                ON DELETE CASCADE,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS auth_tokens (
            token_hash TEXT PRIMARY KEY,
            user_id INTEGER NOT NULL REFERENCES users(id)
                ON DELETE CASCADE,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        );
        """)

        # Add assigned_fill_level without deleting existing records.
        columns = [
            row["name"]
            for row in db.execute(
                "PRAGMA table_info(collections)"
            ).fetchall()
        ]

        if "assigned_fill_level" not in columns:
            db.execute("""
                ALTER TABLE collections
                ADD COLUMN assigned_fill_level INTEGER
            """)

        # Add sample bins only if the table is empty.
        if db.execute("SELECT COUNT(*) FROM bins").fetchone()[0] == 0:
            db.executemany(
                "INSERT INTO bins(location, fill_level, status) VALUES (?, ?, ?)",
                [
                    (location, level, status_for(level))
                    for location, level in SEED_BINS
                ]
            )

        # Add sample workers only if the table is empty.
        if db.execute("SELECT COUNT(*) FROM workers").fetchone()[0] == 0:
            db.executemany(
                "INSERT INTO workers(name, phone) VALUES (?, ?)",
                SEED_WORKERS
            )

        # Create the demo admin only if it does not exist.
        db.execute("""
            INSERT OR IGNORE INTO users
            (username, password_hash, role)
            VALUES (?, ?, 'admin')
        """, (
            "admin",
            generate_password_hash("EcoTrack@123")
        ))

        # Create login accounts for workers who do not have one.
        workers = db.execute(
            "SELECT id FROM workers ORDER BY id"
        ).fetchall()

        for worker in workers:
            worker_id = worker["id"]

            db.execute("""
                INSERT OR IGNORE INTO users
                (username, password_hash, role, worker_id)
                VALUES (?, ?, 'worker', ?)
            """, (
                f"worker{worker_id}",
                generate_password_hash("Worker@123"),
                worker_id
            ))

        db.commit()

    app.teardown_appcontext(close_db)


def update_bin_level(bin_id, level, db=None):
    db = db or get_db()

    cur = db.execute(
        """
        UPDATE bins
        SET fill_level = ?, status = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
        """,
        (level, status_for(level), bin_id)
    )

    db.commit()
    return cur.rowcount > 0
