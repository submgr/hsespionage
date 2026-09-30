#!/usr/bin/env python3
"""Clean a studio take: room-noise profile, then optional loudness fixes.

The recording starts with a short silence pad. That pad is the noise profile
and is cut out of both the raw preview and the cleaned file.
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

SR = 48000


def tool(name: str) -> str:
    found = shutil.which(name)
    if found:
        return found
    for folder in ('/opt/homebrew/bin', '/usr/local/bin'):
        candidate = Path(folder) / name
        if candidate.exists():
            return str(candidate)
    return name


FFMPEG = tool('ffmpeg')
FFPROBE = tool('ffprobe')


def fail(message: str) -> None:
    print(json.dumps({'ok': False, 'error': message}, ensure_ascii=False))
    raise SystemExit(1)


def run_ffmpeg(args: list[str], stdin: bytes | None = None) -> None:
    proc = subprocess.run(
        [FFMPEG, '-y', '-hide_banner', *args],
        input=stdin,
        capture_output=True,
    )
    if proc.returncode != 0:
        text = proc.stderr.decode('utf-8', errors='replace').strip().splitlines()
        tail = '\n'.join(text[-12:]) or 'ffmpeg завершился с ошибкой'
        raise RuntimeError(tail)


def read_mono(path: Path) -> 'numpy.ndarray':
    import numpy as np

    proc = subprocess.run(
        [FFMPEG, '-v', 'error', '-i', str(path), '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'],
        capture_output=True,
    )
    if proc.returncode != 0:
        text = proc.stderr.decode('utf-8', errors='replace').strip().splitlines()
        raise RuntimeError('\n'.join(text[-8:]) or 'Не удалось прочитать запись')
    if not proc.stdout:
        raise RuntimeError('Пустая запись')
    return np.frombuffer(proc.stdout, dtype=np.float32).copy()


def write_wav(samples: 'numpy.ndarray', path: Path) -> None:
    import numpy as np

    cleaned = np.nan_to_num(samples, nan=0.0, posinf=1.0, neginf=-1.0)
    clipped = np.clip(cleaned, -1.0, 1.0).astype(np.float32)
    run_ffmpeg(
        ['-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', 'pipe:0', '-c:a', 'pcm_s16le', str(path)],
        stdin=clipped.tobytes(),
    )


def duration_sec(path: Path) -> float:
    proc = subprocess.run(
        [FFPROBE, '-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', str(path)],
        capture_output=True,
        text=True,
    )
    try:
        return max(0.0, float(proc.stdout.strip()))
    except ValueError:
        return 0.0


def peak_db(path: Path) -> float | None:
    proc = subprocess.run(
        [FFMPEG, '-hide_banner', '-i', str(path), '-af', 'volumedetect', '-f', 'null', '-'],
        capture_output=True,
        text=True,
    )
    match = re.search(r'max_volume:\s*(-?(?:\d+(?:\.\d+)?|inf))\s*dB', proc.stderr)
    if not match or 'inf' in match.group(1):
        return None
    return float(match.group(1))


def spectral_gate(body, noise, amount_db: float):
    """Wiener gate using the recorded room pad as the noise profile."""
    import numpy as np

    if noise.size < SR // 10 or body.size == 0:
        return body
    noise_rms = float(np.sqrt(np.mean(np.square(noise))))
    if noise_rms < 1e-5:
        return body

    n_fft = 2048
    hop = 512
    window = np.hanning(n_fft).astype(np.float32)
    alpha = 1.0 + (amount_db / 12.0) * 1.6
    floor = 0.04

    def stft(samples):
        padded = np.pad(samples.astype(np.float32), (n_fft // 2, n_fft // 2))
        count = 1 + max(0, (len(padded) - n_fft) // hop)
        spec = np.empty((n_fft // 2 + 1, count), dtype=np.complex64)
        for index in range(count):
            frame = padded[index * hop:index * hop + n_fft]
            if len(frame) < n_fft:
                frame = np.pad(frame, (0, n_fft - len(frame)))
            spec[:, index] = np.fft.rfft(frame * window)
        return spec

    noise_spec = stft(noise)
    noise_mag = np.mean(np.abs(noise_spec), axis=1)
    spec = stft(body)
    mag = np.abs(spec)
    power = np.square(mag) + 1e-10
    noise_power = np.square(noise_mag)[:, None]
    gain = 1.0 - (alpha * noise_power) / power
    gain = np.clip(gain, floor, 1.0)
    # Soften musical noise by blending each frame with its neighbors.
    smooth = gain.copy()
    smooth[:, 1:-1] = 0.25 * gain[:, :-2] + 0.5 * gain[:, 1:-1] + 0.25 * gain[:, 2:]
    cleaned = mag * smooth * np.exp(1j * np.angle(spec))

    out = np.zeros(cleaned.shape[1] * hop + n_fft, dtype=np.float32)
    norm = np.zeros_like(out)
    for index in range(cleaned.shape[1]):
        frame = np.fft.irfft(cleaned[:, index]).astype(np.float32) * window
        start = index * hop
        out[start:start + n_fft] += frame
        norm[start:start + n_fft] += window * window
    out /= np.maximum(norm, 1e-8)
    start = n_fft // 2
    return out[start:start + len(body)]


def denoise_with_ffmpeg(src: Path, dst: Path, amount_db: float) -> None:
    strength = max(0.00002, min(0.004, amount_db * 0.00012))
    reduction = max(4.0, min(24.0, amount_db))
    run_ffmpeg([
        '-i', str(src),
        '-af', f'anlmdn=s={strength:.6f}:m=11,afftdn=nr={reduction:.2f}:nf=-38:tn=1',
        '-ac', '1', '-ar', str(SR), '-c:a', 'pcm_s16le', str(dst),
    ])


def adaptive_trim(src: Path, dst: Path, warnings: list[str]) -> None:
    """Drop silence only before the first sound and after the last one.

    Pauses in the middle stay. Cutting at the first gap used to throw away
    everything the person said after that breath.
    """
    import numpy as np

    samples = read_mono(src)
    win = int(0.03 * SR)
    hop = int(0.01 * SR)
    if samples.size < win * 2:
        shutil.copyfile(src, dst)
        return
    levels = []
    for index in range(0, samples.size - win, hop):
        segment = samples[index:index + win]
        levels.append(20 * np.log10(float(np.sqrt(np.mean(np.square(segment)))) + 1e-12))
    if not levels:
        shutil.copyfile(src, dst)
        return
    ordered = sorted(levels)
    noise_db = ordered[max(0, len(ordered) // 5 - 1)]
    signal_db = max(levels)
    if signal_db < noise_db + 12:
        warnings.append('Тишина почти не тише самого звука — края не обрезал.')
        shutil.copyfile(src, dst)
        return
    threshold = min(signal_db - 10, noise_db + 10)
    if threshold < noise_db + 8 or threshold > signal_db - 8:
        warnings.append('Не нашёл тихих краёв — оставил звук целиком.')
        shutil.copyfile(src, dst)
        return
    first = next((index for index, level in enumerate(levels) if level >= threshold), None)
    last = next((index for index in range(len(levels) - 1, -1, -1) if levels[index] >= threshold), None)
    if first is None or last is None or last <= first:
        shutil.copyfile(src, dst)
        return
    start = max(0, first * hop - int(0.04 * SR))
    end = min(samples.size, last * hop + win + int(0.12 * SR))
    if end - start < int(0.05 * SR) or end - start > samples.size - int(0.03 * SR):
        shutil.copyfile(src, dst)
        return
    write_wav(samples[start:end], dst)


def apply_loudnorm(src: Path, dst: Path) -> None:
    """EBU R128 loudness to -16 LUFS, the level used for the host voice."""
    probe = subprocess.run(
        [FFMPEG, '-hide_banner', '-i', str(src), '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json', '-f', 'null', '-'],
        capture_output=True,
        text=True,
    )
    start = probe.stderr.rfind('{')
    end = probe.stderr.rfind('}')
    if start < 0 or end <= start:
        raise RuntimeError('loudnorm')
    measured = json.loads(probe.stderr[start:end + 1])
    if str(measured.get('input_i')) in ('-inf', 'inf', 'nan', ''):
        raise RuntimeError('silence')
    run_ffmpeg([
        '-i', str(src),
        '-af', (
            'loudnorm=I=-16:TP=-1.5:LRA=11:'
            f"measured_I={measured['input_i']}:"
            f"measured_TP={measured['input_tp']}:"
            f"measured_LRA={measured['input_lra']}:"
            f"measured_thresh={measured['input_thresh']}:"
            f"offset={measured['target_offset']}:"
            'linear=true'
        ),
        '-ac', '1', '-ar', str(SR), '-c:a', 'pcm_s16le', str(dst),
    ])


def encode_compact(wav: Path, dst: Path) -> None:
    """Speech MP3, about 10 KB per second, instead of a full WAV."""
    if dst.suffix.lower() != '.mp3':
        if wav != dst:
            shutil.copyfile(wav, dst)
        return
    run_ffmpeg([
        '-i', str(wav),
        '-codec:a', 'libmp3lame', '-b:a', '80k',
        '-ac', '1', '-ar', '44100',
        str(dst),
    ])


def finish(src: Path, dst: Path, filters: list[str], normalize: bool) -> None:
    current = src
    temps: list[Path] = []
    try:
        if filters:
            filtered = Path(tempfile.mkstemp(suffix='.wav')[1])
            temps.append(filtered)
            run_ffmpeg([
                '-i', str(current),
                '-af', ','.join(filters),
                '-ac', '1', '-ar', str(SR), '-c:a', 'pcm_s16le', str(filtered),
            ])
            current = filtered

        if normalize:
            leveled = Path(tempfile.mkstemp(suffix='.wav')[1])
            temps.append(leveled)
            try:
                apply_loudnorm(current, leveled)
                current = leveled
            except Exception:
                peak = peak_db(current)
                if peak is not None:
                    gain = max(-12.0, min(18.0, -1.0 - peak))
                    if abs(gain) > 0.4:
                        run_ffmpeg([
                            '-i', str(current),
                            '-af', f'volume={gain:.2f}dB',
                            '-ac', '1', '-ar', str(SR), '-c:a', 'pcm_s16le', str(leveled),
                        ])
                        current = leveled

        length = duration_sec(current)
        if length < 0.04:
            raise RuntimeError('После обработки почти ничего не осталось. Запиши громче или выключи обрезку тишины.')
        fade_out = max(0.0, length - 0.018)
        fade_in = min(0.008, length / 4)
        fade_len = min(0.016, length / 4)
        run_ffmpeg([
            '-i', str(current),
            '-af', f'afade=t=in:d={fade_in:.4f},afade=t=out:st={fade_out:.4f}:d={fade_len:.4f},alimiter=limit=0.89:level=disabled',
            '-ac', '1', '-ar', str(SR), '-c:a', 'pcm_s16le', str(dst),
        ])
    finally:
        for temp in temps:
            temp.unlink(missing_ok=True)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument('src')
    parser.add_argument('dst')
    parser.add_argument('--dry', action='store_true')
    parser.add_argument('--head', type=float, default=0.5)
    parser.add_argument('--noise', type=float, default=0.35)
    parser.add_argument('--denoise-db', type=float, default=0.0)
    parser.add_argument('--highpass', action='store_true')
    parser.add_argument('--presence', action='store_true')
    parser.add_argument('--compress', action='store_true')
    parser.add_argument('--trim', action='store_true')
    parser.add_argument('--crop-start', type=float, default=0.0)
    parser.add_argument('--crop-end', type=float, default=0.0)
    parser.add_argument('--normalize', action='store_true')
    args = parser.parse_args()

    src = Path(args.src)
    dst = Path(args.dst)
    if not src.exists():
        fail('Файл записи не найден')
    dst.parent.mkdir(parents=True, exist_ok=True)

    warnings: list[str] = []
    head = max(0.0, args.head)
    noise_len = max(0.0, min(args.noise, head))

    try:
        samples = read_mono(src)
    except Exception as exc:  # numpy or ffmpeg
        fail(str(exc))

    head_n = min(len(samples), int(head * SR))
    noise_n = min(len(samples), int(noise_len * SR))
    body = samples[head_n:]
    if body.size < int(0.05 * SR):
        fail('Запись короче паузы на шум. Дождись красного сигнала и тогда издавай звук.')
    manual_crop = args.crop_end > args.crop_start + 0.05
    if manual_crop:
        start_n = min(len(body), max(0, int(args.crop_start * SR)))
        end_n = min(len(body), max(0, int(args.crop_end * SR)))
        if end_n - start_n < int(0.05 * SR):
            fail('Слишком короткий кусок. Раздвинь края.')
        body = body[start_n:end_n]

    with tempfile.TemporaryDirectory(prefix='studio-') as folder:
        staged = Path(folder) / 'body.wav'
        if not args.dry and args.denoise_db > 0:
            try:
                import numpy as np

                noise = samples[:noise_n]
                rms = float(np.sqrt(np.mean(np.square(noise)))) if noise.size else 0.0
                if rms < 1e-4:
                    warnings.append('В паузе почти не слышно комнаты — шумодав почти ничего не снял.')
                    write_wav(body, staged)
                else:
                    write_wav(spectral_gate(body, noise, args.denoise_db), staged)
            except Exception as exc:
                warnings.append(f'Спектральный шумодав не сработал, включён запасной: {exc}')
                write_wav(body, staged)
                fallback = Path(folder) / 'fallback.wav'
                try:
                    denoise_with_ffmpeg(staged, fallback, args.denoise_db)
                    staged = fallback
                except Exception as fallback_exc:
                    warnings.append(f'Запасной шумодав тоже не сработал: {fallback_exc}')
        else:
            write_wav(body, staged)

        filters: list[str] = []
        if not args.dry:
            if args.highpass:
                filters.append('highpass=f=75:poles=2')
            if args.presence:
                filters.append('equalizer=f=2800:t=q:w=1.1:g=2.5')
            if args.compress:
                filters.append('acompressor=threshold=-18dB:ratio=2.8:attack=8:release=90:makeup=2:knee=3')

        shaped = staged
        if filters:
            shaped = Path(folder) / 'shaped.wav'
            try:
                run_ffmpeg([
                    '-i', str(staged),
                    '-af', ','.join(filters),
                    '-ac', '1', '-ar', str(SR), '-c:a', 'pcm_s16le', str(shaped),
                ])
            except Exception as exc:
                fail(str(exc))

        if not args.dry and args.trim and not manual_crop:
            trimmed = Path(folder) / 'trimmed.wav'
            try:
                adaptive_trim(shaped, trimmed, warnings)
                shaped = trimmed
            except Exception as exc:
                warnings.append(f'Не получилось обрезать тишину: {exc}')

        wav_dst = dst if dst.suffix.lower() != '.mp3' else Path(folder) / 'final.wav'
        try:
            finish(shaped, wav_dst, [], normalize=not args.dry)
            if dst.suffix.lower() == '.mp3':
                encode_compact(wav_dst, dst)
        except Exception as exc:
            fail(str(exc))

    length_ms = int(duration_sec(dst) * 1000)
    if length_ms < 40:
        fail('После обработки почти ничего не осталось.')
    print(json.dumps({
        'ok': True,
        'durationMs': length_ms,
        'warnings': warnings,
    }, ensure_ascii=False))


STUDIO_PORT = 47632


def serve() -> None:
    """Local-only worker. Nuxt starts it; nothing outside this machine can connect."""
    import socket
    server = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    server.bind(('127.0.0.1', STUDIO_PORT))
    server.listen(8)
    while True:
        conn, _addr = server.accept()
        try:
            chunks: list[bytes] = []
            while True:
                part = conn.recv(65536)
                if not part:
                    break
                chunks.append(part)
                if b'\n' in part:
                    break
            payload = json.loads(b''.join(chunks).split(b'\n', 1)[0].decode('utf-8'))
            args = [str(item) for item in (payload.get('args') or [])]
            proc = subprocess.run(
                [sys.executable, '-u', str(Path(__file__).resolve()), *args],
                capture_output=True,
                text=True,
            )
            line = ''
            for candidate in reversed(proc.stdout.splitlines()):
                if candidate.strip().startswith('{'):
                    line = candidate.strip()
                    break
            if not line:
                line = json.dumps({'ok': False, 'error': (proc.stderr or 'пустой ответ')[-400:]}, ensure_ascii=False)
            conn.sendall((line + '\n').encode('utf-8'))
        except Exception as exc:
            try:
                conn.sendall((json.dumps({'ok': False, 'error': str(exc)}, ensure_ascii=False) + '\n').encode('utf-8'))
            except Exception:
                pass
        finally:
            conn.close()


if __name__ == '__main__':
    if '--serve' in sys.argv:
        serve()
    try:
        main()
    except SystemExit:
        raise
    except Exception as exc:
        print(json.dumps({'ok': False, 'error': str(exc)}, ensure_ascii=False))
        sys.exit(1)
