#!/usr/bin/env python3
"""
Database Import and Integrity Validation Engine
Philippine Mythology RPG Engine

Loads .xlsx table export files into the project database/storage layer
(Microsoft Access Mytholohiya.accdb when present, or SQLite db/mytholohiya.sqlite),
enforcing strict foreign key validation, SQLite STRICT/CHECK/JSON rules, required fields,
legacy table aliasing (session_runs -> character_runs), and ID normalization
(UPPER_SNAKE_CASE for alphanumeric IDs and 8-character zero-padding 00000001..99999999 for numeric IDs).
"""

import os
import sys
import re
import json
import sqlite3
import argparse
from datetime import datetime
from typing import Dict, List, Any, Optional, Tuple, Set

import openpyxl

try:
    import pyodbc
except ImportError:
    pyodbc = None

# Strictly avoid em-dashes throughout this script per project rules.

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)
DEFAULT_ACCDB_PATH = os.path.join(PROJECT_ROOT, "db", "Mytholohiya.accdb")
DEFAULT_SQLITE_PATH = os.path.join(PROJECT_ROOT, "db", "mytholohiya.sqlite")
DEFAULT_XLSX_DIR = os.path.join(PROJECT_ROOT, "imports", "xlsx")
DEFAULT_METADATA_PATH = os.path.join(SCRIPT_DIR, "schema_metadata.json")

# Tables explicitly excluded from database table imports per specification
EXCLUDED_TABLES = {"dev_telemetry_logs", "narrative_texts"}

# Regex for uppercase snake case alphanumeric IDs
RE_ALPHANUM_ID = re.compile(r"^[A-Z0-9_]+$")

DOMAIN_PATTERNS = {
    "NUMERIC_8": re.compile(r"^(?!00000000$)\d{8}$"),
    "FACTION": re.compile(r"^(?:FACTION_\d{2,}|(?!00000000$)\d{8})$"),
    "RIVALRY": re.compile(r"^(?:RIV_\d{2,}|(?!00000000$)\d{8})$"),
    "RIVALRY_STANCE": re.compile(r"^[A-Z][A-Z0-9_]*$"),
    "STORY_ARC": re.compile(r"^(?:ARC_\d{2,}|(?!00000000$)\d{8})$"),
    "ENCOUNTER": re.compile(r"^(?:ENC_\d{3,}|(?!00000000$)\d{8})$"),
    "ENCOUNTER_STATE": re.compile(r"^(?:ENC_\d{3,}_S\d{2,}_[A-Z0-9_]+|(?!00000000$)\d{8})$"),
    "ENCOUNTER_TRANSITION": re.compile(r"^(?:ENC_\d{3,}_S\d{2,}_[A-Z0-9_]+_T\d{2,}|(?!00000000$)\d{8})$"),
    "ITEM": re.compile(r"^(?:ITM_\d{3,}|(?!00000000$)\d{8})$"),
    "CREATURE": re.compile(r"^(?:CRT_\d{3,}|(?!00000000$)\d{8})$"),
    "BACKGROUND": re.compile(r"^(?:BG_\d{2,}|(?!00000000$)\d{8})$"),
    "TALENT": re.compile(r"^(?:TLT_\d{2,}|(?!00000000$)\d{8})$"),
    "SHRINE_BOON": re.compile(r"^(?:BOON_\d{2,}|(?!00000000$)\d{8})$"),
    "SURVIVAL_CONDITION": re.compile(r"^(?:COND_\d{2,}|(?!00000000$)\d{8})$"),
    "WORLD_ENVIRONMENT": re.compile(r"^(?:ENV_\d{2,}|(?!00000000$)\d{8})$"),
    "WORLD_ENVIRONMENT_LAYER": re.compile(r"^(?:ENV_\d{2,}_L\d{2,}(?:_[A-Z0-9_]+)?|(?!00000000$)\d{8})$"),
    "WORLD_TIME_CYCLE": re.compile(r"^[A-Z][A-Z0-9_]*$"),
    "WORLD_WEATHER": re.compile(r"^[A-Z][A-Z0-9_]*$"),
    "WORLD_TAG": re.compile(r"^TAG_[A-Z0-9_]+$"),
    "RUN": re.compile(r"^(?:RUN_[A-Z0-9_]+|(?!00000000$)\d{8})$"),
    "PROFILE": re.compile(r"^(?:PROF_[A-Z0-9_]+|(?!00000000$)\d{8})$"),
    "INVENTORY_INSTANCE": re.compile(r"^(?:INST_[A-Z0-9_]+|(?!00000000$)\d{8})$"),
}


def load_schema_metadata(metadata_path: str) -> Dict[str, Any]:
    """Load schema metadata JSON defining tables, columns, PKs, DDL, and relations."""
    if not os.path.exists(metadata_path):
        raise FileNotFoundError(f"Schema metadata file not found: {metadata_path}")
    with open(metadata_path, "r", encoding="utf-8-sig") as f:
        return json.load(f)


def resolve_backend(db_path: Optional[str], backend: str) -> Tuple[str, str]:
    """Determine backend ('access' or 'sqlite') and target database path."""
    if backend == "access":
        target = db_path or DEFAULT_ACCDB_PATH
        if not os.path.exists(target):
            raise FileNotFoundError(f"Access database file not found: {target}")
        return "access", target

    if backend == "sqlite":
        target = db_path or DEFAULT_SQLITE_PATH
        return "sqlite", target

    if db_path:
        if db_path.lower().endswith((".accdb", ".mdb")):
            if not os.path.exists(db_path):
                raise FileNotFoundError(f"Access database file not found: {db_path}")
            return "access", db_path
        return "sqlite", db_path

    if os.path.exists(DEFAULT_ACCDB_PATH) and pyodbc is not None:
        return "access", DEFAULT_ACCDB_PATH

    return "sqlite", DEFAULT_SQLITE_PATH


