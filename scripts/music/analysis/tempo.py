"""Precise tempo in a window + beat grid phase.
usage: python3 -I tempo.py FILE from_s to_s"""
import subprocess, sys
import numpy as np

path, a, b = sys.argv[1], float(sys.argv[2]), float(sys.argv[3])
sr = 22050
raw = subprocess.run(['ffmpeg', '-v', 'error', '-ss', str(a), '-t', str(b - a), '-i', path, '-ac', '1', '-ar', str(sr), '-f', 'f32le', '-'],
                     capture_output=True, check=True).stdout
x = np.frombuffer(raw, dtype=np.float32)
hop, win = int(0.005 * sr), 1024
freqs = np.fft.rfftfreq(win, 1 / sr)
bands = [(freqs < 160), (freqs >= 160) & (freqs < 2000), (freqs >= 2000)]
O = []
prev = None
for i in range(0, len(x) - win, hop):
    s = np.abs(np.fft.rfft(x[i:i + win] * np.hanning(win)))
    v = np.array([np.log(s[m].sum() + 1e-6) for m in bands])
    O.append(0 if prev is None else np.maximum(0, v - prev).sum())
    prev = v
o = np.array(O); o = o - o.mean()
ac = np.correlate(o, o, 'full')[len(o) - 1:]
dt = 0.005
lo, hi = int(0.35 / dt), int(1.0 / dt)
k = lo + np.argmax(ac[lo:hi])
# parabolic refine
y0, y1, y2 = ac[k - 1], ac[k], ac[k + 1]
kk = k + 0.5 * (y0 - y2) / (y0 - 2 * y1 + y2)
beat = kk * dt
# refine using the 16-beat lag
k16 = int(round(16 * beat / dt))
w = 6
seg = ac[k16 - w:k16 + w + 1]
j = k16 - w + np.argmax(seg)
y0, y1, y2 = ac[j - 1], ac[j], ac[j + 1]
jj = j + 0.5 * (y0 - y2) / (y0 - 2 * y1 + y2)
beat16 = jj * dt / 16
# phase: fold onsets on the beat grid
ph = np.arange(len(o)) * dt % beat16
bins = np.zeros(40)
for p, v in zip(ph, np.maximum(o, 0)):
    bins[int(p / beat16 * 40) % 40] += v
phase = (np.argmax(bins) + 0.5) / 40 * beat16
print(f'{path.split("/")[-1]} {a}-{b}: beat={beat:.4f}s ({60/beat:.2f} bpm), 16-beat refine={beat16:.4f}s ({60/beat16:.2f} bpm), first beat≈{a + phase:.3f}s')
