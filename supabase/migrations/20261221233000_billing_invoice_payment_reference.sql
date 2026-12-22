-- Billing history: expose the payment number of the successful charge, because
-- Mercado Pago returns no receipt document or link. The result shape changes, so
-- the function is dropped and recreated with the same grants. The new column is
-- last, so an application version that ignores it keeps working.
DROP FUNCTION public.list_account_invoices(uuid, integer, timestamptz, uuid);

CREATE FUNCTION public.list_account_invoices(
  p_account_id        uuid,
  p_limit             integer DEFAULT 10,
  p_cursor_created_at timestamptz DEFAULT NULL,
  p_cursor_id         uuid DEFAULT NULL
)
RETURNS TABLE (
  id                uuid,
  number            text,
  status            billing.invoice_status,
  currency          bpchar,
  total             integer,
  amount_paid       integer,
  hosted_url        text,
  pdf_url           text,
  created_at        timestamptz,
  payment_reference text
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 100 THEN
    RAISE EXCEPTION 'invalid_limit';
  END IF;
  PERFORM private.assert_account_admin(p_account_id);
  RETURN QUERY
  SELECT i.id, i.number, i.status, i.currency, i.total, i.amount_paid,
         i.hosted_url, i.pdf_url, i.created_at,
         (
           SELECT attempt.external_payment_id
           FROM billing.payment_attempts AS attempt
           WHERE attempt.invoice_id = i.id
             AND attempt.status IN ('paid', 'recovered')
             AND attempt.external_payment_id IS NOT NULL
           ORDER BY attempt.attempted_at DESC, attempt.id DESC
           LIMIT 1
         )
  FROM billing.invoices i
  JOIN billing.customers c ON c.id = i.customer_id
  WHERE c.account_id = p_account_id
    AND (
      p_cursor_created_at IS NULL
      OR i.created_at < p_cursor_created_at
      OR (i.created_at = p_cursor_created_at AND i.id < p_cursor_id)
    )
  ORDER BY i.created_at DESC, i.id DESC
  LIMIT p_limit;
END;
$$;

COMMENT ON FUNCTION public.list_account_invoices(uuid, integer, timestamptz, uuid) IS
  'Facturas de la cuenta paginadas por keyset, con el número del pago aprobado (owner/admin).';

REVOKE ALL ON FUNCTION public.list_account_invoices(uuid, integer, timestamptz, uuid)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.list_account_invoices(uuid, integer, timestamptz, uuid) TO authenticated;
