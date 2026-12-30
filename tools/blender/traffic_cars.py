"""路上 AI 車（小客車、休旅）的尺寸與造型，給 street.py 用（--car ai-<車款>）。
尺寸要和 src/traffic/models.ts 的 MODELS 一致；欄位說明見 street.py 與 street_cars.py。全部是虛構車款，不放任何真實品牌標誌"""
from street_cars import RP, box_, ell

SPECS, CARS = {}, {}


def spec(name, wb, r, track, tyre=.205, paint=0xd8dadc, **shape):
    base = dict(corner=.30, taperFront=.075, taperRear=.055, flare=[.012, .014], bow=[.17, .09], smooth=True, split=.5, tuck=[.045, .065], sill=.19, hoodCrown=.035,
                fenders=[.012, .008], roofPaint='body', bumper=dict(black=False, front=[.24, .50], rear=[.28, .54], depth=.03), interior=dict(color=0x17181a, seat=0x202226, trim=0x3a3d42),
                exhausts=[], plate=dict(front=.42, rear=.80), rim=dict(radius=r - .105, spokes=10, color=0xaeb3b8))
    SPECS['ai-' + name] = dict(id='ai-' + name, wheelBase=wb, wheelRadius=r, track=track, wheelWidth=tyre, paints=[dict(upper=paint, lower=paint)], shape={**base, **shape})


COMMON = dict(antenna=False, fuel=True, handlemat='paint', badge=None, frontplate=True, fin=True, plate='ABC-2087', handlekind='bar', round=.52,
              crease={'crest': .45, 'shoulder': .5, 'low': .4, 'rocker': .6}, chin={'mid': -.03, 'low': -.03, 'rocker': .0}, cut={'mid': -.03, 'low': -.025, 'rocker': .02})

# ── 小型掀背：短車頭、高車頂、往後收的側窗 ──
spec('hatch', 2.55, .305, 1.49, .185, front=2.055, rear=-2.055, halfWidth=.845,
     belt=[[-2.055, .97], [-1.62, 1.0], [-.7, .97], [.3, .94], [.92, .955], [1.4, .90], [1.8, .84], [2.055, .74]],
     roof=[[-1.93, .985], [-1.70, 1.32], [-1.48, 1.425], [-.8, 1.485], [-.2, 1.495], [.10, 1.47], [.28, 1.425], [.94, .955]],
     cabin=[.755, .585], cowl=.94, roofFront=.28, roofRear=-1.62, hatchEnd=-1.93, windows=[[.72, -.14, .22, -.14], [-.23, -1.16, -.23, -1.12]], doors=[.76, -.185, -1.03], plate=dict(front=.40, rear=.80))
CARS['ai-hatch'] = dict(COMMON, hatchlow=.62, quarter=(-1.16, -1.10), pillar=.040,
    lamps=[dict(at=RP([(.440, .640), (.640, .625), (.790, .690), (.800, .775), (.660, .745), (.455, .690)], [.012, .03, .03, .015, .05, .02], 5), depth=.060, frame='black', parts=[('lens', .575, .672, .026), ('lens', .665, .690, .026), ('line', 'drl', [(.450, .652), (.640, .640), (.775, .700)], .010, .35), ('line', 'amber', [(.640, .728), (.780, .758)], .007, .5)])],
    mouths=[dict(at=RP([(-.52, .485), (.52, .485), (.61, .245), (-.61, .245)], [.05, .05, .05, .05], 6), fill='bars', n=5, mat='gloss', depth=.10, frame='gloss', framew=.007, cross=[(.462, .012, 'chrome')]), dict(at=RP([(-.40, .655), (.40, .655), (.42, .630), (-.42, .630)], .010, 4), fill='bars', n=1, depth=.04)],
    tails=[dict(at=RP([(.500, .860), (.780, .850), (.810, .960), (.700, 1.02), (.560, .965)], [.02, .02, .03, .03, .03], 5), depth=.045, back='gloss', parts=[('line', 'tail', [(.520, .945), (.680, .985), (.785, .950), (.765, .872), (.600, .876)], .016, .4), ('fill', 'tail', box_(.600, .915, .740, .945, .008), .5), ('fill', 'amber', box_(.560, .886, .700, .902, .003), .5), ('fill', 'reverse', box_(.708, .886, .752, .902, .003), .5)])],
    texts=[('rear', 'LITO', .034, .905, 'chrome', -.33)], wing=dict(kind='roof', w=1.08, y=1.392, z=-1.73, chord=.20, bend=.03, mat='paint'),
    rearlow=[(-.74, .28), (.74, .28), (.66, .47), (-.66, .47)], marks=[('side', 'gloss', RP([(-1.24, 1.045), (-1.60, 1.055), (-1.50, 1.33), (-1.24, 1.375)], .035, 5), .002)],
    wheel=dict(spokes=5, twin=.14, fork=.1, w0=.018, w1=.014, dish=.08, face=.78, mat='rim', lip='rim', cap='gun'), mirror=dict(w=.088, h=.056))

