#!/usr/bin/env python3
"""Turns the raw 1280x800 frames from tools/capture-docs.cjs into the docs images.

    python3 tools/capture-docs.cjs && python3 tools/build-docs.py

The composite for preview.png is drawn from the capture itself, so the card keeps
the brand typography without the game shipping any image asset.
"""
import json
import os
import sys
from PIL import Image, ImageDraw, ImageFont, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.environ.get('SRC', os.path.join(ROOT, 'docs', 'raw'))
OUT = os.environ.get('OUT', os.path.join(ROOT, 'docs'))

BG = (21, 21, 20)
CREAM = (229, 225, 216)
AMBER = (232, 176, 75)
WARM = (246, 233, 215)
GEORGIA = '/System/Library/Fonts/Supplemental/Georgia%s.ttf'


def font(sz, bold=False):
    p = GEORGIA % (' Bold' if bold else '')
    if not os.path.exists(p):
        p = '/System/Library/Fonts/Georgia%s.ttf' % (' Bold' if bold else '')
    return ImageFont.truetype(p, sz)


_probe = ImageDraw.Draw(Image.new('RGB', (8, 8)))


def measure(text, fnt, tracking):
    if not text:
        return 0
    # Per-glyph sums: draw.textlength on a whole string ignores the tracking we
    # apply when painting, so a single call would mis-centre the line.
    return sum(_probe.textlength(ch, font=fnt) for ch in text) + tracking * (len(text) - 1)


def tracked(draw, xy, text, fnt, fill, tracking):
    x, y = xy
    for ch in text:
        draw.text((x, y), ch, font=fnt, fill=fill)
        x += draw.textlength(ch, font=fnt) + tracking


