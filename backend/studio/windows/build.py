"""Build the portable Windows client from a reviewed guest collector and Node runtime."""
import argparse
import hashlib
import json
import shutil
import subprocess
import tempfile
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

src = Path(__file__).resolve().parent
parser = argparse.ArgumentParser()
parser.add_argument("collector", type=Path, nargs="?", help="Optional legacy collector build")
parser.add_argument("node_license", type=Path)
parser.add_argument("output", type=Path)
args = parser.parse_args()
vendor = src.parents[1] / "vendor" / "dyhub"
runtime = args.collector or src
license_root = args.collector or vendor
node = Path(shutil.which("node.exe"))
if subprocess.check_output([node, "-p", "process.version+' '+process.arch"],text=True).strip() != 'v22.15.0 x64':
    raise ValueError("Expected the licensed Node v22.15.0 x64 distribution")
csc = Path("C:/Windows/Microsoft.NET/Framework64/v4.0.30319/csc.exe")
with tempfile.TemporaryDirectory() as temp:
    root = Path(temp)
    app = root/"runtime"
    app.mkdir()
    subprocess.run([csc,"/nologo","/target:winexe","/platform:x64","/codepage:65001",
                    "/reference:System.Security.dll","/win32icon:"+str(src/"liao-symbol.ico"),"/resource:"+str(src/"liao-symbol.ico")+",liao-symbol.ico","/optimize+","/out:"+str(root/"聊一寮Agent助手.exe"),str(src/"Capture.cs")],check=True)
    shutil.copy(node,app)
    shutil.copy(src/"capture.mjs",app)
    shutil.copy(src/"room-snapshot.mjs",app)
    shutil.copy(src/"clock-sync.mjs",app)
    shutil.copy(src/"sender.mjs",app)
    shutil.copy(src/"participant-identities.mjs",app)
    shutil.copy(src.parent/"display-user.mjs",app)
    (app/"package.json").write_text('{"name":"tide-capture-windows","version":"1.4.3","type":"module"}')
    notices = ["聊一寮Agent助手 1.4.3 - Third-party notices","DyHub 0.3.1 (modified browser receiver)",
               (license_root/"LICENSE").read_text(encoding="utf8"), "Node.js 22.15.0",args.node_license.read_text(encoding="utf8")]
    for module in ["playwright-core","ws","pako","protobufjs","long"]:
        folder = runtime/"node_modules"/module
        meta = json.loads((folder/"package.json").read_text(encoding="utf8"))
        if meta["license"] not in ("Apache-2.0","MIT","BSD-3-Clause","(MIT AND Zlib)"):
            raise ValueError("Review license of "+module)
        notices.extend([module+" "+meta["version"],(folder/"LICENSE").read_text(encoding="utf8")])
        shutil.copytree(folder,app/"node_modules"/module)
    (root/"开源声明.txt").write_text("\n\n".join(notices),encoding="utf-8-sig")
    if args.collector is None:
        subprocess.run([node, src/"compile-receiver.mjs", app/"dist"], check=True)
    else:
        for name in ["collector/liveSession","collector/roomMeta","proto/douyin.proto","pipeline/normalizer","pipeline/dedupe"]:
            path=Path("dist")/(name+".js")
            code=(args.collector/path).read_text(encoding="utf8")
            if name=="collector/liveSession":
                code=code[:code.index("const CHAT_INPUT")]+code[code.index("export class LiveSession"):]
                code=code[:code.index("    sendChat(text)")] +code[code.index("    async stop()"):]
                if "checkPlayback()" not in code:
                    raise ValueError("Guest playback patch missing")
            if name=="collector/roomMeta":
                code=code[code.index("export function parseRoomStatus"):code.index("let jar =")]
            (app/path).parent.mkdir(exist_ok=True,parents=True)
            (app/path).write_text(code,encoding="utf8")
    subprocess.run([node,"--check",app/"capture.mjs"],check=True)
    with ZipFile(args.output,"w",ZIP_DEFLATED,compresslevel=6) as archive:
        for path in root.rglob("*"):
            if path.is_file():
                archive.write(path,path.relative_to(root))
print(args.output.stat().st_size,hashlib.sha256(args.output.read_bytes()).hexdigest())
