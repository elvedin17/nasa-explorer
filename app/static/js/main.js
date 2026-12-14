const PAGE_SIZE = 7;
let currentPage = 1;
let currentPictures = [];
let favorites = [];
let favoriteDates = new Set();
let viewMode = "discover";
let displayedPictures = [];
let selectedPicture = null;

const gallery = document.getElementById("gallery");
const statusMessage = document.getElementById("status");
const searchInput = document.getElementById("search-input");
const emptyState = document.getElementById("empty-state");
const dialog = document.getElementById("picture-dialog");
const dialogScroll = document.getElementById("dialog-scroll");
const gesturePanel = document.getElementById("gesture-panel");
const picturePageCache = new Map();
const preloadedImages = new Map();
let pageLoadId = 0;
let mediaLoadId = 0;

function formatDate(date) {
    if (!date) return "DATE UNKNOWN";
    return new Intl.DateTimeFormat("en-US", {
        day: "2-digit", month: "long", year: "numeric", timeZone: "UTC"
    }).format(new Date(`${date}T00:00:00Z`)).toUpperCase();
}

function safeExplanation(source) {
    const parsed = new DOMParser().parseFromString(source || "", "text/html");
    const allowed = new Set(["P", "BR", "STRONG", "EM", "B", "I", "A", "UL", "OL", "LI", "SUB", "SUP"]);
    const cleanChildren = (parent) => {
        const fragment = document.createDocumentFragment();
        for (const node of parent.childNodes) {
            if (node.nodeType === Node.TEXT_NODE) {
                fragment.append(document.createTextNode(node.textContent));
            } else if (node.nodeType === Node.ELEMENT_NODE && allowed.has(node.tagName)) {
                const clean = document.createElement(node.tagName.toLowerCase());
                clean.append(cleanChildren(node));
                if (node.tagName === "A") {
                    try {
                        const url = new URL(node.getAttribute("href"), window.location.href);
                        if (url.protocol === "https:") {
                            clean.href = url.href;
                            clean.target = "_blank";
                            clean.rel = "noopener noreferrer";
                        }
                    } catch { /* Invalid links stay as text. */ }
                }
                fragment.append(clean);
            } else if (node.nodeType === Node.ELEMENT_NODE) {
                fragment.append(cleanChildren(node));
            }
        }
        return fragment;
    };
    return cleanChildren(parsed.body);
}

function visiblePictures() {
    const source = viewMode === "favorites" ? favorites : currentPictures;
    const term = searchInput.value.trim().toLocaleLowerCase("en-US");
    return source.filter((picture) =>
        !term || `${picture.title || ""} ${picture.explanation || ""} ${picture.date || ""}`.toLocaleLowerCase("en-US").includes(term)
    );
}

function fetchPicturePage(page) {
    if (picturePageCache.has(page)) return picturePageCache.get(page);
    const request = fetch(`/api/pictures?page=${page}&per_page=${PAGE_SIZE}`).then(async (response) => {
        if (!response.ok) throw new Error("NASA archive request failed");
        return response.json();
    });
    picturePageCache.set(page, request);
    request.catch(() => {
        if (picturePageCache.get(page) === request) picturePageCache.delete(page);
    });
    return request;
}

function preloadPictureImage(picture) {
    if (!picture?.image_url || picture.media_type === "video" || picture.media_type === "iframe" || preloadedImages.has(picture.image_url)) return;
    const image = new Image();
    image.decoding = "async";
    image.addEventListener("error", () => preloadedImages.delete(picture.image_url), { once: true });
    preloadedImages.set(picture.image_url, image);
    image.src = picture.image_url;
    while (preloadedImages.size > 6) preloadedImages.delete(preloadedImages.keys().next().value);
}

