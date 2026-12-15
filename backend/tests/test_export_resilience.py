from __future__ import annotations

import threading
import time

from app.core.job_queue import recipe_needs_backend_ai
from app.core.recipe import AiDenoiseSettings, EditRecipe
from app.models.registry import _LockedOrtSession


def test_locked_ort_session_serializes_concurrent_runs() -> None:
    active_inside = 0
    max_concurrent = 0
    probe_lock = threading.Lock()

    class FakeSession:
        def run(self, *_args, **_kwargs):
            nonlocal active_inside, max_concurrent
            with probe_lock:
                active_inside += 1
                if active_inside > max_concurrent:
                    max_concurrent = active_inside
            time.sleep(0.02)
            with probe_lock:
                active_inside -= 1
            return ["ok"]

        def get_inputs(self):
            return []

        def get_outputs(self):
            return []

        def get_providers(self):
            return ["DmlExecutionProvider"]

    wrapped = _LockedOrtSession(FakeSession())
    threads = [threading.Thread(target=lambda: wrapped.run(None, {})) for _ in range(6)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()

    # Must strictly serialize DirectML .run() calls (max_concurrent == 1)
    assert max_concurrent == 1


def test_recipe_needs_backend_ai_handles_ai_denoise_cleanly() -> None:
    base = EditRecipe()
    assert recipe_needs_backend_ai(base) is False

    rec_denoise = EditRecipe(aiDenoise=AiDenoiseSettings(enabled=True, luminance=0.45, color=0.5))
    assert recipe_needs_backend_ai(rec_denoise) is True

    rec_zero = EditRecipe(aiDenoise=AiDenoiseSettings(enabled=True, luminance=0.0, color=0.0))
    assert recipe_needs_backend_ai(rec_zero) is False
