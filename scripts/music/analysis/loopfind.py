"""Find seamless loop points: for E (jump-from) in [e1,e2] and F (jump-to) in [f1,f2], score how alike
the 4 s after E and the 4 s after F sound (multi-band log-energy envelopes, 10 ms). High = seamless.
usage: python3 -I loopfind.py FILE e1 e2 f1 f2"""
import subprocess, sys
import numpy as np

path = sys.argv[1]
e1, e2, f1, f2 = map(float, sys.argv[2:6])
sr = 22050
raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-ac', '1', '-ar', str(sr), '-f', 'f32le', '-'],
                     capture_output=True, check=True).stdout
x = np.frombuffer(raw, dtype=np.float32)
hop, win = int(0.01 * sr), 1024
freqs = np.fft.rfftfreq(win, 1 / sr)
edges = [0, 120, 300, 800, 2000, 5000, 11025]
masks = [(freqs >= edges[i]) & (freqs < edges[i + 1]) for i in range(len(edges) - 1)]
F = []
for i in range(0, len(x) - win, hop):
    s = np.abs(np.fft.rfft(x[i:i + win] * np.hanning(win))) ** 2
    F.append([np.log(s[m].sum() + 1e-9) for m in masks])
F = np.array(F)
F = (F - F.mean(0)) / (F.std(0) + 1e-9)
L = 400  # 4 s
def score(e, f):
    a = F[e:e + L].ravel(); b = F[f:f + L].ravel()
    if len(a) != len(b) or len(a) == 0:
        return -1
    return float(np.corrcoef(a, b)[0, 1])
res = []
for e in range(int(e1 * 100), int(e2 * 100), 2):
    best = max(((score(e, f), f) for f in range(int(f1 * 100), int(f2 * 100), 2)), default=(-1, 0))
    res.append((best[0], e, best[1]))
res.sort(reverse=True)
print(path.split('/')[-1])
shown = []
for s, e, f in res:
    if all(abs(e - e0) > 50 for _, e0, _ in shown):
        shown.append((s, e, f))
        print(f'  E={e/100:.2f} -> F={f/100:.2f}  similarity={s:.3f}  (span {(e-f)/100:.2f}s)')
    if len(shown) >= 5:
        break
