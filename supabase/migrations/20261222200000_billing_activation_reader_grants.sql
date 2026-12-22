-- The activation report runs without a session and reads two tables directly.
-- Cloud denied both reads, so activations were lost; local allowed far too much.
REVOKE ALL PRIVILEGES ON TABLE public.profiles FROM service_role;
GRANT SELECT (id, analytics_consent) ON TABLE public.profiles TO service_role;

REVOKE ALL PRIVILEGES ON TABLE public.accounts_memberships FROM service_role;
GRANT SELECT (account_id, user_id, role) ON TABLE public.accounts_memberships TO service_role;
