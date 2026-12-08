\set ON_ERROR_STOP on
\pset pager off

-- Supabase grants these to `authenticated` by default; the throwaway cluster
-- doesn't, so RLS would never even be reached without them.
--
-- Functions are deliberately *not* granted here. supabase-stub.sql sets the
-- same default privileges Supabase does, so each function arrives with
-- EXECUTE for anon, authenticated and service_role by name, and the schema's
-- own revokes are what decide the rest. A blanket grant here would re-open
-- reveal_ssn and make section 9c's grant checks meaningless.
grant usage on schema public to authenticated;
grant usage on schema auth to authenticated;
grant execute on function auth.uid() to authenticated;
grant all on all tables in schema public to authenticated;

-- ---------------------------------------------------------------- fixtures
-- Team A: subadmin a, bidders b1 and b2.
-- Team C: subadmin c, bidder b3.
-- A super admin, s, who reviews every team and belongs to none.

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'admin_a@example.com'),
  ('00000000-0000-0000-0000-0000000000b1', 'b1@example.com'),
  ('00000000-0000-0000-0000-0000000000b2', 'b2@example.com'),
  ('00000000-0000-0000-0000-00000000000c', 'admin_c@example.com'),
  ('00000000-0000-0000-0000-0000000000b3', 'b3@example.com'),
  ('00000000-0000-0000-0000-00000000005a', 'super@example.com');

-- The signup trigger already made the app_user rows; set up the hierarchy.
update app_user set role = 'subadmin'
 where id in ('00000000-0000-0000-0000-00000000000a',
              '00000000-0000-0000-0000-00000000000c');
update app_user set role = 'bidder', created_by_id = '00000000-0000-0000-0000-00000000000a'
 where id in ('00000000-0000-0000-0000-0000000000b1',
              '00000000-0000-0000-0000-0000000000b2');
update app_user set role = 'bidder', created_by_id = '00000000-0000-0000-0000-00000000000c'
 where id = '00000000-0000-0000-0000-0000000000b3';
update app_user set role = 'super_admin'
 where id = '00000000-0000-0000-0000-00000000005a';

\echo ''
\echo '=== 1. app_team_id() resolves per role ==='
set role authenticated;
set test.uid = '00000000-0000-0000-0000-00000000000a';
select 'admin_a team' as who, app_team_id() = '00000000-0000-0000-0000-00000000000a' as expect_true;
set test.uid = '00000000-0000-0000-0000-0000000000b1';
select 'bidder b1 team' as who, app_team_id() = '00000000-0000-0000-0000-00000000000a' as expect_true;
set test.uid = '00000000-0000-0000-0000-00000000005a';
select 'super has no team' as who, app_team_id() is null as expect_true;
reset role;

\echo ''
\echo '=== 2. subadmin a assigns a profile; bidder b1 records against it ==='
set role authenticated;
set test.uid = '00000000-0000-0000-0000-00000000000a';
insert into candidate_profile (id, full_name, email, profile, team_id, created_by)
values ('00000000-0000-0000-0000-0000000000f0', 'First Candidate', 'first@example.com',
        '{"fullName":"First","contact":{"email":"first@example.com","links":[]},"employments":[],"education":[]}'::jsonb,
        app_team_id(), auth.uid());
insert into profile_assignment (profile_id, user_id, team_id, assigned_by)
values ('00000000-0000-0000-0000-0000000000f0',
        '00000000-0000-0000-0000-0000000000b1', app_team_id(), auth.uid());

set test.uid = '00000000-0000-0000-0000-0000000000b1';
insert into application (title, company, job_url, profile_id, team_id, created_by)
values ('Frontend Eng', 'Acme', 'https://example.com/1',
        '00000000-0000-0000-0000-0000000000f0', app_team_id(), auth.uid());
select 'b1 sees own' as check, count(*) = 1 as expect_true from application;
reset role;

\echo ''
\echo '=== 3. teammate b2 must NOT see b1 row; admin_a must ==='
set role authenticated;
set test.uid = '00000000-0000-0000-0000-0000000000b2';
select 'b2 sees teammate row' as check, count(*) = 0 as expect_true from application;
set test.uid = '00000000-0000-0000-0000-00000000000a';
select 'admin_a sees team row' as check, count(*) = 1 as expect_true from application;
reset role;

\echo ''
\echo '=== 4. other team (admin_c) sees nothing ==='
set role authenticated;
set test.uid = '00000000-0000-0000-0000-00000000000c';
select 'admin_c isolated' as check, count(*) = 0 as expect_true from application;
select 'admin_c sees no team A profile' as check, count(*) = 0 as expect_true
  from candidate_profile;
reset role;

\echo ''
\echo '=== 5. b1 cannot insert into another team (WITH CHECK) ==='
set role authenticated;
set test.uid = '00000000-0000-0000-0000-0000000000b1';
do $$
begin
  insert into application (title, company, job_url, profile_id, team_id, created_by)
  values ('Sneaky', 'Evil', 'https://example.com/2',
          '00000000-0000-0000-0000-0000000000f0',
          '00000000-0000-0000-0000-00000000000c', auth.uid());
  raise exception 'FAIL: cross-team insert was allowed';
exception
  when insufficient_privilege then
    raise notice 'PASS: cross-team insert rejected';
end
$$;
reset role;

\echo ''
\echo '=== 6. b1 cannot forge created_by as a teammate ==='
set role authenticated;
set test.uid = '00000000-0000-0000-0000-0000000000b1';
do $$
begin
  insert into application (title, company, job_url, profile_id, team_id, created_by)
  -- Not Acme: that company is in its cooldown for this profile, and the
  -- trigger would refuse it before the policy got the chance.
  values ('Forged', 'Umbrella', 'https://example.com/3',
          '00000000-0000-0000-0000-0000000000f0',
          app_team_id(), '00000000-0000-0000-0000-0000000000b2');
  raise exception 'FAIL: forged created_by was allowed';
exception
  when insufficient_privilege then
    raise notice 'PASS: forged created_by rejected';
end
$$;
reset role;

\echo ''
\echo '=== 6b. a bidder records only for a profile assigned to them ==='
set role authenticated;
set test.uid = '00000000-0000-0000-0000-00000000000a';
insert into candidate_profile (id, full_name, email, profile, team_id, created_by)
values ('00000000-0000-0000-0000-0000000000fa', 'Unassigned Candidate', 'un@example.com',
        '{"fullName":"Un","contact":{"email":"un@example.com","links":[]},"employments":[],"education":[]}'::jsonb,
        app_team_id(), auth.uid());

set test.uid = '00000000-0000-0000-0000-0000000000b1';
do $$
begin
  insert into application (title, company, job_url, profile_id, team_id, created_by)
  values ('Not mine', 'Hooli', 'https://example.com/h1',
          '00000000-0000-0000-0000-0000000000fa', app_team_id(), auth.uid());
  raise exception 'FAIL: bidder recorded against an unassigned profile';
exception
  when insufficient_privilege then
    raise notice 'PASS: unassigned profile refused';
end
$$;

-- "No profile" must not be a way around the rule.
do $$
begin
  insert into application (title, company, job_url, team_id, created_by)
  values ('No profile', 'Hooli', 'https://example.com/h2', app_team_id(), auth.uid());
  raise exception 'FAIL: bidder recorded an application with no profile';
exception
  when insufficient_privilege then
    raise notice 'PASS: profile-less application refused for a bidder';
end
$$;
reset role;

\echo ''
\echo '=== 7. an account cannot change its own role or team ==='
-- There is no update policy on app_user any more, so both of these match
-- nothing. The second was the real hole: created_by_id *is* a bidder's team,
-- and the old self-update policy pinned only id and role.
set role authenticated;
set test.uid = '00000000-0000-0000-0000-0000000000b1';
do $$
begin
  update app_user set role = 'subadmin' where id = auth.uid();
  if found then
    raise exception 'FAIL: self-promotion was allowed';
  end if;
  raise notice 'PASS: self-promotion matched no rows';
exception
  when insufficient_privilege then
    raise notice 'PASS: self-promotion rejected by policy';
end
$$;

do $$
begin
  update app_user set created_by_id = '00000000-0000-0000-0000-00000000000c'
   where id = auth.uid();
  if found then
    raise exception 'FAIL: a bidder moved themselves into another team';
  end if;
  raise notice 'PASS: self-transfer matched no rows';
exception
  when insufficient_privilege then
    raise notice 'PASS: self-transfer rejected by policy';
end
$$;

do $$
begin
  update app_user set name = 'Renamed' where id = auth.uid();
  if found then
    raise exception 'FAIL: app_user is still writable through the API';
  end if;
  raise notice 'PASS: app_user has no update path from a session';
end
$$;

select 'b1 is still on team A' as check,
       app_team_id() = '00000000-0000-0000-0000-00000000000a' as expect_true;
reset role;

\echo ''
\echo '=== 7b. a self-registered stranger has no team and reaches nothing ==='
insert into auth.users (id, email)
  values ('00000000-0000-0000-0000-0000000000aa', 'stranger@example.com');
set role authenticated;
set test.uid = '00000000-0000-0000-0000-0000000000aa';
select 'stranger has no team' as check, app_team_id() is null as expect_true;
select 'stranger sees no profiles' as check, count(*) = 0 as expect_true
  from candidate_profile;
select 'stranger sees no applications' as check, count(*) = 0 as expect_true
  from application;
select 'stranger sees no other accounts' as check, count(*) = 1 as expect_true
  from app_user;
-- Acme on purpose: b1 applied there for this profile today. The refusal must
-- come from the policy, not from the cooldown trigger, whose message would
-- hand team A's history to someone outside it.
do $$
begin
  insert into application (title, company, job_url, profile_id, team_id, created_by)
  values ('Gatecrash', 'Acme', 'https://example.com/gc',
          '00000000-0000-0000-0000-0000000000f0',
          '00000000-0000-0000-0000-00000000000a', auth.uid());
  raise exception 'FAIL: a teamless account wrote into team A';
exception
  when insufficient_privilege then
    raise notice 'PASS: teamless account cannot write';
end
$$;
reset role;

\echo ''
\echo '=== 8. super_admin reviews every team ==='
set role authenticated;
set test.uid = '00000000-0000-0000-0000-00000000005a';

-- Still null, deliberately. There is no single team id that could stand for
-- "all of them", so the reach comes from in_team() letting a super admin past
-- the team test rather than from inventing a team for them.
select 'super team is still null' as check, app_team_id() is null as expect_true;
select 'in_team() admits a super admin' as check,
       in_team('00000000-0000-0000-0000-00000000000a') as expect_true;
select 'in_own_team() does not' as check,
       in_own_team('00000000-0000-0000-0000-00000000000a') = false as expect_true;

select 'super sees team A''s application' as check, count(*) = 1 as expect_true
  from application where team_id = '00000000-0000-0000-0000-00000000000a';
select 'super sees team A''s profiles' as check, count(*) = 2 as expect_true
  from candidate_profile where team_id = '00000000-0000-0000-0000-00000000000a';
select 'super sees every account' as check, count(*) >= 6 as expect_true
  from app_user;
reset role;

-- Team C records one of its own, so there are two teams to see across. A
-- subadmin may still record without a profile.
set role authenticated;
set test.uid = '00000000-0000-0000-0000-00000000000c';
insert into application (title, company, job_url, team_id, created_by)
values ('Team C row', 'Soylent', 'https://example.com/c1',
        app_team_id(), auth.uid());
reset role;

set role authenticated;
set test.uid = '00000000-0000-0000-0000-00000000005a';
select 'super sees both teams' as check,
       count(distinct team_id) >= 2 as expect_true from application;
reset role;

\echo ''
\echo '=== 8a. ...and changes none of their records, except profiles ==='
set role authenticated;
set test.uid = '00000000-0000-0000-0000-00000000005a';

do $$
begin
  insert into application (title, company, job_url, profile_id, team_id, created_by)
  values ('Review only', 'Acme', 'https://example.com/ro',
          '00000000-0000-0000-0000-0000000000f0',
          '00000000-0000-0000-0000-00000000000a', auth.uid());
  raise exception 'FAIL: a super admin recorded an application';
exception
  when insufficient_privilege then
    raise notice 'PASS: super admin cannot record applications';
end $$;

update application set notes = 'edited by the platform owner'
 where team_id = '00000000-0000-0000-0000-00000000000a';
select 'super cannot edit an application' as check, count(*) = 0 as expect_true
  from application where notes = 'edited by the platform owner';

delete from application where team_id = '00000000-0000-0000-0000-00000000000a';
select 'super cannot delete an application' as check, count(*) = 1 as expect_true
  from application where team_id = '00000000-0000-0000-0000-00000000000a';

do $$
begin
  insert into candidate_profile (full_name, profile, team_id, created_by)
  values ('Planted', '{}'::jsonb, '00000000-0000-0000-0000-00000000000a', auth.uid());
  raise exception 'FAIL: a super admin created a profile';
exception
  when insufficient_privilege then
    raise notice 'PASS: super admin cannot create profiles';
end $$;

-- Profiles are the exception: the super admin corrects and removes them in
-- any team.
update candidate_profile set full_name = 'Rewritten'
 where id = '00000000-0000-0000-0000-0000000000f0';
select 'super can edit any team''s profile' as check,
       full_name = 'Rewritten' as expect_true
  from candidate_profile where id = '00000000-0000-0000-0000-0000000000f0';
update candidate_profile set full_name = 'First Candidate'
 where id = '00000000-0000-0000-0000-0000000000f0';

-- ...but not move one by rewriting team_id: that would leave its
-- applications behind, and the cooldown blind.
do $$
begin
  update candidate_profile set team_id = '00000000-0000-0000-0000-00000000000c'
   where id = '00000000-0000-0000-0000-0000000000f0';
  raise exception 'FAIL: a profile was moved without its history';
exception
  when insufficient_privilege then
    raise notice 'PASS: team_id only changes through the hand-over';
end $$;

insert into profile_attachment (id, profile_id, label, file_key, file_url, team_id, created_by)
values ('00000000-0000-0000-0000-0000000005a1', '00000000-0000-0000-0000-0000000000f0',
        'Reviewed', 'key-s', 'https://files.example.com/s',
        '00000000-0000-0000-0000-00000000000a', auth.uid());
select 'super can attach a file to any profile' as check, count(*) = 1 as expect_true
  from profile_attachment where id = '00000000-0000-0000-0000-0000000005a1';
delete from profile_attachment where id = '00000000-0000-0000-0000-0000000005a1';
select 'and remove it' as check, count(*) = 0 as expect_true
  from profile_attachment where id = '00000000-0000-0000-0000-0000000005a1';
reset role;

set role authenticated;
set test.uid = '00000000-0000-0000-0000-00000000000c';
insert into candidate_profile (id, full_name, profile, team_id, created_by)
values ('00000000-0000-0000-0000-0000000000fe', 'Short-lived', '{}'::jsonb,
        app_team_id(), auth.uid());
set test.uid = '00000000-0000-0000-0000-00000000005a';
delete from candidate_profile where id = '00000000-0000-0000-0000-0000000000fe';
select 'super can delete any team''s profile' as check, count(*) = 0 as expect_true
  from candidate_profile where id = '00000000-0000-0000-0000-0000000000fe';

do $$
begin
  insert into profile_assignment (profile_id, user_id, team_id, assigned_by)
  values ('00000000-0000-0000-0000-0000000000fa',
          '00000000-0000-0000-0000-0000000000b2',
          '00000000-0000-0000-0000-00000000000a', auth.uid());
  raise exception 'FAIL: a super admin assigned a profile';
exception
  when insufficient_privilege then
    raise notice 'PASS: super admin cannot assign profiles';
