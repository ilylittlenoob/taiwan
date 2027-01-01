"""每台一般車款的造型。座標是正面投影（公尺）：x 正為駕駛側、y 離地高度；側面用 (z, y)、俯視用 (x, z)。欄位說明見 street.py"""
from kit import round_poly
import street_extra

RP = round_poly
box_ = lambda x0, y0, x1, y1, r=.012: RP([(x0, y0), (x1, y0), (x1, y1), (x0, y1)], r, 4)

CARS = {}

# 80 年代的輕量後驅掀背：升降頭燈、上下分色、黑色大保險桿
CARS['kaze86'] = dict(
    two=True, bow=(.07, .012), round=.42, end=.80, chin={'mid': -.035, 'low': -.05, 'rocker': -.02}, cut={'mid': -.03, 'low': -.04},
    poplamp='square', handlekind='flap', handlemat='black', plate='KAZE·86', frontplate=True,
    mouths=[dict(at=box_(-.30, .528, .30, .582, .008), fill='bars', n=3, mat='black', depth=.05), dict(at=box_(-.40, .235, .40, .315, .012), fill='honey', depth=.10)],
    lamps=[dict(at=box_(.44, .405, .66, .468, .008), depth=.035, parts=[('fill', 'amber', box_(.446, .411, .654, .462, .005), .25), ('ribs', 'silver', box_(.446, .411, .654, .462, .005), .010)], cover=False)],
    tails=[dict(at=box_(-.735, .672, .735, .805, .012), pair=False, depth=.045, cover=False, back='gloss', parts=[])],
    marks=[('rear', 'tail', box_(.34, .682, .60, .796, .006), -.012), ('rear', 'amber', box_(.606, .682, .728, .796, .006), -.012), ('rear', 'reverse', box_(.262, .682, .334, .796, .006), -.012), ('side', 'amber', box_(1.80, .545, 1.93, .595, .006), .002)],
    texts=[('rear', 'KAZE 86', .040, .845, 'black', .52), ('rear', 'TWIN CAM 16', .024, .845, 'red', -.52)],
    wing=dict(kind='lip', w=1.36, y=.99, z=-1.93, h=.055, chord=.12, bend=.04, mat='black'),
    wheel=dict(spokes=8, w0=.013, w1=.020, thick=.030, dish=.34, face=.60, mat='gun', lip='rimlip', cap='black', nuts=4), tyre='SHANLU R-1R   185/60 R14   ·   ', hubname='KAZE', platey=.555, pipey=.245, piper=.028)
import math

ell = lambda x, y, a, c=None, n=28: [(x + math.cos(2 * math.pi * i / n) * a, y + math.sin(2 * math.pi * i / n) * (c or a)) for i in range(n)]
mir = lambda parts: parts + [(p[0], -p[1], *p[2:]) for p in parts]        # 整片尾燈：圓燈左右各一
MODERN = dict(pano=True, fin=True)

# 90 年代的兩人座敞篷：圓潤、升降圓燈、微笑進氣口
CARS['kaze-roadster'] = dict(
    round=.62, end=.45, cabz=.05, seatx=.335, seatk=.93, poplamp='round', lidround=.05, handlekind='bar', handlemat='chrome', plate='KZR·90', platey=.655, no_deck=False, frontplate=False, antx=.60, antz=-1.25,
    chin={'shoulder': -.01, 'mid': -.03, 'low': -.01}, cut={'mid': -.03, 'low': -.01}, crease={'crest': .3, 'shoulder': .15, 'low': .25, 'rocker': .6},
    mouths=[dict(at=ell(0, .335, .30, .066), fill='honey', depth=.14, sink=.05)],
    lamps=[dict(at=ell(.50, .385, .075, .034), depth=.035, back='silver', parts=[('fill', 'amber', ell(.50, .385, .070, .030), .3)])],
    tails=[dict(at=box_(.335, .595, .700, .725, .048), depth=.040, cover=False, parts=[])],
    marks=[('rear', 'tail', RP([(.505, .602), (.693, .602), (.693, .718), (.505, .718)], [.004, .044, .044, .004]), -.008), ('rear', 'amber', RP([(.342, .602), (.425, .602), (.425, .718), (.342, .718)], [.044, .004, .004, .044]), -.008), ('rear', 'reverse', box_(.430, .602, .500, .718, .004), -.008), ('side', 'amber', box_(1.70, .50, 1.79, .535, .014), .001)],
    texts=[('rear', 'KAZE ROADSTER', .028, .765, 'chrome', -.44)], badge=(0, .50, .030),
    wheel=dict(spokes=7, w0=.018, w1=.024, thick=.026, dish=.10, face=.70, mat='rim', cap='rim', nuts=4), tyre='SHANLU LIGHT   185/60 R14   ·   ', hubname='KAZE', pipey=.25, piper=.030, wheelr=.170,
    mirror=dict(w=.080, h=.046, out=.095, up=.062, round=1), chromering=True, center_tach=False)

