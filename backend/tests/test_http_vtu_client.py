import unittest

from backend.app.services.http_vtu_client import extract_js_alert, parse_vtu_form


class TestHttpVtuClient(unittest.TestCase):
    def test_parse_vtu_form_extracts_token_and_captcha_url(self):
        html = """
        <html><body>
          <form action="resultpage.php" method="post">
            <input type="hidden" name="Token" value="abc123TOKEN" />
            <input type="text" name="lns" />
            <input type="text" name="captchacode" />
            <img src="/vendors/vtu_captcha.php?t=12345" alt="CAPTCHA" />
          </form>
        </body></html>
        """
        parsed = parse_vtu_form(html, "https://results.vtu.ac.in/MJ26cbcs/index.php")
        self.assertEqual(parsed["submit_url"], "https://results.vtu.ac.in/MJ26cbcs/resultpage.php")
        self.assertEqual(parsed["hidden_fields"], {"Token": "abc123TOKEN"})
        self.assertEqual(parsed["usn_field"], "lns")
        self.assertEqual(parsed["captcha_field"], "captchacode")
        self.assertEqual(parsed["captcha_url"], "https://results.vtu.ac.in/vendors/vtu_captcha.php?t=12345")

    def test_extract_js_alert(self):
        html = "<script>alert('Invalid captcha code !'); window.location='index.php';</script>"
        self.assertEqual(extract_js_alert(html), "Invalid captcha code !")
        self.assertEqual(extract_js_alert("<html><body>OK</body></html>"), "")


if __name__ == "__main__":
    unittest.main()
