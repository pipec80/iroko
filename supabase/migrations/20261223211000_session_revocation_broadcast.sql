-- Notify the application's connected browser when Auth removes its session.
-- Reuse the existing receive-only topic scoped to the session owner.
CREATE OR REPLACE FUNCTION private.broadcast_session_revocation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM realtime.send(
    jsonb_build_object('session_id', OLD.id),
    'session_revoked',
    'user:' || OLD.user_id::text || ':notifications',
    true
  );
  RETURN OLD;
EXCEPTION WHEN OTHERS THEN
  -- Auth must still be able to revoke a session if Realtime is unavailable.
  RAISE LOG 'Session revocation broadcast failed (SQLSTATE %)', SQLSTATE;
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION private.broadcast_session_revocation()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER auth_session_revocation_broadcast
  AFTER DELETE ON auth.sessions
  FOR EACH ROW EXECUTE FUNCTION private.broadcast_session_revocation();
