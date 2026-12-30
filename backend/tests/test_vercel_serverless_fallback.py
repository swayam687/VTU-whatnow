"""Tests for stateless 60s HTTP VTU session persistence, block detection, and Admin fallback toggle."""

import json
import unittest
from datetime import datetime, timedelta
from unittest.mock import patch

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.app.main import (
    get_public_settings,
    get_vtu_fallback_status,
    resolve_vtu_fallback_alert,
    toggle_vtu_fallback,
)
from backend.app.models import AppSetting, ScraperFallbackAlert, VtuCaptchaSession
from backend.app.schemas import VtuFallbackToggleRequest
from backend.app.database import Base
from backend.app.services.http_vtu_client import (
    HttpVtuSession,
    VtuHttpBlockedError,
    _check_for_bot_block,
)
from backend.app.services.ondemand_scraper import OnDemandScraperManager, OnDemandSession


class TestStatelessVtuServerless(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite:///:memory:",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(bind=self.engine)
        self.TestingSessionLocal = sessionmaker(bind=self.engine)

    def tearDown(self):
        Base.metadata.drop_all(bind=self.engine)

    def test_http_session_state_roundtrip_preserves_cookies_and_fields(self):
        sess = HttpVtuSession("https://results.vtu.ac.in/D25J26Ecbcs/index.php")
        sess.submit_url = "https://results.vtu.ac.in/D25J26Ecbcs/resultpage.php"
        sess.hidden_fields = {"Token": "abc123", "js_token": ""}
        sess.usn_field = "lns"
        sess.captcha_field = "captchacode"
        sess.captcha_url = "https://results.vtu.ac.in/captcha/vtu_captcha.php"

        import http.cookiejar
        cookie = http.cookiejar.Cookie(
            version=0,
            name="VISRE",
            value="test_cookie_val",
            port=None,
            port_specified=False,
            domain="results.vtu.ac.in",
            domain_specified=True,
            domain_initial_dot=False,
            path="/",
            path_specified=True,
            secure=True,
            expires=None,
            discard=True,
            comment=None,
            comment_url=None,
            rest={},
            rfc2109=False,
        )
        sess.cookie_jar.set_cookie(cookie)

        restored = HttpVtuSession.from_state_dict(sess.to_state_dict())
        self.assertEqual(restored.submit_url, sess.submit_url)
        self.assertEqual(restored.hidden_fields, {"Token": "abc123", "js_token": ""})
        self.assertEqual(restored.captcha_url, sess.captcha_url)
        cookie_names = {c.name: c.value for c in restored.cookie_jar}
        self.assertEqual(cookie_names.get("VISRE"), "test_cookie_val")

    def test_bot_block_detection_raises_structured_error(self):
        with self.assertRaises(VtuHttpBlockedError) as ctx:
            _check_for_bot_block("<html><title>Just a moment...</title></html>", status_code=200)
        self.assertIn("challenge", str(ctx.exception).lower())

        with self.assertRaises(VtuHttpBlockedError) as ctx2:
            _check_for_bot_block("Forbidden", status_code=403)
        self.assertEqual(ctx2.exception.http_status, 403)

    def test_db_session_persist_restore_and_expiry(self):
        mgr = OnDemandScraperManager()
        http_sess = HttpVtuSession("https://results.vtu.ac.in/D25J26Ecbcs/index.php")
        http_sess.hidden_fields = {"Token": "tok999"}
        session = OnDemandSession(
            session_id="sid-persist-1",
            usn="1RM25CD001",
            semester="1",
            context=None,
            page=None,
            target_url="https://results.vtu.ac.in/D25J26Ecbcs/index.php",
            student_usn="1RM25CD001",
            http_session=http_sess,
        )

        with patch("backend.app.services.ondemand_scraper.SessionLocal", self.TestingSessionLocal), \
             patch("backend.app.services.ondemand_scraper.IS_SERVERLESS", True):
            mgr._persist_http_session(session, mode="update")
            restored = mgr._restore_http_session("sid-persist-1")
            self.assertIsNotNone(restored)
            assert restored is not None
            self.assertEqual(restored.usn, "1RM25CD001")
            self.assertEqual(restored.http_session.hidden_fields, {"Token": "tok999"})

            # Force expiry >60s ago and verify restore returns None and prunes row
            db = self.TestingSessionLocal()
            row = db.query(VtuCaptchaSession).filter(VtuCaptchaSession.session_id == "sid-persist-1").first()
            row.expires_at = datetime.utcnow() - timedelta(seconds=5)
            db.commit()
            db.close()

            self.assertIsNone(mgr._restore_http_session("sid-persist-1"))

            # Verify fallback alert logging
            mgr._record_fallback_alert("1RM25CD099", "login", "https://results.vtu.ac.in/", "HTTP 403", 403)
            db = self.TestingSessionLocal()
            alert = db.query(ScraperFallbackAlert).filter(ScraperFallbackAlert.usn == "1RM25CD099").first()
            self.assertIsNotNone(alert)
            self.assertEqual(alert.http_status, 403)
            self.assertFalse(alert.resolved)
            db.close()

    def test_admin_fallback_toggle_and_alert_resolution(self):
        db = self.TestingSessionLocal()
        try:
            # Public settings default False
            pub = get_public_settings(db=db)
            self.assertTrue(pub["ok"])
            self.assertFalse(pub["vtu_use_render_playwright"])

            # Seed an unresolved alert
            alert = ScraperFallbackAlert(
                usn="1RM25CS010",
                mode="update",
                portal_url="https://results.vtu.ac.in/MJ26cbcs/index.php",
                error_message="Anti-bot challenge detected",
                http_status=403,
                resolved=False,
            )
            db.add(alert)
            db.commit()
            db.refresh(alert)
            alert_id = alert.id

            # Toggle ON
            tog = toggle_vtu_fallback(VtuFallbackToggleRequest(use_render_playwright=True), db=db)
            self.assertTrue(tog["use_render_playwright"])

            # Public settings reflects toggle immediately
            pub2 = get_public_settings(db=db)
            self.assertTrue(pub2["vtu_use_render_playwright"])

            # Admin status shows unresolved alert
            status = get_vtu_fallback_status(db=db)
            self.assertEqual(status["unresolved_count"], 1)
            self.assertEqual(status["alerts"][0]["usn"], "1RM25CS010")

            # Resolve alert
            res = resolve_vtu_fallback_alert(alert_id, db=db)
            self.assertTrue(res["ok"])

            status2 = get_vtu_fallback_status(db=db)
            self.assertEqual(status2["unresolved_count"], 0)

            # Toggle back OFF
            tog_off = toggle_vtu_fallback(VtuFallbackToggleRequest(use_render_playwright=False), db=db)
            self.assertFalse(tog_off["use_render_playwright"])

            # Verify AppSetting row value
            row = db.query(AppSetting).filter(AppSetting.key == "vtu_use_render_playwright").first()
            self.assertIsNotNone(row)
            self.assertEqual(row.value, "false")
        finally:
            db.close()


if __name__ == "__main__":
    unittest.main()
