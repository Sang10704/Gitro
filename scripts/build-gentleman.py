"""Rebuild Gentleman or Bánh Khả (--banhkha) from parametric sections. Requires numpy and Pillow.
Only the named joint hierarchy and neutral offsets come from the game's rig.
All coordinates in centimetres, +Z forward, +X anatomical left.
"""

from pathlib import Path
from math import sin, cos, pi, sqrt
import io, json, struct, sys

street = "--banhkha" in sys.argv
model_id = "banhkha" if street else "gentleman"
import numpy as np
from PIL import Image, ImageDraw

assets = Path(__file__).resolve().parents[1] / "public/assets"
data = (assets / "mixamo/xbot_mixamo.glb").read_bytes()
source = json.loads(data[20 : 20 + struct.unpack_from("<I", data, 12)[0]])["nodes"]
nodes = []
joints = {}
rest = {}


def bone(i, parent):
    n = source[i]
    name = n["name"].split(":")[-1]
    t = np.round(n["translation"], 4)
    if name.endswith("Shoulder"):
        t[2] = 0.8
    k = len(nodes)
    rest[name] = parent + t
    joints[name] = k
    node = dict(name="mixamorig" + name, translation=t.tolist())
    nodes.append(node)
    if n.get("children"):
        node["children"] = [bone(c, rest[name]) for c in n["children"]]
    return k


bone(next(i for i, n in enumerate(source) if n["name"].endswith(":Hips")), np.zeros(3))

# Material atlas with white space for vertex-coloured panels, silk and cotton.
tex = Image.new("RGB", (1024, 1024), "white")
brush = ImageDraw.Draw(tex)
brush.rectangle((0, 0, 1023, 526), "#962038")
for j in range(10):
    for i in range(16):
        x = 64 * i + 16 + (j % 2) * 32
        y = 26 + 52 * j
        brush.ellipse((x - 10, y - 9, x + 10, y + 9), "#fff0dc")
if street:
    from banhkha_cloth import street_atlas
    tex = street_atlas()
buf = io.BytesIO()
tex.save(buf, format="PNG")
P = []
C = []
J = []
W = []
U = []
F = []


def mix(a, b, u):
    u = max(0, min(1, u))
    return {a: 1 - u, b: u}


def vertex(p, c, b, uv=(0.5, 0.96)):
    w = {b: 1} if isinstance(b, str) else b
    P.append(p)
    U.append(uv)
    C.append((np.array(list(bytes.fromhex(c))) / 255) ** 2.2)
    J.append(([joints[k] for k in w] + [0] * 4)[:4])
    W.append((list(w.values()) + [0] * 4)[:4])
    return len(P) - 1


def connect(a, b):
    for i in range(len(a) - 1):
        F.extend([(a[i], a[i + 1], b[i]), (a[i + 1], b[i + 1], b[i])])


def loft(rows, c, weight, n=24, warp=None, uv=None):
    prev = None
    for y, x, z, r, d in rows:
        row = []
        for i in range(n + 1):
            u = i / n
            a = (u - 0.5) * 2 * pi
            p = (x + r * sin(a), y, z + d * cos(a))
            if warp:
                p = warp(p, a)
            b = weight(p) if callable(weight) else weight
            row.append(vertex(p, c, b, uv(u, y) if uv else (0.5, 0.96)))
        if prev:
            connect(prev, row)
        prev = row


def stack(rows, c, b, n=24, x=0, **kw):
    loft([(y, x, z, r, d) for y, r, d, z in rows], c, b, n, **kw)


def tube(points, radii, c, b, n=12, ref=(0, 0, 1), uv=None):
    points = np.array(points, float)
    prev = None
    for i, p in enumerate(points):
        axis = points[min(i + 1, len(points) - 1)] - points[max(i - 1, 0)]
        axis /= np.linalg.norm(axis)
        side = np.cross(axis, ref)
        side /= np.linalg.norm(side)
        front = np.cross(side, axis)
        r = radii[i] if isinstance(radii, list) else radii
        r, d = r if isinstance(r, tuple) else (r, r)
        row = []
        for j in range(n + 1):
            a = j * 2 * pi / n
            q = p + side * (sin(a) * r) + front * (cos(a) * d)
            row.append(vertex(q, c, b(q) if callable(b) else b, uv(a,p) if uv else (0.5,0.96)))
        if prev:
            connect(prev, row)
        prev = row


def patch(points, c, b):
    ids = [vertex(p, c, b(p) if callable(b) else b) for p in points]
    for j in range(1, len(ids) - 1):
        F.append((ids[0], ids[j], ids[j + 1]))


def oval(p, r, c, b, n=16):
    x, y, z = p
    w, h, d = r
    stack(
        [(y + h * sin(a), w * cos(a), d * cos(a), z) for a in np.linspace(-pi / 2, pi / 2, 11)], c, b, n, x
    )


skin = "ca8c72"
shade = "ad674c"
shirt = "181a23"
black = "101117"
rim = "2c303d"
gold = "c4ccd8"


def torso(p):
    y = p[1]
    if y < 114:
        return mix("Hips", "Spine", (y - 102) / 12)
    if y < 124:
        return mix("Spine", "Spine1", (y - 114) / 10)
    return mix("Spine1", "Spine2", (y - 124) / 10)


def spread(p):
    x, y, z = p
    return mix("Spine2", ("Left" if x > 0 else "Right") + "Shoulder", (abs(x) - 6) / 12)


def jacket(p):
    x, y, z = p
    if y < 103 and z > 1:
        return mix(
            "Hips",
            ("Left" if x > 0 else "Right") + "UpLeg",
            min(0.66, (103 - y) * 0.075) * min(1, (z - 1) / 7),
        )
    return spread(p) if p[1] > 138 else torso(p)


# Fitted shirt, separate placket and folded silk tie (tucked cleanly inside belt; zero lower hem leak).
vest = [
    (104.6, 14.3, 10.2, 0.9),
    (106.4, 14.9, 10.9, 1.05),
    (110, 14.8, 10.9, 1.4),
    (115, 14, 10.4, 1.5),
    (121, 15.1, 10.8, 1.5),
    (128, 17.7, 12, 1),
    (135, 18.75, 12.85, 0.5),
    (139, 18.85, 12, -0.2),
    (144, 18, 10.2, -1),
    (147, 14, 8.4, -1.3),
    (150, 5.8, 6, -2),
]


def tint(c, g):
    return "".join("%02x" % int(min(255, v * g)) for v in bytes.fromhex(c))


def front(x, y):
    r, d, z = [np.interp(y, np.array(vest)[:, 0], col) for col in np.array(vest).T[1:]]
    return z + d * sqrt(max(0, 1 - (x / r) ** 2))


def ribbon(rows, c, b):
    prev = None
    for row in rows:
        ids = [vertex(p, c, b(p) if callable(b) else b) for p in row]
        if prev:
            connect(prev, ids)
        prev = ids


# Thick cloth panels. Keep the lining and its turned edge on the same
# bones as the outer layer to maintain thickness through the spine bend.
def panel(rows, color, depth, weight, shade=None, lining="111624", edge="1a2031"):
    inside = []
    for i, row in enumerate(rows):
        outside = []
        inner = []
        for j, p in enumerate(row):
            w = weight(p)
            x, y, z = p
            c = color if shade is None else tint(color, shade(i, j))
            outside.append(vertex(p, c, w))
            inner.append(vertex((x, y, z - depth), lining, w))
        if i:
            connect(last, outside)
            connect(inner, inside)
        inside = inner
        last = outside
    for seam in (rows[0], rows[-1], [row[0] for row in rows], [row[-1] for row in rows]):
        ribbon([[(x, y, z), (x, y, z - depth)] for x, y, z in seam], edge, weight)


