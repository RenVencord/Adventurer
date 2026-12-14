"""
build_stub.py
Compiles stub.c into the stub executable that the companion app copies into game folders,
and places it in the user's ~/.Adventurer/ directory. Run this once before building
a release; from source the server runs it at its start.

Usage:
    python build_stub.py                                      build for this machine
    python build_stub.py --target linux-x86_64 --output DIR   build for another platform

The compiler is Zig, which brings its own C library and needs no SDK or other build tools,
on any host and for any target. Install it with "pip install ziglang" or put a zig on PATH.
Where Zig is absent, a C compiler that is already on PATH builds the stub for this machine.
"""

import argparse
import importlib.util
import os
import platform
import shutil
import struct
import subprocess
import sys
import time
from pathlib import Path

STUB_SOURCE = Path(__file__).parent / "stub.c"
APPDATA_DIR = Path.home() / ".Adventurer"

# Linux binaries ask for glibc 2.17 so that they run on every distribution still around.
TARGETS = {
    "win-x86_64": "x86_64-windows-gnu",
    "win-aarch64": "aarch64-windows-gnu",
    "linux-x86_64": "x86_64-linux-gnu.2.17",
    "linux-aarch64": "aarch64-linux-gnu.2.17",
}


def find_compiler(cross: bool):
    """The compile command and its name: Zig's cc, or else the platform's own compiler for this machine."""
    if importlib.util.find_spec("ziglang") is not None:
        return [sys.executable, "-m", "ziglang", "cc"], "Zig"
    zig = shutil.which("zig")
    if zig:
        return [zig, "cc"], "Zig"
    # Windows has no compiler that works as installed; elsewhere "cc" is the platform's own.
    if not cross and sys.platform != "win32":
        for name in ("cc", "gcc", "clang"):
            if shutil.which(name):
                return [name], name
    return None, None


def set_build_time(output: Path) -> None:
    """Write the build time into the executable's header, as linkers normally do: Zig's linker puts
    a fixed value there instead. The identity of each game folder's copy of the stub derives from it."""
    data = bytearray(output.read_bytes())
    pe = struct.unpack_from("<I", data, 0x3C)[0]
    struct.pack_into("<I", data, pe + 8, int(time.time()))
    output.write_bytes(data)


def build(output: Path, target: str | None) -> str:
    command, compiler = find_compiler(cross=target is not None)
    if command is None:
        where = "" if target else " on PATH"
        raise SystemExit(
            f"No C compiler found{where}. Install Zig, which needs nothing else:\n"
            f"    \"{sys.executable}\" -m pip install ziglang"
        )

    if compiler == "Zig":
        if target:
            command += ["-target", target]
        elif sys.platform == "win32":
            # Zig would otherwise pick the ABI of Visual Studio when it finds it installed.
            machine = {"amd64": "x86_64", "arm64": "aarch64"}.get(platform.machine().lower(), platform.machine().lower())
            command += ["-target", f"{machine}-windows-gnu"]
        else:
            # Elsewhere it uses this machine's own C library, which is right for a build that runs here.
            command += ["-target", "native"]

    windows = sys.platform == "win32" if target is None else "windows" in target
    command += ["-Os", "-Wall", "-Wextra", "-Werror", "-s"]
    if windows:
        command += ["-Wl,--subsystem,windows"]
    command += [str(STUB_SOURCE)]
    command += ["-luser32", "-lgdi32"] if windows else ["-ldl"]

    output.parent.mkdir(parents=True, exist_ok=True)
    # Built beside its target and moved into place, so that a stub already there is replaced in one
    # step: game folders can hold hard links to it, and a build that fails leaves the old stub working.
    temp = output.with_name(f"{output.name}.{os.getpid()}.tmp")
    try:
        subprocess.run(command + ["-o", str(temp)], check=True)
        if windows:
            set_build_time(temp)
        os.replace(temp, output)
    except subprocess.CalledProcessError as error:
        # The compiler has printed what went wrong; the traceback of this wrapper adds nothing.
        raise SystemExit(f"Stub build failed: {compiler} exited with status {error.returncode}") from None
    finally:
        temp.unlink(missing_ok=True)
    return compiler


def main():
    parser = argparse.ArgumentParser(description="Compile the stub executable.")
    parser.add_argument("--target", choices=["host", *TARGETS], default="host",
                        help="platform to build for (default: this machine)")
    parser.add_argument("--output", type=Path,
                        help="where to write the executable (default: ~/.Adventurer/stub[.exe])")
    args = parser.parse_args()

    if args.target == "host":
        target = None
        output = args.output or APPDATA_DIR / ("stub.exe" if sys.platform == "win32" else "stub")
        if args.output is None and output.exists() and output.stat().st_mtime >= STUB_SOURCE.stat().st_mtime:
            print(f"Stub already exists at {output} - skipping build.")
            return
    else:
        target = TARGETS[args.target]
        output = args.output
        if output is None:
            parser.error("--output is required for another platform")

    print(f"Building stub from {STUB_SOURCE} ...")
    compiler = build(output, target)
    print(f"Stub built with {compiler}: {output} ({output.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
