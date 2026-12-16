"""Vektorpfade und Bilder je Seite aus einfachen PDFs (nur Standardbibliothek + PIL)."""
import re, sys, zlib, json, subprocess, html

def load(path):
    data = open(path, "rb").read()
    objs = {}
    for m in re.finditer(rb"(\d+)\s+(\d+)\s+obj\b(.*?)endobj", data, re.S):
        objs[int(m.group(1))] = m.group(3)
    for n, body in list(objs.items()):
        if b"/ObjStm" in body[:400]:
            d, s = split(body)
            raw = decode(d, s)
            count = int(re.search(rb"/N\s+(\d+)", d).group(1))
            first = int(re.search(rb"/First\s+(\d+)", d).group(1))
            head = raw[:first].split()
            pairs = [(int(head[2*i]), int(head[2*i+1])) for i in range(count)]
            for i, (num, off) in enumerate(pairs):
                end = pairs[i+1][1] if i+1 < count else len(raw)-first
                objs[num] = raw[first+off:first+end]
    return objs

def split(body):
    i = body.find(b"stream")
    if i < 0: return body, None
    d = body[:i]
    s = body[i+6:]
    s = s[2:] if s[:2] == b"\r\n" else s[1:]
    s = s[:s.rfind(b"endstream")]
    return d, s

def decode(d, s):
    if b"FlateDecode" in d:
        s = zlib.decompressobj().decompress(s)
        p = re.search(rb"/Predictor\s+(\d+)", d)
        if p and int(p.group(1)) >= 10:
            cols = int(re.search(rb"/Columns\s+(\d+)", d).group(1))
            out, prev = bytearray(), bytearray(cols)
            for r in range(0, len(s), cols+1):
                f, row = s[r], bytearray(s[r+1:r+1+cols])
                if f == 2: row = bytearray((a+b) & 255 for a, b in zip(row, prev))
                elif f == 1:
                    for i in range(1, len(row)): row[i] = (row[i]+row[i-1]) & 255
                out += row; prev = row
            s = bytes(out)
    return s

def resolve(objs, v):
    m = re.fullmatch(rb"\s*(\d+)\s+0\s+R\s*", v)
    return objs[int(m.group(1))] if m else v

def dict_of(objs, d, key):
    """Wert zu /key als Rohbytes: Referenz, <<...>> oder [...]"""
    m = re.search(rb"/" + key + rb"(?![A-Za-z])\s*", d)
    if not m: return None
    rest = d[m.end():]
    r = re.match(rb"\d+\s+0\s+R", rest)
    if r: return resolve(objs, r.group(0))
    for o, c in ((b"<<", b">>"), (b"[", b"]")):
        if rest.startswith(o):
            depth, i = 0, 0
            while i < len(rest):
                if rest.startswith(o, i): depth += 1; i += len(o); continue
                if rest.startswith(c, i):
                    depth -= 1; i += len(c)
                    if depth == 0: return rest[:i]
                    continue
                i += 1
    return rest.split(b"/")[0]

def pages(objs):
    root = None
    for n, b in objs.items():
        if re.search(rb"/Type\s*/Pages\b", b) and b"/Parent" not in b: root = b
    def walk(b, res):
        res = dict_of(objs, b, b"Resources") or res
        if re.search(rb"/Type\s*/Pages\b", b):
            for k in re.findall(rb"(\d+)\s+0\s+R", dict_of(objs, b, b"Kids")):
                yield from walk(objs[int(k)], res)
        else:
            yield b, res
    yield from walk(root, None)

def mul(a, b):
    return (a[0]*b[0]+a[1]*b[2], a[0]*b[1]+a[1]*b[3], a[2]*b[0]+a[3]*b[2], a[2]*b[1]+a[3]*b[3],
            a[4]*b[0]+a[5]*b[2]+b[4], a[4]*b[1]+a[5]*b[3]+b[5])

