"""Read selected parts of a bounded OOXML container without extracting it."""
import io
import re
import stat
import sys
import zipfile
from xml.etree import ElementTree as ET

MAX_INPUT = 8 * 1024 * 1024
MAX_PART = 4 * 1024 * 1024
MAX_TOTAL = 24 * 1024 * 1024
MAX_ENTRIES = 512
TYPES = "{http://schemas.openxmlformats.org/package/2006/content-types}"


class InvalidPackage(ValueError):
    pass


def package(data):
    if not data.startswith(b"PK\x03\x04") or len(data) > MAX_INPUT:
        raise InvalidPackage("Invalid ZIP signature")
    archive = zipfile.ZipFile(io.BytesIO(data))
    try:
        infos = archive.infolist()
        if len(infos) > MAX_ENTRIES or sum(info.file_size for info in infos) > MAX_TOTAL:
            raise InvalidPackage("Package exceeds expanded limits")
        seen = set()
        for info in infos:
            name = info.filename
            lower = name.lower()
            path = name.rstrip("/").split("/")
            if (not name or "\\" in name or ":" in name or any(part in ("", ".", "..") for part in path)
                    or lower in seen or info.orig_filename != name or any(ord(c) < 32 for c in name)
                    or stat.S_ISLNK(info.external_attr >> 16) or info.flag_bits & 1
                    or info.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)
                    or info.file_size > MAX_PART or info.file_size > 1000 * max(1, info.compress_size)):
                raise InvalidPackage("Unsafe package entry")
            if any(marker in lower for marker in ("vbaproject", "activex/", "embeddings/", "macros/", "customui/", "afchunk")):
                raise InvalidPackage("Active or embedded content")
            seen.add(lower)
        return archive
    except Exception:
        archive.close()
        raise


def xml_part(archive, path):
    with archive.open(path) as entry:
        data = entry.read(MAX_PART + 1)
    if len(data) > MAX_PART:
        raise InvalidPackage("XML part exceeds limits")
    encoding = "utf-16" if data.startswith((b"\xff\xfe", b"\xfe\xff")) else "utf-8-sig"
    text = data.decode(encoding)
    if "\x00" in text or re.search(r"<!\s*(?:DOCTYPE|ENTITY)\b", text, re.IGNORECASE):
        raise InvalidPackage("XML declarations are disabled")
    return ET.fromstring(text)


import json
import posixpath

SHEET = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
OFFICE = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"
PACKAGE = "{http://schemas.openxmlformats.org/package/2006/relationships}"
MAX_ROWS = 501
MAX_COLUMNS = 24
MAX_CELL = 6000


def text_from(node):
    if node is None:
        return ""
    direct = node.find(SHEET + "t")
    if direct is not None:
        return direct.text or ""
    return "".join(rich.text or "" for rich in node.findall(f"{SHEET}r/{SHEET}t"))


def cell_index(ref, row):
    match = re.fullmatch(r"([A-Z]{1,2})([1-9][0-9]{0,6})", ref)
    if not match or int(match.group(2)) != row:
        raise InvalidPackage("Invalid cell reference")
    index = 0
    for letter in match.group(1):
        index = index * 26 + ord(letter) - ord("A") + 1
    if index > MAX_COLUMNS:
        raise InvalidPackage("Too many columns")
    return index - 1