# ── 三廂房車（計程車共用）：長軸距、滑順的車頂線、短尾 ──
SEDAN = dict(front=2.30, rear=-2.30, halfWidth=.872,
     belt=[[-2.30, .99], [-1.95, 1.045], [-1.2, 1.02], [-.1, .97], [.95, .955], [1.5, .90], [1.95, .83], [2.30, .72]],
     roof=[[-1.80, 1.045], [-1.30, 1.27], [-1.0, 1.36], [-.6, 1.425], [-.1, 1.442], [.18, 1.425], [.36, 1.385], [1.00, .955]],
     cabin=[.775, .575], cowl=1.0, roofFront=.36, roofRear=-1.02, hatchEnd=-1.78, windows=[[.78, -.10, .30, -.10], [-.19, -1.20, -.19, -1.02]], doors=[.82, -.145, -1.03], plate=dict(front=.40, rear=.78))
SEDAN_T = dict(COMMON, pillar=.040, quarter=(-1.20, -1.00),
    lamps=[dict(at=RP([(.420, .628), (.640, .640), (.800, .690), (.840, .762), (.650, .735), (.440, .690)], [.012, .04, .03, .012, .06, .02], 5), depth=.060, frame='black', parts=[('lens', .560, .672, .025), ('lens', .650, .688, .025), ('line', 'drl', [(.435, .642), (.640, .654), (.780, .698), (.820, .748)], .010, .35), ('line', 'amber', [(.620, .720), (.800, .745)], .006, .5)])],
    mouths=[dict(at=RP([(-.54, .520), (.54, .520), (.68, .235), (-.68, .235)], [.06, .06, .06, .06], 6), fill='bars', n=6, mat='gloss', depth=.10, frame='gloss', framew=.007), dict(at=RP([(-.395, .655), (.395, .655), (.405, .632), (-.405, .632)], .008, 4), fill='bars', n=1, depth=.04)],
    tails=[dict(at=RP([(.360, .895), (.800, .870), (.835, .930), (.800, 1.000), (.560, .990), (.365, .960)], [.01, .02, .03, .03, .06, .01], 5), depth=.045, back='gloss', parts=[('line', 'tail', [(.375, .945), (.560, .972), (.790, .982), (.812, .930), (.785, .890)], .014, .4), ('line', 'tail', [(.380, .925), (.600, .945), (.770, .948)], .010, .4), ('fill', 'amber', box_(.560, .903, .770, .920, .004), .5), ('fill', 'reverse', box_(.440, .905, .550, .920, .004), .5)])],
    texts=[('rear', 'ARCA', .034, .925, 'chrome', -.24)], marks=[('rear', 'chrome', box_(-.352, .944, .352, .952, .003), .002)],
    rearlow=[(-.76, .28), (.76, .28), (.68, .45), (-.68, .45)], wheel=dict(spokes=5, twin=.15, fork=.25, w0=.017, w1=.013, dish=.08, face=.78, mat='rim', lip='rim', cap='gun'), chrometrim=True, mirror=dict(w=.092, h=.054))
