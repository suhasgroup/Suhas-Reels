"""Make 1080x1920 short videos (one per platform) from a daily post. Photo + text only; no AI imagery."""
import io, json, re, subprocess, sys, urllib.request
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import cairosvg

W, H = 1080, 1920
FONT = '/usr/share/fonts/truetype/noto/NotoSansBengali-Bold.ttf'
LATIN = '/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf'
MARKS = {'tiktok': ('hasnainpvt', '#000000'), 'youtube': ('HasNain', '#ff0000')}

def fetch(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'suhas-reels'}), timeout=60).read()

def clean(s):
    # the Bangla font has no emoji or hashtag art, drop them
    s = re.sub(r'[\U00010000-\U0010ffff\u2600-\u27bf\ufe0f]', '', s)
    return s.strip()

def slides(text):
    lines = [clean(l) for l in text.split('\n')]
    lines = [l for l in lines if l and not l.startswith('#')]
    bangla = [l for l in lines if re.search(r'[\u0980-\u09ff]', l)] or lines
    hook = bangla[0]
    points = [l for l in bangla[1:] if re.match(r'^[০-৯0-9]+[.)।]', l)]
    ask = next((l for l in bangla[1:] if l.endswith('?')), 'আপনার মতামত কমেন্টে লিখুন।')
    out = [('title', [hook], 4.5)]
    for i in range(0, len(points[:6]), 3):
        out.append(('points', points[i:i + 3], 6.5))
    if not points:
        out += [('points', [l], 6) for l in bangla[1:3]]
    out.append(('ask', [ask, 'সেভ করুন । শেয়ার করুন । ফলো করুন'], 4.5))
    return out

def font(size):
    return ImageFont.truetype(FONT, size, layout_engine=ImageFont.Layout.RAQM)

def latin(size):
    return ImageFont.truetype(LATIN, size, layout_engine=ImageFont.Layout.RAQM)

def runs(s, f):
    # the Bangla font has no Latin letters: English words, numbers and symbols use the Latin font
    out = []
    for ch in s:
        g = None if ch == ' ' else f if '\u0964' <= ch <= '\u09ff' or ch in '\u200c\u200d' else latin(f.size)
        if out and (g is None or out[-1][1] is g or (g is not None and out[-1][1].path == g.path)):
            out[-1][0] += ch
        else:
            out.append([ch, g or f])
    return out

def tlen(d, s, f):
    return sum(d.textlength(t, font=g) for t, g in runs(s, f))

def text(d, x, y, s, f, fill):
    base = y + f.size
    for t, g in runs(s, f):
        d.text((x, base), t, font=g, fill=fill, anchor='ls')
        x += d.textlength(t, font=g)

def wrap(d, s, f, width):
    out, line = [], ''
    for word in s.split():
        t = (line + ' ' + word).strip()
        if line and tlen(d, t, f) > width:
            out.append(line); line = word
        else:
            line = t
    return out + [line]

def cover(img, w, h):
    k = max(w / img.width, h / img.height)
    img = img.resize((int(img.width * k) + 1, int(img.height * k) + 1), Image.LANCZOS)
    return img.crop(((img.width - w) // 2, (img.height - h) // 2, (img.width - w) // 2 + w, (img.height - h) // 2 + h))

def badge(platform):
    slug_color = MARKS[platform][1]
    svg = fetch(f'https://cdn.jsdelivr.net/npm/simple-icons@13.21.0/icons/{platform}.svg').decode()
    svg = svg.replace('<svg ', '<svg fill="#ffffff" ', 1)
    glyph = Image.open(io.BytesIO(cairosvg.svg2png(bytestring=svg.encode(), output_width=56, output_height=56))).convert('RGBA')
    box = Image.new('RGBA', (88, 88), (0, 0, 0, 0))
    ImageDraw.Draw(box).rounded_rectangle((0, 0, 87, 87), 22, fill=slug_color)
    box.alpha_composite(glyph, (16, 16))
    return box

def overlay(kind, lines, mark, name):
    img = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    size = {'title': 78, 'points': 52, 'ask': 62}[kind]
    blocks = []
    for i, s in enumerate(lines):
        f = font(size if not (kind == 'ask' and i == 1) else 42)
        blocks.append((f, wrap(d, s, f, 860)))
    lh = lambda f: int(f.size * 1.5)
    total = sum(lh(f) * len(w) + 56 for f, w in blocks)
    y = 930 + max(0, (760 - total) // 2)
    for f, rows in blocks:
        h = lh(f) * len(rows) + 30
        fill = (255, 255, 255, 240) if kind != 'title' else (9, 32, 68, 225)
        color = (14, 36, 70) if kind != 'title' else (255, 255, 255)
        d.rounded_rectangle((60, y, W - 60, y + h), 38, fill=fill)
        d.rounded_rectangle((60, y + 30, 76, y + h - 30), 8, fill=(232, 189, 88))
        ty = y + 12
        for r in rows:
            text(d, (W - tlen(d, r, f)) / 2, ty, r, f, color)
            ty += lh(f)
        y += h + 26
    nf = latin(46)
    tw = d.textlength(name, font=nf)
    x = W - 60 - tw
    d.text((x + 3, H - 292 + 3), name, font=nf, fill=(0, 0, 0, 190))
    d.text((x, H - 292), name, font=nf, fill=(255, 255, 255))
    img.alpha_composite(mark, (int(x) - 108, H - 306))
    return img

def build(platform, photo, text, out):
    mark, name = badge(platform), MARKS[platform][0]
    back = cover(photo, W, H).filter(ImageFilter.GaussianBlur(28)).point(lambda v: int(v * .55))
    # the whole landscape photo stays visible in the upper half, over a soft blurred copy
    front = photo.resize((W, int(photo.height * W / photo.width)), Image.LANCZOS)
    parts = []
    for i, (kind, lines, secs) in enumerate(slides(text)):
        base = back.copy()
        base.paste(front, (0, 150))
        base.save(f'b{i}.png')
        overlay(kind, lines, mark, name).save(f'o{i}.png')
        n = int(secs * 30)
        flt = (f"[0:v]scale={W*2}:{H*2},zoompan=z='1+0.06*on/{n}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d={n}:s={W}x{H}:fps=30[bg];"
               f"[1:v]format=rgba,fade=in:st=0:d=0.5:alpha=1[fg];[bg][fg]overlay=0:0:shortest=1,fade=in:st=0:d=0.25,format=yuv420p[v]")
        subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', f'b{i}.png', '-loop', '1', '-framerate', '30', '-t', str(secs), '-i', f'o{i}.png',
                        '-filter_complex', flt, '-map', '[v]', '-t', str(secs), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24', f'p{i}.mp4'], check=True)
        parts.append(f'p{i}.mp4')
    open('list.txt', 'w').write(''.join(f"file '{p}'\n" for p in parts))
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', 'list.txt', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo',
                    '-shortest', '-c:v', 'copy', '-c:a', 'aac', '-movflags', '+faststart', out], check=True)

if __name__ == '__main__':
    job = json.load(open('job.json'))
    photo = Image.open(io.BytesIO(fetch(job['image']))).convert('RGB') if job['image'].startswith('http') else Image.open(job['image']).convert('RGB')
    for platform in MARKS:
        build(platform, photo, job['text'], f'{platform}.mp4')
        print('made', platform)
