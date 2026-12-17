-- O2.8 F15: Robot template imports appear in the organization's Activity.
-- A new audit action keeps the event distinguishable from ordinary edits.
ALTER TYPE audit.action_type ADD VALUE IF NOT EXISTS 'import';

CREATE OR REPLACE FUNCTION "public"."replace_robot_config"("p_account_id" "uuid", "p_routines" "jsonb", "p_contacts" "jsonb", "p_memories" "jsonb") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;

  -- One stable lock serializes replacements even when all three collections are empty.
  -- Recheck membership only after waiting, so revoked members cannot write.
  PERFORM 1 FROM public.accounts WHERE id = p_account_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_authorized' USING ERRCODE = '42501';
  END IF;

  IF NOT COALESCE(private.get_user_role(p_account_id, v_uid) IN ('owner', 'admin', 'member'), false) THEN
    RAISE EXCEPTION 'not_authorized' USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.robot_routines WHERE account_id = p_account_id;
  DELETE FROM public.robot_contacts WHERE account_id = p_account_id;
  DELETE FROM public.robot_memories WHERE account_id = p_account_id;

  INSERT INTO public.robot_routines (account_id, time, activity_type, description, message)
  SELECT
    p_account_id,
    (r ->> 'time')::time,
    COALESCE(NULLIF(r ->> 'activity_type', ''), 'General'),
    COALESCE(r ->> 'description', ''),
    COALESCE(r ->> 'message', '')
  FROM jsonb_array_elements(COALESCE(p_routines, '[]'::jsonb)) AS r;

  INSERT INTO public.robot_contacts (account_id, name, relationship, phone, priority)
  SELECT
    p_account_id,
    COALESCE(NULLIF(c ->> 'name', ''), 'Desconocido'),
    COALESCE(c ->> 'relationship', ''),
    COALESCE(c ->> 'phone', ''),
    COALESCE((c ->> 'priority')::int, 1)
  FROM jsonb_array_elements(COALESCE(p_contacts, '[]'::jsonb)) AS c;

  INSERT INTO public.robot_memories (account_id, entity, name, key_fact)
  SELECT
    p_account_id,
    COALESCE(NULLIF(m ->> 'entity', ''), 'General'),
    COALESCE(m ->> 'name', ''),
    COALESCE(m ->> 'key_fact', '')
  FROM jsonb_array_elements(COALESCE(p_memories, '[]'::jsonb)) AS m;

  -- O2.8 F15: one summarized activity event per import (row triggers would
  -- log every replaced row). The import is the only caller of this function.
  INSERT INTO audit.logs (
    actor_id, action, resource_type, resource_id, account_id, new_data, impersonator_id
  ) VALUES (
    v_uid,
    'import',
    'robot_config',
    p_account_id::text,
    p_account_id,
    jsonb_build_object(
      'routines', jsonb_array_length(COALESCE(p_routines, '[]'::jsonb)),
      'contacts', jsonb_array_length(COALESCE(p_contacts, '[]'::jsonb)),
      'memories', jsonb_array_length(COALESCE(p_memories, '[]'::jsonb))
    ),
    NULLIF(((SELECT auth.jwt()) -> 'app_metadata' ->> 'impersonated_by'), '')::uuid
  );
END;
$$;

COMMENT ON FUNCTION public.replace_robot_config(uuid, jsonb, jsonb, jsonb) IS
  'Replaces the Robot configuration of an account from an imported template and records one summarized audit event (action import, resource robot_config).';
