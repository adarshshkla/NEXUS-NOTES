
# Import the summarization pipeline
from transformers import pipeline

# Load pre-trained BART summarization model
print("Loading Summarization Model (BART)...")
summarizer = pipeline("summarization", model="facebook/bart-large-cnn")

# Function to summarize text
def summarize_text(text, max_length=None, min_length=None):
    """
    Summarizes a given long text using BART model.

    Args:
        text (str): Input text
        max_length (int): Max summary length
        min_length (int): Min summary length

    Returns:
        None (prints summaries)
    """

    # Clean text
    text = " ".join(text.split())

    # Auto-adjust length
    if not max_length:
        max_length = min(len(text) // 3, 150)
    if not min_length:
        min_length = max(30, max_length // 3)

    # 1. Default summary
    summary_1 = summarizer(
        text,
        max_length=max_length,
        min_length=min_length,
        do_sample=False
    )

    # 2. High randomness (creative)
    summary_2 = summarizer(
        text,
        max_length=max_length,
        min_length=min_length,
        do_sample=True,
        temperature=0.9
    )

    # 3. Conservative (structured)
    summary_3 = summarizer(
        text,
        max_length=max_length,
        min_length=min_length,
        do_sample=False,
        num_beams=5
    )

    # 4. Diverse sampling
    summary_4 = summarizer(
        text,
        max_length=max_length,
        min_length=min_length,
        do_sample=True,
        top_k=50,
        top_p=0.95
    )

    # Print results
    print("\nOriginal Text:\n")
    print(text)

    print("\nSummaries:\n")
    print("Default:\n", summary_1[0]['summary_text'], "\n")
    print("High randomness:\n", summary_2[0]['summary_text'], "\n")
    print("Conservative:\n", summary_3[0]['summary_text'], "\n")
    print("Diverse sampling:\n", summary_4[0]['summary_text'], "\n")


# Example input text
long_text = """
Artificial Intelligence (AI) is a rapidly evolving field of computer science focused on
creating intelligent machines capable of mimicking human cognitive functions such as
learning, problem-solving, and decision-making. In recent years, AI has significantly
impacted various industries, including healthcare, finance, education, and entertainment.

AI-powered applications, such as chatbots, self-driving cars, and recommendation systems,
have transformed the way we interact with technology. Machine learning and deep learning,
subsets of AI, enable systems to learn from data and improve over time without explicit
programming.

However, AI also poses ethical challenges, such as bias in decision-making and concerns
over job displacement. As AI technology continues to advance, it is crucial to balance
innovation with ethical considerations to ensure responsible development and deployment.
"""

# Run summarization
summarize_text(long_text)