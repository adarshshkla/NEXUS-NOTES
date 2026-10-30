import os
import sys
from pathlib import Path
from dotenv import load_dotenv

# Simulate the same loading logic as main.py
backend_dir = Path("backend")
env_path = backend_dir / ".env"

print(f"Checking for .env at: {env_path.absolute()}")
if env_path.exists():
    print("File exists!")
    load_dotenv(dotenv_path=env_path)
    
    keys_to_check = ["GROQ_API_KEY", "GEMINI_API_KEY", "GEMINI_API_KEY_2", "OPENAI_API_KEY","SARVAM_API_KEY"]
    for key in keys_to_check:
        val = os.environ.get(key)
        if val:
            print(f"{key}: LOADED (starts with {val[:10]}...)")
        else:
            print(f"{key}: NOT FOUND")
else:
    print("File DOES NOT exist!")

print("\nDone.")
