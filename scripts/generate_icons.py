"""生成 PWA 图标（仅构建期使用，运行时不依赖 Python）。"""
from pathlib import Path
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / "web" / "public"


def make(size: int) -> None:
    scale = 4
    s = size * scale
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    # 圆角主色底
    d.rounded_rectangle((0, 0, s - 1, s - 1), radius=int(s * 0.22), fill=(75, 63, 138, 255))
    # 抽象「脑 / 连接」：左右两瓣 + 中间连接
    cx, cy = s // 2, int(s * 0.46)
    r = int(s * 0.17)
    d.ellipse((cx - int(r * 1.75), cy - r, cx - int(r * 0.2), cy + r), outline=(255, 255, 255, 255), width=max(2, int(s * 0.028)))
    d.ellipse((cx + int(r * 0.2), cy - r, cx + int(r * 1.75), cy + r), outline=(255, 255, 255, 255), width=max(2, int(s * 0.028)))
    d.line((cx, cy - int(r * 0.8), cx, cy + int(r * 0.8)), fill=(255, 255, 255, 255), width=max(2, int(s * 0.028)))
    # 铜金记录点 + 三条笔记线
    d.ellipse((cx - int(s * 0.05), int(s * 0.71), cx + int(s * 0.05), int(s * 0.81)), fill=(224, 179, 86, 255))
    for i, w in enumerate((0.30, 0.24, 0.17)):
        y = int(s * (0.85 + i * 0.04))
        x0 = int(s * (0.5 - w / 2))
        d.line((x0, y, x0 + int(s * w), y), fill=(255, 255, 255, 210), width=max(2, int(s * 0.018)))
    img = img.resize((size, size), Image.LANCZOS)
    img.save(OUT / f"icon-{size}.png")
    print(f"generated icon-{size}.png")


if __name__ == "__main__":
    make(192)
    make(512)
