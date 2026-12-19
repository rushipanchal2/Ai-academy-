-- =============================================================================
-- Sample content: one learning path ("Applied LLM Engineering") with two courses.
--   * "Intro to LLM Engineering"  free,  4 modules, 13 lessons (video, article, lab, quiz)
--   * "Shipping RAG to Production" paid (₹4,999 + GST), 2 modules, 5 lessons, 2 free previews
-- Deterministic UUIDs + upserts => re-runnable without touching learner progress.
-- Local: `supabase db reset` runs this automatically. Hosted: paste into SQL editor.
-- =============================================================================
begin;

-- ---------------------------------------------------------------- path + courses
insert into public.learning_paths (id, slug, title, subtitle, description, level, accent, outcomes, status, position) values
('10000000-0000-4000-8000-000000000001', 'applied-llm-engineering', 'Applied LLM Engineering',
 'From "what is a token" to a production RAG service you can defend in a design review.',
 'A hands-on path for software engineers moving into AI engineering. You will learn how LLMs actually work, how to make their output reliable, how to ground them in your own data with retrieval, and how to evaluate and ship them on a budget, including self-hosted small models.',
 'beginner', 'violet',
 array['Explain tokens, context windows and inference cost to a stakeholder',
       'Design prompts and JSON-schema outputs that survive production traffic',
       'Build, evaluate and harden a retrieval-augmented generation (RAG) service',
       'Choose between hosted APIs and self-hosted SLMs with real cost numbers'],
 'published', 1)
on conflict (id) do update set slug = excluded.slug, title = excluded.title, subtitle = excluded.subtitle,
  description = excluded.description, level = excluded.level, accent = excluded.accent,
  outcomes = excluded.outcomes, status = excluded.status, position = excluded.position;

insert into public.courses (id, slug, title, subtitle, description, level, accent, tags, outcomes, instructor_name, price_paise, status, published_at) values
('20000000-0000-4000-8000-000000000001', 'intro-to-llm-engineering', 'Intro to LLM Engineering',
 'How large language models work, and how to build reliable software on top of them.',
 'A fast, practical foundation. Four modules: how LLMs work, prompting and structured output, retrieval-augmented generation, and evaluation and serving. Every module ends with a checkpoint quiz; the labs use Python and run on a free Colab or Kaggle notebook.',
 'beginner', 'indigo', array['LLMs','Prompting','RAG','Evals'],
 array['Reason about tokens, context and cost','Write prompts with explicit contracts','Get schema-valid JSON every time','Build a minimal RAG pipeline','Set up an eval harness before you ship'],
 'Rishi Panchal', 0, 'published', now()),
('20000000-0000-4000-8000-000000000002', 'shipping-rag-to-production', 'Shipping RAG to Production',
 'Chunking, hybrid search, reranking, evals and observability for retrieval systems that hold up.',
 'The follow-on to Intro to LLM Engineering. We take the toy RAG from the intro course and harden it: document parsing, chunking strategies, hybrid BM25 + vector search on Postgres (pgvector), cross-encoder reranking, offline and online evals, and cost controls. Live weekend sessions included.',
 'intermediate', 'emerald', array['RAG','pgvector','Evals','MLOps'],
 array['Pick a chunking strategy with evidence','Run hybrid search on Postgres','Add reranking without blowing latency','Track retrieval quality in production'],
 'Rishi Panchal', 499900, 'published', now())
on conflict (id) do update set slug = excluded.slug, title = excluded.title, subtitle = excluded.subtitle,
  description = excluded.description, level = excluded.level, accent = excluded.accent, tags = excluded.tags,
  outcomes = excluded.outcomes, instructor_name = excluded.instructor_name, price_paise = excluded.price_paise,
  status = excluded.status, published_at = coalesce(public.courses.published_at, excluded.published_at);

