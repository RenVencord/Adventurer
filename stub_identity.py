"""Give every Windows stub copy its own executable identity.

Discord's client fingerprints the executable behind each running game (file size, link time, image
size, header and section-table digests) and sends it with every quest progress heartbeat. Hard
links to a single stub.exe make every Adventurer install report the exact same "build" for dozens
of different games. This module writes each copy with a private identity derived from a random
per-install key and the game's folder, so one game keeps a single identity on a machine across
restarts and stub cleanups, and no two games or installs share one.

Only Windows executables are personalised. Other platforms keep plain hard links.
"""

import hashlib
import hmac
import os
import shutil
import struct
import threading
from pathlib import Path

IDENTITY_KEY_NAME = "stub_identity.key"

_ONE_DAY = 86400
_FOUR_YEARS = 4 * 365 * _ONE_DAY
_MAX_IMAGE_SLACK_PAGES = 256          # 4 KiB .. 1 MiB at the usual 4 KiB section alignment
_MIN_PADDING = 16384
_PADDING_RANGE = 786432               # 16 KiB .. 784 KiB added to the file

_key_lock = threading.Lock()


def load_identity_key(key_path: Path) -> bytes:
    """Return the 32-byte random key of this install, creating it on first use."""
    with _key_lock:
        try:
            key = bytes.fromhex(key_path.read_text(encoding="ascii").strip())
            if len(key) == 32:
                return key
        except (OSError, ValueError):
            pass
        key = os.urandom(32)
        key_path.parent.mkdir(parents=True, exist_ok=True)
        temp = key_path.with_name(f"{key_path.name}.{os.getpid()}.tmp")
        temp.write_text(key.hex(), encoding="ascii")
        os.replace(temp, key_path)
        return key


def personalise(stub: Path, key_path: Path, name: str) -> bytes:
    """The personalised copy of stub made for name. The same stub, key and name always give the same bytes."""
    return _personalise(stub.read_bytes(), load_identity_key(key_path), name)


def is_personalised_copy(stub: Path, target: Path, key_path: Path, name: str) -> bool:
    """True when target holds exactly the copy this install makes for name, so it is up to date with
    the installed stub. Anything else is renewed the next time its game starts: hard links and plain
    copies of a stub, and copies made from a stub that a newer Adventurer version replaced."""
    try:
        return target.read_bytes() == personalise(stub, key_path, name)
    except (OSError, ValueError):
        return False


def write_personalised_copy(stub: Path, target: Path, key_path: Path, name: str) -> None:
    """Write a personalised copy of stub over target, replacing whatever is there.

    name tells copies apart: the same name, key and stub always produce byte-identical output.
    """
    data = personalise(stub, key_path, name)
    temp = target.with_name(f"{target.name}.{os.getpid()}.{threading.get_ident()}.tmp")
    try:
        temp.write_bytes(data)
        shutil.copystat(stub, temp)
        os.replace(temp, target)
    except BaseException:
        temp.unlink(missing_ok=True)
        raise


def _personalise(data: bytes, key: bytes, name: str) -> bytes:
    if len(data) < 0x40 or data[:2] != b"MZ":
        raise ValueError("stub is not a PE executable")
    pe = struct.unpack_from("<I", data, 0x3C)[0]
    if pe + 24 > len(data) or data[pe:pe + 4] != b"PE\0\0":
        raise ValueError("stub is not a PE executable")

    section_count = struct.unpack_from("<H", data, pe + 6)[0]
    if section_count == 0:
        raise ValueError("stub has no sections")
    optional_size = struct.unpack_from("<H", data, pe + 20)[0]
    optional = pe + 24
    table = optional + optional_size
    if table + 40 * section_count > len(data):
        raise ValueError("stub is truncated")
    section_align = struct.unpack_from("<I", data, optional + 32)[0]
    stub_timestamp = struct.unpack_from("<I", data, pe + 8)[0]
    sections = [struct.unpack_from("<8sIIII", data, table + 40 * i) for i in range(section_count)]

    # Everything below is drawn from this one digest, so it is fixed for a given key, name and stub.
    seed = hmac.new(key, f"{name}\0{len(data)}\0{stub_timestamp}".encode("utf-8"), hashlib.sha256).digest()

    def pick(index: int) -> int:
        return struct.unpack_from("<I", seed, 4 * index)[0]

    buf = bytearray(data)

    # Link time: between one day and four years before the stub was built.
    struct.pack_into("<I", buf, pe + 8, max(0, stub_timestamp - _ONE_DAY - pick(0) % _FOUR_YEARS))

    # Image size: the last section gets some unused virtual space at its end, which also changes
    # the section table. Skipped for images whose SizeOfImage is not the plain sum of their sections.
    last = max(range(section_count), key=lambda i: sections[i][2])
    _, virtual_size, virtual_address, _, _ = sections[last]
    image_end = virtual_address + virtual_size
    if section_align:
        image_end = (image_end + section_align - 1) // section_align * section_align
    slack = section_align * (1 + pick(1) % _MAX_IMAGE_SLACK_PAGES)
    if section_align and struct.unpack_from("<I", data, optional + 56)[0] == image_end:
        struct.pack_into("<I", buf, table + 40 * last + 8, virtual_size + slack)
        struct.pack_into("<I", buf, optional + 56, image_end + slack)

    # File size: random bytes appended after the image, which nothing reads.
    buf += hashlib.shake_256(seed).digest(_MIN_PADDING + pick(2) % _PADDING_RANGE)
    return bytes(buf)
