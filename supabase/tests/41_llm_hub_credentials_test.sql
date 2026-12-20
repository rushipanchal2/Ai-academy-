-- LLM hub key store: app roles locked out, service can manage ciphertext rows, label rules. Run after migrations.
\set ON_ERROR_STOP on
begin;

create or replace function pg_temp.expect(_cond boolean, _msg text) returns void language plpgsql as $$
begin
  if not coalesce(_cond, false) then raise exception 'ASSERTION FAILED: %', _msg; end if;
  raise notice 'ok - %', _msg;
end $$;
create or replace function pg_temp.expect_error(_sql text, _msg text) returns void language plpgsql as $$
begin
  begin execute _sql; exception when others then raise notice 'ok - % (%)', _msg, sqlerrm; return; end;
  raise exception 'ASSERTION FAILED (no error): %', _msg;
end $$;

set local role authenticated;
select pg_temp.expect_error('select * from llm_hub.provider_credentials', 'authenticated cannot read credentials');
reset role;
set local role anon;
select pg_temp.expect_error('select * from llm_hub.provider_credentials', 'anon cannot read credentials');
reset role;

set local role llm_hub_service;
insert into llm_hub.provider_credentials (provider_id, label, secret_enc, kek_id, secret_hint)
  values ('gemini', 'gmail-2', '\x01'::bytea, 'k1', 'ab12');
select pg_temp.expect((select mode = 'standby' and status = 'active' from llm_hub.provider_credentials where label = 'gmail-2'),
  'new accounts default to standby + active');
select pg_temp.expect_error($$insert into llm_hub.provider_credentials (provider_id, label, secret_enc, kek_id) values ('gemini', 'gmail-2', '\x01', 'k1')$$,
  'label unique per provider');
select pg_temp.expect_error($$insert into llm_hub.provider_credentials (provider_id, label, secret_enc, kek_id) values ('gemini', 'env', '\x01', 'k1')$$,
  'label env is reserved');
select pg_temp.expect_error($$insert into llm_hub.provider_credentials (provider_id, label, secret_enc, kek_id) values ('gemini', 'me@gmail.com', '\x01', 'k1')$$,
  'labels cannot be email addresses');
update llm_hub.provider_credentials set mode = 'primary' where label = 'gmail-2';
delete from llm_hub.provider_credentials where label = 'gmail-2';
select pg_temp.expect((select count(*) = 0 from llm_hub.provider_credentials), 'service can update and delete credentials');
reset role;

rollback;