def init_sqlite_schema(conn: sqlite3.Connection, metadata: Dict[str, Any]) -> None:
    """Create all STRICT tables, indexes, and triggers in SQLite with PRAGMA foreign_keys = ON."""
    cursor = conn.cursor()
    cursor.execute("PRAGMA foreign_keys = ON;")

    sqlite_ddl = metadata.get("sqlite_ddl")
    if sqlite_ddl:
        for ddl in sqlite_ddl.get("tables", []):
            cursor.execute(ddl)
        for idx_ddl in sqlite_ddl.get("indexes", []):
            cursor.execute(idx_ddl)
        for trg_ddl in sqlite_ddl.get("triggers", []):
            cursor.execute(trg_ddl)
        conn.commit()
        return

    # Fallback generator if sqlite_ddl block is absent
    sqlite_type_map = {
        "BOOLEAN": "INTEGER",
        "BYTE": "INTEGER",
        "INTEGER": "INTEGER",
        "LONG": "INTEGER",
        "CURRENCY": "REAL",
        "SINGLE": "REAL",
        "DOUBLE": "REAL",
        "REAL": "REAL",
        "DATETIME": "TEXT",
        "TEXT": "TEXT",
        "MEMO": "TEXT",
    }

    all_rels = metadata.get("relations", []) + metadata.get("logical_relations", [])
    rels_by_child: Dict[str, List[Dict[str, Any]]] = {}
    for rel in all_rels:
        rels_by_child.setdefault(rel["child_table"], []).append(rel)

    tables_meta = metadata.get("tables", {})
    for table_name in metadata.get("topological_order", []):
        tinfo = tables_meta.get(table_name)
        if not tinfo:
            continue

        col_defs = []
        pks = tinfo.get("primary_keys", [])
        for col in tinfo.get("columns", []):
            cname = col["name"]
            sql_type = sqlite_type_map.get(col["type"], "TEXT")
            not_null = " NOT NULL" if (col.get("required") or cname in pks) else ""
            col_defs.append(f"[{cname}] {sql_type}{not_null}")

        if pks:
            pk_clause = ", ".join(f"[{pk}]" for pk in pks)
            col_defs.append(f"PRIMARY KEY ({pk_clause})")

        for rel in rels_by_child.get(table_name, []):
            parent_tbl = rel["parent_table"]
            c_cols = ", ".join(f"[{f['child_col']}]" for f in rel["fields"])
            p_cols = ", ".join(f"[{f['parent_col']}]" for f in rel["fields"])
            on_del = rel.get("on_delete", "NO ACTION")
            on_upd = rel.get("on_update", "NO ACTION")
            def_clause = " DEFERRABLE INITIALLY DEFERRED" if rel.get("deferrable") else ""
            col_defs.append(
                f"FOREIGN KEY ({c_cols}) REFERENCES [{parent_tbl}] ({p_cols}) "
                f"ON DELETE {on_del} ON UPDATE {on_upd}{def_clause}"
            )

        ddl = f"CREATE TABLE IF NOT EXISTS [{table_name}] (\n  " + ",\n  ".join(col_defs) + "\n) STRICT;"
        cursor.execute(ddl)

    conn.commit()


def get_db_connection(db_path: str, backend: str, metadata: Dict[str, Any]) -> Any:
    """Connect to the selected database backend."""
    if backend == "access":
        if pyodbc is None:
            raise RuntimeError("pyodbc is required to connect to Microsoft Access (.accdb)")
        conn_str = rf"DRIVER={{Microsoft Access Driver (*.mdb, *.accdb)}};DBQ={os.path.abspath(db_path)};"
        return pyodbc.connect(conn_str)

    os.makedirs(os.path.dirname(os.path.abspath(db_path)), exist_ok=True)
    conn = sqlite3.connect(db_path)
    init_sqlite_schema(conn, metadata)
    return conn


def is_id_column(col_def: Dict[str, Any], pk_cols: List[str]) -> bool:
    """Determine whether a column represents an identifier."""
    cname = col_def["name"]
    if col_def.get("id_domain") or col_def.get("is_id") or cname in pk_cols:
        return True
    lower = cname.lower()
    return lower.endswith("_id") or lower.endswith("_key") or lower.endswith("_code")


def normalize_id_value(val: Any, id_domain: Optional[str] = None) -> Tuple[Optional[str], Optional[str]]:
    """
    Normalize an identifier according to database_id_naming_scheme.md:
    - Pure numeric IDs -> 8 characters zero-padded (00000001..99999999).
    - Alphanumeric code IDs -> UPPER_SNAKE_CASE ([A-Z0-9_]+).
    Returns (normalized_val, error_message).
    """
    if val is None:
        return None, None

    str_val = str(val).strip()
    if not str_val or str_val.upper() in ("NULL", "NONE"):
        return None, None

    normalized: Optional[str] = None

    if str_val.isdigit():
        num = int(str_val)
        if num < 1 or num > 99999999:
            return None, f"Numeric ID '{str_val}' must be between 00000001 and 99999999"
        normalized = f"{num:08d}"
    else:
        try:
            f_val = float(str_val)
            if f_val.is_integer():
                num = int(f_val)
                if num < 1 or num > 99999999:
                    return None, f"Numeric ID '{str_val}' must be between 00000001 and 99999999"
                normalized = f"{num:08d}"
        except ValueError:
            pass

    if normalized is None:
        normalized = re.sub(r"[\s\-]+", "_", str_val).upper()
        if normalized.startswith("_") or normalized.endswith("_") or "__" in normalized or not RE_ALPHANUM_ID.match(normalized):
            return None, f"Alphanumeric ID '{str_val}' contains invalid characters (must match strict [A-Z0-9_]+)"

    if id_domain and id_domain in DOMAIN_PATTERNS:
        if not DOMAIN_PATTERNS[id_domain].match(normalized):
            return None, f"ID '{normalized}' does not match {id_domain} format ({DOMAIN_PATTERNS[id_domain].pattern})"

    return normalized, None


