# Kinematics of the authored gaits

The running cycles, starts and cuts in `assets/locomotion.bin` are synthesized by `tools/gait.mjs` and `tools/author.mjs` from the numbers in `tools/params.mjs`. `node tools/kinematics.mjs [lib.bin]` measures any baked library the same way. Sources are cited by link only; full citations follow from each link.

Thigh and trunk angles are from vertical, positive forward. Knee and elbow flexion is 0° when straight. Lengths are for the unscaled rig, 2.06 yd (1.88 m) tall.

One synthesizer poses the body over a path and a list of footfalls. On the ground the ball of the foot stays fixed and the heel rolls about it. Foot placement and hip height are solved so that the knee has the wanted flexion at touchdown and toe-off. In the swing, thigh and knee angles pass through a recovery pose and a peak-drive pose.

## Fast running

From 7.2 yd/s up, cadence and contact time follow the lines fitted in [C20], with `v` in m/s:

- steps/s = 0.30v + 1.78
- contact (s) = 0.23 − 0.013v, taken 5% shorter, toward the [C22] model
- flight = 1/cadence − contact

The slower cycles (2.6, 3.8, 5.8 yd/s) extend the same trends by hand.

`sprint`, 9.2 yd/s (8.4 m/s):

| Measure | Authored | Published | Source | Earlier stretched capture (8.8 yd/s) |
|---|---|---|---|---|
| Cadence (steps/s) | 4.30 | 4.30 | [C20] | 3.70 |
| Step length (m) | 1.96 | 1.98 | [C20] | 2.17 |
| Ground contact (s) | 0.115 | 0.121 | [C20] | 0.120 |
| Flight (s) | 0.118 | 0.112 | [C20] | 0.150 |
| Thigh at touchdown | 34° | 35° | [C20s] | 30° |
| Thigh peak | 64° | 60–70° | [C20s] [H18] | 71° |
| Thigh furthest back | −25° | −29° to −34° | [C20s] | −58° |
| Knee at touchdown / mid-stance / toe-off | 23° / 53° / 19° | 22–28° / 45–47° / 20–25° | [O18] [H18] [N98] | 28° / 57° / 12° |
| Knee at peak flexion | 134° | 130–140° | [N98] [M21] | 144° |
| Knee at peak thigh lift | 93° | 95° | [M21] | 111° |
| Foot ahead of / behind the pelvis (cm) | 41 / 50 | 45 / 56 | [G22] | 29 / 55 |
| Vertical travel of the pelvis (cm) | 5.5 | 5–6 | [Me92] [K97] | 6.1 |
| Trunk lean | 10° | 6–11° | [H18] [K97] [G22] | 17° |
| Pelvis rotation range | 15° | 14° | [Ot21] | 20° |
| Shoulder swing range | 122° | 104 ± 9° | [K97] | 117° |
| Elbow range | 51° | 70 ± 13° | [K97] | 29° |

The rig's legs bend a little more than published at mid-stance and extend a little less behind. The arm swing is centered and about two standard deviations wider than published, a deliberate exaggeration so the drive reads at game distance; elite sprinters reach further forward. The elbow range is also narrow.

Across the fast cycles: `run_fast` 7.2 yd/s at 3.76 steps/s, `sprint8` 8.2 at 4.03, `sprint` 9.2 at 4.30, `sprint10` 10.2 at 4.58.

## Acceleration

The drive cycles and the first steps of the starts follow the quicker cadence of team-sport players [SM17] and professional footballers [G22] (4.3–4.7 steps/s, contact 0.15–0.18 s, flight 0.04–0.07 s). [Sa24] measured 3.9–4.2 steps/s and contacts of 0.15–0.20 s. Trunk lean eases from about 50° toward 25° [SM17] [H18], and knee flexion at touchdown from about 65° [SM17].

| | Cadence | Contact (s) | Trunk lean | Knee at touchdown |
|---|---|---|---|---|
| Drive, 5.2 yd/s | 4.3 | 0.168 | 45° | 59° |
| Drive, 6.8 yd/s | 4.3 | 0.140 | 37° | 48° |
| Drive, 8.4 yd/s | 4.3 | 0.120 | 26° | 37° |
| `start_wr`, steps 1–3 | 4.3–4.6 | 0.17, 0.13, 0.12 | 46°, 40°, 30° | 76°, 60°, 48° |
| Published, steps 1–3 [SM17] | 4.5–4.7 | 0.18, 0.16, 0.15 | 49°, 44°, 41° | 65°, 58°, 56° |

The starts accelerate at 7–7.5 yd/s² to keep up with the game's simulation, faster than measured athletes [Sa24] [H18], so later contacts are shortened to keep the stride inside leg reach.

## Cuts