end $$;

do $$
begin
  insert into blocked_company (name, normalized_name, team_id, created_by)
  values ('Planted', 'planted', '00000000-0000-0000-0000-00000000000a', auth.uid());
  raise exception 'FAIL: a super admin edited a blocklist';
exception
  when insufficient_privilege then
    raise notice 'PASS: super admin cannot edit the blocklist';
end $$;

do $$
begin
  insert into resume_document (title, profile_id, content, team_id, created_by)
  values ('Planted', '00000000-0000-0000-0000-0000000000f0', '{}'::jsonb,
          '00000000-0000-0000-0000-00000000000a', auth.uid());
  raise exception 'FAIL: a super admin wrote a resume';
exception
  when insufficient_privilege then
    raise notice 'PASS: super admin cannot write resumes';
end $$;
reset role;

\echo ''
\echo '=== 8b. a subadmin is confined to its own team ==='
-- The counterpart assertion: widening the top must not have widened the
-- middle. If in_team() were wrong this is what would catch it.
set role authenticated;
set test.uid = '00000000-0000-0000-0000-00000000000a';
select 'subadmin sees only its own team' as check,
       count(*) = 0 as expect_true
  from application where team_id = '00000000-0000-0000-0000-00000000000c';
select 'subadmin sees no other subadmin' as check, count(*) = 0 as expect_true
  from app_user where id = '00000000-0000-0000-0000-00000000000c';
select 'subadmin sees no other team''s bidder' as check, count(*) = 0 as expect_true
  from app_user where id = '00000000-0000-0000-0000-0000000000b3';
select 'subadmin sees its own bidders' as check, count(*) = 2 as expect_true
  from app_user where created_by_id = auth.uid();
do $$
begin
  update candidate_profile set team_id = '00000000-0000-0000-0000-00000000000c'
   where id = '00000000-0000-0000-0000-0000000000f0';
  raise exception 'FAIL: a subadmin moved a profile out of their team';
exception
  when insufficient_privilege then
    raise notice 'PASS: a subadmin cannot move a profile by update';
end $$;
reset role;

\echo ''
\echo '=== 9a. profiles are invisible to a bidder until assigned ==='
set role authenticated;
set test.uid = '00000000-0000-0000-0000-00000000000a';
insert into candidate_profile (id, full_name, email, profile, team_id, created_by)
values ('00000000-0000-0000-0000-0000000000f1', 'Jane Doe', 'jane@example.com',
        '{"fullName":"Jane Doe","contact":{"email":"jane@example.com","links":[]},"employments":[],"education":[]}'::jsonb,
        app_team_id(), auth.uid());
select 'admin sees profile' as check, count(*) = 1 as expect_true
  from candidate_profile where id = '00000000-0000-0000-0000-0000000000f1';

set test.uid = '00000000-0000-0000-0000-0000000000b1';
select 'unassigned bidder cannot see it' as check, count(*) = 0 as expect_true
  from candidate_profile where id = '00000000-0000-0000-0000-0000000000f1';
select 'bidder sees only what is assigned' as check, count(*) = 1 as expect_true
  from candidate_profile;

set test.uid = '00000000-0000-0000-0000-00000000000a';
insert into profile_assignment (profile_id, user_id, team_id, assigned_by)
values ('00000000-0000-0000-0000-0000000000f1',
        '00000000-0000-0000-0000-0000000000b1', app_team_id(), auth.uid());

set test.uid = '00000000-0000-0000-0000-0000000000b1';
select 'assigned bidder sees it' as check, count(*) = 1 as expect_true
  from candidate_profile where id = '00000000-0000-0000-0000-0000000000f1';
set test.uid = '00000000-0000-0000-0000-0000000000b2';
select 'other bidder still blind' as check, count(*) = 0 as expect_true
  from candidate_profile;
reset role;

\echo ''
\echo '=== 9b. a bidder''s view of a profile is read-only ==='
set role authenticated;
set test.uid = '00000000-0000-0000-0000-0000000000b1';
do $$
begin
  insert into profile_assignment (profile_id, user_id, team_id, assigned_by)
  values ('00000000-0000-0000-0000-0000000000f1',
          '00000000-0000-0000-0000-0000000000b2', app_team_id(), auth.uid());
  raise exception 'FAIL: bidder assigned a profile';
exception
  when insufficient_privilege then
    raise notice 'PASS: bidder cannot assign profiles';
end
$$;

do $$
begin
  insert into candidate_profile (full_name, profile, team_id, created_by)
  values ('Own Candidate', '{}'::jsonb, app_team_id(), auth.uid());
  raise exception 'FAIL: bidder created a profile';
exception
  when insufficient_privilege then
    raise notice 'PASS: bidder cannot create profiles';
end
$$;

update candidate_profile set full_name = 'Hacked'
 where id = '00000000-0000-0000-0000-0000000000f1';
select 'bidder edit blocked' as check,
       (select full_name from candidate_profile
         where id = '00000000-0000-0000-0000-0000000000f1') = 'Jane Doe' as expect_true;

delete from candidate_profile where id = '00000000-0000-0000-0000-0000000000f1';
select 'bidder delete blocked' as check, count(*) = 1 as expect_true
  from candidate_profile where id = '00000000-0000-0000-0000-0000000000f1';
reset role;

-- Attachments are part of the profile: visible to the assignee, not theirs to
-- add or remove.
set role authenticated;
set test.uid = '00000000-0000-0000-0000-00000000000a';
insert into profile_attachment (profile_id, label, file_key, file_url, team_id, created_by)
values ('00000000-0000-0000-0000-0000000000f1', 'Photo', 'key-1',
        'https://files.example.com/1', app_team_id(), auth.uid());

set test.uid = '00000000-0000-0000-0000-0000000000b1';
select 'assignee sees the attachment' as check, count(*) = 1 as expect_true
  from profile_attachment where profile_id = '00000000-0000-0000-0000-0000000000f1';
do $$
begin
  insert into profile_attachment (profile_id, label, file_key, file_url, team_id, created_by)
  values ('00000000-0000-0000-0000-0000000000f1', 'Mine', 'key-2',
          'https://files.example.com/2', app_team_id(), auth.uid());
  raise exception 'FAIL: bidder attached a file to a profile';
exception
  when insufficient_privilege then
    raise notice 'PASS: bidder cannot add attachments';
end
$$;
delete from profile_attachment where profile_id = '00000000-0000-0000-0000-0000000000f1';
select 'bidder cannot remove an attachment' as check, count(*) = 1 as expect_true
  from profile_attachment where profile_id = '00000000-0000-0000-0000-0000000000f1';
reset role;

\echo ''
\echo '=== 9c. assignments stay inside one team ==='
set role authenticated;
set test.uid = '00000000-0000-0000-0000-00000000000c';
insert into candidate_profile (id, full_name, profile, team_id, created_by)
values ('00000000-0000-0000-0000-0000000000fc', 'Team C Candidate', '{}'::jsonb,
        app_team_id(), auth.uid());

set test.uid = '00000000-0000-0000-0000-00000000000a';
do $$
begin
  insert into profile_assignment (profile_id, user_id, team_id, assigned_by)
  values ('00000000-0000-0000-0000-0000000000f1',
          '00000000-0000-0000-0000-0000000000b3', app_team_id(), auth.uid());
  raise exception 'FAIL: a profile was assigned to another team''s bidder';
exception
  when insufficient_privilege then
    raise notice 'PASS: cannot assign to another team''s bidder';
end
$$;

do $$
begin
  insert into profile_assignment (profile_id, user_id, team_id, assigned_by)
  values ('00000000-0000-0000-0000-0000000000fc',
          '00000000-0000-0000-0000-0000000000b1', app_team_id(), auth.uid());
  raise exception 'FAIL: another team''s profile was assigned';
exception
  when insufficient_privilege then
    raise notice 'PASS: cannot assign another team''s profile';
end
$$;

do $$
begin
  insert into profile_assignment (profile_id, user_id, team_id, assigned_by)
  values ('00000000-0000-0000-0000-0000000000f1',
          '00000000-0000-0000-0000-00000000000a', app_team_id(), auth.uid());
  raise exception 'FAIL: a profile was assigned to a subadmin';
exception
  when insufficient_privilege then
    raise notice 'PASS: only bidders take assignments';
end
$$;

do $$
begin
  insert into profile_attachment (profile_id, label, file_key, file_url, team_id, created_by)
  values ('00000000-0000-0000-0000-0000000000fc', 'Cross', 'key-x',
          'https://files.example.com/x', app_team_id(), auth.uid());
  raise exception 'FAIL: attached a file to another team''s profile';
exception
  when insufficient_privilege then
    raise notice 'PASS: attachments must match their profile''s team';
end
$$;
reset role;

\echo ''
\echo '=== 9d. SSN round-trips, and a wrong key yields null not plaintext ==='
-- As the database owner: the crypto helpers are not callable from a session at
-- all (checked below), only by the service role the SSN actions use.
update candidate_profile
   set ssn_encrypted = encrypt_ssn('123-45-6789', 'correct-horse-battery')
 where id = '00000000-0000-0000-0000-0000000000f1';

select 'ciphertext is not plaintext' as check,
       position('123456789' in encode(ssn_encrypted, 'escape')) = 0 as expect_true
  from candidate_profile where id = '00000000-0000-0000-0000-0000000000f1';

select 'right key decrypts, digits only' as check,
       decrypt_ssn(ssn_encrypted, 'correct-horse-battery') = '123456789' as expect_true
  from candidate_profile where id = '00000000-0000-0000-0000-0000000000f1';

select 'wrong key yields null' as check,
       decrypt_ssn(ssn_encrypted, 'wrong-key') is null as expect_true
  from candidate_profile where id = '00000000-0000-0000-0000-0000000000f1';

\echo ''
\echo '=== 9e. no browser session can call the SSN functions ==='
-- Revoking from public is not enough on Supabase, whose default privileges
-- grant each API role by name. These are the grants that remain.
select fn as check,
       not has_function_privilege('authenticated', fn, 'execute')
       and not has_function_privilege('anon', fn, 'execute') as expect_true
  from unnest(array[
    'public.reveal_ssn(uuid, text)',
    'public.store_ssn(uuid, text, text)',
    'public.encrypt_ssn(text, text)',
    'public.decrypt_ssn(bytea, text)'
  ]) as fn;

select 'service role can still reveal' as check,
       has_function_privilege('service_role', 'public.reveal_ssn(uuid, text)', 'execute')
       and has_function_privilege('service_role', 'public.store_ssn(uuid, text, text)', 'execute')
       as expect_true;

select fn || ' is not anon''s' as check,
       has_function_privilege('authenticated', fn, 'execute')
       and not has_function_privilege('anon', fn, 'execute') as expect_true
  from unnest(array[
    'public.assign_profile_to_team(uuid, uuid)',
    'public.transfer_team(uuid, uuid)'
  ]) as fn;

\echo ''
\echo '=== 9f. bidder cannot reach the SSN ciphertext at all ==='
set role authenticated;
set test.uid = '00000000-0000-0000-0000-0000000000b2';
select 'unassigned bidder gets no row' as check, count(*) = 0 as expect_true
  from candidate_profile where id = '00000000-0000-0000-0000-0000000000f1';
reset role;

\echo ''
\echo '=== 9g. the SSN access log is append-only, and the subadmin''s to write ==='
set role authenticated;
set test.uid = '00000000-0000-0000-0000-00000000000a';
insert into ssn_access_log (profile_id, actor_id, team_id)
values ('00000000-0000-0000-0000-0000000000f1', auth.uid(), app_team_id());
select 'log entry recorded' as check, count(*) = 1 as expect_true from ssn_access_log;
delete from ssn_access_log;
select 'log cannot be deleted' as check, count(*) = 1 as expect_true from ssn_access_log;
update ssn_access_log set actor_id = null;
select 'log cannot be edited' as check,
       (select count(*) from ssn_access_log where actor_id is not null) = 1 as expect_true;

set test.uid = '00000000-0000-0000-0000-0000000000b1';
do $$
begin
  insert into ssn_access_log (profile_id, actor_id, team_id)
  values ('00000000-0000-0000-0000-0000000000f1', auth.uid(), app_team_id());
  raise exception 'FAIL: a bidder wrote to the SSN log';
exception
  when insufficient_privilege then
    raise notice 'PASS: bidder cannot write the SSN log';
end
$$;
select 'bidder cannot read the log' as check, count(*) = 0 as expect_true
  from ssn_access_log;

set test.uid = '00000000-0000-0000-0000-00000000005a';
select 'super admin audits every team' as check, count(*) = 1 as expect_true
  from ssn_access_log;
reset role;

\echo ''
\echo '=== 10a. sharing a profile shares its application history ==='
-- b2 is assigned the same profile as b1, then b1 records against it.
set role authenticated;
set test.uid = '00000000-0000-0000-0000-00000000000a';
insert into profile_assignment (profile_id, user_id, team_id, assigned_by)
values ('00000000-0000-0000-0000-0000000000f1',
        '00000000-0000-0000-0000-0000000000b2', app_team_id(), auth.uid());

set test.uid = '00000000-0000-0000-0000-0000000000b1';
insert into application (id, title, company, job_url, profile_id, team_id, created_by)
values ('00000000-0000-0000-0000-00000000a001', 'Backend Eng', 'Globex',
        'https://example.com/g1', '00000000-0000-0000-0000-0000000000f1',
        app_team_id(), auth.uid());

set test.uid = '00000000-0000-0000-0000-0000000000b2';
select 'teammate sees shared-profile row' as check, count(*) = 1 as expect_true
  from application where id = '00000000-0000-0000-0000-00000000a001';
reset role;

\echo ''
\echo '=== 10b. ...but cannot change or delete it ==='
set role authenticated;
set test.uid = '00000000-0000-0000-0000-0000000000b2';
update application set title = 'Hijacked'
 where id = '00000000-0000-0000-0000-00000000a001';
select 'teammate edit blocked' as check,
       (select title from application
         where id = '00000000-0000-0000-0000-00000000a001') = 'Backend Eng' as expect_true;
delete from application where id = '00000000-0000-0000-0000-00000000a001';
select 'teammate delete blocked' as check, count(*) = 1 as expect_true
  from application where id = '00000000-0000-0000-0000-00000000a001';
reset role;

\echo ''
\echo '=== 10c. an unshared profile stays private ==='
-- A second profile, assigned to b1 only.
set role authenticated;
set test.uid = '00000000-0000-0000-0000-00000000000a';
insert into candidate_profile (id, full_name, email, profile, team_id, created_by)
values ('00000000-0000-0000-0000-0000000000f2', 'Solo Candidate', 'solo@example.com',
        '{"fullName":"Solo","contact":{"email":"solo@example.com","links":[]},"employments":[],"education":[]}'::jsonb,
        app_team_id(), auth.uid());
insert into profile_assignment (profile_id, user_id, team_id, assigned_by)
values ('00000000-0000-0000-0000-0000000000f2',
        '00000000-0000-0000-0000-0000000000b1', app_team_id(), auth.uid());

set test.uid = '00000000-0000-0000-0000-0000000000b1';
insert into application (id, title, company, job_url, profile_id, team_id, created_by)
values ('00000000-0000-0000-0000-00000000a002', 'Solo Role', 'Initech',
        'https://example.com/i1', '00000000-0000-0000-0000-0000000000f2',
        app_team_id(), auth.uid());

set test.uid = '00000000-0000-0000-0000-0000000000b2';
select 'unshared profile row hidden' as check, count(*) = 0 as expect_true
  from application where id = '00000000-0000-0000-0000-00000000a002';
reset role;