function preloadNextPictures(picture) {
    const list = viewMode === "favorites" ? visiblePictures() : currentPictures;
    const index = list.findIndex((item) => item.date === picture?.date);
    if (index < 0) return;
    for (const offset of [-1, 1, 2]) preloadPictureImage(list[index + offset]);
    if (viewMode === "discover" && index >= list.length - 2 && list.length === PAGE_SIZE) {
        fetchPicturePage(currentPage + 1).then((result) => {
            (result.items || []).slice(0, 3).forEach(preloadPictureImage);
        }).catch(() => {});
    }
}

function createCard(picture, index = 0) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "picture-card";
    card.style.setProperty("--card-index", String(Math.min(index, 8)));
    card.setAttribute("aria-label", `${picture.title}, ${formatDate(picture.date)}. Open details.`);

    const imageWrap = document.createElement("div");
    imageWrap.className = "card-image-wrap";
    if (picture.image_url) {
        const image = document.createElement("img");
        image.src = picture.image_url;
        image.alt = picture.title || "NASA Astronomy Picture of the Day";
        image.loading = "lazy";
        image.decoding = "async";
        imageWrap.append(image);
    }
    const tag = document.createElement("span");
    tag.className = "media-tag";
    tag.textContent = picture.media_type === "image" ? "NASA · APOD" : `NASA · ${(picture.media_type || "MEDIA").toUpperCase()}`;
    imageWrap.append(tag);
    if (picture.media_type === "video" || picture.media_type === "iframe") {
        const play = document.createElement("span");
        play.className = "card-play-icon";
        play.textContent = "▶";
        play.setAttribute("aria-hidden", "true");
        imageWrap.append(play);
    }
    if (favoriteDates.has(picture.date)) {
        const star = document.createElement("span");
        star.className = "card-favorite saved";
        star.textContent = "★";
        star.setAttribute("aria-label", "Saved");
        imageWrap.append(star);
    }

    const copy = document.createElement("div");
    copy.className = "card-copy";
    const date = document.createElement("p");
    date.className = "card-date";
    date.textContent = formatDate(picture.date);
    const title = document.createElement("h3");
    title.className = "card-title";
    title.textContent = picture.title || "NASA Astronomy Picture of the Day";
    const open = document.createElement("div");
    open.className = "card-open";
    const label = document.createElement("span");
    label.textContent = "EXPLORE";
    const arrow = document.createElement("span");
    arrow.setAttribute("aria-hidden", "true");
    arrow.textContent = "↗";
    open.append(label, arrow);
    copy.append(date, title, open);
    card.append(imageWrap, copy);
    card.addEventListener("click", () => openPicture(picture));
    return card;
}

function renderGallery() {
    displayedPictures = visiblePictures();
    gallery.replaceChildren(...displayedPictures.map((picture, index) => createCard(picture, index)));
    emptyState.hidden = displayedPictures.length > 0;
    emptyState.textContent = viewMode === "favorites"
        ? "No favorites saved yet. Open an image and click Save."
        : "No images on this page match your search.";
    document.getElementById("result-count").textContent = `${String(displayedPictures.length).padStart(2, "0")} IMAGES`;
    document.getElementById("favorite-count").textContent = String(favorites.length);
    document.getElementById("page-label").textContent = viewMode === "favorites"
        ? "YOUR FAVORITES"
        : `PAGE ${String(currentPage).padStart(2, "0")}`;
    document.getElementById("previous-page").disabled = viewMode === "favorites" || currentPage <= 1;
    document.getElementById("next-page").disabled = viewMode === "favorites" || currentPictures.length < PAGE_SIZE;
}

function setExplanationVisible(visible) {
    const explanation = document.getElementById("dialog-explanation");
    const button = document.getElementById("toggle-explanation");
    explanation.hidden = !visible;
    button.setAttribute("aria-expanded", String(visible));
    button.textContent = visible ? "HIDE EXPLANATION" : "SHOW EXPLANATION";
    dialog.classList.toggle("explanation-open", visible);
    if (visible) {
        requestAnimationFrame(() => {
            if (dialog.open && !explanation.hidden) explanation.scrollIntoView({ block: "start", behavior: "smooth" });
        });
    } else if (dialog.open) {
        dialog.scrollTo({ top: 0, behavior: "smooth" });
    }
}

