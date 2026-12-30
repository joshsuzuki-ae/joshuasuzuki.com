"""Signal processing and loudness helpers for the First Person sound bank."""
import subprocess
from fractions import Fraction

import numpy as np
from scipy import ndimage, signal


def load(path, sr, start=None, dur=None):
    """Decode any file ffmpeg reads to mono float64."""
    cmd = ["ffmpeg", "-v", "error"]
    if start is not None:
        cmd += ["-ss", f"{start:.4f}"]
    cmd += ["-i", path]
    if dur is not None:
        cmd += ["-t", f"{dur:.4f}"]
    cmd += ["-ac", "1", "-ar", str(sr), "-f", "f32le", "-"]
    raw = subprocess.run(cmd, check=True, capture_output=True).stdout
    return np.frombuffer(raw, dtype=np.float32).astype(np.float64)


def db(x):
    return 20 * np.log10(np.maximum(x, 1e-12))


def undb(d):
    return 10 ** (d / 20)


def rms(x):
    return float(np.sqrt(np.mean(np.square(x)) + 1e-20))


def nrms(x):
    return x / rms(x)


def npk(x):
    return x / (np.max(np.abs(x)) + 1e-12)


def hp(x, sr, f, order=2):
    return signal.sosfilt(signal.butter(order, f, "highpass", fs=sr, output="sos"), x)


def lp(x, sr, f, order=2):
    f = min(f, sr * 0.47)
    return signal.sosfilt(signal.butter(order, f, "lowpass", fs=sr, output="sos"), x)


def bp(x, sr, lo, hi, order=2):
    hi = min(hi, sr * 0.47)
    return signal.sosfilt(signal.butter(order, [lo, hi], "bandpass", fs=sr, output="sos"), x)


def eq(x, sr, f0, gain, q=1.0):
    """Peaking EQ (RBJ)."""
    a = 10 ** (gain / 40)
    w = 2 * np.pi * f0 / sr
    al = np.sin(w) / (2 * q)
    b = [1 + al * a, -2 * np.cos(w), 1 - al * a]
    d = [1 + al / a, -2 * np.cos(w), 1 - al / a]
    return signal.lfilter(b, d, x)


def shelf(x, sr, f0, gain, kind="low"):
    """Shelving EQ (RBJ, slope 1)."""
    a = 10 ** (gain / 40)
    w = 2 * np.pi * f0 / sr
    c, s = np.cos(w), np.sin(w)
    al = s / 2 * np.sqrt(2)
    k = 2 * np.sqrt(a) * al
    if kind == "low":
        b = [a * ((a + 1) - (a - 1) * c + k), 2 * a * ((a - 1) - (a + 1) * c), a * ((a + 1) - (a - 1) * c - k)]
        d = [(a + 1) + (a - 1) * c + k, -2 * ((a - 1) + (a + 1) * c), (a + 1) + (a - 1) * c - k]
    else:
        b = [a * ((a + 1) + (a - 1) * c + k), -2 * a * ((a - 1) + (a + 1) * c), a * ((a + 1) + (a - 1) * c - k)]
        d = [(a + 1) - (a - 1) * c + k, 2 * ((a - 1) - (a + 1) * c), (a + 1) - (a - 1) * c - k]
    return signal.lfilter(b, d, x)


def fade(x, sr, fin=0.002, fout=0.03):
    x = np.array(x, dtype=np.float64)
    i = min(len(x), int(fin * sr))
    o = min(len(x), int(fout * sr))
    if i > 1:
        x[:i] *= 0.5 - 0.5 * np.cos(np.linspace(0, np.pi, i))
    if o > 1:
        x[-o:] *= (0.5 + 0.5 * np.cos(np.linspace(0, np.pi, o))) ** 1.5
    return x


def fit(x, n):
    return x[:n] if len(x) >= n else np.concatenate([x, np.zeros(n - len(x))])


def rate(x, r):
    """Tape-style speed change: r > 1 is faster and higher."""
    if abs(r - 1) < 1e-4:
        return x
    fr = Fraction(1 / r).limit_denominator(200)
    return signal.resample_poly(x, fr.numerator, fr.denominator)


