import json, os
import numpy as np, soundfile as sf
from kokoro import KPipeline
os.makedirs('vo', exist_ok=True)
p = KPipeline(lang_code='a')
for s in json.load(open('demo/script.json')):
    text = s['vo'].replace('cbBTC', 'C B B T C').replace('3D', 'three D')
    a = np.concatenate([np.asarray(r.audio) for r in p(text, voice='am_michael', speed=1.0)])
    sf.write(f"vo/{s['id']}.wav", a, 24000)
    print(s['id'], round(len(a) / 24000, 2))