if not street:
    # Shirt seams are shaded under the coat, including the roll of the collar.
    prev = None
    for y, r, d, z in vest:
        ring = []
        for j in range(33):
            a = pi * (j / 16 - 1)
            x = r * sin(a)
            p = (x, y, z + d * cos(a))
            g = np.interp(abs(x), [0, 3.5, 5.8, 8, 12], [0.76, 0.99, 0.92, 0.62, 0.42])
            if y >= 144:
                g *= 0.8
            col = "151720" if y < 105.5 else tint("eef3fb", g)
            ring.append(vertex(p, col, torso(p)))
        if prev is not None:
            connect(prev, ring)
        prev = ring

    stack(
        [(145, 7, 6, -2), (150, 5.35, 5.7, -2), (155, 5.2, 5.45, -2), (162, 5.8, 6, -1)],
        "a46654",
        lambda p: mix("Neck", "Head", (p[1] - 151) / 10),
        12,
    )
    stack(
        [(145, 6.9, 6, -1.6), (149, 6.8, 6.65, -1.6), (151.5, 6.1, 6.1, -2), (151.6, 5.15, 5.35, -2)],
        "e6ecf6",
        "Neck",
        16,
    )


    # Tie with a folded centre and a tapered Windsor knot.
    def silk(rows, color):
        panel(
            [
                [(w * t, y, front(w * t, y) + lift + 0.38 * (1 - abs(t))) for t in [-1, -0.26, 0, 1]]
                for y, w, lift in rows
            ],
            color,
            0.41,
            torso,
            lambda i, j: [0.93, 1.12, 1.03, 0.8][j],
        )


    silk(
        [
            (108.4, 0.04, 2.15),
            (112.5, 2.95, 1.98),
            (121, 2.38, 1.45),
            (128, 2.02, 1.21),
            (135, 1.76, 1.05),
            (139, 1.55, 1.1),
            (144.6, 1.22, 1.4),
        ],
        "13151d",
    )
    silk([(142.9, 1.16, 1.66), (145.8, 2.16, 1.96), (147, 1.9, 1.83)], "1b1e28")

    # Measurements from hem to neck: width, front opening, forward projection,
    # side seam and centre back. A wider kick on the right leaves the lining visible.
    cut = [
        (92, 20.8, 10.9, 17.3, 1, -14.9),
        (98, 19.95, 10.3, 17.1, 1, -14.2),
        (105, 18.9, 8.7, 15.8, 1, -13.1),
        (112, 17, 7.4, 14.46, 1, -12.1),
        (119, 16.65, 6.95, 14.27, 1, -12.1),
        (125, 18, 6.95, 14.8, 0.7, -12.75),
        (132, 20.5, 6.85, 15.8, 0.2, -13.75),
        (136, 20.2, 6.72, 15.73, -0.2, -14.2),
        (140, 20.6, 6.65, 14.42, -0.7, -14.05),
        (144, 21.4, 6.4, 11.76, -1, -13.5),
        (147, 21.6, 6.1, 9.24, -1.25, -12.3),
        (149, 16.5, 5.9, 7.7, -1.46, -10.9),
        (151.2, 6.45, 5.7, 5.78, -1.8, -9.45),
    ]


    def tailor(p):
        x, y, z = p
        if y < 105 and z > 1:
            return mix(
                "Hips",
                ("Left" if x > 0 else "Right") + "UpLeg",
                min(0.72, (105 - y) * 0.082) * min(1, (z - 1) / 6),
            )
        if y > 138:
            return mix(
                "Spine2",
                ("Left" if x > 0 else "Right") + "Shoulder",
                min(1, max(0, (abs(x) - 9) / 11)) * min(1, (y - 138) / 6),
            )
        return torso(p)


    for s in [-1, 1]:
        body = []
        lining = []
        for y, r, w, z, side, back in cut:
            kick = max(0, (112 - y) / 21)
            flare = (1 if s < 0 else 0.23) * kick
            w += 1.4 * flare
            r += 0.47 * flare - (2.05 * kick if s > 0 else 0)
            z += 1.45 * flare
            # Pressed front, underarm, side seam, back darts and centre seam.
            points = [
                (w, z),
                (w + 0.14 * (r - w), z - 0.18),
                (w + 0.48 * (r - w), z - 0.93),
                (w + 0.74 * (r - w), z - 2.55),
                (0.951 * r, side + 0.55 * (z - side)),
                (r, side),
                (0.967 * r, side + 0.52 * (back - side)),
                (0.76 * r, back + 2.15),
                (0.51 * r, back + 0.68),
                (0.16 * r, back + 0.03),
                (0, back),
            ]
            row = []
            inner = []
            for j, (x, d) in enumerate(points):
                h = y + kick**2 * [7.55, 7.1, 5.64, 3.85, 1.5, 0, -0.4, -0.6, -0.75, -0.72, -0.35][j]
                if y >= 144:
                    h += min(1, (y - 144) / 3) * max(0, min(1, (x - 8) / 11)) * 1.05
                    if j in (4, 6):
                        h -= 0.22
                if y < 105 and j in (3, 4):
                    d += kick * (1.75 if j == 3 else 2.85)
                row.append((s * x, h, d))
                inner.append((s * (x - 0.85 * min(1, x / 12)), h + 0.18 * kick, d - 0.92 * np.sign(d - side)))
            body.append(row)
            lining.append(inner)
        # The inside follows the outer tailoring. The facing has a dark seam
        # at the opening and a separate folded underside at the hem.
        prev = None
        for i, row in enumerate(body):
            shadow = 1 if i < 4 else 0.79 if i == 5 else 0.49
            ids = [
                vertex(
                    p,
                    tint(
                        "1f222c",
                        [0.88, 0.98, 1.06, 1.02, 0.88, 0.8, 0.86, 0.94, 1, 0.99, 0.92][j]
                        * (np.interp(j, [0, 1, 2, 3, 4], [0.86, shadow, shadow, 1, 1]) if i >= 4 else 1),
                    ),
                    tailor(p),
                )
                for j, p in enumerate(row)
            ]
            if prev:
                connect(prev, ids)
            prev = ids
        ribbon(lining, "0f1118", tailor)
        ribbon([[a[0], b[0]] for a, b in zip(body, lining)], "0c0e14", tailor)
        ribbon([[a, b] for a, b in zip(body[0], lining[0])], "0e1017", tailor)
        ribbon([[a, b] for a, b in zip(body[-1], lining[-1])], "1b1e28", tailor)

        # Roll line rises off the chest. The two staggered folded panels
        # form a real notch, with exposed underside and shaded cut edges.
        def fold(sections, color):
            rows = []
            for x, y, z, u, v, d, bow in sections:
                rows.append(
                    [
                        (s * (x + (u - x) * t), y + (v - y) * t, z + (d - z) * t + bow * sin(t * pi))
                        for t in [0, 0.15, 0.54, 1]
                    ]
                )
            panel(rows, color, 0.64, tailor, lambda i, j: [1.1, 1.05, 1, 0.94][j], lining="0e1017", edge="161922")

        fold(
            [
                (6.94, 118, 14.29, 7.06, 118.15, 14.3, 0),
                (6.86, 125, 14.86, 8.82, 125.2, 15.39, 0.23),
                (6.72, 132, 15.92, 12.43, 132, 16.32, 0.63),
                (6.51, 136, 16.08, 14.83, 136.5, 15.22, 0.62),
                (6.2, 140, 14.98, 16.04, 141.28, 12.81, 1.11),
                (6.06, 142.5, 13.29, 11.1, 142.29, 12.37, 0.79),
            ],
            "2b2f3d",
        )
        fold(
            [
                (6.07, 142, 13.72, 11.57, 142.42, 12.44, 0.73),
                (5.94, 144.4, 12.6, 15.43, 144.32, 10.86, 1.02),
                (5.91, 147.65, 9.97, 10.82, 148.05, 8.53, 0.66),
                (5.51, 151.42, 6.13, 6.74, 151.27, 5.41, 0.34),
            ],
            "252936",
        )
        fold(
            [
                (2.25, 142.17, 11.48, 2.38, 142.03, 11.54, 0.04),
                (1.45, 145.72, 9.75, 5.85, 144.23, 10.69, 0.27),
                (1.14, 147.47, 8.51, 6.32, 147.5, 8.33, 0.42),
                (4.18, 150.84, 4.58, 5.73, 151.61, 3.64, 0.16),
            ],
            "f2f6fd",
        )
