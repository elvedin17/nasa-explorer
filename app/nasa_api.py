
from html.parser import HTMLParser
from urllib.parse import urlparse

import requests

NASA_APOD_URL = "https://science.nasa.gov/wp-json/wp/v2/apod-basic"
VIDEO_FILE_SUFFIXES = (".mp4", ".webm", ".ogv", ".ogg")
EMBED_HOSTS = {
    "youtube.com",
    "www.youtube.com",
    "youtube-nocookie.com",
    "www.youtube-nocookie.com",
    "player.vimeo.com",
}


class _MediaURLParser(HTMLParser):
    """Find the playable source inside NASA's APOD Basic HTML."""

    def __init__(self):
        super().__init__()
        self.video_depth = 0
        self.video_url = None
        self.embed_url = None

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        if tag == "video":
            self.video_depth += 1
            self.video_url = self.video_url or attributes.get("src")
        elif tag == "source" and self.video_depth:
            self.video_url = self.video_url or attributes.get("src")
        elif tag == "iframe":
            self.embed_url = self.embed_url or attributes.get("src")

    def handle_endtag(self, tag):
        if tag == "video" and self.video_depth:
            self.video_depth -= 1


def get_playable_media(picture):
    """Return a safe direct video URL or a supported YouTube/Vimeo embed URL."""
    parser = _MediaURLParser()
    parser.feed(picture.get("basic_html") or "")

    direct_url = parser.video_url or picture.get("video_url")
    embed_url = parser.embed_url or picture.get("embed_url")

    if direct_url:
        parsed = urlparse(direct_url)
        if parsed.scheme == "https" and parsed.path.lower().endswith(VIDEO_FILE_SUFFIXES):
            return {"video_url": direct_url, "embed_url": None}

    if embed_url:
        parsed = urlparse(embed_url)
        if parsed.scheme == "https" and parsed.hostname in EMBED_HOSTS:
            return {"video_url": None, "embed_url": embed_url}

    return {"video_url": None, "embed_url": None}


def get_astronomy_pictures(page=1, per_page=7):
    params = {
        "page": page,
        "per_page": per_page,
    }

    response = requests.get(
        NASA_APOD_URL,
        params=params,
        timeout=15
    )

    response.raise_for_status()

    data = response.json()

    if not isinstance(data, list):
        raise ValueError("NASA returned an unexpected response.")

    return data


def get_astronomy_picture():
    pictures = get_astronomy_pictures(per_page=1)
    if not pictures:
        raise ValueError("No NASA picture found.")
    return pictures[0]
