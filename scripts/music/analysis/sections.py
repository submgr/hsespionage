"""Section boundaries via spectral novelty + band energies.
usage: python3 -I sections.py FILE [from_s to_s]"""
import subprocess, sys
import numpy as np

path = sys.argv[1]
lo_t = float(sys.argv[2]) if len(sys.argv) > 2 else 0
hi_t = float(sys.argv[3]) if len(sys.argv) > 3 else 1e9
sr = 22050
raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-ac', '1', '-ar', str(sr), '-f', 'f32le', '-'],
                     capture_output=True, check=True).stdout
x = np.frombuffer(raw, dtype=np.float32)
hop = int(0.25 * sr)
win = 4096
frames = []
for i in range(0, len(x) - win, hop):
    s = np.abs(np.fft.rfft(x[i:i + win] * np.hanning(win)))
    frames.append(s)
S = np.array(frames)
freqs = np.fft.rfftfreq(win, 1 / sr)
# log-spaced bands for a compact timbre vector
edges = np.geomspace(40, 10000, 25)
B = np.array([[np.log(S[t, (freqs >= edges[k]) & (freqs < edges[k + 1])].sum() + 1e-6) for k in range(24)] for t in range(len(S))])
low = B[:, :6].mean(1); mid = B[:, 6:16].mean(1); high = B[:, 16:].mean(1)
# novelty: distance between mean timbre of the 3 s before and after each point
w = 12
nov = np.zeros(len(B))
for t in range(w, len(B) - w):
    a = B[t - w:t].mean(0); b = B[t:t + w].mean(0)
    nov[t] = np.linalg.norm(a - b)
top = np.argsort(nov)[::-1]
picked = []
for t in top:
    if all(abs(t - p) > 16 for p in picked):
        picked.append(t)
    if len(picked) >= 10:
        break
print(path.split('/')[-1], 'top section changes:')
for t in sorted(picked):
    ts = t * 0.25
    print(f'  {int(ts//60)}:{ts%60:05.2f} ({ts:6.2f}s) novelty={nov[t]:.2f}  low {low[t-w:t].mean():.2f}->{low[t:t+w].mean():.2f}  mid {mid[t-w:t].mean():.2f}->{mid[t:t+w].mean():.2f}  high {high[t-w:t].mean():.2f}->{high[t:t+w].mean():.2f}')
if len(sys.argv) > 2:
    print('detail (0.5s): t  low mid high  novelty')
    for t in range(0, len(B), 2):
        ts = t * 0.25
        if lo_t <= ts <= hi_t:
            print(f'  {ts:6.1f}  {low[t]:5.2f} {mid[t]:5.2f} {high[t]:5.2f}  {nov[t]:.2f}')