else:
    stack([(145,7,6,-2),(150,5.35,5.7,-2),(155,5.2,5.45,-2),(162,5.8,6,-1)],"be846a",lambda p:mix("Neck","Head",(p[1]-151)/10),16)
    def creases(p,a):
        x,y,z=p
        # Lift one side above the buckle and drape the opposite hip.
        q=max(0,1-abs(y-107)/18)
        offset = 1.12*sin(a)+.6*sin(3*a+.48*y)+.45*cos(a*2)+.37
        fold = .29*sin(a*5+y*.79)+.17*cos(a*9-y*.45)+.55*max(0,1-(y-105)/4)
        return x+q*fold*sin(a),y+q*offset,z+q*fold*cos(a)

    def cotton(rows, color):
        stack(rows,color,jacket,48,warp=creases,
              uv=lambda u,y:(u,(330+(150-y)*6.9)/1024))

    # Dark inside facing, loose layered hem and diagonal tension folds.
    cotton([(105,14.5,10.9,1),(105.2,17.7,13.4,1)],"828594")
    cotton([(105.2,17.7,13.4,1),(105.5,17.95,13.55,1),
            (106.8,17.65,13.35,1),(107,17.35,13.1,1)],"dadbe0")
    cotton([(106.95,17.35,13.1,1),(107.35,17.44,13.22,1)],"a5a8b0")
    cotton([(107.35,17.44,13.22,1),(109.2,16.58,12.37,1),
            (110.4,16.76,12.56,1),(111.9,16.5,12.4,1),(113.8,15.67,11.69,1),
            (115,15.77,11.83,1),(118,15.4,11.45,1),*vest[4:]],"f9f9fb")
    # Raised rib trim around the collar.
    stack([(147.9,9.1,8,-1.55),(148.6,8.8,7.78,-1.65)],"a0a3ad",spread,36)
    stack([(148.5,8.9,7.88,-1.65),(149,8.74,7.74,-1.7),
           (150.45,6.56,6.47,-2),(150.55,5.47,5.74,-2)],"e1e2e5",spread,36)
    stack([(150.55,5.47,5.74,-2),(149,5.25,5.3,-2)],"818390",spread,36)

# Closed dark leather dress belt (weighted with torso so no white shirt ever leaks) + silver buckle.
stack(
    [
        (101.6, 16.5, 12.3, 1),
        (102.0, 16.95, 12.75, 1.05),
        (105.8, 16.75, 12.45, 1.05),
        (106.3, 14.2, 10.1, 0.9),
    ],
    "111218",
    torso,
    24,
)
if not street:
    for x in [-2.15, 2.15]:
        tube([(x, 102.2, 13.98), (x, 105.5, 13.98)], 0.22, gold, torso)
    for y in [102.2, 105.5]:
        tube([(-2.15, y, 13.98), (2.15, y, 13.98)], 0.22, gold, torso)
else:
    for side in (-1,1):
        tube([(side*2.1+2*cos(i*pi/12),103.9+1.88*sin(i*pi/12),14) for i in range(25)],.37,"dca853",torso,8)
        ribbon([[(side*x,y,z) for x,z in [(7,13.1),(8.8,12.36)]]
                for y in [101,102,105.6,106.7]],"446480",torso)
        for x,z in [(7.17,13.13),(8.48,12.59)]:
            tube([(side*x,101,z),(side*x,106,z)],.078,"b09a77",torso,5)
    oval((0,104,14.25),(1.35,.68,.48),"eac37b",torso,8)

