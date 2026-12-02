"""Extract receipt evidence locally with Tesseract and, for PDFs, Poppler."""

import json
import os
import re
import subprocess
import sys
import tempfile
import unicodedata
from calendar import month_abbr, month_name
from datetime import date
from pathlib import Path


MAX_BYTES = 10 * 1024 * 1024
MAX_PAGES = 3
INR = r"₹|\bINR\b|\bRs\.?(?!\w)"
OTHER_CURRENCY = r"[$€£¥]|\b(?:USD|EUR|GBP|AED|CAD|AUD|JPY|SGD)\b"
AMOUNT = r"(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+|[0-9]{1,2}(?:,[0-9]{2})*,[0-9]{3})(?:\.[0-9]{1,2})?"
MONTHS = {name.lower(): i for names in (month_abbr, month_name)
          for i, name in enumerate(names) if i}


class UnreadableReceipt(ValueError):
    pass


# Keep the first occurrence of each candidate value.
def unique(values):
    values = set(values)
    if len(values) > 1:
        raise UnreadableReceipt("Conflicting receipt fields")
    return next(iter(values), None)


# Read amounts on rows that match the requested receipt labels.
def money_rows(lines, labels, layout_artifacts=False):
    currency = rf"(?:{INR}|[%#])" if layout_artifacts else rf"(?:{INR})"
    ending = r"\s*(?:FF)?[=|~.\-—\s]*" if layout_artifacts else r"\s*"
    anchor = r"(?:^|[|‘’\x22—])\s*" if layout_artifacts else r"^"
    pattern = re.compile(
        rf"{anchor}(?:{labels})\s*[:=]?\s*{currency}?\s*({AMOUNT})(?:\s*(?:{INR}))?{ending}$",
        re.I,
    )
    values = []
    for line in lines:
        match = pattern.search(line)
        if match:
            whole, _, fraction = match[1].replace(",", "").partition(".")
            minor = int(whole) * 100 + int(fraction.ljust(2, "0"))
            if minor > 2**53 - 1:
                raise UnreadableReceipt("Receipt amount exceeds the supported range")
            values.append(minor)
    return unique(values)


# Look for the transaction date among the printed date fields.
def transaction_date(lines, rail_ticket=False):
    dates = []
    label = r"booked\s+on" if rail_ticket else r"(?:(?:invoice|receipt|transaction|purchase|bill)\s+)?date"
    pattern = re.compile(
        rf"^{label}\s*[:=]?\s*"
        r"(\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{4}"
        r"|\d{1,2}[-/ ]+[A-Za-z]{3,9}[-/ ]+\d{4})(?!\d)",
        re.I,
    )
    for line in lines:
        match = pattern.match(line)
        if match:
            parts = re.split(r"[-/. ]+", match[1])
            year, month, day = parts if len(parts[0]) == 4 else reversed(parts)
            month_number = int(month) if month.isdigit() else MONTHS.get(month.lower())
            if month_number is None:
                continue
            dates.append(date(int(year), month_number, int(day)).isoformat())
    return unique(dates)


# Look for the merchant in the receipt header.
def merchant_name(lines):
    explicit = [
        match[1].strip()
        for line in lines[:12]
        for match in [re.fullmatch(r"(?:merchant|seller|vendor)\s*[:=]\s*(.{1,120})", line, re.I)]
        if match
    ]
    if explicit:
        return unique(explicit)
    for line in lines[:4]:
        line = re.sub(r"^[^\w]+|[^\w]+$", "", line).strip("_ ")
        if re.fullmatch(r"(?:tax invoice|invoice|receipt|cash memo|bill)", line, re.I):
            continue
        if re.fullmatch(r"[^\W\d_][\w &'.,-]{2,99}", line) and sum(c.isalpha() for c in line) >= 3:
            return line
    return None


