# NASA Explorer

**Your personal window into the universe.** NASA Explorer is a small astronomy archive built with FastAPI and NASA's Astronomy Picture of the Day (APOD) API. Browse recent discoveries, open the full image and explanation, save favorites, explore the solar system, or navigate the gallery with hand gestures.

## Features

- Browse APOD entries in a paginated gallery, with titles, dates, images, explanations, and NASA source links.
- Search the currently loaded archive page by title or explanation.
- Save and revisit favorites in a local SQLite database.
- Explore an animated, interactive model of the eight planets.
- Optionally use webcam hand tracking to swipe through images and control the interface.
- View APOD videos when NASA provides a video entry.

## Run locally

Python 3.10 or newer is recommended.

```powershell
py -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m uvicorn app.web:app --reload
```

Open <http://127.0.0.1:8000> in your browser. Do not open `index.html` directly: FastAPI serves the page, styles, scripts, and NASA data.

The app can also be run with Docker:

```powershell
docker build -t nasa-explorer .
docker run --rm -p 8000:8000 -v nasa-explorer-data:/data nasa-explorer
```

## Hand controls

Choose **Start hand tracking** and grant camera access. The browser needs `localhost` or HTTPS for camera access. Hand tracking runs in the browser and loads MediaPipe assets from its configured CDN when enabled. The interface shows the camera preview while tracking is active. Browser autoplay policies may require starting videos manually.

## Project structure

```text
app/
  database.py       SQLite favorites
  main.py           application entry point
  nasa_api.py       NASA APOD client
  web.py            FastAPI routes
  static/           CSS and browser JavaScript
  templates/        HTML templates
tests/              API tests
```

Favorites and local environment files are excluded from Git. The app currently uses NASA's public APOD endpoint.

## Credits

APOD content and media are provided by NASA and credited on their respective entries. Planet texture assets are credited in the solar system view. Media and trademarks belong to their respective owners; this project is an independent educational project and is not affiliated with NASA.

