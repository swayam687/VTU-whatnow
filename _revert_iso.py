import pathlib
p = pathlib.Path("backend/app/services/captcha_solver/isolate.py")
t = p.read_text(encoding="utf-8")
t = t.replace("((gray < dark_max) | (sat > 45))", "((gray < dark_max) & (sat < sat_max))")
t = t.replace("((gray < dark_max + 45) | (sat > 30))", "((gray < dark_max + 45) & (sat < sat_max + 25))")
p.write_text(t, encoding="utf-8")
print("isolate.py reverted to original AND-thresholds (relative config import kept)")