def normalize_cell_value(val: Any, col_def: Dict[str, Any], pk_cols: List[str], backend: str = "sqlite") -> Tuple[Any, Optional[str]]:
    """Normalize raw cell value based on column definition, defaults, bounds, and enums."""
    cname = col_def["name"]
    ctype = col_def["type"]

    is_empty = val is None or (isinstance(val, str) and (not val.strip() or val.strip().upper() in ("NULL", "NONE")))
    if is_empty:
        if "default" in col_def and col_def["default"] is not None:
            val = col_def["default"]
        else:
            return None, None

    if isinstance(val, str):
        val = val.strip()

    if is_id_column(col_def, pk_cols):
        norm_id, err = normalize_id_value(val, col_def.get("id_domain"))
        if err:
            return None, err
        max_size = col_def.get("size", 0)
        if max_size and norm_id and len(norm_id) > max_size:
            return None, f"ID length ({len(norm_id)}) exceeds column '{cname}' size ({max_size})"
        return norm_id, None

    if ctype == "BOOLEAN":
        if isinstance(val, bool):
            return (1 if val else 0) if backend == "sqlite" else val, None
        s = str(val).strip().lower()
        if s in ("true", "1", "yes", "y", "t"):
            return (1 if backend == "sqlite" else True), None
        if s in ("false", "0", "no", "n", "f"):
            return (0 if backend == "sqlite" else False), None
        return None, f"Invalid boolean value '{val}' for column '{cname}'"

    if ctype in ("BYTE", "INTEGER", "LONG"):
        try:
            num = int(val) if isinstance(val, (int, float)) else int(float(str(val).strip()))
        except (ValueError, TypeError):
            return None, f"Invalid integer value '{val}' for column '{cname}'"
        if "min" in col_def and num < col_def["min"]:
            return None, f"Value {num} is below minimum {col_def['min']} for '{cname}'"
        if "max" in col_def and num > col_def["max"]:
            return None, f"Value {num} exceeds maximum {col_def['max']} for '{cname}'"
        return num, None

    if ctype in ("SINGLE", "DOUBLE", "CURRENCY", "REAL"):
        try:
            num_f = float(val)
        except (ValueError, TypeError):
            return None, f"Invalid numeric value '{val}' for column '{cname}'"
        if "min_exclusive" in col_def and num_f <= col_def["min_exclusive"]:
            return None, f"Value {num_f} must be > {col_def['min_exclusive']} for '{cname}'"
        if "min" in col_def and num_f < col_def["min"]:
            return None, f"Value {num_f} is below minimum {col_def['min']} for '{cname}'"
        if "max" in col_def and num_f > col_def["max"]:
            return None, f"Value {num_f} exceeds maximum {col_def['max']} for '{cname}'"
        return num_f, None

    if ctype == "DATETIME":
        if isinstance(val, datetime):
            return val.isoformat() if backend == "sqlite" else val, None
        try:
            dt = datetime.fromisoformat(str(val).strip())
            return dt.isoformat() if backend == "sqlite" else dt, None
        except Exception:
            return str(val).strip(), None

    if ctype == "MEMO":
        if isinstance(val, (dict, list)):
            return json.dumps(val), None
        str_val = str(val).strip()
        if str_val.startswith("{") or str_val.startswith("[") or col_def.get("default") in ("{}", "[]"):
            try:
                json.loads(str_val)
            except json.JSONDecodeError as err:
                return None, f"Malformed JSON in memo column '{cname}': {err}"
        return str_val, None

    if ctype == "TEXT":
        str_val = str(val).strip()
        if "enum_values" in col_def and str_val not in col_def["enum_values"]:
            return None, f"Value '{str_val}' not in allowed values {col_def['enum_values']} for '{cname}'"
        max_size = col_def.get("size", 255)
        if max_size and len(str_val) > max_size:
            return None, f"Text length ({len(str_val)}) exceeds column '{cname}' size ({max_size})"
        return str_val, None

    return val, None


# Legacy .xlsx column header aliases per table (maps old column names -> canonical paired PK/FK names)
LEGACY_COLUMN_ALIASES: Dict[str, Dict[str, str]] = {
    "world_time_cycles": {"next_time_key": "next_time_of_day_key"},
    "world_environments": {"default_weather": "weather_key"},
    "factions": {"group_id": "faction_id"},
    "story_arcs": {"default_environment": "environment_key"},
    "creatures": {"primary_group_id": "faction_id"},
    "encounters": {"root_state_id": "state_id", "primary_group_id": "faction_id"},
    "encounter_states": {"environment_override": "environment_key", "weather_override": "weather_key"},
    "faction_rivalries": {
        "faction_a_id": "side_a_faction_id",
        "faction_b_id": "side_b_faction_id",
        "rivalry_event_encounter_id": "encounter_id",
    },
    "character_runs": {
        "current_time_of_day": "time_of_day_key",
        "current_weather": "weather_key",
        "current_environment_key": "environment_key",
        "active_encounter_id": "encounter_id",
        "active_state_id": "state_id",
    },
    "codex_creatures": {"first_seen_run_id": "run_id"},
    "run_faction_reputations": {
        "group_id": "faction_id",
        "last_changed_encounter_id": "encounter_id",
        "rivalry_stance": "stance_code",
    },
    "run_world_tags": {"source_encounter_id": "encounter_id"},
}