\echo ''
\echo '=== 10d. 14-day cooldown blocks a repeat for the same profile ==='
set role authenticated;
set test.uid = '00000000-0000-0000-0000-0000000000b2';
do $$
begin
  -- Same profile, same company, different person and different role.
  insert into application (title, company, job_url, profile_id, team_id, created_by)
  values ('Platform Eng', 'globex', 'https://example.com/g2',
          '00000000-0000-0000-0000-0000000000f1', app_team_id(), auth.uid());
  raise exception 'FAIL: duplicate within the window was allowed';
exception
  when check_violation then
    raise notice 'PASS: repeat inside 14 days rejected';
end
$$;
reset role;

\echo ''
\echo '=== 10e. ...matches on normalised company name ==='
set role authenticated;
set test.uid = '00000000-0000-0000-0000-0000000000b1';
do $$
begin
  insert into application (title, company, job_url, profile_id, team_id, created_by)
  values ('Any', 'Globex, Inc.', 'https://example.com/g3',
          '00000000-0000-0000-0000-0000000000f1', app_team_id(), auth.uid());
  raise exception 'FAIL: punctuation walked around the cooldown';
exception
  when check_violation then
    raise notice 'PASS: "Globex, Inc." matched "Globex"';
end
$$;
reset role;

\echo ''
\echo '=== 10f. a different profile, and an expired window, are both fine ==='
set role authenticated;
set test.uid = '00000000-0000-0000-0000-0000000000b1';
-- Same company, different profile: allowed.
insert into application (title, company, job_url, profile_id, team_id, created_by)
values ('Other Candidate', 'Globex', 'https://example.com/g4',
        '00000000-0000-0000-0000-0000000000f2', app_team_id(), auth.uid());
select 'other profile allowed' as check, count(*) = 1 as expect_true
  from application
 where company = 'Globex' and profile_id = '00000000-0000-0000-0000-0000000000f2';

-- Age the original past the window, then the same company reopens.
reset role;
update application set applied_at = now() - interval '15 days'
 where id = '00000000-0000-0000-0000-00000000a001';

set role authenticated;
set test.uid = '00000000-0000-0000-0000-0000000000b1';
insert into application (title, company, job_url, profile_id, team_id, created_by)
values ('Reapply', 'Globex', 'https://example.com/g5',
        '00000000-0000-0000-0000-0000000000f1', app_team_id(), auth.uid());
select 'reapply after 14 days allowed' as check, count(*) = 1 as expect_true
  from application where title = 'Reapply';
reset role;

\echo ''
\echo '=== 10g. archiving is an update, and does not lift the cooldown ==='
set role authenticated;
set test.uid = '00000000-0000-0000-0000-0000000000b1';

-- b1 archives their own row. No new policy: archiving is an ordinary update,
-- so it inherits "your own rows, or any if you're the subadmin".
update application set archived_at = now() where id = '00000000-0000-0000-0000-00000000a001';
select 'owner can archive' as check, archived_at is not null as expect_true
  from application where id = '00000000-0000-0000-0000-00000000a001';

-- ...and the archived row still blocks a repeat. Archiving tidies a view; it
-- does not retract the application.
do $$
begin
  insert into application (title, company, job_url, applied_at, profile_id, team_id, created_by)
  values ('Sneak Past', 'Globex', 'https://example.com/g6',
          (select applied_at from application where id = '00000000-0000-0000-0000-00000000a001'),
          '00000000-0000-0000-0000-0000000000f1', app_team_id(), auth.uid());
  raise exception 'FAIL: archiving walked around the cooldown';
exception
  when check_violation then
    raise notice 'PASS: archived row still holds the company closed';
end
$$;

update application set archived_at = null where id = '00000000-0000-0000-0000-00000000a001';
select 'owner can restore' as check, archived_at is null as expect_true
  from application where id = '00000000-0000-0000-0000-00000000a001';
reset role;

-- A teammate who only sees the row through a shared profile still cannot
-- archive it — same check that already refuses their edits.
set role authenticated;
set test.uid = '00000000-0000-0000-0000-0000000000b2';
update application set archived_at = now() where id = '00000000-0000-0000-0000-00000000a001';
select 'teammate cannot archive' as check, count(*) = 0 as expect_true
  from application where id = '00000000-0000-0000-0000-00000000a001' and archived_at is not null;
reset role;

\echo ''
\echo '=== 11. billing status is the subadmin''s ==='
set role authenticated;
set test.uid = '00000000-0000-0000-0000-0000000000b1';

do $$
begin
  update application set billing = 'billed'
   where id = '00000000-0000-0000-0000-00000000a001';
  raise exception 'FAIL: bidder changed billing';
exception
  when insufficient_privilege then
    raise notice 'PASS: bidder cannot change billing';
end
$$;

do $$
begin
  insert into application (title, company, job_url, profile_id, billing, team_id, created_by)
  values ('Presumptuous', 'Umbrella', 'https://example.com/u1',
          '00000000-0000-0000-0000-0000000000f2', 'billed', app_team_id(), auth.uid());
  raise exception 'FAIL: bidder inserted a billed application';
exception
  when insufficient_privilege then
    raise notice 'PASS: bidder cannot insert non-default billing';
end
$$;

-- A bidder editing their own row without touching billing must still work.
update application set title = 'Renamed by owner'
 where id = '00000000-0000-0000-0000-00000000a001';
select 'bidder can still edit own row' as check,
       (select title from application
         where id = '00000000-0000-0000-0000-00000000a001') = 'Renamed by owner' as expect_true;

-- And the subadmin may set it.
set test.uid = '00000000-0000-0000-0000-00000000000a';
update application set billing = 'billed'
 where id = '00000000-0000-0000-0000-00000000a001';
select 'subadmin can change billing' as check,
       (select billing from application
         where id = '00000000-0000-0000-0000-00000000a001') = 'billed' as expect_true;
reset role;

\echo ''
\echo '=== 12. a bidder builds resumes for assigned profiles only ==='
set role authenticated;
set test.uid = '00000000-0000-0000-0000-0000000000b1';
insert into resume_document (id, title, profile_id, content, team_id, created_by)
values ('00000000-0000-0000-0000-0000000000d1', 'Jane — Backend',
        '00000000-0000-0000-0000-0000000000f1',
        '{"targetTitle":"Backend","summary":"x","skills":[],"experiences":[]}'::jsonb,
        app_team_id(), auth.uid());
select 'bidder sees own resume' as check, count(*) = 1 as expect_true
  from resume_document where id = '00000000-0000-0000-0000-0000000000d1';

do $$
begin
  insert into resume_document (title, profile_id, content, team_id, created_by)
  values ('Not mine', '00000000-0000-0000-0000-0000000000fa', '{}'::jsonb,
          app_team_id(), auth.uid());
  raise exception 'FAIL: bidder wrote a resume for an unassigned profile';
exception
  when insufficient_privilege then
    raise notice 'PASS: resume for an unassigned profile refused';
end
$$;

do $$
begin
  update resume_document set profile_id = '00000000-0000-0000-0000-0000000000fa'
   where id = '00000000-0000-0000-0000-0000000000d1';
  raise exception 'FAIL: a resume was re-pointed at an unassigned profile';
exception
  when insufficient_privilege then
    raise notice 'PASS: cannot move a resume to an unassigned profile';
end
$$;

-- A teammate on the same profile can read it, but it is not theirs to change.
set test.uid = '00000000-0000-0000-0000-0000000000b2';
select 'co-assignee sees the resume' as check, count(*) = 1 as expect_true
  from resume_document where id = '00000000-0000-0000-0000-0000000000d1';
update resume_document set title = 'Taken over'
 where id = '00000000-0000-0000-0000-0000000000d1';
select 'co-assignee cannot edit it' as check,
       (select title from resume_document
         where id = '00000000-0000-0000-0000-0000000000d1') = 'Jane — Backend' as expect_true;

-- The super admin reviews it; the subadmin may edit it.
set test.uid = '00000000-0000-0000-0000-00000000005a';
select 'super sees the resume' as check, count(*) = 1 as expect_true
  from resume_document where id = '00000000-0000-0000-0000-0000000000d1';
update resume_document set title = 'Reviewed'
 where id = '00000000-0000-0000-0000-0000000000d1';
select 'super cannot edit it' as check,
       (select title from resume_document
         where id = '00000000-0000-0000-0000-0000000000d1') = 'Jane — Backend' as expect_true;

set test.uid = '00000000-0000-0000-0000-00000000000a';
update resume_document set title = 'Jane — Backend (edited)'
 where id = '00000000-0000-0000-0000-0000000000d1';
select 'subadmin can edit it' as check,
       (select title from resume_document
         where id = '00000000-0000-0000-0000-0000000000d1') = 'Jane — Backend (edited)' as expect_true;
reset role;

\echo ''
\echo '=== 12b. unassigning takes the profile away, history stays visible ==='
set role authenticated;
set test.uid = '00000000-0000-0000-0000-00000000000a';
delete from profile_assignment
 where profile_id = '00000000-0000-0000-0000-0000000000f2'
   and user_id = '00000000-0000-0000-0000-0000000000b1';

set test.uid = '00000000-0000-0000-0000-0000000000b1';
select 'unassigned profile is gone' as check, count(*) = 0 as expect_true
  from candidate_profile where id = '00000000-0000-0000-0000-0000000000f2';
select 'own application still visible' as check, count(*) = 1 as expect_true
  from application where id = '00000000-0000-0000-0000-00000000a002';
do $$
begin
  update application set title = 'Still working it'
   where id = '00000000-0000-0000-0000-00000000a002';
  raise exception 'FAIL: bidder edited an application for an unassigned profile';
exception
  when insufficient_privilege then
    raise notice 'PASS: unassigned profile''s applications are read-only';
end
$$;

-- Put it back for the sections that follow.
set test.uid = '00000000-0000-0000-0000-00000000000a';
insert into profile_assignment (profile_id, user_id, team_id, assigned_by)
values ('00000000-0000-0000-0000-0000000000f2',
        '00000000-0000-0000-0000-0000000000b1', app_team_id(), auth.uid());
reset role;

\echo ''
\echo '=== 13. a remaining resume_builder becomes a bidder, keeping their profiles ==='
-- A database that still has one, as before this change: the constraint is
-- lifted to plant the row, then part 1 runs again the way it would in the SQL
-- editor.
alter table app_user drop constraint app_user_role_retired;
insert into auth.users (id, email)
  values ('00000000-0000-0000-0000-0000000000e0', 'builder@example.com');
update app_user set role = 'resume_builder',
                    created_by_id = '00000000-0000-0000-0000-00000000000a'
 where id = '00000000-0000-0000-0000-0000000000e0';
insert into candidate_profile (id, full_name, profile, team_id, created_by)
values ('00000000-0000-0000-0000-0000000000e1', 'Builder''s Candidate', '{}'::jsonb,
        '00000000-0000-0000-0000-00000000000a',
        '00000000-0000-0000-0000-0000000000e0');

set client_min_messages = warning;
\o /dev/null
\ir ../schema/01_tables.sql
\o
reset client_min_messages;

select 'former builder is a bidder' as check, role::text = 'bidder' as expect_true
  from app_user where id = '00000000-0000-0000-0000-0000000000e0';
select 'and is assigned what they built' as check, count(*) = 1 as expect_true
  from profile_assignment
 where user_id = '00000000-0000-0000-0000-0000000000e0'
   and profile_id = '00000000-0000-0000-0000-0000000000e1';

set role authenticated;
set test.uid = '00000000-0000-0000-0000-0000000000e0';
select 'they still see their candidate' as check, count(*) = 1 as expect_true
  from candidate_profile where id = '00000000-0000-0000-0000-0000000000e1';
reset role;

do $$
begin
  update app_user set role = 'resume_builder'
   where id = '00000000-0000-0000-0000-0000000000e0';
  raise exception 'FAIL: the retired role was accepted';
exception
  when check_violation then
    raise notice 'PASS: resume_builder can no longer be held';
end
$$;

\echo ''
\echo '=== 14. a super admin hands a profile to a subadmin, history and all ==='

set role authenticated;
set test.uid = '00000000-0000-0000-0000-00000000000a';
insert into candidate_profile (id, team_id, created_by, full_name, profile)
values ('00000000-0000-0000-0000-0000000000f9', app_team_id(), auth.uid(),
        'Moving Candidate', '{}'::jsonb);
insert into application (id, title, company, job_url, profile_id, team_id, created_by)
values ('00000000-0000-0000-0000-00000000a900', 'Moved Role', 'Umbrella',
        'https://example.com/moved', '00000000-0000-0000-0000-0000000000f9',
        app_team_id(), auth.uid());
-- A bidder in the *old* team is assigned to it.
insert into profile_assignment (profile_id, user_id, team_id, assigned_by)
values ('00000000-0000-0000-0000-0000000000f9',
        '00000000-0000-0000-0000-0000000000b1', app_team_id(), auth.uid());
reset role;

-- A subadmin may not hand profiles around, even their own.
set role authenticated;
set test.uid = '00000000-0000-0000-0000-00000000000a';
do $$
begin
  perform assign_profile_to_team(
    '00000000-0000-0000-0000-0000000000f9',
    '00000000-0000-0000-0000-00000000000c');
  raise exception 'FAIL: a subadmin moved a profile between teams';
exception
  when insufficient_privilege then
    raise notice 'PASS: only a super admin can hand a profile over';
end $$;
reset role;

set role authenticated;
set test.uid = '00000000-0000-0000-0000-00000000005a';

-- Not to a bidder: a team is a subadmin's id, and handing a profile to a
-- bidder would make a team app_team_id() can never resolve to.
do $$
begin
  perform assign_profile_to_team(
    '00000000-0000-0000-0000-0000000000f9',
    '00000000-0000-0000-0000-0000000000b1');
  raise exception 'FAIL: a profile was handed to a bidder';
exception
  when invalid_parameter_value then
    raise notice 'PASS: profiles can only be handed to a subadmin';
end $$;

-- The real move.
select assign_profile_to_team(
  '00000000-0000-0000-0000-0000000000f9',
  '00000000-0000-0000-0000-00000000000c');
reset role;

set role authenticated;
set test.uid = '00000000-0000-0000-0000-00000000005a';
select 'profile moved to the new team' as check,
       team_id = '00000000-0000-0000-0000-00000000000c' as expect_true
  from candidate_profile where id = '00000000-0000-0000-0000-0000000000f9';

-- The point of the whole exercise: history travels, so the cooldown still
-- knows where this candidate has already been sent.
select 'its applications moved too' as check,
       team_id = '00000000-0000-0000-0000-00000000000c' as expect_true
  from application where id = '00000000-0000-0000-0000-00000000a900';

-- The old team's bidder loses it; the new owner re-assigns to their own.
select 'old assignments were dropped' as check, count(*) = 0 as expect_true
  from profile_assignment
 where profile_id = '00000000-0000-0000-0000-0000000000f9';
reset role;

\echo ''
\echo '=== 14b. the new owner sees it; the old one does not ==='
set role authenticated;
set test.uid = '00000000-0000-0000-0000-00000000000c';
select 'new owner sees the profile' as check, count(*) = 1 as expect_true
  from candidate_profile where id = '00000000-0000-0000-0000-0000000000f9';
select 'new owner sees its history' as check, count(*) = 1 as expect_true
  from application where id = '00000000-0000-0000-0000-00000000a900';
reset role;

set role authenticated;
set test.uid = '00000000-0000-0000-0000-00000000000a';
select 'previous owner no longer sees it' as check, count(*) = 0 as expect_true
  from candidate_profile where id = '00000000-0000-0000-0000-0000000000f9';
select 'nor its history' as check, count(*) = 0 as expect_true
  from application where id = '00000000-0000-0000-0000-00000000a900';
