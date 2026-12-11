# OpenTSLM environment (task T3)

A separate Python 3.12 environment for the OpenTSLM readers. It is not the project venv, and nothing here goes into `pipeline/requirements.txt`. Checked on 6 Dec 2026 on Windows 11 with an RTX 4070 SUPER (12 GB, driver 610.88). The install works natively on Windows; WSL2 and Colab were not needed.

## Install

From the root of the main checkout, with [uv](https://docs.astral.sh/uv/). Create it once there; a git worktree uses the same environment by path instead of its own copy:

```
uv venv --python 3.12 experiments/tslm/.venv
uv pip install --python experiments/tslm/.venv/Scripts/python.exe torch==2.9.1 torchvision==0.24.1 --index-url https://download.pytorch.org/whl/cu128
uv pip install --python experiments/tslm/.venv/Scripts/python.exe opentslm==0.1.0 transformers==4.57.3 tokenizers==0.22.1 huggingface-hub==0.36.0 peft==0.18.0 datasets==4.4.1
```

`.venv/` is already in `.gitignore`. The download is about 4 GB.

**The pins matter.** `opentslm` 0.1.0 only asks for `transformers>=4.25`, so a plain `pip install opentslm` pulls transformers 5.x. With transformers 5.26 the model loads without an error and answers in random tokens: 5% right on its own test set. The pins above are the versions in OpenTSLM's own `uv.lock`. With them the same checkpoint reaches 57%.

## Access

The checkpoints on Hugging Face are small adapters; the base models are gated.

| Base model | Access on 6 Dec 2026 |
|---|---|
| `google/gemma-3-270m`, `google/gemma-3-1b-pt` | granted |
| `meta-llama/Llama-3.2-1B` | not granted yet (HTTP 403) |

The read token is in the main checkout's `.env` as `HF_TOKEN`. Export it before a run. In Git Bash, from the main checkout:

```
export HF_TOKEN="$(grep '^HF_TOKEN=' .env | cut -d= -f2-)"
experiments/tslm/.venv/Scripts/python.exe -m experiments.tslm.run0 --repo OpenTSLM/gemma-3-270m-tsqa-sp
```

From a worktree under `.claude/worktrees/<name>/`, use `../../../.env` and `../../../experiments/tslm/.venv/Scripts/python.exe`. Results are in the README, section "Run 0".

The Flamingo checkpoints carry the whole language model: 3.1 GB for Gemma 270M, 9.5 GB for Gemma 1B and 13.9 GB for Llama 1B, downloaded to the Hugging Face cache on first use.

## Two upstream bugs, worked around in `readers/opentslm_common.py`

Both have open fixes in `StanfordBDHG/OpenTSLM`. The workarounds patch the loaded classes at run time; nothing in `site-packages` is edited.

| Bug | Upstream | Workaround |
|---|---|---|
| Flamingo checkpoints fail to load (`'SimpleNamespace' object has no attribute 'requires_grad_'`) and then fail in `generate` (`unexpected keyword argument 'eos_token_id'`) | pull request 47 | Pass the encoder itself; drop the two token-id arguments |
| `gemma-3-1b` checkpoints ask for the base model `google/gemma-3-1b`, which does not exist | pull request 56 | Use `google/gemma-3-1b-pt` |

A third workaround is about memory, not a bug: a Flamingo checkpoint is loaded into system memory first and only the finished model is moved to the GPU. Upstream loads the checkpoint onto the GPU next to the model, which overflows a 12 GB card for a 1B base model. The machine needs about 16 GB of free system memory for the 13.9 GB Llama 1B Flamingo checkpoint; loading takes about 4.5 minutes.

## Decoding

The readers decode greedily (`do_sample=False`). The Gemma base models sample by default, which wraps a right answer in stray tokens.