spec('sedan', 2.70, .32, 1.53, .205, **SEDAN)
CARS['ai-sedan'] = SEDAN_T
spec('taxi', 2.70, .32, 1.53, .205, paint=0xf2b90f, **SEDAN)
CARS['ai-taxi'] = dict(SEDAN_T, texts=[('rear', 'TAXI', .060, .925, 'black', 0)], marks=[], chrometrim=False, taxi=True)

# ── 電動房車：沒有水箱罩、溜背、整片玻璃車頂、隱藏把手 ──
spec('ev', 2.88, .335, 1.58, .235, front=2.34, rear=-2.34, halfWidth=.905, corner=.36, hoodCrown=.045, fenders=[.028, .018], bow=[.22, .12],
     belt=[[-2.34, 1.005], [-1.95, 1.05], [-1.2, 1.02], [-.1, .96], [1.0, .925], [1.6, .85], [2.05, .76], [2.34, .62]],
     roof=[[-1.98, 1.055], [-1.45, 1.23], [-1.0, 1.345], [-.5, 1.42], [0, 1.44], [.30, 1.415], [.50, 1.365], [1.18, .925]],
     cabin=[.795, .575], cowl=1.18, roofFront=.50, roofRear=-.82, hatchEnd=-1.96, windows=[[.92, -.06, .44, -.06], [-.15, -1.30, -.15, -1.10]], doors=[.94, -.105, -1.05], plate=dict(front=.36, rear=.74), rim=dict(radius=.232, spokes=5, color=0x4a4e54))
CARS['ai-ev'] = dict(COMMON, round=.62, end=.50, pillar=.036, roof='gloss', quarter=(-1.30, -1.08), fin=False, crease={'crest': .2, 'shoulder': .2, 'low': .4, 'rocker': .7, 'rail': .3, 'belt': .35},
    lamps=[dict(at=RP([(.480, .610), (.720, .625), (.850, .690), (.840, .725), (.660, .690), (.490, .645)], [.012, .05, .02, .012, .06, .012], 5), depth=.050, back='gloss', parts=[('lens', .610, .650, .018), ('lens', .680, .663, .018), ('lens', .745, .680, .017), ('line', 'drl', [(.495, .620), (.715, .635), (.835, .695)], .008, .3)])],
    mouths=[dict(at=RP([(-.52, .285), (.52, .285), (.46, .215), (-.46, .215)], .025, 5), fill='bars', n=2, mat='gloss', depth=.08), dict(at=RP([(.640, .340), (.780, .360), (.790, .420), (.660, .390)], .016, 4), fill='bars', n=1, depth=.05, pair=True)],
    tails=[dict(at=RP([(.500, .925), (.800, .905), (.850, .960), (.780, 1.010), (.560, .990)], [.015, .02, .03, .03, .04], 5), depth=.045, back='gloss', parts=[('line', 'tail', [(.520, .940), (.620, .978), (.780, .992), (.825, .958), (.790, .922)], .014, .4), ('fill', 'amber', box_(.640, .928, .770, .942, .004), .5), ('fill', 'reverse', box_(.560, .930, .630, .942, .004), .5)])],
    texts=[('rear', 'VOLTA', .032, .955, 'chrome', 0)], wing=dict(kind='lip', w=1.30, y=1.05, z=-2.26, h=.030, chord=.10, bend=.08, mat='gloss'), rearlow=[(-.80, .26), (.80, .26), (.70, .47), (-.70, .47)], handlemat='chrome', handlekind='flap',
    wheel=dict(spokes=5, twin=0, w0=.050, w1=.075, thick=.02, dish=.03, face=.84, mat='rim', lip='rim', cap='rim'), mirror=dict(w=.090, h=.048, round=1))

# ── 跨界休旅：車身墊高、黑色輪拱與下護板 ──
spec('crossover', 2.64, .345, 1.56, .225, front=2.215, rear=-2.215, halfWidth=.900, sill=.245, flare=[.008, .010], tuck=[.03, .075],
     belt=[[-2.215, 1.08], [-1.8, 1.12], [-1.0, 1.09], [0, 1.045], [.95, 1.045], [1.5, 1.005], [1.95, .945], [2.215, .84]],
     roof=[[-2.08, 1.10], [-1.86, 1.42], [-1.62, 1.535], [-1.0, 1.60], [-.3, 1.615], [.10, 1.59], [.30, 1.54], [.98, 1.05]],
     cabin=[.795, .625], cowl=.98, roofFront=.30, roofRear=-1.76, hatchEnd=-2.08, windows=[[.76, -.12, .25, -.12], [-.21, -1.12, -.21, -1.06]], doors=[.80, -.165, -1.03], plate=dict(front=.48, rear=.83), rim=dict(radius=.228, spokes=5, color=0x8d9298))
