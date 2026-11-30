import unittest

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
