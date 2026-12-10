"""Server-side adapters for the business mailboxes and Zalo OA configured by operations."""

import base64
import json
import os
import time
from email.message import EmailMessage
from email.utils import parseaddr
from hashlib import sha256
from pathlib import Path
from urllib.parse import quote, urlparse

import requests

GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me"
GRAPH = "https://graph.microsoft.com/v1.0/me"
REQUIRED = {
    "gmail": ("ACCOUNT", "CLIENT_ID", "CLIENT_SECRET", "REFRESH_TOKEN", "FOLDER"),
    "outlook": ("ACCOUNT", "CLIENT_ID", "CLIENT_SECRET", "REFRESH_TOKEN", "FOLDER"),
    "zalo": ("OA_ID", "APP_ID", "OA_SECRET", "APP_SECRET", "REFRESH_TOKEN"),
}


def setting(provider, key):
    return os.environ.get(f"CRM_{provider.upper()}_{key}", "").strip()


def configured(provider):
    return all(setting(provider, k) for k in REQUIRED[provider])


def account(provider):
    return setting(provider, "OA_ID" if provider == "zalo" else "ACCOUNT").casefold()


def req(method, url, **args):
    res = requests.request(method, url, timeout=(5, 18), allow_redirects=False, **args)
    if not 200 <= res.status_code < 300:
        if res.status_code == 400 and args.get("data", {}).get("grant_type") == "refresh_token":
            try:
                error = res.json().get("error")
            except (ValueError, AttributeError):
                error = None
            if error in ("invalid_grant", "invalid_client"):
                raise ProviderError(401)
        raise ProviderError(res.status_code)
    return res


class ProviderError(Exception):
    def __init__(self, status):
        super().__init__("Provider request failed")
        self.status = status


def token(provider):
    directory = Path(os.environ.get("CRM_CHANNEL_STATE", "/data/channel-state"))
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    seed = setting(provider, "REFRESH_TOKEN")
    stamp = sha256(
        (
            account(provider)
            + setting(provider, "CLIENT_ID")
            + setting(provider, "APP_ID")
            + setting(provider, "FOLDER")
            + seed
        ).encode()
    ).hexdigest()
    path = directory / (provider + ".json")
    with (directory / (provider + ".lock")).open("a") as lock:
        if os.name == "nt":
            import msvcrt

            lock.seek(0)
            msvcrt.locking(lock.fileno(), msvcrt.LK_LOCK, 1)
        else:
            import fcntl

            fcntl.flock(lock, fcntl.LOCK_EX)
        cached = json.loads(path.read_text()) if path.is_file() else {}
        if cached.get("stamp") != stamp:
            cached = {}
        if cached.get("until", 0) > time.time() + 120:
            return cached["access_token"]
        form = {
            "grant_type": "refresh_token",
            "refresh_token": cached.get("refresh_token") or seed,
        }
        headers = {}
        if provider == "zalo":
            url = "https://oauth.zaloapp.com/v4/oa/access_token"
            form["app_id"] = setting(provider, "APP_ID")
            headers["secret_key"] = setting(provider, "APP_SECRET")
        else:
            url = (
                "https://oauth2.googleapis.com/token"
                if provider == "gmail"
                else "https://login.microsoftonline.com/common/oauth2/v2.0/token"
            )
            form.update(
                client_id=setting(provider, "CLIENT_ID"),
                client_secret=setting(provider, "CLIENT_SECRET"),
            )
        data = req("POST", url, data=form, headers=headers).json()
        if not data.get("access_token"):
            raise ProviderError(401)
        if provider != "zalo":
            auth = {"Authorization": "Bearer " + data["access_token"]}
            profile = req(
                "GET",
                GMAIL + "/profile"
                if provider == "gmail"
                else GRAPH + "?$select=mail,userPrincipalName",
                headers=auth,
            ).json()
            principal = (
                profile.get("emailAddress")
                or profile.get("mail")
                or profile.get("userPrincipalName")
                or ""
            )
            if principal.casefold() != account(provider):
                raise ProviderError(403)
            folder = quote(setting(provider, "FOLDER"), safe="")
            if provider == "gmail":
                label = req("GET", GMAIL + "/labels/" + folder, headers=auth).json()
                valid_folder = (
                    label.get("type") == "user" and label.get("name") == "Craftbyte CRM"
                )
            else:
                label = req(
                    "GET",
                    GRAPH + "/mailFolders/" + folder,
                    headers=auth,
                    params={"$select": "displayName"},
                ).json()
                valid_folder = label.get("displayName") == "Craftbyte CRM"
            if not valid_folder:
                raise ProviderError(403)
        new = dict(
            stamp=stamp,
            access_token=data["access_token"],
            until=time.time() + int(data.get("expires_in", 3600)),
            refresh_token=data.get("refresh_token") or form["refresh_token"],
        )
        temp = path.with_suffix(".new")
        with os.fdopen(
            os.open(temp, os.O_CREAT | os.O_TRUNC | os.O_WRONLY, 0o600), "w"
        ) as f:
            json.dump(new, f)
        os.replace(temp, path)
        return new["access_token"]


