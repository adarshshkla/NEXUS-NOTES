import sys
import urllib.request
import urllib.parse
import os
import tempfile
from pathlib import Path
import ssl

url = "https://ncert.nic.in/textbook/pdf/lemh101.pdf"
headers = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"}

print(f"Python Version: {sys.version}")
print(f"Current Directory: {os.getcwd()}")
print(f"Temp Directory: {tempfile.gettempdir()}")

try:
    print(f"\n--- Testing urllib with URL: {url} ---")
    request = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(request, timeout=60) as response:
        print("Success opening URL with urllib")
        data = response.read()
        print(f"Read {len(data)} bytes")
except Exception as e:
    print(f"urllib Error: {e}")

try:
    import httpx
    print(f"\n--- Testing httpx with URL: {url} ---")
    with httpx.Client(follow_redirects=True, verify=False) as client:
        response = client.get(url, headers=headers, timeout=60)
        print(f"httpx Status: {response.status_code}")
        if response.status_code == 200:
            print(f"Read {len(response.content)} bytes")
except ImportError:
    print("\nhttpx not installed")
except Exception as e:
    print(f"httpx Error: {e}")