CUV = dict(COMMON, pillar=.044, hatchlow=.72, quarter=(-1.12, -1.04), arch=(.060, .010, 'black'), archa=(-14, 194), skirt='black',
    chin={'mid': -.025, 'low': -.03, 'rocker': -.01}, cut={'mid': -.02, 'low': -.03, 'rocker': .02})
CARS['ai-crossover'] = dict(CUV, rearlow=[(-.80, .30), (.80, .30), (.74, .52), (-.74, .52)],
    lamps=[dict(at=RP([(.455, .765), (.660, .758), (.825, .800), (.835, .882), (.660, .862), (.470, .828)], [.015, .04, .03, .015, .05, .02], 5), depth=.060, frame='black', parts=[('lens', .590, .806, .028), ('lens', .690, .818, .028), ('line', 'drl', [(.470, .778), (.660, .772), (.808, .812), (.818, .870)], .011, .35), ('line', 'amber', [(.640, .850), (.800, .872)], .006, .5)])],
    mouths=[dict(at=RP([(-.44, .765), (.44, .765), (.56, .520), (.48, .400), (-.48, .400), (-.56, .520)], .035, 6), fill='honey', cell=.022, mat='gloss', depth=.10, frame='chrome', framew=.006), dict(at=RP([(.640, .400), (.790, .430), (.795, .540), (.690, .520)], .02, 4), fill='bars', n=2, depth=.06, pair=True), dict(at=box_(-.42, .285, .42, .345, .014), fill='bars', n=2, depth=.06)],
    tails=[dict(at=RP([(.480, .935), (.820, .915), (.855, .985), (.810, 1.060), (.640, 1.050), (.490, .995)], [.015, .02, .03, .03, .05, .015], 5), depth=.045, back='gloss', parts=[('line', 'tail', [(.500, .980), (.640, 1.032), (.800, 1.042), (.832, .985), (.805, .935)], .016, .4), ('line', 'tail', [(.505, .958), (.660, .998), (.780, 1.004)], .010, .4), ('fill', 'amber', box_(.620, .945, .785, .963, .004), .5), ('fill', 'reverse', box_(.540, .945, .610, .963, .004), .5)])],
    marks=[('side', 'gloss', RP([(-1.20, 1.16), (-1.72, 1.175), (-1.62, 1.42), (-1.20, 1.47)], .04, 5), .002)],
    texts=[('rear', 'ARCA CROSS', .030, .985, 'chrome', -.10)], wing=dict(kind='roof', w=1.14, y=1.502, z=-1.87, chord=.22, bend=.03, mat='paint'),
    wheel=dict(spokes=5, twin=.17, fork=.2, w0=.022, w1=.018, dish=.08, face=.78, mat='rim', lip='rim', cap='gun'), mirror=dict(w=.098, h=.066), rails=True)

# ── 中型休旅：方正、長車頂、車頂架 ──
spec('suv', 2.69, .36, 1.59, .235, front=2.285, rear=-2.285, halfWidth=.915, sill=.26, corner=.24, flare=[.010, .010], tuck=[.03, .065], fenders=[.018, .010], bow=[.13, .06],
     belt=[[-2.285, 1.13], [-1.9, 1.16], [-1.0, 1.13], [0, 1.09], [1.0, 1.085], [1.5, 1.06], [2.0, 1.01], [2.285, .92]],
     roof=[[-2.20, 1.15], [-2.06, 1.47], [-1.90, 1.60], [-1.3, 1.675], [-.4, 1.695], [.10, 1.675], [.34, 1.62], [.98, 1.09]],
     cabin=[.815, .665], cowl=.98, roofFront=.34, roofRear=-1.98, hatchEnd=-2.20, windows=[[.76, -.12, .29, -.12], [-.21, -1.10, -.21, -1.08], [-1.2, -1.75, -1.2, -1.7]], doors=[.80, -.165, -1.04], plate=dict(front=.52, rear=.86), rim=dict(radius=.236, spokes=5, color=0x7d8288))