def glide(x, r0, r1, n=None):
    """Speed change that moves from r0 to r1 over the clip."""
    if n is None:
        n = int(len(x) / ((r0 + r1) / 2))
    r = np.linspace(r0, r1, n)
    pos = np.concatenate([[0], np.cumsum(r[:-1])])
    pos = pos[pos < len(x) - 1]
    return np.interp(pos, np.arange(len(x)), x)


def mix(n, sr, layers):
    """layers: (array, at_seconds, gain_db)."""
    out = np.zeros(n)
    for x, at, g in layers:
        i = int(round(at * sr))
        if i < 0:
            x, i = x[-i:], 0
        j = min(n, i + len(x))
        if j > i:
            out[i:j] += x[: j - i] * undb(g)
    return out


def env(x, sr, win=0.005):
    n = max(1, int(win * sr))
    return np.sqrt(np.maximum(ndimage.uniform_filter1d(x * x, n), 0))


def decay(x, sr, hold, tau):
    """Shorten a tail (removes room sound) with an exponential release."""
    t = np.arange(len(x)) / sr
    return x * np.exp(-np.maximum(0, t - hold) / tau)


def harmonics(x, sr, split=220, drive=4.0, amount=0.3):
    """Add upper harmonics of the low band so weight survives small speakers."""
    low = lp(x, sr, split, 4)
    pk = np.max(np.abs(low)) + 1e-12
    h = np.tanh(drive * low / pk)
    h = hp(h + 0.3 * np.abs(h), sr, split * 1.3, 4)
    h = lp(h, sr, 2500, 2)
    return x + amount * h * (rms(x) / rms(h))


# ---------- loudness (ITU-R BS.1770) ----------

def kweight(x, sr):
    G, Q, fc = 3.99984385397, 0.7071752369554193, 1681.9744509555319
    A = 10 ** (G / 40)
    w = 2 * np.pi * fc / sr
    al = np.sin(w) / (2 * Q)
    c = np.cos(w)
    k = 2 * np.sqrt(A) * al
    b = [A * ((A + 1) + (A - 1) * c + k), -2 * A * ((A - 1) + (A + 1) * c), A * ((A + 1) + (A - 1) * c - k)]
    a = [(A + 1) - (A - 1) * c + k, 2 * ((A - 1) - (A + 1) * c), (A + 1) - (A - 1) * c - k]
    y = signal.lfilter(b, a, x)
    Q, fc = 0.5003270373253953, 38.13547087613982
    w = 2 * np.pi * fc / sr
    al = np.sin(w) / (2 * Q)
    c = np.cos(w)
    return signal.lfilter([(1 + c) / 2, -(1 + c), (1 + c) / 2], [1 + al, -2 * c, 1 - al], y)


def _lufs(p):
    return -0.691 + 10 * np.log10(np.maximum(p, 1e-12))


def max_loudness(x, sr, win=0.4):
    """Max K-weighted loudness over a sliding window, padded with silence."""
    n = int(win * sr)
    k = kweight(np.concatenate([x, np.zeros(n)]), sr)
    c = np.concatenate([[0], np.cumsum(k * k)])
    p = (c[n:] - c[:-n]) / n
    return float(_lufs(p.max()))


def integrated(x, sr):
    k = kweight(x, sr)
    n, hop = int(0.4 * sr), int(0.1 * sr)
    p = np.array([np.mean(k[i:i + n] ** 2) for i in range(0, len(k) - n + 1, hop)])
    p = p[_lufs(p) > -70]
    p = p[_lufs(p) > _lufs(p.mean()) - 10]
    return float(_lufs(p.mean()))


def true_peak(x):
    return float(db(np.max(np.abs(signal.resample_poly(x, 4, 1)))))


def hp_loss(x, sr, f=250):
    """Loudness lost through a 250 Hz high-pass (laptop speaker proxy)."""
    return max_loudness(x, sr) - max_loudness(hp(x, sr, f, 4), sr)


def centroid(x, sr):
    s = np.abs(np.fft.rfft(x)) ** 2
    f = np.fft.rfftfreq(len(x), 1 / sr)
    return float(np.sum(s * f) / (np.sum(s) + 1e-20))