def centre(draw, y, text, fnt, fill, tracking, w):
    tracked(draw, ((w - measure(text, fnt, tracking)) // 2, y), text, fnt, fill, tracking)


def backdrop(w, h, glow=(0.5, 0.42), radius=0.72, strength=64):
    base = Image.new('RGB', (w, h), BG)
    gx, gy = w * glow[0], h * glow[1]
    r = int(max(w, h) * radius)
    glow_im = Image.new('L', (w, h), 0)
    ImageDraw.Draw(glow_im).ellipse([gx - r, gy - r, gx + r, gy + r], fill=strength)
    glow_im = glow_im.filter(ImageFilter.GaussianBlur(r // 3))
    base = Image.composite(Image.new('RGB', (w, h), AMBER), base,
                           glow_im.point(lambda v: int(v * 0.30)))
    weave = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    wd = ImageDraw.Draw(weave)
    for x in range(-h, w + h, 9):
        wd.line([(x, 0), (x + h, h)], fill=CREAM + (5,), width=1)
    base.paste(weave, (0, 0), weave)
    vig = Image.new('L', (w, h), 0)
    ImageDraw.Draw(vig).ellipse([-w * 0.25, -h * 0.35, w * 1.25, h * 1.35], fill=255)
    vig = vig.filter(ImageFilter.GaussianBlur(min(w, h) // 5)).point(lambda v: 255 - v)
    return Image.composite(Image.new('RGB', (w, h), (8, 8, 8)), base,
                           vig.point(lambda v: int(v * 0.55)))


def compose(src, out, crop_top, crop_bot, title, sub, top_l, top_r, W=1280, H=720):
    im = backdrop(W, H)
    d = ImageDraw.Draw(im, 'RGBA')
    top_band, bot_band = 66, 92
    ix, iy = 44, top_band + 12
    iw, ih = W - 88, H - top_band - bot_band - 24
    game = Image.open(src).convert('RGB')
    game = game.crop((0, int(game.height * crop_top), game.width, int(game.height * crop_bot)))
    s = min(iw / game.width, ih / game.height)
    gw, gh = int(game.width * s), int(game.height * s)
    game = game.resize((gw, gh), Image.LANCZOS)
    px, py = ix + (iw - gw) // 2, iy + (ih - gh) // 2
    sh = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(sh).rectangle([px + 7, py + 11, px + gw + 7, py + gh + 11], fill=(0, 0, 0, 130))
    im.paste(sh, (0, 0), sh)
    im.paste(game, (px, py))
    d = ImageDraw.Draw(im, 'RGBA')
    d.rectangle([px - 1, py - 1, px + gw, py + gh], outline=AMBER + (190,), width=2)
    ft = font(17, True)
    tracked(d, (44, 24), top_l.upper(), ft, CREAM, 5.0)
    tracked(d, (W - 44 - measure(top_r.upper(), ft, 5.0), 24), top_r.upper(), ft, AMBER, 5.0)
    d.line([(44, 56), (W - 44, 56)], fill=AMBER + (70,), width=1)
    centre(d, H - bot_band + 12, title, font(52, True), WARM, 11, W)
    centre(d, H - 34, sub, font(17), AMBER, 4.2, W)
    d.rectangle([0, 0, W - 1, H - 1], outline=AMBER + (110,), width=2)
    im.save(out, optimize=True)
    return out, im.size, os.path.getsize(out)


def plain(src, out, label_l, label_r, band=58):
    """Letterboxed frame: the game keeps its own top corners for pause/mute, so the
    label gets a real band instead of painting over the controls."""
    raw = Image.open(src).convert('RGB')
    im = backdrop(raw.width, raw.height + band, glow=(0.5, 0.02), radius=0.9, strength=44)
    d = ImageDraw.Draw(im, 'RGBA')
    fx, ft = font(13, True), font(17, True)
    tracked(d, (28, 9), label_l.upper(), fx, (139, 135, 126), 3.6)
    tracked(d, (28, 28), 'LAMPLIGHT', ft, CREAM, 5.0)
    tracked(d, (im.width - 28 - measure(label_r.upper(), ft, 5.0), 20), label_r.upper(), ft, AMBER, 5.0)
    d.line([(0, band - 1), (im.width, band - 1)], fill=AMBER + (60,), width=1)
    im.paste(raw, (0, band))
    d = ImageDraw.Draw(im, 'RGBA')
    d.rectangle([0, 0, im.width - 1, im.height - 1], outline=AMBER + (130,), width=2)
    im.save(out, optimize=True)
    return out, im.size, os.path.getsize(out)


def main():
    missing = [n for n in ('01-menu.png', '02-play.png', '03-deep.png', '04-over.png', '05-board.png')
               if not os.path.exists(os.path.join(SRC, n))]
    if missing:
        sys.exit('missing raw frames: %s — run tools/capture-docs.cjs first' % ', '.join(missing))
    os.makedirs(OUT, exist_ok=True)
    # Labels come from the capture, not from memory, so the captions cannot drift
    # away from the frames when the game is retuned.
    state = {}
    sp = os.path.join(SRC, 'state.json')
    if os.path.exists(sp):
        with open(sp, encoding='utf-8') as fh:
            state = json.load(fh).get('shots', {})
    ring = state.get('02-play.png', {}).get('ring', 2)
    jobs = [
        lambda: compose(os.path.join(SRC, '03-deep.png'), os.path.join(OUT, 'preview.png'),
                        0.072, 0.995, 'LAMPLIGHT',
                        'ONE BUTTON  \u00b7  ZERO ASSETS  \u00b7  ONE HTML FILE',
                        'UPSTATE INTERACTIVE', 'PLAYS IN BROWSER'),
        lambda: plain(os.path.join(SRC, '01-menu.png'), os.path.join(OUT, 'menu.png'),
                      'UPSTATE INTERACTIVE', 'MENU'),
        lambda: plain(os.path.join(SRC, '02-play.png'), os.path.join(OUT, 'play.png'),
                      'UPSTATE INTERACTIVE', 'RING %s' % ring),
        lambda: plain(os.path.join(SRC, '04-over.png'), os.path.join(OUT, 'gameover.png'),
                      'UPSTATE INTERACTIVE', 'RUN ENDED'),
        lambda: plain(os.path.join(SRC, '05-board.png'), os.path.join(OUT, 'board.png'),
                      'UPSTATE INTERACTIVE', 'HALL OF FAME'),
    ]
    for job in jobs:
        print(*job())


if __name__ == '__main__':
    main()
