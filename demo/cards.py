"""Title card, end card and the phone frame (with and without the badge), 1080x1920."""
import os
from PIL import Image, ImageDraw, ImageFont
W, H = 1080, 1920
APP = (115, 36, 965, 1642)  # where the app's picture goes
BG, TEXT, MUTED, GREEN, LINE = '#07090D', '#F2F5F7', '#8B95A1', '#4ADE80', '#232A33'
F = lambda n, s: ImageFont.truetype(f'app/assets/fonts/Inter_{n}.ttf', s)
X, B, M = '800ExtraBold', '700Bold', '600SemiBold'

def centred(d, y, text, font, fill, spacing=0):
    w = sum(d.textlength(c, font) + spacing for c in text) - spacing if spacing else d.textlength(text, font)
    x = (W - w) / 2
    if not spacing:
        return d.text((x, y), text, font=font, fill=fill)
    for c in text:
        d.text((x, y), c, font=font, fill=fill)
        x += d.textlength(c, font) + spacing

def logo(im, y, size):
    i = Image.open('store-assets/icon-512.png').convert('RGBA').resize((size, size), Image.LANCZOS)
    m = Image.new('L', (size * 4, size * 4), 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, size * 4 - 1, size * 4 - 1), size, fill=255)
    im.paste(i, ((W - size) // 2, y), m.resize((size, size), Image.LANCZOS))

def main(out):
    os.makedirs(out, exist_ok=True)
    t = Image.new('RGB', (W, H), BG); d = ImageDraw.Draw(t)
    logo(t, 560, 300)
    centred(d, 930, 'TILT', F(X, 150), TEXT, 34)
    centred(d, 1140, 'Risk has a shape.', F(M, 56), GREEN)
    t.save(f'{out}/title.png')
    e = Image.new('RGB', (W, H), BG); d = ImageDraw.Draw(e)
    logo(e, 420, 240)
    centred(d, 710, 'TILT', F(X, 120), TEXT, 28)
    centred(d, 890, 'Built for Solana Seeker', F(M, 48), MUTED)
    d.rounded_rectangle((190, 1030, 890, 1170), 36, fill=GREEN)
    centred(d, 1066, 'Download the APK', F(X, 56), BG)
    centred(d, 1215, 'pitchook.xyz', F(B, 60), TEXT)
    centred(d, 1440, 'CoinGecko API × Superteam · Long Tail', F(M, 38), MUTED)
    e.save(f'{out}/end.png')
    for badge in (False, True):
        k = 2
        f = Image.new('RGBA', (W * k, H * k), BG); d = ImageDraw.Draw(f)
        box = [v * k for v in APP]
        d.rounded_rectangle([box[0] - 8 * k, box[1] - 8 * k, box[2] + 8 * k, box[3] + 8 * k], 56 * k, fill=LINE)
        hole = Image.new('L', f.size, 255)
        ImageDraw.Draw(hole).rounded_rectangle(box, 48 * k, fill=0)
        f.putalpha(hole)
        f = f.resize((W, H), Image.LANCZOS)
        if badge:
            d = ImageDraw.Draw(f); s = 'Simulated, no funds moved'; w = d.textlength(s, F(B, 30))
            x0 = (W - w) / 2 - 22; x1 = x0 + w + 44
            d.rounded_rectangle((x0, 1612, x1, 1670), 29, fill='#F5A524')
            d.text((x0 + 22, 1622), s, font=F(B, 30), fill=BG)
        f.save(f'{out}/frame{"-badge" if badge else ""}.png')

if __name__ == '__main__':
    main('cards')