Each cut brakes on the inside foot and plants the outside foot wide. The hips lead the turn, and have opened by 12°, 34° and 51° at touchdown for 45°, 90° and 135° [K26] [Ds], with the trunk 3–8° behind. By toe-off the body has nearly finished turning. The slow change-of-direction dataset [Ni], jogged at about 2 m/s, shows the same pattern; it was consulted for shape only.

Lab cuts begin near 5 yd/s, so the slow variants sit closest to them.

The hips sink through the braking step, bottom out on the plant and rise during the push out. The hip drop column runs from the mean pelvis height at the start of the clip to its lowest point; the published figure is the drop of the center of mass after a 20 m approach [F20].

| Plant step | Entry (yd/s) | Contact (s) | Foot to the side (cm) | Knee touchdown / peak | Hip drop (cm) |
|---|---|---|---|---|---|
| `cut45_slow` | 6.0 | 0.18 | 32 | 41° / 66° | 9 |
| `cut45` | 9.2 | 0.15 | 33 | 38° / 63° | 9 |
| Published 45° [Dj] [F20] | about 5.7 | 0.20 | – | 27° / 56° | 20 |
| `cut90_slow` | 5.2 | 0.28 | 42 | 37° / 79° | 17 |
| `cut90` | 8.4 | 0.22 | 43 | 42° / 79° | 16 |
| Published 90° [Dj] [Ds] [F20] | about 4.9 | 0.30 | 31 | 24° / 64° | 29 |
| `cut135` | 7.0 | 0.28 | 44 | 51° / 88° | 21 |
| Published 135° [Ha22] [F20] | – | 0.47 | – | – / about 63° | 32 |

Where the cuts depart from the lab: contacts are shorter at game speed and in the 135° cut, the stance is wider, the knee is bent further, and the body leans forward and into the turn. The earlier, shallower cuts bent the knee closer to the lab figures but dropped the hips only 5–12 cm, much less than [F20] measured. The deeper sink was chosen so the weight of the cut reads in play. Studies disagree on the direction of trunk lean, so that choice is for readability too. Real athletes brake over several steps [F20]; the runtime enters a cut late in the approach, so braking is compressed into the last one or two.

## Sources

- [C20], [C20s]: Biology Open, 2020, and its supplement
- [C22]: Applied Sciences, 2022
- [H18]: International Journal of Sports Physiology and Performance, 2018
- [G22]: ISBS proceedings, 2022
- [M21]: 2021 study of sprint kinematics from video
- [O18]: 2018 study of joint angles in sprinting
- [N98]: Gait & Posture, 1998
- [Me92]: Sports Medicine, 1992
- [Ot21]: ISBS proceedings, 2021
- [K97]: thesis, University of Manitoba
- [Sa24]: Journal of Functional Morphology and Kinesiology, 2024
- [SM17]: 2017 study of early acceleration in team-sport athletes
- [Dj]: Journal of Sports Sciences, 2021
- [Ds]: Sports Medicine, 2021
- [Ha22]: 2022 review of deceleration
- [F20]: 2020 study of approach distance and cut angle
- [K26]: 2026 sensor study of cuts on turf
- [Ni]: open dataset of change-of-direction motion capture on Zenodo, 2022 (CC BY 4.0, https://creativecommons.org/licenses/by/4.0/), described in https://doi.org/10.7717/peerj.14852; no samples from it are included here

[C20]: https://pmc.ncbi.nlm.nih.gov/articles/PMC7595692/
[C20s]: https://pmc-oa-opendata.s3.amazonaws.com/PMC7595692.1/biolopen-9-053546-s1.pdf
[C22]: https://doi.org/10.3390/app12168289
[H18]: https://doi.org/10.1123/ijspp.2016-0812
[G22]: https://commons.nmu.edu/isbs/vol40/iss1/53
[M21]: https://pmc.ncbi.nlm.nih.gov/articles/PMC8008308/
[O18]: https://pmc.ncbi.nlm.nih.gov/articles/PMC6006540/
[N98]: https://doi.org/10.1016/S0966-6362%2897%2900038-6
[Me92]: https://doi.org/10.2165/00007256-199213060-00002
[Ot21]: https://commons.nmu.edu/isbs/vol39/iss1/70
[K97]: https://hdl.handle.net/1993/1215
[Sa24]: https://doi.org/10.3390/jfmk9040263
[SM17]: https://pmc.ncbi.nlm.nih.gov/articles/PMC5358026/
[Dj]: https://doi.org/10.1080/02640414.2021.1948258
[Ds]: https://pmc.ncbi.nlm.nih.gov/articles/PMC8363537/
[Ha22]: https://pmc.ncbi.nlm.nih.gov/articles/PMC9474351/
[F20]: https://pmc.ncbi.nlm.nih.gov/articles/PMC7739774/
[K26]: https://pmc.ncbi.nlm.nih.gov/articles/PMC12968200/
[Ni]: https://doi.org/10.5281/zenodo.6949012