# Planes at the jaw hinge, temples, orbit and cheekbone.
head = "Head"
face_rows = [
    (153.4, 2.8, 9.4, 5.1, 3, "664440"),
    (154.3, 4.1, 10, 4.6, 1, "955f51"),
    (156.4, 6.75, 9.95, 4, -3, "c08268"),
    (158.7, 7.15, 9.8, 4.9, -7, "cf8f73"),
    (160.5, 7.32, 9.57, 5.25, -9, "d28e72"),
    (162.1, 7.85, 9.8, 6.4, -10, "dca084"),
    (164.4, 7.66, 9.52, 5.85, -10.4, "cf8f74"),
    (165.9, 7.95, 10, 6.4, -10.6, "dca083"),
    (169.4, 8.04, 9.37, 5.85, -10.7, "d79678"),
    (172.3, 7.75, 8.32, 5, -10, "c28267"),
    (175, 6.1, 5.8, 2.9, -8, "b8775c"),
    (176.6, 1, 1, 0, -1, "a96a57"),
]
for s in [-1, 1]:
    prev = None
    if street:
        # Continuous mandible from the underside to the lip. Join the first
        # cheek ring directly instead of overlapping a separate chin plate.
        for y, width, depths, color in [
            (153.67, 2.55, [7.75,7.63,7.1,6.3,5.4,4.2,3.2,2.9], "ab705a"),
            (154.02, 3.74, [8.94,8.8,7.99,6.61,5,3.4,1.9,1.5], "c28369"),
            (154.84, 4.96, [9.51,9.37,8.22,6.18,3.75,1.7,.2,-.2], "ce8b70"),
            (155.72, 5.84, [9.76,9.59,8.04,5.69,2.55,.2,-1.4,-1.9], "ce8b70"),
            (156.65, 6.48, [9.92,9.76,7.84,5.29,1.54,-1.56,-3.1,-3.6], "cf8f73"),
            (157.0, 6.65, [10.01,9.84,7.83,5.19,1.34,-2,-3.5,-4], "cc896e"),
            (157.54, 6.87, [10.1,9.91,7.67,5.11,1,-2.8,-4.1,-4.7], "cf8f73"),
        ]:
            row = [vertex((s*width*x, y+rise, d), tint(color, gain), head)
                   for (x,rise,gain),d in zip([
                       (0,0,1),(.37,0,1),(.76,.04,.98),(.93,.48,.91),
                       (1,.9,.82),(.95,1,.8),(.59,.5,.74),(0,0,.71)], depths)]
            if prev:
                connect(prev,row)
            else:
                center = vertex((0,153.86,5.13), "975e4c",head)
                for a,b in zip(row,row[1:]):
                    F.append((center,a,b))
            prev=row
    for y, w, z, cheek, back, c in face_rows:
        if street and y < 158.7:
            continue
        if not street and y <= 156.4:
            c = "151620" if y < 156 else "584446"
        row = [
            vertex((s * w * x, y + dy, d), tint(c, g), head)
            for x, d, dy, g in [
                (0, z, 0, 1),
                (0.37, z - 0.17, 0, 1),
                (0.76, cheek + (z - cheek) * 0.54, 0.04, 0.98),
                (0.93, cheek, 0.48, 0.91),
                (1, 1, 0.9, 0.82),
                (0.95, back * 0.5, 1, 0.8),
                (0.59, back * 0.73, 0.5, 0.74),
                (0, back * 0.86, 0, 0.71),
            ]
        ]
        if prev:
            connect(prev, row)
        prev = row
    if not street:
        patch(
            [
                (0, 153.1, 10.05),
                (s * 2.5, 153.24, 9.98),
                (s * 4.85, 154.4, 7.85),
                (s * 6.96, 156.95, 4.35),
                (0, 154, -0.8),
            ],
            "332a32",
            head,
        )
    # Sculpted nose wings, temples and ears.
    patch(
        [(0, 165, 10.18), (s * 1.07, 161, 10), (s * 0.86, 160.35, 12.4), (0, 160.65, 12.72)], "db9779", head
    )
    patch(
        [(0, 159.48, 9.75), (s * 1.87, 159.84, 10.45), (s * 0.86, 160.35, 12.4), (0, 160.65, 12.72)],
        "995547",
        head,
    )
    patch([(s * 0.86, 160.35, 12.4), (s * 1.87, 159.84, 10.45), (s * 1.43, 161, 9.5)], "c17c60", head)
    # Sharp furrowed eyebrows (stylized Dinsai focus).
    ribbon(
        [
            [(s * 0.92, 165.28, 10.48), (s * 0.92, 165.98, 10.52)],
            [(s * 2.55, 165.62, 10.35), (s * 2.55, 166.44, 10.38)],
            [(s * 4.45, 165.88, 9.86), (s * 4.52, 166.62, 9.82)],
            [(s * 6.05, 165.45, 8.65), (s * 6.18, 165.92, 8.55)],
        ],
        "14141c",
        head,
    )

    # Interpolate exact face skin surface Z so eyes & beard conform cleanly with zero gap.
    def face_surf_z(ax, yy):
        ys = [r[0] for r in face_rows]
        ws = [r[1] for r in face_rows]
        zs = [r[2] for r in face_rows]
        cks = [r[3] for r in face_rows]
        w_y = float(np.interp(yy, ys, ws))
        z_y = float(np.interp(yy, ys, zs))
        ck_y = float(np.interp(yy, ys, cks))
        u = min(1.0, max(0.0, ax / max(0.5, w_y)))
        return float(
            np.interp(
                u,
                [0.0, 0.37, 0.76, 0.93, 1.0],
                [z_y, z_y - 0.17, ck_y + (z_y - ck_y) * 0.54, ck_y, 1.0],
            )
        )

    # Expressive stylized almond eyes (no sunglasses — true to reference).
    ex_in, ex_mid, ex_out = 1.82, 3.12, 4.56
    ey_bot, ey_mid, ey_top = 163.52, 164.06, 164.64
    p_in = (s * ex_in, ey_mid - 0.06, face_surf_z(ex_in, ey_mid) + 0.16)
    p_out = (s * ex_out, ey_mid + 0.04, face_surf_z(ex_out, ey_mid) + 0.16)
    p_top = (s * ex_mid, ey_top, face_surf_z(ex_mid, ey_top) + 0.25)
    p_bot = (s * ex_mid, ey_bot, face_surf_z(ex_mid, ey_bot) + 0.22)
    p_ctr = (s * ex_mid, ey_mid, face_surf_z(ex_mid, ey_mid) + 0.31)
    for a_pt, b_pt in [(p_in, p_top), (p_top, p_out), (p_out, p_bot), (p_bot, p_in)]:
        patch([p_ctr, a_pt, b_pt], "edf1f7", head)

    # Dark iris, pupil & crisp catchlight.
    ix, iy = 3.04, 164.10
    iz = face_surf_z(ix, iy) + 0.34
    iris_pts = [
        (s * (ix + 0.56 * cos(a)), iy + 0.48 * sin(a), iz - 0.05 * abs(cos(a)))
        for a in np.linspace(0, 2 * pi, 11)[:-1]
    ]
    patch([(s * ix, iy, iz + 0.04)] + iris_pts + [iris_pts[0]], "221c24", head)
    pup_pts = [
        (s * (ix + 0.29 * cos(a)), iy + 0.27 * sin(a), iz + 0.05)
        for a in np.linspace(0, 2 * pi, 9)[:-1]
    ]
    patch([(s * ix, iy, iz + 0.07)] + pup_pts + [pup_pts[0]], "08080c", head)
    # Specular eye catchlight
    cl_x, cl_y = s * ix - 0.16, iy + 0.16
    patch(
        [
            (cl_x, cl_y, iz + 0.09),
            (cl_x + 0.13, cl_y, iz + 0.09),
            (cl_x + 0.13, cl_y + 0.13, iz + 0.09),
            (cl_x, cl_y + 0.13, iz + 0.09),
        ],
        "ffffff",
        head,
    )
    # Crisp upper eyelid lash arch & subtle lower lid line
    tube(
        [
            (s * (ex_in - 0.12), ey_mid - 0.08, face_surf_z(ex_in, ey_mid) + 0.21),
            (s * 2.45, ey_top - 0.05, face_surf_z(2.45, ey_top) + 0.29),
            (s * ex_mid, ey_top + 0.05, face_surf_z(ex_mid, ey_top) + 0.31),
            (s * 3.92, ey_top - 0.08, face_surf_z(3.92, ey_top) + 0.27),
            (s * (ex_out + 0.16), ey_mid + 0.02, face_surf_z(ex_out + 0.1, ey_mid) + 0.20),
        ],
        [0.08, 0.19, 0.21, 0.18, 0.09],
        "131018",
        head,
        6,
    )

    if street:
        continue
    # Boxed beard and mustache.
    # 1. Chin & jawline beard (leaves bare cheek above jaw & bare skin pockets flanking the soul patch).
    ribbon(
        [
            [(s * x, y, face_surf_z(x, y) + dz) for x, y, dz in row]
            for row in [
                [(0.0, 152.95, 0.32), (0.0, 155.35, 0.30)],
                [(1.45, 153.05, 0.34), (1.45, 155.28, 0.26)],
                [(2.95, 153.25, 0.35), (3.05, 155.55, 0.25)],
                [(4.55, 154.15, 0.28), (4.65, 156.45, 0.20)],
                [(6.25, 155.95, 0.24), (6.15, 157.85, 0.18)],
                [(7.35, 158.6, 0.20), (7.15, 160.2, 0.16)],
                [(7.82, 162.8, 0.16), (7.62, 163.4, 0.14)],
            ]
        ],
        "171720",
        head,
    )
    # Dark under-chin & under-jaw beard wrap so chin looks solid from below
    patch(
        [
            (0, 152.95, face_surf_z(0, 153.4) + 0.32),
            (s * 2.8, 153.18, face_surf_z(2.8, 153.5) + 0.34),
            (s * 5.0, 154.35, 7.85),
            (s * 6.95, 156.85, 4.35),
            (0, 153.8, -0.8),
        ],
        "12121a",
        head,
    )
    # 2. Soul patch right under center of lower lip
    ribbon(
        [
            [(0.0, 155.15, face_surf_z(0.0, 155.2) + 0.29), (0.0, 156.72, face_surf_z(0.0, 156.7) + 0.25)],
            [(s * 0.68, 155.22, face_surf_z(0.68, 155.2) + 0.26), (s * 0.48, 156.66, face_surf_z(0.48, 156.7) + 0.22)],
        ],
        "16161f",
        head,
    )
    # 3. Thick sculpted mustache sweeping down past mouth corners into chin beard
    tube(
        [
            (0, 158.78, face_surf_z(0, 158.8) + 0.28),
            (s * 1.45, 158.68, face_surf_z(1.45, 158.7) + 0.34),
            (s * 2.82, 158.18, face_surf_z(2.82, 158.2) + 0.31),
            (s * 3.25, 157.05, face_surf_z(3.25, 157.1) + 0.27),
            (s * 3.12, 155.25, face_surf_z(3.12, 155.3) + 0.26),
        ],
        [0.34, 0.48, 0.40, 0.32, 0.26],
        "15151e",
        head,
        6,
    )
