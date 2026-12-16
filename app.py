
import os
import secrets
import hashlib
from functools import wraps

from flask import (
    Flask, jsonify, render_template, request, redirect, url_for, g
)
from werkzeug.security import check_password_hash, generate_password_hash

from database import init_db, get_db, update_bin_level


def create_app(test_config=None):
    app = Flask(__name__)

    app.config.update(
        SECRET_KEY=os.environ.get("SECRET_KEY", "dev-only-change-this"),
        DATABASE=os.environ.get(
            "DATABASE_PATH",
            os.path.join(app.instance_path, "waste_management.db")
        ),
    )

    if test_config:
        app.config.update(test_config)

    os.makedirs(app.instance_path, exist_ok=True)
    init_db(app)

    # ---------------- TOKEN AUTHENTICATION ----------------

    def get_current_user():
        if hasattr(g, "current_user"):
            return g.current_user

        auth_header = request.headers.get("Authorization", "")
        if not auth_header.startswith("Bearer "):
            g.current_user = None
            return None

        token = auth_header[7:].strip()

        if not token:
            g.current_user = None
            return None

        token_hash = hashlib.sha256(token.encode()).hexdigest()

        user = get_db().execute("""
            SELECT users.id, users.username, users.role,
                   users.worker_id, auth_tokens.token_hash
            FROM auth_tokens
            JOIN users ON users.id = auth_tokens.user_id
            WHERE auth_tokens.token_hash = ?
        """, (token_hash,)).fetchone()

        g.current_user = user
        return user

    def login_required(func):
        @wraps(func)
        def wrapper(*args, **kwargs):
            if not get_current_user():
                return jsonify(error="Please log in first."), 401
            return func(*args, **kwargs)
        return wrapper

    def admin_required(func):
        @wraps(func)
        def wrapper(*args, **kwargs):
            user = get_current_user()

            if not user:
                return jsonify(error="Please log in first."), 401

            if user["role"] != "admin":
                return jsonify(error="Admin access required."), 403

            return func(*args, **kwargs)
        return wrapper

    def worker_required(func):
        @wraps(func)
        def wrapper(*args, **kwargs):
            user = get_current_user()

            if not user:
                return jsonify(error="Please log in first."), 401

            if user["role"] != "worker":
                return jsonify(error="Worker access required."), 403

            return func(*args, **kwargs)
        return wrapper

    # ---------------- LOGIN AND PAGE ROUTES ----------------

    @app.get("/")
    def index():
        return redirect(url_for("login"))

    @app.route("/login", methods=["GET", "POST"])
    def login():
        if request.method == "GET":
            return render_template("login.html")

        data = request.get_json(silent=True)

        if data is None:
            data = request.form

        username = str(data.get("username", "")).strip()
        password = data.get("password", "")

        if not username or not password:
            return jsonify(
                error="Enter both username and password."
            ), 400

        user = get_db().execute(
            "SELECT * FROM users WHERE username = ?",
            (username,)
        ).fetchone()

        if not user or not check_password_hash(
            user["password_hash"], password
        ):
            return jsonify(
                error="Invalid username or password."
            ), 401

        if user["role"] == "worker" and user["worker_id"] is None:
            return jsonify(
                error="This worker account is not linked to a worker."
            ), 403

        # Generate a separate token for this login.
        token = secrets.token_urlsafe(32)
        token_hash = hashlib.sha256(token.encode()).hexdigest()

        db = get_db()
        db.execute("""
            INSERT INTO auth_tokens(token_hash, user_id)
            VALUES (?, ?)
        """, (token_hash, user["id"]))
        db.commit()

        return jsonify({
            "token": token,
            "username": user["username"],
            "role": user["role"]
        })

    @app.post("/api/logout")
    @login_required
    def logout():
        user = get_current_user()

        get_db().execute(
            "DELETE FROM auth_tokens WHERE token_hash = ?",
            (user["token_hash"],)
        )
        get_db().commit()

        return jsonify(message="Logged out successfully.")

    @app.get("/api/me")
    @login_required
    def current_user_info():
        user = get_current_user()

        return jsonify({
            "username": user["username"],
            "role": user["role"]
        })

    # Dashboard pages are loaded by the browser.
    # Their APIs perform the actual role and token verification.

    @app.get("/admin")
    def admin_dashboard():
        return render_template("index.html", username="")

    @app.get("/worker")
    def worker_dashboard():
        return render_template("worker.html", username="")

    # ---------------- ADMIN SUMMARY ----------------

    @app.get("/api/summary")
    @admin_required
    def summary():
        db = get_db()
        return jsonify({
            "total_bins": db.execute(
                "SELECT COUNT(*) FROM bins"
            ).fetchone()[0],
            "full_bins": db.execute(
                "SELECT COUNT(*) FROM bins WHERE fill_level >= 90"
            ).fetchone()[0],
            "almost_full_bins": db.execute(
                "SELECT COUNT(*) FROM bins WHERE fill_level >= 70 AND fill_level < 90"
            ).fetchone()[0],
            "normal_bins": db.execute(
                "SELECT COUNT(*) FROM bins WHERE fill_level < 70"
            ).fetchone()[0],
            "workers": db.execute(
                "SELECT COUNT(*) FROM workers"
            ).fetchone()[0],
            "pending_collections": db.execute(
                "SELECT COUNT(*) FROM collections WHERE collection_status='Pending'"
            ).fetchone()[0],
            "completed_collections": db.execute(
                "SELECT COUNT(*) FROM collections WHERE collection_status='Completed'"
            ).fetchone()[0],
        })

    # ---------------- BIN MANAGEMENT ----------------

    @app.get("/api/bins")
    @admin_required
    def bins():
        rows = get_db().execute(
            "SELECT * FROM bins ORDER BY id"
        ).fetchall()
        return jsonify([dict(row) for row in rows])

    @app.put("/api/bins/<int:bin_id>/reading")
    @admin_required
    def manual_reading(bin_id):
        data = request.get_json(silent=True) or {}

        try:
            level = int(data.get("fill_level"))
        except (TypeError, ValueError):
            return jsonify(
                error="Fill level must be a whole number from 0 to 100."
            ), 400

        if not 0 <= level <= 100:
            return jsonify(
                error="Fill level must be between 0 and 100."
            ), 400

        if not update_bin_level(bin_id, level):
            return jsonify(error="Bin not found."), 404

        return jsonify(
            message="Simulated reading saved.",
            bin_id=bin_id,
            fill_level=level
        )

    @app.post("/api/simulation/step")
    @admin_required
    def simulation_step():
        import random

        db = get_db()
        rows = db.execute(
            "SELECT id, fill_level FROM bins"
        ).fetchall()

        changed = []

        for row in rows:
            level = min(100, row["fill_level"] + random.randint(1, 4))
            update_bin_level(row["id"], level, db=db)
            changed.append({
                "id": row["id"],
                "fill_level": level
            })

        return jsonify(
            message="Automatic simulation step completed.",
            bins=changed
        )

    # ---------------- WORKER MANAGEMENT ----------------

    @app.get("/api/workers")
    @admin_required
    def workers():
        rows = get_db().execute(
            "SELECT * FROM workers ORDER BY name"
        ).fetchall()
        return jsonify([dict(row) for row in rows])

    @app.post("/api/workers")
    @admin_required
    def add_worker():
        data = request.get_json(silent=True) or {}

        name = str(data.get("name", "")).strip()
        phone = str(data.get("phone", "")).strip()
        username = str(data.get("username", "")).strip()
        password = data.get("password", "")

        if not name or not username or not password:
            return jsonify(
                error="Name, username and password are required."
            ), 400

        if len(username) < 3:
            return jsonify(
                error="Username must contain at least 3 characters."
            ), 400

        if len(password) < 8:
            return jsonify(
                error="Password must contain at least 8 characters."
            ), 400

        db = get_db()

        try:
            cur = db.execute(
                "INSERT INTO workers(name, phone) VALUES (?, ?)",
                (name, phone)
            )
            worker_id = cur.lastrowid

            db.execute("""
                INSERT INTO users
                (username, password_hash, role, worker_id)
                VALUES (?, ?, 'worker', ?)
            """, (
                username,
                generate_password_hash(password),
                worker_id
            ))

            db.commit()

        except Exception as error:
            db.rollback()

            if "UNIQUE constraint failed: users.username" in str(error):
                return jsonify(
                    error="That username already exists. Choose another."
                ), 409

            return jsonify(error="Could not create worker account."), 400

        return jsonify(
            message="Worker and login account created.",
            id=worker_id,
            username=username
        ), 201

    @app.delete("/api/workers/<int:worker_id>")
    @admin_required
    def delete_worker(worker_id):
        db = get_db()

        used = db.execute("""
            SELECT COUNT(*) FROM collections
            WHERE worker_id = ? AND collection_status = 'Pending'
        """, (worker_id,)).fetchone()[0]

        if used:
            return jsonify(
                error="This worker has pending collection tasks. Complete them before deleting."
            ), 409

        cur = db.execute(
            "DELETE FROM workers WHERE id = ?",
            (worker_id,)
        )
        db.commit()

        if cur.rowcount == 0:
            return jsonify(error="Worker not found."), 404

        return jsonify(message="Worker and linked login account deleted.")

    # ---------------- COLLECTION MANAGEMENT ----------------

    @app.get("/api/collections")
    @admin_required
    def collections():
        rows = get_db().execute("""
            SELECT c.id, c.bin_id, b.location, b.fill_level,
                   c.worker_id, w.name AS worker_name,
                   c.collection_status, c.assigned_date,
                   c.completed_date
            FROM collections c
            JOIN bins b ON b.id = c.bin_id
            JOIN workers w ON w.id = c.worker_id
            ORDER BY c.id DESC
        """).fetchall()

        return jsonify([dict(row) for row in rows])

    @app.post("/api/collections")
    @admin_required
    def assign_collection():
        data = request.get_json(silent=True) or {}

        try:
            bin_id = int(data.get("bin_id"))
            worker_id = int(data.get("worker_id"))
        except (TypeError, ValueError):
            return jsonify(
                error="Choose a valid bin and worker."
            ), 400

        db = get_db()

        bin_row = db.execute(
            "SELECT * FROM bins WHERE id = ?", (bin_id,)
        ).fetchone()

        worker = db.execute(
            "SELECT * FROM workers WHERE id = ?", (worker_id,)
        ).fetchone()

        if not bin_row or not worker:
            return jsonify(
                error="Selected bin or worker does not exist."
            ), 404

        if bin_row["fill_level"] < 70:
            return jsonify(
                error="Collection can be assigned when the bin is at least 70% full."
            ), 400

        pending = db.execute("""
            SELECT id FROM collections
            WHERE bin_id = ? AND collection_status = 'Pending'
        """, (bin_id,)).fetchone()

        if pending:
            return jsonify(
                error="This bin already has a pending collection."
            ), 409

        cur = db.execute("""
            INSERT INTO collections(
                bin_id,
                worker_id,
                assigned_fill_level
            )
            VALUES (?, ?, ?)
        """, (bin_id, worker_id, bin_row["fill_level"]))

        db.commit()

        return jsonify(
            message="Collection assigned successfully.",
            id=cur.lastrowid
        ), 201

    @app.put("/api/collections/<int:collection_id>/complete")
    @admin_required
    def complete_collection(collection_id):
        db = get_db()

        task = db.execute("""
            SELECT * FROM collections
            WHERE id = ? AND collection_status = 'Pending'
        """, (collection_id,)).fetchone()

        if not task:
            return jsonify(
                error="Pending collection task not found."
            ), 404

        db.execute("""
            UPDATE collections
            SET collection_status = 'Completed',
                completed_date = CURRENT_TIMESTAMP
            WHERE id = ?
        """, (collection_id,))

        update_bin_level(task["bin_id"], 0, db=db)
        db.commit()

        return jsonify(
            message="Collection completed. Bin level reset to 0%."
        )

    # ---------------- WORKER TASKS ----------------

    @app.get("/api/my-tasks")
    @worker_required
    def my_tasks():
        worker_id = get_current_user()["worker_id"]

        rows = get_db().execute("""
            SELECT c.id, c.bin_id, b.location, b.fill_level,
                   c.collection_status, c.assigned_date,
                   c.completed_date
            FROM collections c
            JOIN bins b ON b.id = c.bin_id
            WHERE c.worker_id = ?
            ORDER BY c.id DESC
        """, (worker_id,)).fetchall()

        return jsonify([dict(row) for row in rows])

    @app.put("/api/my-tasks/<int:collection_id>/complete")
    @worker_required
    def worker_complete_task(collection_id):
        db = get_db()
        worker_id = get_current_user()["worker_id"]

        task = db.execute("""
            SELECT * FROM collections
            WHERE id = ?
              AND worker_id = ?
              AND collection_status = 'Pending'
        """, (collection_id, worker_id)).fetchone()

        if not task:
            return jsonify(
                error="Pending task not found in your assignments."
            ), 404

        db.execute("""
            UPDATE collections
            SET collection_status = 'Completed',
                completed_date = CURRENT_TIMESTAMP
            WHERE id = ?
        """, (collection_id,))

        update_bin_level(task["bin_id"], 0, db=db)
        db.commit()

        return jsonify(
            message="Your assigned collection task is completed."
        )

    # ---------------- HISTORY AND ALERTS ----------------

    @app.get("/api/history")
    @admin_required
    def history():
        rows = get_db().execute("""
            SELECT c.id, b.location, w.name AS worker_name,
                   c.assigned_date, c.completed_date,
                   c.collection_status
            FROM collections c
            JOIN bins b ON b.id = c.bin_id
            JOIN workers w ON w.id = c.worker_id
            WHERE c.collection_status = 'Completed'
            ORDER BY c.completed_date DESC, c.id DESC
        """).fetchall()

        return jsonify([dict(row) for row in rows])

    @app.get("/api/alerts")
    @admin_required
    def alerts():
        db = get_db()

        high_bins = db.execute("""
            SELECT id, location, fill_level, status
            FROM bins
            WHERE fill_level >= 70
            ORDER BY fill_level DESC
        """).fetchall()

        result = []

        for row in high_bins:
            pending = db.execute("""
                SELECT id FROM collections
                WHERE bin_id = ?
                  AND collection_status = 'Pending'
            """, (row["id"],)).fetchone()

            result.append({
                **dict(row),
                "collection_assigned": bool(pending)
            })

        return jsonify(result)

    return app


app = create_app()


if __name__ == "__main__":
    app.run(
        host="0.0.0.0",
        port=int(os.environ.get("PORT", 5000)),
        debug=os.environ.get("FLASK_DEBUG") == "1"
    )
