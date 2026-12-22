from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "assets"
ASSETS.mkdir(exist_ok=True)

SCALE = 4
SIZE = 256

def draw_icon(color):
    image = Image.new("RGBA", (SIZE * SCALE, SIZE * SCALE), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    def s(value): return value * SCALE
    bar_height = 34
    radius = 17
    top = 58
    gap = 42
    left = 86
    right = 206
    spine_x = 54
    spine_top = top + bar_height // 2
    spine_bottom = top + 2 * (bar_height + gap) + bar_height // 2
    draw.rounded_rectangle([s(spine_x - 6), s(spine_top), s(spine_x + 6), s(spine_bottom)], radius=s(6), fill=color)
    for index in range(3):
        y = top + index * (bar_height + gap)
        cy = y + bar_height // 2
        draw.rounded_rectangle([s(spine_x), s(cy - 5), s(left + 4), s(cy + 5)], radius=s(5), fill=color)
        draw.rounded_rectangle([s(left), s(y), s(right), s(y + bar_height)], radius=s(radius), fill=color)
        draw.ellipse([s(left + 12), s(y + 8), s(left + 30), s(y + 26)], fill=(0, 0, 0, 0))
    return image.resize((SIZE, SIZE), Image.LANCZOS)

draw_icon((15, 23, 42, 255)).save(ASSETS / "icon-light.png")
draw_icon((226, 232, 240, 255)).save(ASSETS / "icon-dark.png")
print("icons written")