tube(
    [(-2.65, 157.32, 9.88), (-1, 157.51, 10.12), (0, 157.41, 10.19), (1, 157.5, 10.12), (2.65, 157.32, 9.88)],
    [0.05, 0.16, 0.18, 0.16, 0.05],
    "5e3333",
    head,
)
tube([(-1.75, 156.94, 9.96), (0, 156.91, 10.22), (1.75, 156.94, 9.96)], [0.05, 0.21, 0.05], "b9715d", head)



# A fitted undercut beneath tapered, overlapping locks. Each lock has a
# ridge and a shaded underside so it reads cleanly from a side camera.
def crown(p,a):
    x,y,z=p
    f=max(0,(177-y)/9)
    if not street:
        z -= 1.45*f*f*max(0,cos(a))
        y += f*(1.35*max(0,cos(a))+.48*sin(7*a))
    return x*(1-.12*f*f),y+f*(1.5*max(0,cos(a))-7*max(0,-cos(a))**1.7-3*abs(sin(a))**4),z+1.8*f*f

stack([(168,8.48,10.32,-1.05),(171,8.82,10.8,-1.2),(174.4,8.45,10,-1.25),
       (177,6.5,8,-1.15),(178.6,2.7,3,-1),(178.7,.01,.01,-1)],"11131a",head,32,warp=crown)

def strand(path,width,depth,color,ref):
    start=len(P)
    controls=np.array(path)
    smooth=[controls[0]]
    for a,b in zip(controls,controls[1:]):
        smooth.extend([.73*a+.27*b,.27*a+.73*b])
    smooth.append(controls[-1])
    tube(smooth,[(width*w,depth*w) for w in [.1,.54,.9,1,1,.92,.78,.55,.27,.013]],color,head,7,ref)
    for j in range(start,len(P)):
        C[j]*=[1.18,1.12,.81,.49,.55,.72,.92,1.18][(j-start)%8]

palette=["1b1e28","262932","1c202b","2a2c36","171923"]
for i in range(19):
    a=1.08+i*(2*pi-2.16)/18
    dx,dz=sin(a),cos(a)
    length=(5 if street else 2)*max(0,-dz)
    path=[]
    for j,(r,y) in enumerate([(5.2,177.5),(7.92,175.6),(8.85,171.8),(8.76,168.9),(8.16,165.2)]):
        t=a-.47+.15*j+.09*sin(i*3)
        path.append((r*sin(t),y-length*j/4+1.19*sin(5*a)+.57*cos(i*3),-1.16+r*1.24*cos(t)))
    strand(path,1.73,.74,palette[i%5],(dx,0,dz))
if street:
    for i in range(-4,5):
        a=i*.23
        path=[(sin(a+.075*sin(y*.43+i))*r,y+abs(i)*.37,-1-cos(a)*d) for r,y,d in
             [(8,169,9),(9,164,10),(8.3,159,9.8),(8.7,155,9),(11+cos(i),151+2*sin(i*4),10+2*sin(i))]]
        strand(path,1.9,.94,palette[(i+4)%5],(sin(a),0,-cos(a)))
    # Tousled, asymmetric fringe with a shorter second tier.
    for tier in range(2):
        for i in range(-4,5):
            x=i*1.94+.43*sin(i*3+tier)
            d=1-.046*x*x
            side=1 if i>0 else -1
            y=167.1+abs(i)*.61+.8*sin(4*i)+tier*4.5
            path=[(x*.46-2,177.1,-3),(x*.83-1.8,179.6+d*.93+sin(i*4),2+d),
                  (x+.83*side,176.1+tier+1.26*sin(i*4),7+d),(x+1.23*side,(y+175)/2,8.55+d),
                  (x-side*(1.1+sin(i*5)) if not tier else x-side*1.9,y,9.9+d)]
            strand(path,2.23,1.22,palette[(i+3*tier)%5],(0,.55,1))
else:
    # Brushed-up side part with a lifted wave, clear of the sunglasses.
    for i in range(8):
        x=-6.6+1.89*i
        z=9.62-.079*x*x
        side=-1 if i<2 else 1
        high=1.7*cos(x*.29)+.63*sin(4*i)
        path=[(x,168.5+.055*x*x+.63*cos(i*3),z-.8),(x-1.4*side,171.3+.52*sin(i*4),z+.27),
              (x-2*side,176.9+high,z+1),(x*.83+2.9*side,179.8+high,z-3.8),
              (x*.45+4.85*side,177.4+high,z-11.6)]
        strand(path,2.25,1.4,palette[(i+1)%5],(.36*side,.8,1))
# Broken crown and swept temple sections.
for i in range(-3,4):
    x=i*1.95
    side=1 if i>=0 else -1
    h=179.5-.09*x*x+.79*cos(i*4)
    strand([(x*.65-1,175,4),(x-.8,h,3),(x+.85,h+1,-1),
            (x+side*2,h-.6,-4),(x+side*(3 if street else 1),h-(1 if street else 5),-8)],
            2.2,1.12,palette[i%5],(0,1,0))
for side in (-1,1):
    for i in range(4):
        y=176.4-i*1.64
        strand([(side*4.8,y-2,5),(side*7.2,y-1,6-i*.46),
                (side*(8.48+.24*sin(i*4)),y+.36,3-i*.44),
                (side*9.4,y+.3,-1.8-i),(side*8.1,y-1.9-i*.58,-6-i*.6)],
               1.83,.75,palette[(i+2)%5],(side,.2,0))
for s in [-1,1]:
    if street:
        oval((s*8.65,159.45,1.04),(.39,.4,.36),"dfdfdb",head,8)
    oval((s * 8, 161.5, -0.3), (1.5, 2.85, 1.55), skin, head)
    oval((s * 8.65, 161.6, 0.8), (0.68, 1.8, 0.48), shade, head)

    def glass(x, y, d=0):
        return (s * x, y, 11.45 - 0.037 * x * x + d)

    shape = [
        (0.86, 165.2),
        (3.4, 165.8),
        (7.63, 165.5),
        (7.25, 162.45),
        (6.07, 161.58),
        (3, 161.53),
        (1.86, 161.9),
    ]
    border = [glass(x, y) for x, y in shape]
    for a, b in zip(border, border[1:] + border[:1]):
        patch([a, b, glass(4.2, 163.5, 0.34)], "090d16", head)
    tube(border + border[:1], 0.235, black, head)
    patch([glass(x, y, 0.42) for x, y in [(2, 164.9), (5.6, 165.15), (3.8, 164.55)]], "414858", head)
    tube(
        [glass(7.7, 165), (s * 8.65, 164.7, 5), (s * 8.68, 164, -1), (s * 8.4, 162, -3)],
        0.36,
        black,
        head,
        8,
        (0, 1, 0),
    )
    oval(glass(7.45, 165, 0.32), (0.38, 0.19, 0.18), gold, head)
tube([(-1.4, 164.3, 11.33), (0, 164.5, 11.65), (1.4, 164.3, 11.33)], 0.32, black, head)

