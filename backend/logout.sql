BEGIN;
-- Revoke one presented browser credential, including legacy owner credentials.
-- The runtime role only receives EXECUTE, preserving existing table privileges.
CREATE OR REPLACE FUNCTION public.tide_revoke_browser(p_owner uuid, p_digest text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_digest IS NULL OR p_digest !~ '^[0-9a-f]{64}$' THEN RETURN; END IF;
  DELETE FROM public.workspace_devices WHERE owner = p_owner AND digest = p_digest;
  UPDATE public.spaces SET digest = encode(sha256(uuid_send(gen_random_uuid())), 'hex')
    WHERE id = p_owner AND digest = p_digest;
END;
$$;
REVOKE ALL ON FUNCTION public.tide_revoke_browser(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.tide_revoke_browser(uuid,text) TO tide_copilot;
COMMIT;