reset role;

\echo ''
\echo '=== 14c. a session with no app_user row cannot hand profiles over ==='

-- A valid JWT whose account has no app_user row: an account that was deleted
-- while signed in, or an auth.users row that never got one.
--
-- Every role predicate answers null for them, and the guard was written
-- `if not is_super_admin()`. `if null` does not branch, so the guard was
-- skipped and the body — SECURITY DEFINER, so RLS does not stop it either —
-- ran. The predicates coalesce to false now; this is what holds that shut.
set role authenticated;
set test.uid = '00000000-0000-0000-0000-0000000000de';

select 'no app_user row, so no role' as check, app_role() is null as expect_true;
select 'is_super_admin() is false, not null' as check,
       is_super_admin() = false as expect_true;
select 'is_admin() is false, not null' as check, is_admin() = false as expect_true;
select 'is_subadmin() is false, not null' as check, is_subadmin() = false as expect_true;
select 'in_team() is false, not null' as check,
       in_team('00000000-0000-0000-0000-00000000000c') = false as expect_true;
select 'in_own_team() is false, not null' as check,
       in_own_team('00000000-0000-0000-0000-00000000000c') = false as expect_true;

do $$
begin
  perform assign_profile_to_team(
    '00000000-0000-0000-0000-0000000000f9',
    '00000000-0000-0000-0000-00000000000a');
  raise exception 'FAIL: a session with no app_user row moved a profile';
exception
  when insufficient_privilege then
    raise notice 'PASS: a roleless session is refused the hand-over';
end $$;
reset role;

-- And it really did not move.
set role authenticated;
set test.uid = '00000000-0000-0000-0000-00000000005a';
select 'the profile stayed where it was' as check,
       team_id = '00000000-0000-0000-0000-00000000000c' as expect_true
  from candidate_profile where id = '00000000-0000-0000-0000-0000000000f9';
reset role;

\echo ''
\echo '=== 15. transferring a team before its subadmin is deleted ==='
-- Team D: subadmin d and bidder b4, with a profile, an assignment, an
-- application, a resume, and a blocklist that overlaps team C's.
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000d', 'admin_d@example.com'),
  ('00000000-0000-0000-0000-0000000000b4', 'b4@example.com');
update app_user set role = 'subadmin'
 where id = '00000000-0000-0000-0000-00000000000d';
update app_user set role = 'bidder', created_by_id = '00000000-0000-0000-0000-00000000000d'
 where id = '00000000-0000-0000-0000-0000000000b4';

-- A calendar event the subadmin created, in the calendar's table. Stood in
-- for here so the cross-app branch of transfer_team() runs.
create table calendar_event (
  id uuid primary key default gen_random_uuid(),
  created_by uuid
);
insert into calendar_event (created_by) values ('00000000-0000-0000-0000-00000000000d');

-- A generation logged against the team, which should follow it.
insert into resume_generation (team_id, created_by, model, ok)
values ('00000000-0000-0000-0000-00000000000d',
        '00000000-0000-0000-0000-00000000000d', 'test/model', true);

set role authenticated;
set test.uid = '00000000-0000-0000-0000-00000000000d';
insert into candidate_profile (id, full_name, profile, team_id, created_by)
values ('00000000-0000-0000-0000-0000000000fd', 'Team D Candidate', '{}'::jsonb,
        app_team_id(), auth.uid());
insert into profile_assignment (profile_id, user_id, team_id, assigned_by)
values ('00000000-0000-0000-0000-0000000000fd',
        '00000000-0000-0000-0000-0000000000b4', app_team_id(), auth.uid());
insert into blocked_company (name, normalized_name, team_id, created_by)
values ('Acme', 'acme', app_team_id(), auth.uid()),
       ('Initech', 'initech', app_team_id(), auth.uid());

set test.uid = '00000000-0000-0000-0000-0000000000b4';
insert into application (id, title, company, job_url, profile_id, team_id, created_by)
values ('00000000-0000-0000-0000-00000000ae01', 'D Role', 'Hooli',
        'https://example.com/d1', '00000000-0000-0000-0000-0000000000fd',
        app_team_id(), auth.uid());
insert into resume_document (id, title, profile_id, content, team_id, created_by)
values ('00000000-0000-0000-0000-0000000000dd', 'D resume',
        '00000000-0000-0000-0000-0000000000fd', '{}'::jsonb, app_team_id(), auth.uid());

set test.uid = '00000000-0000-0000-0000-00000000000c';
insert into blocked_company (name, normalized_name, team_id, created_by)
values ('ACME Inc', 'acme', app_team_id(), auth.uid());
reset role;

set role authenticated;
set test.uid = '00000000-0000-0000-0000-00000000000a';
do $$
begin
  perform transfer_team('00000000-0000-0000-0000-00000000000d',
                        '00000000-0000-0000-0000-00000000000a');
  raise exception 'FAIL: a subadmin took over another team';
exception
  when insufficient_privilege then
    raise notice 'PASS: only a super admin can move a team';
end $$;

set test.uid = '00000000-0000-0000-0000-0000000000de';
do $$
begin
  perform transfer_team('00000000-0000-0000-0000-00000000000d',
                        '00000000-0000-0000-0000-00000000000c');
  raise exception 'FAIL: a roleless session moved a team';
exception
  when insufficient_privilege then
    raise notice 'PASS: a roleless session cannot move a team';
end $$;

set test.uid = '00000000-0000-0000-0000-00000000005a';
do $$
begin
  perform transfer_team('00000000-0000-0000-0000-00000000000d',
                        '00000000-0000-0000-0000-0000000000b3');
  raise exception 'FAIL: a team was handed to a bidder';
exception
  when invalid_parameter_value then
    raise notice 'PASS: a team only moves to a subadmin';
end $$;

do $$
begin
  perform transfer_team('00000000-0000-0000-0000-00000000000d',
                        '00000000-0000-0000-0000-00000000000d');
  raise exception 'FAIL: a team was handed to itself';
exception
  when invalid_parameter_value then
    raise notice 'PASS: a team cannot move to its own subadmin';
end $$;

select transfer_team('00000000-0000-0000-0000-00000000000d',
                     '00000000-0000-0000-0000-00000000000c');
reset role;

-- As the owner, so the counts are the whole table rather than what one
-- caller can see.
select 'nothing is left on team D' as check,
       (select count(*) from candidate_profile  where team_id = '00000000-0000-0000-0000-00000000000d')
     + (select count(*) from application        where team_id = '00000000-0000-0000-0000-00000000000d')
     + (select count(*) from resume_document    where team_id = '00000000-0000-0000-0000-00000000000d')
     + (select count(*) from profile_assignment where team_id = '00000000-0000-0000-0000-00000000000d')
     + (select count(*) from blocked_company    where team_id = '00000000-0000-0000-0000-00000000000d')
     + (select count(*) from resume_generation  where team_id = '00000000-0000-0000-0000-00000000000d')
     + (select count(*) from app_user where created_by_id = '00000000-0000-0000-0000-00000000000d')
       = 0 as expect_true;
select 'the blocklist merged, one row per company' as check,
       (select count(*) from blocked_company
         where team_id = '00000000-0000-0000-0000-00000000000c'
           and normalized_name = 'acme') = 1
       and (select count(*) from blocked_company
         where team_id = '00000000-0000-0000-0000-00000000000c'
           and normalized_name = 'initech') = 1 as expect_true;
select 'the calendar event changed hands' as check,
       created_by = '00000000-0000-0000-0000-00000000000c' as expect_true
  from calendar_event;

set role authenticated;
set test.uid = '00000000-0000-0000-0000-0000000000b4';
select 'the bidder moved with the team' as check,
       app_team_id() = '00000000-0000-0000-0000-00000000000c' as expect_true;
select 'and keeps their assigned profile' as check, count(*) = 1 as expect_true
  from candidate_profile where id = '00000000-0000-0000-0000-0000000000fd';

set test.uid = '00000000-0000-0000-0000-00000000000c';
select 'the inheritor sees the profile' as check, count(*) = 1 as expect_true
  from candidate_profile where id = '00000000-0000-0000-0000-0000000000fd';
select 'and its application' as check, count(*) = 1 as expect_true
  from application where id = '00000000-0000-0000-0000-00000000ae01';
select 'and the bidder' as check, count(*) = 1 as expect_true
  from app_user where id = '00000000-0000-0000-0000-0000000000b4';
reset role;

drop table calendar_event;

-- With the team empty, deleting the subadmin takes nothing with it.
delete from auth.users where id = '00000000-0000-0000-0000-00000000000d';
select 'deleting the emptied subadmin lost nothing' as check, count(*) = 1 as expect_true
  from candidate_profile where id = '00000000-0000-0000-0000-0000000000fd';

\echo ''
\echo '=== 16. blocklist is team-wide readable, edited by the subadmin ==='
set role authenticated;
set test.uid = '00000000-0000-0000-0000-00000000000a';
insert into blocked_company (name, normalized_name, team_id, created_by)
values ('Evil Corp', 'evil corp', app_team_id(), auth.uid());
set test.uid = '00000000-0000-0000-0000-0000000000b1';
select 'bidder reads blocklist' as check, count(*) = 1 as expect_true from blocked_company;
delete from blocked_company;
select 'bidder delete blocked' as check, count(*) = 1 as expect_true from blocked_company;
do $$
begin
  insert into blocked_company (name, normalized_name, team_id, created_by)
  values ('Mine', 'mine', app_team_id(), auth.uid());
  raise exception 'FAIL: bidder added to the blocklist';
exception
  when insufficient_privilege then
    raise notice 'PASS: bidder cannot add to the blocklist';
end
$$;
set test.uid = '00000000-0000-0000-0000-00000000000a';
delete from blocked_company where normalized_name = 'evil corp';
select 'subadmin can remove an entry' as check, count(*) = 0 as expect_true
  from blocked_company;
reset role;

\echo ''
\echo '=== 17. generation settings are the super admin''s; the log is read-only ==='
set role authenticated;
set test.uid = '00000000-0000-0000-0000-00000000005a';
select 'super admin reads the one settings row' as check, count(*) = 1 as expect_true
  from generation_setting;
update generation_setting
   set system_prompt = 'Write tight resumes.', model = 'test/model', updated_by = auth.uid();
select 'super admin changes the prompt and model' as check,
       system_prompt = 'Write tight resumes.' and model = 'test/model' as expect_true
  from generation_setting;
do $$
begin
  update generation_setting set updated_by = '00000000-0000-0000-0000-00000000000a';
  raise exception 'FAIL: the change was signed as someone else';
exception
  when insufficient_privilege then
    raise notice 'PASS: updated_by must be the super admin';
end $$;

set test.uid = '00000000-0000-0000-0000-00000000000a';
select 'a subadmin cannot read the prompt' as check, count(*) = 0 as expect_true
  from generation_setting;
update generation_setting set system_prompt = 'Hijacked';
set test.uid = '00000000-0000-0000-0000-0000000000b1';
select 'nor can a bidder' as check, count(*) = 0 as expect_true from generation_setting;
reset role;
select 'nobody else changed it' as check, system_prompt = 'Write tight resumes.' as expect_true
  from generation_setting;

-- The log: one row per team, written as the owner (the server's service role).
insert into resume_generation (team_id, created_by, model, ok) values
  ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000000b1', 'test/model', true),
  ('00000000-0000-0000-0000-00000000000c', '00000000-0000-0000-0000-00000000000c', 'test/model', false);

set role authenticated;
set test.uid = '00000000-0000-0000-0000-00000000000a';
select 'a subadmin sees their team''s generations only' as check,
       count(*) = 1 and bool_and(team_id = '00000000-0000-0000-0000-00000000000a') as expect_true
  from resume_generation;
set test.uid = '00000000-0000-0000-0000-0000000000b1';
select 'a bidder sees none' as check, count(*) = 0 as expect_true from resume_generation;
do $$
begin
  insert into resume_generation (team_id, created_by, model, ok)
  values (app_team_id(), auth.uid(), 'forged', true);
  raise exception 'FAIL: a browser session wrote to the generation log';
exception
  when insufficient_privilege then
    raise notice 'PASS: the generation log is written by the server only';
end $$;
set test.uid = '00000000-0000-0000-0000-00000000005a';
select 'the super admin sees every team''s' as check, count(*) >= 3 as expect_true
  from resume_generation;
reset role;

\echo ''
\echo '=== 18. reasoning defaults to the cheapest; lab runs keep their output ==='
select 'reasoning defaults to the model''s own' as check,
       (select column_default from information_schema.columns
         where table_name = 'generation_setting' and column_name = 'reasoning') like '%default%' as expect_true;
select 'the model defaults to gpt-6-luna' as check,
       (select column_default from information_schema.columns
         where table_name = 'generation_setting' and column_name = 'model') like '%openai/gpt-6-luna%' as expect_true;
insert into resume_generation (team_id, created_by, model, ok, source, run_id, output)
values ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000005a',
        'test/model', true, 'lab', '00000000-0000-0000-0000-00000000aaaa', '{"targetTitle":"X"}');
select 'a builder row defaults to source builder' as check, count(*) >= 1 as expect_true
  from resume_generation where source = 'builder';
set role authenticated;
set test.uid = '00000000-0000-0000-0000-00000000005a';
select 'the super admin reads a lab run with its output' as check,
       output->>'targetTitle' = 'X' as expect_true
  from resume_generation where run_id = '00000000-0000-0000-0000-00000000aaaa';
reset role;

\echo ''
\echo '=== 19. the base prompt library is the super admin''s ==='
-- Section 17 left a prompt in the old single-text column. Part 1 moves it into
-- the library as the active prompt, once.
set client_min_messages = warning;
\o /dev/null
\ir ../schema/01_tables.sql
\ir ../schema/01_tables.sql
\o
reset client_min_messages;
select 'the old prompt became the active library prompt' as check,
       (select count(*) from generation_prompt where body = 'Write tight resumes.') = 1
       and (select p.body from generation_setting s join generation_prompt p on p.id = s.active_prompt_id)
           = 'Write tight resumes.'
       and (select system_prompt from generation_setting) = '' as expect_true;

set role authenticated;
set test.uid = '00000000-0000-0000-0000-00000000005a';
insert into generation_prompt (id, name, body, created_by)
values ('00000000-0000-0000-0000-0000000000a7', 'Variant B', 'Be brief.', auth.uid());
update generation_setting set active_prompt_id = '00000000-0000-0000-0000-0000000000a7', updated_by = auth.uid();
select 'super admin adds a prompt and makes it active' as check,
       active_prompt_id = '00000000-0000-0000-0000-0000000000a7' as expect_true
  from generation_setting;

set test.uid = '00000000-0000-0000-0000-00000000000a';
select 'a subadmin cannot read the library' as check, count(*) = 0 as expect_true
  from generation_prompt;
do $$
begin
  insert into generation_prompt (name, body, created_by) values ('Mine', 'x', auth.uid());
  raise exception 'FAIL: a subadmin added a base prompt';
exception
  when insufficient_privilege then
    raise notice 'PASS: only the super admin adds base prompts';
end $$;
reset role;

delete from generation_prompt where id = '00000000-0000-0000-0000-0000000000a7';
select 'deleting the active prompt falls back to the built-in' as check,
       active_prompt_id is null as expect_true
  from generation_setting;

\echo ''
\echo '=== 20. the super admin works a profile they assign to themselves ==='
-- Team C's subadmin adds a candidate and records one application for it.
set role authenticated;
set test.uid = '00000000-0000-0000-0000-00000000000c';
insert into candidate_profile (id, full_name, profile, team_id, created_by)
values ('00000000-0000-0000-0000-000000000f20', 'Worked By Super', '{}'::jsonb,
        app_team_id(), auth.uid());