# Sleeves, palms and individually weighted fingers.
for s, side in [(1, "Left"), (-1, "Right")]:
    arm, elbow, hand = [side + k for k in ["Arm", "ForeArm", "Hand"]]
    _, ay, az = rest[arm]

    def sleeve(p):
        x = abs(p[0])
        if x < 24:
            return mix(side + "Shoulder", arm, (x - 10) / 13)
        if x < 56:
            return mix(arm, elbow, (x - 38) / 10)
        return mix(elbow, hand, (x - 68) / 7)

    def along(rows, c, b=sleeve):
        tube(
            [(s * x, ay + y, az + z) for x, y, z, r, d in rows],
            [(r, d) for x, y, z, r, d in rows],
            c,
            b,
            24,
        )

    # The shoulder cap is cut on the bias so that the sleeve sets into
    # the torso at the armpit while the shoulder remains square at rest.
    if not street:
        sleeve_start = len(P)
        along(
            [
                (10, 0, 0, 4, 5),
                (13, 0, 0, 5.2, 5.55),
                (15, 0, 0, 6.75, 6.95),
                (18, 0, 0, 7.91, 8.02),
                (21, 0, 0, 8.1, 8.06),
                (24, -0.22, 0, 7.2, 7.35),
                (31, -0.52, 0, 6.52, 6.62),
                (37, -0.65, 0, 5.91, 5.82),
                (39, -0.6, 0.1, 6.36, 6.17),
                (41, -0.48, 0.12, 5.48, 5.66),
                (43, -0.3, 0.14, 5.86, 6.13),
                (46, 0, 0, 5.47, 5.76),
                (51, -0.15, 0, 5.84, 5.89),
                (58, -0.2, 0, 5.4, 5.53),
                (65.5, 0, 0, 4.92, 5.12),
                (66, 0, 0, 4.82, 5),
                (65.95, 0, 0, 4.16, 4.52),
            ],
            "1d202a",
        )
        for vi in range(sleeve_start, len(P)):
            x, y, z = P[vi]
            if abs(x) < 29:
                cap = max(0, 1 - abs(abs(x) - 16) / 11)
                P[vi] = (x - s * max(0, y - ay) * 0.23 * cap, y + 0.07 * cap, z)
            if 34 < abs(x) < 47:
                P[vi] = (x + s * 0.16 * (z - az) * sin(abs(x) * 0.65), y, z)
        along([(64, 0, 0, 4.12, 4.41), (67.85, 0, 0, 4.1, 4.46), (67.95, 0, 0, 3.15, 3.54)], "edf2fa")
        along([(65, 0, 0, 2.97, 3.42), (69, 0, 0, 2.52, 3.01), (72, 0, 0, 2.3, 2.9)], skin)
    else:
        along([(10,0,0,4,4),(15,0,0,7.5,7.75),(18,0,0,8.35,8.6),
               (20,0,0,8.17,8.39),(23,-.24,0,7.42,7.95),(24,-.42,0,7.8,8.01),
               (26,-.38,0,7.02,7.4),(28.6,-.55,0,7.35,7.56)],"e8e8ec")
        along([(28.54,-.55,0,7.36,7.56),(29,-.55,0,7.22,7.4)],"9396a2")
        along([(28.99,-.55,0,7.27,7.44),(29.2,-.55,0,7.59,7.72),
               (30.6,-.55,0,7.57,7.66),(30.8,-.55,0,7.4,7.58)],"d5d6dc")
        along([(30.8,-.55,0,7.4,7.58),(30.81,-.55,0,4.88,5.25)],"727581")

        def ink(a,p):
            length=abs(p[0])-27
            x=length*16.7 if s<0 else min(1008,765+length*13.6)
            return x/1024,(3+314*a/(2*pi))/1024

        # Seam on the back of the arm. One continuous surface through the elbow.
        start=len(P)
        tube([(s*x,ay,az) for x in (27,30.7,32,35,38,41,44,49,55,61,66,70)],
             [6,5.94,5.9,5.73,5.25,4.7,4.45,5,4.65,3.85,3.15,2.9],
             skin,sleeve,28,ref=(0,0,-1),uv=ink)
        for idx in range(start,len(P)):
            C[idx]*=np.interp(abs(P[idx][0]),[30,32,34],[.38,.81,1])
        if s>0:
            for j in range(15):
                a=j*2*pi/15
                oval((67,ay+3.2*sin(a),az+3.28*cos(a)),(.8,.78,.78),"e5d8b0" if j%5 else "bc9353",elbow,8)

    # Clean bare sculpted hands on both sides (matching reference)
    along(
        [
            (69, 0, 0, 2.6, 3.25),
            (72, 0, 0, 2.45, 3.3),
            (76, -0.1, -0.2, 2.4, 4.5),
            (79, -0.2, -0.5, 2, 4.75),
            (81, -0.28, -0.6, 1.5, 4.4),
            (81.8, -0.28, -0.6, 0.3, 3.4),
        ],
        skin,
    )
    for digit, r in zip(["Thumb", "Index", "Middle", "Ring", "Pinky"], [1.32, 1.09, 1.09, 1, 0.9]):
        keys = [hand + digit + str(j) for j in range(1, 5)]
        a, b, c, d = [rest[k] for k in keys]

        def finger(p):
            t = np.dot(p - a, d - a) / np.dot(d - a, d - a)
            if t < 0:
                return mix(hand, keys[0], (t + 0.25) * 4)
            if t < 0.55:
                return mix(*keys[:2], (t - 0.26) * 4)
            return mix(*keys[1:3], (t - 0.62) * 5)

        tube(
            [a - 0.36 * (b - a), a, (a + b) / 2, b, (b + c) / 2, c, c * 0.15 + d * 0.85, d],
            [r * 1.22, r * 1.06, r, r * 0.96, r * 0.86, r * 0.86, r * 0.71, 0.06],
            skin,
            finger,
            12,
        )

    thigh, knee, foot, toe = [side + k for k in ["UpLeg", "Leg", "Foot", "ToeBase"]]

    def leg(p):
        y = p[1]
        if y > 70:
            return mix(
                thigh, "Hips", max((y - 89) / 12, (1 - abs(p[0]) / 5) * max(0, min(1, (y - 85) / 6)))
            )
        if y > 32:
            return mix(knee, thigh, (y - 47) / 12)
        if y > 14:
            return knee
        return mix(foot, knee, (y - 6) / 8)

    def shoe(p):
        return mix(foot, toe, (p[2] - 6) / 8)

    if not street:
        def calf(p, a):
            x, y, z = p
            return x + s * np.interp(y, [17, 32, 45, 53, 68, 78], [0, -0.38, -0.2, 0.2, 0.45, 0]), y, z

        stack(
            [
                (17, 3.8, 4, -1),
                (24, 4.6, 5, -1),
                (33, 5.5, 6.15, -1.5),
                (39, 5.86, 6.65, -1.3),
                (47, 4.95, 5.6, 0),
                (50, 5.3, 5.85, 0.72),
                (52, 5.55, 6.05, 1.3),
                (54, 5.6, 5.93, 1.6),
                (56, 5.75, 6, 1.35),
                (60, 6.4, 7, 1.6),
                (68, 7.35, 8.1, 1.4),
                (75, 7.6, 8.5, 1.3),
                (78, 7.65, 8.5, 1.2),
            ],
            skin,
            leg,
            24,
            s * 8.2,
            warp=calf,
        )
        stack(
            [
                (6, 4.4, 5, -2),
                (12, 3.7, 4.3, -2),
                (18, 4.2, 4.6, -1),
                (23, 4.77, 5.4, -1),
                (23.5, 4.85, 5.5, -1),
                (24, 4.72, 5.25, -1),
            ],
            shirt,
            leg,
            16,
            s * 8.2,
        )
    stack(
        [(-1, 5.4, 14, 4), (-0.65, 5.85, 14.6, 4), (0.7, 5.8, 14.5, 4), (0.9, 5.65, 14.4, 4)],
        ("d4cdbf" if street else "161319"),
        shoe,
        20,
        s * 8.2,
    )
    stack([(0.87, 5.75, 14.4, 4), (1.2, 5.72, 14.4, 4)], ("aba498" if street else "2a2528"), shoe, 20, s * 8.2)
    stack(
        [
            (1.19, 5.6, 14.35, 4),
            (3, 5.5, 14.2, 4),
            (4.6, 5.35, 13.5, 3.8),
            (5.5, 5.2, 12, 2.9),
            (7, 5, 9, 0.2),
            (10, 4.7, 6, -2),
            (10.4, 4.3, 5.5, -2),
        ],
        ("f4f3ef" if street else "171820"),
        shoe,
        20,
        s * 8.2,
    )
    for j in range(4):
        tube(
            [
                (s * 8.2 + x, 6.65 + 0.7 * j + (1 - abs(x) / 2.5) * 0.68, 8.4 - j * 1.18)
                for x in [-2.5, 0, 2.5]
            ],
            0.23,
            ("dfdcd5" if street else "453a3c"),
            shoe,
        )

    # Boxers taper into a shared centre seam at the hips.
    def shorts(p, a):
        x, y, z = p
        keep = max(0, min(1, (y - 83) / 10))
        r = 1 + 0.027 * sin(7 * a + y * 0.042) * (1 - keep)
        # The inner half of each leg closes onto the centre seam.
        f = (1 + s * sin(a)) * 0.5
        edge = 2 * f**0.68 - 1
        upper = (1 + edge) * 0.5 * (18.5 - 0.22 * (y - 92))
        outer = 1 + (1 if cos(a) >= 0 else -1) * sqrt(max(0, 1 - ((1 + edge) / 2) ** 2)) * (
            12.3 - 0.3 * max(0, y - 100)
        )
        pleat = (1 - keep) * max(0, cos(a)) * 0.39 * sin(a * 11 + y * 0.24)
        return (
            s * ((1 - keep) * max(-0.12, s * x * r) + keep * upper),
            y,
            (1 - keep) * z * r + keep * outer + pleat,
        )

    if not street:
        loft(
            [
                (y, x * s, z, r, d)
                for y, x, r, d, z in [
                    (73.4, 8.2, 7.45, 8.3, 1.3),
                    (73, 9, 9.2, 11, 1.2),
                    (73.7, 9, 9.45, 11.2, 1.2),
                    (81, 9, 9.6, 11.5, 1.1),
                    (87, 8.7, 10, 11.6, 1),
                    (92, 7.35, 11.1, 12.1, 1),
                    (97, 6, 11.7, 12, 1),
                    (102, 5.6, 11.1, 11.5, 1),
                    (106, 5.3, 10, 10.6, 1),
                ]
            ],
            "ffffff",
            leg,
            32,
            shorts,
            lambda u, y: (0.01 + 0.98 * u, 0.005 + (y - 73) * 0.0149),
        )
        stack(
            [(73.4, 7.4, 8.1, 1.2), (73, 9.56, 11.56, 1.2), (73.6, 9.56, 11.56, 1.2)], "721b2a", leg, 32, s * 9
        )
    else:
        rows=[(8,8.2,5,5.6,-1),(9,8.2,6.3,6.85,-1),(11,8.2,6.32,6.85,-1),
              (12,8.2,5.7,6,-1),(14,8.2,6.6,7,-1),(18,8.2,5.9,6.25,-1),
              (33,8,6.4,7,-1),(45,8,6.1,6.3,0),(48,8,6.6,7,.6),(50,8,6,6.7,1),
              (53,8,6.6,7,1.5),(57,8,6.25,6.6,1.3),(70,8.3,7.8,8.85,1.2),
              (81,8.6,8.6,10,1),(87,8.7,9.5,11,1),(92,7.35,11,12,1),
              (97,6,11.7,12,1),(102,5.6,11.1,11.5,1),(104,5.3,10,10.6,1)]
        # Angular coordinates are mirrored so each outer seam faces the hip.
        rips = [(78,.17,2.9,.41),(55,.04,2.55,.44),(34,-.09,1.55,.29)] if s<0 else [(80,-.09,2.6,.46),(87,.23,1.25,.21)]
        sections=np.array(rows)
        def denim(y,a,lift=0):
            x,r,d,z=[np.interp(y,sections[:,0],col) for col in sections.T[1:]]
            wave=.93*sin(3*a+s*y*.36)+.39*cos(5*a+.22*y)
            q=np.interp(y,[8,15,24,39,49,56,65,75,86,92],[.3,1,.12,.16,1,.74,.13,.22,.7,0])
            b=s*a
            px,py,pz=shorts((s*x+r*sin(b),y,z+d*cos(b)),b)
            return px+lift*sin(b),py+q*wave,pz+lift*cos(b)

        def fray(j):
            return .15*sin(7*j+s)+.1*cos(j*15)

        def tear(y,a):
            for h,c,v,w in rips:
                u=(a-c)/w
                if abs(u)<1 and abs(y-h-.63*s*u-fray(u))<v*(1-.46*u*u):
                    return True
            return False

        heights=sorted(set([row[0] for row in rows]+[h+j*.72 for h,c,v,w in rips for j in range(-5,6)]))
        angles=sorted(set(np.linspace(-pi,pi,25))|set(np.linspace(-.73,.73,18)))
        prev=None
        for y in heights:
            line=[]
            for a in angles:
                p=denim(y,a)
                uv=((.5+.98*a/(2*pi)+(s+1)/2)/2,(671+(104-y)*2.74)/1024)
                line.append(vertex(p,"ffffff",leg(p),uv))
            if prev:
                for j in range(len(angles)-1):
                    if not tear((last+y)/2,(angles[j]+angles[j+1])/2):
                        connect(prev[j:j+2],line[j:j+2])
            prev,last=line,y

        # Distressed cloth openings with a recessed backing and loose cotton yarns.
        for h,c,v,w in rips:
            def edge(u,t,lift):
                return denim(h+.63*s*u+fray(u)+t*v*(1-.46*u*u),c+w*u,lift)
            ribbon([[edge(u,t,-.46) for u in np.linspace(-1.26,1.26,15)]
                    for t in np.linspace(-1.8,1.8,8)],"b47e66" if h in (55,80) else "657586",leg)
            for t in (-1,1):
                ribbon([[edge(u,t+offset,.09) for offset in (-.14,.19)]
                        for u in np.linspace(-1,1,21)],"a6b5c0",leg)
            for k,t in enumerate([-.98,-.8,-.62,-.43,.12,.57,.78,.94]):
                ribbon([[edge(u,t-.12*cos(u*3+k)+offset,.13) for offset in (0,.17/v)]
                        for u in np.linspace(-1.03,1.03,12)],"e0dacf" if k%3 else "bbc1c5",leg)

        # Raised front pocket binding, back patch pockets and rolled cuffs.
        def strip(curve, width, color, lift):
            ribbon([[denim(y+t,a,lift) for t in (0,width)] for y,a in curve],color,leg)

        pocket=[(101.8-6.5*sin(t*pi/2),-.26+t*1.48) for t in np.linspace(0,1,16)]
        strip(pocket,-1.2,"334b65",.25)
        strip(pocket,-.21,"c6a476",.34)
        strip([(y-.85,a) for y,a in pocket],-.13,"9b886d",.33)
        oval(denim(100.5,-.08,.47),(.36,.34,.35),"b48c59",leg,8)
        back=[(86.5+3*abs(u),2.62+.45*u) for u in np.linspace(-1,1,15)]
        ribbon([[denim(y+(97-y)*t,a,.34) for t in np.linspace(0,1,9)] for y,a in back],"395570",leg)
        strip(back,.2,"b29a77",.41)
        strip([(96.4,a) for y,a in back],.24,"b29a77",.43)
        ribbon([[denim(y,1.55+t,.13) for t in (-.05,.05)] for y in heights],"2a435d",leg)
        strip([(9,a) for a in angles],2,"49677e",.26)
        strip([(11,a) for a in angles],.34,"20354a",.29)