insert into public.learning_path_courses (path_id, course_id, position) values
('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 1),
('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', 2)
on conflict (path_id, course_id) do update set position = excluded.position;

-- ---------------------------------------------------------------- modules
insert into public.course_modules (id, course_id, position, title, summary) values
('30000000-0000-4000-8000-000000000101', '20000000-0000-4000-8000-000000000001', 1, 'How LLMs work', 'Tokens, transformers, context windows and what inference really costs.'),
('30000000-0000-4000-8000-000000000102', '20000000-0000-4000-8000-000000000001', 2, 'Prompting and structured output', 'Prompts as contracts, and getting machine-readable output you can trust.'),
('30000000-0000-4000-8000-000000000103', '20000000-0000-4000-8000-000000000001', 3, 'Retrieval-augmented generation', 'Ground the model in your own data: embeddings, chunking and retrieval.'),
('30000000-0000-4000-8000-000000000104', '20000000-0000-4000-8000-000000000001', 4, 'Evaluate and ship', 'Evals, guardrails, and serving on a budget with self-hosted small models.'),
('30000000-0000-4000-8000-000000000201', '20000000-0000-4000-8000-000000000002', 1, 'Better retrieval', 'Parsing, chunking and hybrid search on Postgres.'),
('30000000-0000-4000-8000-000000000202', '20000000-0000-4000-8000-000000000002', 2, 'Quality in production', 'Reranking, evals and observability.')
on conflict (id) do update set course_id = excluded.course_id, position = excluded.position, title = excluded.title, summary = excluded.summary;

-- ---------------------------------------------------------------- lessons
insert into public.lessons (id, course_id, module_id, position, slug, title, kind, duration_minutes, is_preview, pass_pct) values
-- course 1 / module 1
('40000000-0000-4000-8000-000000000101', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000101', 1, 'what-is-an-llm', 'What is a large language model?', 'video', 60, true, 70),
('40000000-0000-4000-8000-000000000102', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000101', 2, 'tokens-context-and-cost', 'Tokens, context windows and cost', 'article', 12, true, 70),
('40000000-0000-4000-8000-000000000103', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000101', 3, 'transformers-visually', 'Transformers, visually', 'video', 27, false, 70),
('40000000-0000-4000-8000-000000000104', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000101', 4, 'checkpoint-llm-fundamentals', 'Checkpoint: LLM fundamentals', 'quiz', 8, false, 60),
-- course 1 / module 2
('40000000-0000-4000-8000-000000000105', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000102', 1, 'prompts-as-contracts', 'Prompts as contracts', 'article', 15, false, 70),
('40000000-0000-4000-8000-000000000106', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000102', 2, 'lab-structured-output', 'Lab: schema-valid JSON every time', 'lab', 30, false, 70),
('40000000-0000-4000-8000-000000000107', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000102', 3, 'checkpoint-prompting', 'Checkpoint: prompting', 'quiz', 6, false, 70),
-- course 1 / module 3
('40000000-0000-4000-8000-000000000108', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000103', 1, 'rag-architecture', 'RAG architecture in one diagram', 'article', 15, false, 70),
('40000000-0000-4000-8000-000000000109', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000103', 2, 'lab-minimal-rag', 'Lab: a minimal RAG in 60 lines', 'lab', 40, false, 70),
('40000000-0000-4000-8000-000000000110', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000103', 3, 'checkpoint-rag', 'Checkpoint: retrieval', 'quiz', 6, false, 70),
-- course 1 / module 4
('40000000-0000-4000-8000-000000000111', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000104', 1, 'evals-from-vibes-to-tests', 'Evals: from vibes to regression tests', 'article', 15, false, 70),
('40000000-0000-4000-8000-000000000112', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000104', 2, 'serving-on-a-budget', 'Serving on a budget: SLMs, quantisation, vLLM', 'article', 15, false, 70),
('40000000-0000-4000-8000-000000000113', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000104', 3, 'final-assessment', 'Final assessment', 'quiz', 12, false, 70),
-- course 2
('40000000-0000-4000-8000-000000000201', '20000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000201', 1, 'why-toy-rag-fails', 'Why toy RAG fails in production', 'article', 10, true, 70),
('40000000-0000-4000-8000-000000000202', '20000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000201', 2, 'attention-refresher', 'Refresher: attention and embeddings', 'video', 26, true, 70),
('40000000-0000-4000-8000-000000000203', '20000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000201', 3, 'hybrid-search-on-postgres', 'Hybrid search on Postgres (BM25 + pgvector)', 'lab', 45, false, 70),
('40000000-0000-4000-8000-000000000204', '20000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000202', 1, 'reranking-and-latency', 'Reranking without blowing your latency budget', 'article', 15, false, 70),
('40000000-0000-4000-8000-000000000205', '20000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000202', 2, 'checkpoint-production-rag', 'Checkpoint: production RAG', 'quiz', 8, false, 70)
on conflict (id) do update set course_id = excluded.course_id, module_id = excluded.module_id, position = excluded.position,
  slug = excluded.slug, title = excluded.title, kind = excluded.kind, duration_minutes = excluded.duration_minutes,
  is_preview = excluded.is_preview, pass_pct = excluded.pass_pct;

-- ---------------------------------------------------------------- lesson content
insert into public.lesson_content (lesson_id, video_provider, video_ref, body_md, resources) values
('40000000-0000-4000-8000-000000000101', 'youtube', 'zjkBMFhNj_g', $md$
Andrej Karpathy's one-hour talk is still the best single overview of what an LLM is: a lossy compression of the internet trained to predict the next token, then fine-tuned into an assistant.

### Watch for
- **Pre-training vs fine-tuning.** Pre-training buys knowledge (expensive, rare). Fine-tuning buys behaviour (cheap, frequent).
- **The "LLM OS" framing.** The model is the CPU, the context window is RAM, tools and retrieval are I/O. We will use this mental model for the rest of the course.
- **Security section** (jailbreaks, prompt injection, data poisoning). Everything you build later has to assume these.

### After watching
Write down, in two sentences, why a model can confidently state something false. You will need that answer in the checkpoint quiz.
$md$, '[{"label":"Talk page on YouTube","url":"https://www.youtube.com/watch?v=zjkBMFhNj_g"}]'),

('40000000-0000-4000-8000-000000000102', null, null, $md$
Everything an LLM sees and emits is a **token**: a sub-word unit from a fixed vocabulary (roughly 50k to 200k entries). English averages about **0.75 words per token**; Hindi and other Indic scripts often cost **2 to 4x more tokens** for the same meaning with older tokenizers, which matters for both latency and your bill.

### Count before you guess

```python
import tiktoken
enc = tiktoken.get_encoding("o200k_base")
for text in ["Ship production AI, not notebooks.", "उत्पादन एआई भेजें, नोटबुक नहीं।"]:
    print(len(enc.encode(text)), text)
```

### The context window is a budget
The context window is the maximum of `input + output` tokens per call. It is shared by:

| Slice | Typical share |
|---|---|
| System prompt + instructions | 5 to 15% |
| Retrieved documents / history | 50 to 80% |
| Output headroom | 10 to 25% |

Long context is not free: cost scales linearly with input tokens and quality degrades for facts buried in the middle ("lost in the middle").

### Back-of-envelope cost
For a support bot doing **20,000 conversations/day**, 3 turns each, ~1,500 input and ~300 output tokens per turn:

- Input: 20,000 x 3 x 1,500 = **90M tokens/day**
- Output: 20,000 x 3 x 300 = **18M tokens/day**

Multiply by your provider's per-million price, convert to rupees, and you have a number to defend. Then compare against a self-hosted 8B model on one GPU (module 4).

> **Rule of thumb:** optimise the input side first. Caching the system prompt and trimming retrieved context usually saves more than switching models.
$md$, '[]'),

('40000000-0000-4000-8000-000000000103', 'youtube', 'wjZofJX0v4M', $md$
3Blue1Brown's visual walkthrough of a GPT: embeddings, attention blocks, MLPs and the final unembedding into next-token probabilities.

### Key ideas to take away
1. **Embeddings are directions.** Meaning lives in the geometry of a high-dimensional space. This is exactly what you exploit later with vector search.
2. **Attention lets tokens look at each other**, which is why context placement and ordering affect answers.
3. **Sampling is a choice.** Temperature and top-p reshape the probability distribution at the very end. For extraction tasks use low temperature; for ideation, higher.
$md$, '[]'),

('40000000-0000-4000-8000-000000000105', null, null, $md$
A production prompt is an **API contract** between your code and a probabilistic function. Treat it like one: version it, test it, and make the expected output explicit.

### Anatomy of a contract prompt

```text
ROLE: You are a support triage classifier for an Indian ed-tech platform.
TASK: Classify the ticket into exactly one category.
CATEGORIES: billing | access | content | certificate | other
RULES:
- If the ticket mentions GST, invoice or refund -> billing.
- If unsure, choose "other". Never invent a category.
OUTPUT: JSON matching the schema. No prose.
TICKET:
<ticket>{{ticket_text}}</ticket>
```

### Patterns that hold up
- **Delimit untrusted input** (`<ticket>...</ticket>`). It reduces, but does not eliminate, prompt injection.
- **Closed label sets** with an explicit escape hatch (`other`). Models hallucinate less when they are allowed to say "none of the above".
- **Few-shot examples from real data**, including one hard negative.
- **Put instructions before long context** and restate the output format after it.

### Anti-patterns
- "Be accurate" or "don't hallucinate" (no measurable effect).
- Business logic in the prompt that belongs in code (pricing rules, permissions).
- Changing a prompt without re-running your eval set (module 4).
$md$, '[]'),

('40000000-0000-4000-8000-000000000106', null, null, $md$
Free-form text is the enemy of reliable pipelines. In this lab you will force schema-valid JSON and handle the failure cases.

### Step 1: define the schema once

```python
from pydantic import BaseModel, Field
from typing import Literal

class Triage(BaseModel):
    category: Literal["billing", "access", "content", "certificate", "other"]
    urgency: int = Field(ge=1, le=5)
    summary: str = Field(max_length=200)
```

### Step 2: constrain generation
Most providers and open-source servers (vLLM, llama.cpp, Ollama) support **JSON-schema constrained decoding**. Pass `Triage.model_json_schema()` as the response format so invalid tokens are masked out during sampling.

### Step 3: validate anyway

```python
raw = call_llm(prompt, response_schema=Triage.model_json_schema())
try:
    result = Triage.model_validate_json(raw)
except ValidationError as e:
    result = retry_with_error(prompt, raw, str(e))  # one retry, then fall back
```

### Exercise
1. Run the notebook against 20 sample tickets.
2. Log how many outputs failed validation **without** constrained decoding vs **with** it.
3. Add a sixth category and confirm old tests still pass.

On the TypeScript side, the same contract is a Zod schema; this very platform validates every form and API input that way.
$md$, '[{"label":"Open a free Colab notebook","url":"https://colab.research.google.com/"},{"label":"Pydantic docs","url":"https://docs.pydantic.dev/"}]'),

('40000000-0000-4000-8000-000000000108', null, null, $md$
**Retrieval-augmented generation (RAG)** answers questions from *your* data by fetching relevant passages at query time and putting them in the prompt.

```text
           offline (indexing)                         online (query)
 docs -> parse -> chunk -> embed -> vector DB    question -> embed -> top-k search
                                       ^                              |
                                       +------------------------------+
                                                   context -> LLM -> answer + citations
```

### The four decisions that matter
1. **Chunking**: 300 to 800 tokens with overlap is a sane default; respect document structure (headings, tables).
2. **Embedding model**: multilingual if your users write in Hinglish. Benchmark on your queries, not a leaderboard.
3. **Retrieval**: pure vector search misses exact terms (SKU codes, error IDs). Hybrid (BM25 + vectors) fixes most of that.
4. **Grounding prompt**: instruct the model to answer only from context and cite chunk IDs; say "I don't know" otherwise.

### When not to use RAG
- The knowledge is small and static: put it in the system prompt.
- You need a behaviour change, not knowledge: that is fine-tuning.
$md$, '[]'),

('40000000-0000-4000-8000-000000000109', null, null, $md$
Build the smallest RAG that is still honest: local embeddings, an in-memory index, and citations.

```python
from sentence_transformers import SentenceTransformer
import numpy as np

docs = load_markdown("./handbook")               # list[{"id", "text"}]
chunks = [c for d in docs for c in chunk(d, size=500, overlap=80)]

emb = SentenceTransformer("BAAI/bge-small-en-v1.5")
M = emb.encode([c["text"] for c in chunks], normalize_embeddings=True)

def retrieve(q, k=4):
    v = emb.encode([q], normalize_embeddings=True)[0]
    idx = np.argsort(M @ v)[::-1][:k]
    return [chunks[i] for i in idx]

def answer(q):
    ctx = "\n\n".join(f"[{c['id']}] {c['text']}" for c in retrieve(q))
    prompt = f"Answer ONLY from the context. Cite [ids]. If missing, say you don't know.\n\n{ctx}\n\nQ: {q}"
    return llm(prompt)
```

### Exercises
1. Ask five questions whose answers **are** in the handbook and two that **are not**. Did it refuse the two?
2. Change `size` to 200 and 1,200. Which questions got better or worse? Why?
3. Swap the in-memory index for Postgres + `pgvector` (you will need this in the next course).

Runs comfortably on a free Kaggle or Colab CPU runtime; use a free-tier hosted LLM or a local 3B to 8B model via Ollama for `llm()`.
$md$, '[{"label":"pgvector docs","url":"https://github.com/pgvector/pgvector"}]'),

('40000000-0000-4000-8000-000000000111', null, null, $md$
If you cannot measure it, every prompt change is a coin flip. An **eval** is a fixed dataset plus a scoring function, run on every change, exactly like a unit test suite.

### Build the dataset first
- Start with **30 to 100 real examples** pulled from logs, not invented ones.
- Label the expected answer or the facts the answer must contain.
- Keep a **golden set** that never changes, and a growing **regression set** of past failures.

### Pick a scorer per task

| Task | Scorer |
|---|---|
| Classification / extraction | exact match, F1 |
| RAG answers | citation correctness + LLM-as-judge for faithfulness |
| Code | run the tests |
| Open-ended writing | pairwise LLM judge with a rubric, spot-checked by a human |

### Wire it into CI
Run evals on every pull request that touches prompts, models or retrieval. Fail the build on a regression beyond a threshold. This is the same discipline as the RLS tests that guard this platform's database.

> LLM judges are biased toward longer answers and toward their own model family. Calibrate them against 20 to 30 human labels before trusting them.
$md$, '[]'),

('40000000-0000-4000-8000-000000000112', null, null, $md$
Hosted frontier APIs are the fastest way to start; **small language models (SLMs)** on your own hardware are often the cheapest way to scale narrow tasks.

### When self-hosting wins
- High, steady volume of a **narrow** task (classification, extraction, routing).
- Data residency or privacy constraints.
- Predictable cost: a fixed monthly server instead of per-token billing.

### The toolkit
- **Quantisation** (4-bit AWQ/GPTQ, GGUF Q4_K_M) cuts memory roughly 4x with a small quality loss. An 8B model then fits in about 6 GB of VRAM.
- **vLLM** for high-throughput GPU serving (continuous batching, paged attention, OpenAI-compatible API).
- **llama.cpp / Ollama** for CPU or small GPUs and local development.

### Free places to experiment
- Kaggle notebooks (free GPU hours each week) for fine-tuning and benchmarking.
- Oracle Cloud free tier ARM instances for CPU inference of small quantised models.
- Colab free tier for quick tests.

### A sane migration path
1. Ship on a hosted API with evals in place.
2. Log real traffic, build a dataset.
3. Distil or fine-tune an SLM, compare on the **same eval set**.
4. Route the easy 80% to the SLM, keep the hard 20% on the big model.
$md$, '[]'),

('40000000-0000-4000-8000-000000000201', null, null, $md$
The 60-line RAG from the intro course demos well and fails quietly in production. The usual culprits:

1. **Parsing**: PDFs with tables, headers and footers become word soup. Garbage in, confident garbage out.
2. **Chunking blind to structure**: a chunk that starts mid-table answers nothing.
3. **Vector-only retrieval** misses exact identifiers ("error E1042", "GSTIN", course codes).
4. **No reranking**: the right chunk is at position 9, you only send the top 4.
5. **No evals**: nobody notices retrieval quality drift after a re-index.

This course fixes each one, in order, on Postgres you can self-host.
$md$, '[]'),

('40000000-0000-4000-8000-000000000202', 'youtube', 'eMlx5fFNoYc', $md$
A visual refresher on attention. Watch it with retrieval in mind: the reason **where** you place retrieved context in the prompt matters is the attention pattern you see here.
$md$, '[]'),

('40000000-0000-4000-8000-000000000203', null, null, $md$
Combine Postgres full-text search with pgvector and fuse the rankings with **Reciprocal Rank Fusion (RRF)**.

```sql
create extension if not exists vector;
create table chunks (
  id bigserial primary key,
  doc_id text not null,
  body text not null,
  tsv tsvector generated always as (to_tsvector('english', body)) stored,
  embedding vector(384)
);
create index on chunks using gin (tsv);
create index on chunks using hnsw (embedding vector_cosine_ops);
```

```sql
with q as (select plainto_tsquery('english', $1) as tsq, $2::vector as emb),
kw as (
  select id, row_number() over (order by ts_rank_cd(tsv, q.tsq) desc) as r
  from chunks, q where tsv @@ q.tsq limit 50),
vec as (
  select id, row_number() over (order by embedding <=> q.emb) as r
  from chunks, q order by embedding <=> q.emb limit 50)
select id, sum(1.0 / (60 + r)) as score
from (select * from kw union all select * from vec) s
group by id order by score desc limit 10;
```
$md$, '[]'),

('40000000-0000-4000-8000-000000000204', null, null, $md$
A cross-encoder reranker reads the query and each candidate together, which is far more accurate than comparing embeddings, and far slower. Budget it.

- Retrieve **50** candidates cheaply (hybrid), rerank to **5**.
- Use a small reranker (for example a MiniLM or BGE reranker) on CPU: typically 20 to 60 ms for 50 short passages.
- Cache reranked results for repeated queries.
- Measure **recall@50** of the first stage: a reranker cannot rescue a chunk that was never retrieved.
$md$, '[]')
on conflict (lesson_id) do update set video_provider = excluded.video_provider, video_ref = excluded.video_ref,
  body_md = excluded.body_md, resources = excluded.resources;

-- Quizzes get a short intro body too.
insert into public.lesson_content (lesson_id, body_md) values
('40000000-0000-4000-8000-000000000104', 'Five questions on module 1. Pass mark 60%. Retake as often as you like; your best result counts.'),
('40000000-0000-4000-8000-000000000107', 'Four questions on prompting and structured output. Pass mark 70%.'),
('40000000-0000-4000-8000-000000000110', 'Four questions on retrieval-augmented generation. Pass mark 70%.'),
('40000000-0000-4000-8000-000000000113', 'Eight questions across the whole course. Pass mark 70%. Passing completes the course.'),
('40000000-0000-4000-8000-000000000205', 'Four questions on production RAG. Pass mark 70%.')
on conflict (lesson_id) do update set body_md = excluded.body_md;

-- ---------------------------------------------------------------- quiz questions
insert into public.quiz_questions (id, lesson_id, position, prompt, multi, options, correct_option_ids, explanation) values
-- Checkpoint: LLM fundamentals
('50000000-0000-4000-8000-000000010401', '40000000-0000-4000-8000-000000000104', 1,
 'What is a base (pre-trained) LLM fundamentally trained to do?', false,
 '[{"id":"a","text":"Answer questions truthfully"},{"id":"b","text":"Predict the next token given previous tokens"},{"id":"c","text":"Retrieve documents from the internet"},{"id":"d","text":"Classify text into categories"}]',
 array['b'], 'Pre-training optimises next-token prediction. Helpful assistant behaviour comes later from fine-tuning.'),
('50000000-0000-4000-8000-000000010402', '40000000-0000-4000-8000-000000000104', 2,
 'Roughly how many English words fit in 1,000 tokens?', false,
 '[{"id":"a","text":"About 250"},{"id":"b","text":"About 750"},{"id":"c","text":"About 1,000"},{"id":"d","text":"About 2,000"}]',
 array['b'], 'English averages about 0.75 words per token.'),
('50000000-0000-4000-8000-000000010403', '40000000-0000-4000-8000-000000000104', 3,
 'Which of these consume the context window? (select all that apply)', true,
 '[{"id":"a","text":"System prompt"},{"id":"b","text":"Retrieved documents"},{"id":"c","text":"The model''s generated output"},{"id":"d","text":"The model''s weights"}]',
 array['a','b','c'], 'Input and output tokens share the window; weights are not part of the context.'),
('50000000-0000-4000-8000-000000010404', '40000000-0000-4000-8000-000000000104', 4,
 'For a deterministic data-extraction task, which sampling setting is most appropriate?', false,
 '[{"id":"a","text":"High temperature (1.2+)"},{"id":"b","text":"Low temperature (0 to 0.2)"},{"id":"c","text":"Top-k = 1,000"},{"id":"d","text":"It makes no difference"}]',
 array['b'], 'Low temperature concentrates probability on the most likely tokens, which is what you want for extraction.'),
('50000000-0000-4000-8000-000000010405', '40000000-0000-4000-8000-000000000104', 5,
 'Why can an LLM state something false with confidence?', false,
 '[{"id":"a","text":"It is lying on purpose"},{"id":"b","text":"It produces plausible continuations, not verified facts"},{"id":"c","text":"Its context window is too small"},{"id":"d","text":"Temperature is always too high"}]',
 array['b'], 'The objective rewards plausible text. Grounding (RAG) and evals are how you manage this.'),
-- Checkpoint: prompting
('50000000-0000-4000-8000-000000010701', '40000000-0000-4000-8000-000000000107', 1,
 'Why include an explicit "other" category in a classification prompt?', false,
 '[{"id":"a","text":"It makes the prompt longer"},{"id":"b","text":"It gives the model a valid escape hatch and reduces forced wrong labels"},{"id":"c","text":"Providers require it"},{"id":"d","text":"It improves latency"}]',
 array['b'], 'Closed label sets without an escape hatch push the model to pick a wrong label.'),
('50000000-0000-4000-8000-000000010702', '40000000-0000-4000-8000-000000000107', 2,
 'What does JSON-schema constrained decoding do?', false,
 '[{"id":"a","text":"Validates JSON after generation"},{"id":"b","text":"Masks tokens during sampling so output always matches the schema"},{"id":"c","text":"Fine-tunes the model on JSON"},{"id":"d","text":"Compresses the prompt"}]',
 array['b'], 'It constrains generation itself. You should still validate, because schema-valid does not mean correct.'),
('50000000-0000-4000-8000-000000010703', '40000000-0000-4000-8000-000000000107', 3,
 'Which belong in code rather than in the prompt? (select all that apply)', true,
 '[{"id":"a","text":"Permission checks"},{"id":"b","text":"Pricing and GST rules"},{"id":"c","text":"Tone of voice"},{"id":"d","text":"Output format description"}]',
 array['a','b'], 'Anything that must be exactly right and auditable belongs in deterministic code.'),
('50000000-0000-4000-8000-000000010704', '40000000-0000-4000-8000-000000000107', 4,
 'Wrapping user input in <ticket>...</ticket> tags primarily helps to:', false,
 '[{"id":"a","text":"Completely prevent prompt injection"},{"id":"b","text":"Separate untrusted data from instructions"},{"id":"c","text":"Reduce token count"},{"id":"d","text":"Enable streaming"}]',
 array['b'], 'Delimiters reduce injection risk but never eliminate it.'),
-- Checkpoint: retrieval
('50000000-0000-4000-8000-000000011001', '40000000-0000-4000-8000-000000000110', 1,
 'A user searches for "error E1042". Vector search returns unrelated chunks. Best first fix?', false,
 '[{"id":"a","text":"Use a bigger LLM"},{"id":"b","text":"Add keyword (BM25) search and fuse with vector results"},{"id":"c","text":"Increase temperature"},{"id":"d","text":"Make chunks larger"}]',
 array['b'], 'Exact identifiers are a keyword-search strength. Hybrid retrieval fixes this class of miss.'),
('50000000-0000-4000-8000-000000011002', '40000000-0000-4000-8000-000000000110', 2,
 'When is RAG the wrong tool?', false,
 '[{"id":"a","text":"The knowledge base changes daily"},{"id":"b","text":"You need answers with citations"},{"id":"c","text":"You need to change the model''s style or behaviour, not its knowledge"},{"id":"d","text":"Documents are private"}]',
 array['c'], 'Behaviour change is a fine-tuning (or prompting) problem; RAG supplies knowledge.'),
('50000000-0000-4000-8000-000000011003', '40000000-0000-4000-8000-000000000110', 3,
 'What should a grounded RAG answer do when the context lacks the answer?', false,
 '[{"id":"a","text":"Answer from general knowledge"},{"id":"b","text":"Say it does not know"},{"id":"c","text":"Retry with higher temperature"},{"id":"d","text":"Return the top chunk verbatim"}]',
 array['b'], 'Refusing is the correct, testable behaviour. Include unanswerable questions in your evals.'),
('50000000-0000-4000-8000-000000011004', '40000000-0000-4000-8000-000000000110', 4,
 'Which choices are part of the indexing (offline) stage? (select all that apply)', true,
 '[{"id":"a","text":"Chunking"},{"id":"b","text":"Embedding documents"},{"id":"c","text":"Generating the final answer"},{"id":"d","text":"Parsing PDFs"}]',
 array['a','b','d'], 'Answer generation happens online, per query.'),
-- Final assessment
('50000000-0000-4000-8000-000000011301', '40000000-0000-4000-8000-000000000113', 1,
 'Your bot costs too much. Which change usually saves the most first?', false,
 '[{"id":"a","text":"Trimming and caching input context"},{"id":"b","text":"Shortening the output"},{"id":"c","text":"Switching UI frameworks"},{"id":"d","text":"Raising temperature"}]',
 array['a'], 'Input tokens dominate most workloads.'),
('50000000-0000-4000-8000-000000011302', '40000000-0000-4000-8000-000000000113', 2,
 'An eval suite should be run:', false,
 '[{"id":"a","text":"Once before launch"},{"id":"b","text":"On every change to prompts, models or retrieval"},{"id":"c","text":"Only when users complain"},{"id":"d","text":"Never, LLMs are non-deterministic"}]',
 array['b'], 'Treat evals like regression tests in CI.'),
('50000000-0000-4000-8000-000000011303', '40000000-0000-4000-8000-000000000113', 3,
 'Known biases of LLM-as-judge include: (select all that apply)', true,
 '[{"id":"a","text":"Preferring longer answers"},{"id":"b","text":"Preferring outputs from its own model family"},{"id":"c","text":"Always scoring 100%"},{"id":"d","text":"Position bias in pairwise comparisons"}]',
 array['a','b','d'], 'Calibrate judges against human labels before relying on them.'),
('50000000-0000-4000-8000-000000011304', '40000000-0000-4000-8000-000000000113', 4,
 'Roughly how much memory does 4-bit quantisation save versus 16-bit weights?', false,
 '[{"id":"a","text":"About 25%"},{"id":"b","text":"About 2x"},{"id":"c","text":"About 4x"},{"id":"d","text":"About 16x"}]',
 array['c'], '16 bits to 4 bits per weight is about a 4x reduction.'),
('50000000-0000-4000-8000-000000011305', '40000000-0000-4000-8000-000000000113', 5,
 'Which server is designed for high-throughput GPU inference with continuous batching?', false,
 '[{"id":"a","text":"vLLM"},{"id":"b","text":"nginx"},{"id":"c","text":"Redis"},{"id":"d","text":"tiktoken"}]',
 array['a'], 'vLLM implements continuous batching and paged attention.'),
('50000000-0000-4000-8000-000000011306', '40000000-0000-4000-8000-000000000113', 6,
 'Where should untrusted user text go in a prompt?', false,
 '[{"id":"a","text":"Mixed into the instructions"},{"id":"b","text":"Inside clear delimiters, separate from instructions"},{"id":"c","text":"In the system prompt"},{"id":"d","text":"It should never be sent"}]',
 array['b'], 'Delimit untrusted input and keep instructions separate.'),
('50000000-0000-4000-8000-000000011307', '40000000-0000-4000-8000-000000000113', 7,
 'A sensible default chunk size for RAG is:', false,
 '[{"id":"a","text":"10 to 20 tokens"},{"id":"b","text":"300 to 800 tokens with overlap"},{"id":"c","text":"Whole documents"},{"id":"d","text":"Exactly one sentence"}]',
 array['b'], 'Then tune it against your eval set.'),
('50000000-0000-4000-8000-000000011308', '40000000-0000-4000-8000-000000000113', 8,
 'Self-hosting a small model is most compelling when: (select all that apply)', true,
 '[{"id":"a","text":"The task is narrow and high-volume"},{"id":"b","text":"Data must stay on your infrastructure"},{"id":"c","text":"You need frontier-level reasoning on rare hard queries"},{"id":"d","text":"You want predictable monthly cost"}]',
 array['a','b','d'], 'Route hard, rare queries to a larger hosted model.'),
-- Course 2 checkpoint
('50000000-0000-4000-8000-000000020501', '40000000-0000-4000-8000-000000000205', 1,
 'Reciprocal Rank Fusion combines result lists using:', false,
 '[{"id":"a","text":"Raw similarity scores"},{"id":"b","text":"1 / (k + rank) summed across lists"},{"id":"c","text":"The maximum score"},{"id":"d","text":"An LLM call"}]',
 array['b'], 'RRF only needs ranks, so it fuses scores on different scales.'),
('50000000-0000-4000-8000-000000020502', '40000000-0000-4000-8000-000000000205', 2,
 'A reranker cannot fix:', false,
 '[{"id":"a","text":"The right chunk ranked 9th"},{"id":"b","text":"The right chunk never retrieved in the first stage"},{"id":"c","text":"Near-duplicate chunks"},{"id":"d","text":"Poor ordering"}]',
 array['b'], 'Measure first-stage recall@k.'),
('50000000-0000-4000-8000-000000020503', '40000000-0000-4000-8000-000000000205', 3,
 'Which index type does the lab use for vector search in Postgres?', false,
 '[{"id":"a","text":"B-tree"},{"id":"b","text":"GIN"},{"id":"c","text":"HNSW"},{"id":"d","text":"Hash"}]',
 array['c'], 'GIN is used for the tsvector side.'),
('50000000-0000-4000-8000-000000020504', '40000000-0000-4000-8000-000000000205', 4,
 'Common silent failures of toy RAG: (select all that apply)', true,
 '[{"id":"a","text":"Bad PDF parsing"},{"id":"b","text":"Structure-blind chunking"},{"id":"c","text":"No evals"},{"id":"d","text":"Using HTTPS"}]',
 array['a','b','c'], null)
on conflict (id) do update set lesson_id = excluded.lesson_id, position = excluded.position, prompt = excluded.prompt,
  multi = excluded.multi, options = excluded.options, correct_option_ids = excluded.correct_option_ids,
  explanation = excluded.explanation;

commit;