# 小鋼砲掀背：五門、往上掃的大頭燈、六角格柵、黑色車頂
CARS['hayate-sport'] = dict(
    rearlow=[(-.66, .245), (.66, .245), (.60, .400), (-.60, .400)],
    **MODERN, round=.50, roof='gloss', stitch=(.5, .02, .03), hatchlow=.66, handlemat='paint', plate='HYT·330', quarter=(-1.24, -1.20), pillar=.040,
    chin={'mid': -.03, 'low': -.035, 'rocker': .0}, cut={'mid': -.03, 'low': -.03, 'rocker': .02},
    lamps=[dict(at=RP([(.435, .630), (.700, .640), (.795, .705), (.800, .790), (.590, .772), (.450, .725)], [.02, .03, .03, .02, .03, .03], 5), depth=.075, frame='black', parts=[('lens', .535, .692, .034), ('bulb', .660, .705, .038), ('line', 'drl', [(.455, .642), (.60, .648), (.700, .655), (.775, .712)], .009, .35), ('line', 'amber', [(.60, .757), (.70, .766), (.785, .774)], .008, .5)]),
           dict(at=box_(.555, .325, .690, .415, .022), depth=.05, back='black', parts=[('bulb', .622, .370, .030)], cover=False)],
    mouths=[dict(at=RP([(-.29, .588), (.29, .588), (.415, .475), (.365, .300), (-.365, .300), (-.415, .475)], .028, 5), fill='honey', cell=.013, depth=.12, frame='gloss', framew=.007, cross=[(.522, .010, 'accent2')]), dict(at=box_(-.24, .655, .24, .690, .012), fill='bars', n=1, depth=.05)],
    tails=[dict(at=RP([(.560, .725), (.770, .725), (.800, .955), (.615, .960)], [.02, .02, .03, .03], 5), depth=.045, back='gloss', parts=[('line', 'tail', [(.600, .925), (.700, .935), (.770, .930), (.760, .840), (.745, .755)], .014, .4), ('fill', 'tail', RP([(.622, .815), (.722, .815), (.730, .895), (.640, .895)], .012, 4), .6), ('fill', 'amber', box_(.605, .775, .715, .803, .005), .6), ('fill', 'reverse', box_(.590, .742, .712, .766, .005), .6)])],
    texts=[('rear', 'HAYATE', .030, .805, 'chrome', .30), ('rear', 'SPORT', .028, .805, 'red', -.34)], badge=(0, .672, .030),
    wing=dict(kind='roof', w=1.10, y=1.405, z=-1.575, chord=.22, bend=.03, mat='gloss'), diffuser=(.52, .30), diffmat='black', skirt='black', splitter=(.70, .200, .015, 'black'),
    wheel=dict(spokes=5, twin=.13, fork=.0, w0=.013, w1=.011, dish=.10, face=.74, mat='rim', lip='rim', cap='gun'), tyre='SHANLU APEX   195/45 R17   ·   ', pipey=.255, piper=.040, antz=-.95, marker=True, rearcell=True)

# 轉子跑車：水滴形車身、升降頭燈、燻黑尾燈、環形尾翼
CARS['tsumuji-r'] = dict(
    round=.66, end=.40, bow=(.17, .03), bowb=.10, arrow=1.1, poplamp='square', lidround=.035, rear='shelf', center_tach=True, plate='TMJ·13', platey=.545, frontplate=False, no_deck=True, hatchlow=.78,
    crease={'crest': .2, 'shoulder': .10, 'low': .3, 'rocker': .7, 'rail': .35, 'belt': .35}, chin={'mid': -.02, 'low': .02, 'rocker': .06}, cut={'shoulder': -.02, 'mid': -.03, 'low': .02},
    mouths=[dict(at=ell(0, .272, .40, .066), fill='honey', depth=.16, sink=.05, cooler=True), dict(at=ell(.600, .285, .088, .040), fill='honey', depth=.09, pair=True)],
    lamps=[dict(at=ell(.545, .398, .078, .020), depth=.03, parts=[('fill', 'amber', ell(.545, .398, .072, .016), .3)])],
    tails=[dict(at=RP([(-.735, .625), (.735, .625), (.720, .745), (-.720, .745)], .052, 7), pair=False, depth=.045, glass='smoke', parts=mir([('round', .355, .684, .038, 'reverse', None), ('round', .470, .684, .043, 'tail', None), ('round', .595, .684, .043, 'tail', None)]))],
    marks=[('side', 'amber', ell(1.72, .43, .035, .014), .001)], texts=[('rear', 'TSUMUJI-R', .034, .585, 'chrome', -.44)], badge=(0, .455, .030),
    wing=dict(kind='hoop', w=1.40, y=1.055, z=-1.93, chord=.17, bend=.07), hoodvents=[dict(at=RP([(-.17, 1.22), (.17, 1.22), (.15, 1.36), (-.15, 1.36)], .025, 5), n=4, mat='gloss')],
    sidevents=[dict(at=RP([(.780, .40), (.700, .42), (.720, .60), (.800, .58)], .02, 4), n=3)],
    wheel=dict(spokes=5, w0=.026, w1=.034, waist=-.006, thick=.032, dish=.16, face=.70, cap='rim'), tyre='SHANLU ROTOR   225/50 R16   ·   ', pipey=.265, piper=.044, mirror=dict(w=.086, h=.046, round=1), handlemat='black', handlekind='bar', no_pods=True)

