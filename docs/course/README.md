# Course brief: Building Agentic AI Systems for Industry Transformation

ETH Zürich, Agentic Systems Lab, fall semester 2026. Lecturers: Dr. Kevin O'Sullivan, Dr. Robert Jakob, Dr. Markus Kreft, Dr. Patrick Langer, Nicolas Zumarraga.

We use Shortcast (the pharmacy shortage product from the NS27 hackathon) as our course project, in a Swiss version. The plan is in [switzerland-plan.md](switzerland-plan.md). Two tracks have their own plans: [early-warning-plan.md](early-warning-plan.md) (which medicines to order before a shortage is announced) and [opentslm-plan.md](opentslm-plan.md) (OpenTSLM on the illness curve). What OpenTSLM is for, what others use it for and whether Shortcast has a valid use for it: [opentslm-usecases.md](opentslm-usecases.md).


## What the course asks for

From deck 1, slides 18–22:

- **Assessment:** "Demonstrate the application of the taught concepts."
- **"Good Use Case > Good Tech."**
- **Deliverable:** solution + demo video + presentation.
- **Groups of 3–5.** Own use case, or one from the lab or its industry partners.
- **Industry lens (lectures 7–8):** use-case discovery, prioritisation (business value, adoption, data readiness), evaluation (KPIs).

## Dates

| Date | What |
|---|---|
| 11 Nov 2026 | Project work kickoff |
| 18 Nov, 25 Nov, 2 Dec, 9 Dec 2026 | Project work + check-ins |
| **16 Dec 2026** | **Project presentations** |

The schedule is marked "subject to change". Confirm the dates on Moodle.

## Concepts taught, by lecture

| # | Deck | Concepts we are expected to apply |
|---|---|---|
| 1 | `01_Introduction.pdf` | The context-engineering stack: system prompt, user prompt, short-term memory, long-term memory, retrieval (RAG), tools, structured output, guardrails. System types: chatbot, copilot, workflow, agent, multi-agent |
| 2 | `02_Prompt_Engineering.pdf` | Role, audience, tone and format in the prompt; zero-shot, few-shot, chain of thought, negative prompting, interview style ("do not invent"), role prompting; memory is a list of messages; one run can be random, so evaluate on 8 runs and then on a dataset |
| 3 | `03_RAG.pdf` | Retrieval sources: document store, database (SQL), API (function calls), web (search + fetch), knowledge graph. Pipeline: clean extraction, chunking with overlap and metadata, embeddings, vector store (pgvector for existing Postgres), top-k, relevance threshold ("I don't know"), hybrid search (BM25 + vectors, merged with RRF) for product codes, ordering, deduplication, `[Source n]` markers, "use only the sources", cite, admit gaps, handle conflicts |
| 4 | `04_Finetuning.pdf` | The adaptation ladder: prompt → RAG → supervised fine-tuning → RL. "Choose the smallest useful intervention." "Build an evaluation set before changing anything." Test on prompts the model has not seen. A reward is only as good as its checker |
| 5 | `05_Agentic_Harnesses_I.pdf` | Agent = model + harness. Constrained decoding and structured output (the schema guarantees the shape, not the truth, so validate afterwards); tools are prompts; hand errors back to the model; MCP and its prompt-injection risk; the agent loop with a step budget and a stop condition; few general tools vs many narrow, auditable tools |
| 6 | not in the repo yet | Agentic Harnesses II: design patterns, evals, safety |
| 7–8 | not in the repo yet | AI Transformation I and II: use-case discovery, prioritisation rubric, KPIs |

Decks 6–8 are missing. Add them to `slides/` when you have them: they cover evals, safety and the use-case rubric, which is what the assessment weighs most.
