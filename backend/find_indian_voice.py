import os
from dotenv import load_dotenv
load_dotenv()

from cartesia import Cartesia
client = Cartesia(api_key=os.environ.get('CARTESIA_API_KEY'))

print("=== ALL VOICES ===")
for v in client.voices.list():
    name = getattr(v, 'name', '')
    desc = getattr(v, 'description', '') or ''
    tags = getattr(v, 'language', '') or ''
    vid  = getattr(v, 'id', '')
    
    # Print any voice that looks Indian or South Asian
    keywords = ['india', 'indian', 'hindi', 'south asia', 'desi', 'bengali', 'telugu', 'tamil']
    if any(k in (name + desc + str(tags)).lower() for k in keywords):
        print(f"🇮🇳  ID={vid}  NAME={name}  DESC={desc}")
    else:
        # Print all female voices so we can pick the best
        female_kw = ['female', 'woman', 'girl', 'feminine', 'she']
        if any(k in (name + desc).lower() for k in female_kw):
            print(f"    ID={vid}  NAME={name}  DESC={desc[:80]}")