# 拉力四門：大開口保險桿、引擎蓋散熱孔、高腳尾翼、寬輪拱
CARS['rai-evo9'] = dict(
    round=.48, plate='RAI·09', platey=.655, frontplate=False, handlemat='paint', calipercolor=(.50, .010, .010), calname='RAI', stitch=(.10, .16, .45), strapcolor=(.03, .06, .30), knobaccent=False, quarter=(-1.06, -.90),
    chin={'mid': -.045, 'low': -.055, 'rocker': -.02}, cut={'mid': -.035, 'low': -.035}, crease={'crest': .6, 'shoulder': .5, 'low': .45},
    lamps=[dict(at=RP([(.440, .598), (.735, .604), (.815, .655), (.805, .742), (.640, .735), (.465, .700)], [.02, .03, .03, .02, .04, .03], 5), depth=.075, frame='black', parts=[('lens', .545, .652, .032), ('bulb', .662, .664, .038), ('line', 'amber', [(.735, .625), (.785, .660), (.785, .720)], .014, .4)]),
           dict(at=box_(.600, .255, .735, .375, .030), depth=.06, back='black', cover=False, parts=[('bulb', .667, .315, .034)])],
    mouths=[dict(at=RP([(-.44, .572), (.44, .572), (.520, .225), (-.520, .225)], [.03, .03, .05, .05], 6), fill='honey', cell=.012, depth=.14, sink=.045, cooler=True, frame='black', cross=[(.462, .050, 'paint')])],
    tails=[dict(at=RP([(.455, .745), (.780, .745), (.815, .890), (.770, .940), (.475, .935)], [.02, .02, .04, .03, .02], 5), depth=.05, back='gloss', parts=[('round', .560, .845, .056, 'tail', 'gloss'), ('round', .692, .850, .050, 'tail', 'gloss'), ('fill', 'amber', box_(.655, .757, .765, .787, .005), .5), ('fill', 'reverse', box_(.480, .757, .640, .787, .005), .5)])],
    texts=[('rear', 'RAI EVO IX', .038, .800, 'chrome', -.26)],
    wing=dict(kind='high', w=1.46, y=1.275, z=-2.02, chord=.24, bend=.03, leg=.70, crown=.0, mat='paint', plate='paint', standmat='gloss'),
    hoodvents=[dict(at=RP([(-.25, 1.24), (.25, 1.24), (.22, 1.45), (-.22, 1.45)], .025, 5), n=6), dict(at=RP([(.375, .99), (.515, .96), (.500, 1.17), (.390, 1.19)], .02, 4), n=4, pair=True)],
    arch=(.030, .006, 'paint'), skirt='gloss', splitter=(.76, .195, .045, 'black'), diffuser=(.50, .30), diffmat='black',
    wheel=dict(spokes=6, twin=.16, fork=.35, w0=.017, w1=.013, dish=.12, face=.76, cap='gun', nuts=5), tyre='SHANLU RALLY   235/45 R17   ·   ', piper=.052, pipey=.265, pipemat='metal', fin=False, mirror=dict(w=.092, h=.058))

# 70 年代末的長車頭 GT：方正、升降頭燈、T 型天窗、整片尾燈
CARS['raijin70'] = dict(
    round=.45, end=.82, bow=(.08, .012), rear='shelf', poplamp='round', handlekind='flap', handlemat='chrome', plate='RJN·280', chrometrim=True, chromering=True, no_deck=True, hatchlow=.72, frontplate=True,
    chin={'mid': -.045, 'low': -.05, 'rocker': -.02}, cut={'mid': -.045, 'low': -.05, 'rocker': -.01}, crease={'crest': .85, 'shoulder': .75, 'low': .6}, side=(.13, .44, .74),
    ttop=[RP([(.055, -.14), (.440, -.14), (.445, -.62), (.055, -.62)], .03, 5)],
    mouths=[dict(at=box_(-.43, .520, .43, .572, .008), fill='bars', n=3, mat='chrome', depth=.06), dict(at=box_(-.46, .275, .46, .350, .014), fill='honey', depth=.10)],
    lamps=[dict(at=box_(.52, .375, .745, .455, .008), depth=.035, cover=False, parts=[('fill', 'amber', box_(.526, .381, .739, .449, .005), .25), ('ribs', 'silver', box_(.526, .381, .739, .449, .005), .011)])],
    tails=[dict(at=box_(-.775, .665, .775, .818, .014), pair=False, depth=.045, cover=False, back='gloss', parts=[])],
    marks=[('rear', 'tail', box_(.355, y, .610, y + .040, .004), -.010) for y in (.676, .721, .766)] + [('rear', 'amber', box_(.618, y, .764, y + .040, .004), -.010) for y in (.676, .721, .766)] + [('rear', 'reverse', box_(.235, .676, .345, .806, .005), -.010), ('side', 'amber', box_(2.02, .54, 2.14, .585, .005), .002), ('side', 'tail', box_(-2.13, .60, -2.02, .645, .005), .002)],
    mould=[(.86, -.86), (-1.72, -2.02), (2.00, 1.72)], mouldy=.555, texts=[('rear', 'RAIJIN 70', .036, .862, 'chrome', .50), ('rear', 'TURBO', .032, .862, 'red', -.56)],
    wing=dict(kind='lip', w=1.40, y=1.03, z=-2.17, h=.060, chord=.13, bend=.03, mat='paint'), skirt='black',
    wheel=dict(spokes=5, w0=.022, w1=.038, thick=.034, dish=.30, face=.62, cap='chrome', mat='rim', nuts=5), tyre='SHANLU GT   215/60 R15   ·   ', piper=.030, pipey=.255, hubname='RAIJIN', antx=.0, platey=.575)