insert into application (id, title, company, job_url, profile_id, team_id, created_by)
values ('00000000-0000-0000-0000-000000000a20', 'Backend', 'Initech', 'https://example.com/i',
        '00000000-0000-0000-0000-000000000f20', app_team_id(), auth.uid());

set test.uid = '00000000-0000-0000-0000-00000000005a';
select 'works_in_team() is false before assignment' as check,
       works_in_team('00000000-0000-0000-0000-00000000000c',
                     '00000000-0000-0000-0000-000000000f20') = false as expect_true;
do $$
begin
  insert into application (title, company, job_url, profile_id, team_id, created_by)
  values ('Early', 'Hooli', 'https://example.com/h0',
          '00000000-0000-0000-0000-000000000f20',
          '00000000-0000-0000-0000-00000000000c', auth.uid());
  raise exception 'FAIL: super admin recorded for a profile not assigned to them';
exception
  when insufficient_privilege then
    raise notice 'PASS: super admin records only for profiles assigned to them';
end $$;

do $$
begin
  insert into profile_assignment (profile_id, user_id, team_id, assigned_by)
  values ('00000000-0000-0000-0000-000000000f20', '00000000-0000-0000-0000-0000000000b3',
          '00000000-0000-0000-0000-00000000000c', auth.uid());
  raise exception 'FAIL: super admin routed a profile to a team''s bidder';
exception
  when insufficient_privilege then
    raise notice 'PASS: super admin assigns to themselves only';
end $$;

do $$
begin
  insert into profile_assignment (profile_id, user_id, team_id, assigned_by)
  values ('00000000-0000-0000-0000-000000000f20', auth.uid(),
          '00000000-0000-0000-0000-00000000000a', auth.uid());
  raise exception 'FAIL: super admin self-assignment named the wrong team';
exception
  when insufficient_privilege then
    raise notice 'PASS: a self-assignment carries the profile''s own team';
end $$;

insert into profile_assignment (profile_id, user_id, team_id, assigned_by)
values ('00000000-0000-0000-0000-000000000f20', auth.uid(),
        '00000000-0000-0000-0000-00000000000c', auth.uid());
select 'super admin assigned the profile to themselves' as check, count(*) = 1 as expect_true
  from profile_assignment
 where profile_id = '00000000-0000-0000-0000-000000000f20' and user_id = auth.uid();

insert into application (id, title, company, job_url, profile_id, team_id, created_by)
values ('00000000-0000-0000-0000-000000000a21', 'Platform', 'Hooli', 'https://example.com/h1',
        '00000000-0000-0000-0000-000000000f20',
        '00000000-0000-0000-0000-00000000000c', auth.uid());
select 'super admin recorded into the profile''s team' as check, count(*) = 1 as expect_true
  from application where id = '00000000-0000-0000-0000-000000000a21';

insert into resume_document (title, profile_id, content, team_id, created_by)
values ('Super''s resume', '00000000-0000-0000-0000-000000000f20', '{}'::jsonb,
        '00000000-0000-0000-0000-00000000000c', auth.uid());
select 'super admin saved a resume for it' as check, count(*) = 1 as expect_true
  from resume_document where created_by = auth.uid();

do $$
begin
  insert into application (title, company, job_url, profile_id, team_id, created_by)
  values ('Again', 'Hooli Inc', 'https://example.com/h2',
          '00000000-0000-0000-0000-000000000f20',
          '00000000-0000-0000-0000-00000000000c', auth.uid());
  raise exception 'FAIL: the cooldown let the super admin re-apply';
exception
  when check_violation then
    raise notice 'PASS: the cooldown applies to the super admin too';
end $$;

do $$
begin
  insert into application (title, company, job_url, profile_id, team_id, created_by)
  values ('Elsewhere', 'Pied Piper', 'https://example.com/pp',
          '00000000-0000-0000-0000-000000000f20',
          '00000000-0000-0000-0000-00000000000a', auth.uid());
  raise exception 'FAIL: super admin filed work in a team the profile is not in';
exception
  when insufficient_privilege then
    raise notice 'PASS: the row must join the profile''s team';
end $$;

do $$
begin
  insert into application (title, company, job_url, profile_id, team_id, created_by)
  values ('Unassigned', 'Pied Piper', 'https://example.com/pp2',
          '00000000-0000-0000-0000-0000000000f0',
          '00000000-0000-0000-0000-00000000000a', auth.uid());
  raise exception 'FAIL: one assignment opened another profile';
exception
  when insufficient_privilege then
    raise notice 'PASS: an assignment opens only its own profile';
end $$;

with changed as (
  update application set status = 'interviewing'
   where id = '00000000-0000-0000-0000-000000000a21' returning 1
)
select 'super admin updates their own application' as check, count(*) = 1 as expect_true from changed;
with changed as (
  update application set notes = 'super was here'
   where id = '00000000-0000-0000-0000-000000000a20' returning 1
)
select 'but not the subadmin''s row on the same profile' as check, count(*) = 0 as expect_true from changed;

set test.uid = '00000000-0000-0000-0000-00000000000c';
select 'the subadmin sees the super admin''s application' as check, count(*) = 1 as expect_true
  from application where created_by = '00000000-0000-0000-0000-00000000005a';
select 'the subadmin can name the super admin' as check, count(*) = 1 as expect_true
  from app_user where id = '00000000-0000-0000-0000-00000000005a';
with gone as (
  delete from profile_assignment
   where user_id = '00000000-0000-0000-0000-00000000005a' returning 1
)
select 'the subadmin cannot remove the super admin''s assignment' as check, count(*) = 0 as expect_true from gone;

set test.uid = '00000000-0000-0000-0000-0000000000b3';
select 'a bidder can name the super admin' as check, count(*) = 1 as expect_true
  from app_user where role = 'super_admin';

set test.uid = '00000000-0000-0000-0000-0000000000aa';
select 'a teamless account still cannot' as check, count(*) = 0 as expect_true
  from app_user where role = 'super_admin';

-- Handing the profile over keeps the super admin on it, in the new team.
set test.uid = '00000000-0000-0000-0000-00000000005a';
select assign_profile_to_team('00000000-0000-0000-0000-000000000f20',
                              '00000000-0000-0000-0000-00000000000a');
select 'the super admin''s assignment moved with the profile' as check,
       count(*) = 1 as expect_true
  from profile_assignment
 where profile_id = '00000000-0000-0000-0000-000000000f20'
   and user_id = auth.uid()
   and team_id = '00000000-0000-0000-0000-00000000000a';
insert into application (title, company, job_url, profile_id, team_id, created_by)
values ('After the move', 'Raviga', 'https://example.com/r',
        '00000000-0000-0000-0000-000000000f20',
        '00000000-0000-0000-0000-00000000000a', auth.uid());
select 'and they keep working it there' as check, count(*) = 1 as expect_true
  from application where company = 'Raviga';

delete from profile_assignment
 where profile_id = '00000000-0000-0000-0000-000000000f20' and user_id = auth.uid();
do $$
begin
  insert into application (title, company, job_url, profile_id, team_id, created_by)
  values ('After unassign', 'Bachmanity', 'https://example.com/b',
          '00000000-0000-0000-0000-000000000f20',
          '00000000-0000-0000-0000-00000000000a', auth.uid());
  raise exception 'FAIL: super admin kept writing after giving the profile up';
exception
  when insufficient_privilege then
    raise notice 'PASS: giving up the assignment ends the writes';
end $$;
with changed as (
  update application set notes = 'late edit'
   where company = 'Raviga' returning 1
)
select 'nor change what they recorded' as check, count(*) = 0 as expect_true from changed;
reset role;

\echo ''
\echo '=== 21. company research prompts are a second library ==='
select 'existing prompts are base prompts' as check, count(*) = 0 as expect_true
  from generation_prompt where kind <> 'resume';

set role authenticated;
set test.uid = '00000000-0000-0000-0000-00000000005a';
insert into generation_prompt (id, name, body, kind, created_by)
values ('00000000-0000-0000-0000-0000000000a8', 'Deeper research', 'Research each employer.',
        'research', auth.uid());
update generation_setting
   set active_research_prompt_id = '00000000-0000-0000-0000-0000000000a8', updated_by = auth.uid();
select 'super admin adds a research prompt and makes it active' as check,
       active_research_prompt_id = '00000000-0000-0000-0000-0000000000a8' as expect_true
  from generation_setting;
select 'the base prompt choice is untouched' as check,
       active_prompt_id is distinct from '00000000-0000-0000-0000-0000000000a8' as expect_true
  from generation_setting;

do $$
begin
  insert into generation_prompt (name, body, kind, created_by)
  values ('Odd', 'x', 'other', auth.uid());
  raise exception 'FAIL: a prompt of an unknown kind was accepted';
exception
  when check_violation then
    raise notice 'PASS: a prompt is a base prompt or a research prompt';
end $$;

set test.uid = '00000000-0000-0000-0000-00000000000a';
select 'a subadmin cannot read the research library' as check, count(*) = 0 as expect_true
  from generation_prompt where kind = 'research';
with changed as (
  update generation_setting set active_research_prompt_id = null returning 1
)
select 'nor choose the active one' as check, count(*) = 0 as expect_true from changed;
reset role;

delete from generation_prompt where id = '00000000-0000-0000-0000-0000000000a8';
select 'deleting the active research prompt falls back to the built-in' as check,
       active_research_prompt_id is null as expect_true
  from generation_setting;

\echo ''
\echo '=== 22. background generations are their creator''s own ==='
set role authenticated;
set test.uid = '00000000-0000-0000-0000-0000000000b1';
-- Every generation is for a job; the bidder's own.
insert into job (id, created_by, title, company, url, description)
values ('00000000-0000-0000-0000-00000000ac01', auth.uid(), 'Backend Engineer', 'Acme',
        'https://acme.example/jobs/1', 'Build APIs in Go.');
insert into resume_job (id, profile_id, team_id, created_by, job_id)
values ('00000000-0000-0000-0000-00000000ab01', '00000000-0000-0000-0000-0000000000f0',
        app_team_id(), auth.uid(), '00000000-0000-0000-0000-00000000ac01');
select 'a bidder starts a generation for an assigned profile' as check, count(*) = 1 as expect_true
  from resume_job where id = '00000000-0000-0000-0000-00000000ab01' and status = 'running';
with changed as (
  update resume_job set content = '{"targetTitle":"Engineer"}', status = 'ready'
   where id = '00000000-0000-0000-0000-00000000ab01' returning 1
)
select 'and edits it' as check, count(*) = 1 as expect_true from changed;

do $$
begin
  insert into resume_job (profile_id, team_id, created_by, job_id)
  values ('00000000-0000-0000-0000-0000000000f0', '00000000-0000-0000-0000-00000000000c',
          auth.uid(), '00000000-0000-0000-0000-00000000ac01');
  raise exception 'FAIL: a generation was filed in another team';
exception
  when insufficient_privilege then
    raise notice 'PASS: a generation joins the profile''s team only';
end $$;

set test.uid = '00000000-0000-0000-0000-0000000000b2';
select 'a teammate cannot see it' as check, count(*) = 0 as expect_true from resume_job;
with changed as (
  update resume_job set valid = false where id = '00000000-0000-0000-0000-00000000ab01' returning 1
)
select 'nor change it' as check, count(*) = 0 as expect_true from changed;
insert into job (id, created_by, title, description)
values ('00000000-0000-0000-0000-00000000ac02', auth.uid(), 'Teammate''s job', 'Theirs.');
do $$
begin
  insert into resume_job (profile_id, team_id, created_by, job_id)
  values ('00000000-0000-0000-0000-0000000000f0', app_team_id(), auth.uid(),
          '00000000-0000-0000-0000-00000000ac02');
  raise exception 'FAIL: a bidder generated for a profile not assigned to them';
exception
  when insufficient_privilege then
    raise notice 'PASS: generations need an assigned profile';
end $$;

set test.uid = '00000000-0000-0000-0000-0000000000b1';
do $$
begin
  insert into resume_job (profile_id, team_id, created_by, job_id)
  values ('00000000-0000-0000-0000-0000000000f0', app_team_id(), auth.uid(),
          '00000000-0000-0000-0000-00000000ac02');
  raise exception 'FAIL: a generation was started for someone else''s job';
exception
  when insufficient_privilege then
    raise notice 'PASS: generations are for your own jobs only';
end $$;

set test.uid = '00000000-0000-0000-0000-00000000000a';
select 'the subadmin does not see a bidder''s drafts' as check, count(*) = 0 as expect_true
  from resume_job where created_by = '00000000-0000-0000-0000-0000000000b1';

set test.uid = '00000000-0000-0000-0000-00000000005a';
insert into job (id, created_by, title, description)
values ('00000000-0000-0000-0000-00000000ac03', auth.uid(), 'Super''s job', 'Review.');
do $$
begin
  insert into resume_job (profile_id, team_id, created_by, job_id)
  values ('00000000-0000-0000-0000-0000000000f0', '00000000-0000-0000-0000-00000000000a',
          auth.uid(), '00000000-0000-0000-0000-00000000ac03');
  raise exception 'FAIL: the super admin generated for an unassigned profile';
exception
  when insufficient_privilege then
    raise notice 'PASS: the super admin generates only for profiles assigned to them';
end $$;
insert into profile_assignment (profile_id, user_id, team_id, assigned_by)
values ('00000000-0000-0000-0000-0000000000f0', auth.uid(),
        '00000000-0000-0000-0000-00000000000a', auth.uid());
insert into resume_job (profile_id, team_id, created_by, job_id)
values ('00000000-0000-0000-0000-0000000000f0', '00000000-0000-0000-0000-00000000000a',
        auth.uid(), '00000000-0000-0000-0000-00000000ac03');
select 'once assigned, they can' as check, count(*) = 1 as expect_true
  from resume_job where created_by = auth.uid();
delete from profile_assignment
 where profile_id = '00000000-0000-0000-0000-0000000000f0' and user_id = auth.uid();

set test.uid = '00000000-0000-0000-0000-0000000000b1';
with gone as (
  delete from resume_job where id = '00000000-0000-0000-0000-00000000ab01' returning 1
)
select 'its creator removes it' as check, count(*) = 1 as expect_true from gone;
reset role;

\echo ''
\echo '=== 23. jobs are their owner''s, numbered with their applications ==='
set role authenticated;
set test.uid = '00000000-0000-0000-0000-0000000000b1';
select 'a bidder lists only their own jobs' as check, count(*) = 1 as expect_true from job;
insert into job (id, no, created_by, title, company, url, description)
values ('00000000-0000-0000-0000-00000000ac04', 1, auth.uid(), 'Platform Engineer', 'Globex',
        'https://globex.example/jobs/9', 'Run Kubernetes.');
select 'a job gets the next number, whatever the client sends' as check,
       no > (select no from job where id = '00000000-0000-0000-0000-00000000ac01') as expect_true
  from job where id = '00000000-0000-0000-0000-00000000ac04';
select no as globex_no from job where id = '00000000-0000-0000-0000-00000000ac04' \gset
update job set no = 1, title = 'Platform Engineer II' where id = '00000000-0000-0000-0000-00000000ac04';
select 'and keeps it through an edit' as check, no = :globex_no and title = 'Platform Engineer II' as expect_true
  from job where id = '00000000-0000-0000-0000-00000000ac04';

-- Applied to from the job: the application takes its number.
insert into application (id, title, company, job_url, profile_id, team_id, created_by, job_id)
values ('00000000-0000-0000-0000-0000000a7e01', 'Platform Engineer', 'Globex',
        'https://globex.example/jobs/9', '00000000-0000-0000-0000-0000000000f0', app_team_id(),
        auth.uid(), '00000000-0000-0000-0000-00000000ac04');
