"""Athletic block numerals drawn as polygons, baked to a signed distance field."""
import numpy as np, cv2

W, H = 0.62, 1.0   # digit box
T = 0.185          # stroke
C = 0.075          # chamfer

def octo(x0, y0, x1, y1, c=C, cs=None):
    bl, br, tr, tl = cs or (c, c, c, c)
    return [(x0+bl, y0), (x1-br, y0), (x1, y0+br), (x1, y1-tr), (x1-tr, y1), (x0+tl, y1), (x0, y1-tl), (x0, y0+bl)]
def box(x0, y0, x1, y1): return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
def hole(x0, y0, x1, y1): return octo(x0, y0, x1, y1, 0.018)

M0, M1 = 0.5-T*0.45, 0.5+T*0.45
def glyphs():
    G = {}
    G[0] = ([octo(0, 0, W, H, 0.1)], [hole(T, T*0.92, W-T, H-T*0.92)])
    # 1 with flag and foot
    x0 = W/2-T/2+0.02; x1 = x0+T
    G[1] = ([[(x0, 0), (x1, 0), (x1, H), (x0+0.03, H), (x0-0.15, H-0.17), (x0-0.15, H-0.34), (x0, H-0.25)],
             box(x0-0.13, 0, x1+0.12, T*0.8)], [])
    G[2] = ([octo(0, 0, W, H, cs=(0, 0, 0.1, 0.1))],
            [[(-.1, M1), (W-T, M1), (W-T, H-T*0.92), (T, H-T*0.92), (T, H-0.3), (-.1, H-0.3)],
             box(T, T*0.92, W+.1, M0), [(W+.01, M0-.01), (W-0.09, M0-.01), (W+.01, M0+0.09)], [(-.01, M1+.01), (0.09, M1+.01), (-.01, M1-0.09)]])
    G[3] = ([octo(0, 0, W, H, 0.1)],
            [[(-.1, H-0.3), (T, H-0.3), (T, H-T*0.92), (W-T, H-T*0.92), (W-T, M1), (0.2, M1), (0.2, M0), (W-T, M0), (W-T, T*0.92), (T, T*0.92), (T, 0.3), (-.1, 0.3)],
             [(W+.01, 0.44), (W-0.05, 0.5), (W+.01, 0.56)]])
    sx = W-T-0.06; b0 = 0.2; b1 = b0+T*0.9
    G[4] = ([[(sx, 0), (sx+T, 0), (sx+T, b0), (W, b0), (W, b1), (sx+T, b1), (sx+T, H), (sx-0.05, H), (0, b1+0.06), (0, b0), (sx, b0)]],
            [[(T*0.9, b1), (sx, b1), (sx, 0.72)]])
    G[5] = ([[(0, H), (W, H), (W, H-T*0.92), (T, H-T*0.92), (T, 0.62), (W-0.1, 0.62), (W, 0.52), (W, 0.1), (W-0.1, 0), (0.1, 0), (0, 0.1), (0, 0.3), (T, 0.3), (T, T*0.92), (W-T, T*0.92), (W-T, 0.62-T*0.9), (0, 0.62-T*0.9)]], [])
    six = [octo(0, 0, W, H, 0.1)]
    sixh = [[(T, 0.6), (W-0.08, 0.6), (W+.01, 0.52), (W+.1, 0.52), (W+.1, 0.72), (W-T, 0.72), (W-T, H-T*0.92), (T, H-T*0.92)], hole(T, T*0.92, W-T, 0.6-T*0.9)]
    G[6] = (six, sixh)
    G[7] = ([[(0, H), (W, H), (W, H-0.2), (0.36, 0), (0.36-T*1.08, 0), (W-T*1.08, H-T*0.95), (T, H-T*0.95), (T, H-0.3), (0, H-0.3)]], [])
    G[8] = ([octo(0, 0, W, H, 0.1)], [hole(T, T*0.9, W-T, M0), hole(T, M1, W-T, H-T*0.9),
            [(W+.01, 0.44), (W-0.045, 0.5), (W+.01, 0.56)], [(-.01, 0.44), (0.045, 0.5), (-.01, 0.56)]])
    rot = lambda p: [(W-x, H-y) for x, y in p]
    G[9] = ([rot(p) for p in six], [rot(p) for p in sixh])
    return G

# Cell layout: 5 x 2 cells. Each cell covers PAD around the digit.
PAD = 0.12
CW, CH = 160, 224   # cell pixels
def atlas(ss=4):
    G = glyphs(); out = np.zeros((CH*2, CW*5), np.float32)
    sx = CW/(W+2*PAD); sy = CH/(H+2*PAD)
    for d in range(10):
        im = np.zeros((CH*ss, CW*ss), np.uint8)
        f = lambda p: np.array([[(x+PAD)*sx*ss, (H+PAD-y)*sy*ss] for x, y in p], np.int32)
        # One at a time: filled together, overlaps cancel out.
        for p in G[d][0]: cv2.fillPoly(im, [f(p)], 255)
        for p in G[d][1]: cv2.fillPoly(im, [f(p)], 0)
        # soften corners a touch
        im = (cv2.GaussianBlur(im, (0, 0), 5) > 127).astype(np.uint8)
        din = cv2.distanceTransform(im, cv2.DIST_L2, 5); dout = cv2.distanceTransform(1-im, cv2.DIST_L2, 5)
        sd = (dout-din)/(sx*ss)   # in digit heights, positive outside
        sd = cv2.resize(sd, (CW, CH), interpolation=cv2.INTER_AREA)
        r, c = divmod(d, 5); out[r*CH:(r+1)*CH, c*CW:(c+1)*CW] = sd
    return out

RANGE = 0.1
def encode(sd): return np.clip(np.round((0.5-sd/(2*RANGE))*255), 0, 255).astype(np.uint8)
