import json
import urllib.request
import urllib.error


def send_b64_to_ocr(b64_string: str, timeout: int = 120) -> dict:
    """
    Send a base64-encoded image to the deployed OCR API and return the JSON result.
    Result keys: text, confidence, length, shape
    """
    payload = json.dumps({"image_b64": b64_string}).encode("utf-8")
    req = urllib.request.Request(
        "https://debugging-fyww.onrender.com/predict-b64",
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        raise RuntimeError(
            f"HTTP {e.code}: {e.read().decode('utf-8', errors='replace')}"
        )
    except urllib.error.URLError as e:
        raise RuntimeError(f"Connection error: {e.reason}")


if __name__ == "__main__":
    import base64
    import pathlib

    # Quick local test using one of your saved sample images.
    sample = pathlib.Path(r"C:\captcha test\samples\real\vtu_000.png")
    b64 = base64.b64encode(sample.read_bytes()).decode("utf-8")

    result = send_b64_to_ocr(b64)
    print(result)