def read(data):
    with package(data) as archive:
        if any("externallinks/" in name.lower() for name in archive.namelist()):
            raise InvalidPackage("External workbook links are disabled")
        types = xml_part(archive, "[Content_Types].xml")
        workbook_type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"
        if not any(item.get("PartName") == "/xl/workbook.xml" and item.get("ContentType") == workbook_type
                   for item in types.findall(TYPES + "Override")):
            raise InvalidPackage("Regular XLSX required")
        workbook = xml_part(archive, "xl/workbook.xml")
        relation_file = xml_part(archive, "xl/_rels/workbook.xml.rels")
        sheet = workbook.find(f"{SHEET}sheets/{SHEET}sheet")
        if sheet is None:
            raise InvalidPackage("Workbook has no worksheet")
        sheet_id = sheet.get(OFFICE + "id")
        relations = [item for item in relation_file.findall(PACKAGE + "Relationship")
                     if item.get("Id") == sheet_id and item.get("Type") == OFFICE[1:-1] + "/worksheet"]
        if len(relations) != 1 or relations[0].get("TargetMode") == "External":
            raise InvalidPackage("Invalid worksheet reference")
        target = relations[0].get("Target", "")
        if not target or "\\" in target or ":" in target or any(part == ".." for part in target.split("/")):
            raise InvalidPackage("Invalid worksheet path")
        path = posixpath.normpath(target.lstrip("/") if target.startswith("/") else "xl/" + target)
        if not re.fullmatch(r"xl/worksheets/[A-Za-z0-9_.-]+\.xml", path):
            raise InvalidPackage("Invalid worksheet path")
        table = xml_part(archive, path)
        shared = []
        if "xl/sharedStrings.xml" in archive.namelist():
            strings = xml_part(archive, "xl/sharedStrings.xml")
            shared = [text_from(item) for item in strings.findall(SHEET + "si")]
            if len(shared) > 15000:
                raise InvalidPackage("Too many shared strings")
        rows = []
        total = 0
        prior = 0
        for entry in table.findall(f"{SHEET}sheetData/{SHEET}row"):
            number = int(entry.get("r", str(prior + 1)))
            if number <= prior or number > 100000 or len(rows) >= MAX_ROWS:
                raise InvalidPackage("Too many workbook rows or invalid row order")
            prior = number
            output = {}
            for cell in entry.findall(SHEET + "c"):
                index = cell_index(cell.get("r", ""), number)
                if index in output or cell.find(SHEET + "f") is not None:
                    raise InvalidPackage("Formula or duplicate cell")
                kind = cell.get("t", "n")
                value = cell.findtext(SHEET + "v", "")
                if kind == "inlineStr":
                    value = text_from(cell.find(SHEET + "is"))
                elif kind == "s":
                    if not re.fullmatch(r"\d{1,6}", value) or int(value) >= len(shared):
                        raise InvalidPackage("Invalid shared string index")
                    value = shared[int(value)]
                elif kind not in ("n", "str", "d", "b"):
                    raise InvalidPackage("Unsupported or error cell")
                if len(value) > MAX_CELL:
                    raise InvalidPackage("Cell exceeds size limit")
                total += len(value)
                if total > 2000000:
                    raise InvalidPackage("Spreadsheet text exceeds limits")
                output[index] = value
            row = [output.get(index, "") for index in range(max(output, default=-1) + 1)]
            if any(value.strip() for value in row):
                rows.append({"number": number, "cells": row})
        props = workbook.find(SHEET + "workbookPr")
        return {"rows": rows, "date1904": props is not None and props.get("date1904") in ("true", "1")}


def write(payload):
    name = "Trademarks" if payload["kind"] == "trademark" else "Domains"
    table = ET.Element("worksheet", {"xmlns": SHEET[1:-1]})
    sheet_data = ET.SubElement(table, "sheetData")
    for row, values in enumerate(payload["rows"], 1):
        line = ET.SubElement(sheet_data, "row", {"r": str(row)})
        for column, value in enumerate(values):
            if value == "":
                continue
            cell = ET.SubElement(line, "c", {"r": chr(ord("A") + column) + str(row), "t": "inlineStr"})
            text = ET.SubElement(ET.SubElement(cell, "is"), "t", {"xml:space": "preserve"})
            text.text = value
    types = f'<Types xmlns="{TYPES[1:-1]}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' \
            '<Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ' \
            'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' \
            '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'
    root_rels = f'<Relationships xmlns="{PACKAGE[1:-1]}"><Relationship Id="rId1" Type="{OFFICE[1:-1]}/officeDocument" Target="xl/workbook.xml"/></Relationships>'
    workbook = f'<workbook xmlns="{SHEET[1:-1]}" xmlns:r="{OFFICE[1:-1]}"><sheets><sheet name="{name}" sheetId="1" r:id="rId1"/></sheets></workbook>'
    sheet_rels = f'<Relationships xmlns="{PACKAGE[1:-1]}"><Relationship Id="rId1" Type="{OFFICE[1:-1]}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w") as archive:
        for path, content in {
            "[Content_Types].xml": types, "_rels/.rels": root_rels, "xl/workbook.xml": workbook,
            "xl/_rels/workbook.xml.rels": sheet_rels, "xl/worksheets/sheet1.xml": ET.tostring(table, encoding="utf-8", xml_declaration=True),
        }.items():
            entry = zipfile.ZipInfo(path, date_time=(2000, 1, 1, 0, 0, 0))
            archive.writestr(entry, content, compress_type=zipfile.ZIP_DEFLATED)
    return output.getvalue()


if __name__ == "__main__":
    try:
        raw = sys.stdin.buffer.read(MAX_INPUT + 1 if sys.argv[1] == "read" else 32 * 1024 * 1024)
        if sys.argv[1] == "read":
            sys.stdout.buffer.write(json.dumps(read(raw), ensure_ascii=True).encode())
        else:
            sys.stdout.buffer.write(write(json.loads(raw)))
    except (ValueError, KeyError, OSError, ET.ParseError, zipfile.BadZipFile, RuntimeError, OverflowError):
        sys.exit(2)