CARS['ai-suv'] = dict(CUV, round=.42, quarter=(-1.10, -1.06), hatchlow=.74, crease={'crest': .65, 'shoulder': .6, 'low': .55, 'rocker': .7, 'mid': .2}, rearlow=[(-.82, .32), (.82, .32), (.78, .56), (-.78, .56)],
    lamps=[dict(at=RP([(.500, .860), (.820, .872), (.850, .960), (.700, .952), (.510, .938)], [.012, .02, .02, .04, .015], 5), depth=.060, frame='black', parts=[('lens', .590, .902, .028), ('lens', .690, .908, .028), ('line', 'drl', [(.515, .872), (.660, .876), (.808, .884), (.830, .948)], .012, .35), ('line', 'amber', [(.640, .940), (.810, .950)], .006, .5)]), dict(at=box_(.640, .500, .770, .560, .016), depth=.05, back='black', cover=False, parts=[('lens', .705, .530, .020)])],
    mouths=[dict(at=RP([(-.48, .950), (.48, .950), (.485, .790), (.44, .690), (-.44, .690), (-.485, .790)], .024, 5), fill='bars', n=5, mat='gloss', depth=.09, frame='chrome', framew=.007), dict(at=RP([(-.52, .610), (.52, .610), (.46, .400), (-.46, .400)], .03, 5), fill='honey', cell=.022, depth=.10)],
    tails=[dict(at=RP([(.560, .955), (.865, .945), (.870, 1.120), (.800, 1.135), (.780, 1.040), (.570, 1.030)], [.015, .02, .02, .02, .03, .015], 5), depth=.045, back='gloss', parts=[('line', 'tail', [(.580, 1.010), (.800, 1.018), (.822, 1.115)], .018, .4), ('line', 'tail', [(.580, .990), (.820, .992)], .009, .4), ('fill', 'amber', box_(.680, .960, .850, .978, .004), .5), ('fill', 'reverse', box_(.580, .960, .670, .978, .004), .5)])],
    marks=[('side', 'gloss', RP([(-1.19, 1.195), (-1.90, 1.215), (-1.84, 1.50), (-1.19, 1.545)], .04, 5), .002)],
    texts=[('rear', 'TERRA', .038, .990, 'chrome', 0)], wing=dict(kind='roof', w=1.22, y=1.575, z=-2.06, chord=.20, bend=.02, mat='paint'),
    wheel=dict(spokes=6, w0=.030, w1=.036, dish=.08, face=.78, mat='rim', lip='rim', cap='gun'), mirror=dict(w=.104, h=.074), rails=True)


def extra(st, m, b):
    """車頂架與計程車頂燈"""
    out = []; X = b.skin; T = st.T
    if T.get('rails'):
        for s in (1, -1):
            zs = [st.RF - .30 + (st.RR + .35 - st.RF) * i / 14 for i in range(15)]
            x = lambda z: s * (st.RAIL_X(z) - .055)
            out.append(st.shade(st.tube('roof_rail', [(x(z), X.top(x(z), z) + (.034 if 0 < i < 14 else -.004), z) for i, z in enumerate(zs)], .011, m.gloss, n=8)))
    if T.get('taxi'):
        z = -.02; y = X.top(0, z)
        out += [st.box('taxi_base', (.52, .03, .20), (0, y + .012, z), m.black, r=.01), st.box('taxi_sign', (.48, .13, .17), (0, y + .09, z), m.plate, r=.03)]
        for k in (1, -1):
            t = st.text('taxi_text', 'TAXI', .085, m.red, .0006); t.data.transform((st.Matrix.Rotation(st.math.pi, 4, 'Z') if k > 0 else st.Matrix.Identity(4)) @ st.facing()); t.location = st.G((0, y + .09, z + k * .0865)); out.append(t)
    return out


for c in CARS.values(): c['extra'] = extra
