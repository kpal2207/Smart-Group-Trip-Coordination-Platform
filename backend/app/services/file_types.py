"""Verify that uploaded trip files really are the type their name claims.

The extension alone is attacker-controlled: an HTML or SVG page renamed to
`photo.png` would otherwise be stored and later served under an image type.
Each allowed extension maps to one MIME type, and the file's leading bytes
must match it.
"""

from pathlib import PurePath

EXTENSION_TYPES = {
    ".pdf": "application/pdf",
    ".txt": "text/plain",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
}
PHOTO_TYPES = frozenset({"image/jpeg", "image/png", "image/webp"})
_TEXT_CONTROL_ALLOWED = {9, 10, 12, 13}


def _looks_like_text(contents: bytes) -> bool:
    try:
        text = contents.decode("utf-8-sig")
    except UnicodeDecodeError:
        return False
    return not any(ord(char) < 32 and ord(char) not in _TEXT_CONTROL_ALLOWED or ord(char) == 127 for char in text)


def sniff_content_type(contents: bytes) -> str | None:
    if contents.startswith(b"%PDF-"):
        return "application/pdf"
    if contents.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if contents.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if len(contents) >= 12 and contents[:4] == b"RIFF" and contents[8:12] == b"WEBP":
        return "image/webp"
    if _looks_like_text(contents):
        return "text/plain"
    return None


def verified_content_type(filename: str, contents: bytes) -> str | None:
    """Return the MIME type when the name and the bytes agree, otherwise None."""
    expected = EXTENSION_TYPES.get(PurePath(filename).suffix.lower())
    if expected is None or sniff_content_type(contents) != expected:
        return None
    return expected
