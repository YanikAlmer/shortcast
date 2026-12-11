"""Shared helpers for the OpenTSLM readers (docs/course/opentslm-plan.md, tasks T3 and T4).

Runs in the separate environment described in experiments/tslm/setup.md, not in the project venv.
The Hugging Face token comes from the environment (HF_TOKEN); the base models are gated.

A sample is built exactly as OpenTSLM's own TSQADataset and M4QADataset build theirs (opentslm 0.1.0):
the series is normalised to mean 0 and standard deviation 1, the two statistics go into the text in
front of the series, and the question is split into a pre-prompt and a post-prompt.
"""
from __future__ import annotations

import os
import re
import time

import torch
from opentslm import OpenTSLM
from opentslm.model_config import PATCH_SIZE
from opentslm.prompt.full_prompt import FullPrompt
from opentslm.prompt.text_prompt import TextPrompt
from opentslm.prompt.text_time_series_prompt import TextTimeSeriesPrompt
from opentslm.time_series_datasets.util import extend_time_series_to_match_patch_size_and_aggregate

# The Trend question of the TSQA training set (ChengsenWang/TSQA), word for word.
TREND_QUESTION = """Given the following definitions:
Constant trend: The time series does not show any significant increase or decrease over time.
Upward trend: The time series consistently increases over time.
Downward trend: The time series consistently decreases over time.
Select one of the following answers that best describes the provided time series:
(a) This time series has a constant trend.
(b) This time series has an upward trend.
(c) This time series has a downward trend.
Only answer (a), (b), or (c)."""
TREND_POST = "Predict the Trend Answer:"
TREND_CHOICE = {"a": "flat", "b": "rising", "c": "falling"}

CAPTION_PRE = "You are an expert in time series analysis."
CAPTION_POST = "Please generate a detailed caption for this time-series, describing it as accurately as possible."

_CHOICE = re.compile(r"\(([abc])\)")


def load(repo_id: str, device: str | None = None):
    """A pretrained checkpoint on the GPU. Downloads the gated base model on first use."""
    if not (os.environ.get("HF_TOKEN") or os.environ.get("HUGGING_FACE_HUB_TOKEN")):
        raise SystemExit("HF_TOKEN is not set; the Gemma and Llama base models are gated")
    device = device or ("cuda" if torch.cuda.is_available() else "cpu")
    _work_around_upstream_bugs()
    return OpenTSLM.load_pretrained(repo_id, device=device)


def _work_around_upstream_bugs() -> None:
    """Two bugs of opentslm 0.1.0 that have open fixes upstream, patched here instead of in site-packages.

    1. Flamingo checkpoints fail to load: the encoder is wrapped in a SimpleNamespace, which has no
       requires_grad_ (StanfordBDHG/OpenTSLM pull request 47). Pass the encoder itself, as that fix does.
    2. gemma-3-1b checkpoints point at the base model google/gemma-3-1b, which does not exist; the base
       is google/gemma-3-1b-pt (pull request 56).
    """
    import opentslm.model.llm.OpenTSLMFlamingo as flamingo
    flamingo.SimpleNamespace = lambda visual: visual

    # Same pull request: OpenTSLMFlamingo.generate passes eos_token_id and pad_token_id, which
    # open_flamingo's Flamingo.generate does not accept. Drop them, as the fix does.
    wrapped = flamingo.TimeSeriesFlamingoWithTrainableEncoder
    if not getattr(wrapped.generate, "_patched", False):
        inner = wrapped.generate

        def generate_without_token_ids(self, *args, eos_token_id=None, pad_token_id=None, **kwargs):
            return inner(self, *args, **kwargs)

        generate_without_token_ids._patched = True
        wrapped.generate = generate_without_token_ids

    # A Flamingo checkpoint holds the whole language model (9.5 GB for a 1B base) and upstream loads it
    # straight onto the GPU next to the model itself, which overflows a 12 GB card. Stage it in system
    # memory instead; the weights that end up in the model are the same.
    cls = flamingo.OpenTSLMFlamingo
    if not getattr(cls.load_from_file, "_patched", False):
        def load_from_file_via_cpu(self, path: str = "best_model.pt"):
            checkpoint = torch.load(path, map_location="cpu")
            state = checkpoint["llm"] if "llm" in checkpoint else checkpoint["model_state"]
            if all(k.startswith("model.") for k in state):
                state = {k.replace("model.", "", 1): v for k, v in state.items()}
            missing, unexpected = self.load_state_dict(state, strict=False)
            print(f"Flamingo checkpoint loaded via CPU: {len(missing)} missing keys, {len(unexpected)} unexpected keys")
            if missing:
                print("   missing, first five:", missing[:5])
            del checkpoint, state
            self.to(self.device)

        load_from_file_via_cpu._patched = True
        cls.load_from_file = load_from_file_via_cpu

    original = OpenTSLM._get_base_llm_id
    if getattr(original, "_patched", False):
        return

    def base_llm_id(repo_id: str) -> str:
        if repo_id.split("/")[-1].startswith("gemma-3-1b"):
            return "google/gemma-3-1b-pt"
        return original(repo_id)

    base_llm_id._patched = True
    OpenTSLM._get_base_llm_id = staticmethod(base_llm_id)


