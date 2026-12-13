"""Full Lightroom-Style SQLite Catalog: Assets, Virtual Copies, Collections, Smart Collections, Keywords."""

from __future__ import annotations

import json
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from app.core.raw_loader import (
    compute_file_hash,
    ensure_develop_preview_16bit,
    ensure_proxy_and_thumbnail,
    extract_exif,
    is_supported_image,
)
from app.core.recipe import EditRecipe


def _utcnow() -> str:
    return datetime.now(timezone.utc).isoformat()


class CatalogDB:
    def __init__(self, db_path: Path, cache_dir: Path) -> None:
        self.db_path = db_path
        self.cache_dir = cache_dir
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        self._init_db()

    def get_active_file_hashes(self) -> set[str]:
        """Return all file_hash values currently referenced by assets in this catalog."""
        with self._connect() as conn:
            rows = conn.execute("SELECT DISTINCT file_hash FROM assets").fetchall()
            return {str(r["file_hash"]) for r in rows if r["file_hash"]}

    def get_active_vc_ids(self) -> set[str]:
        """Return all virtual_copy IDs currently in this catalog (for edited_thumb retention)."""
        with self._connect() as conn:
            rows = conn.execute("SELECT id FROM virtual_copies").fetchall()
            return {str(r["id"]) for r in rows if r["id"]}

    def set_cache_dir(self, new_cache_dir: Path) -> None:
        """Switch active cache_dir live and update stored proxy_path/thumb_path records."""
        new_cache_dir.mkdir(parents=True, exist_ok=True)
        self.cache_dir = new_cache_dir
        with self._connect() as conn:
            rows = conn.execute("SELECT id, file_hash FROM assets").fetchall()
            updates = [
                (
                    str(new_cache_dir / f"{r['file_hash']}_proxy8.jpg"),
                    str(new_cache_dir / f"{r['file_hash']}_thumb.jpg"),
                    r["id"],
                )
                for r in rows
            ]
            if updates:
                conn.executemany(
                    "UPDATE assets SET proxy_path = ?, thumb_path = ? WHERE id = ?",
                    updates,
                )
            conn.commit()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA synchronous=NORMAL;")
        conn.execute("PRAGMA temp_store=MEMORY;")
        conn.execute("PRAGMA cache_size=-32000;")
        conn.execute("PRAGMA foreign_keys=ON;")
        return conn

    def _init_db(self) -> None:
        with self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS assets (
                    id TEXT PRIMARY KEY,
                    file_path TEXT UNIQUE NOT NULL,
                    file_name TEXT NOT NULL,
                    file_hash TEXT NOT NULL,
                    capture_time TEXT,
                    camera_model TEXT,
                    lens_model TEXT,
                    iso INTEGER,
                    shutter TEXT,
                    aperture REAL,
                    focal_length REAL,
                    width INTEGER NOT NULL,
                    height INTEGER NOT NULL,
                    proxy_path TEXT NOT NULL,
                    thumb_path TEXT NOT NULL,
                    imported_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS virtual_copies (
                    id TEXT PRIMARY KEY,
                    asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
                    copy_name TEXT NOT NULL,
                    is_master INTEGER NOT NULL DEFAULT 0,
                    rating INTEGER NOT NULL DEFAULT 0,
                    color_label TEXT NOT NULL DEFAULT 'none',
                    pick_flag TEXT NOT NULL DEFAULT 'unflagged',
                    recipe_json TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS collections (
                    id TEXT PRIMARY KEY,
                    name TEXT UNIQUE NOT NULL,
                    is_smart INTEGER NOT NULL DEFAULT 0,
                    rules_json TEXT,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS collection_items (
                    collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
                    virtual_copy_id TEXT NOT NULL REFERENCES virtual_copies(id) ON DELETE CASCADE,
                    PRIMARY KEY (collection_id, virtual_copy_id)
                );

                CREATE TABLE IF NOT EXISTS keywords (
                    id TEXT PRIMARY KEY,
                    name TEXT UNIQUE NOT NULL
                );

                CREATE TABLE IF NOT EXISTS asset_keywords (
                    asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
                    keyword_id TEXT NOT NULL REFERENCES keywords(id) ON DELETE CASCADE,
                    PRIMARY KEY (asset_id, keyword_id)
                );

                CREATE TABLE IF NOT EXISTS presets (
                    id TEXT PRIMARY KEY,
                    name TEXT UNIQUE NOT NULL,
                    category TEXT NOT NULL DEFAULT 'User',
                    recipe_json TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS snapshots (
                    id TEXT PRIMARY KEY,
                    virtual_copy_id TEXT NOT NULL REFERENCES virtual_copies(id) ON DELETE CASCADE,
                    name TEXT NOT NULL,
                    recipe_json TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS proofing_galleries (
                    id TEXT PRIMARY KEY,
                    token TEXT UNIQUE NOT NULL,
                    title TEXT NOT NULL,
                    pin TEXT NOT NULL DEFAULT '',
                    watermark_text TEXT NOT NULL DEFAULT 'PROOF · AMEZI STUDIO',
                    item_ids_json TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_vc_asset_id ON virtual_copies(asset_id);
                CREATE INDEX IF NOT EXISTS idx_vc_cull_filter ON virtual_copies(pick_flag, rating, color_label);
                CREATE INDEX IF NOT EXISTS idx_assets_file_hash ON assets(file_hash);
                CREATE INDEX IF NOT EXISTS idx_assets_capture_time ON assets(capture_time);
                CREATE INDEX IF NOT EXISTS idx_ak_asset_id ON asset_keywords(asset_id);
                CREATE INDEX IF NOT EXISTS idx_ci_vc_id ON collection_items(virtual_copy_id);

                CREATE INDEX IF NOT EXISTS idx_vc_asset ON virtual_copies(asset_id);
                CREATE INDEX IF NOT EXISTS idx_snap_vc ON snapshots(virtual_copy_id);
                CREATE INDEX IF NOT EXISTS idx_vc_rating ON virtual_copies(rating);
                CREATE INDEX IF NOT EXISTS idx_vc_flag ON virtual_copies(pick_flag);
                CREATE INDEX IF NOT EXISTS idx_assets_camera ON assets(camera_model);
                CREATE INDEX IF NOT EXISTS idx_assets_hash ON assets(file_hash);
                """
            )
            # Phase 21: idempotent migration for AI Smart Culling metadata on assets
            cols = {r["name"] for r in conn.execute("PRAGMA table_info(assets)").fetchall()}
            if "cull_json" not in cols:
                conn.execute("ALTER TABLE assets ADD COLUMN cull_json TEXT")
                conn.commit()
            # Phase 23: idempotent migration for Client Proofing retouch notes on virtual_copies
            vc_cols = {r["name"] for r in conn.execute("PRAGMA table_info(virtual_copies)").fetchall()}
            if "client_note" not in vc_cols:
                conn.execute("ALTER TABLE virtual_copies ADD COLUMN client_note TEXT NOT NULL DEFAULT ''")
                conn.commit()

    def get_preset(self, preset_id: str) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM presets WHERE id = ?", (preset_id,)).fetchone()
        if row:
            return {
                "id": row["id"],
                "name": row["name"],
                "category": row["category"],
                "recipe": json.loads(row["recipe_json"]),
            }
        # Fallback to built-in Film Simulation & Tone presets so Import-with-Preset works for all 54 presets!
        from app.core.film_presets import get_builtin_film_presets

        for bp in get_builtin_film_presets():
            if bp["id"] == preset_id:
                return bp
        return None

    def find_asset_by_hash(self, file_hash: str) -> str | None:
        with self._connect() as conn:
            row = conn.execute("SELECT id FROM assets WHERE file_hash = ?", (file_hash,)).fetchone()
        return row["id"] if row else None

    def import_single_file(
        self,
        fpath: Path,
        *,
        skip_duplicates: bool = True,
        preset_recipe: EditRecipe | None = None,
        keywords: list[str] | None = None,
        build_develop_preview: bool = False,
        preview_max_edge: int = 2048,
    ) -> tuple[dict[str, Any] | None, bool]:
        """
        Import one image file into the catalog.
        Returns (virtual_copy_dict, was_skipped_duplicate).
        """
        resolved = str(fpath.resolve())
        fhash = compute_file_hash(fpath)

        with self._connect() as conn:
            existing_path = conn.execute("SELECT id FROM assets WHERE file_path = ?", (resolved,)).fetchone()
            if existing_path:
                vc = conn.execute(
                    "SELECT id FROM virtual_copies WHERE asset_id = ? AND is_master = 1",
                    (existing_path["id"],),
                ).fetchone()
                return (self.get_virtual_copy(vc["id"]) if vc else None, True)

            if skip_duplicates:
                existing_hash = conn.execute("SELECT id FROM assets WHERE file_hash = ?", (fhash,)).fetchone()
                if existing_hash:
                    return (None, True)

        # Decode proxy & thumbnail outside DB write lock for parallel throughput
        proxy_path, thumb_path, w, h = ensure_proxy_and_thumbnail(fpath, self.cache_dir, fhash)
        if build_develop_preview:
            try:
                ensure_develop_preview_16bit(
                    fpath,
                    self.cache_dir,
                    fhash,
                    raw_settings=(preset_recipe.raw if preset_recipe is not None else None),
                    max_edge=preview_max_edge,
                )
            except Exception:
                # Non-fatal: Develop view will fall back to on-demand decode if preview gen fails
                pass
        exif = extract_exif(fpath)
        asset_id = str(uuid.uuid4())
        vc_id = str(uuid.uuid4())
        now = _utcnow()
        recipe_json = (preset_recipe or EditRecipe()).model_dump_json()

        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO assets (
                    id, file_path, file_name, file_hash, capture_time, camera_model,
                    lens_model, iso, shutter, aperture, focal_length, width, height,
                    proxy_path, thumb_path, imported_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    asset_id,
                    resolved,
                    fpath.name,
                    fhash,
                    exif["capture_time"],
                    exif["camera_model"],
                    exif["lens_model"],
                    exif["iso"],
                    exif["shutter"],
                    exif["aperture"],
                    exif["focal_length"],
                    w,
                    h,
                    str(proxy_path),
                    str(thumb_path),
                    now,
                ),
            )
            conn.execute(
                """
                INSERT INTO virtual_copies (
                    id, asset_id, copy_name, is_master, rating, color_label, pick_flag, recipe_json, updated_at
                ) VALUES (?, ?, 'Master', 1, 0, 'none', 'unflagged', ?, ?)
                """,
                (vc_id, asset_id, recipe_json, now),
            )
            conn.commit()

        if keywords:
            for kw in keywords:
                if kw.strip():
                    self.add_keyword(asset_id, kw.strip())

        return (self.get_virtual_copy(vc_id), False)

    def import_paths(self, paths: list[Path]) -> list[dict[str, Any]]:
        """Import files or folders recursively into the SQLite catalog."""
        files: list[Path] = []
        for p in paths:
            if p.is_dir():
                for child in sorted(p.rglob("*")):
                    if child.is_file() and is_supported_image(child):
                        files.append(child)
            elif p.is_file() and is_supported_image(p):
                files.append(p)

        imported: list[dict[str, Any]] = []
        for fpath in files:
            item, _ = self.import_single_file(fpath, skip_duplicates=False)
            if item is not None:
                imported.append(item)
        return imported

    def _fetch_keywords_map(self, conn: sqlite3.Connection, asset_ids: list[str]) -> dict[str, list[str]]:
        unique_ids = list(dict.fromkeys(asset_ids))
        kw_map: dict[str, list[str]] = {aid: [] for aid in unique_ids}
        if not unique_ids:
            return kw_map
        # Chunk at 500 to stay safely within SQLite's bind parameter limit
        for i in range(0, len(unique_ids), 500):
            chunk = unique_ids[i : i + 500]
            placeholders = ",".join("?" for _ in chunk)
            rows = conn.execute(
                f"""
                SELECT ak.asset_id, k.name
                FROM asset_keywords ak
                JOIN keywords k ON k.id = ak.keyword_id
                WHERE ak.asset_id IN ({placeholders})
                ORDER BY k.name
                """,
                chunk,
            ).fetchall()
            for r in rows:
                kw_map[r["asset_id"]].append(r["name"])
        return kw_map

    def _row_to_item(
        self,
        conn: sqlite3.Connection,
        row: sqlite3.Row,
        keywords_map: dict[str, list[str]] | None = None,
    ) -> dict[str, Any]:
        if keywords_map is not None:
            kw_list = keywords_map.get(row["asset_id"], [])
        else:
            kw_rows = conn.execute(
                """
                SELECT k.name FROM keywords k
                JOIN asset_keywords ak ON ak.keyword_id = k.id
                WHERE ak.asset_id = ?
                ORDER BY k.name
                """,
                (row["asset_id"],),
            ).fetchall()
            kw_list = [r["name"] for r in kw_rows]
        cull_raw = row["cull_json"] if "cull_json" in row.keys() else None
        cull_info = json.loads(cull_raw) if cull_raw else None
        return {
            "id": row["id"],
            "assetId": row["asset_id"],
            "copyName": row["copy_name"],
            "isMaster": bool(row["is_master"]),
            "rating": row["rating"],
            "colorLabel": row["color_label"],
            "pickFlag": row["pick_flag"],
            "recipe": json.loads(row["recipe_json"]),
            "updatedAt": row["updated_at"],
            "filePath": row["file_path"],
            "fileName": row["file_name"],
            "fileHash": row["file_hash"],
            "captureTime": row["capture_time"],
            "cameraModel": row["camera_model"],
            "lensModel": row["lens_model"],
            "iso": row["iso"],
            "shutter": row["shutter"],
            "aperture": row["aperture"],
            "focalLength": row["focal_length"],
            "width": row["width"],
            "height": row["height"],
            "proxyPath": row["proxy_path"],
            "thumbPath": row["thumb_path"],
            "keywords": kw_list,
            "cullInfo": cull_info,
            "clientNote": row["client_note"] if "client_note" in row.keys() and row["client_note"] else "",
        }

    # --- Phase 23: Client Proofing Galleries & Feedback ---
    def create_proofing_gallery(
        self,
        title: str,
        item_ids: list[str],
        pin: str = "",
        watermark_text: str = "PROOF · AMEZI STUDIO",
    ) -> dict[str, Any]:
        gid = str(uuid.uuid4())
        token = uuid.uuid4().hex[:10]
        now = _utcnow()
        clean_ids = list(dict.fromkeys([i for i in item_ids if i]))
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO proofing_galleries (id, token, title, pin, watermark_text, item_ids_json, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (gid, token, title.strip() or "Client Proofing", pin.strip(), watermark_text.strip(), json.dumps(clean_ids), now),
            )
            conn.commit()
        return {
            "id": gid,
            "token": token,
            "title": title.strip() or "Client Proofing",
            "hasPin": bool(pin.strip()),
            "watermarkText": watermark_text.strip(),
            "itemIds": clean_ids,
            "itemCount": len(clean_ids),
            "createdAt": now,
        }

    def list_proofing_galleries(self) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute("SELECT * FROM proofing_galleries ORDER BY created_at DESC").fetchall()
        out: list[dict[str, Any]] = []
        for r in rows:
            ids = json.loads(r["item_ids_json"])
            out.append(
                {
                    "id": r["id"],
                    "token": r["token"],
                    "title": r["title"],
                    "hasPin": bool(r["pin"]),
                    "watermarkText": r["watermark_text"],
                    "itemIds": ids,
                    "itemCount": len(ids),
                    "createdAt": r["created_at"],
                }
            )
        return out

    def get_proofing_gallery_by_token(self, token: str) -> dict[str, Any] | None:
        with self._connect() as conn:
            r = conn.execute("SELECT * FROM proofing_galleries WHERE token = ?", (token,)).fetchone()
        if not r:
            return None
        ids = json.loads(r["item_ids_json"])
        return {
            "id": r["id"],
            "token": r["token"],
            "title": r["title"],
            "pin": r["pin"],
            "hasPin": bool(r["pin"]),
            "watermarkText": r["watermark_text"],
            "itemIds": ids,
            "itemCount": len(ids),
            "createdAt": r["created_at"],
        }

    def delete_proofing_gallery(self, gallery_id: str) -> bool:
        with self._connect() as conn:
            cur = conn.execute("DELETE FROM proofing_galleries WHERE id = ?", (gallery_id,))
            conn.commit()
        return cur.rowcount > 0

    def update_client_feedback(
        self,
        vc_id: str,
        *,
        pick_flag: str | None = None,
        rating: int | None = None,
        client_note: str | None = None,
    ) -> dict[str, Any]:
        fields: list[str] = ["updated_at = ?"]
        params: list[Any] = [_utcnow()]
        if pick_flag is not None and pick_flag in ("pick", "reject", "unflagged"):
            fields.append("pick_flag = ?")
            params.append(pick_flag)
        if rating is not None:
            fields.append("rating = ?")
            params.append(max(0, min(5, int(rating))))
        if client_note is not None:
            fields.append("client_note = ?")
            params.append(str(client_note)[:500])
        params.append(vc_id)
        with self._connect() as conn:
            conn.execute(f"UPDATE virtual_copies SET {', '.join(fields)} WHERE id = ?", params)
            conn.commit()
        return self.get_virtual_copy(vc_id)

    def save_cull_results(self, results_by_asset_id: dict[str, dict[str, Any]]) -> None:
        if not results_by_asset_id:
            return
        with self._connect() as conn:
            conn.executemany(
                "UPDATE assets SET cull_json = ? WHERE id = ?",
                [(json.dumps(info), aid) for aid, info in results_by_asset_id.items()],
            )
            conn.commit()

    def bulk_set_pick_flags(self, vc_flags: list[tuple[str, str]]) -> int:
        if not vc_flags:
            return 0
        now = _utcnow()
        with self._connect() as conn:
            conn.executemany(
                "UPDATE virtual_copies SET pick_flag = ?, updated_at = ? WHERE id = ?",
                [(flag, now, vc_id) for vc_id, flag in vc_flags],
            )
            conn.commit()
        return len(vc_flags)

    def get_virtual_copy(self, vc_id: str) -> dict[str, Any]:
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT vc.*, a.file_path, a.file_name, a.file_hash, a.capture_time,
                       a.camera_model, a.lens_model, a.iso, a.shutter, a.aperture,
                       a.focal_length, a.width, a.height, a.proxy_path, a.thumb_path,
                       a.cull_json
                FROM virtual_copies vc
                JOIN assets a ON a.id = vc.asset_id
                WHERE vc.id = ?
                """,
                (vc_id,),
            ).fetchone()
            if not row:
                raise KeyError(f"Virtual copy {vc_id} not found")
            return self._row_to_item(conn, row)

    def query_items(
        self,
        *,
        min_rating: int | None = None,
        pick_flag: str | None = None,
        color_label: str | None = None,
        keyword: str | None = None,
        search: str | None = None,
        camera_model: str | None = None,
        max_iso: int | None = None,
        collection_id: str | None = None,
        folder: str | None = None,
        sort_by: str = "added",
        sort_dir: str = "desc",
    ) -> list[dict[str, Any]]:
        """Query catalog items supporting Lightroom Culling filters, Folders, Sort, EXIF, Keywords & Collections."""
        clauses: list[str] = []
        params: list[Any] = []
        joins: list[str] = []

        if collection_id:
            with self._connect() as conn:
                col = conn.execute("SELECT * FROM collections WHERE id = ?", (collection_id,)).fetchone()
            if col and col["is_smart"] and col["rules_json"]:
                rules = json.loads(col["rules_json"])
                min_rating = rules.get("minRating", min_rating)
                pick_flag = rules.get("pickFlag", pick_flag)
                color_label = rules.get("colorLabel", color_label)
                keyword = rules.get("keyword", keyword)
                camera_model = rules.get("cameraModel", camera_model)
                max_iso = rules.get("maxIso", max_iso)
            else:
                joins.append("JOIN collection_items ci ON ci.virtual_copy_id = vc.id")
                clauses.append("ci.collection_id = ?")
                params.append(collection_id)

        if min_rating is not None:
            clauses.append("vc.rating >= ?")
            params.append(min_rating)
        if pick_flag:
            clauses.append("vc.pick_flag = ?")
            params.append(pick_flag)
        if color_label:
            clauses.append("vc.color_label = ?")
            params.append(color_label)
        if camera_model:
            clauses.append("a.camera_model LIKE ?")
            params.append(f"%{camera_model}%")
        if max_iso is not None:
            clauses.append("(a.iso IS NOT NULL AND a.iso <= ?)")
            params.append(max_iso)
        if keyword:
            joins.append("JOIN asset_keywords ak ON ak.asset_id = a.id")
            joins.append("JOIN keywords kw ON kw.id = ak.keyword_id")
            clauses.append("LOWER(kw.name) = LOWER(?)")
            params.append(keyword)
        if search:
            clauses.append("(a.file_name LIKE ? OR COALESCE(a.camera_model, '') LIKE ? OR vc.copy_name LIKE ?)")
            like = f"%{search}%"
            params.extend([like, like, like])

        where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        join_sql = " ".join(joins)
        direction = "ASC" if str(sort_dir).lower() == "asc" else "DESC"
        if sort_by == "filename":
            order_sql = f"LOWER(a.file_name) {direction}, vc.is_master DESC, vc.copy_name ASC"
        elif sort_by == "rating":
            order_sql = f"vc.rating {direction}, LOWER(a.file_name) ASC"
        elif sort_by == "captured":
            order_sql = f"COALESCE(a.capture_time, a.imported_at) {direction}, LOWER(a.file_name) ASC"
        else:
            order_sql = f"a.imported_at {direction}, vc.is_master DESC, vc.copy_name ASC"

        sql = f"""
            SELECT DISTINCT vc.*, a.file_path, a.file_name, a.file_hash, a.capture_time,
                            a.camera_model, a.lens_model, a.iso, a.shutter, a.aperture,
                            a.focal_length, a.width, a.height, a.proxy_path, a.thumb_path,
                            a.cull_json
            FROM virtual_copies vc
            JOIN assets a ON a.id = vc.asset_id
            {join_sql}
            {where_sql}
            ORDER BY {order_sql}
        """
        with self._connect() as conn:
            rows = conn.execute(sql, params).fetchall()
            kw_map = self._fetch_keywords_map(conn, [r["asset_id"] for r in rows])
            items = [self._row_to_item(conn, r, keywords_map=kw_map) for r in rows]
        if folder:
            norm_target = str(Path(folder)).rstrip("\\/").lower()
            items = [
                it
                for it in items
                if str(Path(it["filePath"]).parent).rstrip("\\/").lower() == norm_target
            ]
        return items

    def switch_db(self, new_db_path: Path) -> None:
        self.db_path = new_db_path
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_db()

    def list_folders(self) -> list[dict[str, Any]]:
        counts: dict[str, dict[str, Any]] = {}
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT a.file_path FROM virtual_copies vc
                JOIN assets a ON a.id = vc.asset_id
                """
            ).fetchall()
        for r in rows:
            parent = Path(r["file_path"]).parent
            key = str(parent).rstrip("\\/").lower()
            if key not in counts:
                counts[key] = {
                    "path": str(parent),
                    "name": parent.name or str(parent),
                    "count": 0,
                }
            counts[key]["count"] += 1
        return sorted(counts.values(), key=lambda x: x["path"].lower())

    def remove_items(self, vc_ids: list[str], delete_from_disk: bool = False) -> dict[str, Any]:
        if not vc_ids:
            return {"removed": 0, "deletedFromDisk": 0}
        removed = 0
        deleted_disk = 0
        with self._connect() as conn:
            for vc_id in vc_ids:
                row = conn.execute(
                    """
                    SELECT vc.id, vc.asset_id, a.file_path, a.proxy_path, a.thumb_path
                    FROM virtual_copies vc
                    JOIN assets a ON a.id = vc.asset_id
                    WHERE vc.id = ?
                    """,
                    (vc_id,),
                ).fetchone()
                if not row:
                    continue
                conn.execute("DELETE FROM collection_items WHERE virtual_copy_id = ?", (vc_id,))
                conn.execute("DELETE FROM virtual_copies WHERE id = ?", (vc_id,))
                removed += 1

                # If no remaining virtual copies reference this asset, remove asset row + optionally disk file
                rem = conn.execute(
                    "SELECT COUNT(*) AS c FROM virtual_copies WHERE asset_id = ?",
                    (row["asset_id"],),
                ).fetchone()["c"]
                if rem == 0:
                    conn.execute("DELETE FROM asset_keywords WHERE asset_id = ?", (row["asset_id"],))
                    conn.execute("DELETE FROM assets WHERE id = ?", (row["asset_id"],))
                    if delete_from_disk:
                        src = Path(row["file_path"])
                        if src.exists() and src.is_file():
                            try:
                                src.unlink()
                                deleted_disk += 1
                            except OSError:
                                pass
        return {"removed": removed, "deletedFromDisk": deleted_disk}

    def delete_rejected(self, delete_from_disk: bool = False) -> dict[str, Any]:
        with self._connect() as conn:
            rows = conn.execute("SELECT id FROM virtual_copies WHERE pick_flag = 'reject'").fetchall()
        ids = [r["id"] for r in rows]
        return self.remove_items(ids, delete_from_disk=delete_from_disk)

    def update_culling(
        self,
        vc_id: str,
        *,
        rating: int | None = None,
        color_label: str | None = None,
        pick_flag: str | None = None,
    ) -> dict[str, Any]:
        updates: list[str] = []
        params: list[Any] = []
        if rating is not None:
            updates.append("rating = ?")
            params.append(max(0, min(5, rating)))
        if color_label is not None:
            updates.append("color_label = ?")
            params.append(color_label)
        if pick_flag is not None:
            updates.append("pick_flag = ?")
            params.append(pick_flag)
        if updates:
            updates.append("updated_at = ?")
            params.append(_utcnow())
            params.append(vc_id)
            with self._connect() as conn:
                conn.execute(f"UPDATE virtual_copies SET {', '.join(updates)} WHERE id = ?", params)
        return self.get_virtual_copy(vc_id)

    def update_recipe(self, vc_id: str, recipe: EditRecipe) -> dict[str, Any]:
        with self._connect() as conn:
            conn.execute(
                "UPDATE virtual_copies SET recipe_json = ?, updated_at = ? WHERE id = ?",
                (recipe.model_dump_json(), _utcnow(), vc_id),
            )
        return self.get_virtual_copy(vc_id)

    def sync_recipe(self, source_vc_id: str, target_vc_ids: list[str]) -> int:
        src = self.get_virtual_copy(source_vc_id)
        recipe_json = json.dumps(src["recipe"])
        now = _utcnow()
        with self._connect() as conn:
            for tid in target_vc_ids:
                conn.execute(
                    "UPDATE virtual_copies SET recipe_json = ?, updated_at = ? WHERE id = ?",
                    (recipe_json, now, tid),
                )
        return len(target_vc_ids)

    def create_virtual_copy(self, source_vc_id: str, copy_name: str | None = None) -> dict[str, Any]:
        src = self.get_virtual_copy(source_vc_id)
        new_id = str(uuid.uuid4())
        with self._connect() as conn:
            count = conn.execute(
                "SELECT COUNT(*) AS c FROM virtual_copies WHERE asset_id = ?", (src["assetId"],)
            ).fetchone()["c"]
            name = copy_name or f"Copy {count}"
            conn.execute(
                """
                INSERT INTO virtual_copies (
                    id, asset_id, copy_name, is_master, rating, color_label, pick_flag, recipe_json, updated_at
                ) VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?)
                """,
                (
                    new_id,
                    src["assetId"],
                    name,
                    src["rating"],
                    src["colorLabel"],
                    src["pickFlag"],
                    json.dumps(src["recipe"]),
                    _utcnow(),
                ),
            )
        return self.get_virtual_copy(new_id)

    def add_keyword(self, asset_id: str, keyword: str) -> list[str]:
        clean = keyword.strip()
        if not clean:
            return []
        with self._connect() as conn:
            row = conn.execute("SELECT id FROM keywords WHERE LOWER(name) = LOWER(?)", (clean,)).fetchone()
            if row:
                kw_id = row["id"]
            else:
                kw_id = str(uuid.uuid4())
                conn.execute("INSERT INTO keywords (id, name) VALUES (?, ?)", (kw_id, clean))
            conn.execute(
                "INSERT OR IGNORE INTO asset_keywords (asset_id, keyword_id) VALUES (?, ?)",
                (asset_id, kw_id),
            )
            rows = conn.execute(
                """
                SELECT k.name FROM keywords k
                JOIN asset_keywords ak ON ak.keyword_id = k.id
                WHERE ak.asset_id = ? ORDER BY k.name
                """,
                (asset_id,),
            ).fetchall()
            return [r["name"] for r in rows]

    def create_collection(self, name: str, is_smart: bool = False, rules: dict[str, Any] | None = None) -> dict[str, Any]:
        col_id = str(uuid.uuid4())
        now = _utcnow()
        with self._connect() as conn:
            conn.execute(
                "INSERT INTO collections (id, name, is_smart, rules_json, created_at) VALUES (?, ?, ?, ?, ?)",
                (col_id, name.strip(), 1 if is_smart else 0, json.dumps(rules) if rules else None, now),
            )
        return {"id": col_id, "name": name.strip(), "isSmart": is_smart, "rules": rules, "createdAt": now}

    def list_collections(self) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute("SELECT * FROM collections ORDER BY is_smart DESC, name ASC").fetchall()
            return [
                {
                    "id": r["id"],
                    "name": r["name"],
                    "isSmart": bool(r["is_smart"]),
                    "rules": json.loads(r["rules_json"]) if r["rules_json"] else None,
                    "createdAt": r["created_at"],
                }
                for r in rows
            ]

    def add_to_collection(self, collection_id: str, vc_ids: list[str]) -> None:
        with self._connect() as conn:
            for vc_id in vc_ids:
                conn.execute(
                    "INSERT OR IGNORE INTO collection_items (collection_id, virtual_copy_id) VALUES (?, ?)",
                    (collection_id, vc_id),
                )

    def remove_from_collection(self, collection_id: str, vc_ids: list[str]) -> None:
        with self._connect() as conn:
            for vc_id in vc_ids:
                conn.execute(
                    "DELETE FROM collection_items WHERE collection_id = ? AND virtual_copy_id = ?",
                    (collection_id, vc_id),
                )

    def delete_collection(self, collection_id: str) -> None:
        with self._connect() as conn:
            conn.execute("DELETE FROM collection_items WHERE collection_id = ?", (collection_id,))
            conn.execute("DELETE FROM collections WHERE id = ?", (collection_id,))

    def save_preset(self, name: str, recipe: EditRecipe, category: str = "User") -> dict[str, Any]:
        pid = str(uuid.uuid4())
        now = _utcnow()
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO presets (id, name, category, recipe_json, created_at)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(name) DO UPDATE SET recipe_json = excluded.recipe_json, category = excluded.category
                """,
                (pid, name.strip(), category, recipe.model_dump_json(), now),
            )
            row = conn.execute("SELECT * FROM presets WHERE name = ?", (name.strip(),)).fetchone()
        return {
            "id": row["id"],
            "name": row["name"],
            "category": row["category"],
            "recipe": json.loads(row["recipe_json"]),
        }

    def list_presets(self) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute("SELECT * FROM presets ORDER BY category, name").fetchall()
        return [
            {
                "id": r["id"],
                "name": r["name"],
                "category": r["category"],
                "recipe": json.loads(r["recipe_json"]),
            }
            for r in rows
        ]

    def delete_preset(self, preset_id: str) -> bool:
        with self._connect() as conn:
            cur = conn.execute("DELETE FROM presets WHERE id = ?", (preset_id,))
            return cur.rowcount > 0

    def list_snapshots(self, vc_id: str) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM snapshots WHERE virtual_copy_id = ? ORDER BY created_at DESC",
                (vc_id,),
            ).fetchall()
        return [
            {
                "id": r["id"],
                "virtualCopyId": r["virtual_copy_id"],
                "name": r["name"],
                "recipe": json.loads(r["recipe_json"]),
                "createdAt": r["created_at"],
            }
            for r in rows
        ]

    def create_snapshot(self, vc_id: str, name: str, recipe: EditRecipe) -> dict[str, Any]:
        sid = str(uuid.uuid4())
        now = _utcnow()
        clean = name.strip() or f"Snapshot {now[:16]}"
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO snapshots (id, virtual_copy_id, name, recipe_json, created_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (sid, vc_id, clean, recipe.model_dump_json(), now),
            )
        return {
            "id": sid,
            "virtualCopyId": vc_id,
            "name": clean,
            "recipe": recipe.model_dump(),
            "createdAt": now,
        }

    def delete_snapshot(self, snap_id: str) -> bool:
        with self._connect() as conn:
            cur = conn.execute("DELETE FROM snapshots WHERE id = ?", (snap_id,))
            return cur.rowcount > 0
