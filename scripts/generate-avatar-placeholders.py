#!/usr/bin/env python3
"""Generate 512x512 transparent placeholder avatar layers with locked alignment.

Replace these files with ChatGPT art using the same filenames and canvas.
Do not change head center / radius — the compositor assumes this geometry.
"""
from __future__ import annotations

import math
import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "public" / "avatars"
SIZE = 512
CX, CY = 256.0, 278.0
HEAD_R = 168.0


def clamp(v: float, lo: float = 0.0, hi: float = 1.0) -> float:
    return lo if v < lo else hi if v > hi else v


def write_png(path: Path, pixels: list[int]) -> None:
    raw = bytearray()
    row = SIZE * 4
    for y in range(SIZE):
        raw.append(0)
        raw.extend(pixels[y * row : (y + 1) * row])

    def chunk(tag: bytes, data: bytes) -> bytes:
        return (
            struct.pack(">I", len(data))
            + tag
            + data
            + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("wb") as f:
        f.write(b"\x89PNG\r\n\x1a\n")
        f.write(chunk(b"IHDR", struct.pack(">IIBBBBB", SIZE, SIZE, 8, 6, 0, 0, 0)))
        f.write(chunk(b"IDAT", zlib.compress(bytes(raw), 9)))
        f.write(chunk(b"IEND", b""))
    print(f"wrote {path.relative_to(ROOT.parent.parent)}")


def blank() -> list[int]:
    return [0] * (SIZE * SIZE * 4)


def blend(px: list[int], x: int, y: int, r: float, g: float, b: float, a: float) -> None:
    if a <= 0 or x < 0 or y < 0 or x >= SIZE or y >= SIZE:
        return
    i = (y * SIZE + x) * 4
    src_a = clamp(a)
    dst_a = px[i + 3] / 255.0
    out_a = src_a + dst_a * (1 - src_a)
    if out_a <= 0:
        return
    inv = 1 - src_a
    px[i] = int((r * src_a + (px[i] / 255.0) * dst_a * inv) / out_a * 255)
    px[i + 1] = int((g * src_a + (px[i + 1] / 255.0) * dst_a * inv) / out_a * 255)
    px[i + 2] = int((b * src_a + (px[i + 2] / 255.0) * dst_a * inv) / out_a * 255)
    px[i + 3] = int(out_a * 255)


def stamp_circle(
    px: list[int],
    cx: float,
    cy: float,
    radius: float,
    color: tuple[float, float, float],
    alpha: float = 1.0,
    softness: float = 1.25,
) -> None:
    r0 = int(cx - radius - 2)
    r1 = int(cx + radius + 3)
    c0 = int(cy - radius - 2)
    c1 = int(cy + radius + 3)
    cr, cg, cb = color
    for y in range(max(0, c0), min(SIZE, c1)):
        for x in range(max(0, r0), min(SIZE, r1)):
            d = math.hypot(x - cx, y - cy)
            a = clamp((radius - d) / softness) * alpha
            if a > 0:
                blend(px, x, y, cr, cg, cb, a)


def stamp_ring(
    px: list[int],
    cx: float,
    cy: float,
    inner: float,
    outer: float,
    color: tuple[float, float, float],
    alpha: float = 1.0,
) -> None:
    r0 = int(cx - outer - 2)
    r1 = int(cx + outer + 3)
    c0 = int(cy - outer - 2)
    c1 = int(cy + outer + 3)
    cr, cg, cb = color
    for y in range(max(0, c0), min(SIZE, c1)):
        for x in range(max(0, r0), min(SIZE, r1)):
            d = math.hypot(x - cx, y - cy)
            a = clamp(outer - d) * clamp(d - inner)
            a = min(1.0, a) * alpha
            if a > 0:
                blend(px, x, y, cr, cg, cb, a)


def stamp_capsule(
    px: list[int],
    x0: float,
    y0: float,
    x1: float,
    y1: float,
    radius: float,
    color: tuple[float, float, float],
    alpha: float = 1.0,
) -> None:
    dx, dy = x1 - x0, y1 - y0
    length = math.hypot(dx, dy) or 1.0
    nx, ny = dx / length, dy / length
    pad = int(radius + 3)
    minx, maxx = int(min(x0, x1) - pad), int(max(x0, x1) + pad)
    miny, maxy = int(min(y0, y1) - pad), int(max(y0, y1) + pad)
    cr, cg, cb = color
    for y in range(max(0, miny), min(SIZE, maxy + 1)):
        for x in range(max(0, minx), min(SIZE, maxx + 1)):
            vx, vy = x - x0, y - y0
            t = clamp((vx * nx + vy * ny) / length)
            px_, py_ = x0 + nx * t * length, y0 + ny * t * length
            d = math.hypot(x - px_, y - py_)
            a = clamp((radius - d) / 1.2) * alpha
            if a > 0:
                blend(px, x, y, cr, cg, cb, a)


def stamp_ellipse(
    px: list[int],
    cx: float,
    cy: float,
    rx: float,
    ry: float,
    color: tuple[float, float, float],
    alpha: float = 1.0,
    rot: float = 0.0,
) -> None:
    cos_a, sin_a = math.cos(rot), math.sin(rot)
    pad = int(max(rx, ry) + 3)
    cr, cg, cb = color
    for y in range(max(0, int(cy - pad)), min(SIZE, int(cy + pad + 1))):
        for x in range(max(0, int(cx - pad)), min(SIZE, int(cx + pad + 1))):
            dx, dy = x - cx, y - cy
            lx = dx * cos_a + dy * sin_a
            ly = -dx * sin_a + dy * cos_a
            d = math.hypot(lx / rx, ly / ry)
            a = clamp((1.0 - d) / 0.012) * alpha
            if a > 0:
                blend(px, x, y, cr, cg, cb, a)


def dist_round(x: float, y: float) -> float:
    return HEAD_R - math.hypot(x - CX, y - CY)


def dist_tall(x: float, y: float) -> float:
    # Same height as round so hats still land; narrower egg.
    nx = (x - CX) / 132.0
    ny = (y - CY) / 168.0
    return 132.0 * (1.0 - math.hypot(nx, ny))


def dist_wide(x: float, y: float) -> float:
    nx = (x - CX) / 198.0
    ny = (y - CY) / 168.0
    return 168.0 * (1.0 - math.hypot(nx, ny))


def dist_pear(x: float, y: float) -> float:
    head = (HEAD_R - 10.0) - math.hypot(x - CX, y - CY)
    nx = (x - CX) / 150.0
    ny = (y - (CY + 56.0)) / 96.0
    chin = 96.0 * (1.0 - math.hypot(nx, ny))
    return max(head, chin)


BODY_SHAPES = {
    "round": dist_round,
    "tall": dist_tall,
    "wide": dist_wide,
    "pear": dist_pear,
}


def paint_body(dist_fn, cheeks: bool = False) -> tuple[list[int], list[int]]:
    mask = blank()
    texture = blank()
    for y in range(SIZE):
        for x in range(SIZE):
            occ = dist_fn(x + 0.5, y + 0.5)
            if occ < -2:
                continue
            edge = clamp((occ + 1.6) / 1.6)
            lx = (x - (CX - 48)) / HEAD_R
            ly = (y - (CY - 62)) / HEAD_R
            light = clamp(1.05 - 0.28 * (lx * lx + ly * ly))
            under = clamp((y - (CY + 40)) / 90)
            light = light * (1 - 0.18 * under)
            gray = 0.72 + 0.28 * light
            i = (y * SIZE + x) * 4
            texture[i] = texture[i + 1] = texture[i + 2] = int(gray * 255)
            texture[i + 3] = int(edge * 255)
            mask[i] = mask[i + 1] = mask[i + 2] = 255
            mask[i + 3] = int(edge * 255)
    if cheeks:
        stamp_circle(texture, CX - 70, CY + 28, 42, (0.92, 0.92, 0.92), 0.22)
        stamp_circle(texture, CX + 70, CY + 28, 42, (0.92, 0.92, 0.92), 0.22)
        stamp_circle(texture, CX - 40, CY - 50, 70, (1, 1, 1), 0.18)
    return texture, mask


def face_default() -> list[int]:
    px = blank()
    # eyes
    stamp_ellipse(px, CX - 46, CY - 8, 28, 34, (0.12, 0.16, 0.28))
    stamp_ellipse(px, CX + 46, CY - 8, 28, 34, (0.12, 0.16, 0.28))
    stamp_circle(px, CX - 38, CY - 20, 9, (1, 1, 1), 0.95)
    stamp_circle(px, CX + 54, CY - 20, 9, (1, 1, 1), 0.95)
    stamp_circle(px, CX - 50, CY + 2, 5, (1, 1, 1), 0.55)
    stamp_circle(px, CX + 42, CY + 2, 5, (1, 1, 1), 0.55)
    # brows
    stamp_capsule(px, CX - 68, CY - 48, CX - 22, CY - 52, 5, (0.18, 0.22, 0.32), 0.85)
    stamp_capsule(px, CX + 22, CY - 52, CX + 68, CY - 48, 5, (0.18, 0.22, 0.32), 0.85)
    # beak
    stamp_ellipse(px, CX, CY + 42, 46, 28, (0.98, 0.72, 0.18))
    stamp_ellipse(px, CX, CY + 50, 38, 14, (0.93, 0.55, 0.12), 0.95)
    stamp_capsule(px, CX - 22, CY + 42, CX + 22, CY + 42, 2.2, (0.72, 0.38, 0.08), 0.7)
    return px


def hat_cap() -> list[int]:
    px = blank()
    crown_y = CY - 118
    stamp_ellipse(px, CX, crown_y, 118, 62, (0.18, 0.38, 0.78))
    stamp_ellipse(px, CX + 6, crown_y - 8, 92, 42, (0.28, 0.52, 0.92), 0.55)
    # visor
    stamp_ellipse(px, CX + 18, CY - 78, 132, 28, (0.12, 0.28, 0.62))
    stamp_ellipse(px, CX + 22, CY - 84, 110, 16, (0.22, 0.42, 0.82), 0.45)
    # button
    stamp_circle(px, CX - 8, crown_y - 40, 10, (0.95, 0.62, 0.18))
    return px


def hat_beanie() -> list[int]:
    px = blank()
    stamp_ellipse(px, CX, CY - 122, 128, 78, (0.18, 0.42, 0.32))
    for i, y in enumerate((CY - 88, CY - 108, CY - 128, CY - 146)):
        shade = 0.16 + 0.04 * i
        stamp_ellipse(px, CX, y, 118 - i * 6, 16, (shade, 0.36 + i * 0.04, 0.28), 0.85)
    stamp_circle(px, CX + 8, CY - 188, 18, (0.22, 0.5, 0.38))
    stamp_circle(px, CX + 8, CY - 188, 10, (0.78, 0.9, 0.62), 0.7)
    return px


def hat_straw() -> list[int]:
    px = blank()
    stamp_ellipse(px, CX, CY - 86, 176, 28, (0.86, 0.72, 0.42))
    stamp_ellipse(px, CX, CY - 92, 168, 16, (0.95, 0.86, 0.58), 0.55)
    stamp_ellipse(px, CX, CY - 128, 92, 52, (0.9, 0.76, 0.46))
    stamp_ellipse(px, CX, CY - 140, 70, 28, (0.98, 0.9, 0.68), 0.45)
    stamp_capsule(px, CX - 70, CY - 90, CX + 70, CY - 90, 6, (0.55, 0.38, 0.18), 0.9)
    return px


def hat_flower() -> list[int]:
    px = blank()
    fx, fy = CX + 118, CY - 78
    for ang in range(6):
        a = ang * math.pi / 3
        stamp_ellipse(
            px,
            fx + math.cos(a) * 22,
            fy + math.sin(a) * 22,
            16,
            22,
            (0.92, 0.42, 0.62),
            0.95,
            rot=a,
        )
    stamp_circle(px, fx, fy, 14, (0.98, 0.86, 0.28))
    stamp_circle(px, fx, fy, 6, (0.86, 0.42, 0.18))
    return px


def glasses_sunglasses() -> list[int]:
    px = blank()
    stamp_ellipse(px, CX - 48, CY - 4, 42, 28, (0.08, 0.1, 0.16), 0.92)
    stamp_ellipse(px, CX + 48, CY - 4, 42, 28, (0.08, 0.1, 0.16), 0.92)
    stamp_ellipse(px, CX - 56, CY - 12, 16, 8, (0.55, 0.72, 0.9), 0.35)
    stamp_ellipse(px, CX + 40, CY - 12, 16, 8, (0.55, 0.72, 0.9), 0.35)
    stamp_capsule(px, CX - 8, CY - 6, CX + 8, CY - 6, 4, (0.12, 0.14, 0.2))
    stamp_capsule(px, CX - 90, CY - 8, CX - 108, CY + 10, 4, (0.12, 0.14, 0.2))
    stamp_capsule(px, CX + 90, CY - 8, CX + 108, CY + 10, 4, (0.12, 0.14, 0.2))
    stamp_ring(px, CX - 48, CY - 4, 24, 30, (0.18, 0.2, 0.28), 0.9)
    stamp_ring(px, CX + 48, CY - 4, 24, 30, (0.18, 0.2, 0.28), 0.9)
    return px


def headphones() -> list[int]:
    px = blank()
    # headband
    for t in range(0, 180):
        ang = math.radians(200 + t * 0.78)
        x = CX + math.cos(ang) * (HEAD_R + 8)
        y = CY + math.sin(ang) * (HEAD_R + 8) - 18
        stamp_circle(px, x, y, 11 if 40 < t < 140 else 9, (0.22, 0.16, 0.32), 0.95)
    stamp_circle(px, CX - HEAD_R + 10, CY - 6, 46, (0.62, 0.28, 0.82))
    stamp_circle(px, CX + HEAD_R - 10, CY - 6, 46, (0.62, 0.28, 0.82))
    stamp_circle(px, CX - HEAD_R + 10, CY - 6, 28, (0.18, 0.14, 0.26))
    stamp_circle(px, CX + HEAD_R - 10, CY - 6, 28, (0.18, 0.14, 0.26))
    stamp_ellipse(px, CX - HEAD_R + 2, CY - 14, 12, 8, (0.9, 0.7, 1), 0.35)
    stamp_ellipse(px, CX + HEAD_R - 18, CY - 14, 12, 8, (0.9, 0.7, 1), 0.35)
    return px


def guide_overlay() -> list[int]:
    px = blank()
    # head circle
    stamp_ring(px, CX, CY, HEAD_R - 2, HEAD_R + 2, (1, 0.2, 0.75), 0.95)
    # center cross
    stamp_capsule(px, CX - 24, CY, CX + 24, CY, 2, (1, 0.2, 0.75), 0.9)
    stamp_capsule(px, CX, CY - 24, CX, CY + 24, 2, (1, 0.2, 0.75), 0.9)
    # hat band
    stamp_capsule(px, CX - 150, CY - HEAD_R + 8, CX + 150, CY - HEAD_R + 8, 2, (0.2, 0.85, 1), 0.85)
    # safe margin
    stamp_capsule(px, 24, 24, SIZE - 24, 24, 1.5, (1, 0.85, 0.2), 0.6)
    stamp_capsule(px, 24, SIZE - 24, SIZE - 24, SIZE - 24, 1.5, (1, 0.85, 0.2), 0.6)
    stamp_capsule(px, 24, 24, 24, SIZE - 24, 1.5, (1, 0.85, 0.2), 0.6)
    stamp_capsule(px, SIZE - 24, 24, SIZE - 24, SIZE - 24, 1.5, (1, 0.85, 0.2), 0.6)
    return px


def silhouette() -> list[int]:
    px = blank()
    stamp_circle(px, CX, CY, HEAD_R, (0.55, 0.58, 0.62), 0.35)
    return px


def main() -> None:
    for name, fn in BODY_SHAPES.items():
        texture, mask = paint_body(fn, cheeks=(name in {"round", "pear"}))
        write_png(ROOT / "body" / name / "texture.png", texture)
        write_png(ROOT / "body" / name / "mask.png", mask)
        if name == "round":
            write_png(ROOT / "body" / "body.png", texture)
            write_png(ROOT / "body" / "body-mask.png", mask)
    write_png(ROOT / "face" / "default.png", face_default())
    write_png(ROOT / "hats" / "cap.png", hat_cap())
    write_png(ROOT / "hats" / "beanie.png", hat_beanie())
    write_png(ROOT / "hats" / "straw.png", hat_straw())
    write_png(ROOT / "hats" / "flower.png", hat_flower())
    write_png(ROOT / "glasses" / "sunglasses.png", glasses_sunglasses())
    write_png(ROOT / "headphones" / "overear.png", headphones())
    write_png(ROOT / "_guides" / "alignment.png", guide_overlay())
    write_png(ROOT / "_guides" / "silhouette.png", silhouette())


if __name__ == "__main__":
    main()
