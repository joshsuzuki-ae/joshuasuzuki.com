"""The three body builds and how each is dressed.

`form` gives measurements in metres on the shared 1.88 m skeleton (see
shape.TY, shape.LY, shape.AY): torso half width, front and back depth; leg
half width and half depth from ankle to upper thigh; arm girth gain from
shoulder to wrist. `bulk` widens the silhouette round the same bones."""


def face(race, brow=0.5, slit=0.25):
    e = f"expression/units/{race}/"
    return {e + "eyebrows-left-down": brow, e + "eyebrows-right-down": brow,
            e + "eye-left-slit": slit, e + "eye-right-slit": slit, e + "mouth-compression": 0.4}


ATHLETE = {"macrodetails/universal-male-young-maxmuscle-averageweight": 1.0,
           "macrodetails/proportions/male-young-maxmuscle-averageweight-idealproportions": 1.0,
           "arms/{s}-upperarm-muscle-incr": 0.8, "arms/{s}-lowerarm-muscle-incr": 0.7,
           "legs/{s}-lowerleg-muscle-incr": 0.8, "legs/{s}-upperleg-muscle-incr": 0.6,
           "hands/{s}-hand-fingers-distance-decr": 0.6}

LEG_W = [0.037, 0.045, 0.060, 0.064, 0.062, 0.076, 0.092, 0.100]
LEG_D = [0.046, 0.052, 0.066, 0.070, 0.070, 0.084, 0.100, 0.108]


def legs(k):
    return ([a * b for a, b in zip(LEG_W, k)], [a * b for a, b in zip(LEG_D, k)])


BUILDS = {
    "quarterback": dict(
        scale=1.01, skin=("young_caucasian_male", "middleage_caucasian_male", 0.3), tone="#c29276", tint=(0.93, 0.86, 0.80),
        targets={"macrodetails/caucasian-male-young": 1.0, **ATHLETE, "neck/measure-neck-circ-incr": 0.5,
                 **face("caucasian"), "chin/chin-width-incr": 0.6, "chin/chin-bones-incr": 0.5, "head/head-square": 0.4,
                 "cheek/{s}-cheek-bones-incr": 0.4, "nose/nose-hump-incr": 0.3, "eyebrows/eyebrows-trans-forward": 0.5,
                 "mouth/mouth-scale-horiz-incr": 0.2},
        form=dict(torso=([0.190, 0.180, 0.170, 0.168, 0.176, 0.190], [0.125, 0.132, 0.136, 0.138, 0.142, 0.150],
                         [-0.095, -0.100, -0.090, -0.088, -0.094, -0.106]),
                  leg=legs([1, 1, 1.03, 1.03, 1, 1.02, 1.02, 1.0]), arm=[1.05, 1.08, 1.08, 1.05, 1.1, 1.12, 1.1]),
        brow="eyebrow009", beard=0.4, seed=3,
        pad=0.95, mask="open", sleeves={"l": 2.0, "r": 0.0}, gloves=[],
        dress=["wristband", "tape_r", "towel_front", "flak"], cleat="#202124", glove="#e9e9e6"),
    "receiver": dict(
        scale=0.98, skin=("young_african_male", "middleage_african_male", 0.25), tone="#6e4a36", tint=(1.05, 1.0, 0.97),
        targets={"macrodetails/african-male-young": 1.0, **ATHLETE, **face("african", 0.4, 0.3),
                 "head/head-oval": 0.3, "chin/chin-prominent-incr": 0.4, "chin/chin-width-incr": 0.3,
                 "cheek/{s}-cheek-bones-incr": 0.6, "cheek/{s}-cheek-inner-decr": 0.4, "neck/measure-neck-circ-incr": 0.3},
        form=dict(torso=([0.186, 0.174, 0.162, 0.160, 0.170, 0.188], [0.122, 0.128, 0.130, 0.132, 0.138, 0.148],
                         [-0.098, -0.102, -0.088, -0.085, -0.092, -0.105]),
                  leg=legs([0.97, 0.97, 1.0, 1.0, 0.97, 0.99, 1.0, 0.98]), arm=[1.0, 1.04, 1.04, 1.0, 1.06, 1.08, 1.05]),
        brow="eyebrow001", beard=0.35, eyeblack=True, seed=8,
        pad=1.0, mask="skill", sleeves={"l": 0.0, "r": 2.0}, gloves=["l", "r"],
        dress=["towel_hip"], cleat="#e9e9e6", glove="#e9e9e6"),
    "lineman": dict(
        scale=1.05, skin=("mindfront_aksel_skin", "middleage_caucasian_male", 0.3), tone="#c09078", tint=(0.95, 0.86, 0.80),
        targets={"macrodetails/caucasian-male-young": 0.7, "macrodetails/asian-male-young": 0.3,
                 "macrodetails/universal-male-young-maxmuscle-maxweight": 0.7,
                 "macrodetails/universal-male-young-maxmuscle-averageweight": 0.3,
                 "arms/{s}-upperarm-muscle-incr": 1.0, "arms/{s}-upperarm-fat-incr": 0.6,
                 "arms/{s}-lowerarm-muscle-incr": 1.0, "arms/{s}-lowerarm-fat-incr": 0.7,
                 "hands/measure-wrist-circ-incr": 0.8, "hands/{s}-hand-fingers-diameter-incr": 0.8,
                 "hands/{s}-hand-fingers-distance-decr": 0.5,
                 "legs/{s}-lowerleg-muscle-incr": 0.8, "legs/{s}-upperleg-muscle-incr": 0.6,
                 "neck/measure-neck-circ-incr": 1.0, "neck/neck-double-incr": 0.5, "neck/neck-scale-horiz-incr": 0.4,
                 **face("caucasian"), "head/head-fat-incr": 0.6, "head/head-rectangular": 0.4, "chin/chin-width-incr": 0.8,
                 "cheek/{s}-cheek-volume-incr": 0.6, "nose/nose-volume-incr": 0.5, "nose/nose-hump-incr": 0.4},
        form=dict(torso=([0.222, 0.220, 0.220, 0.222, 0.224, 0.228], [0.160, 0.180, 0.200, 0.206, 0.204, 0.200],
                         [-0.125, -0.135, -0.128, -0.128, -0.136, -0.150]),
                  square=0.07, leg=legs([1.22, 1.28, 1.30, 1.32, 1.32, 1.32, 1.30, 1.28]),
                  arm=[1.15, 1.2, 1.2, 1.12, 1.18, 1.2, 1.12]),
        bulk=(0.022, 0.014), brow="eyebrow010", beard=0.8, seed=5,
        heavy=True, splay=0.13, pad=1.12, mask="line", sleeves={"l": 0.0, "r": 0.0}, gloves=["l", "r"],
        dress=["spats", "hightop", "tape_r", "tape_l"], cleat="#1c1c1e", glove="#1c1c1e"),
}
