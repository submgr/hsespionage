"""Precise hit times in a window: low-band (kick/bass) and full-band onset peaks at 10 ms.
usage: python3 -I hits.py FILE from_s to_s"""
import subprocess, sys
import numpy as np

path, a, b = sys.argv[1], float(sys.argv[2]), float(sys.argv[3])
sr = 22050
raw = subprocess.run(['ffmpeg', '-v', 'error', '-ss', str(a), '-t', str(b - a), '-i', path, '-ac', '1', '-ar', str(sr), '-f', 'f32le', '-'],
                     capture_output=True, check=True).stdout
x = np.frombuffer(raw, dtype=np.float32)
hop, win = int(0.01 * sr), 1024
freqs = np.fft.rfftfreq(win, 1 / sr)
lowm = freqs < 160
E, L = [], []
for i in range(0, len(x) - win, hop):
    s = np.abs(np.fft.rfft(x[i:i + win] * np.hanning(win))) ** 2
    E.append(10 * np.log10(s.sum() + 1e-9)); L.append(10 * np.log10(s[lowm].sum() + 1e-9))
E, L = np.array(E), np.array(L)
def peaks(v, name):
    on = np.r_[0, np.maximum(0, np.diff(v))]
    # strength = rise over the previous 300 ms average
    out = []
    for i in range(30, len(v)):
        rise = v[i] - v[i - 30:i - 2].mean()
        out.append((rise, i))
    out.sort(reverse=True)
    picked = []
    for r, i in out:
        if all(abs(i - j) > 25 for _, j in picked):
            picked.append((r, i))
        if len(picked) >= 12:
            break
    print(f'  {name}:', ', '.join(f'{a + i*0.01:.2f}(+{r:.0f}dB)' for r, i in sorted(picked, key=lambda p: p[1])))
print(path.split('/')[-1], f'{a}-{b}s')
peaks(L, 'low')
peaks(E, 'full')
# level per 0.25 s
lv = [f'{a + k*0.25:.2f}:{E[k*25:(k+1)*25].mean():.0f}' for k in range(len(E)//25)]
print('  level:', ' '.join(lv))