# 90 年代的大馬力跑車：圓潤、三眼頭燈、四顆圓尾燈、高環形尾翼
CARS['raijin80'] = dict(
    round=.62, end=.45, bow=(.16, .03), bowb=.09, rear='bench', center_tach=True, plate='RJN·800', frontplate=False, no_deck=True, hatchlow=.84, handlekind='bar', handlemat='paint', platey=.585,
    crease={'crest': .25, 'shoulder': .12, 'low': .3, 'rocker': .7, 'rail': .4, 'belt': .4}, chin={'mid': -.02, 'low': .0, 'rocker': .04}, cut={'shoulder': -.02, 'mid': -.05, 'low': -.02},
    lamps=[dict(at=RP([(.395, .470), (.650, .478), (.800, .540), (.800, .600), (.640, .592), (.410, .555)], [.03, .05, .03, .02, .05, .03], 6), depth=.080, back='silver', parts=[('bulb', .470, .515, .032), ('lens', .560, .526, .032), ('bulb', .650, .538, .032), ('line', 'amber', [(.715, .545), (.750, .560), (.785, .580)], .026, .4)])],
    mouths=[dict(at=ell(0, .300, .455, .072), fill='honey', depth=.17, sink=.055, cooler=True), dict(at=RP([(.545, .265), (.745, .285), (.750, .345), (.560, .350)], .028, 5), fill='honey', depth=.10, pair=True)],
    tails=[dict(at=RP([(.290, .650), (.745, .650), (.760, .760), (.730, .812), (.300, .806)], [.03, .04, .04, .04, .03], 6), depth=.05, glass='smoke', parts=[('round', .368, .728, .036, 'reverse', None), ('round', .475, .728, .046, 'tail', 'gloss'), ('round', .590, .728, .046, 'tail', 'gloss'), ('round', .692, .728, .036, 'amber', None)])],
    texts=[('rear', 'RAIJIN', .042, .730, 'chrome', 0)], badge=(0, .465, .034), marks=[('side', 'amber', ell(1.88, .47, .045, .014), .001)],
    wing=dict(kind='hoop', w=1.50, y=1.225, z=-1.98, chord=.22, bend=.05), sidevents=[dict(at=RP([(.800, .36), (.745, .37), (.775, .60), (.830, .575)], .016, 4), n=4)], skirt='paint', splitter=(.72, .185, .03, 'black'),
    wheel=dict(spokes=5, w0=.030, w1=.042, waist=-.008, thick=.034, dish=.20, face=.74, cap='rim'), tyre='SHANLU GT-S   255/40 R17   ·   ', piper=.056, pipey=.270, pipemat='metal', mirror=dict(w=.092, h=.050, round=1))

# 現代四驅超跑：稜角、迴力鏢頭燈、大水箱罩、四圓燈、四出尾管
CARS['kaiju-r35'] = dict(
    rearlow=[(-.76, .245), (.76, .245), (.70, .420), (-.70, .420)],
    **MODERN, round=.56, bow=(.13, .02), plate='KJU·035', platey=.700, frontplate=False, stitch=(.45, .02, .03), calipercolor=(.55, .30, .06), calname='KAIJU', carboncabin=True, drop=.055,
    chin={'mid': -.03, 'low': -.035, 'rocker': .02}, cut={'mid': -.03, 'low': -.02, 'rocker': .02}, crease={'crest': .65, 'shoulder': .55, 'low': .5, 'mid': .1},
    lamps=[dict(at=RP([(.500, .588), (.740, .600), (.845, .668), (.850, .752), (.735, .722), (.560, .648)], [.015, .03, .02, .015, .04, .03], 5), depth=.080, back='gloss', frame='black', parts=[('lens', .625, .632, .021), ('lens', .690, .650, .021), ('lens', .752, .674, .021), ('line', 'drl', [(.520, .600), (.735, .611), (.832, .672), (.838, .735)], .009, .3), ('line', 'amber', [(.600, .650), (.720, .703)], .007, .45)])],
    mouths=[dict(at=RP([(-.385, .520), (.385, .520), (.475, .225), (-.475, .225)], [.05, .05, .06, .06], 7), fill='honey', cell=.012, depth=.15, sink=.04, cooler=True, frame='gun', framew=.009), dict(at=RP([(.600, .235), (.765, .245), (.810, .430), (.650, .405)], .024, 5), fill='bars', n=3, mat='gloss', depth=.10, pair=True)],
    tails=[dict(at=ell(.475, .885, .078, None, 36), depth=.045, cover=False, back='gloss', parts=[('round', .475, .885, .066, 'tail', 'gloss')]), dict(at=ell(.665, .890, .072, None, 36), depth=.045, cover=False, back='gloss', parts=[('round', .665, .890, .060, 'tail', 'gloss')])],
    marks=[('rear', 'reverse', box_(.255, .875, .345, .895, .004), .001), ('rear', 'amber', box_(.255, .852, .345, .868, .004), .001)], texts=[('rear', 'KAIJU', .044, .885, 'chrome', 0), ('rear', 'R35', .034, .800, 'red', -.56)], badge=(0, .660, .036),
    hoodvents=[dict(at=RP([(.215, 1.30), (.345, 1.26), (.350, 1.43), (.245, 1.48)], .02, 4), n=3, pair=True, mat='gloss')], sidevents=[dict(at=RP([(.935, .47), (.885, .46), (.905, .76), (.955, .74)], .014, 4), n=4)],
    wing=dict(kind='hoop', w=1.46, y=1.150, z=-2.13, chord=.18, bend=.05), diffuser=(.64, .315), skirt='carbon', splitter=(.80, .195, .045, 'carbon'), fins=(-.34, -.17, 0, .17, .34),
    wheel=dict(spokes=6, twin=.15, fork=.2, w0=.015, w1=.013, dish=.14, face=.78, cap='gun', lip='rim'), tyre='SHANLU TITAN   285/35 R20   ·   ', piper=.056, pipey=.300, pipemat='metal', antz=-1.25)