function updateFavoriteButton() {
    const button = document.getElementById("favorite-button");
    if (!selectedPicture) return;
    const saved = favoriteDates.has(selectedPicture.date);
    button.setAttribute("aria-pressed", String(saved));
    button.innerHTML = saved ? "★ <span>SAVED</span>" : "☆ <span>SAVE</span>";
}

function clearPictureMedia(media) {
    media.querySelectorAll("video").forEach((player) => {
        player.pause();
        player.removeAttribute("src");
        player.load();
    });
    media.querySelectorAll("iframe").forEach((player) => { player.src = "about:blank"; });
    media.querySelectorAll("img").forEach((image) => image.removeAttribute("src"));
    media.replaceChildren();
}

function openPicture(picture) {
    selectedPicture = picture;
    const requestId = ++mediaLoadId;
    dialog.scrollTop = 0;
    document.getElementById("dialog-date").textContent = `NASA APOD  /  ${formatDate(picture.date)}`;
    document.getElementById("dialog-title").textContent = picture.title || "NASA Astronomy Picture of the Day";
    document.getElementById("dialog-explanation").replaceChildren(safeExplanation(picture.explanation));
    setExplanationVisible(false);
    const credit = document.getElementById("dialog-copyright");
    credit.replaceChildren();
    if (picture.copyright) {
        credit.append(document.createTextNode("IMAGE CREDIT  /  "));
        credit.append(safeExplanation(picture.copyright));
    }
    const article = document.getElementById("dialog-article");
    article.href = picture.article_url || "https://science.nasa.gov/apod/";
    const media = document.getElementById("dialog-media");
    media.classList.remove("is-loading");
    clearPictureMedia(media);
    if (picture.media_type === "image" && picture.image_url) {
        const image = document.createElement("img");
        image.alt = picture.title || "NASA Astronomy Picture of the Day";
        image.decoding = "async";
        const loading = document.createElement("div");
        loading.className = "media-placeholder media-loading";
        loading.setAttribute("role", "status");
        loading.textContent = "Loading NASA image …";
        image.addEventListener("load", () => {
            if (requestId !== mediaLoadId) return;
            media.classList.remove("is-loading");
            loading.remove();
        }, { once: true });
        image.addEventListener("error", () => {
            if (requestId !== mediaLoadId) return;
            media.classList.remove("is-loading");
            image.remove();
            loading.classList.remove("media-loading");
            loading.textContent = "Image could not be loaded. Open the NASA original below.";
        }, { once: true });
        media.classList.add("is-loading");
        media.replaceChildren(loading, image);
        image.src = picture.image_url;
    } else if (picture.video_url) {
        const player = document.createElement("video");
        player.controls = true;
        player.autoplay = true;
        player.muted = true;
        player.defaultMuted = true;
        player.playsInline = true;
        player.preload = "auto";
        player.setAttribute("muted", "");
        player.setAttribute("aria-label", picture.title || "NASA APOD Video");
        media.append(player);
        player.src = picture.video_url;
        player.play().catch(() => {
            if (!media.contains(player)) return;
            const hint = document.createElement("p");
            hint.className = "media-autoplay-hint";
            hint.textContent = "Autoplay blocked? Start the video with the player controls. Sound is muted at first.";
            media.append(hint);
        });
    } else if (picture.embed_url) {
        const player = document.createElement("iframe");
        const embedUrl = new URL(picture.embed_url);
        embedUrl.searchParams.set("autoplay", "1");
        embedUrl.searchParams.set("mute", "1");
        embedUrl.searchParams.set("playsinline", "1");
        player.src = embedUrl.href;
        player.title = picture.title || "NASA APOD Video";
        player.allow = "autoplay; encrypted-media; picture-in-picture; web-share";
        player.referrerPolicy = "strict-origin-when-cross-origin";
        player.allowFullscreen = true;
        player.loading = "eager";
        media.append(player);
    } else {
        const placeholder = document.createElement("div");
        placeholder.className = "media-placeholder";
        placeholder.textContent = picture.media_type === "image"
            ? "No preview is available for this image."
            : "No playable media was found. Open the NASA original below.";
        media.append(placeholder);
    }
    updateFavoriteButton();
    const index = displayedPictures.findIndex((item) => item.date === picture.date);
    document.getElementById("dialog-prev").disabled = viewMode === "favorites" && displayedPictures.length < 2;
    document.getElementById("dialog-next").disabled = viewMode === "favorites" && displayedPictures.length < 2;
    if (!dialog.open) dialog.showModal();
    if (!gesturePanel.hidden && gesturePanel.parentElement !== dialog) dialog.insertBefore(gesturePanel, dialogScroll);
    dialog.dataset.selectedIndex = String(index);
    preloadNextPictures(picture);
}