def validate_cross_column_invariants(table_name: str, row: Dict[str, Any]) -> List[str]:
    """Validate table-level cross-column constraints before DB insert."""
    errs: List[str] = []
    if table_name in ("story_arcs", "encounters"):
        mn, mx = row.get("min_encounter_count"), row.get("max_encounter_count")
        if mn is not None and mx is not None and mn > mx:
            errs.append("min_encounter_count cannot exceed max_encounter_count")

    if table_name == "encounters":
        if row.get("schema_status") == "PUBLISHED" and not row.get("state_id"):
            errs.append("Published encounters require a non-null state_id")

    if table_name == "encounter_states":
        if row.get("state_type") == "EXIT" and not row.get("exit_resolution_status"):
            errs.append("EXIT states require a non-null exit_resolution_status")
        if row.get("pressure_seconds") is not None and not row.get("on_timeout_state_id"):
            errs.append("on_timeout_state_id is required when pressure_seconds is set")
        sid, eid = row.get("state_id"), row.get("encounter_id")
        if sid and eid and not DOMAIN_PATTERNS["NUMERIC_8"].match(sid) and not sid.startswith(f"{eid}_S"):
            errs.append(f"Scoped state_id '{sid}' must start with '{eid}_S'")

    if table_name == "encounter_transitions":
        tid, src = row.get("transition_id"), row.get("source_state_id")
        if tid and src and not DOMAIN_PATTERNS["NUMERIC_8"].match(tid) and not tid.startswith(f"{src}_T"):
            errs.append(f"Scoped transition_id '{tid}' must start with '{src}_T'")

    if table_name == "faction_rivalries":
        if row.get("side_a_faction_id") and row.get("side_a_faction_id") == row.get("side_b_faction_id"):
            errs.append("side_a_faction_id and side_b_faction_id cannot be identical")

    if table_name == "character_runs":
        hp_c, hp_m = row.get("hp_current"), row.get("hp_max")
        if hp_c is not None and hp_m is not None and hp_c > hp_m:
            errs.append(f"hp_current ({hp_c}) cannot exceed hp_max ({hp_m})")
        if (row.get("encounter_id") is None) != (row.get("state_id") is None):
            errs.append("encounter_id and state_id must either both be set or both be null")

    if table_name == "codex_creatures":
        te, tr = row.get("times_encountered"), row.get("times_resolved")
        if te is not None and tr is not None and tr > te:
            errs.append("times_resolved cannot exceed times_encountered")

    if table_name == "run_inventory":
        eq = row.get("is_equipped")
        slot = row.get("equipped_slot")
        if eq in (1, True) and not slot:
            errs.append("equipped_slot is required when is_equipped is true")
        elif eq in (0, False) and slot is not None:
            errs.append("equipped_slot must be null when is_equipped is false")

    if table_name == "run_world_tags":
        if row.get("is_permanent") in (1, True) and row.get("remaining_encounters") is not None:
            errs.append("remaining_encounters must be null when is_permanent is true")
        rem, mttl = row.get("remaining_encounters"), row.get("max_ttl")
        if rem is not None and mttl is not None and rem > mttl:
            errs.append("remaining_encounters cannot exceed max_ttl")

    return errs


def read_excel_rows(file_path: str) -> Tuple[List[str], List[Dict[str, Any]]]:
    """Read an Excel table export using the first row as column headers."""
    wb = openpyxl.load_workbook(file_path, data_only=True, read_only=True)
    ws = wb.active
    rows_iter = ws.iter_rows(values_only=True)

    try:
        first_row = next(rows_iter)
    except StopIteration:
        wb.close()
        return [], []

    headers = [str(cell).strip() for cell in first_row if cell is not None]

    data_rows = []
    for r_idx, row_values in enumerate(rows_iter, start=2):
        if all(cell is None or (isinstance(cell, str) and not cell.strip()) for cell in row_values):
            continue
        row_dict = {}
        for h_idx, h_name in enumerate(headers):
            val = row_values[h_idx] if h_idx < len(row_values) else None
            row_dict[h_name] = val
        row_dict["_row_number"] = r_idx
        data_rows.append(row_dict)

    wb.close()
    return headers, data_rows


def clear_database_tables(conn: Any, topological_order: List[str]) -> None:
    """Clear all database tables inside a single transaction in reverse topological order."""
    cursor = conn.cursor()
    for table_name in reversed(topological_order):
        try:
            cursor.execute(f"DELETE FROM [{table_name}]")
        except Exception as e:
            print(f"Warning: Failed to clear table '{table_name}': {e}")
    conn.commit()