# 90 年代的四驅傳奇：方正、細長頭燈、四圓燈、環形尾翼
CARS['kaiju-r32'] = dict(
    round=.50, bow=(.10, .015), plate='KJU·032', platey=.640, frontplate=False, handlekind='flap', handlemat='black', hubname='KAIJU', center_tach=False,
    chin={'mid': -.035, 'low': -.045, 'rocker': -.01}, cut={'mid': -.035, 'low': -.035}, crease={'crest': .6, 'shoulder': .5, 'low': .5},
    lamps=[dict(at=box_(.405, .590, .795, .688, .014), depth=.070, back='gloss', frame='black', parts=[('bulb', .470, .639, .036), ('bulb', .572, .639, .036), ('fill', 'amber', box_(.655, .600, .782, .678, .006), .45), ('ribs', 'silver', box_(.655, .600, .782, .678, .006), .013)]), dict(at=box_(.600, .300, .735, .375, .014), depth=.04, back='silver', parts=[('fill', 'reverse', box_(.606, .306, .729, .369, .010), .35)])],
    mouths=[dict(at=box_(-.355, .595, .355, .662, .010), fill='bars', n=2, mat='gloss', depth=.06), dict(at=RP([(-.545, .425), (.545, .425), (.520, .225), (-.520, .225)], .035, 6), fill='honey', cell=.012, depth=.14, sink=.04, cooler=True)],
    tails=[dict(at=box_(-.785, .762, .785, .895, .018), pair=False, depth=.045, cover=False, back='gloss', parts=mir([('round', .530, .829, .052, 'tail', 'tail', 'chrome'), ('round', .690, .829, .052, 'tail', 'tail', 'chrome')]))],
    marks=[('rear', 'amber', box_(.395, .805, .465, .852, .006), -.030), ('rear', 'reverse', box_(.310, .805, .385, .852, .006), -.030), ('side', 'amber', box_(1.90, .50, 2.00, .535, .006), .001)], texts=[('rear', 'KAIJU R32', .036, .725, 'chrome', -.50)],
    wing=dict(kind='hoop', w=1.40, y=1.120, z=-2.05, chord=.17, bend=.03), skirt='paint', splitter=(.72, .195, .03, 'black'), arch=(.026, .005, 'paint'),
    wheel=dict(spokes=6, w0=.024, w1=.022, waist=.003, thick=.034, dish=.18, face=.74, cap='gun', nuts=5, mat='bronze'), tyre='SHANLU R-SPEC   225/50 R16   ·   ', piper=.056, pipey=.260, pipemat='metal')

# 現代直六雙門：直立雙腎、細長頭燈、碳纖維車頂
_kid = RP([(.028, .310), (.225, .300), (.262, .430), (.262, .640), (.205, .715), (.060, .722), (.028, .690)], [.02, .04, .06, .05, .05, .03, .03], 6)
CARS['bayern-m4'] = dict(
    rearlow=[(-.77, .245), (.77, .245), (.72, .440), (-.72, .440)],
    **MODERN, round=.54, roof='carbon', plate='BYN·M4', platey=.690, frontplate=False, stitch=(.55, .20, .04), calipercolor=(.02, .10, .42), calname='BAYERN', carboncabin=True,
    chin={'mid': -.03, 'low': -.03, 'rocker': .02}, cut={'mid': -.035, 'low': -.02, 'rocker': .02}, crease={'crest': .6, 'shoulder': .6, 'low': .5, 'mid': .1},
    lamps=[dict(at=RP([(.405, .662), (.680, .672), (.835, .728), (.845, .792), (.640, .782), (.425, .728)], [.02, .04, .03, .015, .05, .03], 5), depth=.075, frame='black', parts=[('lens', .520, .706, .024), ('lens', .665, .726, .026), ('line', 'drl', [(.440, .720), (.450, .682), (.585, .684)], .009, .35), ('line', 'drl', [(.600, .752), (.610, .692), (.700, .696), (.790, .730)], .009, .35), ('line', 'amber', [(.450, .742), (.620, .768), (.820, .778)], .006, .5)])],
    mouths=[dict(at=_kid, fill='bars', n=9, mat='gloss', depth=.10, pair=True, frame='gun', framew=.008, sink=.012, thick=.009), dict(at=RP([(-.36, .265), (.36, .265), (.34, .195), (-.34, .195)], .015, 4), fill='honey', depth=.12), dict(at=RP([(.440, .205), (.735, .215), (.815, .310), (.790, .515), (.585, .455), (.500, .330)], [.02, .03, .05, .03, .05, .05], 5), fill='honey', cell=.011, depth=.12, sink=.05, pair=True)],
    tails=[dict(at=RP([(.400, .838), (.745, .826), (.840, .868), (.825, .932), (.600, .940), (.410, .925)], [.02, .04, .03, .03, .06, .02], 5), depth=.05, back='gloss', glass='smoke', parts=[('line', 'tail', [(.425, .905), (.600, .918), (.805, .912), (.812, .870), (.740, .848), (.620, .850)], .013, .4), ('line', 'tail', [(.430, .880), (.590, .888), (.720, .884)], .010, .4), ('line', 'amber', [(.425, .855), (.600, .858)], .008, .5), ('line', 'reverse', [(.620, .866), (.715, .866)], .008, .5)])],
    texts=[('rear', 'M4', .046, .905, 'black', -.30)], badge=(0, .772, .032), hoodvents=[],
    sidevents=[dict(at=RP([(.980, .52), (.900, .50), (.915, .66), (.990, .68)], .014, 4), n=2)],
    wing=dict(kind='lip', w=1.36, y=1.04, z=-2.27, h=.045, chord=.10, bend=.08, mat='carbon'), diffuser=(.62, .315), skirt='carbon', splitter=(.80, .190, .040, 'carbon'), fins=(-.32, -.12, .12, .32),
    wheel=dict(spokes=5, twin=.17, fork=.3, w0=.017, w1=.014, dish=.13, face=.78, cap='gun', lip='rim'), tyre='SHANLU PILOT   275/35 R19   ·   ', piper=.050, pipey=.300, pipemat='gun', antz=-1.25)