def run(objs, stream, res, ctm, out, images, depth=0):
    stream = re.sub(rb"BI\b.*?\bEI\b", b"", stream, flags=re.S)
    stream = re.sub(rb"\((?:\\.|[^\\()]|\((?:\\.|[^\\()])*\))*\)|<[0-9A-Fa-f\s]*>|%[^\n]*", b" ", stream)
    stack, args, path, cur, width, saved = [], [], [], None, 1.0, []
    def pt(x, y): return (x*ctm[0]+y*ctm[2]+ctm[4], x*ctm[1]+y*ctm[3]+ctm[5])
    for tok in re.findall(rb"/[^\s/\[\]<>]+|[-+]?\d*\.?\d+|[A-Za-z'\"\*]+", stream):
        if tok[:1] == b"/" or re.fullmatch(rb"[-+]?\d*\.?\d+", tok): args.append(tok); continue
        op = tok
        f = lambda n: [float(a) for a in args[-n:]]
        if op == b"q": saved.append((ctm, width))
        elif op == b"Q" and saved: ctm, width = saved.pop()
        elif op == b"cm": ctm = mul(tuple(f(6)), ctm)
        elif op == b"w": width = f(1)[0]
        elif op == b"m": cur = tuple(f(2)); path.append([pt(*cur)])
        elif op == b"l" and path: cur = tuple(f(2)); path[-1].append(pt(*cur))
        elif op in (b"c", b"v", b"y") and path:
            v = f(6 if op == b"c" else 4)
            p0 = cur
            if op == b"c": p1, p2, p3 = v[0:2], v[2:4], v[4:6]
            elif op == b"v": p1, p2, p3 = p0, v[0:2], v[2:4]
            else: p1, p2, p3 = v[0:2], v[2:4], v[2:4]
            for i in range(1, 13):
                t = i/12; u = 1-t
                path[-1].append(pt(*[u*u*u*p0[k]+3*u*u*t*p1[k]+3*u*t*t*p2[k]+t*t*t*p3[k] for k in (0, 1)]))
            cur = tuple(p3)
        elif op == b"re":
            x, y, w, h = f(4); path.append([pt(x, y), pt(x+w, y), pt(x+w, y+h), pt(x, y+h), pt(x, y)])
        elif op == b"h" and path: path[-1].append(path[-1][0])
        elif op in (b"S", b"s", b"f", b"F", b"f*", b"B", b"B*", b"b", b"b*"):
            for p in path:
                if len(p) > 1: out.append({"p": p, "w": width*abs(ctm[0] or ctm[1]), "fill": op in (b"f", b"F", b"f*")})
            path = []
        elif op == b"n": path = []
        elif op == b"Do" and res and depth < 4:
            xo = dict_of(objs, res, b"XObject")
            ref = xo and re.search(re.escape(args[-1]) + rb"(?![A-Za-z0-9])\s+(\d+)\s+0\s+R", xo)
            if ref:
                d, s = split(objs[int(ref.group(1))])
                if re.search(rb"/Subtype\s*/Image", d):
                    images.append((int(ref.group(1)), pt(0, 0), pt(1, 1)))
                elif s is not None:
                    m = dict_of(objs, d, b"Matrix")
                    mm = tuple(float(x) for x in re.findall(rb"[-+]?\d*\.?\d+", m)) if m else (1, 0, 0, 1, 0, 0)
                    run(objs, decode(d, s), dict_of(objs, d, b"Resources") or res, mul(mm, ctm), out, images, depth+1)
        args = []

def page(path, number):
    objs = load(path)
    body, res = list(pages(objs))[number-1]
    c = re.search(rb"/Contents\s*(\[[^\]]*\]|\d+\s+0\s+R)", body).group(1)
    stream = b"\n".join(decode(*split(objs[int(k)])) for k in re.findall(rb"(\d+)\s+0\s+R", c))
    box = dict_of(objs, body, b"MediaBox")
    box = [float(x) for x in re.findall(rb"[-+]?\d*\.?\d+", box)] if box else [0, 0, 612, 792]
    out, images = [], []
    run(objs, stream, res, (1, 0, 0, 1, 0, 0), out, images)
    return out, images, box, objs

def words(path, number):
    t = subprocess.run(["pdftotext", "-bbox", "-f", str(number), "-l", str(number), path, "-"], capture_output=True).stdout.decode("utf-8", "replace")
    return [(float(a), float(b), float(c), float(d), html.unescape(w)) for a, b, c, d, w in
            re.findall(r'xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)<', t)]

def render(path, number, target, scale=1.6):
    from PIL import Image, ImageDraw
    out, images, box, _ = page(path, number)
    W, H = box[2]-box[0], box[3]-box[1]
    im = Image.new("RGB", (int(W*scale), int(H*scale)), "white")
    d = ImageDraw.Draw(im)
    for o in out:
        d.line([((x-box[0])*scale, (H-(y-box[1]))*scale) for x, y in o["p"]], fill="black", width=max(1, int(o["w"]*scale)))
    for a, b, c, e, w in words(path, number):
        d.text((a*scale, b*scale), w, fill=(0, 90, 200))
    im.save(target)
    return len(out), len(images), (W, H)

if __name__ == "__main__":
    for spec in sys.argv[1:]:
        name, pg = spec.split(":")
        print(spec, render(name+".pdf", int(pg), f"{name}-{pg}.png"))
