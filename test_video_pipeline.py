import requests
import time
import json

API_URL = "http://localhost:8000"
VIDEO_PATH = r"C:\Users\amshu\Downloads\video.mp4"

def test_pipeline():
    print(f"Starting test for video: {VIDEO_PATH}")
    
    # 1. Trigger processing
    payload = {
        "video_path": VIDEO_PATH,
        "subject": "Physics",
        "topic": "Newton's Laws"
    }
    
    try:
        resp = requests.post(f"{API_URL}/api/video-notes/process-local", json=payload)
        resp.raise_for_status()
        data = resp.json()
        job_id = data.get("job_id")
        print(f"Job started! ID: {job_id}")
    except Exception as e:
        print(f"Error starting job: {e}")
        return

    # 2. Poll status
    while True:
        try:
            status_resp = requests.get(f"{API_URL}/api/video-notes/result/{job_id}")
            status_data = status_resp.json()
            
            if "error" in status_data:
                # If job is still processing, result endpoint might return error
                if status_data.get("status") == "processing":
                    print(f"Processing... {status_data.get('progress')}% - {status_data.get('error')}")
                else:
                    print(f"Job error: {status_data.get('error')}")
                    break
            
            if status_data.get("status") == "completed":
                print("Job COMPLETED!")
                print("Result summary:")
                print(f"- Title: {status_data['result'].get('title')}")
                print(f"- Sections: {status_data['result'].get('total_sections')}")
                print(f"- Images: {len(status_data['result'].get('images', []))}")
                break
            
            # Since result endpoint doesn't give partial progress unless it's an error,
            # we should also check the status endpoint if needed, but here we just wait.
            print("Waiting for completion...")
            time.sleep(5)
            
        except Exception as e:
            print(f"Polling error: {e}")
            break

if __name__ == "__main__":
    test_pipeline()
