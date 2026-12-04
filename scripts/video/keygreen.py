"""Green-screen key for the crow clips → transparent videos for the game.

Writes a lossless ProRes 4444 master (with alpha), then the two web encodes:
  OUT.webm  VP9 + alpha  (Chrome / Edge / Firefox)
  OUT.mov   HEVC + alpha (Safari)

usage: python3 -I scripts/video/keygreen.py IN.mp4 OUT_BASENAME [--from S] [--to S]
                 [--width 720] [--dx PX] [--dy PX]

Key: alpha from green dominance (G − max(R, B)) between two thresholds measured from the
clip's own background; despill pulls leftover green on edges back to max(R, B).
--dx/--dy shift the picture (to line one clip up with another).
"""
import argparse
import subprocess

import numpy as np

ap = argparse.ArgumentParser()
ap.add_argument('src')
ap.add_argument('out')
ap.add_argument('--from', dest='t0', type=float, default=0.0)
ap.add_argument('--to', dest='t1', type=float, default=None)
ap.add_argument('--width', type=int, default=720)
ap.add_argument('--dx', type=int, default=0)
ap.add_argument('--dy', type=int, default=0)
a = ap.parse_args()

probe = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries',
                        'stream=width,height,r_frame_rate', '-of', 'csv=p=0', a.src],
                       capture_output=True, text=True, check=True).stdout.strip().split(',')
sw, sh = int(probe[0]), int(probe[1])
fps = probe[2]
W = a.width
H = round(sh * W / sw / 2) * 2

trim = ['-ss', str(a.t0)] + (['-to', str(a.t1)] if a.t1 is not None else [])
dec = subprocess.Popen(['ffmpeg', '-v', 'error', *trim, '-i', a.src, '-an',
                        '-vf', f'scale={W}:{H}:flags=lanczos', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
                       stdout=subprocess.PIPE)
master = f'{a.out}.master.mov'
enc = subprocess.Popen(['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', f'{W}x{H}',
                        '-r', fps, '-i', '-', '-c:v', 'prores_ks', '-profile:v', '4444',
                        '-pix_fmt', 'yuva444p10le', master], stdin=subprocess.PIPE)

lo = hi = None
n = 0
while True:
    buf = dec.stdout.read(W * H * 3)
    if len(buf) < W * H * 3:
        break
    f = np.frombuffer(buf, np.uint8).reshape(H, W, 3).astype(np.float32)
    r, g, b = f[..., 0], f[..., 1], f[..., 2]
    dom = g - np.maximum(r, b)
    if lo is None:
        # Background dominance from the frame's border; subject edges start well below it.
        border = np.concatenate([dom[:8].ravel(), dom[-8:].ravel(), dom[:, :8].ravel(), dom[:, -8:].ravel()])
        bg = float(np.median(border))
        hi, lo = bg * 0.62, bg * 0.22
        print(f'background dominance {bg:.0f} → opaque below {lo:.0f}, clear above {hi:.0f}')
    alpha = np.clip((hi - dom) / (hi - lo), 0, 1)
    # Soften the matte edge a touch (3×3 box), then keep the core solid.
    pad = np.pad(alpha, 1, mode='edge')
    soft = sum(pad[y:y + H, x:x + W] for y in range(3) for x in range(3)) / 9
    alpha = np.where(alpha >= 0.999, 1.0, np.minimum(alpha, soft))
    # Despill: no channel-green above max(R, B) survives.
    g2 = np.minimum(g, np.maximum(r, b) + 6)
    out = np.dstack([r, g2, b, alpha * 255]).clip(0, 255).astype(np.uint8)
    if a.dx or a.dy:
        out = np.roll(out, (a.dy, a.dx), axis=(0, 1))
        if a.dy > 0: out[:a.dy] = out[a.dy]  # the rope keeps running off the top
        if a.dy < 0: out[a.dy:, :, 3] = 0
        if a.dx > 0: out[:, :a.dx, 3] = 0
        if a.dx < 0: out[:, a.dx:, 3] = 0
    enc.stdin.write(out.tobytes())
    n += 1
enc.stdin.close()
enc.wait()
dec.wait()
print(f'{n} frames {W}x{H} → {master}')

subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', master, '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p',
                '-b:v', '0', '-crf', '30', '-row-mt', '1', '-auto-alt-ref', '0', f'{a.out}.webm'], check=True)
subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', master, '-c:v', 'hevc_videotoolbox', '-alpha_quality', '0.8',
                '-q:v', '60', '-tag:v', 'hvc1', '-pix_fmt', 'bgra', f'{a.out}.mov'], check=True)
print(f'→ {a.out}.webm, {a.out}.mov')
