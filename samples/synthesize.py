"""python3 samples/synthesize.py (NumPy). Rebuild the original 48 kHz mono effects."""
from pathlib import Path
import json
import wave
import numpy as np

rate = 48000
rng = np.random.default_rng(238)
out = Path(__file__).parent / '종이-울리기-전에' / 'sounds'
out.mkdir(exist_ok=True)
library = {}


def clock(seconds):
    return np.arange(round(rate * seconds)) / rate


def noise(t, low, high):
    f = np.fft.rfftfreq(len(t), 1 / rate)
    y = np.fft.rfft(rng.standard_normal(len(t)))
    y *= np.minimum(1, np.maximum(0, np.minimum(f / low - 1, 1 - f / high)) * 4)
    x = np.fft.irfft(y, n=len(t))
    return x / x.std()


def modes(t, partials):
    return sum(gain * np.sin(2 * np.pi * freq * t) * np.exp(-t / decay)
               for freq, gain, decay in partials)


def knock(t, freq):
    return np.sin(2 * np.pi * freq * (t + .019 * (1 - np.exp(-110 * t)))) * np.exp(-18 * t)


def write(name, x, loop=False):
    if not loop:
        x[:26] *= np.linspace(0, 1, 26)
        x[-480:] *= np.linspace(1, 0, 480)
    file = name + '.wav'
    with wave.open(str(out / file), 'wb') as wav:
        wav.setparams((1, 2, rate, 0, 'NONE', 'NONE'))
        wav.writeframes(np.rint(30720 * x / np.abs(x).max()).astype('<i2').tobytes())
    library[name] = dict(file=file, skip=0, source='직접 합성 · samples/synthesize.py',
                         license='직접 제작', checked='2026-12-27')


t = clock(4)
write('홀 바람', noise(t, 43, 195) + .23 * noise(t, 220, 700), loop=True)
t = clock(.22)
write('기계', modes(t, [(715, 1, .027), (2005, .6, .018), (3005, .2, .06)])
      + .44 * noise(t, 700, 6300) * np.exp(-160 * t))
for name, hz in [('왼발', 134), ('오른발', 153)]:
    t = clock(.16)
    write(name, knock(t, hz) + .62 * noise(t, 400, 4200) * np.exp(-75 * t))
t = clock(1.52)
write('돌진', (noise(t, 80, 650) + .4 * noise(t, 750, 3900) * (1.6 - t))
      * (1.15 + .16 * np.sin(2 * np.pi * t / .15)) * (1 - np.exp(-95 * t))
      * np.minimum(1, (1.52 - t) / .38) * (.58 + np.exp(-6 * t)))
t = clock(.72)
write('열쇠 타격', modes(t, [(845, 1, .095), (1715, .85, .13), (3571, .65, .06), (5263, .25, .045)])
      + noise(t, 1200, 9200) * np.exp(-136 * t) + .8 * knock(t, 161))
t = clock(.86)
x = noise(t, 600, 8100) * np.exp(-90 * t)
for i, start in enumerate([0, .018, .045, .11, .22, .345, .42, .54]):
    u = t[round(start * rate):] - start
    f = rng.uniform(1450, 3400)
    x[-len(u):] += modes(u, [(f, 1, .055), (f * 1.61, .43, .028)]) * .84 ** i
write('쇠고리 깨짐', x)
t = clock(.86)
write('톱니 착지', 2.3 * knock(t, 57) + modes(t, [(92, 1, .17), (186, .8, .11), (427, .5, .09)])
      + noise(t, 180, 2300) * np.exp(-48 * t))
t = clock(1.31)
phase = 2 * np.pi * (22 * t - 5 * t ** 2)
write('톱니 구름', (noise(t, 56, 420) + .21 * noise(t, 630, 2400))
      * (.32 + np.maximum(0, np.cos(phase)) ** 5) * (1.31 - t) ** .55)
t = clock(.99)
x = np.zeros_like(t)
for i, start in enumerate([0, .186, .337, .46, .561, .639, .7, .75, .79, .82]):
    u = t[round(rate * start):] - start
    x[-len(u):] += (knock(u, 86 + i * 5) + noise(u, 155, 2550) * np.exp(-78 * u)) * .81 ** i
write('톱니 엎어짐', x)
t = clock(3.14)
x = modes(t, [(146, .42, 1.4), (296, 1, 1.15), (296.8, .31, 1.1), (352, .36, .93),
              (443, .27, .88), (592, .61, .59), (812, .38, .38), (1205, .23, .23),
              (1763, .13, .15), (2497, .14, .085)])
x += .84 * knock(t, 107) + .69 * noise(t, 500, 6300) * np.exp(-128 * t)
write('종', x * np.minimum(1, (3.14 - t) / .52))
(out / 'sounds.json').write_text(json.dumps(library, ensure_ascii=False, indent=2) + '\n')
