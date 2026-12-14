
from pathlib import Path
import sys

PROJECT_DIR = Path(__file__).resolve().parent.parent
if str(PROJECT_DIR) not in sys.path:
    sys.path.insert(0, str(PROJECT_DIR))

import requests
from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from app.database import get_favorites, remove_favorite, save_favorite
from app.nasa_api import get_astronomy_picture, get_astronomy_pictures, get_playable_media


BASE_DIR = Path(__file__).resolve().parent

app = FastAPI(title="NASA Explorer")


class FavoritePicture(BaseModel):
    title: str = Field(max_length=500)
    date: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    explanation: str = ""
    image_url: str | None = None
    video_url: str | None = None
    embed_url: str | None = None
    article_url: str | None = None
    media_type: str = "image"
    copyright: str | None = None

app.mount(
    "/static",
    StaticFiles(directory=BASE_DIR / "static"),
    name="static"
)


@app.get("/")
def home():
    return FileResponse(BASE_DIR / "templates" / "index.html")


@app.get("/api/picture")
def get_picture():
    try:
        picture = get_astronomy_picture()
    except requests.RequestException as error:
        raise HTTPException(
            status_code=502,
            detail="Could not retrieve NASA data."
        ) from error

    return format_picture(picture)


@app.get("/api/pictures")
def get_pictures(
    page: int = Query(default=1, ge=1),
    per_page: int = Query(default=7, ge=1, le=25),
):
    try:
        pictures = get_astronomy_pictures(page=page, per_page=per_page)
    except requests.RequestException as error:
        raise HTTPException(
            status_code=502,
            detail="Could not retrieve NASA data.",
        ) from error

    return {
        "items": [format_picture(picture) for picture in pictures],
        "page": page,
        "per_page": per_page,
        "has_items": bool(pictures),
    }


@app.get("/api/favorites")
def list_favorites():
    return {"items": get_favorites()}


@app.post("/api/favorites")
def add_favorite(picture: FavoritePicture):
    save_favorite(picture.model_dump())
    return {"saved": True, "date": picture.date}


@app.delete("/api/favorites/{date}")
def delete_favorite(date: str):
    if not remove_favorite(date):
        raise HTTPException(status_code=404, detail="Favorite not found.")
    return {"saved": False, "date": date}


def format_picture(picture):
    media_type = picture.get("media_type") or "image"
    playable_media = get_playable_media(picture) if media_type in {"video", "iframe"} else {}
    return {
        "title": picture.get("title"),
        "date": picture.get("date"),
        "explanation": picture.get("explanation"),
        "image_url": picture.get("hdurl") or picture.get("thumbnail_url") or picture.get("image_url"),
        "video_url": playable_media.get("video_url"),
        "embed_url": playable_media.get("embed_url"),
        "article_url": picture.get("url") or picture.get("permalink"),
        "media_type": media_type,
        "copyright": picture.get("copyright")
    }


if __name__ == "__main__":
    import os
    import threading
    import webbrowser

    import uvicorn

    def open_site_in_edge():
        url = "http://127.0.0.1:8000"
        if sys.platform == "win32":
            try:
                os.startfile(f"microsoft-edge:{url}")
                return
            except OSError:
                pass
        webbrowser.open(url)

    threading.Timer(1.2, open_site_in_edge).start()
    uvicorn.run(app, host="127.0.0.1", port=8000)
