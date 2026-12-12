"""Build and smoke-test a relocatable, hash-locked Graphify runtime on Windows."""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import sysconfig
import tempfile
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parents[1]
PACKAGE = ROOT / "packages" / "graphify"
LOCK = PACKAGE / "requirements-win32-x64.lock"
SPEC = json.loads((PACKAGE / "runtime.json").read_text(encoding="utf-8"))


def install_runtime(dest, options):
    if options.python_zip:
        archive = options.python_zip.read_bytes()
    else:
        with urllib.request.urlopen(SPEC["archive"], timeout=120) as source:
            archive = source.read(32 * 1024 * 1024)
    if hashlib.sha256(archive).hexdigest() != SPEC["sha256"]:
        raise ValueError("Unexpected CPython archive digest")
    with zipfile.ZipFile(io.BytesIO(archive)) as zipped:
        zipped.extractall(dest)
    # Enable only the embeddable distribution and our locked libraries.
    (dest / "python312._pth").write_text("python312.zip\n.\nLib/site-packages\n", encoding="ascii")
    libs = dest / "Lib" / "site-packages"
    index = (["--no-index", "--find-links", str(options.wheelhouse)] if options.wheelhouse
             else ["--index-url", "https://pypi.org/simple"])
    subprocess.run([
        sys.executable, "-m", "pip", "--isolated", "install", "--disable-pip-version-check",
        "--only-binary=:all:", "--require-hashes", "--no-compile", "--no-warn-script-location",
        "--target", str(libs), *index, "-r", str(LOCK),
    ], check=True)
    # Generated console launchers point to the builder's Python. Loom only uses its bridge.
    for name in ["bin", "Scripts"]:
        if (libs / name).is_dir():
            shutil.rmtree(libs / name)
    for name in [LOCK.name, "runtime.json", "THIRD_PARTY_NOTICES.txt"]:
        shutil.copyfile(PACKAGE / name, dest.parent / name)


def verify(python, bridge, sandbox):
    project = sandbox / "project"
    stage = sandbox / "stage"
    project.mkdir()
    stage.mkdir()
    fixture = {
        "a.ts": "export function alpha() { return 1; }\n",
        "b.ts": "import { alpha } from './a';\nexport function beta() { return alpha(); }\n",
        "index.ts": "export { beta } from './b';\n",
    }
    for name, content in fixture.items():
        (project / name).write_text(content, encoding="utf-8")
    system = os.environ["SystemRoot"]
    work = str(stage)
    env = {
        "SystemRoot": system, "WINDIR": system, "PATH": str(Path(system) / "System32"),
        "TEMP": work, "TMP": work, "USERPROFILE": work, "XDG_CACHE_HOME": work,
        "GRAPHIFY_OUT": str(stage / "graphify-out"), "GRAPHIFY_BACKEND": "none",
        "GIT_OPTIONAL_LOCKS": "0", "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull,
        "PYTHONHASHSEED": "0", "PYTHONUTF8": "1",
    }

    def run(*args):
        return subprocess.check_output([str(python), "-BP", str(bridge), *args],
                                       env=env, cwd=stage, timeout=120)

    probe = json.loads(run("probe"))
    if probe != dict(python=SPEC["python"], graphify=SPEC["version"], leiden=True, supported=True):
        raise ValueError(f"Failed Graphify/Leiden probe: {probe}")
    run("build", str(project))
    graph = json.loads((stage / "graphify-out" / "graph.json").read_text(encoding="utf-8"))
    if not graph["nodes"] or "alpha" not in json.dumps(graph["nodes"]):
        raise ValueError("Graphify produced no usable nodes")
    after = {p.name: p.read_text(encoding="utf-8") for p in project.iterdir()}
    if fixture != after:
        raise ValueError("Graphify changed the sample project")
    print(json.dumps({**probe, "nodes": len(graph["nodes"])}))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bridge", type=Path, required=True, help="Loom's modules/plugins/graphify/src/bridge.py")
    parser.add_argument("--python-zip", type=Path, help="Local copy of the locked CPython archive")
    parser.add_argument("--wheelhouse", type=Path, help="Offline directory of locked wheels")
    options = parser.parse_args()
    if sysconfig.get_platform() != "win-amd64" or sys.version_info[:2] != (3, 12):
        parser.error("Build on Windows x64 with CPython 3.12")
    bridge = options.bridge.resolve(strict=True)
    output = ROOT / "out" / "graphify"
    if output.exists():
        parser.error(f"{output} exists. Use a clean checkout.")
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent, prefix=".graphify-") as directory:
        scratch = Path(directory)
        install_runtime(scratch / "build" / "python", options)
        moved = scratch / "moved runtime"
        (scratch / "build").rename(moved)
        verify(moved / "python" / "python.exe", bridge, scratch)
        moved.rename(output)


if __name__ == "__main__":
    main()
