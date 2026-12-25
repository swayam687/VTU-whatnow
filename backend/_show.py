import pathlib
for f in ("isolate.py", "model.py"):
    p = pathlib.Path("app/services/captcha_solver") / f
    print(f"\n{'='*30} {f} {'='*30}")
    print(p.read_text(encoding="utf-8"))
