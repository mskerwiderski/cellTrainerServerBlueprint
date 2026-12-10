"""QR codes for the console: the pairing link as a code the phone's camera reads.

Two modules per character (upper half block). Colours are set explicitly,
black on white, so the code scans in a dark and in a light terminal alike.
"""
from __future__ import annotations

from .vendor.qrcodegen import QrCode

QUIET = 2          # modules of white border; scanners want some
_FG = {True: "30", False: "97"}      # dark module: black, light module: bright white
_BG = {True: "40", False: "107"}


def render(text: str) -> str:
    qr = QrCode.encode_text(text, QrCode.Ecc.LOW)
    size = qr.get_size()

    def dark(x: int, y: int) -> bool:
        return 0 <= x < size and 0 <= y < size and qr.get_module(x, y)

    lines = []
    for y in range(-QUIET, size + QUIET, 2):
        cells = [f"\x1b[{_FG[dark(x, y)]};{_BG[dark(x, y + 1)]}m▀"
                 for x in range(-QUIET, size + QUIET)]
        lines.append("".join(cells) + "\x1b[0m")
    return "\n".join(lines)
