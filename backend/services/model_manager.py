from collections import OrderedDict
import logging
import gc

logging.basicConfig(level=logging.INFO)

class ModelManager:
    def __init__(self, max_capacity=3):
        self.cache = OrderedDict()
        self.max_capacity = max_capacity
        self.logger = logging.getLogger(__name__)

    def get_model(self, model_key, loader_func):
        if model_key in self.cache:
            self.logger.info(f"🚀 [CACHE HIT] Loading {model_key} from memory instantly.")
            self.cache.move_to_end(model_key)
            return self.cache[model_key]

        self.logger.info(f"⏳ [CACHE MISS] Loading {model_key} from disk... (This occurs only once)")
        model = loader_func()
        
        self.cache[model_key] = model
        self.cache.move_to_end(model_key)
        
        if len(self.cache) > self.max_capacity:
            oldest_key, oldest_model = self.cache.popitem(last=False)
            self.logger.info(f"🧹 Evicting {oldest_key} from memory to free up resources.")
            del oldest_model
            gc.collect()
            try:
                import torch
                if torch.cuda.is_available():
                    torch.cuda.empty_cache()
            except ImportError:
                pass

        return model

# Global singleton to be used across all services
model_manager = ModelManager(max_capacity=3)