def stretch(values: list[float], n: int) -> list[float]:
    """Linear interpolation of a series onto n evenly spaced points (first and last value kept)."""
    if len(values) == n:
        return [float(v) for v in values]
    out = []
    for i in range(n):
        x = i * (len(values) - 1) / (n - 1)
        lo = int(x)
        hi = min(lo + 1, len(values) - 1)
        out.append(values[lo] + (values[hi] - values[lo]) * (x - lo))
    return out


def sample(values: list[float], pre: str, post: str, *, tsqa_style: bool = True) -> dict:
    """One model input from raw counts, normalised and worded as in OpenTSLM's training code."""
    series = torch.tensor(values, dtype=torch.float32)
    mean, std = series.mean().item(), series.std().item()   # torch's std is the sample std, as in training
    if tsqa_style:   # TSQADataset: always divides, text ends with a full stop
        normalised = (series - mean) / (std + 1e-8)
        text = f"This is the time series, it has mean {mean:.4f} and std {std:.4f}."
    else:            # M4QADataset: text ends with a colon
        normalised = (series - mean) / std if std > 0 else series - mean
        text = f"This is the time series, it has mean {mean:.4f} and std {std:.4f}:"
    return FullPrompt(TextPrompt(pre.strip()), [TextTimeSeriesPrompt(text, normalised.tolist())],
                      TextPrompt(post.strip())).to_dict()


def trend_sample(values: list[float]) -> dict:
    return sample(values, TREND_QUESTION, TREND_POST, tsqa_style=True)


def caption_sample(values: list[float]) -> dict:
    return sample(values, CAPTION_PRE, CAPTION_POST, tsqa_style=False)


def generate(model, samples: list[dict], max_new_tokens: int = 20, **kwargs) -> tuple[list[str], float]:
    """Model text for each sample, one at a time (as the README quickstart does), and seconds per sample.

    Greedy decoding unless the caller passes do_sample=True: the base models' own generation settings
    sample (Gemma 3: top-k 64, top-p 0.95), which wraps a right answer in stray tokens.
    """
    kwargs.setdefault("do_sample", False)
    budget = kwargs.pop("budget_seconds", None)   # stop early when the wall time runs out; returns what is done
    out = []
    t0 = time.perf_counter()
    with torch.no_grad():
        for s in samples:
            if budget is not None and time.perf_counter() - t0 > budget:
                break
            batch = extend_time_series_to_match_patch_size_and_aggregate([dict(s)], patch_size=PATCH_SIZE)
            out.append(model.generate(batch, max_new_tokens=max_new_tokens, **kwargs)[0])
    return out, (time.perf_counter() - t0) / max(len(out), 1)


def wilson(right: int, n: int, z: float = 1.96) -> tuple[float, float]:
    """95% Wilson interval of a share."""
    if n == 0:
        return 0.0, 1.0
    p = right / n
    centre = (p + z * z / (2 * n)) / (1 + z * z / n)
    half = z * ((p * (1 - p) / n + z * z / (4 * n * n)) ** 0.5) / (1 + z * z / n)
    return max(0.0, centre - half), min(1.0, centre + half)


def parse_choice(text: str) -> str | None:
    """The first (a), (b) or (c) in the model's text, or None when there is none."""
    m = _CHOICE.search(text)
    return m.group(1) if m else None


def peak_gpu_mb() -> float:
    return torch.cuda.max_memory_allocated() / 2**20 if torch.cuda.is_available() else 0.0