# Turn the OCR text into fields the claim worker can verify.
def extract_fields(text):
    text = unicodedata.normalize("NFKC", text)
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    rail_ticket = bool(re.search(r"\bPNR\s*:", text, re.I) and
                       re.search(r"\bBooked\s+From\s+IRCTC\b", text, re.I))
    gst_invoice = bool(re.search(r"\bTax\s+Invoice\b", text, re.I) and
                       re.search(r"\bCGST\b", text, re.I) and re.search(r"\bSGST\b", text, re.I))
    indian_layout = rail_ticket or gst_invoice
    if (not re.search(INR, text, re.I) and not indian_layout) or re.search(OTHER_CURRENCY, text, re.I):
        raise UnreadableReceipt("Receipt lacks unambiguous INR currency")
    if rail_ticket and re.search(rf"\bTicket Fare\s*:\s*3\s+{AMOUNT}\s*$", text, re.I | re.M):
        # This IRCTC layout can render the rupee glyph as an isolated '3'
        # before both the ticket fare and total in English OCR.
        lines = [re.sub(rf"(\bTotal Amount\s+)3\s+({AMOUNT})\s*$", r"\1\2", line, flags=re.I)
                 for line in lines]
    total = money_rows(lines, r"grand total|invoice total|total amount(?: paid| payable)?|total paid|amount paid|total payable|net payable|total", indian_layout)
    subtotal = money_rows(lines, r"sub\s*total|taxable amount")
    tax = money_rows(lines, r"total (?:tax|gst)|tax total|tax|gst")
    merchant = "IRCTC" if rail_ticket else merchant_name(lines)
    purchased = transaction_date(lines, rail_ticket)
    if not merchant or not purchased or total is None:
        raise UnreadableReceipt("Receipt lacks a readable merchant, transaction date or total")
    return {
        "merchant": merchant,
        "transactionDate": purchased,
        "currency": "INR",
        "totalMinor": total,
        "subtotalMinor": subtotal,
        "taxMinor": tax,
    }


# Run one OCR tool with a time limit.
def run_tool(command, data=None, threads=None):
    env = dict(os.environ, OMP_THREAD_LIMIT=str(threads)) if threads else None
    return subprocess.run(
        command, input=data, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        timeout=8, check=True, env=env,
    ).stdout


# Read text from a receipt image with Tesseract.
def ocr(tesseract, data):
    return run_tool([tesseract, "stdin", "stdout", "-l", "eng", "--psm", "6"], data, threads=1).decode("utf-8")


# Convert PDF pages to images before running OCR.
def pdf_text(data, tesseract, pdftoppm):
    with tempfile.TemporaryDirectory(prefix="flowclaim-ocr-") as directory:
        root = Path(directory)
        source = root / "receipt.pdf"
        source.write_bytes(data)
        run_tool([pdftoppm, "-f", "1", "-l", str(MAX_PAGES + 1), "-scale-to", "2400",
                  "-png", str(source), str(root / "page")])
        pages = sorted(root.glob("page-*.png"))
        if not 1 <= len(pages) <= MAX_PAGES:
            raise UnreadableReceipt("PDF must contain one to three pages")
        return "\n".join(ocr(tesseract, page.read_bytes()) for page in pages)


# Read the receipt from stdin and return the parsed fields as JSON.
def main():
    mode, tesseract, pdftoppm = sys.argv[1:]
    if mode == "--check":
        run_tool([tesseract, "--version"])
        if b"eng" not in run_tool([tesseract, "--list-langs"]).splitlines():
            raise RuntimeError("English trained data unavailable")
        run_tool([pdftoppm, "-v"])
        return
    data = sys.stdin.buffer.read(MAX_BYTES + 1)
    if not 1 <= len(data) <= MAX_BYTES:
        raise UnreadableReceipt("Receipt size is outside the supported range")
    text = pdf_text(data, tesseract, pdftoppm) if mode == "application/pdf" else ocr(tesseract, data)
    print(json.dumps(extract_fields(text)))


if __name__ == "__main__":
    try:
        main()
    except (UnreadableReceipt, ValueError, subprocess.CalledProcessError):
        sys.exit(2)
    except (OSError, RuntimeError, subprocess.TimeoutExpired):
        sys.exit(3)
