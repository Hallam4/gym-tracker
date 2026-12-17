import os
import json
import re
import time
from googleapiclient.discovery import build
from google.oauth2 import service_account


SPREADSHEET_ID = "1h_HHlAL8dZhHFRunnQvQDbGB73Q7SotiFxWy6bC5rf0"
WORKOUT_TYPES = {"U1": "Upper 1", "U2": "Upper 2", "L1": "Lower 1", "L2": "Lower 2", "Arm": "Arms"}
# Reverse lookup: long name → short code
WORKOUT_TYPE_CODES = {v: k for k, v in WORKOUT_TYPES.items()}
# Long names used in History tab
WORKOUT_TYPE_LABELS = {k: v for k, v in WORKOUT_TYPES.items()}

_cache: dict[str, tuple[float, object]] = {}
CACHE_TTL = 300  # 5 minutes

_service = None


def _get_service():
    """Sheets service using service account (read/write)."""
    global _service
    if _service is None:
        sa_json = os.environ.get("GOOGLE_SERVICE_ACCOUNT_JSON")
        if not sa_json:
            raise RuntimeError("GOOGLE_SERVICE_ACCOUNT_JSON not set")
        # Env var may have line-wrapping artifacts; strip them for valid JSON.
        cleaned = re.sub(r'\n\s*', '', sa_json)
        info = json.loads(cleaned)
        # Fix PEM markers that lost spaces during line-wrap removal
        if 'private_key' in info:
            info['private_key'] = (
                info['private_key']
                .replace('BEGINPRIVATEKEY', 'BEGIN PRIVATE KEY')
                .replace('ENDPRIVATEKEY', 'END PRIVATE KEY')
            )
        creds = service_account.Credentials.from_service_account_info(
            info, scopes=["https://www.googleapis.com/auth/spreadsheets"]
        )
        _service = build("sheets", "v4", credentials=creds)
    return _service


def fetch_tab(tab_name: str) -> list[list[str]]:
    """Fetch all data from a tab, with caching."""
    now = time.time()
    if tab_name in _cache:
        cached_time, cached_data = _cache[tab_name]
        if now - cached_time < CACHE_TTL:
            return cached_data

    service = _get_service()
    result = (
        service.spreadsheets()
        .values()
        .get(spreadsheetId=SPREADSHEET_ID, range=f"'{tab_name}'")
        .execute()
    )
    rows = result.get("values", [])
    _cache[tab_name] = (now, rows)
    return rows


def write_cells(tab_name: str, updates: list[dict], value_input_option: str = "USER_ENTERED"):
    """Write values to specific cells. Each update: {row, col, value}."""
    if not updates:
        return
    service = _get_service()
    data = []
    for u in updates:
        row = u["row"] + 1  # 0-indexed → 1-indexed
        col = u["col"]
        col_letter = ""
        c = col
        while c >= 0:
            col_letter = chr(ord("A") + c % 26) + col_letter
            c = c // 26 - 1
        cell_ref = f"'{tab_name}'!{col_letter}{row}"
        data.append({"range": cell_ref, "values": [[u["value"]]]})

    service.spreadsheets().values().batchUpdate(
        spreadsheetId=SPREADSHEET_ID,
        body={"valueInputOption": value_input_option, "data": data},
    ).execute()

    _cache.pop(tab_name, None)


def append_rows(tab_name: str, rows: list[list[str]]):
    """Append rows to a tab (used for History)."""
    service = _get_service()
    service.spreadsheets().values().append(
        spreadsheetId=SPREADSHEET_ID,
        range=f"'{tab_name}'!A1",
        valueInputOption="RAW",
        insertDataOption="INSERT_ROWS",
        body={"values": rows},
    ).execute()
    _cache.pop(tab_name, None)


_sheet_ids: dict[str, int] = {}


def _refresh_sheet_ids() -> None:
    service = _get_service()
    meta = (
        service.spreadsheets()
        .get(spreadsheetId=SPREADSHEET_ID, fields="sheets.properties(sheetId,title)")
        .execute()
    )
    _sheet_ids.clear()
    for sheet in meta.get("sheets", []):
        props = sheet["properties"]
        _sheet_ids[props["title"]] = props["sheetId"]


def sheet_id(tab_name: str) -> int | None:
    """Numeric sheetId for a tab, or None if it does not exist (one refresh on a miss)."""
    if tab_name not in _sheet_ids:
        _refresh_sheet_ids()
    return _sheet_ids.get(tab_name)


def ensure_tab(tab_name: str, header: list[str]) -> None:
    """Create the tab if missing, then write the header if the tab has no rows."""
    if sheet_id(tab_name) is None:
        service = _get_service()
        result = (
            service.spreadsheets()
            .batchUpdate(
                spreadsheetId=SPREADSHEET_ID,
                body={"requests": [{"addSheet": {"properties": {"title": tab_name}}}]},
            )
            .execute()
        )
        _sheet_ids[tab_name] = result["replies"][0]["addSheet"]["properties"]["sheetId"]
    if not fetch_tab(tab_name):
        append_rows(tab_name, [header])


def delete_requests(sheet_id: int, indices: list[int]) -> list[dict]:
    """deleteDimension requests, highest index first so earlier deletes don't shift later ones."""
    return [
        {
            "deleteDimension": {
                "range": {
                    "sheetId": sheet_id,
                    "dimension": "ROWS",
                    "startIndex": i,
                    "endIndex": i + 1,
                }
            }
        }
        for i in sorted(indices, reverse=True)
    ]


def delete_rows(tab_name: str, indices: list[int]) -> None:
    """Delete rows by 0-based sheet row index."""
    if not indices:
        return
    tab_id = sheet_id(tab_name)
    if tab_id is None:
        raise RuntimeError(f"Tab not found: {tab_name}")
    service = _get_service()
    service.spreadsheets().batchUpdate(
        spreadsheetId=SPREADSHEET_ID,
        body={"requests": delete_requests(tab_id, indices)},
    ).execute()
    _cache.pop(tab_name, None)


STRUCTURE_TAB = "Structure"


def update_structure_cells(updates: list[dict]):
    """Write weight/target back to Structure tab after double-progression."""
    write_cells(STRUCTURE_TAB, updates)


def invalidate(tab_name: str) -> None:
    """Drop one tab from the read cache."""
    _cache.pop(tab_name, None)


def invalidate_cache():
    """Clear all cached data."""
    _cache.clear()