select 'an application from a job takes its number' as check,
       no = :globex_no and no_part = 1 as expect_true
  from application where id = '00000000-0000-0000-0000-0000000a7e01';
insert into application (id, title, company, job_url, profile_id, team_id, created_by, job_id)
values ('00000000-0000-0000-0000-0000000a7e02', 'Platform Engineer', 'Globex Labs',
        'https://globex.example/jobs/9', '00000000-0000-0000-0000-0000000000f0', app_team_id(),
        auth.uid(), '00000000-0000-0000-0000-00000000ac04');
select 'a second one from the same job is part 2' as check,
       no = :globex_no and no_part = 2 as expect_true
  from application where id = '00000000-0000-0000-0000-0000000a7e02';
insert into application (id, title, company, job_url, profile_id, team_id, created_by)
values ('00000000-0000-0000-0000-0000000a7e03', 'Typed in', 'Initech', 'https://initech.example/',
        '00000000-0000-0000-0000-0000000000f0', app_team_id(), auth.uid());
select 'one recorded without a job takes a number of its own' as check,
       no > :globex_no and no_part = 1 as expect_true
  from application where id = '00000000-0000-0000-0000-0000000a7e03';
update application set no = 1, no_part = 9, notes = 'edited' where id = '00000000-0000-0000-0000-0000000a7e01';
select 'an application keeps its number through an edit' as check,
       no = :globex_no and no_part = 1 and notes = 'edited' as expect_true
  from application where id = '00000000-0000-0000-0000-0000000a7e01';

do $$
begin
  delete from job where id = '00000000-0000-0000-0000-00000000ac04';
  raise exception 'FAIL: a job with applications was deleted';
exception
  -- A RESTRICT key reports restrict_violation on newer PostgreSQL, and
  -- foreign_key_violation on older; either means the job was kept.
  when foreign_key_violation or restrict_violation then
    raise notice 'PASS: a job with applications is kept for its description';
end $$;
with changed as (
  update job set archived_at = now() where id = '00000000-0000-0000-0000-00000000ac04' returning 1
)
select 'it can be archived instead' as check, count(*) = 1 as expect_true from changed;

-- Tracking one draft clears the other drafts for that job and profile.
insert into resume_job (id, profile_id, team_id, created_by, job_id, status, content)
values ('00000000-0000-0000-0000-00000000ab11', '00000000-0000-0000-0000-0000000000f0', app_team_id(),
        auth.uid(), '00000000-0000-0000-0000-00000000ac04', 'ready', '{}'),
       ('00000000-0000-0000-0000-00000000ab12', '00000000-0000-0000-0000-0000000000f0', app_team_id(),
        auth.uid(), '00000000-0000-0000-0000-00000000ac04', 'ready', '{}'),
       ('00000000-0000-0000-0000-00000000ab13', '00000000-0000-0000-0000-0000000000f0', app_team_id(),
        auth.uid(), '00000000-0000-0000-0000-00000000ac04', 'running', null);
update resume_job set application_id = '00000000-0000-0000-0000-0000000a7e01'
 where id = '00000000-0000-0000-0000-00000000ab11';
select 'tracking a draft deletes its spent siblings, not running ones' as check,
       array_agg(id order by id) = array['00000000-0000-0000-0000-00000000ab11',
                                         '00000000-0000-0000-0000-00000000ab13']::uuid[] as expect_true
  from resume_job where job_id = '00000000-0000-0000-0000-00000000ac04';
delete from resume_job where id = '00000000-0000-0000-0000-00000000ab13';

set test.uid = '00000000-0000-0000-0000-0000000000b2';
select 'a teammate sees none of another''s jobs' as check, count(*) = 0 as expect_true
  from job where created_by = '00000000-0000-0000-0000-0000000000b1';
do $$
begin
  insert into job (created_by, title, description)
  values ('00000000-0000-0000-0000-0000000000b1', 'Forged', 'x');
  raise exception 'FAIL: a job was added to someone else''s list';
exception
  when insufficient_privilege then
    raise notice 'PASS: a job is added by its owner only';
end $$;
do $$
begin
  insert into application (title, company, job_url, team_id, created_by, job_id)
  values ('Claimed', 'Globex', 'https://globex.example/', app_team_id(), auth.uid(),
          '00000000-0000-0000-0000-00000000ac04');
  raise exception 'FAIL: an application claimed someone else''s job number';
exception
  when insufficient_privilege then
    raise notice 'PASS: only your own job''s number can be taken';
end $$;

set test.uid = '00000000-0000-0000-0000-00000000000a';
select 'the subadmin reads a job through its application' as check, count(*) = 1 as expect_true
  from job where id = '00000000-0000-0000-0000-00000000ac04';
select 'but not a bidder''s untracked jobs' as check, count(*) = 0 as expect_true
  from job where id = '00000000-0000-0000-0000-00000000ac01';
with changed as (
  update job set title = 'Hijacked' where id = '00000000-0000-0000-0000-00000000ac04' returning 1
)
select 'nor change the one they can read' as check, count(*) = 0 as expect_true from changed;

set test.uid = '00000000-0000-0000-0000-00000000000c';
select 'another team reads none of it' as check, count(*) = 0 as expect_true
  from job where id = '00000000-0000-0000-0000-00000000ac04';
reset role;

\echo ''
\echo '=== 24. the queue runs six at a time ==='
set role authenticated;
set test.uid = '00000000-0000-0000-0000-0000000000b1';
-- Eight generations for one job, waiting.
insert into resume_job (profile_id, team_id, created_by, status, job_id)
select '00000000-0000-0000-0000-0000000000f0', app_team_id(), auth.uid(), 'queued',
       '00000000-0000-0000-0000-00000000ac01'
  from generate_series(1, 8) as n;
select 'a batch waits as queued' as check, count(*) = 8 as expect_true
  from resume_job where status = 'queued' and created_by = auth.uid();
reset role;

select secret as queue_secret from resume_queue_secret \gset
set role anon;
select 'a wrong secret claims nothing' as check,
       (select count(*) from resume_queue_claim('not-the-secret-not-the-secret-not-the-secret')) = 0 as expect_true;
select 'the runner takes six of one person''s eight' as check,
       (select count(*) from resume_queue_claim(:'queue_secret')) = 6 as expect_true;
select 'and none more while those six run' as check,
       (select count(*) from resume_queue_claim(:'queue_secret')) = 0 as expect_true;
do $$
begin
  perform resume_queue_tick();
  raise exception 'FAIL: anon ran the queue tick';
exception
  when insufficient_privilege then
    raise notice 'PASS: only the scheduler runs the queue tick';
end $$;
reset role;

select 'claimed jobs are running, with a start time' as check,
       count(*) = 6 as expect_true
  from resume_job where status = 'running' and started_at is not null
   and created_by = '00000000-0000-0000-0000-0000000000b1';

-- Two of them ran past the limit: the tick fails them, freeing two places.
update resume_job set started_at = now() - interval '10 minutes'
 where id in (select id from resume_job where status = 'running'
               and created_by = '00000000-0000-0000-0000-0000000000b1' limit 2);
select resume_queue_tick();
select 'the tick fails jobs that timed out' as check, count(*) = 2 as expect_true
  from resume_job where status = 'failed' and error like 'Timed out%'
   and created_by = '00000000-0000-0000-0000-0000000000b1';
set role anon;
select 'which lets the last two waiting run' as check,
       (select count(*) from resume_queue_claim(:'queue_secret')) = 2 as expect_true;
reset role;

set role authenticated;
set test.uid = '00000000-0000-0000-0000-0000000000a1';
with changed as (update resume_queue_setting set endpoint = 'https://evil.example/' returning 1)
select 'a subadmin cannot move the runner''s endpoint' as check, count(*) = 0 as expect_true from changed;
reset role;

\echo ''
\echo '=== 25. finance access is granted, never taken ==='
select 'nobody has finance access to start with' as check,
       count(*) = 0 as expect_true from app_user where finance_access;
set role authenticated;
set test.uid = '00000000-0000-0000-0000-0000000000b1';
with changed as (update app_user set finance_access = true where id = auth.uid() returning 1)
select 'a bidder cannot grant it to themselves' as check, count(*) = 0 as expect_true from changed;
set test.uid = '00000000-0000-0000-0000-00000000000a';
with changed as (
  update app_user set finance_access = true where id = '00000000-0000-0000-0000-0000000000b1' returning 1
)
select 'nor can their subadmin grant it' as check, count(*) = 0 as expect_true from changed;
reset role;

\echo ''
\echo '=== 26. admin kinds: every admin is internal or a guest, nobody else is either ==='
-- A team of its own for these sections: admin d, users d1 and d2, a guest
-- admin g.
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000007d0', 'admin_d@example.com'),
  ('00000000-0000-0000-0000-0000000007d1', 'd1@example.com'),
  ('00000000-0000-0000-0000-0000000007d2', 'd2@example.com'),
  ('00000000-0000-0000-0000-0000000007e0', 'guest_g@example.com');
select 'a new account is a user with no kind' as check,
       (select role::text = 'bidder' and admin_kind is null and not finance_manager
          from app_user where id = '00000000-0000-0000-0000-0000000007d0') as expect_true;
update app_user set role = 'subadmin' where id = '00000000-0000-0000-0000-0000000007d0';
update app_user set role = 'subadmin', admin_kind = 'guest' where id = '00000000-0000-0000-0000-0000000007e0';
update app_user set created_by_id = '00000000-0000-0000-0000-0000000007d0'
 where id in ('00000000-0000-0000-0000-0000000007d1', '00000000-0000-0000-0000-0000000007d2');
select 'promoted with no kind named, an admin is internal' as check,
       (select admin_kind = 'internal' from app_user where id = '00000000-0000-0000-0000-0000000007d0') as expect_true;
select 'named a guest, they stay one' as check,
       (select admin_kind = 'guest' from app_user where id = '00000000-0000-0000-0000-0000000007e0') as expect_true;
select 'every admin has a kind' as check,
       count(*) = 0 as expect_true from app_user where role::text = 'subadmin' and admin_kind is null;
select 'nobody else has one' as check,
       count(*) = 0 as expect_true from app_user where role::text <> 'subadmin' and admin_kind is not null;
update app_user set finance_manager = true where id = '00000000-0000-0000-0000-0000000007e0';
select 'a guest is never a finance manager' as check,
       (select not finance_manager from app_user where id = '00000000-0000-0000-0000-0000000007e0') as expect_true;
update app_user set finance_manager = true where id = '00000000-0000-0000-0000-0000000007d0';
select 'an internal admin can be one' as check,
       (select finance_manager from app_user where id = '00000000-0000-0000-0000-0000000007d0') as expect_true;
update app_user set admin_kind = 'guest' where id = '00000000-0000-0000-0000-0000000007d0';
select 'made a guest, they stop being one' as check,
       (select not finance_manager from app_user where id = '00000000-0000-0000-0000-0000000007d0') as expect_true;
update app_user set admin_kind = 'internal' where id = '00000000-0000-0000-0000-0000000007d0';
do $$
begin
  update app_user set admin_kind = 'partner' where id = '00000000-0000-0000-0000-0000000007d0';
  raise exception 'FAIL: an unknown admin kind was accepted';
exception
  when check_violation then raise notice 'PASS: an unknown admin kind is refused';
end
$$;
set role authenticated;
set test.uid = '00000000-0000-0000-0000-0000000007d0';
with changed as (update app_user set finance_manager = true where id = auth.uid() returning 1)
select 'an admin cannot make themselves finance manager' as check, count(*) = 0 as expect_true from changed;
set test.uid = '00000000-0000-0000-0000-0000000007e0';
with changed as (update app_user set admin_kind = 'internal' where id = auth.uid() returning 1)
select 'a guest cannot make themselves internal' as check, count(*) = 0 as expect_true from changed;
reset role;

\echo ''
\echo '=== 27. the profile library follows its profile ==='
set role authenticated;
set test.uid = '00000000-0000-0000-0000-0000000007d0';
insert into candidate_profile (id, full_name, email, profile, team_id, created_by)
values ('00000000-0000-0000-0000-0000000007fd', 'Library Candidate', 'lib@example.com',
        '{"fullName":"Library","contact":{"email":"lib@example.com","links":[]},"employments":[],"education":[]}'::jsonb,
        app_team_id(), auth.uid());
insert into profile_assignment (profile_id, user_id, team_id, assigned_by)
values ('00000000-0000-0000-0000-0000000007fd', '00000000-0000-0000-0000-0000000007d1', app_team_id(), auth.uid());
insert into profile_resume (profile_id, name, pdf_path, pdf_name, pdf_size, created_by)
values ('00000000-0000-0000-0000-0000000007fd', 'Frontend',
        '00000000-0000-0000-0000-0000000007fd/resumes/one.pdf', 'Frontend.pdf', 1000, auth.uid());
insert into profile_resume (profile_id, name, content, created_by)
values ('00000000-0000-0000-0000-0000000007fd', 'Full-stack', '{"summary":"Builds things"}', auth.uid());
insert into profile_text (profile_id, label, body, created_by)
values ('00000000-0000-0000-0000-0000000007fd', 'Bio', 'Ten years of web work.', auth.uid());
insert into profile_document (profile_id, name, path, content_type, size_bytes, created_by)
values ('00000000-0000-0000-0000-0000000007fd', 'Cover letter',
        '00000000-0000-0000-0000-0000000007fd/documents/two.pdf', 'application/pdf', 2000, auth.uid());
select 'the admin keeps a library for their profile' as check,
       (select count(*) from profile_resume) = 2
       and (select count(*) from profile_text) = 1
       and (select count(*) from profile_document) = 1 as expect_true;
do $$
begin
  insert into profile_resume (profile_id, name, created_by)
  values ('00000000-0000-0000-0000-0000000007fd', 'Empty', auth.uid());
  raise exception 'FAIL: a resume with neither a PDF nor JSON was accepted';
exception
  when check_violation then raise notice 'PASS: a resume needs a PDF or its JSON';
end
$$;
do $$
begin
  insert into profile_resume (profile_id, name, pdf_path, created_by)
  values ('00000000-0000-0000-0000-0000000007fd', 'Elsewhere',
          '00000000-0000-0000-0000-0000000000f0/resumes/x.pdf', auth.uid());
  raise exception 'FAIL: a resume filed in another profile''s folder was accepted';
exception
  when check_violation then raise notice 'PASS: a resume''s file is in its own profile''s folder';
end
$$;
do $$
begin
  insert into profile_text (profile_id, label, body, created_by)
  values ('00000000-0000-0000-0000-0000000007fd', ' bio ', 'Again', auth.uid());
  raise exception 'FAIL: a second text with the same label was accepted';
exception
  when unique_violation then raise notice 'PASS: one text per label';
end
$$;

-- Their user, assigned: reads it all, changes none of it.
set test.uid = '00000000-0000-0000-0000-0000000007d1';
select 'an assigned user reads the library' as check,
       (select count(*) from profile_resume) = 2 and (select count(*) from profile_text) = 1 as expect_true;
do $$
begin
  insert into profile_text (profile_id, label, body, created_by)
  values ('00000000-0000-0000-0000-0000000007fd', 'Mine', 'x', auth.uid());
  raise exception 'FAIL: a user added to a profile''s library';
exception
  when insufficient_privilege then raise notice 'PASS: a user cannot add to the library';
end
$$;
with changed as (update profile_text set body = 'changed' returning 1)
select 'nor change it' as check, count(*) = 0 as expect_true from changed;
with gone as (delete from profile_resume returning 1)
select 'nor remove from it' as check, count(*) = 0 as expect_true from gone;