def load_existing_keys(conn: Any, metadata: Dict[str, Any]) -> Dict[str, Set[Any]]:
    """Load existing primary keys AND secondary lookup keys for compound FKs into memory."""
    cursor = conn.cursor()
    existing_keys: Dict[str, Set[Any]] = {}

    for table_name, tinfo in metadata["tables"].items():
        pks = tinfo.get("primary_keys", [])
        existing_keys[table_name] = set()
        if not pks:
            continue

        pk_cols_str = ", ".join(f"[{col}]" for col in pks)
        try:
            cursor.execute(f"SELECT {pk_cols_str} FROM [{table_name}]")
            for row in cursor.fetchall():
                existing_keys[table_name].add(row[0] if len(pks) == 1 else tuple(row))
        except Exception as e:
            print(f"Notice: Table '{table_name}' key load returned: {e}")

    # Load compound (encounter_id, state_id) pairs for encounter_states compound FKs
    existing_keys["encounter_states:__enc_state__"] = set()
    try:
        cursor.execute("SELECT [encounter_id], [state_id] FROM [encounter_states]")
        for row in cursor.fetchall():
            existing_keys["encounter_states:__enc_state__"].add((row[0], row[1]))
    except Exception:
        pass

    return existing_keys


def resolve_xlsx_path(xlsx_dir: str, table_name: str, reverse_aliases: Dict[str, List[str]]) -> Optional[str]:
    """Resolve canonical table .xlsx path, falling back to legacy alias filenames (e.g. session_runs.xlsx)."""
    primary = os.path.join(xlsx_dir, f"{table_name}.xlsx")
    if os.path.exists(primary):
        return primary
    for legacy_name in reverse_aliases.get(table_name, []):
        alt = os.path.join(xlsx_dir, f"{legacy_name}.xlsx")
        if os.path.exists(alt):
            return alt
    return None


