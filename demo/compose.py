"""Cuts the recorded scenes to the voice, adds captions, and encodes once. Reads demo/cut.json."""
import json, os, re, subprocess, sys
import cards
A = cards.APP; AW, AH = A[2] - A[0], A[3] - A[1]
FADE, LEAD, TAIL = 0.3, 0.3, 0.3
run = lambda *a: subprocess.run(a, check=True)
dur = lambda f: float(subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]))
cards.main('cards'); os.makedirs('out', exist_ok=True); os.makedirs('tmp', exist_ok=True)
cut = json.load(open('demo/cut.json')); script = json.load(open('demo/script.json'))
n = len(script); vo = [dur(f'vo/{s["id"]}.wav') for s in script]; L = [v + LEAD + TAIL for v in vo]
at = [sum(L[:i]) - FADE * i for i in range(n)]; total = at[-1] + L[-1]

# each scene: [clip, from, to, share of the scene]; the piece is sped up or held to fill its share
for s, l in zip(script, L):
    c = cut[s['id']]; out = f'tmp/{s["id"]}.mkv'; enc = ['-r', '30', '-c:v', 'libx264', '-preset', 'ultrafast', '-qp', '0', '-pix_fmt', 'yuv420p', '-an', out]
    if 'card' in c:
        run('ffmpeg', '-v', 'error', '-y', '-loop', '1', '-framerate', '30', '-t', f'{l:.3f}', '-i', f'cards/{c["card"]}.png', '-vf', 'setsar=1', *enc); continue
    inp, fc = [], ''
    for k, (f, a, b, share) in enumerate(c['cuts']):
        want = l * share; rate = (b - a) / want
        # whole clip first, so a still screen (no new frames recorded) is held, not skipped
        inp += ['-i', f'rec/{f}']
        fc += (f'[{k}:v]fps=60,tpad=stop_mode=clone:stop_duration=60,trim={a}:{b},setpts=(PTS-STARTPTS)/{rate:.5f},fps=30,'
               f'tpad=stop_mode=clone:stop_duration=2,trim=0:{want:.4f},setpts=PTS-STARTPTS,'
               f'scale={AW}:{AH}:flags=lanczos,setsar=1[p{k}];')
    m = len(c['cuts']); inp += ['-i', f'cards/frame{"-badge" if c.get("badge") else ""}.png']
    fc += ''.join(f'[p{k}]' for k in range(m)) + f'concat=n={m}:v=1:a=0,pad=1080:1920:{A[0]}:{A[1]}:color=0x07090D[v];[v][{m}:v]overlay=0:0[o]'
    run('ffmpeg', '-v', 'error', '-y', *inp, '-filter_complex', fc, '-map', '[o]', '-t', f'{l:.3f}', *enc)

# captions: the spoken words, a line or two at a time, timed by length
def chunks(t):
    out = []
    for sent in re.findall(r'[^.?!]+[.?!]+(?:\s|$)', t.replace('pitchook dot x y z', 'pitchook.xyz#').replace('pitchook.xyz', 'pitchook․xyz').replace('#', '')):
        words, cur = sent.split(), ''
        for w in words:
            if cur and len(cur) + len(w) > 62: out.append(cur); cur = ''
            cur = (cur + ' ' + w).strip()
        if out and len(cur) < 14 and len(out[-1]) + len(cur) < 76: out[-1] += ' ' + cur
        else: out.append(cur)
    return [c.replace('․', '.') for c in out]
ts = lambda t, c=',': f'{int(t//3600):02}:{int(t%3600//60):02}:{int(t%60):02}{c}{int(t%1*1000):03}'
ats = lambda t: f'{int(t//3600)}:{int(t%3600//60):02}:{t%60:05.2f}'
srt, ass, k = '', '', 0
for i, s in enumerate(script):
    cs = chunks(s['vo']); w = [len(c) + 6 for c in cs]; t = at[i] + LEAD
    for c, x in zip(cs, w):
        e = t + vo[i] * x / sum(w); k += 1
        srt += f'{k}\n{ts(t)} --> {ts(e)}\n{c}\n\n'; ass += f'Dialogue: 0,{ats(t)},{ats(e)},C,,0,0,0,,{c}\n'; t = e
open('out/tilt-demo.srt', 'w').write(srt)
open('tmp/c.ass', 'w').write('[Script Info]\nScriptType: v4.00+\nPlayResX: 1080\nPlayResY: 1920\nWrapStyle: 0\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n'
  'Style: C,Inter,50,&H00FFFFFF,&H00FFFFFF,&H4D000000,&H4D000000,1,0,0,0,100,100,0,0,3,14,0,2,60,60,90,1\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n' + ass)
inp = []
for s in script: inp += ['-i', f'tmp/{s["id"]}.mkv']
for s in script: inp += ['-i', f'vo/{s["id"]}.wav']
fc, p = '', '[0:v]'
for i in range(1, n):
    fc += f'{p}[{i}:v]xfade=transition=fade:duration={FADE}:offset={at[i]:.3f}[x{i}];'; p = f'[x{i}]'
fc += f'{p}ass=tmp/c.ass:fontsdir=app/assets/fonts,format=yuv420p[v];'
for i in range(n): fc += f'[{n+i}:a]aresample=48000,adelay={int((at[i]+LEAD)*1000)}:all=1[a{i}];'
fc += ''.join(f'[a{i}]' for i in range(n)) + f'amix=inputs={n}:normalize=0,apad,atrim=0:{total:.3f},loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000,asplit[m][w]'
run('ffmpeg', '-v', 'warning', '-y', *inp, '-filter_complex', fc, '-map', '[v]', '-map', '[m]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-t', f'{total:.3f}', 'out/tilt-demo-vertical.mp4', '-map', '[w]', '-ac', '1', 'out/voiceover.wav')
for i, s in enumerate(script):
    for j, q in enumerate((0.3, 0.75)): run('ffmpeg', '-v', 'error', '-y', '-ss', f'{at[i]+L[i]*q:.2f}', '-i', 'out/tilt-demo-vertical.mp4', '-frames:v', '1', '-vf', 'scale=540:-1', f'out/still-{s["id"]}-{j}.jpg')
print('total', round(total, 2))
