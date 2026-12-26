from pathlib import Path
from pydantic_settings import BaseSettings

_BACKEND_ENV_FILE = Path(__file__).resolve().parent.parent / ".env"

class Settings(BaseSettings):
    DATABASE_URL: str = "sqlite:///./vtuwhatnow.db"
    
    # Official VTU Results Entry URLs
    VTU_URL_SEM1: str = "https://results.vtu.ac.in/D25J26Ecbcs/index.php"
    VTU_URL_SEM2: str = "https://results.vtu.ac.in/MJ26cbcs/index.php"
    VTU_URL_MAKEUP: str = "https://results.vtu.ac.in/SME26cbcs/index.php"
    
    # Scraping politeness delays (in seconds)
    DELAY_MIN: int = 2
    DELAY_MAX: int = 3
    
    # CORS - allow all origins by default for seamless Vercel / Render hosting
    ALLOWED_ORIGINS: str = "*"

    # Admin Panel Protection
    ADMIN_PASSWORD: str = "admin"
    SECRET_KEY: str = ""

    # Playwright Concurrency Throttle (active simultaneous browser contexts)
    # Strictly limits active concurrent Playwright captchas (fallback & admin batch)
    MAX_CONCURRENT_SCRAPERS: int = 5

    # Plain-HTTP fast path for on-demand student CAPTCHAs (~1MB RAM each vs ~80MB Chromium).
    # Automatically falls back to Playwright if HTTP fails to reach/parse VTU.
    ON_DEMAND_USE_HTTP: bool = True
    MAX_CONCURRENT_HTTP_SCRAPERS: int = 30

    # Gate synchronous init_db() schema checks on cold start (set true locally or during migrations)
    RUN_SCHEMA_INIT: bool = False

    # Web Push VAPID credentials (set in Render / GitHub Secrets for live alerts)
    VAPID_PUBLIC_KEY: str = ""
    VAPID_PRIVATE_KEY: str = ""
    VAPID_CLAIMS_EMAIL: str = "mailto:admin@vtuwhatnow.app"
    VAPID_EMAIL: str = ""

    class Config:
        env_file = (str(_BACKEND_ENV_FILE), ".env")
        extra = "allow"

settings = Settings()