async function loadFavorites() {
    const response = await fetch("/api/favorites");
    if (!response.ok) throw new Error("Could not load favorites");
    const data = await response.json();
    favorites = data.items || [];
    favoriteDates = new Set(favorites.map((picture) => picture.date));
    renderGallery();
}

async function toggleFavorite() {
    if (!selectedPicture) return;
    const date = selectedPicture.date;
    const saved = favoriteDates.has(date);
    const response = saved
        ? await fetch(`/api/favorites/${encodeURIComponent(date)}`, { method: "DELETE" })
        : await fetch("/api/favorites", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(selectedPicture),
        });
    if (!response.ok) throw new Error("Could not update favorite");
    if (saved) {
        favoriteDates.delete(date);
        favorites = favorites.filter((picture) => picture.date !== date);
    } else {
        favoriteDates.add(date);
        favorites = [selectedPicture, ...favorites.filter((picture) => picture.date !== date)];
    }
    updateFavoriteButton();
    renderGallery();
}

function safeToggleFavorite() {
    toggleFavorite().catch((error) => {
        statusMessage.textContent = "Could not save this favorite.";
        console.error(error);
    });
}

async function loadPage(page, openAt = null) {
    const requestId = ++pageLoadId;
    statusMessage.textContent = "Syncing the NASA archive …";
    gallery.setAttribute("aria-busy", "true");
    try {
        const result = await fetchPicturePage(page);
        if (requestId !== pageLoadId) return;
        currentPictures = result.items || [];
        currentPage = page;
        viewMode = "discover";
        document.getElementById("feed-caption").textContent = page === 1 ? "NASA APOD · LAST 7 DAYS" : "NASA APOD · ARCHIVE";
        document.querySelector(".section-heading h2").textContent = "Latest Discoveries";
        document.getElementById("discover-tab").classList.add("active");
        document.getElementById("favorites-tab").classList.remove("active");
        renderGallery();
        statusMessage.textContent = currentPictures.length
            ? `${currentPictures.length} NASA images loaded. Search filters this page.`
            : "You have reached the end of the available archive.";
        currentPictures.slice(0, 3).forEach(preloadPictureImage);
        if (currentPictures.length === PAGE_SIZE) {
            fetchPicturePage(page + 1).then((nextPage) => {
                (nextPage.items || []).slice(0, 3).forEach(preloadPictureImage);
            }).catch(() => {});
        }
        if (openAt !== null && currentPictures.length) openPicture(currentPictures[Math.max(0, Math.min(openAt, currentPictures.length - 1))]);
    } catch (error) {
        if (requestId === pageLoadId) {
            statusMessage.textContent = "The NASA archive is unavailable right now. Please reload the page.";
            console.error(error);
        }
    } finally {
        if (requestId === pageLoadId) {
            gallery.setAttribute("aria-busy", "false");
            if (page === 1) window.dispatchEvent(new Event("nasa-app-ready"));
        }
    }
}

