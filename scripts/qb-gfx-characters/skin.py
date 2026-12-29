"""Paints stubble, eye black, pores and occlusion over the source skin
photographs. They keep MakeHuman's UV layout, so every build can share one."""
import glob
import numpy as np
from PIL import Image
from scipy.ndimage import distance_transform_edt, gaussian_filter
import body
import shape
from bake import raster, soften, srgb, img
from mlib import norm, smoothstep as ss, lerp, fbm, vnoise

EYE_Y, MOUTH_Y = 1.783, 1.713


def photo(name, size=2048):
    files = [f for f in sorted(glob.glob(f"{body.SYS}/skins/{name}/*.png")) if not f.endswith(("_NRM.png", "_SPEC.png"))]
    a = np.asarray(Image.open(files[0]).convert("RGB").resize((size, size), Image.LANCZOS)).astype("f4") / 255
    return np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4)


def beard_mask(P):
    x, y, z = np.abs(P[:, 0]), P[:, 1], P[:, 2]
    # cheek line from beside the nose up to the sideburn
    top = MOUTH_Y + 0.004 + 0.012 * ss(0.025, 0.05, x) + 0.045 * ss(0.0, 0.07, 0.125 - z) * ss(0.04, 0.06, x)
    cheek = 1 - ss(top - 0.014, top + 0.008, y)
    stache = ss(MOUTH_Y + 0.006, MOUTH_Y + 0.010, y) * (1 - ss(MOUTH_Y + 0.017, MOUTH_Y + 0.023, y)) * (1 - ss(0.024, 0.034, x)) * ss(0.13, 0.145, z)
    lips = 1 - ss(0.8, 1.25, np.hypot(x / 0.026, (y - MOUTH_Y) / 0.0095))
    lips = lips * ss(0.135, 0.15, z)
    low = ss(1.615, 1.655, y)
    back = ss(0.035, 0.06, z)
    return np.maximum(cheek, stache) * (1 - lips) * low * back


def spots(P, centres):
    out = np.zeros(len(P))
    Q = shape.mirror(P)
    for c, r in centres:
        out = np.maximum(out, np.exp(-(((Q - c) / r) ** 2).sum(1)))
    return out


def paint(skin, cfg, size=2048):
    """Colour, roughness and normal maps for a skin mesh."""
    a, b, mix = cfg["skin"]
    src = lerp(photo(a), photo(b), mix) * np.array(cfg["tint"], "f4")
    px, fi, bc = raster(np.stack([skin.A["UV"][:, 0], 1 - skin.A["UV"][:, 1]], 1), skin.F, size)
    F = skin.F[fi]
    at = lambda X: (X[F] * bc[..., None]).sum(1)
    P = at(skin.V)
    ao = at(skin.A["ao"])[:, 0]
    C = src.reshape(-1, 3)[px].astype(float)
    seed = cfg["seed"]
    head = (np.abs(P[:, 0]) < 0.2).astype(float)
    x, y, z = np.abs(P[:, 0]), P[:, 1], P[:, 2]

    mottle = fbm(P * 40, 3, seed)
    pores = vnoise(P * 700, seed + 1) * 0.6 + vnoise(P * 1300, seed + 2) * 0.4
    C *= (1 + 0.08 * mottle + 0.06 * pores)[:, None]
    # exertion flushes nose, cheeks and elbows
    t, _ = shape.arm_frame(P)
    flush = spots(P, [([0, 1.740, 0.175], 0.018), ([0.042, 1.750, 0.145], 0.022)]) * head + np.exp(-((t - 1.0) / 0.12) ** 2) * (1 - head)
    C *= 1 + flush[:, None] * np.array([0.06, -0.10, -0.08])
    # deepen the sockets so the eyes read from a distance
    sock = spots(P, [([0.032, EYE_Y + 0.002, 0.15], [0.02, 0.011, 0.03])]) * head
    C *= (1 - 0.25 * sock)[:, None]

    oily = spots(P, [([0, 1.765, 0.165], [0.014, 0.06, 0.05]), ([0.04, 1.76, 0.145], 0.02)]) * head
    rough = 0.52 - 0.14 * oily + 0.08 * mottle - 0.04 * flush
    H = 0.00012 * pores + 0.0001 * mottle

    # forearm hair
    arm = 1 - head
    hair = ss(0.4, 0.9, vnoise(P * [900, 600, 1000], seed + 3)) * arm * ss(1.0, 1.2, t) * (1 - ss(1.9, 2.0, t))
    C *= (1 - 0.14 * hair)[:, None]
    H += 0.00008 * hair

    # stubble or a short beard
    amt = cfg.get("beard", 0)
    strand = vnoise(P * [1000, 500, 1000], seed + 5)
    edge = beard_mask(P + (0.004 * fbm(P * 120, 2, seed + 6))[:, None]) * head
    fuzz = ss(0.0, 1.0, edge + 0.15 * strand) * ss(0.0, 0.3, edge)
    cover = np.clip(amt * fuzz * (0.8 + 0.2 * strand), 0, 0.95)
    tone = np.array([0.030, 0.022, 0.018]) * (1 + 0.4 * strand)[:, None]
    C = lerp(C, tone, cover[:, None])
    rough = lerp(rough, 0.8, cover)
    H += cover * (0.0006 + 0.0005 * strand)

    if cfg.get("eyeblack"):
        d = (np.abs((x - 0.034) / 0.016) ** 4 + np.abs((y - (EYE_Y - 0.021) + (x - 0.034) * 0.15) / 0.0045) ** 4) ** 0.25
        eb = (1 - ss(0.85, 1.1, d + 0.08 * pores)) * ss(0.12, 0.13, z) * head
        C = lerp(C, 0.012, eb[:, None] * 0.95)
        rough = lerp(rough, 0.6, eb)

    mask = np.zeros(size * size, bool)
    mask[px] = True
    mask = mask.reshape(size, size)

    def spread(v):
        v = np.asarray(v, "f4")
        out = np.zeros((size * size,) + v.shape[1:], "f4")
        out[px] = v
        return soften(out.reshape((size, size) + v.shape[1:]), mask)

    L = gaussian_filter(spread(ao), 4)
    k = np.clip(0.35 + 0.95 * L, 0, 1)[..., None]
    # light in shadow on skin stays a little warm
    col = spread(C) * k ** np.array([0.9, 1.05, 1.1])
    far = distance_transform_edt(~mask) > 12
    col[far] = src[far]
    Hs = gaussian_filter(spread(H), 0.7)
    gy, gx = np.gradient(Hs, 1.2 / size)
    nrm = norm(np.stack([-gx, gy, np.ones_like(Hs)], -1))
    orm = np.stack([np.ones_like(Hs), gaussian_filter(spread(rough), 1), np.zeros_like(Hs)], -1)
    return {"skin": img(srgb(col)), "skin_orm": img(orm), "skin_normal": img(nrm * 0.5 + 0.5)}