if not street:
    tube([(0, 92, 13.34), (0, 97, 13.42), (0, 102, 13.36)], 0.3, "7b1628", "Hips")
    stack([(102, 16.6, 12.1, 1), (104, 16.1, 11.8, 1)], "73172b", "Hips", 32)
    for y in (94, 99):
        oval((0, y, 13.51), (0.44, 0.44, 0.35), "ffdaaf", "Hips")

else:
    tube([(0,92,13.34),(0,102,13.36)],.22,"36475c","Hips")

# Bake local contact shadows into the vertex colours.
for i, (x, y, z) in enumerate(P):
    gain = 1
    if street and y<104:
        gain *= np.interp(y,[9,12,45,48,51,54,80,102],[.83,1,1,.75,1.12,.86,1,.72])
        gain *= np.interp(abs(x),[0,5,12],[.63,.97,1])
    elif y < 73 and y > 23:
        gain *= np.interp(
            y, [23, 26, 42, 50, 54, 59, 65, 72], [0.67, 0.87, 1, 0.79, 1.03, 0.97, 0.94, 0.54]
        )
        gain *= np.interp(abs(x), [1, 6, 12], [0.65, 0.95, 1])
    if not street and 72 <= y < 104:
        gain *= np.interp(y, [72, 75, 86, 96, 103], [0.72, 0.96, 0.98, 0.72, 0.46])
        gain *= np.interp(abs(x), [0, 4, 11, 19], [0.59, 0.86, 1, 1])
    if y > 104 and y < 150 and abs(x) < 23:
        gain *= np.interp(y, [104, 116, 128, 139, 147, 150], [0.89, 0.76, 0.95, 1.1, 1, 0.7])
    if abs(x) > 50:
        gain *= np.interp(abs(x), [50, 55, 65, 72, 80], [0.6, 1, 0.92, 0.88, 1])
    if 24 < y < 73:
        # A cool reflected hue on the shin, warm plane over the kneecap.
        lateral = (abs(x) - 8.2) / 6
        gain *= 1 + 0.09 * lateral - 0.12 * abs(lateral)
        if y < 52 and z < 2:
            C[i] *= [0.86, 0.93, 1.07]
    if 96 < y < 150 and 10 < abs(x) < 44:
        gain *= np.interp(y, [96, 113, 130, 144, 149], [0.8, 0.95, 1.02, 1.1, 1.18])
    if 154 < y < 167 and z > 4:
        gain *= np.interp(y, [154, 157, 160, 162, 164.2, 167], [0.88, 0.96, 1, 0.97, 0.96, 1])
    C[i] *= gain
    # Lift the crown above the temples while preserving the frame and eye line.
    if y > 169:
        P[i] = (x, y + 0.12 * (y - 169), z)