async function navigatePicture(direction) {
    if (!selectedPicture) return;
    const list = viewMode === "favorites" ? visiblePictures() : currentPictures;
    const index = list.findIndex((picture) => picture.date === selectedPicture.date);
    if (index >= 0 && index + direction >= 0 && index + direction < list.length) {
        openPicture(list[index + direction]);
        return;
    }
    if (viewMode === "favorites" && list.length > 1) {
        openPicture(list[(index + direction + list.length) % list.length]);
        return;
    }
    if (viewMode !== "discover") return;
    if (direction > 0 && index === list.length - 1) await loadPage(currentPage + 1, 0);
    else if (direction < 0 && index === 0 && currentPage > 1) await loadPage(currentPage - 1, PAGE_SIZE - 1);
}

async function showFavorites() {
    pageLoadId += 1;
    gallery.setAttribute("aria-busy", "false");
    viewMode = "favorites";
    document.getElementById("discover-tab").classList.remove("active");
    document.getElementById("favorites-tab").classList.add("active");
    document.querySelector(".section-heading h2").textContent = "Saved Favorites";
    document.getElementById("feed-caption").textContent = "YOUR PERSONAL ARCHIVE";
    document.getElementById("previous-page").disabled = true;
    document.getElementById("next-page").disabled = true;
    statusMessage.textContent = "Your saved NASA images.";
    try {
        await loadFavorites();
    } catch (error) {
        statusMessage.textContent = "Could not load favorites.";
        console.error(error);
    }
}

function handleHandGesture(event) {
    const gesture = event.detail?.gesture;
    if (gesture === "left") navigatePicture(-1);
    if (gesture === "right") navigatePicture(1);
    if (gesture === "toggle-explanation") {
        setExplanationVisible(document.getElementById("dialog-explanation").hidden);
    }
    if (gesture === "favorite") safeToggleFavorite();
}

document.getElementById("previous-page").addEventListener("click", () => loadPage(Math.max(1, currentPage - 1)));
document.getElementById("next-page").addEventListener("click", () => loadPage(currentPage + 1));
document.getElementById("discover-tab").addEventListener("click", () => loadPage(1));
document.getElementById("favorites-tab").addEventListener("click", showFavorites);
document.getElementById("close-dialog").addEventListener("click", () => dialog.close());
document.getElementById("dialog-prev").addEventListener("click", () => navigatePicture(-1));
document.getElementById("dialog-next").addEventListener("click", () => navigatePicture(1));
document.getElementById("toggle-explanation").addEventListener("click", () => {
    setExplanationVisible(document.getElementById("dialog-explanation").hidden);
});
document.getElementById("favorite-button").addEventListener("click", safeToggleFavorite);
dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
});
dialog.addEventListener("close", () => {
    const media = document.getElementById("dialog-media");
    mediaLoadId += 1;
    media.classList.remove("is-loading");
    clearPictureMedia(media);
    if (gesturePanel.parentElement === dialog) document.body.append(gesturePanel);
});
searchInput.addEventListener("input", renderGallery);
document.addEventListener("keydown", (event) => {
    if (event.key === "/" && !["INPUT", "TEXTAREA"].includes(document.activeElement.tagName)) {
        event.preventDefault();
        searchInput.focus();
    }
    if (!dialog.open) return;
    if (event.key === "ArrowLeft") navigatePicture(-1);
    if (event.key === "ArrowRight") navigatePicture(1);
    if (event.key === "ArrowDown") setExplanationVisible(true);
    if (event.key === "ArrowUp") setExplanationVisible(false);
});
window.addEventListener("nasa-hand-gesture", handleHandGesture);
window.addEventListener("nasa-hand-control-started", (event) => {
    if (event.detail?.mode === "solar") {
        document.getElementById("solar-system").scrollIntoView({
            behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
            block: "start",
        });
        return;
    }
    if (dialog.open) return;
    const pictures = visiblePictures();
    if (pictures.length) openPicture(pictures[0]);
});

Promise.all([loadPage(1), loadFavorites().catch((error) => console.error(error))]);