# 短軸距直六雙門：橫向雙腎、方正頭燈與方塊保險桿
CARS['bayern-m2'] = dict(
    rearlow=[(-.77, .245), (.77, .245), (.70, .460), (-.70, .460)],
    **MODERN, round=.50, plate='BYN·M2', platey=.690, frontplate=False, stitch=(.04, .18, .55), calipercolor=(.02, .10, .42), calname='BAYERN',
    chin={'mid': -.03, 'low': -.04, 'rocker': .0}, cut={'mid': -.035, 'low': -.03, 'rocker': .02}, crease={'crest': .65, 'shoulder': .6, 'low': .6, 'mid': .15},
    lamps=[dict(at=RP([(.420, .662), (.735, .662), (.840, .722), (.835, .792), (.640, .790), (.450, .762)], [.025, .04, .03, .015, .05, .03], 5), depth=.075, frame='black', parts=[('lens', .610, .722, .034), ('line', 'drl', [(.470, .742), (.480, .684), (.640, .676), (.735, .682), (.812, .732)], .010, .35), ('line', 'amber', [(.480, .764), (.650, .780), (.815, .782)], .006, .5)])],
    mouths=[dict(at=box_(.028, .455, .305, .632, .030), fill='bars', n=5, mat='gloss', depth=.09, pair=True, sink=.012, thick=.008), dict(at=box_(-.395, .205, .395, .372, .022), fill='honey', cell=.012, depth=.13, sink=.04, cooler=True), dict(at=RP([(.520, .215), (.745, .225), (.760, .330), (.665, .480), (.535, .470)], [.02, .03, .03, .03, .03], 5), fill='honey', cell=.012, depth=.11, sink=.04, pair=True)],
    tails=[dict(at=RP([(.450, .838), (.770, .835), (.845, .880), (.835, .962), (.480, .966)], [.02, .04, .03, .03, .03], 5), depth=.05, back='gloss', glass='smoke', parts=[('fill', 'tail', RP([(.500, .895), (.810, .892), (.808, .942), (.510, .945)], .010, 4), .5), ('line', 'tail', [(.480, .862), (.650, .860), (.800, .872)], .012, .4), ('fill', 'reverse', box_(.500, .872, .600, .884, .003), .5), ('fill', 'amber', box_(.615, .872, .770, .884, .003), .5)])],
    texts=[('rear', 'M2', .046, .915, 'black', -.33)], badge=(0, .772, .032),
    wing=dict(kind='lip', w=1.34, y=1.04, z=-2.17, h=.042, chord=.10, bend=.07, mat='gloss'), diffuser=(.62, .315), diffmat='black', skirt='black', splitter=(.80, .185, .035, 'black'), fins=(-.32, -.12, .12, .32),
    wheel=dict(spokes=5, twin=.14, fork=.0, w0=.018, w1=.016, dish=.12, face=.78, cap='rim', lip='rim'), tyre='SHANLU PILOT   275/35 R19   ·   ', piper=.050, pipey=.300, pipemat='gun', antz=-1.20)

_dots = lambda x, y, d=.030, r=.014: [('dot', 'drl', x + a * d, y + c * d, r * .72) for a in (-1, 1) for c in (-1, 1)]
# 後置水平對臥賽道版：橢圓頭燈、鵝頸大尾翼、中央雙出尾管
CARS['stuttgart-gt3'] = dict(
    hatch=False, rearlow=[(-.58, .225), (.58, .225), (.50, .455), (-.50, .455)],
    round=.66, end=.42, bow=(.15, .03), bowb=.04, rear='shelf', pano=True, center_tach=True, roof='carbon', plate='STG·GT3', platey=.600, frontplate=False, backend=.62, no_deck=True, hatchlow=.40, handlekind='bar', handlemat='paint', carboncabin=True, stitch=(.70, .55, .04), strapcolor=(.60, .46, .03), calipercolor=(.62, .45, .02), calname='STUTTGART', knobaccent=True, antenna=False,
    crease={'crest': .15, 'shoulder': .10, 'low': .35, 'rocker': .7, 'rail': .4, 'belt': .35}, chin={'shoulder': .0, 'mid': -.03, 'low': -.01, 'rocker': .02}, cut={'shoulder': -.03, 'mid': -.05, 'low': -.02, 'rocker': .02},
    lamps=[dict(at=ell(.610, .640, .098, .092, 40), depth=.085, frame='paint', parts=[('lens', .610, .640, .036), *_dots(.610, .640, .050, .017)])],
    mouths=[dict(at=box_(-.330, .195, .330, .375, .030), fill='honey', cell=.012, depth=.14, sink=.04), dict(at=RP([(.420, .195), (.735, .215), (.790, .330), (.760, .375), (.455, .375)], [.03, .04, .04, .03, .03], 5), fill='bars', n=2, mat='gloss', depth=.12, pair=True)],
    tails=[dict(at=RP([(-.795, .848), (.795, .848), (.790, .900), (.500, .888), (-.500, .888), (-.790, .900)], [.015, .015, .02, .1, .1, .02], 4), pair=False, depth=.035, back='gloss', glass='smoke', parts=[])],
    marks=[('front', 'drl', box_(.490, .405, .720, .418, .003), .001), ('rear', 'tail', box_(-.77, .862, .77, .872, .003), -.012), ('rear', 'tail', RP([(.560, .876), (.775, .880), (.772, .892), (.570, .886)], .003, 3), -.012), ('rear', 'amber', box_(.600, .853, .770, .859, .002), -.012)],
    texts=[('rear', 'STUTTGART', .034, .800, 'black', 0), ('rear', 'GT3', .040, .740, 'black', 0)], badge=(0, .560, .026),
    hoodvents=[dict(at=RP([(.055, 1.42), (.330, 1.36), (.330, 1.54), (.070, 1.60)], .03, 5), n=2, pair=True, mat='carbon'), dict(at=RP([(-.40, -1.64), (.40, -1.64), (.42, -1.96), (-.42, -1.96)], .035, 5), n=7, mat='black')],
    wing=dict(kind='high', swan=True, w=1.72, y=1.345, z=-2.08, chord=.27, bend=.03, leg=.52, mat='carbon', plate='carbon', standmat='gloss'), diffuser=(.60, .300), skirt='carbon', splitter=(.78, .165, .055, 'carbon'), fins=(-.42, -.28, .28, .42),
    wheel=dict(spokes=10, twin=0, w0=.013, w1=.012, dish=.20, face=.80, cap='gun', nuts=1, nut='accent2', lip='rim'), tyre='SHANLU CUP   265/35 R20   ·   ', piper=.055, pipey=.375, pipemat='gun', mirror=dict(w=.088, h=.050, round=1, out=.115))

