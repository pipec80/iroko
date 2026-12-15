-- The pricing catalog remains available through its explicit role grants.
REVOKE EXECUTE ON FUNCTION public.get_active_plans() FROM PUBLIC;
