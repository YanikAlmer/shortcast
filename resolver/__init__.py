"""Shortage resolver for Swiss packs: gathers the evidence for one short pack (GTIN) and drafts a plan for the
pharmacist. Rules in code decide what stays in the plan; the pharmacist approves; nothing is sent or ordered.
See resolver/README.md.

    python -m resolver 7680676540036              # the agent
    python -m resolver 7680676540036 --workflow   # the fixed code path, no model call
"""
