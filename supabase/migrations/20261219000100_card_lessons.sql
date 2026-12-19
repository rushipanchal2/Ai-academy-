-- =============================================================================
-- Card-deck lessons (no video): lesson kind `cards`, payload in lesson_content.cards.
-- Contract: packages/shared/src/cards.ts (CardDeck v1). The DB enforces the envelope and a
-- size cap; the full schema is enforced in the app (seed tests, LLM-hub publish gate, renderer).
-- RLS/grants unchanged: lesson_content is already gated by can_access_lesson().
-- =============================================================================

-- ADD VALUE cannot be used in the same transaction; nothing below references 'cards'.
alter type public.lesson_kind add value if not exists 'cards';

alter table public.lesson_content add column if not exists cards jsonb;

alter table public.lesson_content drop constraint if exists lesson_content_cards_shape;
alter table public.lesson_content add constraint lesson_content_cards_shape check (
  cards is null or (
    jsonb_typeof(cards) = 'object'
    and cards ->> 'version' = '1'
    and jsonb_typeof(cards -> 'cards') = 'array'
    and jsonb_array_length(cards -> 'cards') between 2 and 24
    and octet_length(cards::text) <= 200000
  )
);

comment on column public.lesson_content.cards is
  'CardDeck v1 JSON (see packages/shared/src/cards.ts). Rendered by the web app; producers emit data only.';