# ---------- dynamics ----------

def compress(x, sr, thresh=-18, ratio=3, attack=0.004, release=0.08):
    """Feed-forward compressor on a 1 ms grid; x is peak-normalised."""
    x = npk(x)
    hop = max(1, sr // 1000)
    m = int(np.ceil(len(x) / hop))
    blocks = np.abs(fit(x, m * hop)).reshape(m, hop).max(axis=1)
    a, r = np.exp(-0.001 / attack), np.exp(-0.001 / release)
    e = np.empty(m)
    lv = 0.0
    for i, v in enumerate(blocks):
        c = a if v > lv else r
        lv = c * lv + (1 - c) * v
        e[i] = lv
    over = np.maximum(0, db(e) - thresh)
    g = undb(-over * (1 - 1 / ratio))
    return x * np.interp(np.arange(len(x)), np.arange(m) * hop + hop / 2, g)


def limit(x, sr, ceiling_db=-3.0, look=0.0015, release=0.04):
    """Look-ahead true-peak limiter."""
    ceil = undb(ceiling_db)
    up = np.abs(signal.resample_poly(x, 4, 1))[: 4 * len(x)].reshape(-1, 4).max(axis=1)
    need = np.minimum(1, ceil / np.maximum(up, 1e-12))
    if need.min() >= 1:
        return x
    w = max(3, int(look * sr)) | 1
    g = ndimage.minimum_filter1d(need, 2 * w + 1)
    # release smoothing on a coarse grid
    hop = max(1, sr // 2000)
    m = int(np.ceil(len(g) / hop))
    gb = np.concatenate([g, np.ones(m * hop - len(g))]).reshape(m, hop).min(axis=1)
    r = np.exp(-hop / (release * sr))
    out = np.empty(m)
    lv = 1.0
    for i, v in enumerate(gb):
        lv = v if v < lv else r * lv + (1 - r) * v
        out[i] = lv
    gs = np.minimum(g, np.repeat(out, hop)[: len(g)])
    gs = ndimage.minimum_filter1d(gs, w)
    gs = ndimage.uniform_filter1d(gs, w)
    return x * np.minimum(gs, 1)


def normalize(x, sr, target, measure=max_loudness, ceiling=-3.0, max_gr=6.0, clip=True):
    """Gain to target loudness. Peaks over the ceiling go through a soft clipper
    (transients) or a look-ahead limiter. Returns (y, gain reduction dB)."""
    g = target - measure(x, sr)
    over = true_peak(x) + g - ceiling
    if over <= 0:
        return x * undb(g), 0.0
    if clip:
        base = npk(x) * undb(ceiling)
        drive = min(over, max_gr)
        for _ in range(5):
            z = softclip(base, drive) * undb(ceiling)
            z = z * undb(ceiling - true_peak(z))
            err = target - measure(z, sr)
            if abs(err) < 0.2 or (err > 0 and drive >= max_gr):
                break
            drive = float(np.clip(drive + err * 1.3, 0, max_gr))
        if err < 0:
            z = z * undb(err)
        return z, drive
    base = x * undb(g - max(0, over - max_gr))
    gr = min(over, max_gr)
    z = limit(base, sr, ceiling)
    for _ in range(5):
        err = target - measure(z, sr)
        if err < 0.15 or gr >= max_gr:
            break
        step = min(err, max_gr - gr)
        base = base * undb(step)
        gr += step
        z = limit(base, sr, ceiling)
    return z, gr


def balance(x, sr, max_loss=5.0, max_cut=16, min_loss=0.0, max_boost=8):
    """Move the low shelf until a 250 Hz high-pass costs between min_loss and max_loss dB."""
    y, g = x, 0.0
    while hp_loss(y, sr) > max_loss and g > -max_cut:
        g -= 1.5
        y = shelf(x, sr, 220, g)
    if g == 0:
        while hp_loss(y, sr) < min_loss and g < max_boost:
            g += 1.5
            y = shelf(x, sr, 180, g)
    return y


def softclip(x, drive_db):
    """Oversampled soft clipper with a knee; output stays within +-1."""
    up = signal.resample_poly(npk(x), 4, 1) * undb(drive_db)
    k = 0.6
    a = np.abs(up)
    y = np.where(a < k, a, k + (1 - k) * np.tanh((a - k) / (1 - k)))
    return signal.resample_poly(np.sign(up) * y, 1, 4)[: len(x)]


def sustain(x, sr, amount, max_boost=12.0):
    """Lift the body that follows a transient (envelope compression)."""
    e = env(x, sr, 0.006)
    e = ndimage.maximum_filter1d(e, int(0.004 * sr))
    rel = np.maximum(e / (e.max() + 1e-12), 1e-4)
    g = np.minimum(rel ** -amount, undb(max_boost))
    g = 1 + (g - 1) * np.clip((db(rel) + 50) / 15, 0, 1)  # leave the noise floor alone
    return x * ndimage.uniform_filter1d(g, int(0.004 * sr))


def densify(x, sr, target, ceiling=-3.0, allow=3.0, strength=1.0):
    """Thicken a short impact only as far as needed to near the target loudness."""
    x = npk(x)
    plr = lambda y: true_peak(y) - max_loudness(y, sr)
    goal = ceiling - target + allow
    if plr(x) <= goal:
        return x
    for step in range(1, 6):
        s = step / 5 * strength
        y = sustain(x, sr, 0.6 * s, 12 * s)
        if plr(y) <= goal:
            break
    return y


# ---------- space ----------

def bowl_ir(sr, t60=2.0, seed=7, predelay=0.035):
    rng = np.random.default_rng(seed)
    n = int(sr * t60)
    t = np.arange(n) / sr
    noise = rng.standard_normal(n)
    low = lp(noise, sr, 700) * 10 ** (-3 * t / t60)
    mid = bp(noise, sr, 700, 3000) * 10 ** (-3 * t / (t60 * 0.8))
    high = hp(noise, sr, 3000) * 10 ** (-3 * t / (t60 * 0.4)) * 0.6
    ir = (low + mid + high) * np.minimum(1, t / 0.06)
    for d, g in [(0.09, 6), (0.17, 4), (0.26, 3)]:
        ir[int(d * sr): int(d * sr) + int(0.01 * sr)] *= g / 2
    ir = np.concatenate([np.zeros(int(predelay * sr)), ir])
    return ir / np.sqrt(np.sum(ir ** 2))


def verb(x, sr, wet=0.3, t60=2.0, tail=True, seed=7):
    r = signal.fftconvolve(x, bowl_ir(sr, t60, seed))
    if not tail:
        r = r[: len(x)]
    d = fit(x, len(r))
    r = r * (rms(x) / rms(r[: len(x)]))
    return (1 - wet) * d + wet * r


def verb_loop(x, sr, wet=0.3, t60=2.0, seed=7):
    """Circular convolution so a loop stays seamless."""
    n = len(x)
    ir = fit(bowl_ir(sr, t60, seed), n)
    r = np.fft.irfft(np.fft.rfft(x) * np.fft.rfft(ir), n)
    return (1 - wet) * x + wet * r * (rms(x) / rms(r))


def loopify(x, sr, xfade=2.0):
    n = int(xfade * sr)
    body = x[: len(x) - n].copy()
    t = np.linspace(0, np.pi / 2, n)
    body[:n] = body[:n] * np.sin(t) + x[len(x) - n:] * np.cos(t)
    return body


def circ(fn, x, sr, pad=1.0):
    """Run a filter circularly over a loop."""
    p = min(len(x), int(pad * sr))
    return fn(np.concatenate([x[-p:], x]))[p:]


def level(x, sr, win=1.5, amount=0.7, circular=False):
    """Slow gain riding to even out a bed."""
    n = int(win * sr)
    mode = "wrap" if circular else "nearest"
    e = np.sqrt(np.maximum(ndimage.uniform_filter1d(x * x, n, mode=mode), 1e-12))
    g = (np.median(e) / e) ** amount
    return x * np.clip(g, 0.4, 2.5)
