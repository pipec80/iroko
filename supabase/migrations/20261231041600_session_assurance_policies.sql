-- Ref IRO-29. Mirrors: supabase/schemas/{announcements,notifications,presence,public,storage}.sql.
-- Restrictive policies are combined with AND, so they never grant access. They
-- cover Storage and Realtime, which do not run public.check_request().

CREATE POLICY require_session_assurance ON public.announcements
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT private.session_meets_mfa()))
  WITH CHECK ((SELECT private.session_meets_mfa()));

CREATE POLICY require_session_assurance ON public.documents
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT private.session_meets_mfa()))
  WITH CHECK ((SELECT private.session_meets_mfa()));

CREATE POLICY require_session_assurance ON public.notifications
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT private.session_meets_mfa()))
  WITH CHECK ((SELECT private.session_meets_mfa()));

CREATE POLICY require_session_assurance ON public.profiles
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT private.session_meets_mfa()))
  WITH CHECK ((SELECT private.session_meets_mfa()));

CREATE POLICY require_session_assurance ON public.projects
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT private.session_meets_mfa()))
  WITH CHECK ((SELECT private.session_meets_mfa()));

CREATE POLICY require_session_assurance ON public.robot_contacts
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT private.session_meets_mfa()))
  WITH CHECK ((SELECT private.session_meets_mfa()));

CREATE POLICY require_session_assurance ON public.robot_memories
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT private.session_meets_mfa()))
  WITH CHECK ((SELECT private.session_meets_mfa()));

CREATE POLICY require_session_assurance ON public.robot_routines
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT private.session_meets_mfa()))
  WITH CHECK ((SELECT private.session_meets_mfa()));

CREATE POLICY require_session_assurance ON storage.objects
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT private.session_meets_mfa()))
  WITH CHECK ((SELECT private.session_meets_mfa()));

CREATE POLICY require_session_assurance ON realtime.messages
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT private.session_meets_mfa()))
  WITH CHECK ((SELECT private.session_meets_mfa()));