def run_import_and_validation(
    db_path: Optional[str] = None,
    xlsx_dir: str = DEFAULT_XLSX_DIR,
    metadata_path: str = DEFAULT_METADATA_PATH,
    backend: str = "auto",
    clean_first: bool = False,
    dry_run: bool = False
) -> Dict[str, Any]:
    """Load .xlsx files in parent-to-child topological order and validate all constraints."""
    metadata = load_schema_metadata(metadata_path)
    resolved_backend, resolved_db_path = resolve_backend(db_path, backend)
    topological_order = metadata.get("topological_order", [])
    tables_meta = metadata.get("tables", {})
    table_aliases = metadata.get("table_aliases", {})
    reverse_aliases: Dict[str, List[str]] = {}
    for legacy_name, canonical_name in table_aliases.items():
        reverse_aliases.setdefault(canonical_name, []).append(legacy_name)

    fk_constraints: Dict[str, List[Dict[str, Any]]] = {}
    all_relations = metadata.get("relations", []) + metadata.get("logical_relations", [])

    for rel in all_relations:
        child_tbl = rel["child_table"]
        parent_tbl = rel["parent_table"]
        flds = rel["fields"]
        c_cols = [f["child_col"] for f in flds]
        p_cols = [f["parent_col"] for f in flds]
        fk_constraints.setdefault(child_tbl, []).append({
            "name": rel.get("name", f"rel_{child_tbl}_{parent_tbl}"),
            "parent_table": parent_tbl,
            "child_cols": c_cols,
            "parent_cols": p_cols,
            "deferrable": bool(rel.get("deferrable", False)),
        })

    conn = get_db_connection(resolved_db_path, resolved_backend, metadata)

    if clean_first and not dry_run:
        print("Clearing existing table records in child-to-parent order...")
        clear_database_tables(conn, topological_order)

    existing_keys = load_existing_keys(conn, metadata)

    import_stats: Dict[str, Any] = {
        "backend": resolved_backend,
        "db_path": resolved_db_path,
        "xlsx_dir": xlsx_dir,
        "processed_tables": [],
        "table_results": {},
        "excluded_tables": sorted(EXCLUDED_TABLES),
        "total_imported": 0,
        "total_rejected": 0,
        "integrity_violations": []
    }

    if os.path.isdir(xlsx_dir):
        for fname in sorted(os.listdir(xlsx_dir)):
            if fname.lower().endswith(".xlsx"):
                stem = os.path.splitext(fname)[0]
                if stem in EXCLUDED_TABLES:
                    print(f"Skipping excluded table file '{fname}' (managed via .txt files).")

    # Stage 1: Read, normalize, and pre-validate all tables in topological order
    staged_inserts: Dict[str, List[Dict[str, Any]]] = {}
    deferred_checks: List[Tuple[str, Dict[str, Any], Dict[str, Any]]] = []

    for table_name in topological_order:
        if table_name in EXCLUDED_TABLES:
            continue

        tinfo = tables_meta.get(table_name)
        if not tinfo:
            continue

        xlsx_path = resolve_xlsx_path(xlsx_dir, table_name, reverse_aliases)
        cols_def = {c["name"]: c for c in tinfo.get("columns", [])}
        pks = tinfo.get("primary_keys", [])
        table_fks = fk_constraints.get(table_name, [])

        t_res: Dict[str, Any] = {
            "table_name": table_name,
            "xlsx_found": xlsx_path is not None,
            "xlsx_source": os.path.basename(xlsx_path) if xlsx_path else None,
            "rows_in_file": 0,
            "imported_rows": 0,
            "rejected_rows": [],
            "db_count_before": len(existing_keys.get(table_name, set())),
            "db_count_after": 0
        }

        if not xlsx_path:
            t_res["notice"] = f"File {table_name}.xlsx not found in {xlsx_dir}"
            import_stats["table_results"][table_name] = t_res
            continue

        _, raw_rows = read_excel_rows(xlsx_path)
        t_res["rows_in_file"] = len(raw_rows)
        accepted_for_table: List[Dict[str, Any]] = []

        col_aliases = LEGACY_COLUMN_ALIASES.get(table_name, {})
        reverse_col_aliases = {canon: leg for leg, canon in col_aliases.items()}

        for row in raw_rows:
            r_num = row.get("_row_number", "?")
            normalized_row: Dict[str, Any] = {"_row_number": r_num}
            row_errors: List[str] = []

            for cname, cdef in cols_def.items():
                raw_val = row.get(cname)
                if raw_val is None and cname in reverse_col_aliases:
                    raw_val = row.get(reverse_col_aliases[cname])
                norm_val, norm_err = normalize_cell_value(raw_val, cdef, pks, backend=resolved_backend)

                if norm_err:
                    row_errors.append(f"Column '{cname}': {norm_err}")
                elif cdef.get("required") and norm_val is None:
                    row_errors.append(f"Required column '{cname}' is null or empty")
                else:
                    normalized_row[cname] = norm_val

            if not row_errors:
                row_errors.extend(validate_cross_column_invariants(table_name, normalized_row))

            if pks:
                pk_vals = [normalized_row.get(pk) for pk in pks]
                if any(v is None for v in pk_vals):
                    row_errors.append(f"Primary key {pks} contains null value: {pk_vals}")
                else:
                    pk_key = pk_vals[0] if len(pks) == 1 else tuple(pk_vals)
                    if pk_key in existing_keys.get(table_name, set()):
                        row_errors.append(f"Duplicate primary key {pks}={pk_key} already exists")

            for fk in table_fks:
                parent_tbl = fk["parent_table"]
                child_cols = fk["child_cols"]
                parent_cols = fk["parent_cols"]
                fk_vals = [normalized_row.get(col) for col in child_cols]

                # SQLite MATCH SIMPLE semantics: if any referencing column is NULL, no parent match is required
                if any(v is None for v in fk_vals):
                    continue

                if fk["deferrable"]:
                    deferred_checks.append((table_name, normalized_row, fk))
                    continue

                lookup_set = (
                    existing_keys["encounter_states:__enc_state__"]
                    if parent_tbl == "encounter_states" and parent_cols == ["encounter_id", "state_id"]
                    else existing_keys.get(parent_tbl, set())
                )
                fk_lookup_key = fk_vals[0] if len(fk_vals) == 1 else tuple(fk_vals)

                if fk_lookup_key not in lookup_set:
                    row_errors.append(
                        f"Foreign key violation on {child_cols}={fk_lookup_key}: "
                        f"Target not found in parent table '{parent_tbl}' ({parent_cols})"
                    )

            if row_errors:
                t_res["rejected_rows"].append({
                    "row_number": r_num,
                    "reasons": row_errors,
                    "raw_id": {pk: row.get(pk) for pk in pks}
                })
            else:
                accepted_for_table.append(normalized_row)
                if pks:
                    pk_vals = [normalized_row.get(pk) for pk in pks]
                    pk_key = pk_vals[0] if len(pks) == 1 else tuple(pk_vals)
                    existing_keys[table_name].add(pk_key)
                if table_name == "encounter_states":
                    existing_keys["encounter_states:__enc_state__"].add(
                        (normalized_row.get("encounter_id"), normalized_row.get("state_id"))
                    )

        staged_inserts[table_name] = accepted_for_table
        import_stats["table_results"][table_name] = t_res
        import_stats["processed_tables"].append(table_name)

    # Stage 2: Resolve deferred FKs across all staged tables
    rejected_row_ids: Set[Tuple[str, int]] = set()
    for table_name, norm_row, fk in deferred_checks:
        parent_tbl = fk["parent_table"]
        child_cols = fk["child_cols"]
        parent_cols = fk["parent_cols"]
        fk_vals = [norm_row.get(col) for col in child_cols]
        lookup_set = (
            existing_keys["encounter_states:__enc_state__"]
            if parent_tbl == "encounter_states" and parent_cols == ["encounter_id", "state_id"]
            else existing_keys.get(parent_tbl, set())
        )
        fk_lookup_key = fk_vals[0] if len(fk_vals) == 1 else tuple(fk_vals)
        if fk_lookup_key not in lookup_set:
            tinfo = tables_meta[table_name]
            pks = tinfo.get("primary_keys", [])
            import_stats["table_results"][table_name]["rejected_rows"].append({
                "row_number": norm_row.get("_row_number", "?"),
                "reasons": [
                    f"Deferred foreign key violation on {child_cols}={fk_lookup_key}: "
                    f"Target not found in '{parent_tbl}' ({parent_cols})"
                ],
                "raw_id": {pk: norm_row.get(pk) for pk in pks}
            })
            rejected_row_ids.add((table_name, id(norm_row)))
            if pks:
                pk_vals = [norm_row.get(pk) for pk in pks]
                pk_key = pk_vals[0] if len(pks) == 1 else tuple(pk_vals)
                existing_keys[table_name].discard(pk_key)

    # Stage 3: Execute inserts inside a single atomic transaction so deferred FKs commit cleanly
    if not dry_run:
        cursor = conn.cursor()
        try:
            for table_name in import_stats["processed_tables"]:
                tinfo = tables_meta[table_name]
                pks = tinfo.get("primary_keys", [])
                cols_to_insert = [c["name"] for c in tinfo.get("columns", [])]
                cols_clause = ", ".join(f"[{c}]" for c in cols_to_insert)
                placeholders = ", ".join("?" for _ in cols_to_insert)
                insert_sql = f"INSERT INTO [{table_name}] ({cols_clause}) VALUES ({placeholders})"

                t_res = import_stats["table_results"][table_name]
                for norm_row in staged_inserts.get(table_name, []):
                    if (table_name, id(norm_row)) in rejected_row_ids:
                        continue
                    params = [norm_row.get(c) for c in cols_to_insert]
                    try:
                        cursor.execute("SAVEPOINT sp_row;")
                        cursor.execute(insert_sql, params)
                        cursor.execute("RELEASE SAVEPOINT sp_row;")
                        t_res["imported_rows"] += 1
                    except Exception as insert_err:
                        cursor.execute("ROLLBACK TO SAVEPOINT sp_row;")
                        cursor.execute("RELEASE SAVEPOINT sp_row;")
                        t_res["rejected_rows"].append({
                            "row_number": norm_row.get("_row_number", "?"),
                            "reasons": [f"Database insert error: {insert_err}"],
                            "raw_id": {pk: norm_row.get(pk) for pk in pks}
                        })
                        if pks:
                            pk_vals = [norm_row.get(pk) for pk in pks]
                            pk_key = pk_vals[0] if len(pk_vals) == 1 else tuple(pk_vals)
                            existing_keys[table_name].discard(pk_key)
            conn.commit()
        except Exception:
            conn.rollback()
            raise
    else:
        for table_name in import_stats["processed_tables"]:
            valid_rows = [
                r for r in staged_inserts.get(table_name, [])
                if (table_name, id(r)) not in rejected_row_ids
            ]
            import_stats["table_results"][table_name]["imported_rows"] = len(valid_rows)

    for table_name in import_stats["processed_tables"]:
        t_res = import_stats["table_results"][table_name]
        t_res["db_count_after"] = len(existing_keys.get(table_name, set()))
        import_stats["total_imported"] += t_res["imported_rows"]
        import_stats["total_rejected"] += len(t_res["rejected_rows"])

    verification_results = run_integrity_audit(conn, metadata, backend=resolved_backend)
    import_stats["integrity_audit"] = verification_results

    conn.close()
    return import_stats