# 中置水平對臥：短車頭、車側進氣口、高腳尾翼
CARS['stuttgart-gt4'] = dict(
    rearlow=[(-.60, .225), (.60, .225), (.52, .445), (-.52, .445)],
    round=.66, end=.42, bow=(.15, .03), bowb=.05, rear='shelf', center_tach=True, plate='STG·GT4', platey=.600, frontplate=False, handlekind='bar', handlemat='paint', stitch=(.55, .02, .03), strapcolor=(.45, .01, .012), calipercolor=(.50, .010, .012), calname='STUTTGART', antenna=False,
    crease={'crest': .15, 'shoulder': .10, 'low': .35, 'rocker': .7, 'rail': .4, 'belt': .35}, chin={'mid': -.03, 'low': -.01, 'rocker': .02}, cut={'shoulder': -.02, 'mid': -.05, 'low': -.02, 'rocker': .02},
    lamps=[dict(at=RP([(.480, .610), (.560, .545), (.690, .555), (.735, .640), (.700, .715), (.590, .725), (.500, .690)], .045, 6), depth=.085, frame='paint', parts=[('lens', .608, .640, .034), *_dots(.608, .640, .048, .016)])],
    mouths=[dict(at=box_(-.290, .195, .290, .360, .030), fill='honey', cell=.012, depth=.14, sink=.04), dict(at=RP([(.385, .195), (.705, .215), (.765, .330), (.735, .385), (.420, .380)], [.03, .04, .04, .03, .03], 5), fill='bars', n=2, mat='gloss', depth=.12, pair=True)],
    tails=[dict(at=RP([(.395, .842), (.720, .842), (.785, .880), (.760, .918), (.420, .905)], [.02, .04, .02, .03, .03], 5), depth=.045, back='gloss', glass='smoke', parts=[('line', 'tail', [(.420, .884), (.600, .894), (.755, .900)], .011, .4), *[('dot', 'tail', x, .867, .009) for x in (.560, .600, .640, .680)], ('line', 'amber', [(.430, .860), (.520, .860)], .007, .5)])],
    marks=[('front', 'drl', box_(.460, .408, .690, .420, .003), .001), ('rear', 'tail', box_(-.375, .870, .375, .879, .003), .001)], texts=[('rear', 'GT4', .040, .800, 'black', 0)], badge=(0, .545, .026),
    sidevents=[dict(at=RP([(-.825, .735), (-1.010, .775), (-1.000, .865), (-.835, .880)], .025, 5), n=2, mat='gloss', depth=.09)],
    wing=dict(kind='high', w=1.56, y=1.225, z=-2.04, chord=.24, bend=.03, leg=.50, mat='paint', plate='gloss', standmat='gloss'), diffuser=(.60, .300), diffmat='black', skirt='black', splitter=(.76, .165, .050, 'black'), fins=(-.42, -.28, .28, .42),
    wheel=dict(spokes=5, twin=.15, fork=.0, w0=.014, w1=.012, dish=.17, face=.80, cap='gun', lip='rim'), tyre='SHANLU CUP   255/35 R19   ·   ', piper=.052, pipey=.370, pipemat='gun', mirror=dict(w=.086, h=.050, round=1, out=.110), knobaccent=False)

# 拉力車：四眼遠光燈、車頂進氣口、擋泥板、雙層尾翼、砂石胎、防滾籠
CARS['dirt-hunter'] = dict(
    pano=True, two=True, gap=.076, round=.50, end=.70, frontplate=False, hatchlow=.70, handlemat='paint', handlekind='flap', plate='DRT·27', quarter=(-1.22, -1.16), pillar=.046, rear='shelf', carboncabin=True, antenna=True, antz=-.86, knobaccent=True,
    stitch=(.65, .18, .03), strapcolor=(.60, .14, .01), calipercolor=(.62, .16, .01), calname='DIRT', cagecolor=(.60, .60, .58), side=(.15, .44, .74),
    crease={'crest': .62, 'shoulder': .45, 'mid': .1, 'low': .5, 'rocker': .8, 'rail': .6, 'belt': .55}, chin={'mid': -.04, 'low': -.055, 'rocker': -.0}, cut={'mid': -.035, 'low': -.045, 'rocker': .03},
    lamps=[dict(at=RP([(.445, .650), (.700, .655), (.792, .715), (.800, .815), (.560, .800), (.455, .760)], [.025, .03, .03, .02, .03, .03], 5), depth=.080, frame='black', parts=[('lens', .540, .722, .036), ('bulb', .665, .735, .042), ('line', 'drl', [(.460, .664), (.60, .670), (.690, .674), (.772, .728)], .010, .35), ('line', 'amber', [(.60, .784), (.70, .792), (.785, .800)], .008, .5)])],
    mouths=[dict(at=RP([(-.34, .600), (.34, .600), (.440, .500), (.380, .315), (-.380, .315), (-.440, .500)], .028, 5), fill='honey', cell=.014, depth=.15, sink=.05, cooler=True, frame='black', framew=.008), dict(at=RP([(.520, .330), (.715, .350), (.735, .520), (.560, .545)], .025, 5), fill='bars', n=3, depth=.10, mat='carbon', pair=True), dict(at=box_(-.26, .700, .26, .742, .014), fill='honey', cell=.010, depth=.06)],
    tails=[dict(at=RP([(.575, .760), (.765, .760), (.790, .960), (.625, .965)], [.02, .02, .03, .03], 5), depth=.045, back='gloss', parts=[('round', .672, .912, .034, 'tail', 'gloss'), ('round', .666, .836, .034, 'tail', 'gloss'), ('fill', 'amber', box_(.598, .772, .672, .796, .005), .6), ('fill', 'reverse', box_(.684, .772, .752, .796, .005), .6)])],
    texts=[('rear', 'DIRT HUNTER', .046, .700, 'decal2', 0)],
    hoodvents=[dict(at=RP([(.250, 1.06), (.470, 1.03), (.450, 1.24), (.270, 1.27)], .025, 5), n=4, pair=True, mat='carbon')],
    wing=dict(kind='high', w=1.34, y=1.545, z=-1.60, chord=.27, bend=.03, leg=.62, crown=.0, mat='paint', plate='carbon', standmat='carbon'),
    arch=(.070, .030, 'paint'), archa=(-4, 184), skirt='black', splitter=(.72, .230, .040, 'carbon'), diffuser=(.50, .36), diffmat='carbon', fins=(-.30, -.10, .10, .30),
    wheel=dict(spokes=8, w0=.026, w1=.022, waist=-.004, dish=.10, face=.70, thick=.034, mat='white', lip='white', cap='gun', knobs=True, nuts=5), tyre='SHANLU GRAVEL   205/65 R15   ·   ', pipey=.315, piper=.050, pipemat='heat', mirror=dict(w=.088, h=.060, mat='carbon'), extra=street_extra.dirt_hunter)

