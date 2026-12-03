"""Loudness envelope + hit finder for a music file.
usage: python3 -I envelope.py FILE [step_s]
Prints RMS dB per step, marks big jumps (hits) and estimates tempo from onset autocorrelation."""
import subprocess, sys
import numpy as np

path = sys.argv[1]
step = float(sys.argv[2]) if len(sys.argv) > 2 else 1.0
sr = 11025
raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-ac', '1', '-ar', str(sr), '-f', 'f32le', '-'],
                     capture_output=True, check=True).stdout
x = np.frombuffer(raw, dtype=np.float32)

def db(a):
    return 20 * np.log10(np.sqrt(np.mean(a ** 2)) + 1e-9)

# envelope per step
n = int(step * sr)
env = [db(x[i:i + n]) for i in range(0, len(x) - n, n)]
peak = max(env)
print(f'{path}  dur={len(x)/sr:.1f}s  peak={peak:.1f}dB')
line = []
for i, v in enumerate(env):
    bar = '#' * max(0, int((v - peak + 30) / 1.5))
    line.append(f'{i*step:6.1f} {v:6.1f} {bar}')
print('\n'.join(line))

# hits: 50 ms frames, energy jump vs previous 400 ms
f = int(0.05 * sr)
fr = np.array([db(x[i:i + f]) for i in range(0, len(x) - f, f)])
hits = []
for i in range(8, len(fr)):
    jump = fr[i] - np.mean(fr[i - 8:i])
    if jump > 7 and fr[i] > peak - 14:
        if not hits or i * 0.05 - hits[-1][0] > 0.6:
            hits.append((i * 0.05, jump, fr[i]))
print('HITS (t, jump dB, level):', ', '.join(f'{t:.2f}({j:.0f},{l:.0f})' for t, j, l in hits[:40]))

# tempo: onset strength autocorr
on = np.maximum(0, np.diff(fr))
on = on - on.mean()
ac = np.correlate(on, on, 'full')[len(on) - 1:]
lags = np.arange(len(ac)) * 0.05
mask = (lags > 60 / 180) & (lags < 60 / 60)
best = lags[mask][np.argmax(ac[mask])]
print(f'tempo≈{60/best:.0f} bpm (coarse)')