def run_integrity_audit(conn: Any, metadata: Dict[str, Any], backend: str = "sqlite") -> Dict[str, Any]:
    """Run post-import verification check on counts, FKs, NULLs, and SQLite PRAGMA checks."""
    cursor = conn.cursor()
    audit: Dict[str, Any] = {
        "table_counts": {},
        "fk_violations": [],
        "null_violations": [],
        "pragma_fk_check": [],
        "pragma_integrity": "ok",
    }

    tables_meta = metadata.get("tables", {})

    for table_name, tinfo in tables_meta.items():
        try:
            cursor.execute(f"SELECT COUNT(*) FROM [{table_name}]")
            audit["table_counts"][table_name] = cursor.fetchone()[0]
        except Exception as e:
            audit["table_counts"][table_name] = f"Error: {e}"
            continue

        pks = set(tinfo.get("primary_keys", []))
        for col in tinfo.get("columns", []):
            if col.get("required") or col["name"] in pks:
                cname = col["name"]
                try:
                    cursor.execute(f"SELECT COUNT(*) FROM [{table_name}] WHERE [{cname}] IS NULL")
                    null_count = cursor.fetchone()[0]
                    if null_count > 0:
                        audit["null_violations"].append({
                            "table": table_name,
                            "column": cname,
                            "null_count": null_count
                        })
                except Exception:
                    pass

    all_relations = metadata.get("relations", []) + metadata.get("logical_relations", [])
    audit["relations_checked"] = len(all_relations)
    for rel in all_relations:
        child_tbl = rel["child_table"]
        parent_tbl = rel["parent_table"]
        flds = rel["fields"]

        if child_tbl not in tables_meta or parent_tbl not in tables_meta:
            continue

        join_conditions = []
        where_not_null = []
        for f in flds:
            cc = f["child_col"]
            pc = f["parent_col"]
            join_conditions.append(f"c.[{cc}] = p.[{pc}]")
            where_not_null.append(f"c.[{cc}] IS NOT NULL")

        first_parent_col = flds[0]["parent_col"]
        sql_check = (
            f"SELECT COUNT(*) FROM [{child_tbl}] AS c "
            f"LEFT JOIN [{parent_tbl}] AS p ON ({' AND '.join(join_conditions)}) "
            f"WHERE {' AND '.join(where_not_null)} AND p.[{first_parent_col}] IS NULL"
        )

        try:
            cursor.execute(sql_check)
            orphans = cursor.fetchone()[0]
            if orphans > 0:
                audit["fk_violations"].append({
                    "relation_name": rel.get("name", f"{child_tbl}->{parent_tbl}"),
                    "child_table": child_tbl,
                    "parent_table": parent_tbl,
                    "fields": flds,
                    "orphaned_count": orphans
                })
        except Exception as e:
            audit["fk_violations"].append({
                "relation_name": rel.get("name", f"{child_tbl}->{parent_tbl}"),
                "child_table": child_tbl,
                "parent_table": parent_tbl,
                "error": str(e)
            })

    if backend == "sqlite":
        cursor.execute("PRAGMA foreign_keys = ON;")
        fk_rows = cursor.execute("PRAGMA foreign_key_check;").fetchall()
        if fk_rows:
            audit["pragma_fk_check"] = [list(r) for r in fk_rows]
            for r in fk_rows:
                audit["fk_violations"].append({"pragma_foreign_key_check": list(r)})
        integ = cursor.execute("PRAGMA integrity_check;").fetchone()
        audit["pragma_integrity"] = integ[0] if integ else "unknown"

    return audit


