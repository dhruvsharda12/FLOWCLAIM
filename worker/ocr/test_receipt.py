import subprocess
import sys
import unittest
from pathlib import Path

from receipt import UnreadableReceipt, extract_fields


BASE = """TAX INVOICE
North Cafe
Invoice date: 25/01/2025
Subtotal INR 1,000.00
GST INR 80
Grand total INR 1,080.00"""


class ReceiptParsingTest(unittest.TestCase):
    def test_extracts_integer_minor_units_and_day_first_date(self):
        self.assertEqual(extract_fields(BASE), {
            "merchant": "North Cafe",
            "transactionDate": "2025-01-25",
            "currency": "INR",
            "subtotalMinor": 100000,
            "taxMinor": 8000,
            "totalMinor": 108000,
        })

    def test_missing_tax_stays_unknown(self):
        self.assertIsNone(extract_fields(BASE.replace("GST INR 80\n", ""))["taxMinor"])

    def test_conflicting_totals_and_currencies_are_rejected(self):
        for extra in ("\nTotal INR 201", "\nExchange rate USD 1"):
            with self.subTest(extra=extra), self.assertRaises(UnreadableReceipt):
                extract_fields(BASE + extra)

    def test_no_total_guessed_from_subtotal(self):
        with self.assertRaises(UnreadableReceipt):
            extract_fields(BASE.split("\nGrand total")[0])

    def test_invalid_calendar_date_rejected(self):
        with self.assertRaises(ValueError):
            extract_fields(BASE.replace("25/01/2025", "31/02/2025"))

    def test_gst_invoice_with_month_name_and_ocr_artifacts(self):
        receipt = extract_fields("""_ Demo Food Court =
TAX INVOICE
Date : 30-Nov-2025 =
CGST @ 2.5% = 21.50...
SGST @ 2.5% z 21.50
— Grand Total % 903.00 FF""")
        self.assertEqual((receipt["merchant"], receipt["transactionDate"], receipt["totalMinor"]),
                         ("Demo Food Court", "2025-11-30", 90300))

    def test_irctc_ticket_uses_booking_date_and_reads_the_rupee_glyph_artifact(self):
        receipt = extract_fields("""Train service PNR: 1234567890
Booked On 29 Oct 2025 | 09:48PM ___ Ticket Fare: 3 845
Date of Boarding 16 Nov 2025 | 07:20PM ‘Total Amount 3 862.7
Booked From IRCTC WEBSITE""")
        self.assertEqual((receipt["merchant"], receipt["transactionDate"], receipt["totalMinor"]),
                         ("IRCTC", "2025-10-29", 86270))

    def test_ordinary_invoice_does_not_guess_a_space_separated_amount(self):
        with self.assertRaises(UnreadableReceipt):
            extract_fields("Blue Cafe\nDate 30 November 2025\nGrand total INR 3 862.70")

    def test_actual_cafe_receipt_ocr_layout(self):
        # Verbatim relevant rows from Tesseract on the generated test image.
        receipt = extract_fields("""Metro Bites Cafe
| No. 24, 1st Main Road,
HSR Layout, Sector 2,
Bengaluru - 560102, Karnataka
| TAX INVOICE
| Bill No. : MB/76845 Date : 14-Jan-2025
Cashier : Rahul Time : 12:46 PM
Item Qty Rate (%) Amount (%)
Subtotal 894.00
| CGST @ 2.5% 22.35
| SGST @ 2.5% 22.35
| Grand Total (%) 938.70
payment Method : Card""")
        self.assertEqual(receipt, {"merchant": "Metro Bites Cafe",
            "transactionDate": "2025-01-14", "currency": "INR",
            "subtotalMinor": 89400, "taxMinor": 4470, "totalMinor": 93870})

    def test_parenthesized_rupee_and_combined_invoice_date(self):
        receipt = extract_fields("Example Cafe\nInvoice No: A123 Date: 05-Dec-2026\nGrand Total (₹) 500.00")
        self.assertEqual(receipt["totalMinor"], 50000)
        self.assertEqual(receipt["transactionDate"], "2026-12-05")

    def test_due_date_not_mistaken_for_purchase_date(self):
        with self.assertRaises(UnreadableReceipt):
            extract_fields("Example Cafe\nInvoice No: A123 Due date: 05-Dec-2026\nGrand Total INR 500.00")

    def test_percent_artifact_requires_indian_layout(self):
        with self.assertRaises(UnreadableReceipt):
            extract_fields("Example Cafe\nDate: 05-Dec-2026\nGrand Total (%) 500.00")

    def test_conflicting_split_tax_is_rejected(self):
        with self.assertRaises(UnreadableReceipt):
            extract_fields("Example Cafe\nTAX INVOICE\nDate: 05-Dec-2026\nCGST @ 2.5% 12.50\nSGST @ 2.5% 12.50\nTotal tax INR 30.00\nGrand Total (%) 525.00")

    def test_grayscale_leading_underscore_and_border_artifacts(self):
        receipt = extract_fields("""_ Metro Bites Cafe _
| No. 24, 1st Main Road,
HSR Layout, Sector 2,
Bengaluru - 560102, Karnataka
_ TAX INVOICE
_ Bill No. : MB/76845 Date : 14-Jan-2025 |
Cashier : Rahul Time : 12:46 PM
Item Qty Rate (%) Amount (%)
_ Subtotal 894.00 _
_ CGST @ 2.5% | 22.35
_ SGST @ 2.5% | 22.35
_ Grand Total (%) 938.70 _
payment Method : Card""")
        self.assertEqual(receipt, {
            "merchant": "Metro Bites Cafe",
            "transactionDate": "2025-01-14",
            "currency": "INR",
            "subtotalMinor": 89400,
            "taxMinor": 4470,
            "totalMinor": 93870,
        })

    def test_combined_bill_and_date_separators_and_dot_month_format(self):
        for date_line in (
            "_ Bill No. : MB/76845 | Date : 14-Jan-2025",
            "_ Bill No. : MB/76845 _ Date : 14-Jan-2025",
            "_Date: 14.Jan.2025",
        ):
            with self.subTest(date_line=date_line):
                receipt = extract_fields(f"Metro Bites Cafe\n{date_line}\nGrand Total INR 938.70")
                self.assertEqual(receipt["transactionDate"], "2025-01-14")

    def test_due_date_with_leading_artifact_still_rejected(self):
        with self.assertRaisesRegex(UnreadableReceipt, "Transaction date unreadable"):
            extract_fields("Example Cafe\n_ Invoice No: A123 Due date: 05-Dec-2026\nGrand Total INR 500.00")

    def test_specific_unreadable_receipt_messages(self):
        cases = [
            ("Example Cafe\nDate: 05-Dec-2026\nGrand Total 500.00", "Currency not recognized"),
            (BASE + "\nExchange rate USD 1", "Foreign currency is not supported"),
            (BASE + "\nTotal INR 201", "Conflicting receipt totals"),
            ("Example Cafe\nGrand Total INR 500.00", "Transaction date unreadable"),
            ("12345\nDate: 05-Dec-2026\nGrand Total: INR 500.00", "Merchant name unreadable"),
            ("Example Cafe\nDate: 05-Dec-2026\nSubtotal INR 500.00", "Receipt total unreadable"),
        ]
        for text, expected in cases:
            with self.subTest(expected=expected):
                with self.assertRaisesRegex(UnreadableReceipt, expected):
                    extract_fields(text)

    def test_cli_writes_reason_to_stderr_on_unreadable_input(self):
        script = Path(__file__).with_name("receipt.py")
        result = subprocess.run(
            [sys.executable, "-I", str(script), "image/png", "tesseract", "pdftoppm"],
            input=b"",
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        self.assertEqual(result.returncode, 2)
        self.assertIn("Receipt size is outside the supported range", result.stderr)
