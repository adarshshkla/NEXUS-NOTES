import os
from cartesia import Cartesia
from dotenv import load_dotenv

load_dotenv()
client = Cartesia(api_key=os.environ.get('CARTESIA_API_KEY'))

try:
    print("Testing SSML...")
    client.tts.bytes(
        model_id='sonic-english',
        transcript='<emotion value="happy"/> Hello world!',
        voice_id='79a125e8-cd45-4c13-8a67-188112f4dd22',
        output_format={'container': 'wav', 'encoding': 'pcm_f32le', 'sample_rate': 44100}
    )
    print('SSML success')
except Exception as e:
    print('SSML failed:', e)

try:
    print("Testing experimental voice controls...")
    client.tts.bytes(
        model_id='sonic-english',
        transcript='Hello world!',
        voice_id='79a125e8-cd45-4c13-8a67-188112f4dd22',
        output_format={'container': 'wav', 'encoding': 'pcm_f32le', 'sample_rate': 44100},
        _experimental_voice_controls={"emotion": ["positivity:high"]}
    )
    print('Controls success')
except Exception as e:
    print('Controls failed:', e)