-- Their teammate, not assigned; another team's admin.
set test.uid = '00000000-0000-0000-0000-0000000007d2';
select 'an unassigned teammate sees none of it' as check,
       (select count(*) from profile_resume) = 0 and (select count(*) from profile_document) = 0 as expect_true;
set test.uid = '00000000-0000-0000-0000-00000000000a';
select 'another team''s admin sees none of it' as check, count(*) = 0 as expect_true from profile_text;
do $$
begin
  insert into profile_text (profile_id, label, body, created_by)
  values ('00000000-0000-0000-0000-0000000007fd', 'Planted', 'x', auth.uid());
  raise exception 'FAIL: another team''s admin added to the library';
exception
  when insufficient_privilege then raise notice 'PASS: another team''s admin cannot add to it';
end
$$;

-- The superadmin sees and manages every profile's library.
set test.uid = '00000000-0000-0000-0000-00000000005a';
select 'the superadmin sees it' as check, count(*) = 2 as expect_true from profile_resume;
insert into profile_text (profile_id, label, body, created_by)
values ('00000000-0000-0000-0000-0000000007fd', 'Summary', 'Short and true.', auth.uid());
with changed as (update profile_resume set name = 'Frontend (2026)' where name = 'Frontend' returning 1)
select 'and manages it' as check, count(*) = 1 as expect_true from changed;
reset role;

select 'a Storage path names its profile' as check,
       profile_of_path('00000000-0000-0000-0000-0000000007fd/resumes/one.pdf') = '00000000-0000-0000-0000-0000000007fd'
       and profile_of_path('not-a-uuid/x.pdf') is null
       and profile_of_path('') is null as expect_true;
set role authenticated;
set test.uid = '00000000-0000-0000-0000-0000000007d1';
select 'the file rules: the assigned user may read, not write' as check,
       can_see_profile(profile_of_path('00000000-0000-0000-0000-0000000007fd/resumes/one.pdf'))
       and not can_manage_profile(profile_of_path('00000000-0000-0000-0000-0000000007fd/resumes/one.pdf')) as expect_true;
set test.uid = '00000000-0000-0000-0000-0000000007d0';
select 'their admin may write' as check,
       can_manage_profile('00000000-0000-0000-0000-0000000007fd') as expect_true;
set test.uid = '00000000-0000-0000-0000-00000000000a';
select 'another admin may do neither' as check,
       not can_see_profile('00000000-0000-0000-0000-0000000007fd')
       and not can_manage_profile('00000000-0000-0000-0000-0000000007fd')
       and not can_see_profile(null) as expect_true;
reset role;

\echo ''
\echo '=== 28. the superadmin puts a user under another admin ==='
set role authenticated;
set test.uid = '00000000-0000-0000-0000-0000000007d0';
do $$
begin
  perform move_user_to_team('00000000-0000-0000-0000-0000000007d1', '00000000-0000-0000-0000-00000000000a');
  raise exception 'FAIL: an admin moved a user';
exception
  when insufficient_privilege then raise notice 'PASS: only the superadmin moves users';
end
$$;
set test.uid = '00000000-0000-0000-0000-00000000005a';
do $$
begin
  perform move_user_to_team('00000000-0000-0000-0000-0000000007d1', '00000000-0000-0000-0000-0000000007d2');
  raise exception 'FAIL: a user was put under another user';
exception
  when invalid_parameter_value then raise notice 'PASS: a user goes under an admin only';
end
$$;
do $$
begin
  perform move_user_to_team('00000000-0000-0000-0000-0000000007e0', '00000000-0000-0000-0000-0000000007d0');
  raise exception 'FAIL: an admin was put under another admin';
exception
  when invalid_parameter_value then raise notice 'PASS: only users are moved';
end
$$;
select move_user_to_team('00000000-0000-0000-0000-0000000007d1', '00000000-0000-0000-0000-0000000007e0');
reset role;
select 'the user is under the guest admin now' as check,
       (select created_by_id = '00000000-0000-0000-0000-0000000007e0'
          from app_user where id = '00000000-0000-0000-0000-0000000007d1') as expect_true;
select 'and keeps no assignment from their old team' as check,
       count(*) = 0 as expect_true from profile_assignment
 where user_id = '00000000-0000-0000-0000-0000000007d1';
set role authenticated;
set test.uid = '00000000-0000-0000-0000-0000000007d1';
select 'so the old team''s profile is out of their sight' as check,
       (select count(*) from candidate_profile where id = '00000000-0000-0000-0000-0000000007fd') = 0
       and (select count(*) from profile_resume) = 0 as expect_true;
set test.uid = '00000000-0000-0000-0000-0000000007e0';
select 'their new admin sees them' as check,
       count(*) = 1 as expect_true from app_user where id = '00000000-0000-0000-0000-0000000007d1';
reset role;

\echo ''
\echo '=== 29. Trueward Main: what was sent, from where, and its answers ==='
-- A team of its own: admin h, users h1 and h2; another admin, i.
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000008a0', 'admin_h@example.com'),
  ('00000000-0000-0000-0000-0000000008a1', 'h1@example.com'),
  ('00000000-0000-0000-0000-0000000008a2', 'h2@example.com'),
  ('00000000-0000-0000-0000-0000000008b0', 'admin_i@example.com');
update app_user set role = 'subadmin'
 where id in ('00000000-0000-0000-0000-0000000008a0', '00000000-0000-0000-0000-0000000008b0');
update app_user set created_by_id = '00000000-0000-0000-0000-0000000008a0'
 where id in ('00000000-0000-0000-0000-0000000008a1', '00000000-0000-0000-0000-0000000008a2');

set role authenticated;
set test.uid = '00000000-0000-0000-0000-0000000008a0';
insert into candidate_profile (id, full_name, email, profile, team_id, created_by)
values ('00000000-0000-0000-0000-0000000008fd', 'Main Candidate', 'main@example.com',
        '{"fullName":"Main","contact":{"email":"main@example.com","links":[]},"employments":[],"education":[]}'::jsonb,
        app_team_id(), auth.uid());
insert into profile_assignment (profile_id, user_id, team_id, assigned_by)
values ('00000000-0000-0000-0000-0000000008fd', '00000000-0000-0000-0000-0000000008a1', app_team_id(), auth.uid());
insert into profile_resume (id, profile_id, name, content, created_by)
values ('00000000-0000-0000-0000-0000000008fe', '00000000-0000-0000-0000-0000000008fd',
        'Backend', '{"summary":"Builds APIs"}', auth.uid());

-- Their user applies through Main.
set test.uid = '00000000-0000-0000-0000-0000000008a1';
insert into application (id, title, company, job_url, profile_id, team_id, created_by,
                         profile_resume_id, applied_country, applied_via)
values ('00000000-0000-0000-0000-0000000008ac', 'Backend Eng', 'Main Answers Co', 'https://example.com/main',
        '00000000-0000-0000-0000-0000000008fd', app_team_id(), auth.uid(),
        '00000000-0000-0000-0000-0000000008fe', 'US', 'main');
select 'a Main application keeps its resume and country' as check,
       count(*) = 1 as expect_true from application
 where profile_resume_id = '00000000-0000-0000-0000-0000000008fe'
   and applied_country = 'US' and applied_via = 'main';
do $$
begin
  insert into application (title, company, job_url, profile_id, team_id, created_by, applied_country)
  values ('Backend Eng', 'Country Check Co', 'https://example.com/c',
          '00000000-0000-0000-0000-0000000008fd', app_team_id(), auth.uid(), 'usa');
  raise exception 'FAIL: a country that is not a two-letter code was accepted';
exception
  when check_violation then raise notice 'PASS: the country is an ISO code';
end
$$;
do $$
begin
  insert into application (title, company, job_url, profile_id, team_id, created_by, applied_via)
  values ('Backend Eng', 'Via Check Co', 'https://example.com/v',
          '00000000-0000-0000-0000-0000000008fd', app_team_id(), auth.uid(), 'somewhere');
  raise exception 'FAIL: an unknown applied_via was accepted';
exception
  when check_violation then raise notice 'PASS: applied_via names a known app';
end
$$;

insert into application_answer (application_id, position, question, answer, language, created_by)
values ('00000000-0000-0000-0000-0000000008ac', 0, 'Why us?', 'Porque eu gosto de APIs.', 'pt-BR', auth.uid()),
       ('00000000-0000-0000-0000-0000000008ac', 1, 'Notice period?', 'Duas semanas.', 'pt-BR', auth.uid());
select 'the applicant saves the answers' as check, count(*) = 2 as expect_true from application_answer;
do $$
begin
  insert into application_answer (application_id, position, question, answer, language, created_by)
  values ('00000000-0000-0000-0000-0000000008ac', 2, 'Salary?', 'Négociable', 'fr', auth.uid());
  raise exception 'FAIL: an answer in a language Main does not offer was accepted';
exception
  when check_violation then raise notice 'PASS: answers are in one of the five languages';
end
$$;
do $$
begin
  insert into application_answer (application_id, position, question, answer, created_by)
  values ('00000000-0000-0000-0000-0000000008ac', 1, 'Again?', 'Yes', auth.uid());
  raise exception 'FAIL: two answers in one position were accepted';
exception
  when unique_violation then raise notice 'PASS: one answer per position';
end
$$;
do $$
begin
  insert into application_answer (application_id, position, question, answer, created_by)
  values ('00000000-0000-0000-0000-0000000008ac', 3, 'Signed as?', 'Someone else', '00000000-0000-0000-0000-0000000008a2');
  raise exception 'FAIL: an answer was stamped with someone else''s id';
exception
  when insufficient_privilege then raise notice 'PASS: answers carry their writer''s id';
end
$$;

-- Their teammate, not on the profile: sees none, adds none.
set test.uid = '00000000-0000-0000-0000-0000000008a2';
select 'an unassigned teammate sees no answers' as check, count(*) = 0 as expect_true from application_answer;
do $$
begin
  insert into application_answer (application_id, position, question, answer, created_by)
  values ('00000000-0000-0000-0000-0000000008ac', 5, 'Planted?', 'x', auth.uid());
  raise exception 'FAIL: a teammate added answers to someone else''s application';
exception
  when insufficient_privilege then raise notice 'PASS: only the applicant adds answers';
end
$$;

-- Their admin sees and corrects them; another admin sees nothing.
set test.uid = '00000000-0000-0000-0000-0000000008a0';
select 'the team''s admin sees the answers' as check, count(*) = 2 as expect_true from application_answer;
with changed as (update application_answer set answer = 'Duas a três semanas.' where position = 1 returning 1)
select 'and may correct one' as check, count(*) = 1 as expect_true from changed;
set test.uid = '00000000-0000-0000-0000-0000000008b0';
select 'another admin sees none' as check, count(*) = 0 as expect_true from application_answer;
with changed as (update application_answer set answer = 'x' returning 1)
select 'nor changes any' as check, count(*) = 0 as expect_true from changed;

-- The superadmin reads every team's, and changes none.
set test.uid = '00000000-0000-0000-0000-00000000005a';
select 'the superadmin sees the answers' as check, count(*) = 2 as expect_true
  from application_answer where application_id = '00000000-0000-0000-0000-0000000008ac';
with changed as (update application_answer set answer = 'x'
                  where application_id = '00000000-0000-0000-0000-0000000008ac' returning 1)
select 'and changes none' as check, count(*) = 0 as expect_true from changed;

-- Taken off the profile, the applicant still sees what they sent but adds no more.
set test.uid = '00000000-0000-0000-0000-0000000008a0';
delete from profile_assignment
 where profile_id = '00000000-0000-0000-0000-0000000008fd'
   and user_id = '00000000-0000-0000-0000-0000000008a1';
set test.uid = '00000000-0000-0000-0000-0000000008a1';
select 'unassigned, the applicant still sees their answers' as check, count(*) = 2 as expect_true from application_answer;
do $$
begin
  insert into application_answer (application_id, position, question, answer, created_by)
  values ('00000000-0000-0000-0000-0000000008ac', 4, 'Later?', 'x', auth.uid());
  raise exception 'FAIL: answers were added after the profile was unassigned';
exception
  when insufficient_privilege then raise notice 'PASS: no new answers once off the profile';
end
$$;

-- The resume removed from the library: the application keeps its name, loses the link.
set test.uid = '00000000-0000-0000-0000-0000000008a0';
delete from profile_resume where id = '00000000-0000-0000-0000-0000000008fe';
reset role;
select 'a removed resume leaves the application, unlinked' as check,
       (select profile_resume_id is null from application
         where id = '00000000-0000-0000-0000-0000000008ac') as expect_true;

-- Deleted, the application takes its answers with it.
set role authenticated;
set test.uid = '00000000-0000-0000-0000-0000000008a0';
with gone as (delete from application where id = '00000000-0000-0000-0000-0000000008ac' returning 1)
select 'the admin deletes the application' as check, count(*) = 1 as expect_true from gone;
reset role;
select 'and its answers go with it' as check, count(*) = 0 as expect_true
  from application_answer where application_id = '00000000-0000-0000-0000-0000000008ac';

\echo ''
\echo '=== 30. Chat notes: an admin''s jobs, theirs alone ==='
-- Admin h (8a0) keeps jobs; admin i (8b0) is another admin, h1 (8a1) a
-- user, 5a the superadmin.
set role authenticated;
set test.uid = '00000000-0000-0000-0000-0000000008a0';
insert into note_job (id, name, client, source, my_name)
values ('00000000-0000-0000-0000-0000000009d1', 'Acme rebuild', 'Acme', 'slack', 'Ben'),
       ('00000000-0000-0000-0000-0000000009d2', 'Globex support', 'Globex', 'teams', null);
insert into note_import (id, job_id, source, conversation, pasted_chars, kept)
values ('00000000-0000-0000-0000-0000000009a1', '00000000-0000-0000-0000-0000000009d1', 'slack', '#backend', 420, 2);
insert into note_message (id, job_id, import_id, source, conversation, category, author, sent_on, sent_time, seq, body, fingerprint)
values ('00000000-0000-0000-0000-0000000009b1', '00000000-0000-0000-0000-0000000009d1', '00000000-0000-0000-0000-0000000009a1',
        'slack', '#backend', 'Deploys', 'Dana', date '2026-12-07', time '09:15', 0,
        'Can you rerun the migration tomorrow?', repeat('a', 64));
insert into note_todo (id, job_id, message_id, title, category, due_on, source, fingerprint)
values ('00000000-0000-0000-0000-0000000009c1', '00000000-0000-0000-0000-0000000009d1', '00000000-0000-0000-0000-0000000009b1',
        'Rerun the migration', 'Deploys', date '2026-12-08', 'chat', repeat('b', 64));
select 'an admin keeps jobs and their notes' as check,
       (select count(*) from note_job) = 2 and (select count(*) from note_message) = 1 and (select count(*) from note_todo) = 1
       as expect_true;

-- The same message pasted into the same job again is the same row...
with again as (
  insert into note_message (job_id, source, author, body, fingerprint, category)
  values ('00000000-0000-0000-0000-0000000009d1', 'slack', 'Dana', 'Can you rerun the migration tomorrow?', repeat('a', 64), 'Deploys')
  on conflict (job_id, fingerprint) do nothing returning 1)
select 'a repeated message in one job adds nothing' as check, count(*) = 0 as expect_true from again;
-- ...and a different row in another job.
with other as (
  insert into note_message (job_id, source, author, body, fingerprint, category)
  values ('00000000-0000-0000-0000-0000000009d2', 'teams', 'Dana', 'Can you rerun the migration tomorrow?', repeat('a', 64), 'Deploys')
  on conflict (job_id, fingerprint) do nothing returning 1)