def print_summary_report(stats: Dict[str, Any]) -> None:
    """Print a clean, structured summary of import results and integrity status."""
    print("=" * 80)
    print("MYTHOLOHIYA DATABASE IMPORT & INTEGRITY VERIFICATION REPORT")
    print("=" * 80)
    print(f"Storage Backend: {stats.get('backend', 'unknown').upper()} ({stats.get('db_path', '')})")
    print(f"XLSX Directory : {stats.get('xlsx_dir', '')}")

    excluded = stats.get("excluded_tables", [])
    if excluded:
        print(f"Excluded Tables (managed separately via .txt files): {', '.join(excluded)}")
    print("-" * 80)

    table_results = stats.get("table_results", {})
    audit = stats.get("integrity_audit", {})
    table_counts = audit.get("table_counts", {})

    if table_results:
        print(f"{'Table Name':<30} | {'XLSX Rows':<10} | {'Imported':<10} | {'Rejected':<10} | {'DB Total':<10}")
        print("-" * 80)
        for tname, res in table_results.items():
            rows_file = str(res.get("rows_in_file", 0))
            imported = str(res.get("imported_rows", 0))
            rejected = str(len(res.get("rejected_rows", [])))
            db_total = str(table_counts.get(tname, res.get("db_count_after", 0)))
            print(f"{tname:<30} | {rows_file:<10} | {imported:<10} | {rejected:<10} | {db_total:<10}")
        print("-" * 80)
        print(f"Total Rows Imported: {stats.get('total_imported', 0)}")
        print(f"Total Rows Rejected: {stats.get('total_rejected', 0)}")
        print("=" * 80)

    all_rejections = []
    for tname, res in table_results.items():
        for rej in res.get("rejected_rows", []):
            all_rejections.append((tname, rej))

    if all_rejections:
        print("\nDETAILED REJECTED / BUGGY ROW BREAKDOWN:")
        for tname, rej in all_rejections:
            r_num = rej.get("row_number")
            raw_id = rej.get("raw_id")
            reasons = "; ".join(rej.get("reasons", []))
            print(f"  [{tname}] Row {r_num} (ID: {raw_id}): {reasons}")
    elif table_results:
        print("\nNo rejected rows detected. All row data conform to schema rules.")

    print("\n" + "=" * 80)
    print("POST-IMPORT INTEGRITY AUDIT")
    print("=" * 80)

    fk_violations = audit.get("fk_violations", [])
    null_violations = audit.get("null_violations", [])
    rel_count = audit.get("relations_checked", 0)

    if not fk_violations and not null_violations and audit.get("pragma_integrity", "ok") == "ok":
        print(f"Foreign Key Integrity: PASS (0 orphaned records across {rel_count} relation checks)")
        print("Required Fields Check: PASS (0 null values in required/PK columns)")
        print(f"SQLite Integrity     : PASS ({audit.get('pragma_integrity', 'ok')})")
    else:
        if fk_violations:
            print("Foreign Key Integrity: FAIL")
            for fkv in fk_violations:
                print(f"  Violation: {fkv}")
        if null_violations:
            print("Required Fields Check: FAIL")
            for nv in null_violations:
                print(f"  Violation: {nv}")
        if audit.get("pragma_integrity", "ok") != "ok":
            print(f"SQLite Integrity     : FAIL ({audit.get('pragma_integrity')})")

    print("=" * 80)


def main():
    parser = argparse.ArgumentParser(
        description="Load .xlsx exports into the database/storage layer and verify data integrity."
    )
    parser.add_argument(
        "--db",
        default=None,
        help="Path to database file (.accdb or .sqlite). Defaults to db/Mytholohiya.accdb if present, else db/mytholohiya.sqlite."
    )
    parser.add_argument(
        "--backend",
        choices=["auto", "access", "sqlite"],
        default="auto",
        help="Database backend to target (default: auto)."
    )
    parser.add_argument(
        "--xlsx-dir",
        default=DEFAULT_XLSX_DIR,
        help="Directory containing exported .xlsx table files"
    )
    parser.add_argument(
        "--metadata",
        default=DEFAULT_METADATA_PATH,
        help="Path to schema metadata JSON file"
    )
    parser.add_argument(
        "--clean",
        action="store_true",
        help="Clear all tables before importing (in child-to-parent order)"
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Validate rows without committing changes to database"
    )
    parser.add_argument(
        "--audit-only",
        action="store_true",
        help="Only run integrity audit on existing database contents"
    )

    args = parser.parse_args()

    if args.audit_only:
        metadata = load_schema_metadata(args.metadata)
        resolved_backend, resolved_db_path = resolve_backend(args.db, args.backend)
        conn = get_db_connection(resolved_db_path, resolved_backend, metadata)
        audit = run_integrity_audit(conn, metadata, backend=resolved_backend)
        conn.close()
        print_summary_report({
            "backend": resolved_backend,
            "db_path": resolved_db_path,
            "xlsx_dir": args.xlsx_dir,
            "table_results": {},
            "integrity_audit": audit,
            "total_imported": 0,
            "total_rejected": 0,
            "excluded_tables": sorted(EXCLUDED_TABLES)
        })
        return

    stats = run_import_and_validation(
        db_path=args.db,
        xlsx_dir=args.xlsx_dir,
        metadata_path=args.metadata,
        backend=args.backend,
        clean_first=args.clean,
        dry_run=args.dry_run
    )

    print_summary_report(stats)


if __name__ == "__main__":
    main()