# 四馬達電動超跑：前移的座艙、細長燈組、X 形尾燈、主動尾翼、渦輪葉片輪圈
CARS['volt-x'] = dict(
    cluster=True, cabz=-.07, gap=.052, round=.70, end=.40, bow=(.20, .04), bowb=.05, rear='shelf', roof='gloss', no_handbrake=True, frontplate=False, plate='VLT·X1', platey=.545, handlekind='flap', carboncabin=True, antenna=False, backend=.20, hinge=(.84, .62, .74),
    drlcolor=(.55, .80, 1), ambient=(.15, .45, 1), stitch=(.05, .20, .8), strapcolor=(.03, .12, .5), calipercolor=(.02, .16, .75), calname='VOLT', trimmetal=.6,
    crease={'crest': .30, 'shoulder': .15, 'low': .45, 'rocker': .75, 'rail': .35, 'belt': .35}, chin={'shoulder': .0, 'mid': -.05, 'low': -.04, 'rocker': .03}, cut={'shoulder': -.03, 'mid': -.07, 'low': -.03, 'rocker': .04},
    lamps=[dict(at=RP([(.400, .500), (.620, .512), (.800, .556), (.826, .590), (.640, .566), (.410, .532)], [.008, .03, .02, .01, .04, .008], 5), depth=.060, back='black', wall='black', parts=[('line', 'drl', [(.420, .516), (.630, .538), (.800, .574)], .007, .25), ('lens', .560, .533, .012), ('lens', .610, .540, .012), ('lens', .660, .548, .012)])],
    mouths=[dict(at=RP([(-.50, .170), (.50, .170), (.36, .345), (-.36, .345)], [.03, .03, .05, .05], 5), fill='honey', cell=.012, stretch=1.9, depth=.14, sink=.05, frame='gloss', framew=.006, cross=[(.262, .026, 'carbon')]), dict(at=RP([(.580, .180), (.790, .215), (.820, .420), (.740, .400), (.630, .270)], [.03, .03, .03, .03, .05], 5), fill='vbars', n=2, depth=.12, mat='carbon', pair=True)],
    marks=[('front', 'drl', box_(-.380, .508, .380, .514, .002), .001)],
    tails=[dict(at=RP([(-.800, .675), (.800, .675), (.815, .790), (-.815, .790)], .03, 6), pair=False, depth=.05, back='gloss', glass='smoke', cover=False, parts=[])],
    sidevents=[dict(at=RP([(-.680, .560), (-.900, .700), (-.900, .800), (-.760, .775)], .025, 5), n=2, depth=.10, mat='carbon')],
    hoodvents=[dict(at=RP([(.100, 1.42), (.330, 1.36), (.380, 1.58), (.150, 1.66)], .04, 5), n=3, pair=True, mat='carbon')],
    diffuser=(.66, .36), fins=(-.50, -.30, -.10, .10, .30, .50), skirt='carbon', splitter=(.72, .140, -.012, 'carbon'),
    wheel=dict(spokes=9, w0=.022, w1=.062, curve=.34, dish=.05, face=.80, thick=.016, mat='rim', lip='gloss', cap='gun', nuts=1, nut='accent2'), tyre='SHANLU VOLT   285/30 R21   ·   ', mirror=dict(w=.088, h=.034, round=1, out=.120, mat='gloss'), extra=street_extra.volt_x)

import zero_parts
# 完全自訂改裝車：車身一個，外觀與內裝零件由 zero_parts.py 產生
CARS['zero-custom'] = dict(
    parts=zero_parts, gap=.075, round=.56, end=.55, bow=(.15, .03), bowb=.05, rear='shelf', roof='gloss', no_pods=True, frontplate=False, plate='ZRO·01', platey=.728, hoodend=.25, antenna=False, handlekind='flap', carboncabin=True,
    chin={'mid': -.02, 'low': -.03, 'rocker': .0}, cut={'mid': -.03, 'low': -.02, 'rocker': .02}, crease={'crest': .45, 'shoulder': .30, 'low': .40, 'rocker': .7, 'rail': .4, 'belt': .4},
    seams=[], rimcolor=0x2a2c30, tyre='SHANLU ZERO   ·   ', calname='ZERO', calipercolor=(.45, .02, .02), stitch=(.45, .02, .03), strapcolor=(.35, .01, .012))
