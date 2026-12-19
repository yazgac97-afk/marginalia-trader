"""Writes the app version small on the Marginalia Trader logo (Windows exe icon + window icon).
Run in the build only; the committed logo files stay unchanged.
Usage: python build/stamp-version.py  ->  build/icon-tradermath-v.ico, electron/icon-tradermath.png"""
import json, os, sys
from PIL import Image, ImageDraw, ImageFont

ver = json.load(open('package.json', encoding='utf-8'))['version']
base = Image.open('build/icon-tradermath.png').convert('RGBA').resize((512, 512), Image.LANCZOS)

def font(px):
    for f in ['C:/Windows/Fonts/segoeuib.ttf', 'C:/Windows/Fonts/arialbd.ttf',
              '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf']:
        if os.path.exists(f):
            return ImageFont.truetype(f, px)
    return ImageFont.load_default()

def stamped(size):
    im = base.copy()
    d = ImageDraw.Draw(im)
    text = 'v' + ver
    f = font(64)
    l, t, r, b = d.textbbox((0, 0), text, font=f)
    w, h = r - l, b - t
    padx, pady = 22, 12
    x1, y1 = 256 + (w // 2) + padx, 512 - 26
    x0, y0 = 256 - (w // 2) - padx, y1 - h - 2 * pady
    d.rounded_rectangle((x0, y0, x1, y1), radius=(y1 - y0) // 2, fill=(17, 17, 17, 235), outline=(255, 255, 255, 230), width=4)
    d.text((256 - w // 2 - l, y0 + pady - t), text, font=f, fill=(255, 255, 255, 255))
    return im.resize((size, size), Image.LANCZOS)

# 16-32 px are too small for readable text: plain logo there, version from 48 px up
sizes = [16, 24, 32, 48, 64, 128, 256]
frames = [base.resize((s, s), Image.LANCZOS) if s < 48 else stamped(s) for s in sizes]
frames[-1].save('build/icon-tradermath-v.ico', sizes=[(s, s) for s in sizes], append_images=frames[:-1])
stamped(512).save('electron/icon-tradermath.png')
stamped(512).save('build/icon-tradermath-v-preview.png')
print('stamped', ver)
