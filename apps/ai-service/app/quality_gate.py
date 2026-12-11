import os
from array import array
from io import BytesIO
from statistics import pvariance

from PIL import Image, ImageOps, UnidentifiedImageError


class InvalidPhoto(ValueError):
    pass


def check_focus(photo: Image.Image) -> None:
    # Deployment may supply an approved cutoff for this exact measurement.
    minimum = os.getenv("AI_FOCUS_MIN_VARIANCE")
    if not minimum:
        return
    gray = photo.convert("L")
    gray.thumbnail((224, 224), Image.Resampling.BILINEAR)
    width, height = gray.size
    pixels = gray.tobytes()
    response = array(
        "h",
        (
            pixels[i - 1]
            + pixels[i + 1]
            + pixels[i - width]
            + pixels[i + width]
            - 4 * pixels[i]
            for y in range(1, height - 1)
            for x in range(1, width - 1)
            for i in (y * width + x,)
        ),
    )
    if not response or pvariance(response) < float(minimum):
        raise InvalidPhoto()


def decode_photo(data: bytes) -> Image.Image:
    try:
        with Image.open(BytesIO(data), formats=("JPEG", "PNG")) as image:
            if (
                image.width * image.height > 40_000_000
                or getattr(image, "n_frames", 1) != 1
            ):
                raise InvalidPhoto()
            photo = ImageOps.exif_transpose(image).convert("RGB")
            if all(low == high for low, high in photo.getextrema()):
                raise InvalidPhoto()
            check_focus(photo)
            return photo
    except (
        OSError,
        SyntaxError,
        ValueError,
        UnidentifiedImageError,
        Image.DecompressionBombError,
    ) as error:
        raise InvalidPhoto() from error