select 'the same chat may live in two jobs' as check, count(*) = 1 as expect_true from other;

-- Typed-in to-dos have no fingerprint, and any number of them may.
insert into note_todo (job_id, title) values
  ('00000000-0000-0000-0000-0000000009d1', 'Call the bank'),
  ('00000000-0000-0000-0000-0000000009d1', 'Call the bank');
select 'typed-in to-dos need no fingerprint' as check, count(*) = 3 as expect_true from note_todo;

with done as (update note_todo set status = 'done', done_at = now()
               where id = '00000000-0000-0000-0000-0000000009c1' returning 1)
select 'the owner checks one off' as check, count(*) = 1 as expect_true from done;
with archived as (update note_job set archived_at = now()
                   where id = '00000000-0000-0000-0000-0000000009d2' returning updated_at)
select 'and archives a job' as check, count(*) = 1 as expect_true from archived;

-- A message may not be filed under a paste from another job.
do $$
begin
  insert into note_message (job_id, import_id, author, body, fingerprint)
  values ('00000000-0000-0000-0000-0000000009d2', '00000000-0000-0000-0000-0000000009a1', 'Me', 'Hi', repeat('d', 64));
  raise exception 'FAIL: a message was filed under another job''s paste';
exception
  when insufficient_privilege then raise notice 'PASS: a message stays in its paste''s job';
end
$$;
do $$
begin
  insert into note_todo (job_id, message_id, title)
  values ('00000000-0000-0000-0000-0000000009d2', '00000000-0000-0000-0000-0000000009b1', 'Wrong job');
  raise exception 'FAIL: a to-do was hung on another job''s message';
exception
  when insufficient_privilege then raise notice 'PASS: a to-do stays in its message''s job';
end
$$;

-- Nobody else: not another admin, not a user. (The superadmin reads them; below.)
set test.uid = '00000000-0000-0000-0000-0000000008b0';
select 'another admin sees none of them' as check,
       (select count(*) from note_job) + (select count(*) from note_import)
       + (select count(*) from note_message) + (select count(*) from note_todo) = 0 as expect_true;
with changed as (update note_todo set title = 'x' returning 1)
select 'nor changes any' as check, count(*) = 0 as expect_true from changed;
with gone as (delete from note_job returning 1)
select 'nor deletes a job' as check, count(*) = 0 as expect_true from gone;
-- The superadmin sees every member's jobs and what's in them...
set test.uid = '00000000-0000-0000-0000-00000000005a';
select 'the superadmin sees every member''s jobs' as check, count(*) = 2 as expect_true from note_job;
select 'and their pastes, messages and to-dos' as check,
       (select count(*) from note_import) > 0 and (select count(*) from note_message) > 0
       and (select count(*) from note_todo) > 0 as expect_true;
-- ...read-only.
with changed as (update note_todo set title = 'x' where owner_id <> auth.uid() returning 1)
select 'but ticks off or edits none of their to-dos' as check, count(*) = 0 as expect_true from changed;
with changed as (update note_message set category = 'x' where owner_id <> auth.uid() returning 1)
select 'nor refiles their messages' as check, count(*) = 0 as expect_true from changed;
with gone as (delete from note_message where owner_id <> auth.uid() returning 1)
select 'nor removes their messages' as check, count(*) = 0 as expect_true from gone;
with gone as (delete from note_import where owner_id <> auth.uid() returning 1)
select 'nor their pastes' as check, count(*) = 0 as expect_true from gone;

-- And corrects a job's terms...
with fixed as (
  update note_job
     set engagement = 'collaboration', share_pct = 60, share_owner = 'partner', job_type = 'contract',
         tax_pct = 0, pay_period = 'biweek', pay_amount = 2100, net_amount = 2000, skills = array['Java', 'React']
   where id = '00000000-0000-0000-0000-0000000009d1'
  returning owner_id)
select 'the superadmin corrects a job''s terms' as check,
       count(*) = 1 and bool_and(owner_id = '00000000-0000-0000-0000-0000000008a0') as expect_true from fixed;
-- ...but never moves it to someone else.
do $$
begin
  update note_job set owner_id = '00000000-0000-0000-0000-00000000005a'
   where id = '00000000-0000-0000-0000-0000000009d1';
  raise exception 'FAIL: a job was moved to another owner';
exception
  when check_violation then raise notice 'PASS: a job stays with its admin';
end
$$;
with gone as (delete from note_job where owner_id <> auth.uid() returning 1)
select 'nor deletes another''s job' as check, count(*) = 0 as expect_true from gone;
do $$
begin
  insert into note_todo (owner_id, job_id, title)
  values ('00000000-0000-0000-0000-00000000005a', '00000000-0000-0000-0000-0000000009d1', 'Planted');
  raise exception 'FAIL: the superadmin put a to-do in someone else''s job';
exception
  when insufficient_privilege then raise notice 'PASS: reading a job is not writing into it';
end
$$;

-- A finance manager reads every job too, and changes none.
reset role;
update app_user set finance_manager = true where id = '00000000-0000-0000-0000-0000000008b0';
set role authenticated;
set test.uid = '00000000-0000-0000-0000-0000000008b0';
select 'a finance manager sees the jobs' as check, count(*) = 2 as expect_true from note_job;
select 'and none of their chats' as check,
       (select count(*) from note_import) + (select count(*) from note_message)
       + (select count(*) from note_todo) = 0 as expect_true;
with changed as (update note_job set tax_pct = 10 returning 1)
select 'nor changes a job''s terms' as check, count(*) = 0 as expect_true from changed;
reset role;
update app_user set finance_manager = false where id = '00000000-0000-0000-0000-0000000008b0';
set role authenticated;

-- The terms hold together, whoever writes them.
set test.uid = '00000000-0000-0000-0000-0000000008a0';
do $$
begin
  update note_job set engagement = 'self' where id = '00000000-0000-0000-0000-0000000009d1';
  raise exception 'FAIL: a job of one''s own kept a split';
exception
  when check_violation then raise notice 'PASS: only a collaboration has a split';
end
$$;
do $$
begin
  update note_job set started_on = date '2026-11-01', ended_on = date '2026-10-01'
   where id = '00000000-0000-0000-0000-0000000009d1';
  raise exception 'FAIL: a job ended before it started';
exception
  when check_violation then raise notice 'PASS: a job ends after it starts';
end
$$;
do $$
begin
  update note_job set end_reason = 'Contract over' where id = '00000000-0000-0000-0000-0000000009d1';
  raise exception 'FAIL: an end reason without an end date was kept';
exception
  when check_violation then raise notice 'PASS: an end reason needs an end date';
end
$$;
with ended as (
  update note_job set engagement = 'self', share_pct = null, share_owner = null,
                      started_on = date '2026-09-01', ended_on = date '2026-11-30', end_reason = 'Contract over'
   where id = '00000000-0000-0000-0000-0000000009d2' returning 1)
select 'the owner records how a job ended' as check, count(*) = 1 as expect_true from ended;

-- Nobody writes into someone else's job.
set test.uid = '00000000-0000-0000-0000-0000000008b0';
do $$
begin
  insert into note_todo (owner_id, job_id, title)
  values ('00000000-0000-0000-0000-0000000008a0', '00000000-0000-0000-0000-0000000009d1', 'Planted');
  raise exception 'FAIL: an admin put a to-do in someone else''s job';
exception
  when insufficient_privilege then raise notice 'PASS: to-dos go only into one''s own jobs';
end
$$;
do $$
begin
  insert into note_message (job_id, author, body, fingerprint)
  values ('00000000-0000-0000-0000-0000000009d1', 'Me', 'Hi', repeat('c', 64));
  raise exception 'FAIL: an admin filed a message in someone else''s job';
exception
  when insufficient_privilege then raise notice 'PASS: messages go only into one''s own jobs';
end
$$;

-- The superadmin and admins keep jobs; a user doesn't.
set test.uid = '00000000-0000-0000-0000-00000000005a';
with mine as (insert into note_job (name) values ('Platform') returning 1)
select 'the superadmin keeps jobs too' as check, count(*) = 1 as expect_true from mine;
set test.uid = '00000000-0000-0000-0000-0000000008a1';
do $$
begin
  insert into note_job (name) values ('Side job');
  raise exception 'FAIL: a user registered a job';
exception
  when insufficient_privilege then raise notice 'PASS: only admins register jobs';
end
$$;
select 'a user sees no one''s jobs' as check, count(*) = 0 as expect_true from note_job;

-- A fingerprint is a sha256, nothing else.
set test.uid = '00000000-0000-0000-0000-0000000008a0';
do $$
begin
  insert into note_message (job_id, author, body, fingerprint)
  values ('00000000-0000-0000-0000-0000000009d1', 'Me', 'Hi', 'not-a-hash');
  raise exception 'FAIL: a malformed fingerprint was accepted';
exception
  when check_violation then raise notice 'PASS: fingerprints are sha256 hex';
end
$$;

-- Deleting a paste keeps what it brought in; deleting a job takes its workspace.
delete from note_import where id = '00000000-0000-0000-0000-0000000009a1';
select 'a deleted paste leaves its messages' as check, count(*) = 1 as expect_true
  from note_message where job_id = '00000000-0000-0000-0000-0000000009d1' and import_id is null;
delete from note_job where id = '00000000-0000-0000-0000-0000000009d1';
select 'a deleted job takes its messages and to-dos' as check,
       (select count(*) from note_message where job_id = '00000000-0000-0000-0000-0000000009d1')
       + (select count(*) from note_todo where job_id = '00000000-0000-0000-0000-0000000009d1') = 0 as expect_true;
reset role;

\echo ''
\echo '=== 31. Profiles: active or inactive, and who removes one ==='
-- Admin h's team from section 29: profile 8fd, given back to h1 (8a1), who
-- applies once while it's active. Admin i (8b0) is another team; 5a the
-- superadmin.
set role authenticated;
set test.uid = '00000000-0000-0000-0000-0000000008a0';
insert into profile_assignment (profile_id, user_id, team_id, assigned_by)
values ('00000000-0000-0000-0000-0000000008fd', '00000000-0000-0000-0000-0000000008a1', app_team_id(), auth.uid());
select 'a profile starts active' as check, status = 'active' as expect_true
  from candidate_profile where id = '00000000-0000-0000-0000-0000000008fd';
set test.uid = '00000000-0000-0000-0000-0000000008a1';
insert into application (id, title, company, job_url, profile_id, team_id, created_by)
values ('00000000-0000-0000-0000-0000000008ad', 'Backend Eng', 'Before Co', 'https://example.com/before',
        '00000000-0000-0000-0000-0000000008fd', app_team_id(), auth.uid());
set test.uid = '00000000-0000-0000-0000-0000000008a0';

do $$
begin
  update candidate_profile set status = 'paused' where id = '00000000-0000-0000-0000-0000000008fd';
  raise exception 'FAIL: an unknown status was stored';
exception
  when check_violation then raise notice 'PASS: a profile is active or inactive, nothing else';
end
$$;

-- Neither the user who works it nor another team's admin can change it.
set test.uid = '00000000-0000-0000-0000-0000000008a1';
update candidate_profile set status = 'inactive' where id = '00000000-0000-0000-0000-0000000008fd';
set test.uid = '00000000-0000-0000-0000-0000000008b0';
update candidate_profile set status = 'inactive' where id = '00000000-0000-0000-0000-0000000008fd';
set test.uid = '00000000-0000-0000-0000-0000000008a0';
select 'only its admin or the superadmin sets the status' as check, status = 'active' as expect_true
  from candidate_profile where id = '00000000-0000-0000-0000-0000000008fd';

-- Its admin marks it inactive.
update candidate_profile set status = 'inactive' where id = '00000000-0000-0000-0000-0000000008fd';
select 'its admin marks it inactive' as check, status = 'inactive' as expect_true
  from candidate_profile where id = '00000000-0000-0000-0000-0000000008fd';

-- The user still sees it and what was recorded for it...
set test.uid = '00000000-0000-0000-0000-0000000008a1';
select 'an inactive profile keeps its history' as check,
       (select count(*) from candidate_profile where id = '00000000-0000-0000-0000-0000000008fd') = 1
       and (select count(*) from application where id = '00000000-0000-0000-0000-0000000008ad') = 1 as expect_true;

-- ...but can't start anything new for it.
do $$
begin
  insert into application (title, company, job_url, profile_id, team_id, created_by)
  values ('Platform Eng', 'Inactive Co', 'https://example.com/inactive',
          '00000000-0000-0000-0000-0000000008fd', app_team_id(), auth.uid());
  raise exception 'FAIL: an application was recorded for an inactive profile';
exception
  when check_violation then raise notice 'PASS: no new application for an inactive profile';
end
$$;

insert into job (id, created_by, title, description)
values ('00000000-0000-0000-0000-0000000008cb', auth.uid(), 'Platform Eng', 'Run the platform.');
do $$
begin
  insert into resume_job (profile_id, team_id, created_by, job_id)
  values ('00000000-0000-0000-0000-0000000008fd', app_team_id(), auth.uid(),
          '00000000-0000-0000-0000-0000000008cb');
  raise exception 'FAIL: a generation started for an inactive profile';
exception
  when check_violation then raise notice 'PASS: no new generation for an inactive profile';
end
$$;

-- What was recorded can still be changed.
update application set title = 'Backend Engineer' where id = '00000000-0000-0000-0000-0000000008ad';
select 'an earlier application can still be edited' as check, title = 'Backend Engineer' as expect_true
  from application where id = '00000000-0000-0000-0000-0000000008ad';

-- Someone who can't see the profile is refused by its policies, as before;
-- the guard says nothing about a profile they can't see.
set test.uid = '00000000-0000-0000-0000-0000000008b0';
do $$
begin
  insert into application (title, company, job_url, profile_id, team_id, created_by)
  values ('Spy', 'Inactive Co', 'https://example.com/spy',
          '00000000-0000-0000-0000-0000000008fd', app_team_id(), auth.uid());
  raise exception 'FAIL: another team filed an application against the profile';
exception
  when insufficient_privilege then raise notice 'PASS: the guard steps aside for a profile out of sight';
  when check_violation then raise exception 'FAIL: the guard told another team the profile is inactive';
end
$$;

-- The superadmin can set it too, on any team; active again, work resumes.
set test.uid = '00000000-0000-0000-0000-00000000005a';
update candidate_profile set status = 'active' where id = '00000000-0000-0000-0000-0000000008fd';
set test.uid = '00000000-0000-0000-0000-0000000008a1';
insert into application (title, company, job_url, profile_id, team_id, created_by)
values ('Platform Eng', 'Active Again Co', 'https://example.com/active',
        '00000000-0000-0000-0000-0000000008fd', app_team_id(), auth.uid());
select 'active again, its user applies' as check, count(*) = 1 as expect_true
  from application where company = 'Active Again Co';

-- Removing a profile is the superadmin's alone.
set test.uid = '00000000-0000-0000-0000-0000000008a0';
insert into candidate_profile (id, full_name, profile, team_id, created_by)
values ('00000000-0000-0000-0000-0000000008fc', 'To remove', '{}'::jsonb, app_team_id(), auth.uid());
delete from candidate_profile where id = '00000000-0000-0000-0000-0000000008fc';
select 'its admin can''t remove a profile' as check, count(*) = 1 as expect_true
  from candidate_profile where id = '00000000-0000-0000-0000-0000000008fc';
set test.uid = '00000000-0000-0000-0000-00000000005a';
delete from candidate_profile where id = '00000000-0000-0000-0000-0000000008fc';
select 'the superadmin can' as check, count(*) = 0 as expect_true
  from candidate_profile where id = '00000000-0000-0000-0000-0000000008fc';
reset role;