def transmit(provider, recipient, subject, body, access):
    auth = {"Authorization": "Bearer " + access}
    if provider == "gmail":
        letter = EmailMessage()
        letter["From"] = account(provider)
        letter["To"] = recipient
        letter["Subject"] = subject
        letter.set_content(body)
        return req(
            "POST",
            GMAIL + "/messages/send",
            headers=auth,
            json={"raw": base64.urlsafe_b64encode(letter.as_bytes()).decode()},
        ).json()["id"]
    if provider == "outlook":
        req(
            "POST",
            GRAPH + "/sendMail",
            headers=auth,
            json={
                "message": {
                    "subject": subject,
                    "body": {"contentType": "Text", "content": body},
                    "toRecipients": [{"emailAddress": {"address": recipient}}],
                }
            },
        )
        return None
    payload = req(
        "POST",
        "https://openapi.zalo.me/v3.0/oa/message/cs",
        headers={"access_token": access},
        json={"recipient": {"user_id": recipient}, "message": {"text": body}},
    ).json()
    if payload.get("error") != 0:
        raise ProviderError(400)
    return payload.get("data", {}).get("message_id")


def mailbox_page(provider, cursor):
    auth = {"Authorization": "Bearer " + token(provider)}
    folder = setting(provider, "FOLDER")
    if provider == "gmail":
        params = {"labelIds": folder, "maxResults": 25}
        if cursor:
            params["pageToken"] = cursor
        page = req("GET", GMAIL + "/messages", headers=auth, params=params).json()
        return [item["id"] for item in page.get("messages", [])], page.get(
            "nextPageToken"
        ) or ""
    url = cursor or (
        GRAPH + "/mailFolders/" + quote(folder, safe="") + "/messages/delta"
    )
    parsed = urlparse(url)
    if parsed.scheme != "https" or parsed.netloc != "graph.microsoft.com":
        raise ProviderError(400)
    auth["Prefer"] = 'IdType="ImmutableId", odata.maxpagesize=25'
    page = req(
        "GET", url, headers=auth, params=None if cursor else {"$select": "id"}
    ).json()
    return [m["id"] for m in page.get("value", []) if "@removed" not in m], page.get(
        "@odata.nextLink"
    ) or page["@odata.deltaLink"]


def read_mail(provider, mid):
    auth = {"Authorization": "Bearer " + token(provider)}
    item = quote(mid, safe="")
    if provider == "gmail":
        letter = req(
            "GET", GMAIL + "/messages/" + item, headers=auth, params={"format": "full"}
        ).json()
        data = letter["payload"]
        headers = {h["name"].lower(): h["value"] for h in data.get("headers", [])}

        def plain(part):
            if part.get("filename"):
                return ""
            if part.get("mimeType") == "text/plain" and part.get("body", {}).get(
                "data"
            ):
                return base64.urlsafe_b64decode(part["body"]["data"] + "==").decode(
                    "utf-8", "replace"
                )
            return "\n".join(filter(None, (plain(p) for p in part.get("parts", []))))

        from datetime import datetime, timezone

        when = datetime.fromtimestamp(int(letter["internalDate"]) / 1000, timezone.utc)
        return (
            parseaddr(headers.get("from", ""))[1],
            headers.get("subject", ""),
            plain(data) or letter.get("snippet", ""),
            when,
        )
    auth["Prefer"] = 'IdType="ImmutableId", outlook.body-content-type="text"'
    letter = req(
        "GET",
        GRAPH + "/messages/" + item,
        headers=auth,
        params={"$select": "from,subject,body,receivedDateTime"},
    ).json()
    from datetime import datetime

    return (
        letter.get("from", {}).get("emailAddress", {}).get("address", ""),
        letter.get("subject", ""),
        letter.get("body", {}).get("content", ""),
        datetime.fromisoformat(letter["receivedDateTime"].replace("Z", "+00:00")),
    )
