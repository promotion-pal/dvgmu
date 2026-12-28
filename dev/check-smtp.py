"""One SMTP authentication check against Yandex, without sending mail."""
import json
import re
import smtplib
import ssl
import subprocess
import sys
from pathlib import Path


def main():
    compose = Path(__file__).resolve().with_name("docker-compose.yml")
    config = subprocess.check_output(
        ["docker", "compose", "-f", str(compose), "config", "--format", "json"],
        stderr=subprocess.DEVNULL,
    )
    env = json.loads(config)["services"]["notification"]["environment"]
    host = env["SMTP_HOST"]
    if (host, str(env["SMTP_PORT"]), env["SMTP_TLS_MODE"]) != ("smtp.yandex.ru", "465", "tls"):
        sys.exit("Ожидался smtp.yandex.ru:465 с TLS. Проверка остановлена.")
    login = env.get("SMTP_USERNAME") or env["SMTP_FROM"]
    password = env["SMTP_PASSWORD"]
    if not login or not password:
        sys.exit("Нет логина или пароля SMTP.")
    stage = "TLS"
    try:
        with smtplib.SMTP_SSL(host, 465, timeout=12, context=ssl.create_default_context()) as client:
            stage = "EHLO"
            client.ehlo()
            methods = client.esmtp_features.get("auth", "").upper().split()
            print("SMTP AUTH:", ", ".join(m for m in ("PLAIN", "LOGIN") if m in methods))
            if "LOGIN" not in methods:
                sys.exit("Сервер не предложил LOGIN. Авторизация не выполнялась.")
            stage = "AUTH LOGIN"
            responses = iter((login, password))
            code, _ = client.auth("LOGIN", lambda _: next(responses), initial_response_ok=False)
            print("AUTH LOGIN:", code, "— вход выполнен, письмо не отправлялось.")
    except smtplib.SMTPResponseException as exc:
        msg = exc.smtp_error.decode("utf8", "replace")
        matches = re.findall(r'\b[245]\.\d+\.\d+\b|access rights|access denied|not permitted|invalid user or password|invalid credentials|captcha|blocked|application password|authentication failed|disabled|suspicious', msg, re.I)
        sys.exit(f"{stage}: {exc.smtp_code} {' '.join(matches)}")
    except (OSError, smtplib.SMTPException) as exc:
        sys.exit(f"{stage}: {type(exc).__name__} (errno={getattr(exc, 'errno', None)})")


if __name__ == "__main__":
    main()
