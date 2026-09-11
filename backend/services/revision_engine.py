import numpy as np
from sklearn.linear_model import LogisticRegression
from datetime import datetime

class MLRevisionEngine:
    def __init__(self):
        self.model = LogisticRegression(class_weight='balanced')
        self.is_trained = False
        
    def train(self, logs):
        # Features: [repetitions, easiness, interval, hours_since_last_review]
        if len(logs) < 5:
            return False 
        
        X = []
        y = []
        now = datetime.utcnow()
        for log in logs:
            hours_elapsed = (now - log.timestamp).total_seconds() / 3600.0
            X.append([log.repetitions, log.easiness, log.interval, hours_elapsed])
            y.append(1 if log.quality >= 3 else 0)
            
        if len(set(y)) < 2:
            return False
            
        self.model.fit(np.array(X), np.array(y))
        self.is_trained = True
        return True
        
    def predict_retention(self, topic_stats):
        if not self.is_trained:
            # Fallback exponential decay
            hours = topic_stats['hours_since']
            return max(0.1, np.exp(-hours / 24.0))
            
        X = np.array([[topic_stats['repetitions'], topic_stats['easiness'], topic_stats['interval'], topic_stats['hours_since']]])
        probs = self.model.predict_proba(X)[0]
        return probs[1] # Probability of recalling successfully