assert np.isfinite(P).all(), "Invalid model positions"
# Single skinned primitive, with compact joint indices and embedded atlas.
positions = np.array(P)
faces = np.array(F)
a, b, c = positions[faces].transpose(1, 0, 2)
faces = faces[np.linalg.norm(np.cross(b - a, c - a), axis=1) > 1e-7]
a, b, c = positions[faces].transpose(1, 0, 2)
# Split only deliberate garment and sole creases. Face, hands, hair and cloth
# remain continuous so the generated originals shade like the imported
# character assets in the lobby and during pose changes.
unit = np.cross(b - a, c - a)
unit /= np.maximum(1e-9, np.linalg.norm(unit, axis=1))[:, None]
groups = {}
smooth = []
origin = []
for fi, tri in enumerate(faces):
    for j, k in enumerate(tri):
        x, y, z = positions[k]
        sharp = 96 < y < 149 and abs(x) < 47 or y < 12
        if not sharp:
            cut = -1.1
        else:
            cut = 0.62
        choices = groups.setdefault(k, [])
        for idx in choices:
            if np.dot(smooth[idx], unit[fi]) >= cut * np.linalg.norm(smooth[idx]):
                break
        else:
            idx = len(origin)
            choices.append(idx)
            origin.append(k)
            smooth.append(np.zeros(3))
        smooth[idx] += unit[fi]
        faces[fi, j] = idx
smooth = np.array(smooth)
length = np.linalg.norm(smooth, axis=1)
smooth[length < 1e-8] = [0, 1, 0]
normals = smooth / np.linalg.norm(smooth, axis=1)[:, None]
positions, C, U, J, W = [np.array(v)[origin] for v in [positions, C, U, J, W]]
if len(positions) > 65536:
    raise ValueError("Gentleman mesh exceeds 16-bit index capacity")
binary = bytearray()
views = []
access = []


def view(data):
    views.append(dict(buffer=0, byteOffset=len(binary), byteLength=len(data)))
    binary.extend(data)
    binary.extend(bytes(-len(binary) % 4))
    return len(views) - 1


def acc(data, kind, typ=5126):
    a = np.array(data, dtype={5126: "<f4", 5123: "<u2", 5121: "u1"}[typ])
    item = dict(bufferView=view(a.tobytes()), componentType=typ, count=len(a), type=kind)
    if kind == "VEC3":
        item.update(min=a.min(axis=0).tolist(), max=a.max(axis=0).tolist())
    access.append(item)
    return len(access) - 1


ibm = np.tile(np.eye(4), (len(joints), 1, 1))
# The retargeter expects hips directly under the scene and hands with
# +Y down the fingers, +Z through the palm. Store all bind data in metres.
for name, i in joints.items():
    node = nodes[i]
    t = np.array(node["translation"]) * 0.01
    basis = np.eye(3)
    if "Hand" in name:
        s = 1 if name.startswith("Left") else -1
        basis = np.array([[0, s, 0], [0, 0, -1], [-s, 0, 0]])
        if name.endswith("Hand"):
            node["rotation"] = [0.5, 0.5 * s, -0.5 * s, 0.5]
        else:
            t = basis.T @ t
    node["translation"] = t.tolist()
    ibm[i, :3, :3] = basis
    ibm[i, 3, :3] = -rest[name] @ basis * 0.01
attr = dict(
    POSITION=acc(positions * 0.01, "VEC3"),
    NORMAL=acc(normals, "VEC3"),
    COLOR_0=acc(C, "VEC3"),
    TEXCOORD_0=acc(U, "VEC2"),
    JOINTS_0=acc(J, "VEC4", 5121),
    WEIGHTS_0=acc(W, "VEC4"),
)
nodes.append(dict(name=model_id.title(), mesh=0, skin=0))
doc = dict(
    asset=dict(version="2.0", generator="Gitro " + model_id),
    scene=0,
    scenes=[dict(nodes=[0, len(joints)])],
    nodes=nodes,
    meshes=[
        dict(primitives=[dict(attributes=attr, indices=acc(faces.flatten(), "SCALAR", 5123), material=0)])
    ],
    skins=[dict(joints=list(joints.values()), skeleton=0, inverseBindMatrices=acc(ibm, "MAT4"))],
    materials=[
        dict(
            doubleSided=True,
            pbrMetallicRoughness=dict(
                baseColorTexture=dict(index=0), roughnessFactor=0.69, metallicFactor=0
            ),
        )
    ],
    textures=[dict(source=0)],
    images=[dict(bufferView=view(buf.getvalue()), mimeType="image/png")],
    buffers=[dict(byteLength=len(binary))],
    bufferViews=views,
    accessors=access,
)
js = json.dumps(doc, separators=(",", ":")).encode()
js += b" " * (-len(js) % 4)
glb = (
    struct.pack("<4sIII4s", b"glTF", 2, 28 + len(js) + len(binary), len(js), b"JSON")
    + js
    + struct.pack("<I4s", len(binary), b"BIN\0")
    + binary
)
(assets / "mixamo-champions" / (model_id+".glb")).write_bytes(glb)
print(len(positions), "vertices", len(faces), "triangles", len(joints), "joints", len(glb), "bytes")
