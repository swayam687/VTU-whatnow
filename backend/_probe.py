import sys, importlib
sys.path.insert(0, "app/services/captcha_solver")
for name in ("config", "model", "isolate"):
    m = importlib.import_module(name)
    print(f"\n=== {name} ===")
    print("FILE:", m.__file__)
    print("NAMES:", [x for x in dir(m) if not x.startswith('_')])
