
from app.nasa_api import get_astronomy_picture


def main():
    picture = get_astronomy_picture()

    print("NASA EXPLORER")
    print("-------------------------")
    print("Title:", picture["title"])
    print("Date:", picture["date"])
    print("Explanation:", picture["explanation"])
    print("Image URL:", picture["url"])


if __name__ == "__main__":
    main()
